// 開いているフォルダ（個人のフォルダ1つと、チームのフォルダ0個以上）の情報と、その個人設定の確かめ。
// フォルダの ID とファイルのキーは folder.ts。どれも完結した tasks/ で、ファイルにフォルダの ID は書かない

import type { FolderStatus } from './api'
import { PERSONAL_FOLDER, type FolderId } from './folder'
import { autoHue, type TagColors } from './tagColor'
import type { TicketWarning } from './ticket'

/** 個人のフォルダ（必ず1つ。時間割を持つ）か、チームのフォルダか */
export type FolderKind = 'personal' | 'team'

/** 画面に送る、開いているフォルダごとの状態 */
export interface FolderInfo {
  id: FolderId
  kind: FolderKind
  /** 表示名（個人設定。既定はフォルダの名前） */
  label: string
  /** 色（色相 0〜359。個人設定。既定は表示名から決める） */
  hue: number
  /** 色を選んでいるか（false なら表示名から決めた色） */
  hueChosen: boolean
  /** フォルダの場所。個人のフォルダがまだ選ばれていなければ null */
  tasksDir: string | null
  status: FolderStatus
  /** このフォルダで使う自分の名前（作成者・「自分」の絞り込み・起動時の名前の付け足し）。既定は全体の名前 */
  userName: string
  /** このフォルダだけの自分の名前（チームのフォルダの個人設定）。なければ null（全体の名前を使う） */
  ownUserName: string | null
  /** 起動時に、ID だけのファイル名に見出しを付け足した件数 */
  renamedOnStart: number
  /** notes/ の下のフォルダ（空のフォルダも含む。`案件A/定例` の形） */
  noteFolders: string[]
  /** そのフォルダの TAGS.md の確認が必要なこと（読めない理由と、同期サービスの競合コピーのファイル名） */
  tagFile: { error: string | null; conflicts: string[] }
  /** tasks/MEMBERS.md のメンバーの名前（書いた順）。ファイルがない・名前がなければ null（一覧を使わない） */
  members: string[] | null
  /** MEMBERS.md の確認が必要なこと（読めない理由と、同期サービスの競合コピーのファイル名） */
  memberFile: { error: string | null; conflicts: string[] }
}

/** 設定ファイルに保存する、チームのフォルダ（表示名・色・自分の名前は、なければ既定） */
export interface TeamFolderSetting {
  path: string
  label?: string
  hue?: number
  /** このフォルダだけの自分の名前。なければ全体の名前 */
  userName?: string
}

/** 設定ファイルに保存する、フォルダの表示名と色（個人のフォルダの分） */
export interface FolderPrefs {
  label?: string
  hue?: number
}

/** 表示名と色の変更。書いていない項目はそのまま、null の項目は既定に戻す */
export interface FolderLookPatch {
  label?: string | null
  hue?: number | null
}

/** 保存している表示名と色に、変更を当てる */
export function applyFolderLook(prefs: FolderPrefs, patch: FolderLookPatch): FolderPrefs {
  const next: FolderPrefs = { ...prefs }
  if (patch.label === null) delete next.label
  else if (patch.label !== undefined) next.label = patch.label
  if (patch.hue === null) delete next.hue
  else if (patch.hue !== undefined) next.hue = patch.hue
  return next
}

/** 表示名の長さの上限 */
export const MAX_FOLDER_LABEL = 40

/** 表示名が使えないときの理由。使えれば null（前後の空白は呼ぶ側で除く） */
export function folderLabelError(label: string): string | null {
  if (label === '') return '表示名が空です'
  if ([...label].length > MAX_FOLDER_LABEL)
    return `表示名は${MAX_FOLDER_LABEL}文字までにしてください`
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(label)) return '表示名に改行などの制御文字は使えません'
  return null
}

/** 色相として使える値か（0〜359 の整数） */
export function isHue(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 359
}

/**
 * 表示名に、個人のフォルダかチームのフォルダかを添える（`teamA（チーム）`）。
 * 表示名にもう「個人」「チーム」の言葉があれば添えない（既定の表示名「個人」が「個人（個人）」にならないように）
 */
export function labelWithKind(label: string, kind: FolderKind): string {
  const word = kind === 'personal' ? '個人' : 'チーム'
  return label.includes(word) ? label : `${label}（${word}）`
}

/**
 * 表示名の既定。フォルダの名前で、`tasks` なら1つ上のフォルダの名前（`C:\同期\チームA\tasks` → `チームA`）
 * （使い方の案内どおりにどのフォルダも `tasks` と名付けると、どれも同じ表示名になって見分けられないため）
 */
export function defaultFolderLabel(path: string): string {
  const parts = path.split(/[\\/]+/).filter((p) => p !== '')
  const name = parts.at(-1) ?? path
  if (name.toLowerCase() === 'tasks' && parts.length >= 2) {
    const parent = parts.at(-2)!
    // ドライブ（`C:`）だけのときは使わない
    if (!/^[a-z]:$/i.test(parent)) return parent
  }
  return name
}

/** 色を選んでいないフォルダの色を、ほかのフォルダの色から離すときの、色相の差の下限 */
const MIN_HUE_GAP = 40

/**
 * 色を選んでいないフォルダの色相を、並びの前のフォルダ（と色を選んだフォルダ）の色相から離す
 * （表示名から決めた色が近いと、一覧の印や絞り込みで見分けにくいため）。選んだ色は変えない
 */
export function spreadHues<T extends { hue: number; hueChosen: boolean }>(
  looks: readonly T[]
): T[] {
  const distance = (a: number, b: number): number => {
    const d = Math.abs(a - b) % 360
    return Math.min(d, 360 - d)
  }
  const taken = looks.filter((l) => l.hueChosen).map((l) => l.hue)
  return looks.map((look) => {
    if (look.hueChosen) return look
    let hue = look.hue
    // 黄金角に近い 135 度ずつずらし、空いている色相を探す（見つからなければ最初の色のまま）
    for (let i = 0; i < 8 && taken.some((t) => distance(t, hue) < MIN_HUE_GAP); i++) {
      hue = (hue + 135) % 360
    }
    if (taken.some((t) => distance(t, hue) < MIN_HUE_GAP)) hue = look.hue
    taken.push(hue)
    return hue === look.hue ? look : { ...look, hue }
  })
}

/** 表示名と色を、保存した値か既定で決める */
export function folderLook(
  prefs: FolderPrefs,
  fallbackLabel: string
): { label: string; hue: number; hueChosen: boolean } {
  const label = prefs.label && folderLabelError(prefs.label) === null ? prefs.label : fallbackLabel
  return isHue(prefs.hue)
    ? { label, hue: prefs.hue, hueChosen: true }
    : { label, hue: autoHue(label), hueChosen: false }
}

/** 設定ファイルの表示名と色を確かめる（使えない値は捨てる） */
export function asFolderPrefs(value: unknown): FolderPrefs {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const { label, hue } = value as Record<string, unknown>
  return {
    ...(typeof label === 'string' && folderLabelError(label) === null ? { label } : {}),
    ...(isHue(hue) ? { hue } : {})
  }
}

/** 自分の名前の長さの上限 */
export const MAX_USER_NAME_LENGTH = 100

/** 自分の名前が使えないときの理由。使えれば null（前後の空白は呼ぶ側で除く。空は「名前なし」として呼ぶ側で扱う） */
export function userNameError(name: string): string | null {
  // frontmatter の1行に書くので、改行などの制御文字は受け付けない
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(name)) return '名前に改行などの制御文字は使えません'
  if (name.length > MAX_USER_NAME_LENGTH) {
    return `名前は${MAX_USER_NAME_LENGTH}文字までにしてください`
  }
  return null
}

/** 設定ファイルのチームのフォルダの一覧を確かめる（場所が文字でないものは捨てる。使えない値は捨てる） */
export function asTeamFolders(value: unknown): TeamFolderSetting[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((item): TeamFolderSetting[] => {
    if (!item || typeof item !== 'object') return []
    const { path, userName } = item as Record<string, unknown>
    if (typeof path !== 'string' || path.trim() === '') return []
    const ownName =
      typeof userName === 'string' && userName.trim() !== '' && userNameError(userName) === null
        ? { userName: userName.trim() }
        : {}
    return [{ path, ...asFolderPrefs(item), ...ownName }]
  })
}

/**
 * 「自分」の絞り込みに使う名前（全体の名前と、チームのフォルダごとの名前。空と重なりは除く）
 * どのフォルダのチケットでも、どれかの名前が担当に入っていれば「自分」のものとして出す
 */
export function myNames(userName: string, folders: readonly FolderInfo[]): string[] {
  return [...new Set([userName, ...folders.map((f) => f.userName)].filter((n) => n !== ''))]
}

/**
 * 新しいチケットを作る先のフォルダ。絞り込みで選んでいるフォルダ（使える状態のもの）に作り、
 * 選んでいなければ個人のフォルダ。いくつか選んでいるときは、個人のフォルダがあればそこ、なければ並びの先のもの
 */
export function createFolder(
  filterFolders: readonly FolderId[],
  folders: readonly FolderInfo[]
): FolderId {
  const chosen = folders.filter((f) => filterFolders.includes(f.id) && f.status === 'ready')
  return (chosen.find((f) => f.kind === 'personal') ?? chosen[0])?.id ?? PERSONAL_FOLDER
}

/**
 * まとめてアーカイブするフォルダ。絞り込みで選んでいるフォルダのうち使える状態のもので、選んでいなければ個人のフォルダだけ
 * （チームのフォルダのチケットは共有しているので、ほかの人のものまで黙って移さない。移すときはフォルダを選んでもらう）
 */
export function archiveFolders(
  filterFolders: readonly FolderId[],
  folders: readonly FolderInfo[]
): FolderId[] {
  if (filterFolders.length === 0) return [PERSONAL_FOLDER]
  return folders
    .filter((f) => filterFolders.includes(f.id) && f.status === 'ready')
    .map((f) => f.id)
}

/**
 * 画面に出すタグの色。個人のフォルダの TAGS.md を優先し、なければチームのフォルダ（並びの順）の色
 * （画面で選んだ色は個人の TAGS.md にだけ書くので、チームの共有ファイルは変えずに自分の色で見られる）
 */
export function mergeTagColors(
  folders: ReadonlyArray<{ kind: FolderKind; tagColors: TagColors }>
): TagColors {
  const ordered = [
    ...folders.filter((f) => f.kind === 'personal'),
    ...folders.filter((f) => f.kind === 'team')
  ]
  const merged: TagColors = {}
  for (const folder of ordered.reverse()) Object.assign(merged, folder.tagColors)
  return merged
}

/** 個人のフォルダの情報（並びの先頭）。なければ null */
export function personalFolder(folders: readonly FolderInfo[]): FolderInfo | null {
  return folders.find((f) => f.id === PERSONAL_FOLDER) ?? null
}

/**
 * フォルダごとの警告（チームのフォルダが見つからない・準備されていない、TAGS.md と MEMBERS.md の問題）
 * 個人のフォルダが使えないときは、設定の画面（FolderSetup）で案内するので、ここでは出さない
 * フォルダが2つ以上あるときは、どのフォルダのことかを表示名で添える
 */
export function folderWarnings(folders: readonly FolderInfo[]): TicketWarning[] {
  const many = folders.length > 1
  const list: TicketWarning[] = []
  for (const f of folders) {
    const where = many ? `「${f.label}」の` : ''
    if (f.kind === 'team' && f.status === 'missing') {
      list.push({
        kind: 'folder',
        message: `チームのフォルダ「${f.label}」が見つかりません（${f.tasksDir}）。同期が外れていないか、場所が変わっていないかを確かめ、戻ったら設定の「フォルダ」で「開き直す」を押してください。ほかのフォルダはそのまま使えます`,
        keys: []
      })
    }
    if (f.kind === 'team' && f.status === 'not-initialized') {
      list.push({
        kind: 'folder',
        message: `チームのフォルダ「${f.label}」に tickets/ がありません。設定の画面で「準備する」を押すと使えるようになります`,
        keys: []
      })
    }
    // TAGS.md（タグの色）は開いて直す画面がないので、ファイル名は文で出す
    if (f.tagFile.error) {
      list.push({ kind: 'tags-file', message: `${where}${f.tagFile.error}`, keys: [] })
    }
    if (f.tagFile.conflicts.length > 0) {
      list.push({
        kind: 'tags-file',
        message: `${where}タグの色のファイルの競合コピーがあります（${f.tagFile.conflicts.join('・')}）。中身を TAGS.md にまとめてから消してください`,
        keys: []
      })
    }
    if (f.memberFile.error) {
      list.push({ kind: 'members-file', message: `${where}${f.memberFile.error}`, keys: [] })
    }
    if (f.memberFile.conflicts.length > 0) {
      list.push({
        kind: 'members-file',
        message: `${where}メンバーの一覧のファイルの競合コピーがあります（${f.memberFile.conflicts.join('・')}）。中身を MEMBERS.md にまとめてから消してください`,
        keys: []
      })
    }
  }
  return list
}
