// ノートの画面の左に出す、notes/ の下のフォルダの木と、種類の絞り込み
// フォルダを選ぶと、その下のノート（サブフォルダも含む）を一覧に出す。新規ノートは選んでいるフォルダに作る
// チームのフォルダを開いているときは、mokkan のフォルダ（個人・チーム）ごとに木を分け、その下に notes/ の中のフォルダを出す

import { useMemo, useState } from 'react'
import { PERSONAL_FOLDER, type FolderId } from '../../../shared/folder'
import type { FolderInfo } from '../../../shared/folders'
import { NOTE_TYPES, type Note, type NoteType } from '../../../shared/note'
import { folderStyle } from '../folderStyle'
import type { NoteScope } from '../hooks/listData'
import { NOTE_TYPE_HINTS, NOTE_TYPE_LABELS } from '../labels'

interface Props {
  /** 開いている mokkan のフォルダ（notes/ の下のフォルダ〔`案件A/定例` の形〕も持つ） */
  folders: FolderInfo[]
  /** 一覧の件数を数えるノート（タグの絞り込みの後。すべてのフォルダ） */
  notes: Note[]
  /** 選んでいる場所 */
  selected: NoteScope
  onSelect: (scope: NoteScope) => void
  /** 絞り込む種類。空なら絞り込まない */
  types: NoteType[]
  onTypesChange: (types: NoteType[]) => void
  /** フォルダを作る。作れなかったときは理由を返す */
  onCreateFolder: (folder: FolderId, parent: string, name: string) => Promise<string | null>
}

interface TreeNode {
  /** `案件A/定例` の形 */
  path: string
  name: string
  children: TreeNode[]
}

/** フォルダの一覧を木にする（途中のフォルダが一覧になくても補う） */
function buildTree(folders: string[]): TreeNode[] {
  const roots: TreeNode[] = []
  const byPath = new Map<string, TreeNode>()
  const ensure = (path: string): TreeNode => {
    const found = byPath.get(path)
    if (found) return found
    const at = path.lastIndexOf('/')
    const node: TreeNode = { path, name: path.slice(at + 1), children: [] }
    byPath.set(path, node)
    if (at < 0) roots.push(node)
    else ensure(path.slice(0, at)).children.push(node)
    return node
  }
  for (const f of folders) ensure(f)
  const sort = (nodes: TreeNode[]): void => {
    nodes.sort((a, b) => a.name.localeCompare(b.name, 'ja'))
    nodes.forEach((n) => sort(n.children))
  }
  sort(roots)
  return roots
}

/** フォルダの名前の入力欄（フォルダを作るとき） */
function NewFolderInput({
  placeholder,
  onCreate,
  onDone
}: {
  placeholder: string
  onCreate: (name: string) => Promise<string | null>
  onDone: () => void
}): React.JSX.Element {
  const [name, setName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const submit = async (): Promise<void> => {
    if (name.trim() === '' || busy) return
    setBusy(true)
    const reason = await onCreate(name.trim())
    setBusy(false)
    if (reason) setError(reason)
    else onDone()
  }
  return (
    <form
      className="new-folder"
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
    >
      <input
        autoFocus
        value={name}
        maxLength={100}
        placeholder={placeholder}
        aria-label="フォルダの名前"
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') onDone()
        }}
      />
      <div className="new-folder-actions">
        <button type="submit" className="primary" disabled={busy || name.trim() === ''}>
          作る
        </button>
        <button type="button" className="ghost" onClick={onDone}>
          やめる
        </button>
      </div>
      {error && <p className="dialog-error">{error}</p>}
    </form>
  )
}

function NoteFolderTree({
  folders,
  notes,
  selected,
  onSelect,
  types,
  onTypesChange,
  onCreateFolder
}: Props): React.JSX.Element {
  const many = folders.length > 1
  const trees = useMemo(
    () => new Map(folders.map((f) => [f.id, buildTree(f.noteFolders)] as const)),
    [folders]
  )
  /** 閉じているフォルダ（`フォルダの ID:パス`。初めはすべて開いている） */
  const [closed, setClosed] = useState<Set<string>>(new Set())
  const [creating, setCreating] = useState(false)

  // フォルダごとの件数（その下のフォルダも含む）。キーは `フォルダの ID:パス`（mokkan のフォルダのすべては `ID:`）
  const counts = useMemo(() => {
    const map = new Map<string, number>()
    const add = (key: string): void => {
      map.set(key, (map.get(key) ?? 0) + 1)
    }
    for (const n of notes) {
      add(`${n.folderId}:`)
      const parts = n.folder ? n.folder.split('/') : []
      for (let i = 1; i <= parts.length; i++) add(`${n.folderId}:${parts.slice(0, i).join('/')}`)
    }
    return map
  }, [notes])

  const toggle = (key: string): void => {
    const next = new Set(closed)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    setClosed(next)
  }
  const isSelected = (folder: FolderId | null, path: string): boolean =>
    selected.folder === folder && selected.path === path

  const renderNodes = (folder: FolderId, nodes: TreeNode[], depth: number): React.JSX.Element[] =>
    nodes.map((node) => {
      const key = `${folder}:${node.path}`
      const open = !closed.has(key)
      return (
        <li key={key}>
          <div
            className={isSelected(folder, node.path) ? 'folder-row selected' : 'folder-row'}
            style={{ paddingLeft: 4 + depth * 14 }}
          >
            {node.children.length > 0 ? (
              <button
                type="button"
                className="folder-toggle"
                aria-label={open ? '閉じる' : '開く'}
                aria-expanded={open}
                onClick={() => toggle(key)}
              >
                {open ? '▾' : '▸'}
              </button>
            ) : (
              <span className="folder-toggle" />
            )}
            <button
              type="button"
              className="folder-name"
              title={`notes/${node.path}`}
              onClick={() => onSelect({ folder, path: node.path })}
            >
              {node.name}
              <span className="folder-count">{counts.get(key) ?? 0}</span>
            </button>
          </div>
          {open && node.children.length > 0 && (
            <ul>{renderNodes(folder, node.children, depth + 1)}</ul>
          )}
        </li>
      )
    })

  // フォルダを作る先：選んでいる mokkan のフォルダ（すべてを選んでいれば個人のフォルダ）の、選んでいる notes/ の中
  const createIn = selected.folder ?? PERSONAL_FOLDER
  const createInLabel = folders.find((f) => f.id === createIn)?.label ?? ''
  const where = many ? `「${createInLabel}」の ` : ''
  const createTitle = selected.path
    ? `${where}「${selected.path}」の中にフォルダを作ります`
    : `${where}notes/ の直下にフォルダを作ります`

  return (
    <aside className="note-folders">
      <div className="note-types" role="group" aria-label="種類で絞り込む">
        {NOTE_TYPES.map((t) => (
          <button
            key={t}
            type="button"
            className={types.includes(t) ? 'chip on' : 'chip'}
            title={NOTE_TYPE_HINTS[t]}
            aria-pressed={types.includes(t)}
            onClick={() =>
              onTypesChange(types.includes(t) ? types.filter((x) => x !== t) : [...types, t])
            }
          >
            {NOTE_TYPE_LABELS[t]}
          </button>
        ))}
      </div>
      <ul className="folder-tree">
        <li>
          <div className={isSelected(null, '') ? 'folder-row selected' : 'folder-row'}>
            <span className="folder-toggle" />
            <button
              type="button"
              className="folder-name"
              onClick={() => onSelect({ folder: null, path: '' })}
            >
              すべて
              <span className="folder-count">{notes.length}</span>
            </button>
          </div>
        </li>
        {many
          ? folders.map((f) => {
              const key = `${f.id}:`
              const open = !closed.has(key)
              const tree = trees.get(f.id) ?? []
              return (
                <li key={key} className="folder-root">
                  <div className={isSelected(f.id, '') ? 'folder-row selected' : 'folder-row'}>
                    {tree.length > 0 ? (
                      <button
                        type="button"
                        className="folder-toggle"
                        aria-label={open ? '閉じる' : '開く'}
                        aria-expanded={open}
                        onClick={() => toggle(key)}
                      >
                        {open ? '▾' : '▸'}
                      </button>
                    ) : (
                      <span className="folder-toggle" />
                    )}
                    <button
                      type="button"
                      className="folder-name"
                      title={f.tasksDir ?? ''}
                      onClick={() => onSelect({ folder: f.id, path: '' })}
                    >
                      <span className="folder-badge tag-colored" style={folderStyle(f.hue)}>
                        {f.label}
                      </span>
                      <span className="folder-count">{counts.get(key) ?? 0}</span>
                    </button>
                  </div>
                  {open && tree.length > 0 && <ul>{renderNodes(f.id, tree, 1)}</ul>}
                </li>
              )
            })
          : folders.map((f) => (
              <li key={f.id} className="folder-root single">
                <ul>{renderNodes(f.id, trees.get(f.id) ?? [], 0)}</ul>
              </li>
            ))}
      </ul>
      {creating ? (
        <NewFolderInput
          placeholder={
            selected.path ? `${selected.path} の中に作る` : `${where}notes/ の直下に作る`
          }
          onCreate={(name) => onCreateFolder(createIn, selected.path, name)}
          onDone={() => setCreating(false)}
        />
      ) : (
        <button
          type="button"
          className="ghost new-folder-button"
          title={createTitle}
          onClick={() => setCreating(true)}
        >
          ＋ フォルダ
        </button>
      )}
    </aside>
  )
}

export default NoteFolderTree
