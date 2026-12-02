// フォルダ（個人・チーム）の色を画面に付ける。タグの色と同じく色相だけを CSS の変数（--tag-h）で渡す

import type { CSSProperties } from 'react'
import type { FolderId } from '../../shared/folder'

/** フォルダの ID → 表示名と色。フォルダが1つだけなら null（どのフォルダのものかの印を出さない） */
export type FolderLooks = ReadonlyMap<FolderId, { label: string; hue: number }>

/** フォルダの色を渡す style（class に tag-colored を付けた要素に使う） */
export function folderStyle(hue: number): CSSProperties {
  return { '--tag-h': hue } as CSSProperties
}
