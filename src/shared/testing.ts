// テストだけで使う、見本のチケット・ノートを作る道具（本番のコードからは import しない）

import { PERSONAL_FOLDER, fileKey, splitFileKey, type FileKey, type FolderId } from './folder'

/** フォルダの中のパス（fileName）から、フォルダの ID とキーを付ける。フォルダの ID の既定は個人のフォルダ */
export function withKey<T extends { fileName: string; folderId?: FolderId }>(
  entry: T
): T & { folderId: FolderId; key: FileKey } {
  const folderId = entry.folderId ?? PERSONAL_FOLDER
  return { ...entry, folderId, key: fileKey(folderId, entry.fileName) }
}

/** 個人のフォルダのキー */
export function personalKey(path: string): FileKey {
  return fileKey(PERSONAL_FOLDER, path)
}

/** キーの、フォルダの中のパス（null はそのまま） */
export function pathOfKey(key: FileKey | null): string | null {
  return key === null ? null : splitFileKey(key).path
}
