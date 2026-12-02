// ファイルの読み書きで、TaskStore と部品が共通で使う小さな道具

import { readFile } from 'node:fs/promises'

/** Node のファイル操作のエラーが、その code（ENOENT など）か */
export function isErrno(error: unknown, code: string): boolean {
  return (error as NodeJS.ErrnoException | null)?.code === code
}

/** ファイルの中身を読む。なければ null（ほかのエラーはそのまま投げる） */
export async function readOptional(path: string): Promise<string | null> {
  try {
    return await readFile(path, 'utf8')
  } catch (error) {
    if (isErrno(error, 'ENOENT')) return null
    throw error
  }
}
