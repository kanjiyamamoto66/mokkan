import { describe, expect, it, vi } from 'vitest'
import type { AppState, FolderState } from '../shared/api'
import { PERSONAL_FOLDER, asFolderId, fileKey, type FolderId } from '../shared/folder'
import type { NoteFile } from '../shared/noteFile'
import { withKey } from '../shared/testing'
import { parseTicket, type Ticket } from '../shared/ticket'
import {
  FolderRegistry,
  mergeFolderStates,
  toKeyMoves,
  toKeyResult,
  type FolderConfig
} from './folderRegistry'

const TEAM = asFolderId('t-0123abcd')
const TEAM2 = asFolderId('t-89abcdef')

function folderState(dir: string | null, patch: Partial<FolderState> = {}): FolderState {
  return {
    tasksDir: dir,
    folderStatus: dir ? 'ready' : 'unset',
    tickets: [],
    notes: [],
    noteFolders: [],
    noteFiles: [],
    tagColors: {},
    tagFile: { error: null, conflicts: [] },
    members: null,
    memberFile: { error: null, conflicts: [] },
    renamedOnStart: 0,
    days: {},
    ...patch
  }
}

/** FolderRegistry が使うところだけの、偽物の TaskStore */
function fakeStore(dir: string | null): {
  dir: string | null
  start: ReturnType<typeof vi.fn>
  stop: ReturnType<typeof vi.fn>
  discardAllEmpty: ReturnType<typeof vi.fn>
  renameUntitledFiles: ReturnType<typeof vi.fn>
  getState: () => FolderState
} {
  return {
    dir,
    start: vi.fn(async () => undefined),
    stop: vi.fn(async () => undefined),
    discardAllEmpty: vi.fn(async () => undefined),
    renameUntitledFiles: vi.fn(async () => 0),
    getState: () => folderState(dir)
  }
}

function config(
  id: FolderId,
  path: string | null,
  label = 'フォルダ',
  ownUserName: string | null = null
): FolderConfig {
  return {
    id,
    kind: id === PERSONAL_FOLDER ? 'personal' : 'team',
    path,
    label,
    hue: 120,
    hueChosen: true,
    userName: ownUserName ?? '山田',
    ownUserName
  }
}

function setup(
  dir: string | null = 'C:/tasks',
  failStart = false
): {
  folders: FolderRegistry
  created: ReturnType<typeof fakeStore>[]
  sent: AppState[]
  options: unknown[]
  setDir: (next: string | null) => void
  setTeams: (teams: FolderConfig[]) => void
} {
  let current = dir
  let teams: FolderConfig[] = []
  const created: ReturnType<typeof fakeStore>[] = []
  const sent: AppState[] = []
  const options: unknown[] = []
  const folders = new FolderRegistry({
    configs: () => [config(PERSONAL_FOLDER, current, '個人'), ...teams],
    createStore: (d, _onChange, o) => {
      options.push(o)
      const store = fakeStore(d)
      if (failStart) store.start.mockRejectedValueOnce(new Error('読めない'))
      created.push(store)
      return store as never
    },
    onChange: (state) => sent.push(state)
  })
  return {
    folders,
    created,
    sent,
    options,
    setDir: (next) => (current = next),
    setTeams: (next) => (teams = next)
  }
}

describe('FolderRegistry', () => {
  it('開く前は「まだ準備ができていません」', () => {
    const { folders } = setup()
    expect(folders.ready).toBe(false)
    expect(() => folders.personal()).toThrow('まだ準備ができていません')
  })

  it('個人のフォルダを開き、読み込みと名前の付け足しをして、状態を送る', async () => {
    const { folders, created, sent, options } = setup()
    const state = await folders.restart()
    expect(folders.ready).toBe(true)
    expect(created).toHaveLength(1)
    expect(options).toEqual([{ folderId: PERSONAL_FOLDER }])
    expect(created[0].start).toHaveBeenCalledTimes(1)
    expect(created[0].renameUntitledFiles).toHaveBeenCalledWith('山田', false)
    expect(state.tasksDir).toBe('C:/tasks')
    expect(state.folders.map((f) => [f.id, f.kind, f.label])).toEqual([
      [PERSONAL_FOLDER, 'personal', '個人']
    ])
    expect(sent).toEqual([state])
  })

  it('開き直すときは、前の TaskStore の空のチケットを片付けて止めてから、今の設定の場所で作る', async () => {
    const { folders, created, setDir } = setup()
    await folders.restart()
    setDir('D:/other')
    await folders.restart()
    expect(created).toHaveLength(2)
    expect(created[0].discardAllEmpty).toHaveBeenCalledTimes(1)
    expect(created[0].stop).toHaveBeenCalledTimes(1)
    expect(folders.personal()).toBe(created[1])
    expect(created[1].dir).toBe('D:/other')
  })

  it('読み込みに失敗しても、状態は送る', async () => {
    const { folders, created, sent } = setup('C:/tasks', true)
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    await folders.restart()
    expect(created[0].renameUntitledFiles).not.toHaveBeenCalled()
    expect(sent).toHaveLength(1)
    expect(folders.ready).toBe(true)
    error.mockRestore()
  })

  it('設定に合わせて、チームのフォルダを開き、外したものは片付けて閉じる（個人のフォルダは開き直さない）', async () => {
    const { folders, created, options, setTeams } = setup()
    await folders.restart()
    setTeams([config(TEAM, 'E:/team', 'チームA'), config(TEAM2, 'F:/team2', 'チームB')])
    const state = await folders.sync()
    expect(created.map((s) => s.dir)).toEqual(['C:/tasks', 'E:/team', 'F:/team2'])
    expect(options.slice(1)).toEqual([{ folderId: TEAM }, { folderId: TEAM2 }])
    expect(state.folders.map((f) => f.label)).toEqual(['個人', 'チームA', 'チームB'])
    expect(folders.openFolders().map((f) => f.folder)).toEqual([PERSONAL_FOLDER, TEAM, TEAM2])
    expect(folders.resolve('t-0123abcd:x.md').store).toBe(created[1])

    setTeams([config(TEAM2, 'F:/team2', 'チームB')])
    await folders.sync()
    expect(created[1].discardAllEmpty).toHaveBeenCalledTimes(1)
    expect(created[1].stop).toHaveBeenCalledTimes(1)
    expect(created[0].stop).not.toHaveBeenCalled()
    expect(() => folders.resolve('t-0123abcd:x.md')).toThrow('まだ準備ができていません')
    expect(folders.getState().folders.map((f) => f.id)).toEqual([PERSONAL_FOLDER, TEAM2])
  })

  it('チームのフォルダは、そのフォルダの自分の名前で、作成者が自分のものだけ名前を付け足し、userNameOf でも返す', async () => {
    const { folders, created, setTeams } = setup()
    await folders.restart()
    setTeams([config(TEAM, 'D:/team', 'チーム', '山本')])
    const state = await folders.sync()
    expect(created[1].renameUntitledFiles).toHaveBeenCalledWith('山本', true)
    expect(folders.userNameOf(PERSONAL_FOLDER)).toBe('山田')
    expect(folders.userNameOf(TEAM)).toBe('山本')
    expect(() => folders.userNameOf(TEAM2)).toThrow('設定にないフォルダです')
    expect(state.folders.map((f) => [f.userName, f.ownUserName])).toEqual([
      ['山田', null],
      ['山本', '山本']
    ])
  })

  it('キーから、フォルダの TaskStore とフォルダの中のパスを選ぶ', async () => {
    const { folders, created } = setup()
    await folders.restart()
    expect(folders.resolve('personal:notes/案件A/x.md')).toEqual({
      store: created[0],
      folder: PERSONAL_FOLDER,
      path: 'notes/案件A/x.md'
    })
  })

  it.each([['x.md'], ['notes/x.md'], [42], [null], ['Personal:x.md']])(
    'キーの形でなければ受け付けない（%o）',
    async (key) => {
      const { folders } = setup()
      await folders.restart()
      expect(() => folders.resolve(key)).toThrow('ファイルのキーが正しくありません')
    }
  )

  it('開いていないフォルダのキーは受け付けない', async () => {
    const { folders } = setup()
    await folders.restart()
    expect(() => folders.resolve('t-0123abcd:x.md')).toThrow('まだ準備ができていません')
  })

  it('設定にないフォルダは開かない', async () => {
    const { folders } = setup()
    await expect(folders.restart(TEAM)).rejects.toThrow('設定にないフォルダ')
  })

  it('終了の前に、すべてのフォルダの空のチケットを片付けて止める', async () => {
    const { folders, created, setTeams } = setup()
    await folders.restart()
    setTeams([config(TEAM, 'E:/team')])
    await folders.sync()
    await folders.closeAll()
    for (const store of created) {
      expect(store.discardAllEmpty).toHaveBeenCalledTimes(1)
      expect(store.stop).toHaveBeenCalledTimes(1)
    }
  })
})

describe('フォルダごとの状態を合わせる', () => {
  const ticket = (folderId: FolderId, fileName: string): Ticket =>
    withKey({ ...parseTicket(fileName, `---\nid: x\n---\n# ${fileName}\n`, folderId), folderId })
  const noteFile = (folderId: FolderId, fileName: string): NoteFile => ({
    fileName,
    folderId,
    key: fileKey(folderId, fileName),
    folder: fileName.slice('notes/'.length, fileName.lastIndexOf('/')),
    name: fileName.slice(fileName.lastIndexOf('/') + 1),
    size: 1,
    modified: 1
  })

  it('チケット・ノート・notes/ の下のファイルはすべて、場所・状態・ノートのフォルダ・時間割は個人のフォルダのもの', () => {
    const state = mergeFolderStates([
      {
        config: config(PERSONAL_FOLDER, 'C:/tasks', '個人'),
        state: folderState('C:/tasks', {
          tickets: [ticket(PERSONAL_FOLDER, 'a.md')],
          noteFolders: ['案件A'],
          noteFiles: [noteFile(PERSONAL_FOLDER, 'notes/案件A/見積書.pdf')],
          days: { routine: 1 },
          tagColors: { 仕事: 10 },
          renamedOnStart: 2
        })
      },
      {
        config: config(TEAM, 'E:/team', 'チームA'),
        state: folderState('E:/team', {
          folderStatus: 'missing',
          tickets: [ticket(TEAM, 'b.md')],
          noteFolders: ['チームの'],
          noteFiles: [noteFile(TEAM, 'notes/チームの/資料.pdf')],
          days: { '2026-11-30': 1 },
          tagColors: { 仕事: 200, 共有: 30 },
          tagFile: { error: null, conflicts: ['TAGS (1).md'] },
          renamedOnStart: 1
        })
      }
    ])
    expect(state.tasksDir).toBe('C:/tasks')
    expect(state.folderStatus).toBe('ready')
    expect(state.tickets.map((t) => t.key)).toEqual(['personal:a.md', 't-0123abcd:b.md'])
    expect(state.noteFiles.map((f) => f.key)).toEqual([
      'personal:notes/案件A/見積書.pdf',
      't-0123abcd:notes/チームの/資料.pdf'
    ])
    expect(state.noteFolders).toEqual(['案件A'])
    expect(state.days).toEqual({ routine: 1 })
    // 個人のフォルダの色を優先する
    expect(state.tagColors).toEqual({ 仕事: 10, 共有: 30 })
    expect(state.renamedOnStart).toBe(3)
    expect(state.folders[1]).toEqual({
      id: TEAM,
      kind: 'team',
      label: 'チームA',
      hue: 120,
      hueChosen: true,
      userName: '山田',
      ownUserName: null,
      tasksDir: 'E:/team',
      status: 'missing',
      renamedOnStart: 1,
      noteFolders: ['チームの'],
      tagFile: { error: null, conflicts: ['TAGS (1).md'] },
      members: null,
      memberFile: { error: null, conflicts: [] }
    })
  })

  it('個人のフォルダがなければ、選ばれていない状態', () => {
    const state = mergeFolderStates([])
    expect(state).toMatchObject({ tasksDir: null, folderStatus: 'unset', folders: [], tickets: [] })
  })
})

describe('TaskStore の結果をキーにする', () => {
  it('移したファイルの対応', () => {
    expect(toKeyMoves(TEAM, { 'a.md': 'archive/a.md' })).toEqual({
      't-0123abcd:a.md': 't-0123abcd:archive/a.md'
    })
  })

  it('作った・すでにあった次回分はキーにし、ほかの項目と none はそのまま', () => {
    expect(
      toKeyResult(PERSONAL_FOLDER, {
        status: 'created' as const,
        fileName: 'b.md',
        due: '2026-12-01',
        start: null
      })
    ).toEqual({ status: 'created', key: 'personal:b.md', due: '2026-12-01', start: null })
    expect(toKeyResult(TEAM, { status: 'exists' as const, fileName: 'b.md' })).toEqual({
      status: 'exists',
      key: 't-0123abcd:b.md'
    })
    expect(toKeyResult(TEAM, { status: 'none' as const })).toEqual({ status: 'none' })
    expect(toKeyResult(TEAM, { status: 'conflict' as const, text: 'x' })).toEqual({
      status: 'conflict',
      text: 'x'
    })
  })
})
