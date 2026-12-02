// notes/ の下の md 以外のファイル（PDF・画像・Office など）。一覧に出すか・mokkan から開いてよいか・種類の分け方
// 中身は読まず、名前・大きさ・更新日時だけを扱う。裏方（main）と画面（renderer）の両方から使う

import { isFileKey, splitFileKey, type FileKey, type FolderId } from './folder'
import { resolveLinkPath } from './links'
import { isSafeNoteFolder, NOTES_PREFIX } from './note'
import { isTicketFileName } from './ticket'

/** notes/ の下の md 以外のファイル（ノートの画面の「ファイル」の欄に出すもの） */
export interface NoteFile {
  /** フォルダの中のパス（`notes/案件A/見積書.pdf`。区切りはいつも `/`） */
  fileName: string
  /** 開いているフォルダ（tasks/）の ID */
  folderId: FolderId
  /** フォルダをまたいでファイルを指すキー（`personal:notes/案件A/見積書.pdf`） */
  key: FileKey
  /** notes/ の中のフォルダ（`案件A/定例` など）。notes/ の直下なら空文字 */
  folder: string
  /** ファイル名 */
  name: string
  /** 大きさ（バイト） */
  size: number
  /** 更新日時（ミリ秒） */
  modified: number
}

/** 出さないファイルの名前（OS が作るもの。大文字と小文字は区別しない） */
const SYSTEM_FILE_NAMES = new Set(['desktop.ini', 'thumbs.db', 'icon\r'])

/** 出さないファイルの拡張子（ダウンロードや同期の途中の一時ファイル） */
const TEMPORARY_EXTENSIONS = new Set(['tmp', 'crdownload', 'part', 'partial'])

/** ファイル名の拡張子（`.` の後ろ。小文字）。拡張子がなければ空文字 */
export function extensionOf(name: string): string {
  const at = name.lastIndexOf('.')
  return at <= 0 ? '' : name.slice(at + 1).toLowerCase()
}

/**
 * ノートの画面の「ファイル」の欄に出すファイルの名前か
 * ノート（md）・隠しファイル（`.` で始まる）・Office の作業中の印（`~$` で始まる）・一時ファイル・OS のファイルは出さない
 */
export function isListedNoteFileName(name: string): boolean {
  if (name === '' || isTicketFileName(name)) return false
  if (name.startsWith('.') || name.startsWith('~$')) return false
  if (SYSTEM_FILE_NAMES.has(name.toLowerCase())) return false
  return !TEMPORARY_EXTENSIONS.has(extensionOf(name))
}

/**
 * mokkan の「既定のアプリで開く」で開いてよい拡張子。ここにないもの（実行できるファイルなど）は開かず、
 * 「フォルダで表示」だけにする。チームのフォルダには、ほかの人が置いたファイルも同期されて来るため
 * - svg は入れない：中にスクリプトを書け、既定のアプリがブラウザだと動いてしまう（html と同じ扱い）
 * - zip は入れない：Mac のアーカイブユーティリティは開くとその場（notes/ の中）に展開し、チームのフォルダなら全員に同期される
 */
export const OPENABLE_EXTENSIONS: ReadonlySet<string> = new Set([
  'pdf',
  // 画像
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'bmp',
  // Office とその仲間（マクロ付きも開く。マクロを動かすかは Office の設定と警告に任せる）
  'docx',
  'xlsx',
  'pptx',
  'doc',
  'xls',
  'ppt',
  'docm',
  'xlsm',
  'pptm',
  'odt',
  'ods',
  'odp',
  'rtf',
  // 文字と表
  'txt',
  'csv',
  'tsv',
  // 動画と音声
  'mp4',
  'mov',
  'mp3',
  'm4a',
  'wav'
])

/**
 * notes/ の下の md 以外のファイルを指すキーか（ノート・チケットのキーでない）。
 * 画面で、開いているものをファイルの欄で出すか、編集画面で出すかを分けるのに使う（ファイルが消えた後も分けられるよう、形だけで決める）
 */
export function isNoteFileKey(key: string): boolean {
  if (!isFileKey(key)) return false
  const { path } = splitFileKey(key)
  return path.startsWith(NOTES_PREFIX) && !isTicketFileName(path.slice(path.lastIndexOf('/') + 1))
}

/** mokkan から既定のアプリで開いてよいファイルか（拡張子で決める） */
export function canOpenNoteFile(name: string): boolean {
  return OPENABLE_EXTENSIONS.has(extensionOf(name))
}

/** 右の欄でプレビューするときの大きさの上限（これより大きいファイルは読まず、既定のアプリで開いてもらう） */
export const PREVIEW_MAX_BYTES = 50 * 1024 * 1024

/**
 * 右の欄でプレビューできる拡張子と、blob に付ける種類（MIME）。
 * PDF は Chromium の PDF ビューア（iframe）、画像は `<img>` で出す。svg も `<img>` ならスクリプトは動かない
 */
const PREVIEW_TYPES: ReadonlyMap<string, string> = new Map([
  ['pdf', 'application/pdf'],
  ['png', 'image/png'],
  ['jpg', 'image/jpeg'],
  ['jpeg', 'image/jpeg'],
  ['gif', 'image/gif'],
  ['webp', 'image/webp'],
  ['bmp', 'image/bmp'],
  ['svg', 'image/svg+xml']
])

/** 右の欄でプレビューするときの種類（MIME）。プレビューしない種類なら null */
export function previewTypeOf(name: string): string | null {
  return PREVIEW_TYPES.get(extensionOf(name)) ?? null
}

/** 一覧のアイコンに使う、ファイルの種類 */
export type NoteFileKind =
  | 'pdf'
  | 'image'
  | 'document'
  | 'spreadsheet'
  | 'presentation'
  | 'text'
  | 'archive'
  | 'video'
  | 'audio'
  | 'other'

const KINDS: ReadonlyArray<[NoteFileKind, readonly string[]]> = [
  ['pdf', ['pdf']],
  ['image', ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg', 'heic', 'tif', 'tiff']],
  ['document', ['docx', 'doc', 'docm', 'odt', 'rtf', 'pages']],
  ['spreadsheet', ['xlsx', 'xls', 'xlsm', 'ods', 'csv', 'tsv', 'numbers']],
  ['presentation', ['pptx', 'ppt', 'pptm', 'odp', 'key']],
  ['text', ['txt', 'log', 'json', 'xml', 'yaml', 'yml']],
  ['archive', ['zip', '7z', 'rar', 'tar', 'gz']],
  ['video', ['mp4', 'mov', 'avi', 'mkv', 'webm', 'wmv']],
  ['audio', ['mp3', 'm4a', 'wav', 'aac', 'flac', 'ogg']]
]

/** ファイルの種類（拡張子で決める。知らない拡張子は other） */
export function noteFileKind(name: string): NoteFileKind {
  const ext = extensionOf(name)
  return KINDS.find(([, exts]) => exts.includes(ext))?.[0] ?? 'other'
}

/** ファイルの大きさを、短い文字にする（`900 B`・`320 KB`・`2.1 MB`・`1.3 GB`） */
export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let value = bytes / 1024
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit++
  }
  // 10 未満は小数点以下1桁まで（2.1 MB）、それ以上は整数（320 KB）
  const text = value < 10 ? (Math.round(value * 10) / 10).toString() : Math.round(value).toString()
  return `${text} ${units[unit]}`
}

/**
 * 本文のリンク先（href）が notes/ の下の資料（一覧の「ファイル」に出す種類の md 以外のファイル）を指すなら、
 * そのフォルダの中のパス（`notes/案件A/見積書.pdf`。NoteFile.fileName と同じ形、文字の形は NFC）を返す
 * URL・絶対パス・tasks/ の外・notes/ の外・md・拡張子のない名前・一覧に出さない名前（隠しファイル・一時ファイル）・
 * 隠しフォルダの中なら null
 * （null のリンクは、本文で開かず、点検でも切れたリンクにしない）
 * @param fromFileName リンクを書いたチケット・ノートのフォルダの中のパス（Ticket.fileName・Note.fileName）
 */
export function noteFileLinkTarget(fromFileName: string, href: string): string | null {
  const resolved = resolveLinkPath(fromFileName, href)?.normalize('NFC')
  if (!resolved?.startsWith(NOTES_PREFIX)) return null
  const at = resolved.lastIndexOf('/')
  const name = resolved.slice(at + 1)
  // notes/ の直下なら ''、フォルダの中なら `案件A/定例`
  const folder = at < NOTES_PREFIX.length ? '' : resolved.slice(NOTES_PREFIX.length, at)
  // 拡張子のない名前は、フォルダへのリンク（`[資料](資料)`）と見分けられないので、資料として扱わない
  if (extensionOf(name) === '' || !isListedNoteFileName(name) || !isSafeNoteFolder(folder)) {
    return null
  }
  return resolved
}

/**
 * 資料のパスを比べるためのキー。文字の形は NFC にそろえ（Mac の濁点）、
 * 名前の大文字・小文字を区別しない OS（Windows・Mac）では小文字にもそろえる
 * （`[スキャン](SCAN0001.pdf)` が `SCAN0001.PDF` を指すとき、エクスプローラーや VS Code ではたどれるため）
 */
export function noteFileMatchKey(path: string, ignoreCase: boolean): string {
  const nfc = path.normalize('NFC')
  return ignoreCase ? nfc.toLowerCase() : nfc
}

/** 本文の資料へのリンクを探すための、1つの mokkan のフォルダの資料の索引（noteFileIndex で作る） */
export interface NoteFileIndex {
  ignoreCase: boolean
  /** 比べるためのキー（noteFileMatchKey）→ 資料 */
  byKey: ReadonlyMap<string, NoteFile>
}

/**
 * 本文の資料へのリンクを探すための索引を作る。資料の一覧が変わったときに一度だけ作り、リンクごとには作らない
 * @param folderId リンクを書いたファイルの mokkan のフォルダ。ほかのフォルダの同じパスの資料は選ばない
 * @param ignoreCase 名前の大文字・小文字を区別しない OS か（Linux 以外）
 */
export function noteFileIndex(
  files: readonly NoteFile[],
  folderId: FolderId,
  ignoreCase: boolean
): NoteFileIndex {
  const byKey = new Map<string, NoteFile>()
  for (const f of files) {
    if (f.folderId !== folderId) continue
    const key = noteFileMatchKey(f.fileName, ignoreCase)
    if (!byKey.has(key)) byKey.set(key, f)
  }
  return { ignoreCase, byKey }
}

/**
 * 本文のリンク先（href）の資料。資料へのリンクでなければ null（noteFileLinkTarget）。
 * 資料へのリンクで一覧になければ file が null（本文では「見つからないリンク先」、点検では「切れたリンク」）
 * @param fromFileName リンクを書いたチケット・ノートのフォルダの中のパス
 */
export function findLinkedNoteFile(
  index: NoteFileIndex,
  fromFileName: string,
  href: string
): { name: string; file: NoteFile | null } | null {
  const target = noteFileLinkTarget(fromFileName, href)
  if (target === null) return null
  return {
    name: target.slice(target.lastIndexOf('/') + 1),
    file: index.byKey.get(noteFileMatchKey(target, index.ignoreCase)) ?? null
  }
}

/** 更新日時の新しい順（同じなら名前の順） */
export function compareNoteFiles(a: NoteFile, b: NoteFile): number {
  return b.modified - a.modified || a.fileName.localeCompare(b.fileName, 'ja')
}
