// 編集画面の「このノート（チケット）へのリンク」。本文の md のリンクと ID で、このファイルを指しているもの
// ほかのフォルダ（個人・チーム）から ID の文字で指しているものも出し、フォルダの印を添える
// 本文は持ち続けない決まりなので、開いたときとファイルが変わったときに裏方がファイルを読んで数える
// 編集画面はファイルごとに作り直す（TicketEditor の key）ので、fileKey は変わらない

import { splitFileKey, type FileKey } from '../../../shared/folder'
import { useEffect, useRef, useState } from 'react'
import type { Backlink } from '../../../shared/lint'
import type { FolderLooks } from '../folderStyle'
import FolderBadge from './FolderBadge'

/** ファイルが変わってから数え直すまでの時間（入力中の保存のたびに読まないように） */
const RELOAD_DELAY_MS = 800

interface Props {
  fileKey: FileKey
  isNote: boolean
  /** ファイルが変わるたびに変わる値。変わったら数え直す */
  stamp: unknown
  /** フォルダの表示名と色。フォルダが1つだけなら null */
  folderLooks: FolderLooks | null
  onOpen: (key: FileKey) => void
}

function Backlinks({
  fileKey,
  isNote,
  stamp,
  folderLooks,
  onOpen
}: Props): React.JSX.Element | null {
  const [links, setLinks] = useState<Backlink[] | null>(null)
  const { folder } = splitFileKey(fileKey)

  // 開いたときはすぐ、その後はファイルが変わってから少し待って数え直す
  const firstRef = useRef(true)
  useEffect(() => {
    let cancelled = false
    const delay = firstRef.current ? 0 : RELOAD_DELAY_MS
    firstRef.current = false
    const timer = setTimeout(() => {
      window.api
        .backlinks(fileKey)
        .then((list) => {
          if (!cancelled) setLinks(list)
        })
        .catch((e) => console.error('[mokkan] このファイルへのリンクを数えられませんでした', e))
    }, delay)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [fileKey, stamp])

  if (links === null) return null
  return (
    <div
      className="backlinks"
      title="本文に、このファイルへのリンクか ID を書いているチケット・ノート（ほかのフォルダのものは ID の文字で指しているもの）"
    >
      <span className="label">{isNote ? 'このノートへのリンク' : 'このチケットへのリンク'}</span>
      {links.length === 0 ? (
        <span className="none">なし</span>
      ) : (
        links.map((l) => {
          const from = splitFileKey(l.key)
          return (
            <button key={l.key} className="link" onClick={() => onOpen(l.key)} title={from.path}>
              {from.folder !== folder && (
                <FolderBadge folder={from.folder} looks={folderLooks} showPersonal />
              )}
              {l.title || '（タイトルなし）'}
            </button>
          )
        })
      )}
    </div>
  )
}

export default Backlinks
