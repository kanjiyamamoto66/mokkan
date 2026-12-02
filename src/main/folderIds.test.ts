import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { isFolderId } from '../shared/folder'
import { normalizeFolderPath, sameFolder, teamFolderId } from './folderIds'

describe('チームのフォルダの ID', () => {
  const base = join(process.cwd(), 'チームA')

  it('t- と16進8文字で、同じ場所なら同じ ID になる', () => {
    const id = teamFolderId(base)
    expect(id).toMatch(/^t-[0-9a-f]{8}$/)
    expect(isFolderId(id)).toBe(true)
    expect(teamFolderId(base + '/')).toBe(id)
    expect(teamFolderId(join(base, '..', 'チームA'))).toBe(id)
    expect(teamFolderId(join(process.cwd(), 'チームB'))).not.toBe(id)
  })

  it('Windows と Mac では大文字と小文字を区別しない', () => {
    expect(teamFolderId(base.toUpperCase(), 'win32')).toBe(teamFolderId(base, 'win32'))
    expect(sameFolder(base.toUpperCase(), base, 'darwin')).toBe(true)
    expect(sameFolder(base.toUpperCase(), base, 'linux')).toBe(base.toUpperCase() === base)
    expect(normalizeFolderPath(base + '/', 'linux')).toBe(base)
  })
})
