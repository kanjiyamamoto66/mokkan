import { useCallback, useEffect, useState } from 'react'
import type { FolderId } from '../../../shared/folder'
import type { FolderInfo } from '../../../shared/folders'
import { needsRuleUpdate } from '../../../shared/ruleFiles'

/**
 * ルールのファイルの更新を勧めるフォルダ（前の版のもの・ないものがあるフォルダ。needsRuleUpdate）
 * 版を上げたときの案内の帯にフォルダの名前を出すのと、設定の「ルールのファイル」で初めに開くフォルダと
 * 「（更新あり）」の印に使う。使える状態のフォルダだけを確かめる
 * @param enabled 確かめるか（帯を出すとき・設定を開いているときだけ）
 * @returns 確かめ終わるまでは null。refresh で確かめ直す（更新した後）
 */
export function useRuleUpdates(
  folders: readonly FolderInfo[],
  enabled: boolean
): { updates: FolderId[] | null; refresh: () => void } {
  const [updates, setUpdates] = useState<FolderId[] | null>(null)
  const [round, setRound] = useState(0)
  // フォルダの並びと状態が変わったときだけ確かめ直す（表示名や色が変わっただけでは確かめない）
  const readyKey = folders
    .filter((f) => f.status === 'ready')
    .map((f) => f.id)
    .join(',')

  useEffect(() => {
    if (!enabled) return
    let cancelled = false
    const ids = readyKey === '' ? [] : (readyKey.split(',') as FolderId[])
    void Promise.all(
      ids.map(async (id) => {
        try {
          return needsRuleUpdate(await window.api.checkRuleFiles(id)) ? [id] : []
        } catch (e) {
          console.error('[mokkan] ルールのファイルを確かめられませんでした', e)
          return []
        }
      })
    ).then((found) => {
      if (!cancelled) setUpdates(found.flat())
    })
    return () => {
      cancelled = true
    }
  }, [enabled, readyKey, round])

  const refresh = useCallback(() => setRound((r) => r + 1), [])
  return { updates: enabled ? updates : null, refresh }
}
