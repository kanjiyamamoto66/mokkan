import { describe, expect, it } from 'vitest'
import { PERSONAL_FOLDER, asFolderId } from './folder'
import {
  applyFolderLook,
  archiveFolders,
  asFolderPrefs,
  asTeamFolders,
  createFolder,
  defaultFolderLabel,
  folderLabelError,
  folderLook,
  folderWarnings,
  labelWithKind,
  mergeTagColors,
  myNames,
  personalFolder,
  spreadHues,
  userNameError,
  type FolderInfo
} from './folders'
import { autoHue } from './tagColor'

const TEAM = asFolderId('t-0123abcd')

function info(patch: Partial<FolderInfo> = {}): FolderInfo {
  return {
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
    tagFile: { error: null, conflicts: [] },
    members: null,
    memberFile: { error: null, conflicts: [] },
    ...patch
  }
}

describe('フォルダの表示名と色', () => {
  it('表示名は空・長すぎる・制御文字を断る', () => {
    expect(folderLabelError('チームA')).toBeNull()
    expect(folderLabelError('')).toContain('空')
    expect(folderLabelError('あ'.repeat(40))).toBeNull()
    expect(folderLabelError('あ'.repeat(41))).toContain('40文字まで')
    expect(folderLabelError('a\tb')).toContain('制御文字')
  })

  it('既定の表示名はフォルダの名前（区切りは / と \\ の両方）。tasks なら1つ上のフォルダの名前', () => {
    expect(defaultFolderLabel('C:\\同期\\チームA\\')).toBe('チームA')
    expect(defaultFolderLabel('/home/me/team/')).toBe('team')
    expect(defaultFolderLabel('C:\\同期\\チームA\\tasks')).toBe('チームA')
    expect(defaultFolderLabel('/home/me/B社/Tasks/')).toBe('B社')
    // ドライブの直下の tasks は、そのまま
    expect(defaultFolderLabel('D:\\tasks')).toBe('tasks')
    expect(defaultFolderLabel('tasks')).toBe('tasks')
  })

  it('表示名に種類を添える。表示名にもう種類の言葉があれば添えない', () => {
    expect(labelWithKind('teamA', 'team')).toBe('teamA（チーム）')
    expect(labelWithKind('自分用', 'personal')).toBe('自分用（個人）')
    expect(labelWithKind('個人', 'personal')).toBe('個人')
    expect(labelWithKind('チームB', 'team')).toBe('チームB')
  })

  it('色を選んでいないフォルダの色は、前のフォルダと選んだ色から離す。選んだ色は変えない', () => {
    const looks = spreadHues([
      { hue: 210, hueChosen: false },
      { hue: 220, hueChosen: false },
      { hue: 200, hueChosen: true },
      { hue: 90, hueChosen: false }
    ])
    // 1つ目は選んだ色（200）に近いのでずらす。選んだ色はそのまま。離れているものはそのまま
    expect(looks[2]).toEqual({ hue: 200, hueChosen: true })
    expect(looks[3].hue).toBe(90)
    const gap = (a: number, b: number): number => Math.min(Math.abs(a - b), 360 - Math.abs(a - b))
    expect(gap(looks[0].hue, 200)).toBeGreaterThanOrEqual(40)
    expect(gap(looks[1].hue, 200)).toBeGreaterThanOrEqual(40)
    expect(gap(looks[0].hue, looks[1].hue)).toBeGreaterThanOrEqual(40)
    expect(gap(looks[1].hue, 90)).toBeGreaterThanOrEqual(40)
  })

  it('保存した表示名と色を使い、なければ既定（色は表示名から決める）', () => {
    expect(folderLook({ label: 'A社', hue: 30 }, 'tasks')).toEqual({
      label: 'A社',
      hue: 30,
      hueChosen: true
    })
    expect(folderLook({}, 'tasks')).toEqual({
      label: 'tasks',
      hue: autoHue('tasks'),
      hueChosen: false
    })
    expect(folderLook({ label: 'A社' }, 'tasks')).toMatchObject({ hue: autoHue('A社') })
  })

  it('変更は、書いていない項目をそのままにし、null の項目を既定に戻す', () => {
    const saved = { label: 'A社', hue: 30 }
    expect(applyFolderLook(saved, { label: 'B社' })).toEqual({ label: 'B社', hue: 30 })
    expect(applyFolderLook(saved, { hue: null })).toEqual({ label: 'A社' })
    expect(applyFolderLook(saved, { label: null, hue: 90 })).toEqual({ hue: 90 })
    expect(applyFolderLook({}, {})).toEqual({})
  })

  it('設定ファイルの値を確かめ、使えない値は捨てる', () => {
    expect(asFolderPrefs({ label: 'A', hue: 30, extra: 1 })).toEqual({ label: 'A', hue: 30 })
    expect(asFolderPrefs({ label: '', hue: 400 })).toEqual({})
    expect(asFolderPrefs('x')).toEqual({})
    expect(
      asTeamFolders([
        { path: 'E:/team', label: 'チーム', hue: 10 },
        { path: '' },
        { label: '場所なし' },
        'E:/文字だけ',
        { path: 'F:/team2', hue: 1.5 }
      ])
    ).toEqual([{ path: 'E:/team', label: 'チーム', hue: 10 }, { path: 'F:/team2' }])
    expect(asTeamFolders(null)).toEqual([])
  })
})

describe('フォルダごとの自分の名前', () => {
  it('名前は制御文字と長すぎるものを断る', () => {
    expect(userNameError('山田')).toBeNull()
    expect(userNameError('a\tb')).toContain('制御文字')
    expect(userNameError('あ'.repeat(101))).toContain('100文字まで')
  })

  it('設定ファイルのチームのフォルダの名前は、前後の空白を除き、空や使えない値は捨てる', () => {
    expect(
      asTeamFolders([
        { path: 'C:/a', userName: ' 山本 ' },
        { path: 'C:/b', userName: '' },
        { path: 'C:/c', userName: 'a\nb' },
        { path: 'C:/d', userName: 3 }
      ])
    ).toEqual([
      { path: 'C:/a', userName: '山本' },
      { path: 'C:/b' },
      { path: 'C:/c' },
      { path: 'C:/d' }
    ])
  })

  it('「自分」の絞り込みには、全体の名前とフォルダごとの名前を重ならずに使う', () => {
    const folders = [
      info(),
      info({ id: TEAM, kind: 'team', userName: '山本', ownUserName: '山本' })
    ]
    expect(myNames('山田', folders)).toEqual(['山田', '山本'])
    expect(myNames('', [info({ userName: '' })])).toEqual([])
  })
})

describe('チケットを作る先のフォルダ', () => {
  const TEAM2 = asFolderId('t-89abcdef')
  const folders = [
    info(),
    info({ id: TEAM, kind: 'team', label: 'A' }),
    info({ id: TEAM2, kind: 'team', label: 'B' })
  ]

  it('絞り込みで選んでいなければ個人のフォルダ、1つ選んでいればそのフォルダ', () => {
    expect(createFolder([], folders)).toBe(PERSONAL_FOLDER)
    expect(createFolder([TEAM2], folders)).toBe(TEAM2)
  })

  it('いくつか選んでいれば個人のフォルダを先に、なければ並びの先のもの', () => {
    expect(createFolder([TEAM2, PERSONAL_FOLDER], folders)).toBe(PERSONAL_FOLDER)
    expect(createFolder([TEAM2, TEAM], folders)).toBe(TEAM)
  })

  it('まとめてアーカイブは、絞り込みで選んでいるフォルダだけ。選んでいなければ個人のフォルダだけ', () => {
    expect(archiveFolders([], folders)).toEqual([PERSONAL_FOLDER])
    expect(archiveFolders([TEAM2, PERSONAL_FOLDER], folders)).toEqual([PERSONAL_FOLDER, TEAM2])
    const missing = [info(), info({ id: TEAM, kind: 'team', status: 'missing' })]
    // 選んだフォルダが使えなければ、ほかのフォルダには移さない
    expect(archiveFolders([TEAM], missing)).toEqual([])
  })

  it('使える状態でないフォルダや、もうないフォルダには作らない', () => {
    const missing = [info(), info({ id: TEAM, kind: 'team', status: 'missing' })]
    expect(createFolder([TEAM], missing)).toBe(PERSONAL_FOLDER)
    expect(createFolder([TEAM2], missing)).toBe(PERSONAL_FOLDER)
  })
})

describe('タグの色を合わせる', () => {
  it('個人のフォルダを優先し、なければチームのフォルダの並びの順', () => {
    expect(
      mergeTagColors([
        { kind: 'team', tagColors: { 仕事: 1, 共有: 2, 先: 3 } },
        { kind: 'personal', tagColors: { 仕事: 10 } },
        { kind: 'team', tagColors: { 共有: 20, 後: 4 } }
      ])
    ).toEqual({ 仕事: 10, 共有: 2, 先: 3, 後: 4 })
  })
})

describe('フォルダごとの警告', () => {
  it('チームのフォルダが見つからない・準備されていないときに出す（個人のフォルダは出さない）', () => {
    const warnings = folderWarnings([
      info({ status: 'missing' }),
      info({ id: TEAM, kind: 'team', label: 'チームA', tasksDir: 'E:/team', status: 'missing' }),
      info({ id: TEAM, kind: 'team', label: 'チームB', status: 'not-initialized' })
    ])
    expect(warnings.map((w) => w.kind)).toEqual(['folder', 'folder'])
    expect(warnings[0].message).toContain('「チームA」が見つかりません（E:/team）')
    expect(warnings[1].message).toContain('「準備する」')
  })

  it('TAGS.md の問題は、フォルダが2つ以上あるときだけフォルダの表示名を添える', () => {
    const tagFile = { error: 'TAGS.md を読めません', conflicts: ['TAGS (1).md'] }
    expect(folderWarnings([info({ tagFile })]).map((w) => w.message)).toEqual([
      'TAGS.md を読めません',
      expect.stringContaining('競合コピーがあります（TAGS (1).md）')
    ])
    const many = folderWarnings([
      info(),
      info({ id: TEAM, kind: 'team', label: 'チームA', tagFile })
    ])
    expect(many.map((w) => w.message)).toEqual([
      '「チームA」のTAGS.md を読めません',
      expect.stringContaining('「チームA」のタグの色のファイルの競合コピー')
    ])
  })

  it('個人のフォルダの情報を探す', () => {
    const team = info({ id: TEAM, kind: 'team' })
    expect(personalFolder([team, info()])?.id).toBe(PERSONAL_FOLDER)
    expect(personalFolder([team])).toBeNull()
  })
})
