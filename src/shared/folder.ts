// mokkan が開くフォルダ（tasks/）の ID と、フォルダをまたいでファイルを指すキー（docs/architecture.md の「ファイルのキー」）
//
// - フォルダの中のパス（Ticket.fileName・Note.fileName）：`x.md`・`archive/x.md`・`notes/案件A/x.md`。
//   リンクの相対パスなど、フォルダの中の計算に使う
// - キー（Ticket.key・Note.key）：`<フォルダの ID>:<フォルダの中のパス>`。IPC・画面の選択・履歴・React の key・警告に使う
//
// キーの組み立てと分解は、ここの関数だけで行う（ほかの場所でキーの文字を切り貼りしない）。
// フォルダの ID とキーは画面とメモリの中だけで使い、ファイル（本文のリンク・「宿題」の書き戻し・時間割の行）には書かない

declare const folderIdBrand: unique symbol
declare const fileKeyBrand: unique symbol

/**
 * フォルダの ID。個人のフォルダは `personal`、チームのフォルダは `t-` と16進の8文字（場所から作る）。
 * 区切りの `:` が入らず、ファイル名（Mac・Linux では `:` を使える）をキーと見間違えないよう、この2つの形だけにする
 */
export type FolderId = string & { readonly [folderIdBrand]: true }

/** フォルダをまたいでファイルを指すキー（`personal:notes/案件A/x.md`） */
export type FileKey = string & { readonly [fileKeyBrand]: true }

const FOLDER_ID_PATTERN = /^(?:personal|t-[0-9a-f]{8})$/
const SEPARATOR = ':'

/** 文字がフォルダの ID の形か */
export function isFolderId(value: string): value is FolderId {
  return FOLDER_ID_PATTERN.test(value)
}

/** 文字をフォルダの ID にする。形が違えば例外 */
export function asFolderId(value: string): FolderId {
  if (!isFolderId(value)) throw new Error(`フォルダの ID の形ではありません：${value}`)
  return value
}

/** 個人のフォルダ（設定の tasksDir）の ID。必ず1つある */
export const PERSONAL_FOLDER: FolderId = asFolderId('personal')

/** フォルダの ID と、フォルダの中のパスからキーを作る */
export function fileKey(folder: FolderId, path: string): FileKey {
  if (!isFolderId(folder)) throw new Error(`フォルダの ID の形ではありません：${folder}`)
  if (path === '') throw new Error('パスが空です')
  return `${folder}${SEPARATOR}${path}` as FileKey
}

/** キーを、フォルダの ID とフォルダの中のパスに分ける。キーの形でなければ null */
export function parseFileKey(value: string): { folder: FolderId; path: string } | null {
  const at = value.indexOf(SEPARATOR)
  if (at < 0) return null
  const folder = value.slice(0, at)
  const path = value.slice(at + 1)
  if (!isFolderId(folder) || path === '') return null
  return { folder, path }
}

/** キーを、フォルダの ID とフォルダの中のパスに分ける */
export function splitFileKey(key: FileKey): { folder: FolderId; path: string } {
  const parts = parseFileKey(key)
  if (!parts) throw new Error(`ファイルのキーの形ではありません：${key}`)
  return parts
}

/** 文字がキーの形か（IPC で画面から来た値を確かめる） */
export function isFileKey(value: string): value is FileKey {
  return parseFileKey(value) !== null
}

/**
 * フォルダの中のパスを受け取る関数に、キーが渡されていないかを確かめる（キーのフォルダの ID がファイルに書かれないように）。
 * フォルダの中のパスは `personal:`・`t-xxxxxxxx:` では始まらない（tickets/ の直下にその名前のファイルを置いたときだけ見間違える）
 */
export function assertFolderPath(path: string): void {
  if (isFileKey(path)) throw new Error(`フォルダの中のパスの代わりにキーが渡されました：${path}`)
}
