// notes/ の下の md 以外のファイル（PDF・画像・Office など）の読み込み・監視・開くときのパスのテスト

import {
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { FolderState } from '../shared/api'
import { MAX_NOTE_FOLDER_DEPTH, TaskStore } from './taskStore'

/** 条件を満たすまで待つ（ファイル監視は非同期なので） */
async function waitFor(check: () => boolean, timeoutMs = 5000): Promise<void> {
  const start = Date.now()
  while (!check()) {
    if (Date.now() - start > timeoutMs) throw new Error('時間内に条件を満たしませんでした')
    await new Promise((r) => setTimeout(r, 50))
  }
}

const NOTE = '---\nid: 20261101-0900-abcd\ndate: 2026-11-01\ncreated: 2026-11-01\n---\n\n# 定例\n'

describe('TaskStore：notes/ の下の md 以外のファイル', () => {
  let tasksDir: string
  let notesDir: string
  let store: TaskStore | null
  let latest: FolderState | null

  beforeEach(() => {
    tasksDir = mkdtempSync(join(tmpdir(), 'mokkan-test-'))
    notesDir = join(tasksDir, 'notes')
    mkdirSync(join(tasksDir, 'tickets'))
    mkdirSync(join(notesDir, '案件A', '定例'), { recursive: true })
    store = null
    latest = null
  })

  afterEach(async () => {
    await store?.stop()
    rmSync(tasksDir, { recursive: true, force: true })
  })

  async function startStore(): Promise<TaskStore> {
    store = new TaskStore(tasksDir, (state) => (latest = state))
    await store.start()
    latest = store.getState()
    return store
  }

  const names = (): string[] => latest!.noteFiles.map((f) => f.fileName)

  it('notes/ とその下のフォルダの md 以外のファイルを、名前・大きさ・更新日時で読む（ノートには入れない）', async () => {
    writeFileSync(join(notesDir, '案件A', '20261101-0900-abcd_定例.md'), NOTE)
    writeFileSync(join(notesDir, '案件A', '見積書.pdf'), 'x'.repeat(1234))
    writeFileSync(join(notesDir, '案件A', '定例', 'ホワイトボード.jpg'), 'img')
    writeFileSync(join(notesDir, 'メモ.txt'), 'memo')
    await startStore()
    expect(names().sort()).toEqual(
      ['notes/メモ.txt', 'notes/案件A/定例/ホワイトボード.jpg', 'notes/案件A/見積書.pdf'].sort()
    )
    const pdf = latest!.noteFiles.find((f) => f.name === '見積書.pdf')!
    expect(pdf).toMatchObject({
      fileName: 'notes/案件A/見積書.pdf',
      folderId: 'personal',
      key: 'personal:notes/案件A/見積書.pdf',
      folder: '案件A',
      size: 1234
    })
    expect(pdf.modified).toBeGreaterThan(0)
    expect(latest!.notes.map((n) => n.fileName)).toEqual(['notes/案件A/20261101-0900-abcd_定例.md'])
  })

  it('隠しファイル・一時ファイル・OS のファイル・隠しフォルダの中・tickets/ のファイルは出さない', async () => {
    for (const name of [
      '.DS_Store',
      '~$見積書.docx',
      '資料.tmp',
      '動画.mp4.crdownload',
      'desktop.ini',
      'Thumbs.db'
    ]) {
      writeFileSync(join(notesDir, name), 'x')
    }
    mkdirSync(join(notesDir, '.obsidian'))
    writeFileSync(join(notesDir, '.obsidian', 'workspace.json'), '{}')
    writeFileSync(join(tasksDir, 'tickets', '添付.pdf'), 'x')
    writeFileSync(join(tasksDir, '資料.pdf'), 'x')
    writeFileSync(join(notesDir, '残す.pdf'), 'x')
    await startStore()
    expect(names()).toEqual(['notes/残す.pdf'])
  })

  it(`notes/ から ${MAX_NOTE_FOLDER_DEPTH} 段より深いフォルダのファイルは出さない`, async () => {
    const deep = Array.from({ length: MAX_NOTE_FOLDER_DEPTH + 1 }, (_, i) => `d${i + 1}`)
    mkdirSync(join(notesDir, ...deep), { recursive: true })
    writeFileSync(join(notesDir, ...deep.slice(0, -1), 'ok.pdf'), 'x')
    writeFileSync(join(notesDir, ...deep, 'deep.pdf'), 'x')
    await startStore()
    expect(names()).toEqual([`notes/${deep.slice(0, -1).join('/')}/ok.pdf`])
  })

  it('外で足す・書き換える・名前を変える・消す・フォルダごと消すと、一覧が追う', async () => {
    await startStore()
    const pdf = join(notesDir, '案件A', '見積書.pdf')
    writeFileSync(pdf, 'x')
    await waitFor(() => names().includes('notes/案件A/見積書.pdf'))

    writeFileSync(pdf, 'x'.repeat(500))
    await waitFor(() => latest!.noteFiles.find((f) => f.name === '見積書.pdf')?.size === 500)

    renameSync(pdf, join(notesDir, '案件A', '見積書_v2.pdf'))
    await waitFor(
      () =>
        names().includes('notes/案件A/見積書_v2.pdf') && !names().includes('notes/案件A/見積書.pdf')
    )

    writeFileSync(join(notesDir, '案件A', '定例', '写真.png'), 'x')
    await waitFor(() => names().includes('notes/案件A/定例/写真.png'))
    unlinkSync(join(notesDir, '案件A', '見積書_v2.pdf'))
    await waitFor(() => !names().includes('notes/案件A/見積書_v2.pdf'))

    rmSync(join(notesDir, '案件A'), { recursive: true })
    await waitFor(() => names().length === 0)

    writeFileSync(join(notesDir, '.隠し.pdf'), 'x')
    writeFileSync(join(notesDir, '作業中.tmp'), 'x')
    writeFileSync(join(notesDir, '見える.pdf'), 'x')
    await waitFor(() => names().includes('notes/見える.pdf'))
    expect(names()).toEqual(['notes/見える.pdf'])
  })

  it('noteFilePath は一覧にあるファイルだけの絶対パスを返す', async () => {
    writeFileSync(join(notesDir, '案件A', '見積書.pdf'), 'x')
    writeFileSync(join(notesDir, '案件A', 'ノート.md'), NOTE)
    const s = await startStore()
    expect(await s.noteFilePath('notes/案件A/見積書.pdf')).toBe(
      join(notesDir, '案件A', '見積書.pdf')
    )
    await expect(s.noteFilePath('notes/案件A/ない.pdf')).rejects.toThrow('ファイルが見つかりません')
    await expect(s.noteFilePath('notes/案件A/ノート.md')).rejects.toThrow(
      'ファイルが見つかりません'
    )
    await expect(s.noteFilePath('notes/../tickets/x.pdf')).rejects.toThrow(
      'ファイルが見つかりません'
    )
    await expect(s.noteFilePath('tickets/x.pdf')).rejects.toThrow('ファイルが見つかりません')
  })

  it('readNoteFile は一覧にあるファイルの中身を、上限までだけ読む', async () => {
    writeFileSync(join(notesDir, '案件A', '見積書.pdf'), Buffer.from([0x25, 0x50, 0x44, 0x46]))
    writeFileSync(join(notesDir, '案件A', '大きい.pdf'), 'x'.repeat(2000))
    writeFileSync(join(notesDir, '空.png'), '')
    const s = await startStore()
    expect([...(await s.readNoteFile('notes/案件A/見積書.pdf', 1000))]).toEqual([
      0x25, 0x50, 0x44, 0x46
    ])
    expect((await s.readNoteFile('notes/空.png', 1000)).length).toBe(0)
    await expect(s.readNoteFile('notes/案件A/大きい.pdf', 1000)).rejects.toThrow(
      '大きいので読みません（2 KB）：大きい.pdf'
    )
    await expect(s.readNoteFile('notes/案件A/ない.pdf', 1000)).rejects.toThrow(
      'ファイルが見つかりません'
    )
  })

  it('点検は、本文の資料へのリンクの先が消えたら切れたリンクに出し、戻したら出さない', async () => {
    const pdf = join(notesDir, '案件A', '見積書.pdf')
    writeFileSync(pdf, 'x')
    writeFileSync(
      join(notesDir, '案件A', '20261101-0900-abcd_定例.md'),
      `${NOTE}\n[見積書](見積書.pdf) と ![図](../図.png)\n`
    )
    writeFileSync(join(notesDir, '図.png'), 'x')
    const s = await startStore()
    const broken = async (): Promise<string[]> =>
      (await s.lint('2026-11-10')).filter((i) => i.kind === 'broken-link').map((i) => i.detail)
    expect(await broken()).toEqual([])

    rmSync(pdf)
    await waitFor(() => !names().includes('notes/案件A/見積書.pdf'))
    expect(await broken()).toEqual(['リンク先 見積書.pdf が見つかりません'])

    writeFileSync(pdf, 'x')
    await waitFor(() => names().includes('notes/案件A/見積書.pdf'))
    expect(await broken()).toEqual([])
  })

  it('一覧に載った後で消えたファイルは、noteFilePath で断る', async () => {
    writeFileSync(join(notesDir, '見積書.pdf'), 'x')
    const s = await startStore()
    rmSync(join(notesDir, '見積書.pdf'))
    await expect(s.noteFilePath('notes/見積書.pdf')).rejects.toThrow('ファイルが見つかりません')
  })

  it('シンボリックリンクは出さない（作れない環境では試さない）', async () => {
    const target = join(tasksDir, '外.pdf')
    writeFileSync(target, 'x')
    try {
      symlinkSync(target, join(notesDir, 'リンク.pdf'), 'file')
    } catch {
      return // Windows で開発者モードでないと作れない
    }
    writeFileSync(join(notesDir, '本物.pdf'), 'x')
    const s = await startStore()
    expect(names()).toEqual(['notes/本物.pdf'])
    await expect(s.noteFilePath('notes/リンク.pdf')).rejects.toThrow('ファイルが見つかりません')
  })

  /** notes/ の外のフォルダ（中に PDF）へのジャンクション（Windows 以外ではシンボリックリンク）を作る */
  function linkFolder(at: string): void {
    const outside = join(tasksDir, '外')
    mkdirSync(outside, { recursive: true })
    writeFileSync(join(outside, '外の資料.pdf'), 'x')
    symlinkSync(outside, at, 'junction')
  }

  it('シンボリックリンク・ジャンクションにしたフォルダの中のファイルは、起動の前に置いても後に足しても出さない', async () => {
    linkFolder(join(notesDir, '前のリンク'))
    writeFileSync(join(notesDir, '本物.pdf'), 'x')
    await startStore()
    expect(names()).toEqual(['notes/本物.pdf'])

    // 起動の後に作ったリンクのフォルダは、監視（chokidar）が中までたどるが、一覧にも木にも入れない（ノートも）
    mkdirSync(join(tasksDir, '外', '中'), { recursive: true })
    writeFileSync(join(tasksDir, '外', '20261101-0900-abcd_外のノート.md'), NOTE)
    linkFolder(join(notesDir, '案件A', '後のリンク'))
    writeFileSync(join(tasksDir, '外', '後で足した.pdf'), 'x')
    writeFileSync(join(notesDir, '案件A', '後の本物.pdf'), 'x')
    await waitFor(() => names().includes('notes/案件A/後の本物.pdf'))
    await new Promise((r) => setTimeout(r, 500))
    expect(names().sort()).toEqual(['notes/本物.pdf', 'notes/案件A/後の本物.pdf'].sort())
    expect(latest!.notes).toEqual([])
    expect(latest!.noteFolders.filter((f) => f.includes('リンク'))).toEqual([])
  })

  it('一覧に載った後でフォルダがリンクに置き換わったら、noteFilePath で断る', async () => {
    writeFileSync(join(notesDir, '案件A', '外の資料.pdf'), 'x')
    const s = await startStore()
    expect(names()).toContain('notes/案件A/外の資料.pdf')
    await s.stop() // 監視が一覧から外す前に確かめたいので止める
    rmSync(join(notesDir, '案件A'), { recursive: true })
    linkFolder(join(notesDir, '案件A'))
    await expect(s.noteFilePath('notes/案件A/外の資料.pdf')).rejects.toThrow(
      'ファイルが見つかりません'
    )
  })
})
