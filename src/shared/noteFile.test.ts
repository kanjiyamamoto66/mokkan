import { describe, expect, it } from 'vitest'
import { asFolderId, fileKey, PERSONAL_FOLDER, type FolderId } from './folder'
import {
  canOpenNoteFile,
  compareNoteFiles,
  extensionOf,
  formatFileSize,
  isListedNoteFileName,
  isNoteFileKey,
  findLinkedNoteFile,
  noteFileIndex,
  noteFileKind,
  noteFileLinkTarget,
  noteFileMatchKey,
  previewTypeOf,
  type NoteFile
} from './noteFile'

describe('findLinkedNoteFile（本文の資料へのリンクの行き先）', () => {
  const TEAM = asFolderId('t-0123abcd')
  const file = (folderId: FolderId, fileName: string): NoteFile => ({
    fileName,
    folderId,
    key: fileKey(folderId, fileName),
    folder: '',
    name: fileName.slice(fileName.lastIndexOf('/') + 1),
    size: 1,
    modified: 0
  })
  const files = [
    file(PERSONAL_FOLDER, 'notes/案件A/見積書.pdf'),
    file(TEAM, 'notes/案件A/工数表.xlsx'),
    file(TEAM, 'notes/案件A/見積書.pdf'),
    file(PERSONAL_FOLDER, 'notes/案件A/SCAN0001.PDF'),
    file(PERSONAL_FOLDER, `notes/${'ガイド.pdf'.normalize('NFD')}`)
  ]
  const note = 'notes/案件A/20261101-0900-abcd_定例.md'

  it('リンクを書いたファイルと同じ mokkan のフォルダの資料だけを選ぶ（ほかのフォルダの同じパスは選ばない）', () => {
    const personal = noteFileIndex(files, PERSONAL_FOLDER, true)
    const team = noteFileIndex(files, TEAM, true)
    expect(findLinkedNoteFile(personal, note, '見積書.pdf')?.file?.key).toBe(
      fileKey(PERSONAL_FOLDER, 'notes/案件A/見積書.pdf')
    )
    expect(findLinkedNoteFile(team, note, '見積書.pdf')?.file?.key).toBe(
      fileKey(TEAM, 'notes/案件A/見積書.pdf')
    )
    // チームのフォルダにしかない資料は、個人のフォルダのノートからは見つからない
    expect(findLinkedNoteFile(personal, note, '工数表.xlsx')).toEqual({
      name: '工数表.xlsx',
      file: null
    })
  })

  it('大文字・小文字だけが違うリンク先は、大文字・小文字を区別しない OS（Windows・Mac）では同じファイル', () => {
    expect(
      findLinkedNoteFile(noteFileIndex(files, PERSONAL_FOLDER, true), note, 'scan0001.pdf')?.file
        ?.fileName
    ).toBe('notes/案件A/SCAN0001.PDF')
    expect(
      findLinkedNoteFile(noteFileIndex(files, PERSONAL_FOLDER, false), note, 'scan0001.pdf')
    ).toEqual({ name: 'scan0001.pdf', file: null })
  })

  it('濁点の形（NFD と NFC）が違っても同じファイル。資料へのリンクでなければ null', () => {
    const index = noteFileIndex(files, PERSONAL_FOLDER, false)
    expect(findLinkedNoteFile(index, note, '../ガイド.pdf')?.file?.name).toBe(
      'ガイド.pdf'.normalize('NFD')
    )
    expect(findLinkedNoteFile(index, note, 'https://example.com/a.pdf')).toBeNull()
    expect(findLinkedNoteFile(index, note, 'ほか.md')).toBeNull()
  })

  it('noteFileMatchKey は NFC にそろえ、ignoreCase なら小文字にもそろえる', () => {
    expect(noteFileMatchKey('notes/ガイド.PDF'.normalize('NFD'), true)).toBe(
      'notes/ガイド.pdf'.normalize('NFC')
    )
    expect(noteFileMatchKey('notes/A.PDF', false)).toBe('notes/A.PDF')
  })
})

describe('noteFileLinkTarget（本文のリンク先が notes/ の下の資料か）', () => {
  const note = 'notes/案件A/定例/20261101-0900-abcd_定例.md'

  it('同じフォルダ・ほかのフォルダ・notes/ の直下の資料を、notes/ からのパスにする', () => {
    expect(noteFileLinkTarget(note, '見積書.pdf')).toBe('notes/案件A/定例/見積書.pdf')
    expect(noteFileLinkTarget(note, './資料/図.png')).toBe('notes/案件A/定例/資料/図.png')
    expect(noteFileLinkTarget(note, '../工数表.xlsx')).toBe('notes/案件A/工数表.xlsx')
    expect(noteFileLinkTarget(note, '../../共通/手順.docx')).toBe('notes/共通/手順.docx')
    expect(noteFileLinkTarget('notes/メモ.md', '写真.jpg')).toBe('notes/写真.jpg')
  })

  it('チケット（tickets/・archive/）からのリンクも読む', () => {
    expect(noteFileLinkTarget('20261101-0900-abcd.md', '../notes/案件A/見積書.pdf')).toBe(
      'notes/案件A/見積書.pdf'
    )
    expect(noteFileLinkTarget('archive/20261101-0900-abcd.md', '../notes/見積書.pdf')).toBe(
      'notes/見積書.pdf'
    )
  })

  it('空白・括弧・%・# のある名前は、% の書き方を戻し、# から後ろを除く。濁点は NFC にそろえる', () => {
    expect(noteFileLinkTarget(note, '見積書%20v2.pdf')).toBe('notes/案件A/定例/見積書 v2.pdf')
    expect(noteFileLinkTarget(note, '見積書 (改).pdf')).toBe('notes/案件A/定例/見積書 (改).pdf')
    expect(noteFileLinkTarget(note, '第%231回.pdf')).toBe('notes/案件A/定例/第#1回.pdf')
    expect(noteFileLinkTarget(note, '手順.pdf#page=2')).toBe('notes/案件A/定例/手順.pdf')
    expect(noteFileLinkTarget(note, 'ガイド.pdf'.normalize('NFD'))).toBe(
      'notes/案件A/定例/ガイド.pdf'.normalize('NFC')
    )
  })

  it('notes/ の外・tasks/ の外・URL・絶対パス・md・一覧に出さない名前・隠しフォルダの中は null', () => {
    for (const href of [
      '../../../tickets/添付.pdf',
      '../../../../外.pdf',
      '../../../../../../../../etc/passwd',
      'https://example.com/a.pdf',
      'file:///C:/a.pdf',
      '/notes/a.pdf',
      'C:/a.pdf',
      'ほか.md',
      '20261101-0900-abcd_定例.md',
      '.隠し.pdf',
      '~$見積書.docx',
      '作業中.tmp',
      'desktop.ini',
      '.obsidian/workspace.json',
      '資料',
      '資料/',
      '../',
      '',
      '#見出し'
    ]) {
      expect(noteFileLinkTarget(note, href), href).toBeNull()
    }
  })
})

describe('previewTypeOf（右の欄でプレビューするか）', () => {
  it('PDF と画像は、blob に付ける種類を返す。大文字の拡張子も', () => {
    expect(previewTypeOf('見積書.pdf')).toBe('application/pdf')
    expect(previewTypeOf('写真.JPG')).toBe('image/jpeg')
    expect(previewTypeOf('図.png')).toBe('image/png')
    expect(previewTypeOf('図.svg')).toBe('image/svg+xml')
    expect(previewTypeOf('図.webp')).toBe('image/webp')
  })

  it('ほかの種類・拡張子のないファイルはプレビューしない', () => {
    for (const name of [
      'a.docx',
      'a.html',
      'a.htm',
      'a.txt',
      'a.exe',
      'a.zip',
      'a.heic',
      'README',
      '.pdf'
    ]) {
      expect(previewTypeOf(name), name).toBeNull()
    }
  })
})

describe('isListedNoteFileName（ファイルの欄に出すか）', () => {
  it('md 以外のふつうのファイルは出す', () => {
    for (const name of [
      '見積書.pdf',
      '工数表.xlsx',
      'ホワイトボード.JPG',
      'README',
      'a.b.c.docx'
    ]) {
      expect(isListedNoteFileName(name), name).toBe(true)
    }
  })

  it('ノート（md）は出さない', () => {
    expect(isListedNoteFileName('20261019-1400-m3k8_A社定例.md')).toBe(false)
    expect(isListedNoteFileName('メモ.md')).toBe(false)
  })

  it('隠しファイル・Office の作業中の印・一時ファイル・OS のファイルは出さない', () => {
    for (const name of [
      '.DS_Store',
      '.~lock.工数表.xlsx#',
      '~$見積書.docx',
      '資料.tmp',
      '~WRL0001.TMP',
      '動画.mp4.crdownload',
      '大きい.zip.part',
      'x.partial',
      'desktop.ini',
      'Desktop.ini',
      'Thumbs.db',
      'Icon\r',
      ''
    ]) {
      expect(isListedNoteFileName(name), JSON.stringify(name)).toBe(false)
    }
  })
})

describe('canOpenNoteFile（既定のアプリで開いてよいか）', () => {
  it('PDF・画像・Office（マクロ付きも）・文字・動画と音声は開く。大文字の拡張子も', () => {
    for (const name of [
      'a.pdf',
      'a.PDF',
      'a.png',
      'a.jpeg',
      'a.docx',
      'a.xlsm',
      'a.pptm',
      'a.odt',
      'a.csv',
      'a.txt',
      'a.mp4',
      'a.m4a'
    ]) {
      expect(canOpenNoteFile(name), name).toBe(true)
    }
  })

  it('実行できるファイル・ショートカット・スクリプトを書ける svg・その場に展開される zip・拡張子のないファイルは開かない', () => {
    for (const name of [
      'a.svg',
      'a.SVG',
      'a.zip',
      'a.exe',
      'a.bat',
      'a.cmd',
      'a.com',
      'a.scr',
      'a.ps1',
      'a.vbs',
      'a.js',
      'a.wsf',
      'a.msi',
      'a.lnk',
      'a.url',
      'a.hta',
      'a.reg',
      'a.sh',
      'a.command',
      'a.desktop',
      'a.html',
      'a.pdf.exe',
      'README',
      '.pdf'
    ]) {
      expect(canOpenNoteFile(name), name).toBe(false)
    }
  })
})

describe('isNoteFileKey', () => {
  it('notes/ の下の md でないファイルのキーだけ', () => {
    expect(isNoteFileKey('personal:notes/見積書.pdf')).toBe(true)
    expect(isNoteFileKey('t-0123abcd:notes/案件A/写真.png')).toBe(true)
    expect(isNoteFileKey('personal:notes/案件A/x.md')).toBe(false)
    expect(isNoteFileKey('personal:x.md')).toBe(false)
    expect(isNoteFileKey('personal:archive/x.md')).toBe(false)
    expect(isNoteFileKey('notes/見積書.pdf')).toBe(false)
  })
})

describe('extensionOf・noteFileKind', () => {
  it('最後の . の後ろを小文字で返す。. で始まるだけの名前と拡張子のない名前は空', () => {
    expect(extensionOf('見積書.v2.PDF')).toBe('pdf')
    expect(extensionOf('README')).toBe('')
    expect(extensionOf('.pdf')).toBe('')
  })

  it('拡張子で種類を分ける', () => {
    expect(noteFileKind('a.pdf')).toBe('pdf')
    expect(noteFileKind('a.JPG')).toBe('image')
    expect(noteFileKind('a.docx')).toBe('document')
    expect(noteFileKind('a.csv')).toBe('spreadsheet')
    expect(noteFileKind('a.pptx')).toBe('presentation')
    expect(noteFileKind('a.txt')).toBe('text')
    expect(noteFileKind('a.zip')).toBe('archive')
    expect(noteFileKind('a.mov')).toBe('video')
    expect(noteFileKind('a.mp3')).toBe('audio')
    expect(noteFileKind('a.exe')).toBe('other')
    expect(noteFileKind('README')).toBe('other')
  })
})

describe('formatFileSize', () => {
  it('B・KB・MB・GB で、10 未満は小数点以下1桁', () => {
    expect(formatFileSize(0)).toBe('0 B')
    expect(formatFileSize(900)).toBe('900 B')
    expect(formatFileSize(1024)).toBe('1 KB')
    expect(formatFileSize(1536)).toBe('1.5 KB')
    expect(formatFileSize(320 * 1024)).toBe('320 KB')
    expect(formatFileSize(2.1 * 1024 * 1024)).toBe('2.1 MB')
    expect(formatFileSize(1.3 * 1024 ** 3)).toBe('1.3 GB')
  })
})

describe('compareNoteFiles', () => {
  const file = (name: string, modified: number): NoteFile => ({
    fileName: `notes/${name}`,
    folderId: PERSONAL_FOLDER,
    key: fileKey(PERSONAL_FOLDER, `notes/${name}`),
    folder: '',
    name,
    size: 1,
    modified
  })

  it('更新日時の新しい順、同じなら名前の順', () => {
    const files = [file('b.pdf', 1), file('c.pdf', 2), file('a.pdf', 1)]
    expect(files.sort(compareNoteFiles).map((f) => f.name)).toEqual(['c.pdf', 'a.pdf', 'b.pdf'])
  })
})
