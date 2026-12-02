import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { TagColorStore } from './tagColorStore'

describe('TagColorStore', () => {
  let root: string
  let ready: boolean
  let emits: number

  beforeEach(() => {
    root = resolve(mkdtempSync(join(tmpdir(), 'mokkan-tags-')))
    ready = true
    emits = 0
  })

  afterEach(() => {
    rmSync(root, { recursive: true, force: true })
  })

  function tags(): TagColorStore {
    return new TagColorStore(root, { isReady: () => ready, scheduleEmit: () => emits++ })
  }

  it('tasks/ の直下の TAGS.md と競合コピーだけを受け持つ', () => {
    const t = tags()
    expect(t.watchedDirs).toEqual([])
    expect(t.owns(join(root, 'TAGS.md'))).toBe(true)
    expect(t.owns(join(root, 'TAGS (1).md'))).toBe(true)
    expect(t.owns(join(root, 'notes', 'TAGS.md'))).toBe(false)
    expect(t.owns(join(root, 'RULES.md'))).toBe(false)
  })

  it('ないときは空。書くと作って読み直し、画面に知らせる', async () => {
    const t = tags()
    await t.loadAll()
    expect(t.snapshot()).toEqual({ tagColors: {}, tagFile: { error: null, conflicts: [] } })
    await t.setTagColor('仕事', 210)
    expect(t.snapshot().tagColors).toEqual({ 仕事: 210 })
    expect(readFileSync(join(root, 'TAGS.md'), 'utf8')).toContain('仕事: 210')
    expect(emits).toBe(1)
  })

  it('外で変わったら読み直し、競合コピーも拾う', async () => {
    const t = tags()
    await t.loadAll()
    writeFileSync(join(root, 'TAGS.md'), '---\ncolors:\n  家: 30\n---\n')
    writeFileSync(join(root, 'TAGS (1).md'), '---\ncolors: {}\n---\n')
    await t.changed()
    expect(t.snapshot()).toEqual({
      tagColors: { 家: 30 },
      tagFile: { error: null, conflicts: ['TAGS (1).md'] }
    })
    rmSync(join(root, 'TAGS.md'))
    await t.removed()
    expect(t.snapshot().tagColors).toEqual({})
  })

  it('続けて呼んでも、前の書き込みを消さない。使える状態でなければ書かない', async () => {
    const t = tags()
    await Promise.all([t.setTagColor('仕事', 10), t.setTagColor('家', 20)])
    expect(t.snapshot().tagColors).toEqual({ 仕事: 10, 家: 20 })
    ready = false
    await expect(t.setTagColor('A社', 30)).rejects.toThrow('使える状態ではありません')
  })
})
