import type { FileKey } from '../../../shared/folder'
import { noteDate, ticketsFromNote, type Note } from '../../../shared/note'
import { formatFileSize, type NoteFile } from '../../../shared/noteFile'
import type { TagColors } from '../../../shared/tagColor'
import { formatDate, type Ticket } from '../../../shared/ticket'
import { NOTE_TYPE_HINTS, NOTE_TYPE_LABELS } from '../labels'
import { tagStyle } from '../tagStyle'
import type { FolderLooks } from '../folderStyle'
import type { NoteScope } from '../hooks/listData'
import FolderBadge from './FolderBadge'
import NoteFileIcon from './NoteFileIcon'

interface Props {
  notes: Note[]
  tickets: Ticket[]
  /** ノートの下の「ファイル」の欄に出す、notes/ の下の md 以外のファイル（更新日時の新しい順） */
  files: NoteFile[]
  /** タグか種類で絞り込んでいるために出していないファイルの数 */
  hiddenFiles: number
  /** 左の木で選んでいる場所。ノートの notes/ の中のフォルダは、そこからの相対で出す */
  scope: NoteScope
  /** mokkan のフォルダの表示名と色。フォルダが1つだけなら null（印を出さない） */
  folderLooks: FolderLooks | null
  /** 編集画面で開いているファイルのキー */
  selected: FileKey | null
  /** タグの色（TAGS.md） */
  tagColors: TagColors
  onOpen: (key: FileKey) => void
}

/** 選んでいる場所からの相対の、notes/ の中のフォルダ（選んでいる場所そのものなら出さない） */
function FolderLabel({ folder, base }: { folder: string; base: string }): React.JSX.Element | null {
  if (!folder || folder === base) return null
  return (
    <span className="note-folder" title={`notes/${folder}`}>
      {folder.startsWith(`${base}/`) ? folder.slice(base.length + 1) : folder}
    </span>
  )
}

/**
 * ノートの一覧。日付・タイトル・種類・フォルダ・タグと、このノートから起こしたチケットの進み具合を出す。
 * その下に、同じ場所の md 以外のファイル（PDF・画像・Office など）を「ファイル」の欄に分けて出す
 */
function NoteList({
  notes,
  tickets,
  files,
  hiddenFiles,
  scope,
  folderLooks,
  selected,
  tagColors,
  onOpen
}: Props): React.JSX.Element {
  return (
    <>
      {notes.length === 0 ? (
        // 資料だけのフォルダでは、案内を短くして下の「ファイル」を目立たせる
        <p className="empty">
          {files.length > 0
            ? 'ノートはありません。'
            : '表示するノートはありません。「＋ 新規ノート」でメモや議事メモなどを書けます。'}
        </p>
      ) : (
        <ul className="tickets notes">
          {notes.map((n) => {
            // ノートから起こしたチケットは、ノートと同じフォルダにある
            const from = ticketsFromNote(
              n,
              tickets.filter((t) => t.folderId === n.folderId)
            )
            const folder = n.folderId === scope.folder ? scope.path : ''
            const done = from.filter((t) => t.status === 'done').length
            return (
              <li key={n.key}>
                <button
                  className={n.key === selected ? 'ticket selected' : 'ticket'}
                  onClick={() => onOpen(n.key)}
                  title={n.fileName}
                >
                  <span className="note-date">{noteDate(n) ?? '日付なし'}</span>
                  <span className="body">
                    <span className={n.title ? 'title' : 'title untitled'}>
                      {n.title || '（タイトルなし）'}
                    </span>
                    <span className="meta">
                      {scope.folder === null && (
                        <FolderBadge folder={n.folderId} looks={folderLooks} />
                      )}
                      {n.type !== 'record' && (
                        <span className={`note-type ${n.type}`} title={NOTE_TYPE_HINTS[n.type]}>
                          {NOTE_TYPE_LABELS[n.type]}
                        </span>
                      )}
                      <FolderLabel folder={n.folder} base={folder} />
                      {n.tags.map((tag) => (
                        <span
                          key={tag}
                          className="tag tag-colored"
                          style={tagStyle(tag, tagColors)}
                        >
                          {tag}
                        </span>
                      ))}
                      {n.author && <span className="assignee">作成：{n.author}</span>}
                    </span>
                  </span>
                  <span className="dates">
                    {n.type === 'knowledge' && (
                      <span title="最後に見直した日">見直し {n.reviewed ?? '—'}</span>
                    )}
                    {from.length > 0 && (
                      <span
                        className={done === from.length ? 'from-note all-done' : 'from-note'}
                        title="このノートから起こしたチケット"
                      >
                        チケット {from.length}件中{done}件完了
                      </span>
                    )}
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      )}

      {files.length > 0 && (
        <details className="note-files" open>
          <summary>ファイル（{files.length}）</summary>
          <ul className="tickets note-file-list">
            {files.map((f) => (
              <li key={f.key}>
                <button
                  className={f.key === selected ? 'ticket selected' : 'ticket'}
                  onClick={() => onOpen(f.key)}
                  title={f.fileName}
                >
                  <span className="note-date" title="更新日">
                    {formatDate(new Date(f.modified))}
                  </span>
                  <NoteFileIcon name={f.name} />
                  <span className="body">
                    <span className="title">{f.name}</span>
                    {(scope.folder === null ||
                      (f.folder !== '' &&
                        f.folder !== (f.folderId === scope.folder ? scope.path : ''))) && (
                      <span className="meta">
                        {scope.folder === null && (
                          <FolderBadge folder={f.folderId} looks={folderLooks} />
                        )}
                        <FolderLabel
                          folder={f.folder}
                          base={f.folderId === scope.folder ? scope.path : ''}
                        />
                      </span>
                    )}
                  </span>
                  <span className="dates">{formatFileSize(f.size)}</span>
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
      {hiddenFiles > 0 && (
        <p className="note-files-hidden">
          タグか種類で絞り込んでいる間は、ファイル（{hiddenFiles} 件）を出しません。
        </p>
      )}
    </>
  )
}

export default NoteList
