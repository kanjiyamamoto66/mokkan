import { describe, expect, it, vi } from 'vitest'
import { parseNote } from '../../shared/note'
import { parseTicket } from '../../shared/ticket'
import {
  MAX_SEARCH_HITS,
  backlinksTo,
  fixLinkIn,
  lintAll,
  searchFiles,
  type QueryFile,
  type ReadFileText
} from './fileQuery'

const ticket = (id: string, title: string, body = ''): [QueryFile, string] => {
  const text = `---\nid: ${id}\nstatus: todo\n---\n\n# ${title}\n${body}`
  return [parseTicket(`${id}.md`, text), text]
}

const note = (path: string, id: string, title: string, body = ''): [QueryFile, string] => {
  const text = `---\nid: ${id}\ntype: knowledge\nreviewed: 2026-11-01\n---\n\n# ${title}\n${body}`
  return [parseNote(path, text), text]
}

/** 見本の一覧と、中身を返す読み方（読めないファイルは throw） */
function fixture(
  entries: [QueryFile, string][],
  unreadable: string[] = []
): { files: QueryFile[]; read: ReadFileText } {
  const texts = new Map(entries.map(([f, t]) => [f.fileName, t]))
  const read: ReadFileText = vi.fn(async (file) => {
    if (unreadable.includes(file.fileName)) throw new Error('EBUSY')
    return texts.get(file.fileName)!
  })
  return { files: entries.map(([f]) => f), read }
}

describe('searchFiles', () => {
  it('呼ばれるたびに読んで探し、読めないファイルは飛ばす', async () => {
    const { files, read } = fixture(
      [
        ticket('20261101-0900-aaaa', '見積を出す', '金額を確かめる\n'),
        ticket('20261101-0900-bbbb', '請求', '見積の写しを付ける\n'),
        ticket('20261101-0900-cccc', '見積の読めないもの')
      ],
      ['20261101-0900-cccc.md']
    )
    const hits = await searchFiles(files, read, '見積', { includeTranscript: false })
    expect(hits.map((h) => h.title)).toEqual(['見積を出す', '請求'])
    expect(read).toHaveBeenCalledTimes(3)
    expect(await searchFiles(files, read, '  ', { includeTranscript: false })).toEqual([])
  })

  it(`当たりは ${MAX_SEARCH_HITS} 件まで`, async () => {
    const entries = Array.from({ length: MAX_SEARCH_HITS + 5 }, (_, i) =>
      ticket(`20261101-0900-${String(i).padStart(4, '0')}`, `見積 ${i}`)
    )
    const { files, read } = fixture(entries)
    expect(await searchFiles(files, read, '見積', { includeTranscript: false })).toHaveLength(
      MAX_SEARCH_HITS
    )
  })
})

describe('lintAll・backlinksTo', () => {
  const howto = note('notes/共通/20261101-0900-kn01_手順.md', '20261101-0900-kn01', '手順')
  const index = note(
    'notes/共通/20261101-0900-ix01_入口.md',
    '20261101-0900-ix01',
    '入口',
    '[手順](20261101-0900-kn01_手順.md)\n[ない](20261101-0900-zzzz.md)\n'
  )

  it('切れたリンクを見つけ、被リンクを返す', async () => {
    const { files, read } = fixture([howto, index])
    const items = await lintAll(files, read, '2026-11-10')
    expect(items.some((i) => i.kind === 'broken-link')).toBe(true)
    expect(await backlinksTo(howto[0].fileName, files, read)).toEqual([
      { key: index[0].key, title: '入口' }
    ])
  })
})

describe('fixLinkIn', () => {
  it('リンク先の今のファイルへの相対パスに書き換え、読んだ中身と同じときだけ書く', async () => {
    const target = ticket('20261101-0900-aaaa', '見積')
    const [file, text] = note(
      'notes/案件A/20261101-0900-n001_定例.md',
      '20261101-0900-n001',
      '定例',
      '[見積](20261101-0900-aaaa.md)\n'
    )
    const save = vi.fn(async (_path: string, _base: string, next: string) => ({
      status: 'saved' as const,
      text: next
    }))
    const read = vi.fn(async () => text)
    await fixLinkIn([target[0], file], { read, save }, file.fileName, '20261101-0900-aaaa.md')
    expect(save).toHaveBeenCalledWith(
      file.fileName,
      text,
      text.replace('(20261101-0900-aaaa.md)', '(../../tickets/20261101-0900-aaaa.md)')
    )

    await expect(
      fixLinkIn([target[0], file], { read, save }, file.fileName, '20261101-0900-zzzz.md')
    ).rejects.toThrow('リンク先')
    const conflict = vi.fn(async () => ({ status: 'conflict' as const, text: '' }))
    await expect(
      fixLinkIn([target[0], file], { read, save: conflict }, file.fileName, '20261101-0900-aaaa.md')
    ).rejects.toThrow('ファイルが変わった')
  })
})
