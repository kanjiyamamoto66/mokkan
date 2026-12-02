import {
  IPC,
  type CreateNoteRequest,
  type KeyMoves,
  type Onboarding,
  type RuleFileStatus,
  type TemplateKind
} from '../shared/api'
import { asAiService, type AiService } from '../shared/aiService'
import { isSafeNoteFolder } from '../shared/note'
import { isExternalUrl } from '../shared/links'
import { canOpenNoteFile, PREVIEW_MAX_BYTES, previewTypeOf } from '../shared/noteFile'
import { needsRuleUpdate } from '../shared/ruleFiles'
import { validDate } from '../shared/schedule'
import { helpPromptText, notePromptText } from '../shared/help'
import { asEditorWidth, isPaneView, type PaneView, type PaneWidths } from '../shared/paneWidth'
import { asListFilter, asListSort, type ListFilter, type ListSort } from '../shared/ticket'
import { asWorkHours, dayEditError, isValidDate, type DayEdit, type WorkHours } from '../shared/day'
import { PERSONAL_FOLDER, isFolderId, type FolderId } from '../shared/folder'
import { folderLabelError, userNameError, type FolderLookPatch } from '../shared/folders'
import { toKeyMoves } from './folderRegistry'
import { MAX_SEARCH_HITS } from './store/fileQuery'
import { compareHits, type SearchHit } from '../shared/search'
import type { Backlink } from '../shared/lint'
import type { TaskStore } from './taskStore'

// electron に依存しない部分だけをここに置き、Node 上でテストできるようにする

/** 画面から渡された値が文字列かを確かめる（IPC の入力は信用しない） */
export function requireString(value: unknown, name: string): string {
  if (typeof value !== 'string') throw new Error(`${name} が文字列ではありません`)
  return value
}

/** 画面から渡された値が文字列の配列かを確かめる */
export function requireStringArray(value: unknown, name: string): string[] {
  if (!Array.isArray(value) || !value.every((v) => typeof v === 'string')) {
    throw new Error(`${name} が文字列の配列ではありません`)
  }
  return value
}

/** チケットのタイトルの長さの上限 */
const MAX_TITLE_LENGTH = 200

/**
 * 画面から来たチケットのタイトルを確かめて整える（前後の空白を除く）
 * 見出しの1行とノートの「宿題」の1行に書くので、空や、改行などの制御文字は受け付けない
 */
export function normalizeTitle(value: unknown): string {
  const title = requireString(value, 'title').trim()
  if (title === '') throw new Error('タイトルを入れてください')
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(title))
    throw new Error('タイトルに改行などの制御文字は使えません')
  if (title.length > MAX_TITLE_LENGTH) {
    throw new Error(`タイトルは${MAX_TITLE_LENGTH}文字までにしてください`)
  }
  return title
}

/** 検索の文字列の長さの上限 */
const MAX_QUERY_LENGTH = 200

/** 「宿題」の項目の文の長さの上限 */
const MAX_HOMEWORK_LENGTH = 1000

/**
 * 画面から来た「ノートからチケットを起こす」ときの値を確かめる
 * 宿題の項目の文は1行、担当者は名前の配列、期限は YYYY-MM-DD だけを受け付ける
 */
export function normalizeFromNoteOptions(value: unknown): {
  homeworkItem: string | null
  assignee: string[]
  due: string | null
} {
  if (value === undefined || value === null) return { homeworkItem: null, assignee: [], due: null }
  if (typeof value !== 'object' || Array.isArray(value))
    throw new Error('options が正しくありません')
  const { homeworkItem, assignee, due } = value as Record<string, unknown>
  let item: string | null = null
  if (homeworkItem !== undefined && homeworkItem !== null) {
    item = requireString(homeworkItem, 'homeworkItem').trim() || null
    // eslint-disable-next-line no-control-regex
    if (item && /[\u0000-\u001f\u007f]/.test(item)) throw new Error('宿題の項目は1行にしてください')
    if (item && item.length > MAX_HOMEWORK_LENGTH) throw new Error('宿題の項目が長すぎます')
  }
  const names =
    assignee === undefined || assignee === null
      ? []
      : requireStringArray(assignee, 'assignee')
          .map((n) => normalizeUserName(n))
          .filter((n) => n !== '')
  let date: string | null = null
  if (due !== undefined && due !== null && due !== '') {
    date = validDate(requireString(due, 'due'))
    if (!date) throw new Error('期限の日付が正しくありません')
  }
  return { homeworkItem: item, assignee: names, due: date }
}

/** テンプレート・フォルダの名前の長さの上限（画面から来た値の確かめに使う） */
const MAX_NAME_LENGTH = 200

/**
 * 画面から来たテンプレートの名前を確かめる。null・undefined・空文字は既定のテンプレート（null）
 * パスにはせず、裏方がフォルダにある名前と比べるだけなので、ここでは形だけを確かめる
 */
export function normalizeTemplateName(value: unknown): string | null {
  if (value === undefined || value === null || value === '') return null
  const name = requireString(value, 'template')
  // eslint-disable-next-line no-control-regex
  if (name.length > MAX_NAME_LENGTH || /[\\/\u0000-\u001f\u007f]/.test(name)) {
    throw new Error('テンプレートの名前が正しくありません')
  }
  return name
}

/** 画面から来たテンプレートの種類を確かめる */
export function requireTemplateKind(value: unknown): TemplateKind {
  if (value !== 'ticket' && value !== 'note')
    throw new Error('テンプレートの種類が正しくありません')
  return value
}

/**
 * 画面から来た notes/ の中のフォルダ（`案件A/定例` の形。空文字は notes/ の直下）を確かめる
 * 裏方は、あるフォルダかどうかも確かめる
 */
export function normalizeNoteFolder(value: unknown): string {
  if (value === undefined || value === null) return ''
  const folder = requireString(value, 'folder')
  if (folder.length > 1000 || !isSafeNoteFolder(folder)) {
    throw new Error('フォルダの指定が正しくありません')
  }
  return folder
}

/** 画面から来た「新しいノートを作る」の指定を確かめる */
export function normalizeCreateNoteRequest(value: unknown): CreateNoteRequest {
  if (value === undefined || value === null) return { template: null, folder: '' }
  if (typeof value !== 'object' || Array.isArray(value)) throw new Error('指定が正しくありません')
  const { template, folder, title, date } = value as Record<string, unknown>
  return {
    template: normalizeTemplateName(template),
    folder: normalizeNoteFolder(folder),
    title: title === undefined || title === null ? null : normalizeTitle(title),
    date: date === undefined || date === null ? null : requireDate(date)
  }
}

/** 画面から来た日付（YYYY-MM-DD の実在する日）を確かめる */
export function requireDate(value: unknown): string {
  const date = requireString(value, 'date')
  if (!isValidDate(date)) throw new Error(`日付が正しくありません：${date}`)
  return date
}

/** 時間割の書き換えの長さの上限（1行の内容） */
const MAX_DAY_CONTENT_LENGTH = 500

/** 画面から来た時間割の書き換えを確かめる */
export function normalizeDayEdit(value: unknown): DayEdit {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('時間割の書き換えが正しくありません')
  }
  const v = value as Record<string, unknown>
  const int = (x: unknown, name: string): number => {
    if (typeof x !== 'number' || !Number.isInteger(x)) throw new Error(`${name} が正しくありません`)
    return x
  }
  const content = (): string => {
    const text = requireString(v.content, 'content')
      .replace(/[\r\n]+/g, ' ')
      .trim()
    if (text.length > MAX_DAY_CONTENT_LENGTH) {
      throw new Error(`内容は${MAX_DAY_CONTENT_LENGTH}文字までにしてください`)
    }
    return text
  }
  let edit: DayEdit
  switch (v.kind) {
    case 'add':
      edit = {
        kind: 'add',
        start: int(v.start, 'start'),
        end: int(v.end, 'end'),
        content: content()
      }
      break
    case 'update':
      edit = {
        kind: 'update',
        line: int(v.line, 'line'),
        raw: requireString(v.raw, 'raw'),
        start: int(v.start, 'start'),
        end: int(v.end, 'end'),
        content: content()
      }
      break
    case 'remove':
      edit = { kind: 'remove', line: int(v.line, 'line'), raw: requireString(v.raw, 'raw') }
      break
    case 'touch':
      edit = { kind: 'touch' }
      break
    default:
      throw new Error('時間割の書き換えの種類が正しくありません')
  }
  const invalid = dayEditError(edit)
  if (invalid) throw new Error(invalid)
  return edit
}

/** タグの名前の長さの上限 */
const MAX_TAG_LENGTH = 100

/** 画面から来たタグの名前を確かめて整える。TAGS.md の1行に書くので、空や制御文字は受け付けない */
export function normalizeTag(value: unknown): string {
  const tag = requireString(value, 'tag').trim()
  if (tag === '') throw new Error('タグが空です')
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(tag)) throw new Error('タグに改行などの制御文字は使えません')
  if (tag.length > MAX_TAG_LENGTH) throw new Error(`タグは${MAX_TAG_LENGTH}文字までにしてください`)
  return tag
}

/** 画面から来た色相を確かめる。0〜359 の整数か null（指定を外す）だけを受け付ける */
export function requireHue(value: unknown): number | null {
  if (value === null) return null
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 359) {
    throw new Error('色相は 0〜359 の整数にしてください')
  }
  return value
}

/** フォルダの ID として正しいか確かめる（開いているかは FolderRegistry が確かめる） */
export function requireFolderId(value: unknown): FolderId {
  if (typeof value !== 'string' || !isFolderId(value)) {
    throw new Error('フォルダの ID が正しくありません')
  }
  return value
}

/**
 * 画面から来た検索の指定を確かめる。文字起こしを探すのは true のときだけ。
 * folders はフォルダの ID の配列（空・なしなら、開いているすべてのフォルダ）
 */
export function normalizeSearchOptions(value: unknown): {
  includeTranscript: boolean
  folders: FolderId[]
} {
  if (typeof value !== 'object' || value === null) return { includeTranscript: false, folders: [] }
  const { includeTranscript, folders } = value as Record<string, unknown>
  return {
    includeTranscript: includeTranscript === true,
    folders:
      folders === undefined || folders === null
        ? []
        : Array.isArray(folders)
          ? folders.map(requireFolderId)
          : (() => {
              throw new Error('検索のフォルダの指定が正しくありません')
            })()
  }
}

/** 画面から来たフォルダの ID。渡されていなければ個人のフォルダ */
export function optionalFolderId(value: unknown): FolderId {
  return value === undefined || value === null ? PERSONAL_FOLDER : requireFolderId(value)
}

/**
 * フォルダの表示名と色の変更を確かめる。表示名は前後の空白を除く。
 * 書いていない項目はそのまま、null（と空の表示名）は既定に戻す
 * @throws 表示名が長い・制御文字がある、色相が 0〜359 の整数でない
 */
export function normalizeFolderLook(value: unknown): FolderLookPatch {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('表示名と色が正しくありません')
  }
  const { label, hue } = value as Record<string, unknown>
  const patch: FolderLookPatch = {}
  if (label === null) patch.label = null
  else if (label !== undefined) {
    const trimmed = requireString(label, 'label').trim()
    if (trimmed === '') patch.label = null
    else {
      const error = folderLabelError(trimmed)
      if (error) throw new Error(error)
      patch.label = trimmed
    }
  }
  if (hue !== undefined) patch.hue = requireHue(hue)
  return patch
}

export { isExternalUrl } from '../shared/links'

type TicketStore = Pick<
  TaskStore,
  | 'readTicket'
  | 'saveTicket'
  | 'discardIfEmpty'
  | 'ticketPath'
  | 'archiveTicket'
  | 'restoreTicket'
  | 'archiveDoneBefore'
  | 'deleteTicket'
  | 'checkRuleFiles'
  | 'updateRuleFiles'
  | 'setTagColor'
  | 'search'
  | 'listTemplates'
  | 'createNoteFolder'
  | 'moveNote'
  | 'lint'
  | 'backlinks'
  | 'idsOf'
  | 'referencesTo'
  | 'fixLink'
  | 'noteFilePath'
  | 'readNoteFile'
>

/** 「直す」で受け取るリンク先の長さの上限 */
const MAX_HREF_LENGTH = 2000

/** IPC のハンドラー。引数は ipcMain.handle の event を除いたもの */
export type IpcHandler = (...args: unknown[]) => unknown

/** ハンドラーが TaskStore を選ぶ方法（FolderRegistry。テストでは偽物を渡す） */
export interface StoreLookup {
  /**
   * 画面から来たキーを確かめ、フォルダの TaskStore とフォルダの中のパスを選ぶ
   * @throws キーの形でない・開いていないフォルダのキー
   */
  resolve(key: unknown): { store: TicketStore; folder: FolderId; path: string }
  /**
   * そのフォルダの TaskStore
   * @throws 開いていないフォルダ
   */
  get(folder: FolderId): TicketStore
  /** 個人のフォルダの TaskStore（フォルダごとの操作で、まだ個人のフォルダだけに行うもの） */
  personal(): TicketStore
  /** 開いているフォルダ（個人のフォルダが先頭） */
  openFolders(): Array<{ folder: FolderId; store: TicketStore }>
}

/**
 * チケットを読み書きする IPC のハンドラーを作る。
 * 画面から来た引数はここで確かめてから TaskStore に渡す。ファイルはキーで受け取り、
 * TaskStore にはフォルダの中のパスで渡す。TaskStore が返したパスは、キーにして画面に返す
 */
export function ticketHandlers(
  folders: StoreLookup,
  openPath: (path: string) => Promise<string>
): Record<string, IpcHandler> {
  return {
    [IPC.readTicket]: (key) => {
      const { store, path } = folders.resolve(key)
      return store.readTicket(path)
    },

    // force は true のときだけ上書きする。true 以外（文字列の "true" なども）は false 扱い
    [IPC.saveTicket]: (key, baseText, newText, force) => {
      const { store, path } = folders.resolve(key)
      return store.saveTicket(
        path,
        requireString(baseText, 'baseText'),
        requireString(newText, 'newText'),
        force === true
      )
    },

    [IPC.discardIfEmpty]: (key) => {
      const { store, path } = folders.resolve(key)
      return store.discardIfEmpty(path)
    },

    [IPC.archiveTicket]: (key) => {
      const { store, folder, path } = folders.resolve(key)
      return store.archiveTicket(path).then((moves) => toKeyMoves(folder, moves))
    },

    [IPC.restoreTicket]: (key) => {
      const { store, folder, path } = folders.resolve(key)
      return store.restoreTicket(path).then((moves) => toKeyMoves(folder, moves))
    },

    // まとめてアーカイブは、画面が渡したフォルダ（絞り込みで選んでいるもの）だけで行う。渡されなければ個人のフォルダだけ
    // （チームのフォルダのチケットは共有しているので、ほかの人のものまで黙って移さない）
    [IPC.archiveDoneBefore]: (cutoff, only) => {
      const date = validDate(requireString(cutoff, 'cutoff'))
      if (!date) throw new Error('日付が正しくありません')
      const targets =
        only === undefined || only === null
          ? [PERSONAL_FOLDER]
          : Array.isArray(only)
            ? only.map(requireFolderId)
            : (() => {
                throw new Error('アーカイブするフォルダの指定が正しくありません')
              })()
      const archiveIn = async (): Promise<KeyMoves> => {
        const moved: KeyMoves = {}
        for (const { folder, store } of folders.openFolders()) {
          if (!targets.includes(folder)) continue
          Object.assign(moved, toKeyMoves(folder, await store.archiveDoneBefore(date)))
        }
        return moved
      }
      return archiveIn()
    },

    [IPC.deleteTicket]: (key) => {
      const { store, path } = folders.resolve(key)
      return store.deleteTicket(path)
    },

    // ルールのファイルは、フォルダごとに確かめて更新する（渡されていなければ個人のフォルダ）
    [IPC.checkRuleFiles]: (folder) => folders.get(optionalFolderId(folder)).checkRuleFiles(),

    [IPC.updateRuleFiles]: (names, folder) =>
      folders.get(optionalFolderId(folder)).updateRuleFiles(requireStringArray(names, 'names')),

    [IPC.setTagColor]: (tag, hue) =>
      folders.personal().setTagColor(normalizeTag(tag), requireHue(hue)),

    // テンプレートは、作る先のフォルダの templates/ から選ぶ
    [IPC.listTemplates]: (folder) => folders.get(optionalFolderId(folder)).listTemplates(),

    // フォルダの名前の決まり（使えない文字など）は裏方で確かめて、分かる文で返す
    // 作る先は、ノートの画面の木で選んでいる mokkan のフォルダ（渡されなければ個人のフォルダ）
    [IPC.createNoteFolder]: (parent, name, folder) => {
      const folderName = requireString(name, 'name')
      if (folderName.length > MAX_NAME_LENGTH) throw new Error('フォルダの名前が長すぎます')
      return folders
        .get(optionalFolderId(folder))
        .createNoteFolder(normalizeNoteFolder(parent), folderName)
    },

    [IPC.moveNote]: (key, noteFolder) => {
      const { store, folder, path } = folders.resolve(key)
      return store
        .moveNote(path, normalizeNoteFolder(noteFolder))
        .then((moves) => toKeyMoves(folder, moves))
    },

    // 検索の文字列は長さだけを確かめる（ファイルには書かない）。文字起こしを探すのは true のときだけ。
    // 開いているすべてのフォルダを探し（folders を渡されたら、そのフォルダだけ）、当たったものを合わせて並べる
    [IPC.search]: (query, options) => {
      const q = requireString(query, 'query')
      if (q.length > MAX_QUERY_LENGTH) throw new Error('検索の文字列が長すぎます')
      const { includeTranscript, folders: only } = normalizeSearchOptions(options)
      const searchAll = async (): Promise<SearchHit[]> => {
        const targets = folders
          .openFolders()
          .filter(({ folder }) => only.length === 0 || only.includes(folder))
        const hits = await Promise.all(
          targets.map(({ store }) => store.search(q, { includeTranscript }))
        )
        return hits.flat().sort(compareHits).slice(0, MAX_SEARCH_HITS)
      }
      return searchAll()
    },

    // 今日の日付は裏方で決める（画面から受け取らない）。点検はフォルダごと（渡されなければ個人のフォルダ）
    [IPC.lint]: (folder) => folders.get(optionalFolderId(folder)).lint(),

    // 同じフォルダの被リンク（md のリンクと ID）に、ほかのフォルダから ID の文字で指しているものを足す
    [IPC.backlinks]: (key) => {
      const { store, folder, path } = folders.resolve(key)
      const collect = async (): Promise<Backlink[]> => {
        const own = await store.backlinks(path)
        const ids = store.idsOf(path)
        const others = await Promise.all(
          folders
            .openFolders()
            .filter((f) => f.folder !== folder)
            .map((f) => f.store.referencesTo(ids))
        )
        return [...own, ...others.flat()]
      }
      return collect()
    },

    // 書き換えるのは、TaskStore が一覧にあるファイルのうち、そのリンク先のリンクだけ
    [IPC.fixLink]: (key, href) => {
      const { store, path } = folders.resolve(key)
      const h = requireString(href, 'href')
      if (h === '' || h.length > MAX_HREF_LENGTH) throw new Error('リンク先が正しくありません')
      return store.fixLink(path, h)
    },

    [IPC.openExternal]: async (key) => {
      const { store, path } = folders.resolve(key)
      const error = await openPath(store.ticketPath(path))
      if (error) throw new Error(error)
    }
  }
}

/** notes/ の下の md 以外のファイルを OS に渡す方法（electron の shell。テストでは偽物を渡す） */
export interface NoteFileShell {
  /** 既定のアプリで開く。失敗したら理由の文字を返す（成功なら空文字） */
  openPath: (path: string) => Promise<string>
  /** エクスプローラー（Mac は Finder）で、そのファイルを選んだ状態で開く */
  showItemInFolder: (path: string) => void
}

/**
 * notes/ の下の md 以外のファイルを開く IPC のハンドラーを作る。
 * パスは画面から受け取らず、キーから TaskStore の一覧にあるファイルだけを選ぶ（noteFilePath）。
 * 既定のアプリで開くのは、開いてよい拡張子（canOpenNoteFile）だけ。チームのフォルダには、ほかの人が置いた
 * 実行できるファイルも同期されて来るため、それを mokkan から動かさない
 */
export function noteFileHandlers(
  folders: Pick<StoreLookup, 'resolve'>,
  shell: NoteFileShell
): Record<string, IpcHandler> {
  return {
    [IPC.openNoteFile]: async (key) => {
      const { store, path } = folders.resolve(key)
      const full = await store.noteFilePath(path)
      if (!canOpenNoteFile(path.slice(path.lastIndexOf('/') + 1))) {
        throw new Error(
          'mokkan からは開けない種類のファイルです。「フォルダで表示」から開いてください'
        )
      }
      const error = await shell.openPath(full)
      if (error) throw new Error(error)
    },
    [IPC.revealNoteFile]: async (key) => {
      const { store, path } = folders.resolve(key)
      shell.showItemInFolder(await store.noteFilePath(path))
    },
    // 右の欄のプレビュー用に中身を渡す。PDF と画像だけ（previewTypeOf）で、PREVIEW_MAX_BYTES まで
    [IPC.readNoteFile]: async (key) => {
      const { store, path } = folders.resolve(key)
      if (!previewTypeOf(path.slice(path.lastIndexOf('/') + 1))) {
        throw new Error('プレビューできない種類のファイルです')
      }
      return store.readNoteFile(path, PREVIEW_MAX_BYTES)
    }
  }
}

/** Chromium の PDF ビューア（Electron に組み込みの拡張）のフレームの origin */
export const PDF_VIEWER_ORIGIN = 'chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai'

/**
 * 主の窓がページを移ろうとしたときに、どうするかを決める
 * - 同じページの読み込み直し（location.reload や開発中の Vite の再読み込み）は通す（allow）
 * - 右の欄に PDF を出しているときの http/https への移動は、PDF の中のリンクを押したものなので、既定のブラウザで開く（external）。
 *   PDF ビューアのリンクは、移動を始めたフレーム（initiator）が空で、主の窓そのものを移そうとするため、PDF ビューアのフレームがあるかで見分ける
 * - ほかは止める（block）。ほかのページへ移ると、そのページからも preload の window.api が使えてしまうため
 * @param frameUrls 主の窓の中のフレームの URL（webContents.mainFrame.framesInSubtree）
 */
export function navigationAction(
  url: string,
  currentUrl: string,
  frameUrls: readonly string[]
): 'allow' | 'external' | 'block' {
  if (url === currentUrl) return 'allow'
  const showingPdf = frameUrls.some((u) => u.startsWith(`${PDF_VIEWER_ORIGIN}/`))
  return showingPdf && isExternalUrl(url) ? 'external' : 'block'
}

/**
 * 画面から来た自分の名前を確かめて整える（前後の空白を除く）
 * frontmatter の1行に書くので、改行などの制御文字は受け付けない
 */
export function normalizeUserName(value: unknown): string {
  const name = requireString(value, 'userName').trim()
  const error = userNameError(name)
  if (error) throw new Error(error)
  return name
}

/**
 * 設定ボタンへの案内が要るかを決める
 * - 覚えた版がなく、自分の名前も空なら、初めての起動（必ず出す）
 * - 覚えた版と今の版が違えば（または名前だけある古い設定なら）バージョンアップとみなし、
 *   ルールのファイルが原本と違うときだけ出す
 * @param ruleStates ルールのファイルの確認の結果（バージョンアップのときだけ使う）
 */
export function decideOnboarding(
  lastVersion: string | null,
  currentVersion: string,
  userName: string,
  ruleStates: () => Promise<RuleFileStatus[]>
): Promise<Onboarding | null> {
  if (lastVersion === currentVersion) return Promise.resolve(null)
  if (lastVersion === null && userName.trim() === '') return Promise.resolve('first')
  return ruleStates().then((states) =>
    // 手で直したもの・新しい版の mokkan で更新したもの（different）と、テンプレートの見本がないだけでは案内しない
    needsRuleUpdate(states) ? 'rules-updated' : null
  )
}

/**
 * 設定ボタンへの案内の IPC のハンドラー
 * 案内が要らなければ、その場で今の版を覚える（次からは確かめない）。案内を出したときは、閉じるまで覚えない
 */
export function onboardingHandlers(deps: {
  version: string
  getLastVersion: () => string | null
  saveLastVersion: (version: string) => void
  getUserName: () => string
  checkRuleFiles: () => Promise<RuleFileStatus[]>
}): Record<string, IpcHandler> {
  return {
    [IPC.getOnboarding]: async () => {
      const result = await decideOnboarding(
        deps.getLastVersion(),
        deps.version,
        deps.getUserName(),
        deps.checkRuleFiles
      )
      if (result === null) deps.saveLastVersion(deps.version)
      return result
    },
    [IPC.dismissOnboarding]: () => deps.saveLastVersion(deps.version)
  }
}

/**
 * ヘルプと「AI に頼む文をコピー」の IPC のハンドラー。画面からは文の id かノートのキーだけを受け取り、
 * 文は help.ts から作って書く（画面から任意の文字を受け取ってクリップボードに書かせない）
 * @param notePath 今読み込んでいるノートのキーなら、そのフォルダの中のパス。そうでなければ null（キーの形でないときも）
 */
export function helpHandlers(
  writeClipboard: (text: string) => void,
  notePath: (noteKey: unknown) => string | null
): Record<string, IpcHandler> {
  return {
    [IPC.copyHelpPrompt]: (id) => {
      const text = helpPromptText(requireString(id, 'id'))
      if (text === null) throw new Error('ヘルプの文が見つかりません')
      writeClipboard(text)
    },
    [IPC.copyNotePrompt]: (noteKey) => {
      const path = notePath(noteKey)
      if (path === null) throw new Error('ノートが見つかりません')
      writeClipboard(notePromptText(path))
    }
  }
}

interface SettingsStore {
  getListSort: () => ListSort | null
  saveListSort: (sort: ListSort) => void
  getListFilter: () => ListFilter | null
  saveListFilter: (filter: ListFilter) => void
  getPaneWidths: () => PaneWidths
  savePaneWidth: (view: PaneView, width: number | null) => void
  getUserName: () => string
  saveUserName: (userName: string) => void
  getTemplateChoice: (kind: TemplateKind) => string | null
  saveTemplateChoice: (kind: TemplateKind, name: string | null) => void
  getAiService: () => AiService
  saveAiService: (service: AiService) => void
  /** 作業する時間は個人設定ではなく、tasks/days/routine.md に置く（AI も読めるように） */
  getWorkHours: () => Promise<WorkHours>
  saveWorkHours: (hours: WorkHours) => Promise<void>
}

/** 個人設定の IPC のハンドラー。画面から来た値は確かめてから保存する */
export function settingsHandlers(settings: SettingsStore): Record<string, IpcHandler> {
  return {
    [IPC.getListSort]: () => settings.getListSort(),

    [IPC.setListSort]: (sort) => {
      const valid = asListSort(sort)
      if (!valid) throw new Error('並び順の値が正しくありません')
      settings.saveListSort(valid)
    },

    [IPC.getListFilter]: () => settings.getListFilter(),

    [IPC.setListFilter]: (filter) => {
      const valid = asListFilter(filter)
      if (!valid) throw new Error('絞り込みの値が正しくありません')
      settings.saveListFilter(valid)
    },

    [IPC.getPaneWidths]: () => settings.getPaneWidths(),

    // 知っている画面と、下限から上限までの幅だけを受け付ける（null は初めの幅に戻す）
    [IPC.setPaneWidth]: (view, width) => {
      if (!isPaneView(view)) throw new Error('画面の名前が正しくありません')
      if (width === null) return settings.savePaneWidth(view, null)
      const valid = asEditorWidth(width)
      if (valid === null) throw new Error('幅の値が正しくありません')
      settings.savePaneWidth(view, valid)
    },

    [IPC.getUserName]: () => settings.getUserName(),

    [IPC.setUserName]: (userName) => {
      const name = normalizeUserName(userName)
      settings.saveUserName(name)
      return name
    },

    [IPC.getTemplateChoice]: (kind) => settings.getTemplateChoice(requireTemplateKind(kind)),

    [IPC.setTemplateChoice]: (kind, name) =>
      settings.saveTemplateChoice(requireTemplateKind(kind), normalizeTemplateName(name)),

    [IPC.getAiService]: () => settings.getAiService(),

    // 知っている AI の名前だけを受け付ける（案内の書き分けに使うだけで、アプリから AI は呼ばない）
    [IPC.setAiService]: (service) => {
      const valid = asAiService(service)
      if (!valid) throw new Error('AI の名前が正しくありません')
      settings.saveAiService(valid)
    },

    [IPC.getWorkHours]: () => settings.getWorkHours(),

    // 0時からの分で、始まりが終わりより前のものだけを受け付ける
    [IPC.setWorkHours]: (hours) => {
      const valid = asWorkHours(hours)
      if (!valid) throw new Error('作業する時間が正しくありません')
      return settings.saveWorkHours(valid)
    }
  }
}
