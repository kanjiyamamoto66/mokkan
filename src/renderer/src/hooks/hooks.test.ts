import { describe, expect, it } from 'vitest'
import {
  PERSONAL_FOLDER,
  asFolderId,
  fileKey,
  type FileKey,
  type FolderId
} from '../../../shared/folder'
import type { FolderInfo } from '../../../shared/folders'
import { parseNote } from '../../../shared/note'
import type { NoteFile } from '../../../shared/noteFile'
import { DEFAULT_FILTER, UNASSIGNED, parseTicket, type Ticket } from '../../../shared/ticket'
import { personalKey as k } from '../../../shared/testing'
import { createTarget, keepChoice, newKindOf } from './create'
import { errorText } from './errors'
import {
  ALL_NOTES,
  activeNoteScope,
  appWarnings,
  clearedFilter,
  effectiveGrouping,
  inNoteScope,
  isFiltering,
  noteFilesInScope,
  pruneFilter,
  pruneFilterFolders,
  timetableCandidates,
  type NoteScope
} from './listData'
import {
  MAX_HISTORY,
  backTargetOf,
  historyBefore,
  inOpenFolder,
  movedHistory,
  movedSelection,
  pushHistory
} from './selection'

describe('保存した絞り込みを戻す', () => {
  const team = asFolderId('t-0123abcd')
  const saved = {
    ...DEFAULT_FILTER,
    folders: [PERSONAL_FOLDER, team],
    tags: ['仕事', 'なくなった'],
    assignees: ['高橋', 'いない人', UNASSIGNED],
    showDone: true
  }

  it('今は使えないフォルダ・タグ・名前を外す（未割り当てと、ほかの項目は残す）', () => {
    expect(
      pruneFilter(saved, { folders: [PERSONAL_FOLDER], tags: ['仕事', '家'], names: ['高橋'] })
    ).toEqual({
      ...saved,
      folders: [PERSONAL_FOLDER],
      tags: ['仕事'],
      assignees: ['高橋', UNASSIGNED]
    })
  })

  it('何も外さなければ同じものを返す（画面を描き直さないように）', () => {
    const choices = {
      folders: [PERSONAL_FOLDER, team],
      tags: ['仕事', 'なくなった'],
      names: ['高橋', 'いない人']
    }
    expect(pruneFilter(saved, choices)).toBe(saved)
    expect(pruneFilterFolders(saved, [PERSONAL_FOLDER, team])).toBe(saved)
    expect(pruneFilterFolders(saved, [PERSONAL_FOLDER]).folders).toEqual([PERSONAL_FOLDER])
  })
})

describe('絞り込みの解除', () => {
  it('何か絞り込んでいれば絞り込み中。並び順は見ない', () => {
    expect(isFiltering(DEFAULT_FILTER)).toBe(false)
    expect(isFiltering({ ...DEFAULT_FILTER, assignees: ['高橋'] })).toBe(true)
    expect(isFiltering({ ...DEFAULT_FILTER, showDone: true })).toBe(true)
    expect(isFiltering({ ...DEFAULT_FILTER, folders: [PERSONAL_FOLDER] })).toBe(true)
  })

  it('ノートの一覧ではタグだけを見て、タグだけを外す', () => {
    const filter = { ...DEFAULT_FILTER, tags: ['A社'], showDone: true }
    expect(isFiltering({ ...DEFAULT_FILTER, showDone: true }, true)).toBe(false)
    expect(isFiltering(filter, true)).toBe(true)
    expect(clearedFilter(filter, true)).toEqual({ ...filter, tags: [] })
    expect(clearedFilter(filter)).toEqual(DEFAULT_FILTER)
  })
})

describe('開いているフォルダのファイルか', () => {
  it('外したチームのフォルダのファイルは、開いているフォルダのものではない', () => {
    const team = asFolderId('t-0123abcd')
    expect(inOpenFolder(k('a.md'), [PERSONAL_FOLDER, team])).toBe(true)
    expect(inOpenFolder(fileKey(team, 'a.md'), [PERSONAL_FOLDER, team])).toBe(true)
    expect(inOpenFolder(fileKey(team, 'a.md'), [PERSONAL_FOLDER])).toBe(false)
  })
})

describe('「← 戻る」の履歴', () => {
  it('開いていたものを最後に積み、同じものは前から外す', () => {
    expect(pushHistory([], k('a.md'), k('b.md'))).toEqual([k('a.md')])
    expect(pushHistory([k('a.md'), k('b.md')], k('c.md'), k('a.md'))).toEqual([
      k('b.md'),
      k('c.md')
    ])
    expect(pushHistory([k('a.md'), k('b.md')], k('a.md'), k('c.md'))).toEqual([
      k('b.md'),
      k('a.md')
    ])
  })

  it(`${MAX_HISTORY} 件を超えたら古いものから捨てる`, () => {
    const history = Array.from({ length: MAX_HISTORY }, (_, i) => k(`${i}.md`))
    const next = pushHistory(history, k('new.md'), k('x.md'))
    expect(next).toHaveLength(MAX_HISTORY)
    expect(next[0]).toBe(k('1.md'))
    expect(next.at(-1)).toBe(k('new.md'))
  })

  it('戻る先は、新しいものから今もあって今開いていないもの', () => {
    const history = [k('a.md'), k('gone.md'), k('b.md')]
    const exists = (key: FileKey): boolean => key !== k('gone.md')
    expect(backTargetOf(history, k('c.md'), exists)).toBe(k('b.md'))
    expect(backTargetOf(history, k('b.md'), exists)).toBe(k('a.md'))
    expect(backTargetOf([k('gone.md')], null, exists)).toBeNull()
    expect(historyBefore(history, k('b.md'))).toEqual([k('a.md'), k('gone.md')])
    expect(historyBefore(history, k('a.md'))).toEqual([])
  })

  it('アーカイブで移したら、開いているものと履歴を移した先にする', () => {
    const moved = { [k('a.md')]: k('archive/a.md') }
    expect(movedSelection({ key: k('a.md'), isNew: true }, moved)).toEqual({
      key: k('archive/a.md'),
      isNew: false
    })
    const other = { key: k('b.md'), isNew: true }
    expect(movedSelection(other, moved)).toBe(other)
    expect(movedSelection(null, moved)).toBeNull()
    expect(movedHistory([k('a.md'), k('b.md')], moved)).toEqual([k('archive/a.md'), k('b.md')])
  })
})

describe('新規作成', () => {
  it('ノートの画面ではノート、ほかの画面ではチケットを作る', () => {
    expect(newKindOf('notes')).toBe('note')
    for (const view of ['list', 'calendar', 'gantt', 'timetable'] as const) {
      expect(newKindOf(view)).toBe('ticket')
    }
  })

  it('チケットはタグを1つだけ選んでいるときだけそのタグを付け、ノートは選んでいるフォルダに作る', () => {
    const filter = (tags: string[]): { tags: string[]; folders: FolderId[] } => ({
      tags,
      folders: []
    })
    const p = PERSONAL_FOLDER
    const folders = [{ ...folderInfo(p, 'personal'), noteFolders: ['案件A'] }]
    const at = (path: string): NoteScope => ({ folder: p, path })
    expect(createTarget('ticket', filter(['仕事']), folders, ALL_NOTES)).toEqual({
      kind: 'ticket',
      folderId: p,
      tags: ['仕事']
    })
    expect(createTarget('ticket', filter(['仕事', '家']), folders, ALL_NOTES)).toEqual({
      kind: 'ticket',
      folderId: p,
      tags: []
    })
    expect(createTarget('note', filter(['仕事']), folders, at('案件A'))).toEqual({
      kind: 'note',
      folderId: p,
      folder: '案件A'
    })
    // 選んでいたフォルダがなくなっていたら notes/ の直下
    expect(createTarget('note', filter([]), folders, at('消えた'))).toEqual({
      kind: 'note',
      folderId: p,
      folder: ''
    })
  })

  it('チケットは絞り込みで選んでいるフォルダに、ノートは左の木で選んでいるフォルダに作る', () => {
    const team = asFolderId('t-0123abcd')
    const folders = [
      folderInfo(PERSONAL_FOLDER, 'personal'),
      { ...folderInfo(team, 'team'), noteFolders: ['定例'] }
    ]
    expect(createTarget('ticket', { tags: [], folders: [team] }, folders, ALL_NOTES)).toMatchObject(
      { folderId: team }
    )
    expect(
      createTarget('note', { tags: [], folders: [] }, folders, { folder: team, path: '定例' })
    ).toEqual({ kind: 'note', folderId: team, folder: '定例' })
    // すべてを選んでいる・使えない状態のフォルダなら、個人のフォルダの直下
    expect(createTarget('note', { tags: [], folders: [] }, folders, ALL_NOTES)).toEqual({
      kind: 'note',
      folderId: PERSONAL_FOLDER,
      folder: ''
    })
    const missing = [folders[0], { ...folders[1], status: 'missing' as const }]
    expect(
      createTarget('note', { tags: [], folders: [] }, missing, { folder: team, path: '定例' })
    ).toMatchObject({ folderId: PERSONAL_FOLDER, folder: '' })
  })

  it('前回選んだテンプレートがなくなっていたら、標準に戻す', () => {
    const list = { tickets: ['調査'], notes: ['議事メモ'] }
    expect(keepChoice({ ticket: '調査', note: '消えた' }, list)).toEqual({
      ticket: '調査',
      note: null
    })
    expect(keepChoice({ ticket: null, note: '議事メモ' }, list)).toEqual({
      ticket: null,
      note: '議事メモ'
    })
  })
})

function folderInfo(id: FolderId, kind: FolderInfo['kind']): FolderInfo {
  return {
    id,
    kind,
    label: id,
    hue: 0,
    hueChosen: false,
    tasksDir: `C:/${id}`,
    status: 'ready',
    userName: '山田',
    ownUserName: null,
    noteFolders: [],
    renamedOnStart: 0,
    tagFile: { error: null, conflicts: [] },
    members: null,
    memberFile: { error: null, conflicts: [] }
  }
}

describe('一覧の計算', () => {
  it('ノートの画面で選んでいた場所がなくなったら、1つ上に戻す', () => {
    const team = asFolderId('t-0123abcd')
    const personal = { ...folderInfo(PERSONAL_FOLDER, 'personal'), noteFolders: ['案件A', '共通'] }
    const teamInfo = { ...folderInfo(team, 'team'), noteFolders: ['定例'] }
    // フォルダが1つだけ：そのフォルダのすべては「すべて」
    expect(activeNoteScope({ folder: PERSONAL_FOLDER, path: '案件A' }, [personal])).toEqual({
      folder: PERSONAL_FOLDER,
      path: '案件A'
    })
    expect(activeNoteScope({ folder: PERSONAL_FOLDER, path: '消えた' }, [personal])).toEqual(
      ALL_NOTES
    )
    // フォルダが2つ以上：notes/ の中のフォルダがなくなればそのフォルダのすべて、フォルダが外れればすべて
    const both = [personal, teamInfo]
    expect(activeNoteScope({ folder: team, path: '消えた' }, both)).toEqual({
      folder: team,
      path: ''
    })
    expect(activeNoteScope({ folder: asFolderId('t-89abcdef'), path: '' }, both)).toEqual(ALL_NOTES)
  })

  it('ノートの画面に出すノートは、選んでいる mokkan のフォルダと notes/ の中のフォルダの下のもの', () => {
    const team = asFolderId('t-0123abcd')
    const note = (folderId: FolderId, folder: string): { folderId: FolderId; folder: string } => ({
      folderId,
      folder
    })
    expect(inNoteScope(note(team, '定例'), ALL_NOTES)).toBe(true)
    expect(inNoteScope(note(team, '定例/10月'), { folder: team, path: '定例' })).toBe(true)
    expect(inNoteScope(note(team, '定例2'), { folder: team, path: '定例' })).toBe(false)
    expect(inNoteScope(note(PERSONAL_FOLDER, '定例'), { folder: team, path: '' })).toBe(false)
    expect(inNoteScope(note(team, ''), { folder: team, path: '' })).toBe(true)
  })

  it('ファイルの欄は、選んでいる場所のファイルを更新日時の新しい順に出す。タグか種類で絞り込んでいれば出さず、数だけ返す', () => {
    const team = asFolderId('t-0123abcd')
    const file = (folderId: FolderId, fileName: string, modified: number): NoteFile => ({
      fileName,
      folderId,
      key: fileKey(folderId, fileName),
      folder: fileName.slice('notes/'.length, Math.max(fileName.lastIndexOf('/'), 'notes'.length)),
      name: fileName.slice(fileName.lastIndexOf('/') + 1),
      size: 1,
      modified
    })
    const files = [
      file(PERSONAL_FOLDER, 'notes/直下.pdf', 1),
      file(PERSONAL_FOLDER, 'notes/案件A/古い.pdf', 2),
      file(PERSONAL_FOLDER, 'notes/案件A/定例/新しい.png', 3),
      file(team, 'notes/案件A/チーム.xlsx', 4)
    ]
    const names = (scope: NoteScope): string[] =>
      noteFilesInScope(files, scope, false).shown.map((f) => f.name)
    expect(names(ALL_NOTES)).toEqual(['チーム.xlsx', '新しい.png', '古い.pdf', '直下.pdf'])
    expect(names({ folder: PERSONAL_FOLDER, path: '案件A' })).toEqual(['新しい.png', '古い.pdf'])
    expect(names({ folder: PERSONAL_FOLDER, path: '' })).toEqual([
      '新しい.png',
      '古い.pdf',
      '直下.pdf'
    ])
    expect(noteFilesInScope(files, { folder: PERSONAL_FOLDER, path: '案件A' }, true)).toEqual({
      shown: [],
      hidden: 2
    })
  })

  it('キーの値ごとにまとめていたキーのタグがなくなったら、タグごとに戻す', () => {
    expect(effectiveGrouping('key:顧客', ['顧客'])).toBe('key:顧客')
    expect(effectiveGrouping('key:顧客', [])).toBe('tag')
    expect(effectiveGrouping('parent', [])).toBe('parent')
  })

  it('フォルダごとの警告（TAGS.md・見つからないチームのフォルダ）を、チケット・ノートの警告の後に足す', () => {
    const a = parseTicket('20261101-0900-aaaa.md', '---\nid: 20261101-0900-aaaa\n---\n# A\n')
    const b = parseTicket('20261101-0900-aaaa_写し.md', '---\nid: 20261101-0900-aaaa\n---\n# A\n')
    const n = parseNote('notes/20261101-0900-n001.md', '---\nid: 20261101-0900-n001\n---\n# N\n')
    const personal: FolderInfo = {
      id: PERSONAL_FOLDER,
      kind: 'personal',
      label: '個人',
      hue: 0,
      hueChosen: false,
      tasksDir: 'C:/tasks',
      status: 'ready',
      userName: '山田',
      ownUserName: null,
      noteFolders: [],
      renamedOnStart: 0,
      tagFile: { error: 'TAGS.md を読めません', conflicts: ['TAGS (1).md', 'TAGS (2).md'] },
      members: null,
      memberFile: { error: null, conflicts: [] }
    }
    const team: FolderInfo = {
      ...personal,
      id: asFolderId('t-0123abcd'),
      kind: 'team',
      label: 'チームA',
      status: 'missing',
      tagFile: { error: null, conflicts: [] }
    }
    const warnings = appWarnings([a, b], [n], [personal, team])
    expect(warnings.map((w) => w.kind)).toEqual([
      'duplicate-id',
      'tags-file',
      'tags-file',
      'folder'
    ])
    expect(warnings[1].message).toBe('「個人」のTAGS.md を読めません')
    expect(warnings[2].message).toContain('TAGS (1).md・TAGS (2).md')
    expect(warnings[3].message).toContain('「チームA」が見つかりません')
    expect(
      appWarnings([a], [n], [{ ...personal, tagFile: { error: null, conflicts: [] } }])
    ).toEqual([])
    expect(appWarnings([], [], [])).toEqual([])
  })

  it('メンバーの一覧（MEMBERS.md）にない担当者と、MEMBERS.md の問題を警告する', () => {
    const t = parseTicket(
      '20261201-0900-aaaa.md',
      '---\nid: 20261201-0900-aaaa\nstatus: todo\nassignee: [高橋さん]\n---\n# A\n'
    )
    const personal: FolderInfo = {
      ...folderInfo(PERSONAL_FOLDER, 'personal'),
      members: ['高橋'],
      memberFile: { error: null, conflicts: ['MEMBERS (1).md'] }
    }
    const warnings = appWarnings([t], [], [personal])
    expect(warnings.map((w) => w.kind)).toEqual(['member', 'members-file'])
    expect(warnings[0].message).toContain('担当者「高橋さん」は、メンバーの一覧')
    expect(warnings[0].keys).toEqual([t.key])
    expect(warnings[1].message).toContain('MEMBERS (1).md')
    // フォルダが2つ以上なら、どのフォルダかを添える
    const team = { ...folderInfo(asFolderId('t-0123abcd'), 'team'), label: 'チームA' }
    expect(appWarnings([t], [], [personal, team])[0].message).toContain(
      `「${personal.label}」のメンバーの一覧`
    )
    // 一覧がなければ担当者は見ない
    expect(
      appWarnings(
        [t],
        [],
        [{ ...personal, members: null, memberFile: { error: null, conflicts: [] } }]
      )
    ).toEqual([])
  })

  it('同じ ID がフォルダをまたいでいるときは、どのフォルダかを添える', () => {
    const team = asFolderId('t-0123abcd')
    const text = '---\nid: 20261101-0900-aaaa\n---\n# A\n'
    const mine = parseTicket('20261101-0900-aaaa.md', text)
    const theirs = parseTicket('20261101-0900-aaaa.md', text, team)
    const folders = [
      { ...folderInfo(PERSONAL_FOLDER, 'personal'), label: '個人' },
      { ...folderInfo(team, 'team'), label: 'チームA' }
    ]
    const [w] = appWarnings([mine, theirs], [], folders)
    expect(w.kind).toBe('duplicate-id')
    expect(w.message).toContain('フォルダ「個人」と「チームA」にまたがっています')
    // 共有していない個人のフォルダのほうを直す、と添える（既定の表示名「個人」なら「個人のフォルダ」と重ねない）
    expect(w.message).toContain('「個人」のほうの id とファイル名の先頭の ID を')
    expect(w.message).not.toContain('個人のフォルダ「個人」')
    expect(w.keys).toEqual(['personal:20261101-0900-aaaa.md', 't-0123abcd:20261101-0900-aaaa.md'])
    // 個人のフォルダの表示名を変えていれば、個人のフォルダだと添える
    const [renamed] = appWarnings(
      [mine, theirs],
      [],
      [{ ...folders[0], label: '自分用' }, folders[1]]
    )
    expect(renamed.message).toContain('個人のフォルダ「自分用」のほうの id')

    // チームのフォルダどうしなら、メンバーと相談して片方を直す
    const team2 = asFolderId('t-89abcdef')
    const [w2] = appWarnings(
      [theirs, parseTicket('20261101-0900-aaaa.md', text, team2)],
      [],
      [...folders, { ...folderInfo(team2, 'team'), label: 'チームB' }]
    )
    expect(w2.message).toContain('フォルダ「チームA」と「チームB」にまたがっています')
    expect(w2.message).toContain('メンバーと相談して')
  })

  it('時間割の候補は、個人のフォルダのものと、チームのフォルダで自分が担当のもの', () => {
    const team = asFolderId('t-0123abcd')
    const ticket = (name: string, assignee: string, folder: FolderId): Ticket =>
      parseTicket(name, `---\nid:\nassignee: ${assignee}\n---\n# ${name}\n`, folder)
    const tickets = [
      ticket('p.md', '', PERSONAL_FOLDER),
      ticket('mine.md', 'Yamamoto', team),
      ticket('other.md', '佐藤', team),
      ticket('old.md', '山本', team)
    ]
    const folders = [
      folderInfo(PERSONAL_FOLDER, 'personal'),
      { ...folderInfo(team, 'team'), userName: 'Yamamoto', ownUserName: 'Yamamoto' }
    ]
    expect(timetableCandidates(tickets, folders).map((t) => t.fileName)).toEqual([
      'p.md',
      'mine.md'
    ])
  })
})

describe('エラーの文', () => {
  it('Electron が前に付ける文を外す', () => {
    expect(
      errorText(new Error("Error invoking remote method 'ticket:save': Error: 見つかりません"))
    ).toBe('見つかりません')
    expect(errorText(new Error("Error invoking remote method 'x': 理由"))).toBe('理由')
    expect(errorText(new Error('そのまま'))).toBe('そのまま')
  })
})
