import { describe, expect, it } from 'vitest'
import {
  encodeLinkPath,
  idFromHref,
  findById,
  linkCandidates,
  markdownLinkDestination,
  normalizeForSearch,
  relativeLinkPath,
  resolveLinkPath,
  splitHref,
  tasksPathOf,
  type LinkTarget
} from './links'
import { PERSONAL_FOLDER, asFolderId, fileKey, type FolderId } from './folder'

const TEAM = asFolderId('t-0123abcd')

describe('tasksPathOf と resolveLinkPath', () => {
  it('キーを tasks/ からのパスにする', () => {
    expect(tasksPathOf('20261101-0900-t001.md')).toBe('tickets/20261101-0900-t001.md')
    expect(tasksPathOf('archive/20261101-0900-t001.md')).toBe('archive/20261101-0900-t001.md')
    expect(tasksPathOf('notes/A社/x.md')).toBe('notes/A社/x.md')
  })

  it('リンク先を、書いたファイルのフォルダから読む', () => {
    expect(resolveLinkPath('notes/A社/x.md', '../../tickets/y.md')).toBe('tickets/y.md')
    expect(resolveLinkPath('notes/A社/x.md', './y.md#見出し')).toBe('notes/A社/y.md')
    expect(resolveLinkPath('t.md', '../notes/%E5%85%B1%E9%80%9A/y.md?a')).toBe('notes/共通/y.md')
    expect(resolveLinkPath('t.md', '../../y.md')).toBeNull()
    expect(resolveLinkPath('t.md', '/y.md')).toBeNull()
    expect(resolveLinkPath('t.md', 'https://example.com/y.md')).toBeNull()
  })
})

describe('relativeLinkPath', () => {
  it('同じフォルダならファイル名だけ、違えば ../フォルダ/ファイル名', () => {
    expect(relativeLinkPath('a.md', 'b_見積.md')).toBe('b_見積.md')
    expect(relativeLinkPath('notes/n.md', 'b_見積.md')).toBe('../tickets/b_見積.md')
    expect(relativeLinkPath('a.md', 'notes/n_定例.md')).toBe('../notes/n_定例.md')
    expect(relativeLinkPath('archive/x.md', 'archive/y.md')).toBe('y.md')
    expect(relativeLinkPath('notes/n.md', 'archive/y.md')).toBe('../archive/y.md')
  })

  it('notes/ の中のフォルダの深さに合わせて ../ を重ねる', () => {
    expect(relativeLinkPath('notes/案件A/定例/n.md', 'b.md')).toBe('../../../tickets/b.md')
    expect(relativeLinkPath('notes/案件A/n.md', 'notes/案件A/m.md')).toBe('m.md')
    expect(relativeLinkPath('notes/案件A/n.md', 'notes/共通/m.md')).toBe('../共通/m.md')
    expect(relativeLinkPath('notes/n.md', 'notes/案件A/定例/m.md')).toBe('案件A/定例/m.md')
    expect(relativeLinkPath('notes/案件A/定例/n.md', 'notes/m.md')).toBe('../../m.md')
    expect(relativeLinkPath('a.md', 'notes/案件A/m.md')).toBe('../notes/案件A/m.md')
  })
})

describe('idFromHref', () => {
  it('リンク先のファイル名の先頭の ID を読む（フォルダやタイトル部分は問わない）', () => {
    expect(idFromHref('../tickets/20261015-1510-mt02_A社に見積書を送る.md')).toBe(
      '20261015-1510-mt02'
    )
    expect(idFromHref('20261015-1510-mt02.md')).toBe('20261015-1510-mt02')
    expect(idFromHref('../archive/20261015-1510-mt02_%E8%A6%8B%E7%A9%8D.md')).toBe(
      '20261015-1510-mt02'
    )
  })

  it('URL や ID で始まらないファイルは対象外', () => {
    expect(idFromHref('https://example.com/20261015-1510-mt02.md')).toBeNull()
    expect(idFromHref('../RULES.md')).toBeNull()
    expect(idFromHref('memo.md')).toBeNull()
  })
})

describe('linkCandidates', () => {
  const target = (
    fileName: string,
    id: string | null,
    title: string,
    modified: number,
    folderId: FolderId = PERSONAL_FOLDER
  ): LinkTarget => ({ key: fileKey(folderId, fileName), folderId, fileName, id, title, modified })
  const targets = [
    target('a.md', '20261001-0900-aaaa', 'A社に見積書を送る', 1),
    target('notes/b.md', '20261002-0900-bbbb', 'A社定例', 3),
    target('archive/c.md', '20261003-0900-cccc', 'ケンタくんの件', 2),
    target('d.md', null, 'id なし', 9),
    // ほかのフォルダの同じパスのファイルも候補に出す
    target('a.md', '20261004-0900-dddd', 'チームの件', 0, TEAM)
  ]
  const x = fileKey(PERSONAL_FOLDER, 'x.md')

  it('タイトルか ID の部分一致で、最近更新したものを上に出す。自分と id のないものは出さない', () => {
    expect(linkCandidates('a社', targets, x).map((t) => t.fileName)).toEqual(['notes/b.md', 'a.md'])
    expect(
      linkCandidates('', targets, fileKey(PERSONAL_FOLDER, 'notes/b.md')).map((t) => t.key)
    ).toEqual(['personal:archive/c.md', 'personal:a.md', 't-0123abcd:a.md'])
    expect(linkCandidates('0900-cc', targets, x).map((t) => t.fileName)).toEqual(['archive/c.md'])
    // 自分はキーで除く（ほかのフォルダの同じパスのファイルは出す）
    expect(
      linkCandidates('', targets, fileKey(PERSONAL_FOLDER, 'a.md')).map((t) => t.key)
    ).toContain('t-0123abcd:a.md')
  })

  it('カタカナとひらがな、全角と半角を区別しない', () => {
    expect(linkCandidates('けんた', targets, x).map((t) => t.fileName)).toEqual(['archive/c.md'])
    expect(normalizeForSearch('ＡＢＣ　カナ')).toBe('abc かな')
  })
})

describe('findById', () => {
  it('同じ ID がいくつかあれば、指定したフォルダのものを先に選ぶ', () => {
    const files = [
      { id: 'a', folderId: TEAM, name: 'チーム' },
      { id: 'a', folderId: PERSONAL_FOLDER, name: '個人' },
      { id: 'b', folderId: TEAM, name: 'チームだけ' }
    ]
    expect(findById(files, 'a', PERSONAL_FOLDER)?.name).toBe('個人')
    expect(findById(files, 'a', TEAM)?.name).toBe('チーム')
    expect(findById(files, 'b', PERSONAL_FOLDER)?.name).toBe('チームだけ')
    expect(findById(files, 'c', PERSONAL_FOLDER)).toBeUndefined()
  })
})

describe('markdownLinkDestination', () => {
  it('空白や括弧があるときだけ <…> で囲む', () => {
    expect(markdownLinkDestination('../tickets/a_見積.md')).toBe('../tickets/a_見積.md')
    expect(markdownLinkDestination('../tickets/a_定例 10月.md')).toBe('<../tickets/a_定例 10月.md>')
    expect(markdownLinkDestination('a_見積(案).md')).toBe('<a_見積(案).md>')
  })

  it('ファイル名の %・#・? は書き換え、後ろの #見出し はそのまま付ける', () => {
    expect(markdownLinkDestination('../tickets/20261201-1000-abcd_#12 の対応.md')).toBe(
      '<../tickets/20261201-1000-abcd_%2312 の対応.md>'
    )
    expect(markdownLinkDestination('a_50%?.md', '#節')).toBe('a_50%25%3F.md#節')
    expect(encodeLinkPath('a_#1?%.md')).toBe('a_%231%3F%25.md')
  })
})

describe('ファイル名に #・?・% があるリンク', () => {
  const name = '20261201-1000-abcd_#12 の対応.md'

  it('書き換えて書いたリンクを読み、パス・ID・リンク先が見つかる', () => {
    const href = markdownLinkDestination(`../tickets/${name}`).slice(1, -1)
    expect(splitHref(href)).toEqual({ path: `../tickets/${name}`, suffix: '' })
    expect(idFromHref(href)).toBe('20261201-1000-abcd')
    expect(resolveLinkPath('notes/n.md', href)).toBe(`tickets/${name}`)
    const odd = markdownLinkDestination('a_50%?.md')
    expect(resolveLinkPath('a.md', odd)).toBe('tickets/a_50%?.md')
  })

  it('# をそのまま書いた古いリンクも、ファイル名として読む（見出しの # は後ろとして分ける）', () => {
    expect(splitHref(`../tickets/${name}`)).toEqual({ path: `../tickets/${name}`, suffix: '' })
    expect(idFromHref(`../tickets/${name}`)).toBe('20261201-1000-abcd')
    expect(resolveLinkPath('notes/n.md', `../tickets/${name}`)).toBe(`tickets/${name}`)
    expect(splitHref(`${name}#見出し`)).toEqual({ path: name, suffix: '#見出し' })
    // ふつうの見出しへのリンクは、ファイル名の後ろの # で分ける
    expect(splitHref('20261015-1510-mt02_見積.md#節')).toEqual({
      path: '20261015-1510-mt02_見積.md',
      suffix: '#節'
    })
    expect(splitHref('old.md#x')).toEqual({ path: 'old.md', suffix: '#x' })
    expect(splitHref('../notes/%E5%85%B1.md?a')).toEqual({ path: '../notes/共.md', suffix: '?a' })
  })
})
