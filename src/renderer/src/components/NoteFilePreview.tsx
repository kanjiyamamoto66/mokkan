// notes/ の下の PDF・画像を、資料の欄（NoteFileView）の中で見せる。
// 中身は裏方から Uint8Array で受け取り（readNoteFile）、blob: の URL にして、
// PDF は iframe（Chromium の PDF ビューア）、画像は <img> で出す。ファイルの場所（file://）は画面に渡さない

import { useEffect, useState } from 'react'
import { formatFileSize, PREVIEW_MAX_BYTES, type NoteFile } from '../../../shared/noteFile'
import { errorText } from '../hooks/errors'

interface Props {
  file: NoteFile
  /** blob に付ける種類（previewTypeOf） */
  type: string
}

/** 読み込んだ結果。どのファイルのどの版を読んだか（source）を持ち、今のものと違えば読み込み中とみなす */
type Loaded = { source: string } & (
  { status: 'ready'; url: string } | { status: 'error'; message: string }
)

function NoteFilePreview({ file, type }: Props): React.JSX.Element {
  const tooLarge = file.size > PREVIEW_MAX_BYTES
  // ファイルが替わった・外で書き換えられた（大きさか更新日時が変わった）ら読み直す
  const source = `${file.key}\n${file.size}\n${file.modified}\n${type}`
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const preview = loaded?.source === source ? loaded : null

  useEffect(() => {
    if (tooLarge) return
    let url: string | null = null
    let cancelled = false
    window.api.readNoteFile(file.key).then(
      (bytes) => {
        if (cancelled) return
        url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type }))
        setLoaded({ source, status: 'ready', url })
      },
      (error: unknown) => {
        if (!cancelled) setLoaded({ source, status: 'error', message: errorText(error) })
      }
    )
    return () => {
      cancelled = true
      if (url) URL.revokeObjectURL(url)
    }
  }, [file.key, source, type, tooLarge])

  if (tooLarge) {
    return (
      <div className="notice info" role="note">
        <p>
          {`大きい（${formatFileSize(file.size)}）ので、ここには出しません。「既定のアプリで開く」で開いてください。`}
        </p>
      </div>
    )
  }
  if (!preview) {
    return <p className="note-file-preview-loading">読み込んでいます…</p>
  }
  if (preview.status === 'error') {
    return (
      <div className="notice" role="alert">
        <p>プレビューを出せませんでした：{preview.message}</p>
      </div>
    )
  }
  return type === 'application/pdf' ? (
    // 保存ボタンは裏方（will-download）で止め、PDF の中の http/https のリンクは既定のブラウザで開く（navigationAction）
    <iframe className="note-file-preview pdf" src={preview.url} title={file.name} />
  ) : (
    <div className="note-file-preview image">
      <img
        src={preview.url}
        alt={file.name}
        onError={() =>
          setLoaded({
            source,
            status: 'error',
            message: '画像として読めませんでした（壊れているか、表示できない形式です）'
          })
        }
      />
    </div>
  )
}

export default NoteFilePreview
