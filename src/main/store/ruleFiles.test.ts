import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { SKILL_NAMES, skillPath } from '../../shared/ruleFiles'
import { folderPaths } from './folderPaths'
import { RULE_FILES, RuleFiles, SAMPLE_TEMPLATES, ruleFileState, ruleHash } from './ruleFiles'
import ruleHistory from './ruleHistory.json'

const template = readFileSync(join(__dirname, '../../../templates/TEMPLATE.md'), 'utf8')

describe('RuleFiles', () => {
  let tasksDir: string

  beforeEach(() => {
    tasksDir = mkdtempSync(join(tmpdir(), 'mokkan-rules-'))
  })

  afterEach(() => {
    rmSync(tasksDir, { recursive: true, force: true })
  })

  function rules(trash?: (path: string) => Promise<void>, ready = true): RuleFiles {
    return new RuleFiles(folderPaths(tasksDir), { isReady: () => ready, trash })
  }

  /** ごみ箱の偽物（移したパスを覚えて、ファイルを消す） */
  function fakeTrash(): { trashed: string[]; trash: (path: string) => Promise<void> } {
    const trashed: string[] = []
    return {
      trashed,
      trash: async (path) => {
        trashed.push(path)
        rmSync(path)
      }
    }
  }

  it('原本と同じか・違うか・ないかを調べる（改行が CRLF になっただけなら同じとみなす）', async () => {
    writeFileSync(join(tasksDir, 'RULES.md'), '古いルール\n')
    writeFileSync(join(tasksDir, 'TEMPLATE.md'), template.replace(/\n/g, '\r\n'))
    expect(await rules().checkRuleFiles()).toEqual([
      { name: 'RULES.md', state: 'different', sample: false },
      { name: 'TEMPLATE.md', state: 'same', sample: false },
      { name: 'NOTE_TEMPLATE.md', state: 'missing', sample: false },
      { name: 'CLAUDE.md', state: 'missing', sample: false },
      { name: 'AGENTS.md', state: 'missing', sample: false },
      ...SKILL_NAMES.map((name) => ({ name: skillPath(name), state: 'missing', sample: false })),
      ...SAMPLE_TEMPLATES.map(({ name }) => ({ name, state: 'missing', sample: true }))
    ])
  })

  it('ないものは置き、違うものはごみ箱に移してから原本にする', async () => {
    writeFileSync(join(tasksDir, 'RULES.md'), '古いルール\n')
    writeFileSync(join(tasksDir, 'TEMPLATE.md'), '自分で直したテンプレート\n')
    const { trashed, trash } = fakeTrash()
    const result = await rules(trash).updateRuleFiles(['RULES.md', 'CLAUDE.md', 'AGENTS.md'])
    expect(trashed).toEqual([join(tasksDir, 'RULES.md')])
    expect(result.map((r) => [r.name, r.state])).toEqual([
      ['RULES.md', 'same'],
      ['TEMPLATE.md', 'different'], // 選ばなかったものは変えない
      ['NOTE_TEMPLATE.md', 'missing'],
      ['CLAUDE.md', 'same'],
      ['AGENTS.md', 'same'],
      // RULES.md を選んだので、skill も一緒に置く
      ...SKILL_NAMES.map((name) => [skillPath(name), 'same']),
      ...SAMPLE_TEMPLATES.map(({ name }) => [name, 'missing'])
    ])
    expect(readFileSync(join(tasksDir, 'TEMPLATE.md'), 'utf8')).toBe('自分で直したテンプレート\n')
    expect(readFileSync(join(tasksDir, 'CLAUDE.md'), 'utf8')).toBe(
      readFileSync(join(__dirname, '../../../templates/AI_GUIDE.md'), 'utf8')
    )
  })

  it('skill を1つ選んでも、RULES.md とほかの skill を一緒に原本にする', async () => {
    const skill = skillPath('mokkan-tidying-tickets')
    mkdirSync(join(tasksDir, '.claude', 'skills', 'mokkan-tidying-tickets'), { recursive: true })
    writeFileSync(join(tasksDir, ...skill.split('/')), '自分で直した手順\n')
    writeFileSync(join(tasksDir, 'RULES.md'), '古いルール\n')
    const { trashed, trash } = fakeTrash()
    const result = await rules(trash).updateRuleFiles([
      skillPath('mokkan-creating-tasks-from-notes')
    ])
    expect(trashed.sort()).toEqual(
      [join(tasksDir, 'RULES.md'), join(tasksDir, ...skill.split('/'))].sort()
    )
    const states = new Map(result.map((r) => [r.name, r.state]))
    expect(states.get('RULES.md')).toBe('same')
    for (const name of SKILL_NAMES) expect(states.get(skillPath(name))).toBe('same')
    expect(states.get('CLAUDE.md')).toBe('missing') // まとまりの外は選んだものだけ
  })

  it('ごみ箱に移してから置くまでに同じ名前のファイルが現れたら、分かる文で知らせる', async () => {
    writeFileSync(join(tasksDir, 'RULES.md'), '古いルール\n')
    const files = rules(async (path) => {
      rmSync(path)
      writeFileSync(path, '同期で現れたファイル\n')
    })
    await expect(files.updateRuleFiles(['RULES.md'])).rejects.toThrow(
      'RULES.md を置けませんでした。同じ名前のファイルが外部で作られたので、もう一度確かめてください（元のファイルはごみ箱にあります）'
    )
  })

  it('ルールのファイル以外の名前は受け付けない', async () => {
    const files = rules()
    await expect(files.updateRuleFiles(['../secret.md'])).rejects.toThrow(
      'ルールのファイルではありません'
    )
    await expect(files.updateRuleFiles(['RULES.md'])).resolves.toBeDefined() // ないものは置ける
  })

  it('ごみ箱がなければ、違うものは差し替えない。フォルダが使える状態でなければ何もしない', async () => {
    writeFileSync(join(tasksDir, 'RULES.md'), '古いルール\n')
    await expect(rules().updateRuleFiles(['RULES.md'])).rejects.toThrow('ごみ箱が使えない')
    await expect(rules(undefined, false).updateRuleFiles(['CLAUDE.md'])).rejects.toThrow(
      '使える状態ではありません'
    )
    expect(readFileSync(join(tasksDir, 'RULES.md'), 'utf8')).toBe('古いルール\n')
  })

  describe('テンプレート', () => {
    it('既定のテンプレートは、フォルダになければ同梱の原本を使う', async () => {
      const files = rules()
      expect(await files.ticketTemplate()).toBe(template)
      writeFileSync(join(tasksDir, 'TEMPLATE.md'), '---\nid:\ncreated:\n---\n\n# 自分の\n')
      expect(await files.ticketTemplate()).toBe('---\nid:\ncreated:\n---\n\n# 自分の\n')
    })

    it('一覧にある名前だけを読み、id と created を入れる', async () => {
      mkdirSync(join(tasksDir, 'templates', 'tickets'), { recursive: true })
      writeFileSync(join(tasksDir, 'templates', 'tickets', '調査.md'), '---\ntags: [調査]\n---\n')
      writeFileSync(join(tasksDir, 'templates', 'tickets', 'メモ.txt'), 'md でない')
      const files = rules()
      expect(await files.listTemplates()).toEqual({ tickets: ['調査'], notes: [] })
      const chosen = await files.chosenTemplate('ticket', '調査')
      // ない行は RULES.md の並び順の位置に足す
      expect(chosen.fill('20261130-0900-abcd', '2026-11-30')).toBe(
        '---\nid: 20261130-0900-abcd\ntags: [調査]\ncreated: 2026-11-30\n---\n'
      )
      await expect(files.chosenTemplate('ticket', '../TEMPLATE')).rejects.toThrow('見つかりません')
      await expect(files.chosenTemplate('note', '調査')).rejects.toThrow('見つかりません')
    })
  })
})

describe('ruleFileState（前の版の原本か）', () => {
  it('原本と同じなら same、前の版の原本なら older、どれとも違えば different（改行は LF に揃える）', () => {
    const past = [ruleHash('前の版\n')]
    expect(ruleFileState('今の版\r\n', '今の版\n', past)).toBe('same')
    expect(ruleFileState('前の版\r\n', '今の版\n', past)).toBe('older')
    expect(ruleFileState('手で直した\n', '今の版\n', past)).toBe('different')
    expect(ruleFileState('前の版\n', '今の版\n', [])).toBe('different')
  })

  it('前の版の原本の一覧（ruleHistory.json）は、ルールのファイルの名前ごとのハッシュ値で、今の原本を含まない', () => {
    const names = RULE_FILES.map((f) => f.name)
    for (const [name, hashes] of Object.entries(ruleHistory as Record<string, string[]>)) {
      expect(names).toContain(name)
      const original = RULE_FILES.find((f) => f.name === name)!.content
      for (const hash of hashes) {
        expect(hash).toMatch(/^[0-9a-f]{64}$/)
        expect(hash).not.toBe(ruleHash(original))
      }
    }
  })
})
