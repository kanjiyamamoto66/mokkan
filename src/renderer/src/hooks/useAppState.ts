import { useEffect, useState } from 'react'
import type { AppState } from '../../../shared/api'

/** 裏方から受け取った最新の状態（起動したときは getState で取り、その後は変わるたびに受け取る）。読み込む前は null */
export function useAppState(): AppState | null {
  const [state, setState] = useState<AppState | null>(null)
  useEffect(() => {
    const unsubscribe = window.api.onStateChange(setState)
    window.api.getState().then(setState)
    return unsubscribe
  }, [])
  return state
}
