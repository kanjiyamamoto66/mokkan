import { useMemo } from 'react'
import type { AppState } from '../../../shared/api'
import { PERSONAL_FOLDER, type FileKey } from '../../../shared/folder'
import type { FolderInfo } from '../../../shared/folders'
import type { FolderLooks } from '../folderStyle'
import { listNotes, type Note } from '../../../shared/note'
import type { NoteFile } from '../../../shared/noteFile'
import {
  calendarItems,
  ganttRows,
  type CalendarItem,
  type GanttRow
} from '../../../shared/schedule'
import type { GanttGrouping } from '../../../shared/schedule'
import type { TagColors } from '../../../shared/tagColor'
import { tagKeys } from '../../../shared/tagKey'
import {
  collectAssignees,
  collectTags,
  formatDate,
  listTickets,
  type Ticket,
  type TicketWarning
} from '../../../shared/ticket'
import {
  activeNoteScope,
  appWarnings,
  effectiveGrouping,
  inNoteScope,
  noteFilesInScope,
  timetableCandidates,
  type NoteScope
} from './listData'
import type { ListPrefs } from './useListPrefs'

export interface ListData {
  /** 今日（YYYY-MM-DD。現地時刻） */
  today: string
  /** 開いているフォルダ（個人のフォルダが先頭） */
  folders: FolderInfo[]
  /** どのフォルダのものかの印の表示名と色。フォルダが1つだけなら null（印を出さない） */
  folderLooks: FolderLooks | null
  /** すべてのフォルダのチケットとノート */
  tickets: Ticket[]
  notes: Note[]
  /** 時間割の候補にするチケット（個人のフォルダのものと、チームのフォルダで自分が担当のもの） */
  timetableTickets: Ticket[]
  /** 個人のフォルダのノート（時間割の予定から探す・議事メモ。時間割は個人のフォルダだけ） */
  personalNotes: Note[]
  noteFolders: string[]
  tagColors: TagColors
  /** 一覧に出すチケット（絞り込みと並び順をかけたもの） */
  visible: Ticket[]
  /** ノートの画面の左の木で選んでいる場所（なくなっていたら1つ上） */
  activeScope: NoteScope
  /** ノートの木の件数に使うノート（フォルダのほかの絞り込みをかけたもの） */
  notesForTree: Note[]
  /** ノートの一覧に出すノート */
  visibleNotes: Note[]
  /** すべてのフォルダの notes/ の下の md 以外のファイル */
  noteFiles: NoteFile[]
  /** ノートの一覧の下の「ファイル」の欄に出すファイル（選んでいる場所の、更新日時の新しい順） */
  visibleNoteFiles: NoteFile[]
  /** タグか種類で絞り込んでいるために出していない、選んでいる場所のファイルの数 */
  hiddenNoteFiles: number
  /** 絞り込みで選べるタグ（ノートのタグも）と担当者 */
  tags: string[]
  assignees: string[]
  /** カレンダーの予定 */
  events: CalendarItem[]
  /** ガントでキーの値ごとにまとめられるキーと、今のまとめ方・行 */
  ganttKeys: string[]
  ganttGrouping: GanttGrouping
  rows: GanttRow[]
  /** 画面の上に出す警告 */
  warnings: TicketWarning[]
  /** チケットの ID とタイトル（一覧の親の表示） */
  titles: Map<string, string>
  /** チケット・ノートのキーとタイトル（「← 戻る」） */
  titleOfKey: Map<FileKey, string>
}

/** AppState と絞り込みから、画面に出す一覧を作る（今の表示に要るものだけを計算する） */
export function useListData(
  state: AppState | null,
  prefs: Pick<ListPrefs, 'view' | 'filter' | 'sort' | 'grouping' | 'noteScope' | 'noteTypes'>
): ListData {
  const { view, filter, sort, grouping, noteScope, noteTypes } = prefs
  const tickets = useMemo(() => state?.tickets ?? [], [state])
  const folders = useMemo(() => state?.folders ?? [], [state])
  const folderLooks = useMemo(
    () =>
      folders.length > 1
        ? new Map(folders.map((f) => [f.id, { label: f.label, hue: f.hue }] as const))
        : null,
    [folders]
  )
  const today = formatDate(new Date())
  const visible = useMemo(
    () => listTickets(tickets, filter, today, sort),
    [tickets, filter, today, sort]
  )
  const notes = useMemo(() => state?.notes ?? [], [state])
  const timetableTickets = useMemo(() => timetableCandidates(tickets, folders), [tickets, folders])
  const personalNotes = useMemo(() => notes.filter((n) => n.folderId === PERSONAL_FOLDER), [notes])
  const noteFolders = useMemo(() => state?.noteFolders ?? [], [state])
  const activeScope = useMemo(() => activeNoteScope(noteScope, folders), [noteScope, folders])
  // 木の件数は、フォルダのほかの絞り込み（タグ・種類）をかけたもので数える。木は mokkan のフォルダごとに分ける
  const notesForTree = useMemo(
    () =>
      view === 'notes' ? listNotes(notes, { tags: filter.tags, folder: '', types: noteTypes }) : [],
    [view, notes, filter.tags, noteTypes]
  )
  const visibleNotes = useMemo(
    () => notesForTree.filter((n) => inNoteScope(n, activeScope)),
    [notesForTree, activeScope]
  )
  const noteFiles = useMemo(() => state?.noteFiles ?? [], [state])
  const filesInScope = useMemo(
    () =>
      view === 'notes'
        ? noteFilesInScope(noteFiles, activeScope, filter.tags.length > 0 || noteTypes.length > 0)
        : { shown: [], hidden: 0 },
    [view, noteFiles, activeScope, filter.tags, noteTypes]
  )
  // タグの絞り込みは全画面で共通なので、ノートのタグも選べるようにする
  const tags = useMemo(() => collectTags([...tickets, ...notes]), [tickets, notes])
  const assignees = useMemo(() => collectAssignees(tickets), [tickets])
  const events = useMemo(
    () => (view === 'calendar' ? calendarItems(tickets, filter, today) : []),
    [view, tickets, filter, today]
  )
  // ガントでキーの値ごとにまとめられるキー。ガントに出るのはチケットだけなので、ノートのタグは含めない
  const ganttKeys = useMemo(() => tagKeys(tickets.flatMap((t) => t.tags)), [tickets])
  const ganttGrouping = useMemo(() => effectiveGrouping(grouping, ganttKeys), [grouping, ganttKeys])
  const rows = useMemo(
    () => (view === 'gantt' ? ganttRows(tickets, filter, ganttGrouping, today) : []),
    [view, tickets, filter, ganttGrouping, today]
  )
  const tagColors = useMemo(() => state?.tagColors ?? {}, [state])
  const warnings = useMemo(
    () => appWarnings(tickets, notes, state?.folders ?? []),
    [tickets, notes, state]
  )
  // 「← 戻る」の戻る先に、notes/ の下のファイルも入れる（タイトルの代わりにファイル名）
  const titleOfKey = useMemo(
    () =>
      new Map([
        ...[...tickets, ...notes].map((f) => [f.key, f.title] as const),
        ...noteFiles.map((f) => [f.key, f.name] as const)
      ]),
    [tickets, notes, noteFiles]
  )
  const titles = useMemo(
    () => new Map(tickets.flatMap((t) => (t.id ? [[t.id, t.title] as const] : []))),
    [tickets]
  )

  return {
    today,
    folders,
    folderLooks,
    tickets,
    notes,
    timetableTickets,
    personalNotes,
    noteFolders,
    tagColors,
    visible,
    activeScope,
    notesForTree,
    visibleNotes,
    noteFiles,
    visibleNoteFiles: filesInScope.shown,
    hiddenNoteFiles: filesInScope.hidden,
    tags,
    assignees,
    events,
    ganttKeys,
    ganttGrouping,
    rows,
    warnings,
    titles,
    titleOfKey
  }
}
