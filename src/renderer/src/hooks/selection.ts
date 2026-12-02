// 編集画面で開くものと「← 戻る」の履歴の計算（useSelection が使う。React に依らないので Node でテストする）

import type { KeyMoves } from '../../../shared/api'
import { splitFileKey, type FileKey, type FolderId } from '../../../shared/folder'

/** 「← 戻る」で覚えておく数 */
export const MAX_HISTORY = 50

/** 編集画面で開いているチケット・ノート */
export interface Selection {
  key: FileKey
  /** このアプリで作ったばかりか（空のまま閉じたら削除する） */
  isNew: boolean
}

/**
 * 開くものを cur から next に切り替えるときの履歴。cur を最後に積む
 * （同じものは前から外し、新しいほうだけを残す。古いものから MAX_HISTORY 件を超えた分を捨てる）
 */
export function pushHistory(history: readonly FileKey[], cur: FileKey, next: FileKey): FileKey[] {
  return [...history.filter((k) => k !== cur && k !== next), cur].slice(-MAX_HISTORY)
}

/** アーカイブ・戻すでファイルを移したときの、開いているもの（移したものなら移した先にする） */
export function movedSelection(selected: Selection | null, moved: KeyMoves): Selection | null {
  return selected && moved[selected.key] ? { key: moved[selected.key], isNew: false } : selected
}

/** アーカイブ・戻すでファイルを移したときの履歴（移したものは移した先のキーにする） */
export function movedHistory(history: readonly FileKey[], moved: KeyMoves): FileKey[] {
  return history.map((k) => moved[k] ?? k)
}

/**
 * 「← 戻る」で戻る先。新しいものから、今もあるもの（exists）で今開いているものでないものを探す
 * （空のまま閉じて削除した新規など、なくなったファイルは飛ばす）
 */
export function backTargetOf(
  history: readonly FileKey[],
  selectedKey: FileKey | null,
  exists: (key: FileKey) => boolean
): FileKey | null {
  return [...history].reverse().find((k) => exists(k) && k !== selectedKey) ?? null
}

/** 戻った後の履歴（戻る先と、それより後に積んだものを外す） */
export function historyBefore(history: readonly FileKey[], target: FileKey): FileKey[] {
  return history.slice(0, history.lastIndexOf(target))
}

/**
 * 開いているフォルダのファイルか（設定でチームのフォルダを外したら、そのフォルダのファイルの編集画面を閉じるため）
 * @param folders 開いているフォルダの ID
 */
export function inOpenFolder(key: FileKey, folders: readonly FolderId[]): boolean {
  return folders.includes(splitFileKey(key).folder)
}
