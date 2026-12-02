import { describe, expect, it } from 'vitest'
import {
  PERSONAL_FOLDER,
  asFolderId,
  assertFolderPath,
  fileKey,
  isFileKey,
  isFolderId,
  parseFileKey,
  splitFileKey
} from './folder'
import { relativeLinkPath, resolveLinkPath, tasksPathOf } from './links'
import { notePromptText } from './help'

describe('フォルダの ID', () => {
  it('個人のフォルダは personal、チームのフォルダは t- と16進の8文字', () => {
    expect(PERSONAL_FOLDER).toBe('personal')
    expect(isFolderId('personal')).toBe(true)
    expect(isFolderId('t-0123abcd')).toBe(true)
  })

  it.each(['', 'Personal', 'team', 't-0123ABCD', 't-0123abc', 't-0123abcde', 'personal:', 'a:b'])(
    '%o はフォルダの ID ではない',
    (value) => {
      expect(isFolderId(value)).toBe(false)
      expect(() => asFolderId(value)).toThrow('フォルダの ID の形ではありません')
    }
  )
})

describe('ファイルのキー', () => {
  it.each([
    'x.md',
    '20261130-1200-abcd_見積書を送る.md',
    'archive/20261130-1200-abcd.md',
    'notes/案件A/定例/20261130-1200-abcd_A社 定例.md',
    // Mac・Linux ではファイル名に : を使える。区切りは最初の : だけ
    'notes/12:00 の会議.md'
  ])('組み立てて分けると元に戻る（%s）', (path) => {
    for (const folder of [PERSONAL_FOLDER, asFolderId('t-0123abcd')]) {
      const key = fileKey(folder, path)
      expect(isFileKey(key)).toBe(true)
      expect(splitFileKey(key)).toEqual({ folder, path })
    }
  })

  it('キーはフォルダの ID と : とパス', () => {
    expect(fileKey(PERSONAL_FOLDER, 'notes/案件A/x.md')).toBe('personal:notes/案件A/x.md')
  })

  it('フォルダの ID の形でない・パスが空なら作らない', () => {
    expect(() => fileKey('team' as never, 'x.md')).toThrow('フォルダの ID の形ではありません')
    expect(() => fileKey(PERSONAL_FOLDER, '')).toThrow('パスが空です')
  })

  it.each(['x.md', 'notes/a.md', 'personal', 'personal:', 'Personal:x.md', 'team:x.md', ':x.md'])(
    '%o はキーではない',
    (value) => {
      expect(isFileKey(value)).toBe(false)
      expect(parseFileKey(value)).toBeNull()
      expect(() => splitFileKey(value as never)).toThrow('ファイルのキーの形ではありません')
    }
  )
})

describe('フォルダの ID をファイルに書かない', () => {
  const key = fileKey(PERSONAL_FOLDER, 'notes/案件A/x.md')

  it('フォルダの中のパスは通す', () => {
    expect(() => assertFolderPath('notes/案件A/x.md')).not.toThrow()
    expect(() => assertFolderPath('archive/x.md')).not.toThrow()
    expect(() => assertFolderPath('notes/12:00 の会議.md')).not.toThrow()
  })

  it('リンクの相対パスの計算にキーを渡すと止める', () => {
    expect(() => relativeLinkPath(key, 'x.md')).toThrow('キーが渡されました')
    expect(() => relativeLinkPath('x.md', key)).toThrow('キーが渡されました')
    expect(() => resolveLinkPath(key, '../tickets/x.md')).toThrow('キーが渡されました')
    expect(() => tasksPathOf(key)).toThrow('キーが渡されました')
  })

  it('AI に頼む文にキーを渡すと止める', () => {
    expect(() => notePromptText(key)).toThrow('キーが渡されました')
    expect(notePromptText('notes/案件A/x.md')).toContain('notes/案件A/x.md から')
  })
})
