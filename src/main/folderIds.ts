// チームのフォルダの ID を、フォルダの場所から作る（`t-` と場所の SHA-256 の先頭8文字）。
// 設定には書かず、起動のたびに作る。同じ場所を2回足すと同じ ID になるので、重ねて足すことを断れる

import { createHash } from 'node:crypto'
import { resolve } from 'node:path'
import { asFolderId, type FolderId } from '../shared/folder'

/**
 * 比べるためのフォルダの場所。絶対パスにし、最後の区切りを除く。
 * Windows と Mac は大文字と小文字を区別しないファイルシステムが多いので、小文字にそろえる
 */
export function normalizeFolderPath(
  path: string,
  platform: NodeJS.Platform = process.platform
): string {
  const full = resolve(path).replace(/[\\/]+$/, '')
  return platform === 'win32' || platform === 'darwin' ? full.toLowerCase() : full
}

/** チームのフォルダの ID */
export function teamFolderId(path: string, platform: NodeJS.Platform = process.platform): FolderId {
  const hash = createHash('sha256').update(normalizeFolderPath(path, platform)).digest('hex')
  return asFolderId(`t-${hash.slice(0, 8)}`)
}

/** 同じフォルダか（場所を比べる） */
export function sameFolder(
  a: string,
  b: string,
  platform: NodeJS.Platform = process.platform
): boolean {
  return normalizeFolderPath(a, platform) === normalizeFolderPath(b, platform)
}
