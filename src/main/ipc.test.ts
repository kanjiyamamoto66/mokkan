import { describe, expect, it, vi, type Mock } from 'vitest'
import { IPC, type RuleFileStatus } from '../shared/api'
import {
  PERSONAL_FOLDER,
  asFolderId,
  splitFileKey,
  type FileKey,
  type FolderId
} from '../shared/folder'
import { PREVIEW_MAX_BYTES } from '../shared/noteFile'
import type { SearchHit } from '../shared/search'
import { DEFAULT_FILTER } from '../shared/ticket'
import {
  decideOnboarding,
  helpHandlers,
  isExternalUrl,
  normalizeCreateNoteRequest,
  normalizeDayEdit,
  normalizeFolderLook,
  normalizeFromNoteOptions,
  normalizeNoteFolder,
  normalizeSearchOptions,
  normalizeTemplateName,
  normalizeTitle,
  normalizeUserName,
  navigationAction,
  noteFileHandlers,
  PDF_VIEWER_ORIGIN,
  onboardingHandlers,
  requireDate,
  optionalFolderId,
  requireFolderId,
  requireString,
  requireStringArray,
  settingsHandlers,
  ticketHandlers,
  type IpcHandler
} from './ipc'
import { FolderRegistry } from './folderRegistry'

describe('requireString', () => {
  it('文字列はそのまま返す（空文字も文字列として通す）', () => {
    expect(requireString('T-0001.md', 'fileName')).toBe('T-0001.md')
    expect(requireString('', 'baseText')).toBe('')
  })

  it.each([undefined, null, 1, true, {}, ['a'], new String('a')])(
    '文字列でない値（%o）はエラーにする',
    (value) => {
      expect(() => requireString(value, 'fileName')).toThrow('fileName が文字列ではありません')
    }
  )
})

describe('requireStringArray', () => {
  it('文字列の配列はそのまま返す', () => {
    expect(requireStringArray([], 'names')).toEqual([])
    expect(requireStringArray(['a', ''], 'names')).toEqual(['a', ''])
  })

  it.each([undefined, 'a', [1], ['a', null], {}])(
    '文字列の配列でない値（%o）はエラーにする',
    (value) => {
      expect(() => requireStringArray(value, 'names')).toThrow('names が文字列の配列ではありません')
    }
  )
})

describe('チケットのタイトル', () => {
  it('前後の空白を除く', () => {
    expect(normalizeTitle('  見積書を送る ')).toBe('見積書を送る')
  })

  it('空・改行・長すぎるタイトルは受け付けない', () => {
    expect(() => normalizeTitle('  ')).toThrow('タイトルを入れてください')
    expect(() => normalizeTitle('一行目\n二行目')).toThrow('制御文字')
    expect(() => normalizeTitle('あ'.repeat(201))).toThrow('200文字まで')
    expect(() => normalizeTitle(1)).toThrow('文字列ではありません')
  })
})

describe('isExternalUrl', () => {
  it.each(['https://example.com/', 'http://example.com/path?q=1', 'HTTPS://EXAMPLE.COM'])(
    '%s は開く',
    (url) => {
      expect(isExternalUrl(url)).toBe(true)
    }
  )

  it.each([
    'file:///C:/Windows/System32/calc.exe',
    'file://server/share/a.md',
    'javascript:alert(1)',
    'mailto:a@example.com',
    'ms-settings:',
    'smb://server/share',
    'C:\\Windows\\notepad.exe',
    '//example.com',
    ''
  ])('%s は開かない', (url) => {
    expect(isExternalUrl(url)).toBe(false)
  })
})

describe('ticketHandlers', () => {
  /** 個人のフォルダのキー */
  const k = (path: string): string => `personal:${path}`

  async function setup(openPathResult = ''): Promise<{
    store: {
      [
        K in
          | 'readTicket'
          | 'saveTicket'
          | 'discardIfEmpty'
          | 'ticketPath'
          | 'archiveTicket'
          | 'restoreTicket'
          | 'archiveDoneBefore'
          | 'deleteTicket'
          | 'checkRuleFiles'
          | 'updateRuleFiles'
          | 'setTagColor'
          | 'search'
          | 'moveNote'
          | 'lint'
          | 'backlinks'
          | 'fixLink'
      ]: Mock
    }
    openPath: Mock
    handlers: Record<string, IpcHandler>
  }> {
    const store = {
      readTicket: vi.fn(async () => 'text'),
      saveTicket: vi.fn(async () => ({ ok: true as const })),
      discardIfEmpty: vi.fn(async () => false),
      ticketPath: vi.fn((fileName: string) => `C:/tasks/tickets/${fileName}`),
      archiveTicket: vi.fn(async () => ({ 'a.md': 'archive/a.md' })),
      restoreTicket: vi.fn(async () => ({ 'archive/a.md': 'a.md' })),
      archiveDoneBefore: vi.fn(async () => ({ 'b.md': 'archive/b.md' })),
      deleteTicket: vi.fn(async () => 1),
      checkRuleFiles: vi.fn(async () => []),
      updateRuleFiles: vi.fn(async () => []),
      setTagColor: vi.fn(async () => undefined),
      search: vi.fn(async () => []),
      listTemplates: vi.fn(async () => ({ tickets: [], notes: [] })),
      createNoteFolder: vi.fn(async () => 'x'),
      moveNote: vi.fn(async () => ({ 'notes/a.md': 'notes/案件A/a.md' })),
      lint: vi.fn(async () => []),
      backlinks: vi.fn(async () => []),
      idsOf: vi.fn(() => []),
      referencesTo: vi.fn(async () => []),
      fixLink: vi.fn(async () => undefined),
      // FolderRegistry が使うもの
      start: vi.fn(async () => undefined),
      stop: vi.fn(async () => undefined),
      discardAllEmpty: vi.fn(async () => undefined),
      renameUntitledFiles: vi.fn(async () => 0),
      getState: vi.fn(() => ({ tickets: [], notes: [], tagColors: {}, renamedOnStart: 0 }))
    }
    const openPath = vi.fn(async () => openPathResult)
    // 本物の FolderRegistry に、偽物の TaskStore を1つ（個人のフォルダ）だけ開かせる。
    // テスト用の偽物なので、戻り値の型は TaskStore と完全には一致しない
    const folders = new FolderRegistry({
      configs: () => [
        {
          id: PERSONAL_FOLDER,
          kind: 'personal',
          path: 'C:/tasks',
          label: '個人',
          hue: 0,
          hueChosen: false,
          userName: '',
          ownUserName: null
        }
      ],
      createStore: () => store as never,
      onChange: () => undefined
    })
    await folders.restart()
    const handlers = ticketHandlers(folders as never, openPath)
    return { store, openPath, handlers }
  }

  it('チケットに関わるチャンネルをすべて持つ', async () => {
    const { handlers } = await setup()
    expect(Object.keys(handlers).sort()).toEqual(
      [
        IPC.readTicket,
        IPC.saveTicket,
        IPC.discardIfEmpty,
        IPC.archiveTicket,
        IPC.restoreTicket,
        IPC.archiveDoneBefore,
        IPC.deleteTicket,
        IPC.checkRuleFiles,
        IPC.updateRuleFiles,
        IPC.setTagColor,
        IPC.search,
        IPC.listTemplates,
        IPC.createNoteFolder,
        IPC.moveNote,
        IPC.lint,
        IPC.backlinks,
        IPC.fixLink,
        IPC.openExternal
      ].sort()
    )
  })

  it('ファイルはキーで受け取り、TaskStore にはフォルダの中のパスで渡す', async () => {
    const { store, handlers } = await setup()
    await handlers[IPC.readTicket](k('notes/案件A/x.md'))
    expect(store.readTicket).toHaveBeenCalledWith('notes/案件A/x.md')
  })

  it.each([
    ['フォルダの中のパスだけ', 'a.md'],
    ['形の違うフォルダの ID', 'Personal:a.md'],
    ['パスが空', 'personal:'],
    ['文字列でない', 42]
  ])('キーの形でなければ受け付けない（%s）', async (_, key) => {
    const { store, handlers } = await setup()
    expect(() => handlers[IPC.readTicket](key)).toThrow('ファイルのキーが正しくありません')
    expect(store.readTicket).not.toHaveBeenCalled()
  })

  it('開いていないフォルダのキーは受け付けない', async () => {
    const { store, handlers } = await setup()
    expect(() => handlers[IPC.readTicket]('t-0123abcd:a.md')).toThrow('まだ準備ができていません')
    expect(store.readTicket).not.toHaveBeenCalled()
  })

  it('点検はフォルダの ID だけ（今日は受け取らない）、被リンクと「直す」はキーと文字列だけを受け付ける', async () => {
    const { store, handlers } = await setup()
    await handlers[IPC.lint]()
    expect(store.lint).toHaveBeenCalledWith()
    await handlers[IPC.lint](PERSONAL_FOLDER)
    expect(store.lint).toHaveBeenLastCalledWith()
    expect(() => handlers[IPC.lint]('2020-01-01')).toThrow('フォルダの ID が正しくありません')
    await handlers[IPC.backlinks](k('notes/a.md'))
    expect(store.backlinks).toHaveBeenCalledWith('notes/a.md')
    expect(() => handlers[IPC.backlinks](1)).toThrow('ファイルのキーが正しくありません')
    await handlers[IPC.fixLink](k('notes/a.md'), '../tickets/b.md')
    expect(store.fixLink).toHaveBeenCalledWith('notes/a.md', '../tickets/b.md')
    expect(() => handlers[IPC.fixLink](k('notes/a.md'), '')).toThrow('リンク先が正しくありません')
    expect(() => handlers[IPC.fixLink](k('notes/a.md'), 'a'.repeat(2001))).toThrow(
      'リンク先が正しくありません'
    )
    expect(() => handlers[IPC.fixLink](k('notes/a.md'), null)).toThrow('文字列ではありません')
  })

  it('タグの色は、タグの名前と 0〜359 の整数（または null）だけを受け付ける', async () => {
    const { store, handlers } = await setup()
    await handlers[IPC.setTagColor](' 仕事 ', 210)
    expect(store.setTagColor).toHaveBeenCalledWith('仕事', 210)
    await handlers[IPC.setTagColor]('仕事', null)
    expect(store.setTagColor).toHaveBeenLastCalledWith('仕事', null)
    expect(() => handlers[IPC.setTagColor]('仕事', 360)).toThrow('色相')
    expect(() => handlers[IPC.setTagColor]('仕事', 1.5)).toThrow('色相')
    expect(() => handlers[IPC.setTagColor]('', 10)).toThrow('タグが空')
    expect(() => handlers[IPC.setTagColor]('a\nb', 10)).toThrow('制御文字')
  })

  it('検索は、文字列と「文字起こしも探す」の true だけを受け付ける', async () => {
    const { store, handlers } = await setup()
    await handlers[IPC.search]('見積', { includeTranscript: true })
    expect(store.search).toHaveBeenCalledWith('見積', { includeTranscript: true })
    await handlers[IPC.search]('見積', { includeTranscript: 'yes' })
    expect(store.search).toHaveBeenLastCalledWith('見積', { includeTranscript: false })
    expect(() => handlers[IPC.search](1, {})).toThrow()
    expect(() => handlers[IPC.search]('あ'.repeat(201), {})).toThrow('長すぎ')
  })

  it('ルールのファイルの更新は、文字列の配列だけを受け付ける', async () => {
    const { store, handlers } = await setup()
    await handlers[IPC.updateRuleFiles](['RULES.md', 'CLAUDE.md'])
    expect(store.updateRuleFiles).toHaveBeenCalledWith(['RULES.md', 'CLAUDE.md'])
    expect(() => handlers[IPC.updateRuleFiles]('RULES.md')).toThrow('文字列の配列ではありません')
    expect(() => handlers[IPC.updateRuleFiles]([1])).toThrow('文字列の配列ではありません')
  })

  it('アーカイブ・削除はキーだけ、まとめてアーカイブは正しい日付だけを受け付ける', async () => {
    const { store, handlers } = await setup()
    await handlers[IPC.archiveTicket](k('a.md'))
    await handlers[IPC.deleteTicket](k('archive/a.md'))
    expect(store.archiveTicket).toHaveBeenCalledWith('a.md')
    expect(store.deleteTicket).toHaveBeenCalledWith('archive/a.md')
    expect(() => handlers[IPC.deleteTicket]([k('a.md')])).toThrow(
      'ファイルのキーが正しくありません'
    )

    await handlers[IPC.archiveDoneBefore]('2026-09-18')
    expect(store.archiveDoneBefore).toHaveBeenCalledWith('2026-09-18')
    expect(() => handlers[IPC.archiveDoneBefore]('2026-02-30')).toThrow('日付が正しくありません')
    expect(() => handlers[IPC.archiveDoneBefore](30)).toThrow('文字列ではありません')
  })

  it('移したファイル（アーカイブ・戻す・ノートの移動）の対応は、キーにして返す', async () => {
    const { handlers } = await setup()
    await expect(handlers[IPC.archiveTicket](k('a.md'))).resolves.toEqual({
      [k('a.md')]: k('archive/a.md')
    })
    await expect(handlers[IPC.restoreTicket](k('archive/a.md'))).resolves.toEqual({
      [k('archive/a.md')]: k('a.md')
    })
    await expect(handlers[IPC.archiveDoneBefore]('2026-09-18')).resolves.toEqual({
      [k('b.md')]: k('archive/b.md')
    })
    await expect(handlers[IPC.moveNote](k('notes/a.md'), '案件A')).resolves.toEqual({
      [k('notes/a.md')]: k('notes/案件A/a.md')
    })
  })

  it('readTicket はキーだけを受け付ける', async () => {
    const { store, handlers } = await setup()
    await expect(handlers[IPC.readTicket](k('T-0001.md'))).resolves.toBe('text')
    expect(store.readTicket).toHaveBeenCalledWith('T-0001.md')

    expect(() => handlers[IPC.readTicket](42)).toThrow('ファイルのキーが正しくありません')
    expect(store.readTicket).toHaveBeenCalledTimes(1)
  })

  it('saveTicket は force が true のときだけ上書きを頼む', async () => {
    const { store, handlers } = await setup()
    await handlers[IPC.saveTicket](k('T-0001.md'), 'base', 'new', true)
    expect(store.saveTicket).toHaveBeenLastCalledWith('T-0001.md', 'base', 'new', true)
  })

  it.each([false, undefined, null, 'true', 1, {}, [true]])(
    'saveTicket の force が %o なら false として扱う',
    async (force) => {
      const { store, handlers } = await setup()
      await handlers[IPC.saveTicket](k('T-0001.md'), 'base', 'new', force)
      expect(store.saveTicket).toHaveBeenLastCalledWith('T-0001.md', 'base', 'new', false)
    }
  )

  it.each([
    ['ファイルのキーが正しくありません', [1, 'base', 'new', false]],
    ['baseText が文字列ではありません', [k('T-0001.md'), null, 'new', false]],
    ['newText が文字列ではありません', [k('T-0001.md'), 'base', undefined, false]]
  ])('saveTicket の引数が正しくなければ保存しない（%s）', async (message, args) => {
    const { store, handlers } = await setup()
    expect(() => handlers[IPC.saveTicket](...args)).toThrow(message)
    expect(store.saveTicket).not.toHaveBeenCalled()
  })

  it('discardIfEmpty はキーだけを受け付ける', async () => {
    const { store, handlers } = await setup()
    await handlers[IPC.discardIfEmpty](k('T-0001.md'))
    expect(store.discardIfEmpty).toHaveBeenCalledWith('T-0001.md')

    expect(() => handlers[IPC.discardIfEmpty]({})).toThrow('ファイルのキーが正しくありません')
    expect(store.discardIfEmpty).toHaveBeenCalledTimes(1)
  })

  it('openExternal はチケットのパスを開き、失敗したらエラーにする', async () => {
    const ok = await setup()
    await ok.handlers[IPC.openExternal](k('T-0001.md'))
    expect(ok.openPath).toHaveBeenCalledWith('C:/tasks/tickets/T-0001.md')

    const ng = await setup('開けませんでした')
    await expect(ng.handlers[IPC.openExternal](k('T-0001.md'))).rejects.toThrow('開けませんでした')

    const bad = await setup()
    await expect(bad.handlers[IPC.openExternal](null)).rejects.toThrow(
      'ファイルのキーが正しくありません'
    )
    expect(bad.openPath).not.toHaveBeenCalled()
  })
})

describe('まとめてアーカイブ（フォルダを選ぶ）', () => {
  it('渡したフォルダごとに移し、移したファイルの対応をキーにして合わせる。渡さなければ個人のフォルダだけ', async () => {
    const team = asFolderId('t-0123abcd')
    const personalStore = { archiveDoneBefore: vi.fn(async () => ({ 'a.md': 'archive/a.md' })) }
    const teamStore = { archiveDoneBefore: vi.fn(async () => ({ 'b.md': 'archive/b.md' })) }
    const handlers = ticketHandlers(
      {
        resolve: () => {
          throw new Error('使わない')
        },
        get: () => {
          throw new Error('使わない')
        },
        personal: () => personalStore as never,
        openFolders: () => [
          { folder: PERSONAL_FOLDER, store: personalStore as never },
          { folder: team, store: teamStore as never }
        ]
      },
      async () => ''
    )
    await expect(
      handlers[IPC.archiveDoneBefore]('2026-11-01', [PERSONAL_FOLDER, team])
    ).resolves.toEqual({
      'personal:a.md': 'personal:archive/a.md',
      't-0123abcd:b.md': 't-0123abcd:archive/b.md'
    })
    expect(teamStore.archiveDoneBefore).toHaveBeenCalledWith('2026-11-01')

    // チームのフォルダのチケットは共有しているので、渡されなければ移さない
    teamStore.archiveDoneBefore.mockClear()
    await expect(handlers[IPC.archiveDoneBefore]('2026-11-01')).resolves.toEqual({
      'personal:a.md': 'personal:archive/a.md'
    })
    await expect(handlers[IPC.archiveDoneBefore]('2026-11-01', [team])).resolves.toEqual({
      't-0123abcd:b.md': 't-0123abcd:archive/b.md'
    })
    expect(() => handlers[IPC.archiveDoneBefore]('2026-11-01', 'personal')).toThrow(
      'アーカイブするフォルダの指定が正しくありません'
    )
    expect(() => handlers[IPC.archiveDoneBefore]('2026-11-01', ['../x'])).toThrow(
      'フォルダの ID が正しくありません'
    )
    expect(teamStore.archiveDoneBefore).toHaveBeenCalledTimes(1)
  })
})

describe('フォルダをまたぐ検索と被リンク', () => {
  const team = asFolderId('t-0123abcd')
  const hit = (key: string, title: string, modified: number): SearchHit => ({
    key: key as FileKey,
    title,
    kind: 'ticket',
    snippet: '',
    matchedInTitle: false,
    term: '見積',
    modified
  })
  function lookup(
    stores: Record<string, Record<string, unknown>>
  ): Parameters<typeof ticketHandlers>[0] {
    return {
      resolve: (key) => {
        const { folder, path } = splitFileKey(key as FileKey)
        return { store: stores[folder] as never, folder, path }
      },
      get: (folder) => stores[folder] as never,
      personal: () => stores[PERSONAL_FOLDER] as never,
      openFolders: () =>
        Object.entries(stores).map(([folder, store]) => ({
          folder: folder as FolderId,
          store: store as never
        }))
    }
  }

  it('検索は開いているすべてのフォルダを探して合わせ、folders を渡されたらそのフォルダだけ', async () => {
    const personal = { search: vi.fn(async () => [hit('personal:a.md', '個人', 1)]) }
    const teamStore = { search: vi.fn(async () => [hit('t-0123abcd:b.md', 'チーム', 5)]) }
    const handlers = ticketHandlers(
      lookup({ [PERSONAL_FOLDER]: personal, [team]: teamStore }),
      async () => ''
    )
    const all = (await handlers[IPC.search]('見積', {})) as SearchHit[]
    // 最近更新したものが上（compareHits）
    expect(all.map((h) => h.key)).toEqual(['t-0123abcd:b.md', 'personal:a.md'])
    const only = (await handlers[IPC.search]('見積', { folders: [team] })) as SearchHit[]
    expect(only.map((h) => h.key)).toEqual(['t-0123abcd:b.md'])
    expect(personal.search).toHaveBeenCalledTimes(1)
    expect(() => handlers[IPC.search]('見積', { folders: ['team'] })).toThrow(
      'フォルダの ID が正しくありません'
    )
  })

  it('被リンクは、同じフォルダのものに、ほかのフォルダから ID で指しているものを足す', async () => {
    const personal = {
      backlinks: vi.fn(async () => [{ key: 'personal:c.md', title: '同じフォルダ' }]),
      idsOf: vi.fn(() => ['20261101-0900-aaaa']),
      referencesTo: vi.fn(async () => [{ key: 'personal:x.md', title: '呼ばれない' }])
    }
    const teamStore = {
      referencesTo: vi.fn(async () => [{ key: 't-0123abcd:d.md', title: 'チームから' }])
    }
    const handlers = ticketHandlers(
      lookup({ [PERSONAL_FOLDER]: personal, [team]: teamStore }),
      async () => ''
    )
    await expect(handlers[IPC.backlinks]('personal:a.md')).resolves.toEqual([
      { key: 'personal:c.md', title: '同じフォルダ' },
      { key: 't-0123abcd:d.md', title: 'チームから' }
    ])
    expect(personal.backlinks).toHaveBeenCalledWith('a.md')
    expect(teamStore.referencesTo).toHaveBeenCalledWith(['20261101-0900-aaaa'])
    expect(personal.referencesTo).not.toHaveBeenCalled()
  })

  it('検索の指定は、文字起こしは true のときだけ、フォルダはフォルダの ID の配列だけ', () => {
    expect(normalizeSearchOptions(undefined)).toEqual({ includeTranscript: false, folders: [] })
    expect(normalizeSearchOptions({ includeTranscript: 'yes', folders: null })).toEqual({
      includeTranscript: false,
      folders: []
    })
    expect(normalizeSearchOptions({ includeTranscript: true, folders: [team] })).toEqual({
      includeTranscript: true,
      folders: [team]
    })
    expect(() => normalizeSearchOptions({ folders: 'personal' })).toThrow('正しくありません')
  })
})

describe('フォルダごとのルールのファイルとテンプレート', () => {
  it('渡したフォルダの TaskStore で確かめ・更新・一覧する（渡さなければ個人のフォルダ）', async () => {
    const team = asFolderId('t-0123abcd')
    const store = (name: string): Record<string, ReturnType<typeof vi.fn>> => ({
      checkRuleFiles: vi.fn(async () => [{ name, state: 'same' }]),
      updateRuleFiles: vi.fn(async () => []),
      listTemplates: vi.fn(async () => ({ tickets: [name], notes: [] }))
    })
    const stores = { [PERSONAL_FOLDER]: store('個人'), [team]: store('チーム') }
    const handlers = ticketHandlers(
      {
        resolve: () => {
          throw new Error('使わない')
        },
        get: (folder) => {
          const found = stores[folder]
          if (!found) throw new Error('まだ準備ができていません')
          return found as never
        },
        personal: () => stores[PERSONAL_FOLDER] as never,
        openFolders: () => []
      },
      async () => ''
    )
    await expect(handlers[IPC.checkRuleFiles]()).resolves.toEqual([{ name: '個人', state: 'same' }])
    await expect(handlers[IPC.checkRuleFiles](team)).resolves.toEqual([
      { name: 'チーム', state: 'same' }
    ])
    await handlers[IPC.updateRuleFiles](['RULES.md'], team)
    expect(stores[team].updateRuleFiles).toHaveBeenCalledWith(['RULES.md'])
    expect(stores[PERSONAL_FOLDER].updateRuleFiles).not.toHaveBeenCalled()
    await expect(handlers[IPC.listTemplates](team)).resolves.toEqual({
      tickets: ['チーム'],
      notes: []
    })
    expect(() => handlers[IPC.listTemplates]('t-zz')).toThrow('フォルダの ID が正しくありません')
  })
})

describe('フォルダの指定', () => {
  it('渡されていなければ個人のフォルダ', () => {
    expect(optionalFolderId(undefined)).toBe(PERSONAL_FOLDER)
    expect(optionalFolderId(null)).toBe(PERSONAL_FOLDER)
    expect(optionalFolderId('t-0123abcd')).toBe('t-0123abcd')
    expect(() => optionalFolderId('team')).toThrow('フォルダの ID が正しくありません')
  })

  it('フォルダの ID は personal と t-＋16進8文字だけ', () => {
    expect(requireFolderId('personal')).toBe('personal')
    expect(requireFolderId('t-0123abcd')).toBe('t-0123abcd')
    for (const bad of ['t-0123', 'team', '', 1, null, 'personal:x.md']) {
      expect(() => requireFolderId(bad)).toThrow('フォルダの ID が正しくありません')
    }
  })

  it('表示名は前後の空白を除き、空や null は既定に戻す。書いていない項目はそのまま。色相は 0〜359 の整数', () => {
    expect(normalizeFolderLook({ label: ' チームA ', hue: 120 })).toEqual({
      label: 'チームA',
      hue: 120
    })
    expect(normalizeFolderLook({ label: null, hue: null })).toEqual({ label: null, hue: null })
    expect(normalizeFolderLook({ label: '  ' })).toEqual({ label: null })
    expect(normalizeFolderLook({ hue: 30 })).toEqual({ hue: 30 })
    expect(normalizeFolderLook({})).toEqual({})
    expect(() => normalizeFolderLook({ label: 'a\tb' })).toThrow('制御文字')
    expect(() => normalizeFolderLook({ label: 'あ'.repeat(41) })).toThrow('40文字まで')
    expect(() => normalizeFolderLook({ label: 'A', hue: 360 })).toThrow('色相')
    expect(() => normalizeFolderLook({ label: 1 })).toThrow('文字列ではありません')
    expect(() => normalizeFolderLook(null)).toThrow('表示名と色が正しくありません')
  })
})

describe('helpHandlers', () => {
  it('ヘルプの表にある文だけをクリップボードに書く', () => {
    const write = vi.fn()
    const handlers = helpHandlers(write, () => null)
    handlers[IPC.copyHelpPrompt]('calendar-busy-days')
    expect(write).toHaveBeenCalledWith(expect.stringContaining('期限が集中'))
    expect(() => handlers[IPC.copyHelpPrompt]('任意の文')).toThrow('見つかりません')
    expect(() => handlers[IPC.copyHelpPrompt](1)).toThrow()
    expect(write).toHaveBeenCalledTimes(1)
  })

  it('AI に頼む文は、読み込んでいるノートのキーからだけ作り、文にはフォルダの中のパスを書く', () => {
    const write = vi.fn()
    const notes = new Map([
      ['personal:notes/案件A/20261124-1000-abcd_定例.md', 'notes/案件A/20261124-1000-abcd_定例.md']
    ])
    const handlers = helpHandlers(write, (key) => notes.get(key as string) ?? null)
    handlers[IPC.copyNotePrompt]('personal:notes/案件A/20261124-1000-abcd_定例.md')
    expect(write).toHaveBeenCalledWith(
      'notes/案件A/20261124-1000-abcd_定例.md から、タスクの候補を出して（作るのは確かめてから）'
    )
    expect(() => handlers[IPC.copyNotePrompt]('personal:notes/ない.md')).toThrow(
      'ノートが見つかりません'
    )
    expect(() => handlers[IPC.copyNotePrompt]('任意の文')).toThrow('ノートが見つかりません')
    expect(() => handlers[IPC.copyNotePrompt](null)).toThrow()
    expect(write).toHaveBeenCalledTimes(1)
  })
})

/** 編集画面の幅を使わないテストで渡す、何もしない設定 */
const noPaneWidths = {
  getPaneWidths: () => ({}),
  savePaneWidth: vi.fn(),
  getWorkHours: async () => ({ start: 540, end: 1080 }),
  saveWorkHours: vi.fn(async () => undefined),
  getListFilter: () => null,
  saveListFilter: vi.fn()
}

/** テンプレートの選択を使わないテストで渡す、何もしない設定 */
const noTemplateChoice = {
  getTemplateChoice: () => null,
  saveTemplateChoice: vi.fn(),
  getAiService: () => 'claude' as const,
  saveAiService: vi.fn(),
  ...noPaneWidths
}

describe('settingsHandlers', () => {
  it('正しい並び順だけを保存する', () => {
    const saveListSort = vi.fn()
    const handlers = settingsHandlers({
      getListSort: () => null,
      saveListSort,
      getUserName: () => '',
      saveUserName: vi.fn(),
      ...noTemplateChoice
    })
    handlers[IPC.setListSort]({ key: 'created', direction: 'desc' })
    expect(saveListSort).toHaveBeenCalledWith({ key: 'created', direction: 'desc' })

    expect(() => handlers[IPC.setListSort]({ key: 'created', direction: 'down' })).toThrow(
      '並び順の値が正しくありません'
    )
    expect(() => handlers[IPC.setListSort]('due')).toThrow('並び順の値が正しくありません')
    expect(saveListSort).toHaveBeenCalledTimes(1)
  })

  it('正しい絞り込みだけを保存し、保存したものを返す', () => {
    const saveListFilter = vi.fn()
    const filter = { ...DEFAULT_FILTER, tags: ['仕事'], showDone: true }
    const handlers = settingsHandlers({
      getListSort: () => null,
      saveListSort: vi.fn(),
      getUserName: () => '',
      saveUserName: vi.fn(),
      ...noTemplateChoice,
      getListFilter: () => filter,
      saveListFilter
    })
    handlers[IPC.setListFilter](filter)
    expect(saveListFilter).toHaveBeenCalledWith(filter)
    expect(() => handlers[IPC.setListFilter]({ tags: ['仕事'] })).toThrow(
      '絞り込みの値が正しくありません'
    )
    expect(saveListFilter).toHaveBeenCalledTimes(1)
    expect(handlers[IPC.getListFilter]()).toEqual(filter)
  })

  it('保存した並び順を返す', () => {
    const handlers = settingsHandlers({
      getListSort: () => ({ key: 'title', direction: 'asc' }),
      saveListSort: vi.fn(),
      getUserName: () => '',
      saveUserName: vi.fn(),
      ...noTemplateChoice
    })
    expect(handlers[IPC.getListSort]()).toEqual({ key: 'title', direction: 'asc' })
  })

  it('編集画面の幅は、知っている画面と使える幅だけを保存する', () => {
    const savePaneWidth = vi.fn()
    const handlers = settingsHandlers({
      getListSort: () => null,
      saveListSort: vi.fn(),
      getUserName: () => '',
      saveUserName: vi.fn(),
      ...noTemplateChoice,
      getPaneWidths: () => ({ list: 600 }),
      savePaneWidth
    })
    expect(handlers[IPC.getPaneWidths]()).toEqual({ list: 600 })
    handlers[IPC.setPaneWidth]('gantt', 500.4)
    handlers[IPC.setPaneWidth]('list', null)
    expect(savePaneWidth.mock.calls).toEqual([
      ['gantt', 500],
      ['list', null]
    ])
    expect(() => handlers[IPC.setPaneWidth]('settings', 500)).toThrow('画面の名前')
    expect(() => handlers[IPC.setPaneWidth]('list', 100)).toThrow('幅の値')
    expect(() => handlers[IPC.setPaneWidth]('list', '500')).toThrow('幅の値')
    expect(savePaneWidth).toHaveBeenCalledTimes(2)
  })
})

describe('テンプレートとフォルダの指定', () => {
  it('テンプレートの名前は、空なら既定（null）。区切り文字や改行を含む名前は受け付けない', () => {
    expect(normalizeTemplateName(undefined)).toBeNull()
    expect(normalizeTemplateName('')).toBeNull()
    expect(normalizeTemplateName('議事メモ')).toBe('議事メモ')
    expect(() => normalizeTemplateName('../RULES')).toThrow('正しくありません')
    expect(() => normalizeTemplateName('a\\b')).toThrow('正しくありません')
    expect(() => normalizeTemplateName('a\nb')).toThrow('正しくありません')
    expect(() => normalizeTemplateName(1)).toThrow()
  })

  it('フォルダは notes/ の外や隠しフォルダを指さない形だけを受け付ける', () => {
    expect(normalizeNoteFolder(undefined)).toBe('')
    expect(normalizeNoteFolder('案件A/定例')).toBe('案件A/定例')
    expect(() => normalizeNoteFolder('../tickets')).toThrow('正しくありません')
    expect(() => normalizeNoteFolder('案件A/../..')).toThrow('正しくありません')
    expect(() => normalizeNoteFolder('/案件A')).toThrow('正しくありません')
    expect(() => normalizeNoteFolder('.git')).toThrow('正しくありません')
    expect(() => normalizeNoteFolder('C:\\x')).toThrow('正しくありません')
  })

  it('新しいノートの指定をまとめて確かめる', () => {
    expect(normalizeCreateNoteRequest(undefined)).toEqual({ template: null, folder: '' })
    expect(normalizeCreateNoteRequest({ template: '手順', folder: '共通' })).toEqual({
      template: '手順',
      folder: '共通',
      title: null,
      date: null
    })
    expect(() => normalizeCreateNoteRequest('手順')).toThrow()
  })

  it('前回選んだテンプレートを種類ごとに保存する', () => {
    const saveTemplateChoice = vi.fn()
    const handlers = settingsHandlers({
      getListSort: () => null,
      saveListSort: vi.fn(),
      getUserName: () => '',
      saveUserName: vi.fn(),
      getTemplateChoice: (kind) => (kind === 'note' ? '議事メモ' : null),
      saveTemplateChoice,
      getAiService: () => 'claude',
      saveAiService: vi.fn(),
      ...noPaneWidths
    })
    expect(handlers[IPC.getTemplateChoice]('note')).toBe('議事メモ')
    expect(handlers[IPC.getTemplateChoice]('ticket')).toBeNull()
    handlers[IPC.setTemplateChoice]('note', '手順')
    handlers[IPC.setTemplateChoice]('ticket', null)
    expect(saveTemplateChoice.mock.calls).toEqual([
      ['note', '手順'],
      ['ticket', null]
    ])
    expect(() => handlers[IPC.getTemplateChoice]('rules')).toThrow('種類')
    expect(() => handlers[IPC.setTemplateChoice]('note', '../x')).toThrow()
  })
})

describe('使う AI', () => {
  it('知っている AI の名前だけを保存する', () => {
    const saveAiService = vi.fn()
    const handlers = settingsHandlers({
      getListSort: () => null,
      saveListSort: vi.fn(),
      getUserName: () => '',
      saveUserName: vi.fn(),
      ...noTemplateChoice,
      getAiService: () => 'cursor',
      saveAiService
    })
    expect(handlers[IPC.getAiService]()).toBe('cursor')
    handlers[IPC.setAiService]('claude-desktop')
    expect(saveAiService).toHaveBeenCalledWith('claude-desktop')
    expect(() => handlers[IPC.setAiService]('codex')).toThrow('AI の名前が正しくありません')
    expect(() => handlers[IPC.setAiService]('C:\\agent.exe')).toThrow('AI の名前が正しくありません')
    expect(saveAiService).toHaveBeenCalledTimes(1)
  })
})

describe('作業する時間', () => {
  it('始まりが終わりより前の、0時からの分だけを保存する', async () => {
    const saveWorkHours = vi.fn(async () => undefined)
    const handlers = settingsHandlers({
      getListSort: () => null,
      saveListSort: vi.fn(),
      getUserName: () => '',
      saveUserName: vi.fn(),
      ...noTemplateChoice,
      saveWorkHours
    })
    expect(await handlers[IPC.getWorkHours]()).toEqual({ start: 540, end: 1080 })
    await handlers[IPC.setWorkHours]({ start: 600, end: 1140 })
    expect(saveWorkHours).toHaveBeenCalledWith({ start: 600, end: 1140 })
    for (const bad of [
      { start: 600, end: 600 },
      { start: -1, end: 60 },
      { start: 0, end: 1441 },
      '9:00',
      null
    ]) {
      expect(() => handlers[IPC.setWorkHours](bad)).toThrow('作業する時間が正しくありません')
    }
    expect(saveWorkHours).toHaveBeenCalledTimes(1)
  })
})

describe('時間割の書き換えの確かめ', () => {
  it('知っている種類で、時刻と内容が正しいものだけを受け付ける', () => {
    expect(normalizeDayEdit({ kind: 'add', start: 600, end: 660, content: ' 定例\nMTG ' })).toEqual(
      {
        kind: 'add',
        start: 600,
        end: 660,
        content: '定例 MTG'
      }
    )
    expect(normalizeDayEdit({ kind: 'remove', line: 4, raw: '- 10:00-11:00 a' })).toEqual({
      kind: 'remove',
      line: 4,
      raw: '- 10:00-11:00 a'
    })
    expect(() => normalizeDayEdit({ kind: 'add', start: 660, end: 600, content: 'a' })).toThrow()
    expect(() => normalizeDayEdit({ kind: 'add', start: '600', end: 660, content: 'a' })).toThrow()
    expect(() => normalizeDayEdit({ kind: 'add', start: 600, end: 660, content: '' })).toThrow()
    expect(() => normalizeDayEdit({ kind: 'move', line: 1 })).toThrow('種類')
    expect(() => normalizeDayEdit(null)).toThrow()
  })

  it('日付は実在する YYYY-MM-DD だけを受け付ける', () => {
    expect(requireDate('2026-11-24')).toBe('2026-11-24')
    expect(() => requireDate('2026-02-30')).toThrow('日付が正しくありません')
    expect(() => requireDate('../x')).toThrow('日付が正しくありません')
  })

  it('ノートを作る指定の見出しと日付も確かめる', () => {
    expect(
      normalizeCreateNoteRequest({ folder: '', title: ' 定例MTG ', date: '2026-11-24' })
    ).toEqual({
      template: null,
      folder: '',
      title: '定例MTG',
      date: '2026-11-24'
    })
    expect(() => normalizeCreateNoteRequest({ title: 'a\nb' })).toThrow()
    expect(() => normalizeCreateNoteRequest({ date: '2026-13-01' })).toThrow()
  })
})

describe('自分の名前', () => {
  it('前後の空白を除いて保存し、保存した名前を返す', () => {
    const saveUserName = vi.fn()
    const handlers = settingsHandlers({
      getListSort: () => null,
      saveListSort: vi.fn(),
      getUserName: () => '山田',
      saveUserName,
      ...noTemplateChoice
    })
    expect(handlers[IPC.setUserName]('  山田 太郎 ')).toBe('山田 太郎')
    expect(saveUserName).toHaveBeenCalledWith('山田 太郎')
    expect(handlers[IPC.getUserName]()).toBe('山田')
  })

  it('文字列でない・改行を含む・長すぎる名前は受け付けない', () => {
    expect(normalizeUserName('')).toBe('')
    expect(() => normalizeUserName(1)).toThrow('文字列ではありません')
    expect(() => normalizeUserName('山田\nstatus: done')).toThrow('制御文字')
    expect(() => normalizeUserName('あ'.repeat(101))).toThrow('100文字まで')
  })
})

describe('decideOnboarding（設定ボタンへの案内）', () => {
  const same = async (): Promise<{ name: string; state: 'same' }[]> => [
    { name: 'RULES.md', state: 'same' }
  ]
  const changed = async (): Promise<RuleFileStatus[]> => [
    { name: 'RULES.md', state: 'older' },
    { name: 'CLAUDE.md', state: 'same' }
  ]

  it('初めての起動（覚えた版も名前もない）なら必ず出す', async () => {
    expect(await decideOnboarding(null, '0.2.0', '', same)).toBe('first')
  })

  it('同じ版なら何も出さない', async () => {
    expect(await decideOnboarding('0.2.0', '0.2.0', '', changed)).toBeNull()
  })

  it('バージョンアップでは、ルールのファイルが前の版のもの・ないときだけ出す', async () => {
    expect(await decideOnboarding('0.1.0', '0.2.0', '高橋', changed)).toBe('rules-updated')
    expect(await decideOnboarding('0.1.0', '0.2.0', '高橋', same)).toBeNull()
    const missing = async (): Promise<RuleFileStatus[]> => [{ name: 'AGENTS.md', state: 'missing' }]
    expect(await decideOnboarding('0.1.0', '0.2.0', '高橋', missing)).toBe('rules-updated')
  })

  it('手で直したもの・新しい版の mokkan で更新したもの（different）だけなら出さない', async () => {
    const different = async (): Promise<RuleFileStatus[]> => [
      { name: 'RULES.md', state: 'different' },
      { name: 'CLAUDE.md', state: 'same' }
    ]
    expect(await decideOnboarding('0.1.0', '0.2.0', '高橋', different)).toBeNull()
  })

  it('テンプレートの見本がないだけなら出さない（消して使うフォルダで、版を上げるたびに出ないように）', async () => {
    const noSample = async (): Promise<RuleFileStatus[]> => [
      { name: 'RULES.md', state: 'same' },
      { name: 'templates/notes/議事メモ.md', state: 'missing', sample: true }
    ]
    expect(await decideOnboarding('0.1.0', '0.2.0', '高橋', noSample)).toBeNull()
  })

  it('版を覚えていない古い設定でも、名前があればバージョンアップとして扱う', async () => {
    expect(await decideOnboarding(null, '0.2.0', '高橋', changed)).toBe('rules-updated')
    expect(await decideOnboarding(null, '0.2.0', '高橋', same)).toBeNull()
  })
})

describe('normalizeFromNoteOptions', () => {
  it('宿題の項目・担当者・期限を確かめて整える', () => {
    expect(normalizeFromNoteOptions(undefined)).toEqual({
      homeworkItem: null,
      assignee: [],
      due: null
    })
    expect(
      normalizeFromNoteOptions({
        homeworkItem: ' 見積書を送る ',
        assignee: [' 高橋 ', ''],
        due: '2026-10-30'
      })
    ).toEqual({ homeworkItem: '見積書を送る', assignee: ['高橋'], due: '2026-10-30' })
  })

  it('正しくない値は受け付けない', () => {
    expect(() => normalizeFromNoteOptions({ homeworkItem: 'a\nb' })).toThrow('1行')
    expect(() => normalizeFromNoteOptions({ due: '10/30' })).toThrow('期限')
    expect(() => normalizeFromNoteOptions({ assignee: '高橋' })).toThrow()
    expect(() => normalizeFromNoteOptions([1])).toThrow()
  })
})

describe('onboardingHandlers', () => {
  function setup(
    last: string | null,
    states: RuleFileStatus[]
  ): { handlers: Record<string, IpcHandler>; saveLastVersion: Mock } {
    const saveLastVersion = vi.fn()
    const handlers = onboardingHandlers({
      version: '0.2.0',
      getLastVersion: () => last,
      saveLastVersion,
      getUserName: () => '高橋',
      checkRuleFiles: async () => states
    })
    return { handlers, saveLastVersion }
  }

  it('案内が要らなければ今の版を覚え、案内を出すときは閉じるまで覚えない', async () => {
    const none = setup('0.1.0', [{ name: 'RULES.md', state: 'same' }])
    expect(await none.handlers[IPC.getOnboarding]()).toBeNull()
    expect(none.saveLastVersion).toHaveBeenCalledWith('0.2.0')

    const updated = setup('0.1.0', [{ name: 'RULES.md', state: 'older' }])
    expect(await updated.handlers[IPC.getOnboarding]()).toBe('rules-updated')
    expect(updated.saveLastVersion).not.toHaveBeenCalled()
    await updated.handlers[IPC.dismissOnboarding]()
    expect(updated.saveLastVersion).toHaveBeenCalledWith('0.2.0')
  })
})

describe('notes/ の下の md 以外のファイルを開く（noteFileHandlers）', () => {
  /** 一覧にあるファイルだけを返す偽物の TaskStore と、それを選ぶ偽物の FolderRegistry */
  function setup(openPathResult = ''): {
    shell: { openPath: Mock; showItemInFolder: Mock }
    readNoteFile: Mock
    handlers: Record<string, IpcHandler>
  } {
    const listed = new Set([
      'notes/案件A/見積書.pdf',
      'notes/案件A/工数表.xlsm',
      'notes/案件A/写真.png',
      'notes/道具.exe'
    ])
    const store = {
      noteFilePath: vi.fn(async (path: string) => {
        if (!listed.has(path)) throw new Error(`ファイルが見つかりません：${path}`)
        return `C:/tasks/${path}`
      }),
      readNoteFile: vi.fn(async (path: string) => {
        if (!listed.has(path)) throw new Error(`ファイルが見つかりません：${path}`)
        return new Uint8Array([1, 2, 3])
      })
    }
    const folders = {
      resolve: (key: unknown) => {
        if (typeof key !== 'string' || !key.startsWith('personal:')) {
          throw new Error('ファイルのキーが正しくありません')
        }
        return {
          store: store as never,
          folder: PERSONAL_FOLDER,
          path: key.slice('personal:'.length)
        }
      }
    }
    const shell = {
      openPath: vi.fn(async () => openPathResult),
      showItemInFolder: vi.fn()
    }
    return { shell, readNoteFile: store.readNoteFile, handlers: noteFileHandlers(folders, shell) }
  }

  it('開いてよい種類のファイルを、一覧から選んだパスで既定のアプリに渡す（マクロ付きの Office も）', async () => {
    const { shell, handlers } = setup()
    await handlers[IPC.openNoteFile]('personal:notes/案件A/見積書.pdf')
    await handlers[IPC.openNoteFile]('personal:notes/案件A/工数表.xlsm')
    expect(shell.openPath.mock.calls).toEqual([
      ['C:/tasks/notes/案件A/見積書.pdf'],
      ['C:/tasks/notes/案件A/工数表.xlsm']
    ])
  })

  it('実行できるファイルは開かない（フォルダで表示はできる）', async () => {
    const { shell, handlers } = setup()
    await expect(handlers[IPC.openNoteFile]('personal:notes/道具.exe')).rejects.toThrow(
      'mokkan からは開けない種類のファイルです'
    )
    expect(shell.openPath).not.toHaveBeenCalled()
    await handlers[IPC.revealNoteFile]('personal:notes/道具.exe')
    expect(shell.showItemInFolder).toHaveBeenCalledWith('C:/tasks/notes/道具.exe')
  })

  it('一覧にないファイル・キーの形でない値は、開きも表示もしない', async () => {
    const { shell, handlers } = setup()
    for (const key of [
      'personal:notes/ない.pdf',
      'personal:tickets/x.pdf',
      'C:/Windows/notepad.exe',
      null
    ]) {
      await expect(handlers[IPC.openNoteFile](key)).rejects.toThrow()
      await expect(handlers[IPC.revealNoteFile](key)).rejects.toThrow()
    }
    expect(shell.openPath).not.toHaveBeenCalled()
    expect(shell.showItemInFolder).not.toHaveBeenCalled()
  })

  it('既定のアプリで開けなかったら、その理由をエラーにする', async () => {
    const { handlers } = setup('関連付けられたアプリがありません')
    await expect(handlers[IPC.openNoteFile]('personal:notes/案件A/見積書.pdf')).rejects.toThrow(
      '関連付けられたアプリがありません'
    )
  })

  it('プレビュー用に、PDF と画像だけを上限つきで読む', async () => {
    const { readNoteFile, handlers } = setup()
    expect(await handlers[IPC.readNoteFile]('personal:notes/案件A/見積書.pdf')).toEqual(
      new Uint8Array([1, 2, 3])
    )
    await handlers[IPC.readNoteFile]('personal:notes/案件A/写真.png')
    expect(readNoteFile.mock.calls).toEqual([
      ['notes/案件A/見積書.pdf', PREVIEW_MAX_BYTES],
      ['notes/案件A/写真.png', PREVIEW_MAX_BYTES]
    ])
  })

  it('PDF・画像でないファイル・一覧にないファイルは、プレビュー用にも読まない', async () => {
    const { readNoteFile, handlers } = setup()
    for (const key of ['personal:notes/案件A/工数表.xlsm', 'personal:notes/道具.exe']) {
      await expect(handlers[IPC.readNoteFile](key)).rejects.toThrow(
        'プレビューできない種類のファイルです'
      )
    }
    expect(readNoteFile).not.toHaveBeenCalled()
    await expect(handlers[IPC.readNoteFile]('personal:notes/ない.pdf')).rejects.toThrow(
      'ファイルが見つかりません'
    )
    await expect(handlers[IPC.readNoteFile](null)).rejects.toThrow()
  })
})

describe('主の窓のページの移動（navigationAction）', () => {
  const page = 'file:///C:/mokkan/out/renderer/index.html'
  const withPdf = [
    page,
    'blob:file:///1234',
    `${PDF_VIEWER_ORIGIN}/index.html`,
    'blob:file:///1234'
  ]

  it('同じページの読み込み直しは通す', () => {
    expect(navigationAction(page, page, [page])).toBe('allow')
  })

  it('PDF を出しているときの http/https への移動（PDF の中のリンク）は、既定のブラウザで開く', () => {
    expect(navigationAction('https://example.com/', page, withPdf)).toBe('external')
    expect(navigationAction('http://example.com/a', page, withPdf)).toBe('external')
  })

  it('PDF を出していなければ http/https でも止める。PDF を出していても http/https 以外は止める', () => {
    expect(navigationAction('https://example.com/', page, [page])).toBe('block')
    for (const url of [
      'file:///C:/Windows/notepad.exe',
      'javascript:alert(1)',
      'blob:file:///1234'
    ]) {
      expect(navigationAction(url, page, withPdf), url).toBe('block')
    }
  })

  it('PDF ビューアの origin に似た別の URL では、PDF を出しているとみなさない', () => {
    const fake = [page, `${PDF_VIEWER_ORIGIN}.evil.example/index.html`]
    expect(navigationAction('https://example.com/', page, fake)).toBe('block')
  })
})
