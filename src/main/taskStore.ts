// tasks/ フォルダの読み込み・監視・チケット作成・アーカイブ・削除。ファイルに触るのはここだけ
// ファイルだけがデータなので、ここで持つ一覧はいつでもファイルから作り直せるキャッシュにすぎない

import { watch, type FSWatcher } from 'chokidar'
import { randomInt } from 'node:crypto'
import { existsSync, statSync } from 'node:fs'
import {
  lstat,
  mkdir,
  open,
  readdir,
  readFile,
  realpath,
  rename,
  stat,
  unlink,
  writeFile
} from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { parse } from 'yaml'
import type {
  FolderState,
  CreateNoteRequest,
  FolderStatus,
  FromNoteResult,
  PathRef,
  RepeatResult,
  RuleFileStatus,
  SaveResult,
  TemplateKind,
  TemplateList
} from '../shared/api'
import {
  ARCHIVE_PREFIX,
  archivePlan,
  bulkArchiveTargets,
  deleteTargets,
  restoreTargets
} from '../shared/archive'
import { PERSONAL_FOLDER, fileKey, type FolderId } from '../shared/folder'
import {
  NOTE_FIELD_ORDER,
  assigneeField,
  setFields,
  type FieldUpdates
} from '../shared/frontmatter'
import { idsOf, type Backlink, type LintItem } from '../shared/lint'
import { markdownLinkDestination, relativeLinkPath } from '../shared/links'
import {
  appendHomework,
  attachHomework,
  folderNameError,
  hasHomeworkHeading,
  isNoteKey,
  isSafeNoteFolder,
  noteKey,
  parseNote,
  projectTag,
  splitNoteKey,
  type Note
} from '../shared/note'
import {
  formatFileSize,
  isListedNoteFileName,
  noteFileIndex,
  type NoteFile
} from '../shared/noteFile'
import { buildNextTicket, findExistingNext, nextSchedule, withTitle } from '../shared/repeat'
import type { SearchHit, SearchOptions } from '../shared/search'
import { validDate } from '../shared/schedule'
import {
  fillTemplate,
  formatDate,
  generateId,
  isBlankBody,
  isTicketFileName,
  parseTicket,
  splitFrontmatter,
  titledFileName,
  type Ticket
} from '../shared/ticket'
import { DayStore } from './store/dayStore'
import {
  backlinksTo,
  fixLinkIn,
  referencesIn,
  lintAll,
  searchFiles,
  type QueryFile,
  type ReadFileText
} from './store/fileQuery'
import { isErrno } from './store/files'
import { folderPaths } from './store/folderPaths'
import { RuleFiles, type ChosenTemplate } from './store/ruleFiles'
import { TagColorStore } from './store/tagColorStore'
import { MemberStore } from './store/memberStore'
import type { PartHost, WatchedPart } from './store/watchedPart'

/** 監視で拾った変更をまとめて画面に送るまでの待ち時間 */
const EMIT_DELAY_MS = 50
/** notes/ の下のフォルダを読む深さ（notes/ から何段まで。より深いフォルダのノートは読まない） */
export const MAX_NOTE_FOLDER_DEPTH = 9
/** ID が重なったときに作り直す回数の上限 */
const MAX_CREATE_ATTEMPTS = 10

/**
 * アプリで新しいチケットを作るときの初めの値。着手日は今日、担当者と作成者は自分
 * 期限は入れない（今日を入れると、変え忘れたときに翌日「期限切れ」になるため）
 */
function newTicketDefaults(author: string, today: string): FieldUpdates {
  return { start: today, ...(author ? { assignee: author, author } : {}) }
}

/**
 * テンプレートを埋めた中身の、まだ値のない項目にだけ初めの値を入れる
 * （テンプレートに値が書いてある項目は、テンプレートの値のまま。タグは両方を合わせる）
 */
function setDefaultsWhereEmpty(
  text: string,
  defaults: FieldUpdates,
  order?: Parameters<typeof setFields>[2]
): string {
  let current: Record<string, unknown> = {}
  try {
    const parsed = parse(splitFrontmatter(text)?.frontmatter ?? '')
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) current = parsed
  } catch {
    // 読めない frontmatter なら、初めの値をそのまま入れる
  }
  const empty = (v: unknown): boolean =>
    v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0)
  const updates: FieldUpdates = {}
  for (const [key, value] of Object.entries(defaults) as [
    keyof FieldUpdates,
    FieldUpdates[keyof FieldUpdates]
  ][]) {
    const now = current[key]
    if (key === 'tags' && Array.isArray(value) && Array.isArray(now) && now.length > 0) {
      updates.tags = [...new Set([...now.map(String), ...value])]
    } else if (empty(now)) {
      updates[key] = value
    }
  }
  return setFields(text, updates, order)
}

/** ノートからチケットを起こすときの、タイトルのほかの値 */
export interface FromNoteOptions {
  /** 「宿題」の項目の文（その行の最後に「→ リンク」を付ける） */
  homeworkItem?: string | null
  /** 担当者。空なら自分 */
  assignee?: string[]
  /** 期限（YYYY-MM-DD） */
  due?: string | null
}

export interface TaskStoreOptions {
  /** ファイルを OS のごみ箱に移す（削除はこれでだけ行い、完全には消さない） */
  trash?: (path: string) => Promise<void>
  /**
   * このフォルダの ID（既定は個人のフォルダ）。読み込んだ Ticket・Note の key を作るのと、
   * 時間割（個人のフォルダだけ）を付けるかを決めるのに使う。
   * メソッドはフォルダの中のパス（Ticket.fileName）で受け取り、キーの分解と振り分けは FolderRegistry が行う
   */
  folderId?: FolderId
}

/**
 * 1つの tasks/ フォルダのチケットとノートの読み込み・監視・保存・作成・移動・削除と、
 * 分けた部品（src/main/store/）をまとめる役。部品の分け方は docs/architecture.md の「TaskStore の部品」
 */
export class TaskStore {
  private readonly root: string | null
  private readonly ticketsDir: string | null
  private readonly archiveDir: string | null
  private readonly notesDir: string | null
  private readonly tickets = new Map<string, Ticket>()
  private readonly notes = new Map<string, Note>()
  /** notes/ の下のフォルダ（`案件A/定例` の形。空のフォルダも含む） */
  private readonly noteFolders = new Set<string>()
  /** notes/ の下の md 以外のファイル（キーはフォルダの中のパス `notes/案件A/見積書.pdf`）。中身は読まない */
  private readonly noteFiles = new Map<string, NoteFile>()
  private watcher: FSWatcher | null = null
  private emitTimer: NodeJS.Timeout | null = null
  private folderStatus: FolderStatus = 'unset'
  /** このアプリが作ったチケットと、作ったときの中身（空のまま閉じたら削除するため） */
  private readonly createdBySelf = new Map<string, string>()
  /** 繰り返しの次回分を作る処理を、1件ずつ順に行うための待ち行列 */
  private repeatQueue: Promise<unknown> = Promise.resolve()
  /** 起動時に見出しを付け足したファイルの数（画面で案内する） */
  private renamedOnStart = 0
  /** このフォルダの ID（読み込んだ Ticket・Note の key に使う） */
  readonly folderId: FolderId
  /** 時間割（days/）。個人のフォルダだけに付ける。フォルダが選ばれていない・チームのフォルダなら null */
  readonly days: DayStore | null
  /** タグの色（TAGS.md）。フォルダが選ばれていなければ null */
  private readonly tags: TagColorStore | null
  /** メンバーの一覧（MEMBERS.md）。フォルダが選ばれていなければ null */
  private readonly members: MemberStore | null
  /** ルールのファイルとテンプレート。フォルダが選ばれていなければ null */
  private readonly rules: RuleFiles | null
  /** 監視で拾った変更を渡す部品（タグの色・メンバーの一覧・時間割） */
  private readonly parts: readonly WatchedPart[]
  /** ファイルを OS のごみ箱に移す（TaskStoreOptions.trash） */
  private readonly trash: ((path: string) => Promise<void>) | undefined

  constructor(
    private readonly tasksDir: string | null,
    private readonly onChange: (state: FolderState) => void,
    options: TaskStoreOptions = {}
  ) {
    const paths = tasksDir ? folderPaths(tasksDir) : null
    this.root = paths?.root ?? null
    this.ticketsDir = paths?.tickets ?? null
    this.archiveDir = paths?.archive ?? null
    this.notesDir = paths?.notes ?? null
    this.folderId = options.folderId ?? PERSONAL_FOLDER
    this.trash = options.trash

    const host: PartHost = {
      isReady: () => this.folderStatus === 'ready',
      scheduleEmit: () => this.scheduleEmit()
    }
    this.tags = paths ? new TagColorStore(paths.root, host) : null
    this.members = paths ? new MemberStore(paths.root) : null
    this.days = paths && this.folderId === PERSONAL_FOLDER ? new DayStore(paths.days, host) : null
    this.rules = paths
      ? new RuleFiles(paths, { isReady: host.isReady, trash: options.trash })
      : null
    this.parts = [this.tags, this.members, this.days].filter(
      (p): p is TagColorStore | MemberStore | DayStore => p !== null
    )
  }

  getState(): FolderState {
    const tickets = [...this.tickets.values()].sort((a, b) => a.fileName.localeCompare(b.fileName))
    const notes = [...this.notes.values()].sort((a, b) => a.fileName.localeCompare(b.fileName))
    return {
      tasksDir: this.tasksDir,
      folderStatus: this.folderStatus,
      tickets,
      notes,
      noteFolders: [...this.noteFolders].sort((a, b) => a.localeCompare(b, 'ja')),
      noteFiles: [...this.noteFiles.values()].sort((a, b) => a.fileName.localeCompare(b.fileName)),
      ...(this.tags?.snapshot() ?? { tagColors: {}, tagFile: { error: null, conflicts: [] } }),
      ...(this.members?.snapshot() ?? {
        members: null,
        memberFile: { error: null, conflicts: [] }
      }),
      renamedOnStart: this.renamedOnStart,
      days: this.days?.snapshot() ?? {}
    }
  }

  /** フォルダの状態を調べ、使える状態なら全件読み込んで監視を始める */
  async start(): Promise<void> {
    this.folderStatus = this.checkFolder()
    if (this.folderStatus !== 'ready' || !this.ticketsDir) return

    // 監視の準備ができてから全件を読む。逆の順だと、その間に起きた変更を取りこぼす
    // tickets/・archive/ の直下と、notes/ の下（フォルダの中も。md 以外のファイルも）と、部品が受け持つファイル（TAGS.md・MEMBERS.md・days/）を監視する
    // （archive/ と notes/ は後から作られることがあるので、tasks/ から監視し、ほかのフォルダは ignored で除く）
    const root = this.root!
    const dirs = new Set([
      root,
      this.ticketsDir,
      this.archiveDir,
      this.notesDir,
      ...this.parts.flatMap((p) => p.watchedDirs)
    ])
    this.watcher = watch(root, {
      ignoreInitial: true,
      // tasks/ → notes/ → フォルダ（MAX_NOTE_FOLDER_DEPTH 段）の中のファイルまで。
      // 深さを決めないと（chokidar の既定は無制限）、Windows で変更の通知が数秒遅れることがあった
      depth: MAX_NOTE_FOLDER_DEPTH + 1,
      // 同期サービスやエディタが書き込み途中のファイルを読まないよう、落ち着くまで待つ
      awaitWriteFinish: { stabilityThreshold: 200, pollInterval: 50 },
      // chokidar は Windows でも `C:/...` の形でパスを渡すので、正規化してから比べる
      ignored: (path) =>
        !dirs.has(resolve(path)) &&
        this.noteFolderOf(path) === null &&
        this.keyOf(path) === null &&
        this.noteFileOf(path) === null &&
        this.partOf(path) === null
    })
    this.watcher
      .on('add', (path) => void this.loadAny(path).then(() => this.scheduleEmit()))
      .on('change', (path) => void this.loadAny(path).then(() => this.scheduleEmit()))
      .on('unlink', (path) => {
        const key = this.keyOf(path)
        if (key) this.forget(key)
        const file = this.noteFileOf(path)
        if (file) this.noteFiles.delete(file)
        const part = this.partOf(path)
        const done = part ? part.removed(path) : Promise.resolve()
        void done.then(() => this.scheduleEmit())
      })
      .on('addDir', (path) => {
        const folder = this.noteFolderOf(path)
        if (!folder) return
        // リンクにしたフォルダ（とその中）は、起動のときの読み込み（readdir）と同じく木に出さない
        void this.isInsideNotes(path)
          .catch(() => false)
          .then((inside) => {
            if (!inside) return
            this.noteFolders.add(folder)
            this.scheduleEmit()
          })
      })
      .on('unlinkDir', (path) => {
        const folder = this.noteFolderOf(path)
        if (!folder) return
        // フォルダごと消えた・移ったときは、中のフォルダとノートも一覧から外す（ファイルごとの unlink が来ないことがあるため）
        for (const f of [...this.noteFolders]) {
          if (f === folder || f.startsWith(`${folder}/`)) this.noteFolders.delete(f)
        }
        for (const note of [...this.notes.values()]) {
          if (note.folder === folder || note.folder.startsWith(`${folder}/`)) {
            this.forget(note.fileName)
          }
        }
        for (const file of [...this.noteFiles.values()]) {
          if (file.folder === folder || file.folder.startsWith(`${folder}/`)) {
            this.noteFiles.delete(file.fileName)
          }
        }
        this.scheduleEmit()
      })
      .on('error', (error) => console.error('[mokkan] ファイル監視のエラー', error))
    await new Promise<void>((done) => this.watcher?.once('ready', () => done()))

    for (const dir of [this.ticketsDir, this.archiveDir]) {
      if (!dir || !existsSync(dir)) continue
      const entries = await readdir(dir, { withFileTypes: true })
      await Promise.all(
        entries
          .filter((e) => e.isFile() && isTicketFileName(e.name))
          .map((e) => this.load(join(dir, e.name)))
      )
    }
    if (this.notesDir && existsSync(this.notesDir)) await this.loadNotesIn(this.notesDir)
    for (const part of this.parts) await part.loadAll()
  }

  /** そのファイルを受け持つ部品（TAGS.md・MEMBERS.md・days/ のファイル）。チケット・ノートなどなら null */
  private partOf(path: string): WatchedPart | null {
    return this.parts.find((p) => p.owns(path)) ?? null
  }

  /** notes/ の中のフォルダを1つ読み、その下のフォルダもたどる（隠しフォルダは除く）。md 以外のファイルは大きさと更新日時だけ */
  private async loadNotesIn(dir: string): Promise<void> {
    const entries = await readdir(dir, { withFileTypes: true })
    await Promise.all(
      entries.map(async (e) => {
        const path = join(dir, e.name)
        if (e.isFile() && isTicketFileName(e.name)) {
          await this.load(path)
        } else if (e.isFile() && isListedNoteFileName(e.name)) {
          await this.loadNoteFile(path)
        } else if (e.isDirectory()) {
          const folder = this.noteFolderOf(path)
          if (folder === null) return
          this.noteFolders.add(folder)
          await this.loadNotesIn(path)
        }
      })
    )
  }

  /**
   * notes/ の下のフォルダのパスなら、notes/ からのフォルダ（`案件A/定例` の形）を返す
   * notes/ そのもの・notes/ の外・隠しフォルダ（とその中）・MAX_NOTE_FOLDER_DEPTH 段より深いフォルダなら null
   */
  private noteFolderOf(path: string): string | null {
    if (!this.notesDir) return null
    const rel = relative(this.notesDir, resolve(path))
    if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) return null
    const folder = rel.split(sep).join('/')
    return isSafeNoteFolder(folder) && folder.split('/').length <= MAX_NOTE_FOLDER_DEPTH
      ? folder
      : null
  }

  // ---- 検索・点検・被リンク・ずれたリンクを直す（store/fileQuery.ts に、このフォルダの一覧を渡す） ----

  /** チケット・ノート・アーカイブ（検索と点検の対象） */
  private files(): QueryFile[] {
    return [...this.tickets.values(), ...this.notes.values()]
  }

  /** 一覧にあるファイルの中身を読む（検索と点検は、呼ばれるたびに読む） */
  private readonly readText: ReadFileText = (file) =>
    readFile(this.ticketPath(file.fileName), 'utf8')

  /**
   * チケット・ノート・アーカイブを、タイトルと本文から探す（store/fileQuery.ts の searchFiles）
   */
  search(query: string, options: SearchOptions): Promise<SearchHit[]> {
    return searchFiles(this.files(), this.readText, query, options)
  }

  /**
   * ノートの点検（切れたリンク・見直していない知識など）。結果は持ち続けず、ファイルにも書かない
   * @param today 今日（`YYYY-MM-DD`）。既定は現地時刻の今日
   */
  async lint(today = formatDate(new Date())): Promise<LintItem[]> {
    if (this.folderStatus !== 'ready') return []
    // 資料の名前は、Windows と Mac では大文字・小文字を区別しない（isInsideNotes と同じ）
    const noteFiles = noteFileIndex(
      [...this.noteFiles.values()],
      this.folderId,
      process.platform !== 'linux'
    )
    return lintAll(this.files(), this.readText, today, noteFiles)
  }

  /** そのチケット・ノートへのリンク（本文の md のリンクと ID）があるファイル */
  async backlinks(key: string): Promise<Backlink[]> {
    if (this.folderStatus !== 'ready' || !this.has(key)) return []
    return backlinksTo(key, this.files(), this.readText)
  }

  /** そのチケット・ノートを指す ID（id とファイル名の先頭の ID）。一覧にないファイルなら空 */
  idsOf(key: string): string[] {
    const file = this.tickets.get(key) ?? this.notes.get(key)
    return file ? idsOf(file) : []
  }

  /** 本文にその ID を書いているファイル（ほかのフォルダのチケット・ノートへの被リンク） */
  async referencesTo(ids: readonly string[]): Promise<Backlink[]> {
    if (this.folderStatus !== 'ready') return []
    return referencesIn(ids, this.files(), this.readText)
  }

  /**
   * ずれたリンク（点検で見つけたもの）を、リンク先の今のファイルへの相対パスに書き換える（store/fileQuery.ts の fixLinkIn）
   * @param href ファイルに書いてあるリンク先
   */
  fixLink(key: string, href: string): Promise<void> {
    return fixLinkIn(
      this.files(),
      {
        read: (path) => this.readTicket(path),
        save: (path, base, next) => this.saveTicket(path, base, next)
      },
      key,
      href
    )
  }

  /**
   * 起動して読み込んだ後に1回だけ、ファイル名が ID だけ（`ID.md`）のチケットとノートに見出しを付け足す
   * 同期サービスで名前の変更が重なると競合のもとになるので、次のものだけに限る
   * - tickets/ と notes/ の `ID.md`（archive/ は移したときの名前のまま。すでにタイトルがある名前や手で付けた名前は変えない）
   * - 見出しがあり、frontmatter が読めて id がファイル名と同じもの
   * - 作成者（author）が自分か空のもの（他の人が作ったファイルには触れない）。ownOnly なら自分のものだけ
   * - 変える先に同じ名前のファイルがないもの
   * @param userName 自分の名前（設定）
   * @param ownOnly 作成者が空のものは変えない（チームのフォルダ。メンバー全員の mokkan が同じファイルを変えに行かないように）
   * @returns 名前を変えた件数
   */
  async renameUntitledFiles(userName: string, ownOnly = false): Promise<number> {
    if (this.folderStatus !== 'ready') return 0
    const me = userName.trim()
    const mine = (author: string | null): boolean =>
      ownOnly ? me !== '' && author === me : author === null || author === me
    const targets = [...this.tickets.values(), ...this.notes.values()].filter(
      (f) =>
        !('archived' in f && f.archived) &&
        f.fileId !== null &&
        basename(f.fileName) === `${f.fileId}.md` &&
        f.parseError === null &&
        f.id === f.fileId &&
        mine(f.author)
    )
    let count = 0
    for (const f of targets) {
      const name = titledFileName(f.fileId!, f.title)
      if (!name) continue
      const from = this.ticketPath(f.fileName)
      const to = join(dirname(from), name)
      try {
        // rename は Windows では同じ名前のファイルを上書きするので、直前に確かめてから変える。
        // コピーして消す方法は同期サービスで別のファイルになり版の履歴が切れるので使わない（moveTickets と同じ）
        if (existsSync(to)) continue
        await rename(from, to)
        this.forget(f.fileName)
        this.createdBySelf.delete(f.fileName)
        await this.load(to)
        count++
      } catch (error) {
        // 同期中でロックされているなど。次の起動でもう一度試す
        console.error(`[mokkan] ${f.fileName} の名前を変えられませんでした`, error)
      }
    }
    this.renamedOnStart = count
    if (count > 0) this.scheduleEmit()
    return count
  }

  /**
   * タグの色を tasks/TAGS.md に書く（store/tagColorStore.ts）
   * @param hue 色相（0〜359）。null なら指定を外す
   */
  async setTagColor(tag: string, hue: number | null): Promise<void> {
    if (!this.tags) throw new Error('tasks フォルダが使える状態ではありません')
    return this.tags.setTagColor(tag, hue)
  }

  /** 監視で変わったファイルを読み直す（部品が受け持つものは部品に渡す。notes/ の下の md 以外のファイルは大きさと更新日時だけ） */
  private async loadAny(path: string): Promise<void> {
    const part = this.partOf(path)
    if (part) await part.changed(path)
    else if (this.noteFileOf(path)) await this.loadNoteFile(path)
    else if (await this.isInLinkedNoteFolder(path)) return
    else await this.load(path)
  }

  /**
   * notes/ の下の、シンボリックリンク・ジャンクションにしたフォルダの中のファイルか。
   * 監視（chokidar）はリンクの中もたどるが、起動のときの読み込み（readdir）はたどらないので、そろえて読まない
   * （消えたファイルは false にして、load に一覧から外させる）
   */
  private async isInLinkedNoteFolder(path: string): Promise<boolean> {
    const dir = dirname(resolve(path))
    if (!this.notesDir || (dir !== this.notesDir && this.noteFolderOf(dir) === null)) return false
    return !(await this.isInsideNotes(path).catch(() => true))
  }

  // ---- notes/ の下の md 以外のファイル（名前・大きさ・更新日時だけ。中身は読まない・書き換えない） ----

  /**
   * notes/ の下の、ファイルの欄に出すファイルのパスなら、フォルダの中のパス（`notes/案件A/見積書.pdf`）を返す
   * md・隠しファイル・一時ファイル・notes/ の外・隠しフォルダの中・MAX_NOTE_FOLDER_DEPTH 段より深いフォルダの中なら null
   */
  private noteFileOf(path: string): string | null {
    if (!this.notesDir) return null
    const full = resolve(path)
    const name = basename(full)
    if (!isListedNoteFileName(name)) return null
    const dir = dirname(full)
    if (dir === this.notesDir) return noteKey('', name)
    const folder = this.noteFolderOf(dir)
    return folder === null ? null : noteKey(folder, name)
  }

  /**
   * notes/ の下のファイル・フォルダで、notes/ からの途中にシンボリックリンク・ジャンクションのフォルダがないか
   * （chokidar はリンクにしたフォルダの中もたどり、lstat は最後の名前しか見ないので、realpath でつながりを確かめる）
   * @throws ENOENT など（ファイルがない）
   */
  private async isInsideNotes(path: string): Promise<boolean> {
    if (!this.notesDir) return false
    const expected = join(await realpath(this.notesDir), relative(this.notesDir, resolve(path)))
    const actual = await realpath(path)
    // Windows と Mac は名前の大文字・小文字を区別せず、Mac は濁点などの文字の形（NFC と NFD）が変わることがあるので、そろえて比べる
    const same = (p: string): string => {
      const s = p.normalize('NFC')
      return process.platform === 'linux' ? s : s.toLowerCase()
    }
    return same(actual) === same(expected)
  }

  /**
   * md 以外のファイルの大きさと更新日時を読む。ふつうのファイルでなければ（シンボリックリンクなど）出さない。
   * シンボリックリンク・ジャンクションにしたフォルダの中のファイルも出さない
   * （リンクの先は notes/ の外のこともあり、「既定のアプリで開く」でそこを開かないようにする）
   */
  private async loadNoteFile(path: string): Promise<void> {
    const fileName = this.noteFileOf(path)
    if (!fileName) return
    try {
      const stats = await lstat(path)
      if (!stats.isFile() || !(await this.isInsideNotes(path))) {
        this.noteFiles.delete(fileName)
        return
      }
      const { folder, name } = splitNoteKey(fileName)
      this.noteFiles.set(fileName, {
        fileName,
        folderId: this.folderId,
        key: fileKey(this.folderId, fileName),
        folder,
        name,
        size: stats.size,
        modified: stats.mtimeMs
      })
    } catch (error) {
      if (isErrno(error, 'ENOENT')) this.noteFiles.delete(fileName)
      else console.error(`[mokkan] ${fileName} を読めませんでした`, error)
    }
  }

  /**
   * 一覧にある notes/ の下の md 以外のファイルの絶対パス（画面から任意のパスを渡されないようにする）
   * 開く直前にもう一度、ふつうのファイルか（シンボリックリンクなどに置き換わっていないか、途中のフォルダがリンクになっていないか）を確かめる
   * @throws 一覧にない・ふつうのファイルでない・リンクにしたフォルダの中にある
   */
  async noteFilePath(fileName: string): Promise<string> {
    const file = this.noteFiles.get(fileName)
    if (
      !file ||
      !this.notesDir ||
      !isSafeNoteFolder(file.folder) ||
      basename(file.name) !== file.name
    ) {
      throw new Error(`ファイルが見つかりません：${fileName}`)
    }
    const path = join(this.notesDir, ...(file.folder ? file.folder.split('/') : []), file.name)
    const stats = await lstat(path).catch(() => null)
    const inside = stats?.isFile() && (await this.isInsideNotes(path).catch(() => false))
    if (!inside) throw new Error(`ファイルが見つかりません：${file.name}`)
    return path
  }

  /**
   * 一覧にある notes/ の下の md 以外のファイルの中身を読む（右の欄のプレビュー用。書き換えはしない）
   * 開いてから大きさを確かめ、その大きさだけを読む（読んでいる間に大きくなっても、上限を超えて読まない）
   * @param maxBytes これより大きいファイルは読まない
   * @throws 一覧にない・ふつうのファイルでない・大きすぎる
   */
  async readNoteFile(fileName: string, maxBytes: number): Promise<Uint8Array> {
    const handle = await open(await this.noteFilePath(fileName), 'r')
    try {
      const { size } = await handle.stat()
      if (size > maxBytes) {
        throw new Error(`大きいので読みません（${formatFileSize(size)}）：${basename(fileName)}`)
      }
      const buffer = new Uint8Array(size)
      const { bytesRead } = await handle.read(buffer, 0, size, 0)
      return bytesRead === size ? buffer : buffer.slice(0, bytesRead)
    } finally {
      await handle.close()
    }
  }

  async stop(): Promise<void> {
    if (this.emitTimer) clearTimeout(this.emitTimer)
    await this.watcher?.close()
    this.watcher = null
  }

  // ---- ルールのファイルとテンプレート（store/ruleFiles.ts） ----

  /**
   * tickets/ と notes/共通/ を作り、ルールのファイルとテンプレートの見本がなければ原本を置く（既存のファイルには触れない）
   */
  async initFolder(): Promise<void> {
    return this.requireRules('tasks フォルダが選ばれていません').initFolder()
  }

  /** ルールのファイルが、このアプリの原本と同じかを調べる */
  async checkRuleFiles(): Promise<RuleFileStatus[]> {
    return this.requireRules('tasks フォルダが選ばれていません').checkRuleFiles()
  }

  /**
   * 指定したルールのファイルを原本にする（違うものはごみ箱に移してから置く）
   * @param names RULE_FILES・SAMPLE_TEMPLATES の名前。それ以外は受け付けない
   */
  async updateRuleFiles(names: string[]): Promise<RuleFileStatus[]> {
    return this.requireRules().updateRuleFiles(names)
  }

  /** tasks/templates/ のテンプレートの名前を読む（フォルダがなければ空） */
  async listTemplates(): Promise<TemplateList> {
    return this.rules ? this.rules.listTemplates() : { tickets: [], notes: [] }
  }

  private requireRules(message = 'tasks フォルダが使える状態ではありません'): RuleFiles {
    if (!this.rules) throw new Error(message)
    return this.rules
  }

  /** 新規作成に使うテンプレート（name が null なら既定。一覧にない名前は受け付けない） */
  private readChosenTemplate(kind: TemplateKind, name: string | null): Promise<ChosenTemplate> {
    return this.requireRules().chosenTemplate(kind, name)
  }

  /** チケットの既定のテンプレート（TEMPLATE.md。なければ同梱の原本） */
  private ticketTemplate(): Promise<string> {
    return this.requireRules().ticketTemplate()
  }

  /**
   * テンプレートから新しいチケットを作る。同名のファイルがあるときは書かない（排他的な作成）
   * アプリで作るときだけ、着手日に今日・担当者に自分・タグに絞り込みのタグを初めの値として入れる
   * （テンプレートに値が書いてある項目はそのまま。TEMPLATE.md と、AI や手で作るときの決まりは変えない）
   * @param author 作成者（設定の「自分の名前」）。空なら author と assignee の行は空のまま
   * @param tags 初めに付けるタグ（絞り込みでタグを1つだけ選んでいるときのそのタグ）
   * @param templateName tasks/templates/tickets/ のテンプレートの名前。null なら TEMPLATE.md
   */
  async createTicket(
    author = '',
    tags: string[] = [],
    templateName: string | null = null
  ): Promise<string> {
    const template = await this.readChosenTemplate('ticket', templateName)
    const { fileName, text } = await this.writeNewFile('ticket', (id, created) =>
      // 項目の行がない古い TEMPLATE.md でも、RULES.md の並び順の位置に足す
      setDefaultsWhereEmpty(template.fill(id, created), {
        ...newTicketDefaults(author, created),
        ...(tags.length > 0 ? { tags } : {})
      })
    )
    this.createdBySelf.set(fileName, text)
    return fileName
  }

  /**
   * テンプレートから新しいノートを作る。`date` には今日、知識のノートは `reviewed` にも今日を入れる
   * @param author 作成者（設定の「自分の名前」）。空なら author の行は空のまま
   * @param request.template tasks/templates/notes/ のテンプレートの名前。null なら NOTE_TEMPLATE.md
   * @param request.folder 作る先の notes/ の中のフォルダ（あるフォルダだけ）。空文字なら notes/ の直下
   * @returns ノートのキー（`notes/…/ファイル名`）
   */
  async createNote(author = '', request: CreateNoteRequest = {}): Promise<string> {
    const folder = request.folder ?? ''
    if (folder !== '' && !this.noteFolders.has(folder)) {
      throw new Error(`フォルダが見つかりません：${folder}`)
    }
    const template = await this.readChosenTemplate('note', request.template ?? null)
    const { fileName, text } = await this.writeNewFile(
      'note',
      (id, created) => {
        const filled = template.fill(id, created)
        const knowledge = parseNote('x.md', filled).type === 'knowledge'
        const text = setDefaultsWhereEmpty(
          setFields(filled, { date: validDate(request.date ?? null) ?? created }, NOTE_FIELD_ORDER),
          { ...(knowledge ? { reviewed: created } : {}), ...(author ? { author } : {}) },
          NOTE_FIELD_ORDER
        )
        return request.title ? withTitle(text, request.title) : text
      },
      request.title ?? '',
      folder
    )
    this.createdBySelf.set(fileName, text)
    return fileName
  }

  /**
   * notes/ の中にフォルダを作る（すでにあれば作らない）
   * @param parent 作る場所（notes/ の中のあるフォルダ。空文字なら notes/ の直下）
   * @returns 作ったフォルダ（`案件A/定例` の形）
   */
  async createNoteFolder(parent: string, name: string): Promise<string> {
    if (this.folderStatus !== 'ready' || !this.notesDir) {
      throw new Error('tasks フォルダが使える状態ではありません')
    }
    if (parent !== '' && !this.noteFolders.has(parent)) {
      throw new Error(`フォルダが見つかりません：${parent}`)
    }
    const trimmed = name.trim()
    const error = folderNameError(trimmed)
    if (error) throw new Error(error)
    const folder = parent ? `${parent}/${trimmed}` : trimmed
    if (folder.split('/').length > MAX_NOTE_FOLDER_DEPTH) {
      throw new Error(`フォルダは notes/ から${MAX_NOTE_FOLDER_DEPTH}段までにしてください`)
    }
    const path = join(this.notesDir, ...folder.split('/'))
    if (existsSync(path)) throw new Error(`同じ名前のフォルダかファイルがあります：${folder}`)
    await mkdir(path, { recursive: true })
    this.noteFolders.add(folder)
    this.scheduleEmit()
    return folder
  }

  /**
   * ノートを notes/ の中の別のフォルダに移す。ファイル名は変えず、rename で移す（moveTickets と同じ理由）
   * 本文のリンクの相対パスは書き換えない（アプリはリンク先の ID で開くので切れないが、ほかのエディタでは切れる）
   * @param folder 移す先（notes/ の中のあるフォルダ。空文字なら notes/ の直下）
   * @returns 元のキーから、移した後のキーへの対応（同じフォルダなら空）
   */
  async moveNote(key: string, folder: string): Promise<Record<string, string>> {
    const note = this.requireNote(key)
    if (folder !== '' && !this.noteFolders.has(folder)) {
      throw new Error(`フォルダが見つかりません：${folder}`)
    }
    if (note.folder === folder) return {}
    const from = this.ticketPath(key)
    const name = basename(from)
    const newKey = noteKey(folder, name)
    const to = this.pathOf(newKey)
    if (!to) throw new Error(`移せない場所です：${folder}`)
    // rename は Windows では同じ名前のファイルを上書きするので、直前に確かめる
    if (existsSync(to)) throw new Error(`移す先に同じ名前のファイルがあります：${name}`)
    await mkdir(dirname(to), { recursive: true })
    await rename(from, to)
    this.forget(key)
    this.createdBySelf.delete(key)
    await this.load(to)
    this.scheduleEmit()
    return { [key]: newKey }
  }

  /**
   * ノートからチケットを起こし、ノートの「宿題」に `→ [ID](../tickets/ファイル名)` を書き戻す
   * （skill mokkan-creating-tasks-from-notes の手順と同じ）
   * 書き戻すのは「宿題」の見出しがあるノートだけ（知識のノートなどにリンクを書き足さない）
   * チケットには `source` にノートの id を入れ、ノートのタグと、ノートのプロジェクトのタグ
   * （notes/ の直下のフォルダ名。共通/ を除く）を付ける。ファイル名には初めから見出しを付ける
   * （書き戻すリンクが、起動時の名前の付け足しで切れないように）
   * @param noteBase 画面が最後に読んだノートの中身。ファイルがこれと違えば、何も作らずに conflict を返す
   * @param author 作成者（設定の「自分の名前」）
   * @param options.homeworkItem 「宿題」の項目の文。あればその行の最後に付け、なければ（見つからなければ）新しい行を足す
   * @param options.assignee 担当者（宿題の行の「（高橋）」など）。空なら自分を入れる
   * @param options.due 期限
   */
  async createTicketFromNote(
    noteKey: string,
    noteBase: string,
    title: string,
    author = '',
    options: FromNoteOptions = {}
  ): Promise<FromNoteResult<PathRef>> {
    if (!isNoteKey(noteKey)) throw new Error(`ノートではありません：${noteKey}`)
    const current = await this.readTicket(noteKey)
    if (current === null) throw new Error('ノートが見つかりません')
    if (current !== noteBase) return { status: 'conflict', text: current }
    const note = parseNote(noteKey, current, this.folderId)
    if (!note.id) throw new Error('ノートに id がありません')

    const template = await this.ticketTemplate()
    const project = projectTag(note.folder)
    const tags = project && !note.tags.includes(project) ? [...note.tags, project] : note.tags
    let ticketId = ''
    const { fileName } = await this.writeNewFile(
      'ticket',
      (id, created) => {
        ticketId = id
        const filled = setFields(fillTemplate(template, id, created), {
          source: note.id,
          tags,
          ...newTicketDefaults(author, created),
          ...(options.assignee && options.assignee.length > 0
            ? { assignee: assigneeField(options.assignee) }
            : {}),
          ...(options.due ? { due: options.due } : {})
        })
        return withTitle(filled, title)
      },
      title
    )
    // 「宿題」の見出しがないノートには書き戻さない（チケットの source からノートに戻れる）
    if (!hasHomeworkHeading(current)) {
      return { status: 'created', fileName, noteText: current }
    }

    // チケットを作っている間にノートが外部で変わっていたら、上書きせずに知らせる（作ったチケットは残す）
    const link = `[${ticketId}](${markdownLinkDestination(relativeLinkPath(noteKey, fileName))})`
    const item = `${title} → ${link}`
    const notWritten = (reason: string): FromNoteResult<PathRef> => ({
      status: 'not-written-back',
      fileName,
      line: options.homeworkItem ? `- ${options.homeworkItem} → ${link}` : `- ${item}`,
      reason
    })
    const path = this.ticketPath(noteKey)
    try {
      if ((await readFile(path, 'utf8')) !== current) {
        return notWritten('チケットを作っている間に、ノートが外部で変更されました')
      }
      const noteText =
        (options.homeworkItem && attachHomework(current, options.homeworkItem, ` → ${link}`)) ||
        appendHomework(current, item)
      await writeFile(path, noteText)
      await this.load(path)
      this.scheduleEmit()
      return { status: 'created', fileName, noteText }
    } catch (error) {
      return notWritten(`ノートに書き込めませんでした：${(error as Error).message}`)
    }
  }

  /**
   * チケットを完了にする（`status: done` と `done` に今日）。変えるのはその2つの行だけ。
   * 繰り返しがあれば次回分も作る（時間割の「完了」から使う。編集画面で完了にするときと同じ結果にする）
   * @returns 次回分を作った結果。すでに完了していれば何も変えない
   */
  async completeTicket(
    fileName: string,
    today: string,
    author = ''
  ): Promise<RepeatResult<PathRef>> {
    if (fileName.startsWith(ARCHIVE_PREFIX) || isNoteKey(fileName)) {
      throw new Error('アーカイブしたチケットとノートは完了にできません')
    }
    const current = await this.readTicket(fileName)
    if (current === null) throw new Error(`チケットが見つかりません：${fileName}`)
    if (parseTicket(fileName, current, this.folderId).status !== 'done') {
      const result = await this.saveTicket(
        fileName,
        current,
        setFields(current, { status: 'done', done: today })
      )
      if (result.status !== 'saved') {
        throw new Error(
          'チケットがちょうど書き換えられたので、完了にできませんでした。もう一度試してください'
        )
      }
    }
    return this.createNextRepeat(fileName, author)
  }

  /**
   * 完了した繰り返しのチケットの次回分を作る（RULES.md「完了にするとき」）
   * 次回分を作るのは完了の操作をしたアプリだけ。フォルダの監視では作らない（複数人で重ねて作らないため）
   * 完了を取り消しても、作った次回分は消さない。同じ次回分がすでにあれば作らない
   * @param author 作成者（設定の「自分の名前」）
   */
  createNextRepeat(fileName: string, author = ''): Promise<RepeatResult<PathRef>> {
    // ほぼ同時に呼ばれても二重に作らないよう、「すでにあるか」の確認と作成を1件ずつ順に行う
    const run = this.repeatQueue.then(() => this.createNextRepeatNow(fileName, author))
    this.repeatQueue = run.catch(() => undefined)
    return run
  }

  private async createNextRepeatNow(
    fileName: string,
    author: string
  ): Promise<RepeatResult<PathRef>> {
    const current = await this.readTicket(fileName)
    if (current === null) return { status: 'none' }
    const ticket = parseTicket(fileName, current, this.folderId)
    if (ticket.status !== 'done') return { status: 'none' }
    const next = nextSchedule(ticket, validDate(ticket.done) ?? formatDate(new Date()))
    if (!next) return { status: 'none' }
    const existing = findExistingNext(ticket, next, [...this.tickets.values()])
    if (existing) return { status: 'exists', fileName: existing.fileName }

    const template = await this.ticketTemplate()
    const created = await this.writeNewFile('ticket', (id, today) =>
      buildNextTicket(template, id, today, ticket, next, author)
    )
    return { status: 'created', fileName: created.fileName, ...next }
  }

  /**
   * 新しい ID でチケット（tickets/）かノート（notes/）を書く。同名のファイルがあるときは書かない（排他的な作成）
   * @param title タイトルがわかっていれば、ファイル名に付ける（ID_タイトル.md）
   * @param folder ノートを作る notes/ の中のフォルダ（呼ぶ側で、あるフォルダかを確かめておく）
   * @returns キー（ノートは `notes/…/ファイル名`）と書いた中身
   */
  private async writeNewFile(
    kind: 'ticket' | 'note',
    build: (id: string, created: string) => string,
    title = '',
    folder = ''
  ): Promise<{ fileName: string; text: string }> {
    if (this.folderStatus !== 'ready' || !this.ticketsDir || !this.notesDir) {
      throw new Error('tasks フォルダが使える状態ではありません')
    }
    if (!isSafeNoteFolder(folder)) throw new Error(`フォルダの名前が正しくありません：${folder}`)
    const dir =
      kind === 'note' ? join(this.notesDir, ...(folder ? folder.split('/') : [])) : this.ticketsDir
    if (kind === 'note') await mkdir(dir, { recursive: true })
    for (let attempt = 0; attempt < MAX_CREATE_ATTEMPTS; attempt++) {
      const now = new Date()
      const id = generateId(now, randomInt)
      // タイトルがわかっているときは、初めから見出しを付けた名前にする（RULES.md「ファイル名」）
      const name = titledFileName(id, title) ?? `${id}.md`
      // archive/ とノートも含めて、同じ ID のファイルがあれば作り直す（ID はチケットとノートで共通）
      const entries = [...this.tickets.values(), ...this.notes.values()]
      if (entries.some((t) => t.id === id || t.fileId === id)) continue
      const path = join(dir, name)
      const text = build(id, formatDate(now))
      try {
        await writeFile(path, text, { flag: 'wx' })
      } catch (error) {
        if (isErrno(error, 'EEXIST')) continue // IDが重なったらランダムな部分を作り直す
        throw error
      }
      await this.load(path)
      this.scheduleEmit()
      return { fileName: kind === 'note' ? noteKey(folder, name) : name, text }
    }
    throw new Error('IDが重ならない名前を作れませんでした')
  }

  /** チケット（またはノート）のファイルの中身を読む。なくなっていたら null */
  async readTicket(fileName: string): Promise<string | null> {
    if (!this.has(fileName)) return null
    try {
      return await readFile(this.ticketPath(fileName), 'utf8')
    } catch (error) {
      if (isErrno(error, 'ENOENT')) return null
      throw error
    }
  }

  /**
   * チケットを保存する。ファイルの今の中身が baseText と同じときだけ書き込む
   * （最後に読んでから AI や他のエディタ、同期サービスで変わっていたら上書きしない）
   *
   * 限界と、書き込み方を選んだ理由
   * - 確認（読む）と書き込みは別の操作なので、そのわずかな間に外部が書き込むと上書きしてしまう。
   *   ファイルロックは他のツール（AI・エディタ・同期サービス）が従わないので使わず、読んでからすぐ書くことで間隔を短くしている
   * - 一時ファイルに書いて rename で置き換える方法は、書き込み中に落ちても壊れない利点がある。
   *   ただ同期サービスによっては別のファイルとして扱われて版の履歴が切れたり、
   *   Windows では同期やエディタが開いているファイルの置き換えに失敗したりするので、上書きを選んだ
   * - force は「自分の変更で上書きする」を選んだときだけ使う。外部の変更はすべて消える（画面で確認を取る）
   */
  async saveTicket(
    fileName: string,
    baseText: string,
    newText: string,
    force = false
  ): Promise<SaveResult> {
    const current = await this.readTicket(fileName)
    if (current === null) return { status: 'missing' }
    const path = this.ticketPath(fileName)
    if (current !== baseText && !force) return { status: 'conflict', text: current }
    if (current !== newText) {
      await writeFile(path, newText)
      await this.load(path)
      this.scheduleEmit()
    }
    return { status: 'saved', text: newText }
  }

  /**
   * このアプリで作ったばかりで、タイトルも本文も空のまま（ノートはテンプレートのまま）なら削除する
   * 他の人やAIが作ったファイル、作った後に項目を変えたファイルには触れない
   */
  async discardIfEmpty(fileName: string): Promise<boolean> {
    const created = this.createdBySelf.get(fileName)
    const path = created === undefined ? null : this.pathOf(fileName)
    if (created === undefined || path === null) return false
    let current: string
    try {
      current = await readFile(path, 'utf8')
    } catch (error) {
      if (isErrno(error, 'ENOENT')) this.createdBySelf.delete(fileName)
      return false
    }
    const before = splitFrontmatter(created)
    const after = splitFrontmatter(current)
    if (
      !before ||
      !after ||
      before.frontmatter !== after.frontmatter ||
      !(isBlankBody(after.body) || after.body === before.body)
    ) {
      return false
    }
    await unlink(path)
    this.createdBySelf.delete(fileName)
    this.forget(fileName)
    this.scheduleEmit()
    return true
  }

  /** 終了するときなどに、作ったまま空で残っているチケットをまとめて片付ける */
  async discardAllEmpty(): Promise<void> {
    for (const fileName of [...this.createdBySelf.keys()]) {
      try {
        await this.discardIfEmpty(fileName)
      } catch (error) {
        console.error(`[mokkan] ${fileName} を片付けられませんでした`, error)
      }
    }
  }

  /**
   * 完了したチケットを、子孫と一緒に archive/ に移す
   * @returns 元のキーから、移した後のキーへの対応
   * @throws 完了していない・未完了の子孫がある・移す先に同じ名前のファイルがあるとき
   */
  async archiveTicket(key: string): Promise<Record<string, string>> {
    const plan = archivePlan(this.requireTicket(key), [...this.tickets.values()])
    if (!plan.ok) throw new Error(plan.reason)
    return this.moveTickets(plan.tickets, true)
  }

  /**
   * 完了日が cutoff 以前で、子孫もすべて完了しているチケットをまとめて archive/ に移す
   * @returns 元のキーから、移した後のキーへの対応
   */
  async archiveDoneBefore(cutoff: string): Promise<Record<string, string>> {
    return this.moveTickets(bulkArchiveTargets([...this.tickets.values()], cutoff), true)
  }

  /** アーカイブしたチケットを、アーカイブしている子孫と一緒に tickets/ に戻す */
  async restoreTicket(key: string): Promise<Record<string, string>> {
    const targets = restoreTargets(this.requireTicket(key), [...this.tickets.values()])
    if (targets.length === 0) throw new Error('アーカイブしていないチケットです')
    return this.moveTickets(targets, false)
  }

  /**
   * チケットを子孫と一緒に OS のごみ箱に移す（完全には消さない）
   * ノートのキーなら、そのノートだけを移す（起こしたチケットはそのまま残す）
   * @returns ごみ箱に移した件数
   */
  async deleteTicket(key: string): Promise<number> {
    const trash = this.trash
    if (!trash) throw new Error('ごみ箱が使えないので削除できません')
    const keys = isNoteKey(key)
      ? [this.requireNote(key).fileName]
      : deleteTargets(this.requireTicket(key), [...this.tickets.values()]).map((t) => t.fileName)
    for (const k of keys) {
      await trash(this.ticketPath(k))
      this.forget(k)
      this.createdBySelf.delete(k)
    }
    this.scheduleEmit()
    return keys.length
  }

  /** 一覧にあるチケット（またはノート）の絶対パスを返す（画面から任意のパスを渡されないようにする） */
  ticketPath(key: string): string {
    const path = this.has(key) ? this.pathOf(key) : null
    if (path === null) throw new Error(`チケットが見つかりません：${key}`)
    return path
  }

  /** キーから絶対パスを作る。キーの形が正しくなければ null */
  private pathOf(key: string): string | null {
    if (!this.ticketsDir || !this.archiveDir || !this.notesDir) return null
    if (isNoteKey(key)) {
      // ノートは notes/ の中のフォルダを含む。notes/ の外を指さないよう、フォルダの形も確かめる
      const { folder, name } = splitNoteKey(key)
      if (!isSafeNoteFolder(folder) || basename(name) !== name || !isTicketFileName(name)) {
        return null
      }
      return join(this.notesDir, ...(folder ? folder.split('/') : []), name)
    }
    const [dir, name] = key.startsWith(ARCHIVE_PREFIX)
      ? [this.archiveDir, key.slice(ARCHIVE_PREFIX.length)]
      : [this.ticketsDir, key]
    // キーはファイル名だけ（区切り文字を含まない）。念のため確かめる
    if (basename(name) !== name || !isTicketFileName(name)) return null
    return join(dir, name)
  }

  private has(key: string): boolean {
    return this.tickets.has(key) || this.notes.has(key)
  }

  private forget(key: string): void {
    this.tickets.delete(key)
    this.notes.delete(key)
  }

  private requireNote(key: string): Note {
    const note = this.notes.get(key)
    if (!note) throw new Error(`ノートが見つかりません：${key}`)
    return note
  }

  private requireTicket(key: string): Ticket {
    const ticket = this.tickets.get(key)
    if (!ticket) throw new Error(`チケットが見つかりません：${key}`)
    return ticket
  }

  /**
   * チケットを archive/ と tickets/ の間で移す。移す先に同じ名前のファイルがあれば、どれも移さない
   * 一時ファイルは使わず、rename で移す（同期サービスでもフォルダ間の移動として扱われ、版の履歴が続く）
   *
   * 限界
   * - rename は Windows では移す先の同名のファイルを上書きする。上書きしない移し方（コピーして消す）は
   *   同期サービスで別のファイルになり版の履歴が切れるので使わず、移す直前にもう一度確かめて間隔を短くしている
   * - 複数件を移す途中で失敗すると、それまでに移した分は移ったままになる（エラーで件数を知らせる）
   */
  private async moveTickets(
    tickets: Ticket[],
    toArchive: boolean
  ): Promise<Record<string, string>> {
    if (!this.ticketsDir || !this.archiveDir) throw new Error('tasks フォルダが選ばれていません')
    const destDir = toArchive ? this.archiveDir : this.ticketsDir
    const moves = tickets.map((t) => {
      const from = this.ticketPath(t.fileName)
      const name = basename(from)
      return {
        key: t.fileName,
        from,
        to: join(destDir, name),
        newKey: toArchive ? ARCHIVE_PREFIX + name : name
      }
    })
    const clash = moves.find((m) => existsSync(m.to))
    if (clash) throw new Error(`移す先に同じ名前のファイルがあります：${basename(clash.to)}`)
    if (toArchive && moves.length > 0) await mkdir(destDir, { recursive: true })

    const moved: Record<string, string> = {}
    try {
      for (const m of moves) {
        // 確かめてから移すまでに、同期などで同名のファイルが現れることがあるので、直前にもう一度確かめる
        if (existsSync(m.to)) {
          throw new Error(`移す先に同じ名前のファイルがあります：${basename(m.to)}`)
        }
        await rename(m.from, m.to)
        this.tickets.delete(m.key)
        this.createdBySelf.delete(m.key)
        await this.load(m.to)
        moved[m.key] = m.newKey
      }
    } catch (error) {
      const count = Object.keys(moved).length
      if (count === 0) throw error
      throw new Error(`${count} 件を移したところで止まりました：${(error as Error).message}`, {
        cause: error
      })
    } finally {
      if (Object.keys(moved).length > 0) this.scheduleEmit()
    }
    return moved
  }

  /**
   * ファイルのパスからキーを返す
   * tickets/・archive/ の直下の md と、notes/ の下（隠しフォルダを除くフォルダの中も）の md でなければ null
   */
  private keyOf(path: string): string | null {
    const full = resolve(path)
    const name = basename(full)
    if (!isTicketFileName(name)) return null
    const dir = dirname(full)
    if (dir === this.ticketsDir) return name
    if (dir === this.archiveDir) return ARCHIVE_PREFIX + name
    if (dir === this.notesDir) return noteKey('', name)
    const folder = this.noteFolderOf(dir)
    return folder === null ? null : noteKey(folder, name)
  }

  private checkFolder(): FolderStatus {
    if (!this.tasksDir || !this.ticketsDir) return 'unset'
    if (!existsSync(this.tasksDir)) return 'missing'
    if (!existsSync(this.ticketsDir) || !statSync(this.ticketsDir).isDirectory()) {
      return 'not-initialized'
    }
    return 'ready'
  }

  private async load(path: string): Promise<void> {
    const key = this.keyOf(path)
    if (!key) return
    try {
      const [text, stats] = await Promise.all([readFile(path, 'utf8'), stat(path)])
      if (isNoteKey(key)) {
        this.notes.set(key, { ...parseNote(key, text, this.folderId), modified: stats.mtimeMs })
        return
      }
      this.tickets.set(key, {
        // ファイル名の ID はファイル名から読み、パスとキーは archive/ の区別を含めて持つ
        ...parseTicket(basename(path), text, this.folderId),
        fileName: key,
        key: fileKey(this.folderId, key),
        archived: key.startsWith(ARCHIVE_PREFIX),
        modified: stats.mtimeMs
      })
    } catch (error) {
      if (isErrno(error, 'ENOENT')) {
        this.forget(key)
      } else {
        // 同期中でロックされているなど。前の内容のまま残し、次の変更通知で読み直す
        console.error(`[mokkan] ${key} を読めませんでした`, error)
      }
    }
  }

  private scheduleEmit(): void {
    if (this.emitTimer) clearTimeout(this.emitTimer)
    this.emitTimer = setTimeout(() => {
      this.emitTimer = null
      this.onChange(this.getState())
    }, EMIT_DELAY_MS)
  }
}
