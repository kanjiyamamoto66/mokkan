// 編集画面を閉じたあとの片付け

import type { FileKey } from '../../../shared/folder'

/** 閉じた編集画面の、まだ終わっていない保存（閉じたあとの片付けで待つ） */
export const pendingSaves = new Map<FileKey, Promise<void>>()

/**
 * 編集画面を閉じたあとに呼ぶ。残っていた保存を待ってから、空の新規チケットなら削除する
 * （React の StrictMode は開発中に画面部品を作り直すので、削除は画面部品の片付けではなくここで行う）
 */
export async function afterClose(key: FileKey, isNew: boolean): Promise<void> {
  await pendingSaves.get(key)
  pendingSaves.delete(key)
  if (isNew) await window.api.discardIfEmpty(key)
}
