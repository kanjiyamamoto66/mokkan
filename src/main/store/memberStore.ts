// メンバーの一覧（tasks/MEMBERS.md）の読み込み。フォルダごとに持つ。アプリは書かない（人か AI が書く）

import { readdir, readFile } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import type { FolderState } from '../../shared/api'
import { MEMBERS_FILE, isMembersConflictFileName, parseMembers } from '../../shared/members'
import { isErrno } from './files'
import type { WatchedPart } from './watchedPart'

export class MemberStore implements WatchedPart {
  /** MEMBERS.md の名前（なければ null）と、読めなかった理由、同期サービスの競合コピー */
  private members: string[] | null = null
  private fileError: string | null = null
  private readonly conflicts = new Set<string>()
  /** MEMBERS.md は tasks/ の直下なので、tasks/ 自体のほかに監視するフォルダはない */
  readonly watchedDirs: readonly string[] = []

  /**
   * @param root tasks/ フォルダの絶対パス（resolve したもの）
   */
  constructor(private readonly root: string) {}

  /** FolderState の members と memberFile */
  snapshot(): Pick<FolderState, 'members' | 'memberFile'> {
    return {
      members: this.members ? [...this.members] : null,
      memberFile: { error: this.fileError, conflicts: [...this.conflicts].sort() }
    }
  }

  /** tasks/ 直下の MEMBERS.md か、その競合コピーか */
  owns(path: string): boolean {
    const full = resolve(path)
    if (dirname(full) !== this.root) return false
    const name = basename(full)
    return name === MEMBERS_FILE || isMembersConflictFileName(name)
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

  /** MEMBERS.md の名前と、競合コピーを読み直す */
  private async load(): Promise<void> {
    try {
      const { members, error } = parseMembers(await readFile(join(this.root, MEMBERS_FILE), 'utf8'))
      this.members = members
      this.fileError = error
    } catch (error) {
      this.members = null
      this.fileError = isErrno(error, 'ENOENT')
        ? null
        : `${MEMBERS_FILE} を読めません：${(error as Error).message}`
    }
    this.conflicts.clear()
    try {
      for (const e of await readdir(this.root, { withFileTypes: true })) {
        if (e.isFile() && isMembersConflictFileName(e.name)) this.conflicts.add(e.name)
      }
    } catch (error) {
      console.error('[mokkan] tasks フォルダを読めませんでした', error)
    }
  }
}
