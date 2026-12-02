// タグの色（tasks/TAGS.md）の読み書き。フォルダごとに持つ

import { readdir, readFile, writeFile } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import type { FolderState } from '../../shared/api'
import {
  TAGS_FILE,
  isTagsConflictFileName,
  parseTagColors,
  setTagColorText,
  type TagColors
} from '../../shared/tagColor'
import { isErrno } from './files'
import type { PartHost, WatchedPart } from './watchedPart'

export class TagColorStore implements WatchedPart {
  /** TAGS.md のタグの色と、読めなかった理由、同期サービスの競合コピー */
  private colors: TagColors = {}
  private fileError: string | null = null
  private readonly conflicts = new Set<string>()
  /** タグの色の書き込みを、1件ずつ順に行うための待ち行列 */
  private queue: Promise<unknown> = Promise.resolve()
  /** TAGS.md は tasks/ の直下なので、tasks/ 自体のほかに監視するフォルダはない */
  readonly watchedDirs: readonly string[] = []

  /**
   * @param root tasks/ フォルダの絶対パス（resolve したもの）
   */
  constructor(
    private readonly root: string,
    private readonly host: PartHost
  ) {}

  /** FolderState の tagColors と tagFile */
  snapshot(): Pick<FolderState, 'tagColors' | 'tagFile'> {
    return {
      tagColors: { ...this.colors },
      tagFile: { error: this.fileError, conflicts: [...this.conflicts].sort() }
    }
  }

  /** tasks/ 直下の TAGS.md か、その競合コピーか */
  owns(path: string): boolean {
    const full = resolve(path)
    if (dirname(full) !== this.root) return false
    const name = basename(full)
    return name === TAGS_FILE || isTagsConflictFileName(name)
  }

  loadAll(): Promise<void> {
    return this.load()
  }

  changed(): Promise<void> {
    return this.load()
  }

  removed(): Promise<void> {
    return this.load()
  }

  /**
   * タグの色を tasks/TAGS.md に書く。変えたタグの行だけを書き換える（ファイルがなければ作る）
   * 色を選んだその場で読んで書くので、画面が前に読んだ内容とは比べない（外部の変更はその時点の内容に足す）
   * 続けて呼ばれても前の書き込みを消さないよう、1件ずつ順に行う
   *
   * 限界：読んでから書くまでのわずかな間に同期サービスなどで TAGS.md が変わると、その変更を上書きする。
   * TAGS.md は同期フォルダで共有するので競合しやすいが、変えるのは1行だけで、読んでからすぐ書くことで間隔を短くしている
   * @param hue 色相（0〜359）。null なら指定を外す
   */
  setTagColor(tag: string, hue: number | null): Promise<void> {
    const run = this.queue.then(() => this.setTagColorNow(tag, hue))
    this.queue = run.catch(() => undefined)
    return run
  }

  private async setTagColorNow(tag: string, hue: number | null): Promise<void> {
    if (!this.host.isReady()) throw new Error('tasks フォルダが使える状態ではありません')
    const path = join(this.root, TAGS_FILE)
    let current: string | null = null
    try {
      current = await readFile(path, 'utf8')
    } catch (error) {
      if (!isErrno(error, 'ENOENT')) throw error
    }
    const next = setTagColorText(current, tag, hue)
    if (next === current) return
    // ないときは、同じ名前のファイルがないときだけ作る（同期で現れたファイルを上書きしない）
    await writeFile(path, next, current === null ? { flag: 'wx' } : {})
    await this.load()
    this.host.scheduleEmit()
  }

  /** TAGS.md のタグの色と、競合コピーを読み直す */
  private async load(): Promise<void> {
    try {
      const { colors, error } = parseTagColors(await readFile(join(this.root, TAGS_FILE), 'utf8'))
      this.colors = colors
      this.fileError = error
    } catch (error) {
      this.colors = {}
      this.fileError = isErrno(error, 'ENOENT')
        ? null
        : `${TAGS_FILE} を読めません：${(error as Error).message}`
    }
    this.conflicts.clear()
    try {
      for (const e of await readdir(this.root, { withFileTypes: true })) {
        if (e.isFile() && isTagsConflictFileName(e.name)) this.conflicts.add(e.name)
      }
    } catch (error) {
      console.error('[mokkan] tasks フォルダを読めませんでした', error)
    }
  }
}
