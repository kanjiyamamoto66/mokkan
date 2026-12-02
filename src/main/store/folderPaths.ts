// 1つの tasks/ フォルダの中の場所（絶対パス）。TaskStore と、TaskStore から分けた部品が共通で使う

import { resolve } from 'node:path'
import { ARCHIVE_DIR } from '../../shared/archive'
import { DAYS_DIR } from '../../shared/day'
import { NOTES_DIR } from '../../shared/note'

export interface FolderPaths {
  /** tasks/ フォルダ */
  root: string
  /** tasks/tickets/ */
  tickets: string
  /** tasks/archive/ */
  archive: string
  /** tasks/notes/ */
  notes: string
  /** tasks/days/（時間割） */
  days: string
}

/** tasks/ フォルダの場所から、中の場所を作る（どれも resolve した絶対パス） */
export function folderPaths(tasksDir: string): FolderPaths {
  return {
    root: resolve(tasksDir),
    tickets: resolve(tasksDir, 'tickets'),
    archive: resolve(tasksDir, ARCHIVE_DIR),
    notes: resolve(tasksDir, NOTES_DIR),
    days: resolve(tasksDir, DAYS_DIR)
  }
}
