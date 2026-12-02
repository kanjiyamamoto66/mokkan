import { useCallback, useEffect, useRef, useState } from 'react'
import type { KeyMoves } from '../../../shared/api'
import type { FileKey, FolderId } from '../../../shared/folder'
import { afterClose } from '../editor/closing'
import { isBackKey } from '../keys'
import {
  backTargetOf,
  historyBefore,
  inOpenFolder,
  movedHistory,
  movedSelection,
  pushHistory,
  type Selection
} from './selection'

/** 検索の結果から開いたときに、本文で探して選ぶ語 */
export interface Jump {
  key: FileKey
  term: string
  nonce: number
}

export interface SelectionState {
  /** 編集画面で開いているもの。閉じていれば null */
  selected: Selection | null
  /** 開くものを切り替え、今開いているものを戻る先に積む */
  select: (next: Selection) => void
  /** 開く（作ったばかりでないもの） */
  open: (key: FileKey) => void
  /** 検索の結果から開く（本文で当たった語を選ぶ） */
  openFromSearch: (key: FileKey, term: string) => void
  /** 検索の結果から開いたときの語（開いているものの分だけ） */
  jump: Jump | undefined
  /** 編集画面を閉じる（履歴も消す） */
  close: () => void
  /** アーカイブ・戻すでファイルを移したら、開いているものと履歴を移した先にする */
  applyMoved: (moved: KeyMoves) => void
  /** 「← 戻る」で戻る（戻る先がなければ undefined） */
  goBack: (() => void) | undefined
  /** 戻る先のタイトル（戻る先がなければ undefined） */
  backLabel: string | undefined
}

/**
 * 編集画面で開くものと「← 戻る」の履歴
 * @param titleOfKey 今あるチケット・ノートのキーとタイトル（なくなったものは戻る先にしない）
 * @param openFolders 開いているフォルダの ID（外したフォルダのファイルを開いていたら閉じる）
 * @param onError 閉じたものの保存や片付けに失敗したとき
 */
export function useSelection(
  titleOfKey: ReadonlyMap<FileKey, string>,
  openFolders: readonly FolderId[],
  onError: (message: string) => void
): SelectionState {
  const [selected, setSelected] = useState<Selection | null>(null)
  /** 「← 戻る」で戻る先（直前に開いていたチケットやノートのキー。新しいものが最後） */
  const [history, setHistory] = useState<FileKey[]>([])
  const selectedRef = useRef<Selection | null>(null)
  useEffect(() => {
    selectedRef.current = selected
  }, [selected])

  const select = useCallback((next: Selection) => {
    const cur = selectedRef.current
    if (cur?.key === next.key) return
    if (cur) setHistory((h) => pushHistory(h, cur.key, next.key))
    selectedRef.current = next
    setSelected(next)
  }, [])

  const applyMoved = useCallback((moved: KeyMoves) => {
    setSelected((cur) => movedSelection(cur, moved))
    setHistory((h) => movedHistory(h, moved))
  }, [])

  const open = useCallback((key: FileKey) => select({ key, isNew: false }), [select])

  const [jump, setJump] = useState<Jump | null>(null)
  const openFromSearch = useCallback(
    (key: FileKey, term: string) => {
      setJump({ key, term, nonce: Date.now() })
      select({ key, isNew: false })
    },
    [select]
  )

  const close = useCallback(() => {
    selectedRef.current = null
    setSelected(null)
    setHistory([])
  }, [])

  // 別のチケットに切り替えたり閉じたりしたら、前のチケットの保存を待ち、空の新規チケットなら片付ける
  const previous = useRef<Selection | null>(null)
  useEffect(() => {
    const prev = previous.current
    previous.current = selected
    if (prev && prev.key !== selected?.key) {
      void afterClose(prev.key, prev.isNew).catch((e) => onError((e as Error).message))
    }
  }, [selected, onError])

  // 設定でチームのフォルダを外したら、そのフォルダのファイルの編集画面を閉じる。
  // 外したフォルダが一覧から消えたその描画で、もう編集画面に渡さない（effect で閉じるのを待つと、その前に
  // 編集画面が外の変更を確かめに読みに行き、「まだ準備ができていません」になる）
  const shown =
    selected && (openFolders.length === 0 || inOpenFolder(selected.key, openFolders))
      ? selected
      : null
  // 選択と履歴も消す。空の新規チケットの片付けはフォルダを閉じるときに済んでいるので、
  // 閉じた後の片付け（afterClose）は呼ばない（呼ぶと、もう開いていないフォルダを指して同じエラーになる）
  useEffect(() => {
    const cur = selectedRef.current
    if (!cur || openFolders.length === 0 || inOpenFolder(cur.key, openFolders)) return
    previous.current = null
    selectedRef.current = null
    setSelected(null)
    setHistory((h) => h.filter((k) => inOpenFolder(k, openFolders)))
  }, [openFolders])

  const backTarget = backTargetOf(history, selected?.key ?? null, (k) => titleOfKey.has(k))
  const goBack = useCallback(() => {
    if (!backTarget) return
    setHistory((h) => historyBefore(h, backTarget))
    selectedRef.current = { key: backTarget, isNew: false }
    setSelected({ key: backTarget, isNew: false })
  }, [backTarget])

  // Alt+←（Mac は ⌘[）とマウスの「戻る」ボタンでも戻る
  useEffect(() => {
    if (!backTarget) return
    const onKeyDown = (e: KeyboardEvent): void => {
      if (isBackKey(e)) {
        e.preventDefault()
        goBack()
      }
    }
    const onMouseUp = (e: MouseEvent): void => {
      if (e.button === 3) {
        e.preventDefault()
        goBack()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('mouseup', onMouseUp)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('mouseup', onMouseUp)
    }
  }, [backTarget, goBack])

  return {
    selected: shown,
    select,
    open,
    openFromSearch,
    jump: shown && jump?.key === shown.key ? jump : undefined,
    close,
    applyMoved,
    goBack: backTarget ? goBack : undefined,
    backLabel: backTarget ? titleOfKey.get(backTarget) || '（タイトルなし）' : undefined
  }
}
