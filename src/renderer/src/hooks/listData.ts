// AppState から画面の一覧を作るときの計算（useListData が使う。React に依らないので Node でテストする）

import { PERSONAL_FOLDER, splitFileKey, type FolderId } from '../../../shared/folder'
import { folderWarnings, type FolderInfo } from '../../../shared/folders'
import { memberWarnings } from '../../../shared/members'
import type { Note } from '../../../shared/note'
import { compareNoteFiles, type NoteFile } from '../../../shared/noteFile'
import { groupingKey, type GanttGrouping } from '../../../shared/schedule'
import {
  DEFAULT_FILTER,
  UNASSIGNED,
  findWarnings,
  type ListFilter,
  type Ticket,
  type TicketWarning
} from '../../../shared/ticket'

/**
 * ノートの画面の左の木で選んでいる場所。folder は mokkan のフォルダ（個人・チーム）、path はその notes/ の中の
 * フォルダ（`案件A/定例`。空文字なら notes/ のすべて）。folder が null なら、すべてのフォルダのすべてのノート
 */
export interface NoteScope {
  folder: FolderId | null
  path: string
}

/** すべてのフォルダのすべてのノート */
export const ALL_NOTES: NoteScope = { folder: null, path: '' }

/**
 * 選んでいた場所。フォルダが外れた・notes/ の中のフォルダがなくなった（外部で消した・名前を変えたなど）ときは、
 * 1つ上（フォルダのすべて、それもなければすべて）に戻す。フォルダが1つだけなら、そのフォルダのすべては「すべて」
 */
export function activeNoteScope(scope: NoteScope, folders: readonly FolderInfo[]): NoteScope {
  const folder = folders.find((f) => f.id === scope.folder)
  if (!folder) return ALL_NOTES
  const path = folder.noteFolders.includes(scope.path) ? scope.path : ''
  if (path === '' && folders.length === 1) return ALL_NOTES
  return { folder: folder.id, path }
}

/** ノートの画面に出すノートか（選んでいる mokkan のフォルダと、その notes/ の中のフォルダ） */
export function inNoteScope(
  note: { folderId: FolderId; folder: string },
  scope: NoteScope
): boolean {
  if (scope.folder === null) return true
  if (note.folderId !== scope.folder) return false
  return scope.path === '' || note.folder === scope.path || note.folder.startsWith(`${scope.path}/`)
}

/**
 * ノートの画面の「ファイル」の欄に出す、notes/ の下の md 以外のファイル（選んでいる場所の、更新日時の新しい順）。
 * タグか種類で絞り込んでいるときは出さず、選んでいる場所にあるファイルの数を hidden で返す
 * （ファイルにはタグも種類もないので、絞り込みに合うものがない）
 */
export function noteFilesInScope(
  files: readonly NoteFile[],
  scope: NoteScope,
  filtering: boolean
): { shown: NoteFile[]; hidden: number } {
  const inScope = files.filter((f) => inNoteScope(f, scope))
  return filtering
    ? { shown: [], hidden: inScope.length }
    : { shown: [...inScope].sort(compareNoteFiles), hidden: 0 }
}

/** ガントのまとめ方。キーの値ごとにまとめていたキーのタグがなくなったら、タグごとに戻す */
export function effectiveGrouping(grouping: GanttGrouping, keys: readonly string[]): GanttGrouping {
  const key = groupingKey(grouping)
  return key !== null && !keys.includes(key) ? 'tag' : grouping
}

/**
 * 画面の上に出す警告（チケット・ノートの警告と、フォルダごとの警告〔チームのフォルダが見つからない・TAGS.md の問題〕）
 */
/** 文の中で個人のフォルダを指す言い方（既定の表示名「個人」なら「個人のフォルダ「個人」」と重ねない） */
function personalFolderName(label: string): string {
  return label.includes('個人') ? `「${label}」` : `個人のフォルダ「${label}」`
}

export function appWarnings(
  tickets: readonly Ticket[],
  notes: readonly Note[],
  folders: readonly FolderInfo[]
): TicketWarning[] {
  const labels = new Map(folders.map((f) => [f.id, f.label]))
  const warnings = findWarnings([...tickets], [...notes]).map((w) => {
    // 同じ ID がフォルダをまたいでいるときは、どのフォルダかを添える（チームの人と同じ ID を作った、など）
    if (w.kind !== 'duplicate-id') return w
    const inFolders = [...new Set(w.keys.map((k) => splitFileKey(k).folder))]
    if (inFolders.length < 2) return w
    const names = inFolders.map((f) => `「${labels.get(f) ?? f}」`).join('と')
    // どちらを直せばよいかを添える。個人のフォルダのものはほかの人と共有していないので、そちらを直す
    const personal = inFolders.includes(PERSONAL_FOLDER)
    const fix = personal
      ? `${personalFolderName(labels.get(PERSONAL_FOLDER) ?? PERSONAL_FOLDER)}のほうの id とファイル名の先頭の ID を、新しい ID に直してください（そのファイルを指しているリンクや ID も直します）`
      : 'どちらかのフォルダのメンバーと相談して、片方の id とファイル名の先頭の ID を新しい ID に直してください'
    return {
      ...w,
      message: w.message.replace(
        '競合コピーかもしれません',
        `フォルダ${names}にまたがっています。ID はフォルダをまたいでも重ならないようにします。${fix}`
      )
    }
  })
  // メンバーの一覧（MEMBERS.md）があるフォルダの、一覧にない担当者。フォルダが2つ以上なら、どのフォルダかを添える
  const members = new Map(
    folders.flatMap((f) => (f.members ? [[f.id as string, f.members] as const] : []))
  )
  const memberLabels = folders.length > 1 ? new Map<string, string>(labels) : undefined
  return [
    ...warnings,
    ...memberWarnings(tickets, members, memberLabels),
    ...folderWarnings(folders)
  ]
}

/**
 * 時間割の候補にするチケット：個人のフォルダのものと、チームのフォルダで自分（そのフォルダの自分の名前）が
 * 担当のもの。チームのフォルダのほかの人のチケットは、「ほかのチケットを置く」で探して置く
 */
export function timetableCandidates(
  tickets: readonly Ticket[],
  folders: readonly FolderInfo[]
): Ticket[] {
  const names = new Map(folders.map((f) => [f.id, f.userName]))
  return tickets.filter((t) => {
    if (t.folderId === PERSONAL_FOLDER) return true
    const me = names.get(t.folderId)
    return !!me && t.assignee.includes(me)
  })
}

/** 絞り込みに使える今の値（開いているフォルダ・あるタグ・担当者の名前と自分の名前） */
export interface FilterChoices {
  folders: readonly FolderId[]
  tags: readonly string[]
  names: readonly string[]
}

/**
 * 保存しておいた絞り込みから、今は使えない値（外したフォルダ・なくなったタグ・いない名前）を外す
 * （起動したときに前回の絞り込みに戻すとき。残すと、何も出ない一覧になる）。何も外さなければ同じものを返す
 * 「未割り当て」（UNASSIGNED）はいつも残す
 */
export function pruneFilter(filter: ListFilter, choices: FilterChoices): ListFilter {
  const folders = filter.folders.filter((f) => choices.folders.includes(f))
  const tags = filter.tags.filter((t) => choices.tags.includes(t))
  const assignees = filter.assignees.filter((a) => a === UNASSIGNED || choices.names.includes(a))
  if (
    folders.length === filter.folders.length &&
    tags.length === filter.tags.length &&
    assignees.length === filter.assignees.length
  ) {
    return filter
  }
  return { ...filter, folders, tags, assignees }
}

/**
 * 絞り込んでいるか（「絞り込みを解除」と「絞り込み中」を出すか）。並び順は絞り込みに入れない
 * @param tagsOnly タグだけを見る（ノートの一覧。ほかの条件はノートに効かないので）
 */
export function isFiltering(filter: ListFilter, tagsOnly = false): boolean {
  if (tagsOnly) return filter.tags.length > 0
  return (
    filter.folders.length > 0 ||
    filter.statuses.length > 0 ||
    filter.tags.length > 0 ||
    filter.priorities.length > 0 ||
    filter.assignees.length > 0 ||
    filter.showFutureStart !== DEFAULT_FILTER.showFutureStart ||
    filter.showDone !== DEFAULT_FILTER.showDone ||
    filter.showArchived !== DEFAULT_FILTER.showArchived
  )
}

/**
 * 絞り込みを解除した後の条件（すべて既定に戻す）
 * @param tagsOnly タグだけを外す（ノートの一覧）
 */
export function clearedFilter(filter: ListFilter, tagsOnly = false): ListFilter {
  return tagsOnly ? { ...filter, tags: [] } : { ...DEFAULT_FILTER }
}

/** 絞り込みのフォルダから、開いていないフォルダを外す（設定でフォルダを外したとき）。何も外さなければ同じものを返す */
export function pruneFilterFolders(filter: ListFilter, folders: readonly FolderId[]): ListFilter {
  const kept = filter.folders.filter((f) => folders.includes(f))
  return kept.length === filter.folders.length ? filter : { ...filter, folders: kept }
}
