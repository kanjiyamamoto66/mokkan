import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { DEFAULT_FILTER, type ListFilter } from '../../../shared/ticket'
import { pruneFilter, pruneFilterFolders, type FilterChoices } from './listData'

/**
 * 絞り込みを個人設定に残し、起動したときに前回の絞り込みに戻す（自分の分だけ見ていた人は、そのまま始まる）
 * - 戻すのは、フォルダを読み込んだ後に1回だけ。今は使えない値（外したフォルダ・なくなったタグ・いない名前）は外す
 *   （外しただけでは保存し直さず、絞り込みを変えたときに保存する）
 * - 戻す前に絞り込みを変えていたら、そちらを優先する（戻さない）
 * - 戻した後は、変えるたびに保存する。設定でフォルダを外したら、絞り込みからも外す
 * @param choices 絞り込みに使える今の値。フォルダを読み込む前は null
 */
export function useSavedFilter(
  filter: ListFilter,
  setFilter: Dispatch<SetStateAction<ListFilter>>,
  choices: FilterChoices | null
): void {
  // 保存していた絞り込み（undefined は読み込み中、null は保存していない）
  const [saved, setSaved] = useState<ListFilter | null | undefined>(undefined)
  const restored = useRef(false)
  const lastSaved = useRef<string | null>(null)

  useEffect(() => {
    window.api
      .getListFilter()
      .then(setSaved)
      .catch((e) => {
        console.error('[mokkan] 絞り込みの設定を読めませんでした', e)
        setSaved(null)
      })
  }, [])

  // フォルダを読み込んだら1回だけ、前回の絞り込みに戻す
  useEffect(() => {
    if (restored.current || saved === undefined || !choices) return
    restored.current = true
    lastSaved.current = JSON.stringify(saved)
    if (!saved) return
    setFilter((current) => {
      if (JSON.stringify(current) !== JSON.stringify(DEFAULT_FILTER)) return current
      const next = pruneFilter(saved, choices)
      // 外しただけでは保存し直さない（同期のドライブがまだつながっていないなどでチームのフォルダが読めず、
      // そのフォルダのタグが外れたときも、次に読めた起動で戻せるように）。変えたときに保存する
      lastSaved.current = JSON.stringify(next)
      return next
    })
  }, [saved, choices, setFilter])

  // 戻した後は、変えるたびに保存する（同じ中身なら書かない）
  useEffect(() => {
    if (!restored.current) return
    const text = JSON.stringify(filter)
    if (text === lastSaved.current) return
    lastSaved.current = text
    window.api
      .setListFilter(filter)
      .catch((e) => console.error('[mokkan] 絞り込みの設定を保存できませんでした', e))
  }, [filter])

  // 設定でフォルダを外したら、絞り込みからも外す（残すと何も出ない）
  const openFolders = choices?.folders
  useEffect(() => {
    if (!openFolders) return
    setFilter((current) => pruneFilterFolders(current, openFolders))
  }, [openFolders, setFilter])
}
