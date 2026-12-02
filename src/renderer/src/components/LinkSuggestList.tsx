// 本文で `[[` と打ったときに出す、リンクの候補の一覧。キー操作は editor/linkSuggest.ts から受け取る
// 候補は開いているすべてのフォルダから出す。ほかのフォルダのものはフォルダの印を付け、選ぶと ID の文字を入れる

import type { FolderId } from '../../../shared/folder'
import type { LinkTarget } from '../../../shared/links'
import { isNoteKey } from '../../../shared/note'
import type { FolderLooks } from '../folderStyle'
import FolderBadge from './FolderBadge'

interface Props {
  /** 今開いているファイルのフォルダ（ほかのフォルダの候補だけに印を付ける） */
  folderId: FolderId
  folderLooks: FolderLooks | null
  items: LinkTarget[]
  active: number
  /** 一覧を出す位置（画面の座標） */
  position: { left: number; top: number }
  onPick: (item: LinkTarget) => void
}

function kindLabel(fileName: string): string {
  if (isNoteKey(fileName)) return 'ノート'
  if (fileName.startsWith('archive/')) return 'アーカイブ'
  return 'チケット'
}

function LinkSuggestList({
  folderId,
  folderLooks,
  items,
  active,
  position,
  onPick
}: Props): React.JSX.Element {
  return (
    <ul
      className="link-suggest"
      role="listbox"
      aria-label="リンクの候補"
      style={{ left: position.left, top: position.top }}
    >
      {items.length === 0 && <li className="empty-item">見つかりません（Esc で閉じる）</li>}
      {items.map((item, i) => {
        const other = item.folderId !== folderId
        return (
          <li
            key={item.key}
            role="option"
            aria-selected={i === active}
            className={i === active ? 'active' : ''}
            title={other ? 'ほかのフォルダのものなので、ID の文字を入れます' : undefined}
            // クリックでエディタのカーソルが外れないようにする
            onMouseDown={(e) => {
              e.preventDefault()
              onPick(item)
            }}
          >
            <span className="kind">{kindLabel(item.fileName)}</span>
            {other && <FolderBadge folder={item.folderId} looks={folderLooks} showPersonal />}
            <span className={item.title ? 'title' : 'title untitled'}>
              {item.title || '（タイトルなし）'}
            </span>
          </li>
        )
      })}
    </ul>
  )
}

export default LinkSuggestList
