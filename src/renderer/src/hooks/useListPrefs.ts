import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import type { NoteType } from '../../../shared/note'
import type { PaneView, PaneWidths } from '../../../shared/paneWidth'
import type { GanttGrouping } from '../../../shared/schedule'
import { ALL_NOTES, type NoteScope } from './listData'
import {
  DEFAULT_FILTER,
  DEFAULT_SORT,
  type ListFilter,
  type ListSort
} from '../../../shared/ticket'

export interface ListPrefs {
  /** 今の表示（一覧・カレンダー・ガント・時間割・ノート） */
  view: PaneView
  setView: Dispatch<SetStateAction<PaneView>>
  /** 絞り込み（全画面で共通。個人設定に残し、起動したときに戻すのは useSavedFilter） */
  filter: ListFilter
  setFilter: Dispatch<SetStateAction<ListFilter>>
  /** そのタグの未完了のチケットを一覧に出す（入口のノートの「一覧で見る」） */
  showTagInList: (tag: string) => void
  /** 一覧の並び順（個人設定に保存する） */
  sort: ListSort
  changeSort: (sort: ListSort) => void
  /** ガントのまとめ方 */
  grouping: GanttGrouping
  setGrouping: Dispatch<SetStateAction<GanttGrouping>>
  /** ノートの画面の左の木で選んでいる場所（mokkan のフォルダと、その notes/ の中のフォルダ） */
  noteScope: NoteScope
  setNoteScope: Dispatch<SetStateAction<NoteScope>>
  noteTypes: NoteType[]
  setNoteTypes: Dispatch<SetStateAction<NoteType[]>>
  /** 時間割で見ている日（null なら今日） */
  timetableDate: string | null
  setTimetableDate: Dispatch<SetStateAction<string | null>>
  /** 今の表示の編集画面の幅（個人設定。null なら既定） */
  editorWidth: number | null
  /** 境目をドラッグしている間の幅（保存しない） */
  resizeEditor: (width: number | null) => void
  /** 境目を離したときの幅（保存する） */
  commitEditorWidth: (width: number | null) => void
}

/** 表示の切り替え・絞り込み・並び順・ノートのフォルダ・時間割の日付・編集画面の幅 */
export function useListPrefs(): ListPrefs {
  const [view, setView] = useState<PaneView>('list')
  const [filter, setFilter] = useState<ListFilter>(DEFAULT_FILTER)
  const [sort, setSort] = useState<ListSort>(DEFAULT_SORT)
  const [grouping, setGrouping] = useState<GanttGrouping>('parent')
  const [noteScope, setNoteScope] = useState<NoteScope>(ALL_NOTES)
  const [noteTypes, setNoteTypes] = useState<NoteType[]>([])
  const [timetableDate, setTimetableDate] = useState<string | null>(null)

  // 前回選んだ一覧の並び順（個人設定）を使う。読み込む前に選び直していたら、そちらを優先する
  const sortChosen = useRef(false)
  useEffect(() => {
    window.api
      .getListSort()
      .then((saved) => {
        if (saved && !sortChosen.current) setSort(saved)
      })
      .catch((e) => console.error('[mokkan] 並び順の設定を読めませんでした', e))
  }, [])
  const changeSort = useCallback((next: ListSort) => {
    sortChosen.current = true
    setSort(next)
    window.api
      .setListSort(next)
      .catch((e) => console.error('[mokkan] 並び順の設定を保存できませんでした', e))
  }, [])

  const showTagInList = useCallback((tag: string) => {
    // 入口に出したもの（projectOpenTickets）と同じになるよう、ほかの絞り込みは外し、着手日が先のものも出す
    setFilter({ ...DEFAULT_FILTER, tags: [tag], showFutureStart: true })
    setView('list')
  }, [])

  // 画面ごとの編集画面の幅（個人設定）。境目をドラッグして変えたもの
  const [paneWidths, setPaneWidths] = useState<PaneWidths>({})
  useEffect(() => {
    window.api
      .getPaneWidths()
      .then((saved) => setPaneWidths((now) => ({ ...saved, ...now })))
      .catch((e) => console.error('[mokkan] 編集画面の幅の設定を読めませんでした', e))
  }, [])
  const resizeEditor = useCallback(
    (width: number | null) =>
      setPaneWidths((now) => {
        const next = { ...now }
        if (width === null) delete next[view]
        else next[view] = width
        return next
      }),
    [view]
  )
  const commitEditorWidth = useCallback(
    (width: number | null) => {
      resizeEditor(width)
      window.api
        .setPaneWidth(view, width)
        .catch((e) => console.error('[mokkan] 編集画面の幅を保存できませんでした', e))
    },
    [view, resizeEditor]
  )

  return {
    view,
    setView,
    filter,
    setFilter,
    showTagInList,
    sort,
    changeSort,
    grouping,
    setGrouping,
    noteScope,
    setNoteScope,
    noteTypes,
    setNoteTypes,
    timetableDate,
    setTimetableDate,
    editorWidth: paneWidths[view] ?? null,
    resizeEditor,
    commitEditorWidth
  }
}
