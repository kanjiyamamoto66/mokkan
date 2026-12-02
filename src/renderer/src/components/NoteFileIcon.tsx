// notes/ の下の md 以外のファイルの種類のアイコン（拡張子で決める。noteFileKind）

import {
  File,
  FileArchive,
  FileAudio,
  FileImage,
  FileSpreadsheet,
  FileText,
  FileVideo,
  Presentation,
  type LucideIcon
} from 'lucide-react'
import { noteFileKind, type NoteFileKind } from '../../../shared/noteFile'

const ICONS: Record<NoteFileKind, LucideIcon> = {
  pdf: FileText,
  image: FileImage,
  document: FileText,
  spreadsheet: FileSpreadsheet,
  presentation: Presentation,
  text: FileText,
  archive: FileArchive,
  video: FileVideo,
  audio: FileAudio,
  other: File
}

/** 種類の名前（アイコンの説明） */
const KIND_LABELS: Record<NoteFileKind, string> = {
  pdf: 'PDF',
  image: '画像',
  document: '文書',
  spreadsheet: '表',
  presentation: 'スライド',
  text: '文字',
  archive: 'まとめたファイル',
  video: '動画',
  audio: '音声',
  other: 'ファイル'
}

function NoteFileIcon({ name, size = 16 }: { name: string; size?: number }): React.JSX.Element {
  const kind = noteFileKind(name)
  const Icon = ICONS[kind]
  return (
    <span className={`note-file-icon ${kind}`} title={KIND_LABELS[kind]}>
      <Icon size={size} aria-label={KIND_LABELS[kind]} />
    </span>
  )
}

export default NoteFileIcon
