import { describe, expect, it } from 'vitest'
import { personalKey } from './testing'
import {
  backlinksOf,
  referencesTo,
  bodyFileLinks,
  bodyRefs,
  lintFiles,
  LINT_REQUEST,
  lintToMarkdown,
  replaceLinkDestination,
  type LintEntry
} from './lint'
import { PERSONAL_FOLDER } from './folder'
import { parseNote } from './note'
import { noteFileIndex, type NoteFileIndex } from './noteFile'
import { parseTicket } from './ticket'

const TODAY = '2026-11-10'

function ticket(
  fileName: string,
  body = '',
  id = fileName.replace(/^archive\//, '').slice(0, 18)
): LintEntry {
  const text = `---\nid: ${id}\nstatus: todo\ncreated: 2026-11-01\n---\n\n# ${fileName}\n${body}`
  return { file: parseTicket(fileName, text), text }
}

function note(
  key: string,
  {
    type = 'record',
    reviewed = '',
    body = ''
  }: { type?: string; reviewed?: string; body?: string } = {}
): LintEntry {
  const id = key.slice(key.lastIndexOf('/') + 1, key.lastIndexOf('/') + 19)
  const text = `---\nid: ${id}\ntype: ${type}\ndate:\nreviewed: ${reviewed}\ntags: []\nauthor:\ncreated: 2026-11-01\n---\n\n# ${key}\n${body}`
  return { file: parseNote(key, text), text }
}

const kinds = (items: { kind: string; fileName: string | null }[]): string[] =>
  items.map((i) => `${i.kind}:${i.fileName ?? ''}`)

describe('bodyRefs', () => {
  it('md のリンクと文字の ID を、ファイルの行で返す（frontmatter の行も数える）', () => {
    const text = [
      '---',
      'id: 20261101-0900-aaaa',
      '---',
      '',
      '# タイトル',
      '- [見積](../tickets/20261101-0900-bbbb_見積.md) の続き',
      '- 20261101-0900-cccc を見る',
      '',
      '`20261101-0900-dddd` はコード',
      '',
      '```',
      '20261101-0900-eeee',
      '```',
      '',
      '[参照]: ../notes/20261101-0900-ffff.md'
    ].join('\n')
    expect(bodyRefs(text)).toEqual([
      { id: '20261101-0900-bbbb', href: '../tickets/20261101-0900-bbbb_見積.md', line: 6 },
      { id: '20261101-0900-cccc', href: null, line: 7 },
      { id: '20261101-0900-ffff', href: '../notes/20261101-0900-ffff.md', line: 15 }
    ])
  })

  it('リンクの文字の ID は、リンク先と別に数えない', () => {
    expect(bodyRefs('→ [20261101-0900-bbbb](../tickets/20261101-0900-bbbb.md)')).toEqual([
      { id: '20261101-0900-bbbb', href: '../tickets/20261101-0900-bbbb.md', line: 1 }
    ])
  })
})

describe('bodyFileLinks', () => {
  it('ID のない md のリンク・参照の定義・画像の埋め込みのリンク先を、ファイルの行で返す（コードの中は除く）', () => {
    const text = [
      '---',
      'id: 20261101-0900-aaaa',
      '---',
      '',
      '# タイトル',
      '- [見積書](見積書.pdf) と ![図](資料/図.png)',
      '- [ノート](../tickets/20261101-0900-bbbb_見積.md) は ID のリンク',
      '- [サイト](https://example.com/a.pdf)',
      '`[コード](コード.pdf)`',
      '',
      '```',
      '[ブロック](ブロック.pdf)',
      '```',
      '',
      '[参照]: <工数表 (改).xlsx>'
    ].join('\n')
    expect(bodyFileLinks(text)).toEqual([
      { href: '見積書.pdf', line: 6 },
      { href: '資料/図.png', line: 6 },
      { href: 'https://example.com/a.pdf', line: 8 },
      { href: '工数表 (改).xlsx', line: 15 }
    ])
  })
})

describe('lintFiles：資料へのリンク', () => {
  const paths = ['notes/案件A/見積書.pdf', 'notes/案件A/資料/図.png', 'notes/写真.jpg']
  /** 個人のフォルダの資料の索引（ignoreCase は Windows・Mac なら true） */
  const indexOf = (list: string[], ignoreCase = true): NoteFileIndex =>
    noteFileIndex(
      list.map((fileName) => ({
        fileName,
        folderId: PERSONAL_FOLDER,
        key: personalKey(fileName),
        folder: '',
        name: fileName.slice(fileName.lastIndexOf('/') + 1),
        size: 1,
        modified: 0
      })),
      PERSONAL_FOLDER,
      ignoreCase
    )
  const files = indexOf(paths)

  it('notes/ の下の資料へのリンクと画像の埋め込みで、ファイルがないものを切れたリンクに出す', () => {
    const items = lintFiles(
      [
        note('notes/案件A/20261101-0900-n001_定例.md', {
          body: [
            '[見積書](見積書.pdf) と ![図](資料/図.png) はある',
            '[旧版](見積書_v1.pdf) と ![消えた図](資料/消えた.png) はない',
            '[旧版](見積書_v1.pdf) は同じリンク先なので1つだけ',
            '[写真](../写真.jpg) はある',
            '[サイト](https://example.com/a.pdf)・[外](../../../外.pdf)・[チケットの添付](../../tickets/添付.pdf) は見ない',
            '[隠し](.隠し.pdf)・[作業中](~$見積書.docx)・[フォルダ](資料) は見ない',
            '`[コード](コード.pdf)`'
          ].join('\n')
        })
      ],
      TODAY,
      files
    ).filter((i) => i.kind === 'broken-link')
    expect(items.map((i) => [i.kind, i.detail, i.line, i.href])).toEqual([
      ['broken-link', 'リンク先 見積書_v1.pdf が見つかりません', 13, '見積書_v1.pdf'],
      ['broken-link', 'リンク先 資料/消えた.png が見つかりません', 13, '資料/消えた.png']
    ])
  })

  it('チケットの本文のリンク（../notes/…）も見る。archive/ は見ない', () => {
    const items = lintFiles(
      [
        ticket(
          '20261101-0900-t001.md',
          '[見積書](../notes/案件A/見積書.pdf)・[ない](../notes/ない.pdf)'
        ),
        ticket('archive/20261101-0900-t002.md', '[ない](../notes/ない.pdf)')
      ],
      TODAY,
      files
    )
    expect(items.map((i) => [i.fileName, i.detail])).toEqual([
      ['20261101-0900-t001.md', 'リンク先 ../notes/ない.pdf が見つかりません']
    ])
  })

  it('% の書き方・空白・濁点の形（NFD）が違っても、同じファイルなら切れていない', () => {
    const items = lintFiles(
      [
        note('notes/20261101-0900-n001_メモ.md', {
          body: [
            '[a](<案件A/見積書.pdf>)',
            '[b](%E6%A1%88%E4%BB%B6A/%E8%A6%8B%E7%A9%8D%E6%9B%B8.pdf)',
            `[c](${'ガイド.pdf'.normalize('NFD')})`
          ].join('\n')
        })
      ],
      TODAY,
      indexOf([...paths, 'notes/ガイド.pdf'.normalize('NFC')])
    )
    expect(items).toEqual([])
  })

  it('大文字・小文字だけが違うリンクは、Windows・Mac では切れていない。Linux では切れたリンク', () => {
    const entries = [
      note('notes/案件A/20261101-0900-n001_定例.md', { body: '[スキャン](SCAN0001.pdf)' })
    ]
    const broken = (ignoreCase: boolean): string[] =>
      lintFiles(entries, TODAY, indexOf(['notes/案件A/SCAN0001.PDF'], ignoreCase))
        .filter((i) => i.kind === 'broken-link')
        .map((i) => i.detail)
    expect(broken(true)).toEqual([])
    expect(broken(false)).toEqual(['リンク先 SCAN0001.pdf が見つかりません'])
  })

  it('資料の一覧を渡さなければ、資料へのリンクは見ない', () => {
    const items = lintFiles(
      [note('notes/20261101-0900-n001_メモ.md', { body: '[ない](ない.pdf)' })],
      TODAY
    ).filter((i) => i.kind === 'broken-link')
    expect(items).toEqual([])
  })
})

describe('lintFiles：リンク', () => {
  it('切れたリンクと、見つからない ID', () => {
    const items = lintFiles(
      [
        note('notes/20261101-0900-n001_メモ.md', {
          body: '[消えた](../tickets/20261101-0900-gone.md)\n20261101-0900-nope も'
        })
      ],
      TODAY
    )
    expect(items.map((i) => [i.kind, i.detail, i.line])).toEqual([
      [
        'broken-link',
        'リンク先 ../tickets/20261101-0900-gone.md の 20261101-0900-gone が見つかりません',
        12
      ],
      ['broken-link', '20261101-0900-nope が見つかりません', 13]
    ])
  })

  it('ファイル名に # があるチケットへのリンクは、書き換えたものも # のままのものも、切れても・ずれてもいない', () => {
    const items = lintFiles(
      [
        note('notes/20261101-0900-n001_メモ.md', {
          body: [
            '[書き換えた](<../tickets/20261101-0900-t001_%2312 の対応.md>)',
            '[そのまま](<../tickets/20261101-0900-t001_#12 の対応.md>)'
          ].join('\n')
        }),
        ticket('20261101-0900-t001_#12 の対応.md')
      ],
      TODAY
    ).filter((i) => i.kind === 'broken-link' || i.kind === 'shifted-link')
    expect(items).toEqual([])
  })

  it('移したノート・名前を変えたチケット・アーカイブしたチケットへのリンクは、ずれたリンク', () => {
    const items = lintFiles(
      [
        note('notes/A社/20261101-0900-n001_定例.md', {
          body: [
            '[手順](20261101-0900-n002_手順.md)',
            '[見積](../../tickets/20261101-0900-t001.md)',
            '[完了](../../tickets/20261101-0900-t002_完了.md)',
            '[正しい](../../tickets/20261101-0900-t003_正しい.md)'
          ].join('\n')
        }),
        note('notes/共通/20261101-0900-n002_手順.md'),
        ticket('20261101-0900-t001_見積.md'),
        ticket('archive/20261101-0900-t002_完了.md'),
        ticket('20261101-0900-t003_正しい.md')
      ],
      TODAY
    ).filter((i) => i.kind === 'shifted-link')
    expect(items.map((i) => [i.detail, i.href])).toEqual([
      [
        '20261101-0900-n002_手順.md → ../共通/20261101-0900-n002_手順.md',
        '20261101-0900-n002_手順.md'
      ],
      [
        '../../tickets/20261101-0900-t001.md → ../../tickets/20261101-0900-t001_見積.md',
        '../../tickets/20261101-0900-t001.md'
      ],
      [
        '../../tickets/20261101-0900-t002_完了.md → ../../archive/20261101-0900-t002_完了.md',
        '../../tickets/20261101-0900-t002_完了.md'
      ]
    ])
  })

  it('%・<…>・# を含むリンク先も、指すファイルが同じならずれていない', () => {
    const items = lintFiles(
      [
        ticket(
          '20261101-0900-t001.md',
          '[a](<20261101-0900-t002_見積 (改).md>) [b](20261101-0900-t002_%E8%A6%8B%E7%A9%8D%20(%E6%94%B9).md#x)'
        ),
        ticket('20261101-0900-t002_見積 (改).md')
      ],
      TODAY
    )
    expect(items).toEqual([])
  })

  it('ファイル名の濁点の形（NFC と NFD）が違うだけなら、ずれていない', () => {
    const nfd = '20261101-0900-t002_見積をだす.md'.normalize('NFD')
    const items = lintFiles(
      [ticket('20261101-0900-t001.md', '[a](20261101-0900-t002_見積をだす.md)'), ticket(nfd)],
      TODAY
    )
    expect(items).toEqual([])
  })

  it('アーカイブのファイルのリンクは見ない', () => {
    expect(
      lintFiles([ticket('archive/20261101-0900-t001.md', '20261101-0900-gone')], TODAY)
    ).toEqual([])
  })
})

describe('lintFiles：知識と入口', () => {
  it('入口がないプロジェクト（共通/ と直下は除く）', () => {
    const items = lintFiles(
      [
        note('notes/A社/20261101-0900-n001.md'),
        note('notes/B社/20261101-0900-n002.md', { type: 'index' }),
        note('notes/共通/20261101-0900-n003.md'),
        note('notes/20261101-0900-n004.md')
      ],
      TODAY
    )
    expect(items.map((i) => [i.kind, i.title])).toEqual([['no-index', 'A社']])
  })

  it('入口から外れた知識：プロジェクトは入口から、共通/ はどこかからリンクされているか', () => {
    const items = lintFiles(
      [
        note('notes/A社/20261101-0900-ix01.md', {
          type: 'index',
          body: '- [載っている](20261101-0900-kn01.md)'
        }),
        note('notes/A社/20261101-0900-kn01.md', { type: 'knowledge', reviewed: TODAY }),
        note('notes/A社/定例/20261101-0900-kn02.md', { type: 'knowledge', reviewed: TODAY }),
        note('notes/A社/20261101-0900-mt01.md', { body: '20261101-0900-kn02 を見る' }),
        note('notes/共通/20261101-0900-kn03.md', { type: 'knowledge', reviewed: TODAY }),
        note('notes/共通/20261101-0900-kn04.md', { type: 'knowledge', reviewed: TODAY }),
        ticket('20261101-0900-t001.md', '20261101-0900-kn03'),
        note('notes/B社/20261101-0900-kn05.md', { type: 'knowledge', reviewed: TODAY })
      ],
      TODAY
    )
    expect(kinds(items)).toEqual([
      'no-index:',
      'orphan:notes/A社/定例/20261101-0900-kn02.md',
      'orphan:notes/共通/20261101-0900-kn04.md'
    ])
  })

  it('見直していない知識（日がない・180日より前）。記録のノートは見ない', () => {
    const items = lintFiles(
      [
        note('notes/共通/20261101-0900-kn01.md', { type: 'knowledge' }),
        note('notes/共通/20261101-0900-kn02.md', { type: 'knowledge', reviewed: '2026-05-13' }),
        note('notes/共通/20261101-0900-kn03.md', { type: 'knowledge', reviewed: '2026-05-14' }),
        note('notes/共通/20261101-0900-mt01.md', {
          body: '20261101-0900-kn01 20261101-0900-kn02 20261101-0900-kn03'
        })
      ],
      TODAY
    )
    expect(items.map((i) => [i.kind, i.detail])).toEqual([
      ['unreviewed', '見直した日がありません'],
      ['unreviewed', '最後に見直した日 2026-05-13（181日前）']
    ])
  })

  it('確かめていない記述と、長すぎる知識', () => {
    const items = lintFiles(
      [
        note('notes/共通/20261101-0900-kn01.md', {
          type: 'knowledge',
          reviewed: TODAY,
          body: ['- 値は 10（要確認：版が変わった）', '- 色は青（未確認）'].join('\n')
        }),
        note('notes/共通/20261101-0900-kn02.md', {
          type: 'knowledge',
          reviewed: TODAY,
          // 見出しの行（30文字ほど）と合わせて 3000 文字以下
          body: 'あ'.repeat(2960) + ' \n \n'
        }),
        note('notes/共通/20261101-0900-kn03.md', {
          type: 'knowledge',
          reviewed: TODAY,
          body: 'あ'.repeat(3001)
        }),
        note('notes/共通/20261101-0900-mt01.md', {
          body: '20261101-0900-kn01 20261101-0900-kn02 20261101-0900-kn03（要確認）'
        })
      ],
      TODAY
    )
    expect(items.map((i) => [i.kind, i.fileName, i.detail, i.line])).toEqual([
      [
        'unverified',
        'notes/共通/20261101-0900-kn01.md',
        '2 か所（最初：- 値は 10（要確認：版が変わった））',
        12
      ],
      // 見出しの行 `#notes/共通/20261101-0900-kn03.md`（31文字）も数える
      ['too-long', 'notes/共通/20261101-0900-kn03.md', '本文 3032 文字', null]
    ])
  })
})

describe('backlinksOf', () => {
  it('本文のリンクと ID で指しているファイル。自分と parent・source は含めない', () => {
    const target = note('notes/20261101-0900-n001_手順.md', {
      body: '自分 20261101-0900-n001'
    })
    const parentOnly = {
      ...ticket('20261101-0900-t002.md'),
      text: '---\nid: 20261101-0900-t002\nsource: 20261101-0900-n001\n---\n\n# 元\n'
    }
    expect(
      backlinksOf('notes/20261101-0900-n001_手順.md', [
        target,
        ticket('20261101-0900-t001.md', '[手順](../notes/20261101-0900-n001_手順.md)'),
        ticket('archive/20261101-0900-t003.md', '20261101-0900-n001 で'),
        parentOnly
      ])
    ).toEqual([
      { key: personalKey('20261101-0900-t001.md'), title: '20261101-0900-t001.md' },
      {
        key: personalKey('archive/20261101-0900-t003.md'),
        title: 'archive/20261101-0900-t003.md'
      }
    ])
  })

  it('ほかのフォルダからは、本文に ID を書いているファイルを探す（コードの中は除く）', () => {
    expect(
      referencesTo(
        ['20261101-0900-n001'],
        [
          ticket('20261101-0900-t005.md', 'チームの資料は 20261101-0900-n001 を見る'),
          ticket('20261101-0900-t006.md', '`20261101-0900-n001`'),
          ticket('20261101-0900-t007.md', '関係ない')
        ]
      ).map((b) => b.key)
    ).toEqual([personalKey('20261101-0900-t005.md')])
    expect(referencesTo([], [ticket('a.md', '20261101-0900-n001')])).toEqual([])
  })
})

describe('replaceLinkDestination', () => {
  const head = '---\nid: x\nnote: "[a](old.md)"\n---\n\n'

  it('そのリンク先だけを書き換え、ほかは1文字も変えない（frontmatter も）', () => {
    const text = `${head}- [a](old.md "題") と [b](other.md)\r\n- [a2](old.md#x)\n- \`[c](old.md)\`\n`
    expect(replaceLinkDestination(text, 'old.md', '../共通/new.md')).toBe(
      `${head}- [a](../共通/new.md "題") と [b](other.md)\r\n- [a2](old.md#x)\n- \`[c](old.md)\`\n`
    )
    expect(replaceLinkDestination(text, 'old.md#x', '../共通/new.md')).toBe(
      `${head}- [a](old.md "題") と [b](other.md)\r\n- [a2](../共通/new.md#x)\n- \`[c](old.md)\`\n`
    )
  })

  it('同じリンク先が2つあれば両方。空白や括弧は <…> で囲む。<…> のリンク先も書き換える', () => {
    const text = `${head}[x](<a b.md>) [y](<a b.md>) [z\\]](a.md)\n`
    expect(replaceLinkDestination(text, 'a b.md', 'c (d).md')).toBe(
      `${head}[x](<c (d).md>) [y](<c (d).md>) [z\\]](a.md)\n`
    )
    expect(replaceLinkDestination(text, 'a.md', 'b.md')).toBe(
      `${head}[x](<a b.md>) [y](<a b.md>) [z\\]](b.md)\n`
    )
  })

  it('ファイル名の # は書き換えて書く。# をそのまま書いた古いリンクには、見出しの後ろを付けない', () => {
    const old = '../tickets/20261201-1000-abcd_#12 の対応.md'
    const text = `${head}- [a](<${old}>)
`
    expect(
      replaceLinkDestination(text, old, '../../tickets/20261201-1000-abcd_#12 の対応.md')
    ).toBe(
      `${head}- [a](<../../tickets/20261201-1000-abcd_%2312 の対応.md>)
`
    )
  })

  it('参照の形のリンクや、ないリンク先は書き換えない', () => {
    const text = `${head}[a][r]\n\n[r]: old.md\n`
    expect(replaceLinkDestination(text, 'old.md', 'new.md')).toBeNull()
    expect(replaceLinkDestination(text, 'none.md', 'new.md')).toBeNull()
  })
})

describe('lintToMarkdown', () => {
  it('種類ごとの見出しと、tasks/ からのリンク', () => {
    const md = lintToMarkdown(
      [
        {
          kind: 'broken-link',
          fileName: 'notes/A社/20261101-0900-n001_定 例.md',
          key: personalKey('notes/A社/20261101-0900-n001_定 例.md'),
          title: '定例[1]',
          detail: '20261101-0900-gone が見つかりません',
          line: 12,
          href: null
        },
        {
          kind: 'no-index',
          fileName: null,
          key: null,
          title: 'B社',
          detail: 'なし',
          line: null,
          href: null
        },
        {
          kind: 'shifted-link',
          fileName: 'archive/20261101-0900-t001.md',
          key: personalKey('archive/20261101-0900-t001.md'),
          title: '見積',
          detail: 'a → b',
          line: null,
          href: 'a'
        }
      ],
      TODAY
    )
    expect(md).toContain(`# ノートの点検（2026-11-10）\n\n${LINT_REQUEST}\n\n## `)
    expect(md).toContain(
      '## 切れたリンク\n\nリンク先の ID のチケット・ノートか、リンク先の資料（notes/ の下の md 以外のファイル）がありません\n\n- [定例\\[1\\]](<notes/A社/20261101-0900-n001_定 例.md>)（12行目）：20261101-0900-gone が見つかりません\n'
    )
    expect(md).toContain('- [見積](archive/20261101-0900-t001.md)：a → b')
    expect(md).toContain('- `notes/B社/`：なし')
    expect(md.indexOf('ずれたリンク')).toBeLessThan(md.indexOf('入口がない'))
  })

  it('何もなければそう書く', () => {
    expect(lintToMarkdown([], TODAY)).toBe(
      '# ノートの点検（2026-11-10）\n\n見つかったものはありません。\n'
    )
  })
})
