import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { MemberStore } from './memberStore'

describe('MemberStore', () => {
  let root: string

  beforeEach(() => {
    root = resolve(mkdtempSync(join(tmpdir(), 'mokkan-members-')))
  })

  afterEach(() => {
    rmSync(root, { recursive: true, force: true })
  })

  it('tasks/ の直下の MEMBERS.md と競合コピーだけを受け持つ', () => {
    const m = new MemberStore(root)
    expect(m.watchedDirs).toEqual([])
    expect(m.owns(join(root, 'MEMBERS.md'))).toBe(true)
    expect(m.owns(join(root, 'MEMBERS (1).md'))).toBe(true)
    expect(m.owns(join(root, 'notes', 'MEMBERS.md'))).toBe(false)
    expect(m.owns(join(root, 'TAGS.md'))).toBe(false)
  })

  it('ないときは null。外で変わったら読み直し、競合コピーと読めない理由も拾う', async () => {
    const m = new MemberStore(root)
    await m.loadAll()
    expect(m.snapshot()).toEqual({ members: null, memberFile: { error: null, conflicts: [] } })

    writeFileSync(join(root, 'MEMBERS.md'), '---\nmembers: [高橋, 山本]\n---\n')
    writeFileSync(join(root, 'MEMBERS (1).md'), '---\nmembers: [高橋]\n---\n')
    await m.changed()
    expect(m.snapshot()).toEqual({
      members: ['高橋', '山本'],
      memberFile: { error: null, conflicts: ['MEMBERS (1).md'] }
    })

    writeFileSync(join(root, 'MEMBERS.md'), '# メンバー\n')
    await m.changed()
    expect(m.snapshot().members).toBeNull()
    expect(m.snapshot().memberFile.error).toContain('frontmatter がありません')

    rmSync(join(root, 'MEMBERS.md'))
    rmSync(join(root, 'MEMBERS (1).md'))
    await m.removed()
    expect(m.snapshot()).toEqual({ members: null, memberFile: { error: null, conflicts: [] } })
  })
})
