// notes/ の下の md 以外のファイル（PDF・画像・Office など）の欄。編集画面の場所に出す。
// 「既定のアプリで開く」「フォルダで表示」のボタンと、PDF・画像ならプレビュー（NoteFilePreview）、
// ほかは名前・場所・大きさ・更新日時だけを出す（中身は読まない）

import { splitFileKey, type FileKey } from '../../../shared/folder'
import {
  canOpenNoteFile,
  formatFileSize,
  previewTypeOf,
  type NoteFile
} from '../../../shared/noteFile'
import { formatDate } from '../../../shared/ticket'
import type { FolderLooks } from '../folderStyle'
import { backLabel as backKeyLabel } from '../keys'
import FolderBadge from './FolderBadge'
import NoteFileIcon from './NoteFileIcon'
import NoteFilePreview from './NoteFilePreview'

interface Props {
  fileKey: FileKey
  /** 一覧にあるファイル。外で消した・名前を変えたなどで、なくなっていれば undefined */
  file: NoteFile | undefined
  folderLooks: FolderLooks | null
  /** 裏方の操作を呼び、失敗したら画面の上にエラーを出す */
  run: (action: () => Promise<unknown>) => Promise<void>
  onBack?: () => void
  backLabel?: string
  onClose: () => void
}

/** 更新日時（`2026-11-20 14:05`） */
function formatDateTime(ms: number): string {
  const d = new Date(ms)
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${formatDate(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function NoteFileView({
  fileKey,
  file,
  folderLooks,
  run,
  onBack,
  backLabel,
  onClose
}: Props): React.JSX.Element {
  const { path } = splitFileKey(fileKey)
  const name = path.slice(path.lastIndexOf('/') + 1)
  const openable = canOpenNoteFile(name)
  const previewType = previewTypeOf(name)

  return (
    <section className="editor note-file-view">
      <header className="editor-header">
        {onBack && (
          <button
            className="ghost back"
            onClick={onBack}
            title={`${backLabel ? `「${backLabel}」に` : ''}戻る（${backKeyLabel()}）`}
          >
            ← 戻る
          </button>
        )}
        <span className="file" title={path}>
          {path}
        </span>
        {file && openable && (
          <button
            className="ghost"
            onClick={() => void run(() => window.api.openNoteFile(fileKey))}
          >
            既定のアプリで開く
          </button>
        )}
        {file && (
          <button
            className="ghost"
            onClick={() => void run(() => window.api.revealNoteFile(fileKey))}
          >
            フォルダで表示
          </button>
        )}
        <button className="ghost" onClick={onClose} title="閉じる">
          ✕
        </button>
      </header>

      {file && previewType ? (
        <>
          <div className="note-file-meta">
            <NoteFileIcon name={file.name} size={16} />
            <FolderBadge folder={file.folderId} looks={folderLooks} showPersonal />
            <span>{formatFileSize(file.size)}</span>
            <span>更新 {formatDateTime(file.modified)}</span>
            <span className="hint">
              ここでは見るだけです
              {previewType === 'application/pdf' ? '（PDF に書き込んでも保存されません）' : ''}
              。直すときは「既定のアプリで開く」を使ってください。
            </span>
          </div>
          <NoteFilePreview file={file} type={previewType} />
        </>
      ) : file ? (
        <div className="note-file-detail">
          <h2 className="note-file-name">
            <NoteFileIcon name={file.name} size={22} />
            <span>{file.name}</span>
          </h2>
          <dl>
            <dt>場所</dt>
            <dd>
              <FolderBadge folder={file.folderId} looks={folderLooks} showPersonal />
              <span className="note-file-path">{file.fileName}</span>
            </dd>
            <dt>大きさ</dt>
            <dd>{formatFileSize(file.size)}</dd>
            <dt>更新日時</dt>
            <dd>{formatDateTime(file.modified)}</dd>
          </dl>
          {openable ? (
            <p className="hint">
              mokkan
              はこのファイルの中身を読み書きしません。見るときと直すときは「既定のアプリで開く」を使ってください。
              名前の変更・移動・削除は、エクスプローラー（Mac は Finder）か AI で行います。
            </p>
          ) : (
            <div className="notice warn" role="note">
              <p>
                mokkan
                からは開けない種類のファイルです（実行できるファイルなどを、誤って動かさないため）。
                開くときは「フォルダで表示」から、中身を確かめてから開いてください。
              </p>
            </div>
          )}
        </div>
      ) : (
        <div className="notice warn" role="alert">
          <p>このファイルは削除されたか、名前が変わりました。</p>
          <button onClick={onClose}>閉じる</button>
        </div>
      )}
    </section>
  )
}

export default NoteFileView
