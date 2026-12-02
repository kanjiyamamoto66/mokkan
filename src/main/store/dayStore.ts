// 時間割（tasks/days/）の読み書き。個人のフォルダの TaskStore にだけ付ける（チームのフォルダには時間割を置かない）
// ファイルの中身は持たず、日のファイルの更新日時だけを持つ（画面が開くときに readDay で読み、更新日時が変わったら読み直す）

import { existsSync } from 'node:fs'
import { mkdir, readdir, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import type { SaveResult } from '../../shared/api'
import {
  DEFAULT_WORK_HOURS,
  ROUTINE_FILE,
  applyDayEdit,
  dateOfDayFile,
  dayEditError,
  entryLine,
  isValidDate,
  newDayText,
  parseRoutine,
  routineFor,
  routineWorkHours,
  setRoutineWorkHours,
  type DayEdit,
  type WorkHours
} from '../../shared/day'
import { isErrno, readOptional } from './files'
import type { PartHost, WatchedPart } from './watchedPart'

export class DayStore implements WatchedPart {
  /** days/ のファイル（日付か 'routine'）と更新日時 */
  private readonly days = new Map<string, number>()
  /** 時間割の書き換えを、1件ずつ順に行うための待ち行列 */
  private queue: Promise<unknown> = Promise.resolve()
  readonly watchedDirs: readonly string[]

  /**
   * @param daysDir tasks/days/ の絶対パス（resolve したもの）
   */
  constructor(
    private readonly daysDir: string,
    private readonly host: PartHost
  ) {
    this.watchedDirs = [daysDir]
  }

  /** 日のファイルと更新日時（FolderState.days） */
  snapshot(): Record<string, number> {
    return Object.fromEntries(this.days)
  }

  owns(path: string): boolean {
    return this.dayNameOf(path) !== null
  }

  async loadAll(): Promise<void> {
    if (!existsSync(this.daysDir)) return
    const entries = await readdir(this.daysDir, { withFileTypes: true })
    await Promise.all(
      entries.filter((e) => e.isFile()).map((e) => this.loadDay(join(this.daysDir, e.name)))
    )
  }

  changed(path: string): Promise<void> {
    return this.loadDay(path)
  }

  async removed(path: string): Promise<void> {
    const day = this.dayNameOf(path)
    if (day) this.days.delete(day)
  }

  /** days/ の直下の日のファイル（`2026-11-24.md`）なら日付、routine.md なら 'routine'。そうでなければ null */
  private dayNameOf(path: string): string | null {
    const full = resolve(path)
    if (dirname(full) !== this.daysDir) return null
    const name = basename(full)
    if (name === ROUTINE_FILE) return 'routine'
    return dateOfDayFile(name)
  }

  /** 日のファイルの更新日時を覚え直す（中身は画面が開くときに読む） */
  private async loadDay(path: string): Promise<void> {
    const day = this.dayNameOf(path)
    if (!day) return
    try {
      this.days.set(day, (await stat(path)).mtimeMs)
    } catch (error) {
      if (!isErrno(error, 'ENOENT')) throw error
      this.days.delete(day)
    }
  }

  private dayPath(day: string): string {
    if (day !== 'routine' && !isValidDate(day)) {
      throw new Error(`時間割の日付が正しくありません：${day}`)
    }
    return join(this.daysDir, day === 'routine' ? ROUTINE_FILE : `${day}.md`)
  }

  /**
   * その日の時間割（days/YYYY-MM-DD.md）といつもの予定（days/routine.md）の中身を読む。ないものは null
   */
  async readDay(date: string): Promise<{ text: string | null; routine: string | null }> {
    const [text, routine] = await Promise.all([
      readOptional(this.dayPath(date)),
      readOptional(this.dayPath('routine'))
    ])
    return { text, routine }
  }

  /** 作業する時間（days/routine.md の frontmatter の work）。ない・読めないときは 9:00〜18:00 */
  async readWorkHours(): Promise<WorkHours> {
    return routineWorkHours(await readOptional(this.dayPath('routine'))) ?? DEFAULT_WORK_HOURS
  }

  /**
   * 作業する時間を days/routine.md の frontmatter の work に書く（その行だけを書き換える。なければ作る）。
   * 時間割の書き換えと同じ待ち行列で1件ずつ行う
   */
  saveWorkHours(hours: WorkHours): Promise<void> {
    const run = this.queue.then(() => this.saveWorkHoursNow(hours))
    this.queue = run.catch(() => undefined)
    return run
  }

  private async saveWorkHoursNow(hours: WorkHours): Promise<void> {
    if (!this.host.isReady()) throw new Error('tasks フォルダが使える状態ではありません')
    const path = this.dayPath('routine')
    const current = await readOptional(path)
    const next = setRoutineWorkHours(current, hours)
    if (current === null) {
      await mkdir(this.daysDir, { recursive: true })
      // 同期などで現れていたら上書きせず、読み直して書き換える
      try {
        await writeFile(path, next, { flag: 'wx' })
      } catch (error) {
        if (!isErrno(error, 'EEXIST')) throw error
        const appeared = await readOptional(path)
        await writeFile(path, setRoutineWorkHours(appeared, hours))
      }
    } else if (next !== current) {
      await writeFile(path, next)
    }
    await this.loadDay(path)
    this.host.scheduleEmit()
  }

  /**
   * その日の時間割を書き換える。ファイルの今の中身が base（画面が最後に読んだ中身。なかったなら null）と
   * 同じときだけ書く。ファイルがなければ作り、今日か先の日ならいつもの予定（routine.md）の当たる行を写す
   * @param today 今日（YYYY-MM-DD。いつもの予定を写すかを決める）
   */
  updateDay(date: string, base: string | null, edit: DayEdit, today: string): Promise<SaveResult> {
    const run = this.queue.then(() => this.updateDayNow(date, base, edit, today))
    this.queue = run.catch(() => undefined)
    return run
  }

  private async updateDayNow(
    date: string,
    base: string | null,
    edit: DayEdit,
    today: string
  ): Promise<SaveResult> {
    if (!this.host.isReady()) throw new Error('tasks フォルダが使える状態ではありません')
    if (!isValidDate(date)) throw new Error(`時間割の日付が正しくありません：${date}`)
    const invalid = dayEditError(edit)
    if (invalid) throw new Error(invalid)
    const path = this.dayPath(date)
    const current = await readOptional(path)
    if (current !== base) return { status: 'conflict', text: current ?? '' }

    let text = current
    if (text === null) {
      const routine = date >= today ? await readOptional(this.dayPath('routine')) : null
      const lines = routine
        ? routineFor(parseRoutine(routine), date).map((r) => entryLine(r.start, r.end, r.content))
        : []
      text = newDayText(date, lines)
    }
    const next = applyDayEdit(text, edit)
    if (next === null) return { status: 'conflict', text: current ?? '' }
    // 中身が変わらない（ファイルがあるときの touch など）なら書かない（更新日時も変えない）
    if (next === current) return { status: 'saved', text: next }
    if (current === null) {
      await mkdir(this.daysDir, { recursive: true })
      // 同じ日のファイルが同期などで現れていたら上書きしない
      try {
        await writeFile(path, next, { flag: 'wx' })
      } catch (error) {
        if (!isErrno(error, 'EEXIST')) throw error
        return { status: 'conflict', text: (await readOptional(path)) ?? '' }
      }
    } else {
      await writeFile(path, next)
    }
    await this.loadDay(path)
    this.host.scheduleEmit()
    return { status: 'saved', text: next }
  }
}
