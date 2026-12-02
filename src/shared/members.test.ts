import { describe, expect, it } from 'vitest'
import { PERSONAL_FOLDER, asFolderId } from './folder'
import { isMembersConflictFileName, memberWarnings, nameCandidates, parseMembers } from './members'
import { parseTicket } from './ticket'

const TEAM = asFolderId('t-0123abcd')

/** 担当者と状態を決めたチケット */
function ticket(
  fileName: string,
  assignee: string,
  status = 'todo',
  folder = PERSONAL_FOLDER
): ReturnType<typeof parseTicket> {
  const id = fileName.replace(/^archive\//, '').slice(0, 18)
  return parseTicket(
    fileName,
    `---\nid: ${id}\nstatus: ${status}\nassignee: ${assignee}\n---\n# T\n`,
    folder
  )
}

describe('メンバーの一覧（MEMBERS.md）', () => {
  it('frontmatter の members を、書いた順に読む（前後の空白を除き、重なりは1つにする）', () => {
    expect(parseMembers('---\nmembers: [高橋, " 山本 ", 高橋]\n---\n\n# メンバー\n')).toEqual({
      members: ['高橋', '山本'],
      error: null
    })
    expect(parseMembers('---\nmembers:\n  - 高橋\n  - 山本\n---\n')).toEqual({
      members: ['高橋', '山本'],
      error: null
    })
  })

  it('名前が1つもなければ一覧を使わない（null）', () => {
    expect(parseMembers('---\nmembers:\n---\n')).toEqual({ members: null, error: null })
    expect(parseMembers('---\nmembers: []\n---\n')).toEqual({ members: null, error: null })
    expect(parseMembers('---\ntitle: x\n---\n')).toEqual({ members: null, error: null })
  })

  it('読めない・形が違うときは理由を返す。名前として読めないもの（空・「,」のあるもの）は除く', () => {
    expect(parseMembers('# メンバー\n').error).toContain('frontmatter がありません')
    expect(parseMembers('---\nmembers: [\n---\n').error).toContain('読めません')
    expect(parseMembers('---\nmembers: 高橋\n---\n').error).toContain('名前のリスト')
    const result = parseMembers('---\nmembers: [高橋, "", "a,b", {x: 1}]\n---\n')
    expect(result.members).toEqual(['高橋'])
    expect(result.error).toContain('名前として読めないもの')
  })

  it('同期サービスの競合コピーを見分ける', () => {
    expect(isMembersConflictFileName('MEMBERS (1).md')).toBe(true)
    expect(isMembersConflictFileName('MEMBERS_conflict.md')).toBe(true)
    expect(isMembersConflictFileName('MEMBERS.md')).toBe(false)
    expect(isMembersConflictFileName('MEMBERSHIP.md')).toBe(false)
  })

  it('名前の候補は、一覧があればその名前だけ（書いた順）、なければこれまでの名前（名前の順）', () => {
    expect(nameCandidates(['山本', '高橋'], ['高橋さん', '佐藤'])).toEqual(['山本', '高橋'])
    expect(nameCandidates(null, ['山本', '高橋', '山本', ''])).toEqual(
      ['山本', '高橋'].sort((a, b) => a.localeCompare(b, 'ja'))
    )
  })

  it('一覧があるフォルダの、完了していないチケットの一覧にない担当者を、名前ごとにまとめて警告する', () => {
    const tickets = [
      ticket('20261201-0900-aaaa.md', '[高橋さん]'),
      ticket('20261201-0900-bbbb.md', '[高橋さん, 山本]'),
      ticket('20261201-0900-cccc.md', '[山本]'),
      // 完了したもの・アーカイブしたものは見ない
      ticket('20261201-0900-dddd.md', '[前の人]', 'done'),
      { ...ticket('archive/20261201-0900-eeee.md', '[前の人]'), archived: true },
      // 一覧がないフォルダは見ない
      ticket('20261201-0900-ffff.md', '[誰か]', 'todo', TEAM)
    ]
    const members = new Map([[PERSONAL_FOLDER as string, ['高橋', '山本']]])
    const warnings = memberWarnings(tickets, members)
    expect(warnings).toHaveLength(1)
    expect(warnings[0].kind).toBe('member')
    expect(warnings[0].message).toContain(
      '担当者「高橋さん」は、メンバーの一覧（MEMBERS.md）にありません'
    )
    expect(warnings[0].keys).toEqual([tickets[0].key, tickets[1].key])
    // フォルダが2つ以上なら、どのフォルダかを添える
    const labeled = memberWarnings(tickets, members, new Map([[PERSONAL_FOLDER as string, '個人']]))
    expect(labeled[0].message).toContain('「個人」のメンバーの一覧')
    expect(memberWarnings(tickets, new Map())).toEqual([])
  })
})
