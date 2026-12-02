import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DayStore } from './dayStore'

const ROUTINE = '---\nwork: 09:30-17:30\n---\n\n# いつもの予定\n\n- weekdays 09:00-09:15 朝会\n'

describe('DayStore', () => {
  let daysDir: string
  let ready: boolean
  let emits: number

  beforeEach(() => {
    daysDir = resolve(mkdtempSync(join(tmpdir(), 'mokkan-days-')), 'days')
    ready = true
    emits = 0
  })

  afterEach(() => {
    rmSync(resolve(daysDir, '..'), { recursive: true, force: true })
  })

  function days(): DayStore {
    return new DayStore(daysDir, { isReady: () => ready, scheduleEmit: () => emits++ })
  }

  it('days/ の直下の日のファイルと routine.md だけを受け持つ', () => {
    const d = days()
    expect(d.watchedDirs).toEqual([daysDir])
    expect(d.owns(join(daysDir, '2026-11-30.md'))).toBe(true)
    expect(d.owns(join(daysDir, 'routine.md'))).toBe(true)
    expect(d.owns(join(daysDir, 'メモ.md'))).toBe(false)
    expect(d.owns(join(daysDir, 'old', '2026-11-30.md'))).toBe(false)
    expect(d.owns(join(daysDir, '..', 'TAGS.md'))).toBe(false)
  })

  it('起動時に日のファイルの更新日時を読み、消えたら外す', async () => {
    mkdirSync(daysDir)
    writeFileSync(join(daysDir, '2026-11-30.md'), '---\ndate: 2026-11-30\n---\n')
    writeFileSync(join(daysDir, 'routine.md'), ROUTINE)
    writeFileSync(join(daysDir, 'メモ.md'), 'x')
    const d = days()
    await d.loadAll()
    expect(Object.keys(d.snapshot()).sort()).toEqual(['2026-11-30', 'routine'])
    rmSync(join(daysDir, '2026-11-30.md'))
    await d.removed(join(daysDir, '2026-11-30.md'))
    expect(Object.keys(d.snapshot())).toEqual(['routine'])
  })

  it('days/ がなくても読み込める', async () => {
    const d = days()
    await d.loadAll()
    expect(d.snapshot()).toEqual({})
    expect(await d.readDay('2026-11-30')).toEqual({ text: null, routine: null })
  })

  it('ない日は作り、今日か先の日ならいつもの予定を写す（過ぎた日は写さない）', async () => {
    mkdirSync(daysDir)
    writeFileSync(join(daysDir, 'routine.md'), ROUTINE)
    const d = days()
    const add = { kind: 'add', start: 600, end: 660, content: '資料' } as const
    expect(await d.updateDay('2026-11-30', null, add, '2026-11-30')).toEqual({
      status: 'saved',
      text: '---\ndate: 2026-11-30\n---\n\n- 09:00-09:15 朝会\n- 10:00-11:00 資料\n'
    })
    expect(await d.updateDay('2026-11-23', null, add, '2026-11-30')).toEqual({
      status: 'saved',
      text: '---\ndate: 2026-11-23\n---\n\n- 10:00-11:00 資料\n'
    })
    expect(d.snapshot()['2026-11-30']).toBeTypeOf('number')
    expect(emits).toBe(2)
  })

  it('画面が読んだ中身と違えば書かずに今の中身を返し、日付や書き換えがおかしければ断る', async () => {
    const d = days()
    const add = { kind: 'add', start: 600, end: 660, content: '資料' } as const
    const first = await d.updateDay('2026-11-30', null, add, '2026-11-30')
    expect(first.status).toBe('saved')
    expect(await d.updateDay('2026-11-30', null, add, '2026-11-30')).toEqual({
      status: 'conflict',
      text: readFileSync(join(daysDir, '2026-11-30.md'), 'utf8')
    })
    await expect(d.updateDay('2026-13-01', null, add, '2026-11-30')).rejects.toThrow('日付')
    await expect(
      d.updateDay(
        '2026-11-30',
        null,
        { kind: 'add', start: 700, end: 600, content: 'x' },
        '2026-11-30'
      )
    ).rejects.toThrow()
    await expect(d.readDay('../secret')).rejects.toThrow('日付')
  })

  it('時間割の書き換えと作業する時間の保存を、続けて呼んでも1件ずつ順に書く', async () => {
    const d = days()
    const day = '2026-11-30'
    const [a, , b] = await Promise.all([
      d.updateDay(day, null, { kind: 'add', start: 600, end: 660, content: 'A' }, day),
      d.saveWorkHours({ start: 480, end: 1020 }),
      d.updateDay(day, null, { kind: 'add', start: 700, end: 760, content: 'B' }, day)
    ])
    expect(a.status).toBe('saved')
    // 2件目は1件目が書いた後に読むので、画面が読んだ中身（null）と違い、上書きしない
    expect(b.status).toBe('conflict')
    expect(await d.readWorkHours()).toEqual({ start: 480, end: 1020 })
  })

  it('フォルダが使える状態でなければ書かない', async () => {
    ready = false
    const d = days()
    await expect(d.updateDay('2026-11-30', null, { kind: 'touch' }, '2026-11-30')).rejects.toThrow(
      '使える状態ではありません'
    )
    await expect(d.saveWorkHours({ start: 480, end: 1020 })).rejects.toThrow(
      '使える状態ではありません'
    )
  })
})
