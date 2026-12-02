import { useCallback, useState } from 'react'
import { errorText } from './errors'

export interface ErrorMessage {
  /** 画面の上に出しているエラー。なければ null */
  error: string | null
  /** エラーを出す（null で消す） */
  setError: (message: string | null) => void
  /** 裏方の操作を呼び、失敗したら画面の上に理由を出す */
  run: (action: () => Promise<unknown>) => Promise<void>
}

/** 画面の上に出すエラーと、裏方の操作を呼ぶ run */
export function useErrorMessage(): ErrorMessage {
  const [error, setError] = useState<string | null>(null)
  const run = useCallback(async (action: () => Promise<unknown>): Promise<void> => {
    setError(null)
    try {
      await action()
    } catch (e) {
      setError(errorText(e))
    }
  }, [])
  return { error, setError, run }
}
