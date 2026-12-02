// ルールのファイル（RULES.md・テンプレート・AI への案内・skill）とテンプレートの見本を置く・確かめる・更新する。
// 新規作成に使うテンプレートの一覧と読み込みも受け持つ。フォルダごとに持つ（中身は持たず、呼ばれるたびに読む）

import { createHash } from 'node:crypto'
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { RuleFileStatus, TemplateKind, TemplateList } from '../../shared/api'
import { NOTE_FIELD_ORDER, setFields } from '../../shared/frontmatter'
import { COMMON_FOLDER } from '../../shared/note'
import { SKILL_NAMES, skillPath, withRuleBundle } from '../../shared/ruleFiles'
import { fillTemplate, isTicketFileName, splitFrontmatter } from '../../shared/ticket'
import bundledRules from '../../../templates/RULES.md?raw'
import bundledTemplate from '../../../templates/TEMPLATE.md?raw'
import bundledNoteTemplate from '../../../templates/NOTE_TEMPLATE.md?raw'
import bundledAiGuide from '../../../templates/AI_GUIDE.md?raw'
import sampleMeeting from '../../../templates/samples/notes/meeting.md?raw'
import sampleHowto from '../../../templates/samples/notes/howto.md?raw'
import sampleReference from '../../../templates/samples/notes/reference.md?raw'
import sampleExplanation from '../../../templates/samples/notes/explanation.md?raw'
import sampleIndex from '../../../templates/samples/notes/index.md?raw'
import skillTasksFromNote from '../../../templates/skills/mokkan-creating-tasks-from-notes/SKILL.md?raw'
import skillIngestKnowledge from '../../../templates/skills/mokkan-ingesting-knowledge/SKILL.md?raw'
import skillReviewKnowledge from '../../../templates/skills/mokkan-reviewing-knowledge/SKILL.md?raw'
import skillProjectIndex from '../../../templates/skills/mokkan-writing-project-indexes/SKILL.md?raw'
import skillTidyTickets from '../../../templates/skills/mokkan-tidying-tickets/SKILL.md?raw'
import skillPlanningDays from '../../../templates/skills/mokkan-planning-days/SKILL.md?raw'
import { isErrno } from './files'
import type { FolderPaths } from './folderPaths'
import ruleHistory from './ruleHistory.json'

/** skill（AI の作業の手順）の原本。名前は SKILL_NAMES と同じ順 */
const BUNDLED_SKILLS: Record<(typeof SKILL_NAMES)[number], string> = {
  'mokkan-creating-tasks-from-notes': skillTasksFromNote,
  'mokkan-ingesting-knowledge': skillIngestKnowledge,
  'mokkan-reviewing-knowledge': skillReviewKnowledge,
  'mokkan-writing-project-indexes': skillProjectIndex,
  'mokkan-tidying-tickets': skillTidyTickets,
  'mokkan-planning-days': skillPlanningDays
}

/**
 * tasks/ に置くルールのファイルと、その原本（名前は tasks/ からのパス）
 * CLAUDE.md（Claude Code が読む）と AGENTS.md（ほかの多くの AI ツールが読む）は、同じ原本（AI_GUIDE.md）から作る
 * skill は `.claude/skills/<名前>/SKILL.md`（Claude Code と Cursor が読む）。RULES.md と一緒に更新する（withRuleBundle）
 */
export const RULE_FILES: ReadonlyArray<{ name: string; content: string }> = [
  { name: 'RULES.md', content: bundledRules },
  { name: 'TEMPLATE.md', content: bundledTemplate },
  { name: 'NOTE_TEMPLATE.md', content: bundledNoteTemplate },
  { name: 'CLAUDE.md', content: bundledAiGuide },
  { name: 'AGENTS.md', content: bundledAiGuide },
  ...SKILL_NAMES.map((name) => ({ name: skillPath(name), content: BUNDLED_SKILLS[name] }))
]

/**
 * リリースした前の版の原本のハッシュ値（ルールのファイルの名前ごと。今の原本と同じものは入っていない）
 * scripts/make-rule-history.mjs がリリースのタグから作る（npm run rule-history）
 */
const PAST_RULE_HASHES: Readonly<Record<string, readonly string[]>> = ruleHistory

/** 同期やエディタの設定で改行が CRLF になっただけのものは、同じとみなす */
function normalizeNewlines(text: string): string {
  return text.replace(/\r\n/g, '\n')
}

/** 改行を LF に揃えた中身のハッシュ値（scripts/make-rule-history.mjs と同じ） */
export function ruleHash(text: string): string {
  return createHash('sha256').update(normalizeNewlines(text), 'utf8').digest('hex')
}

/**
 * ルールのファイルの中身が、原本と比べてどうか
 * どれとも違うものは、手で直したか、新しい版の mokkan で更新したもの（チームのフォルダでは、メンバーの版が違うことがある）
 * @param past リリースした前の版の原本のハッシュ値
 */
export function ruleFileState(
  current: string,
  original: string,
  past: readonly string[]
): 'same' | 'older' | 'different' {
  const text = normalizeNewlines(current)
  if (text === original) return 'same'
  return past.includes(ruleHash(text)) ? 'older' : 'different'
}

/** テンプレートを置くフォルダ（tasks/ の中）と、その中の種類ごとのフォルダ */
export const TEMPLATES_DIR = 'templates'
const TEMPLATE_SUBDIRS: Record<TemplateKind, string> = { ticket: 'tickets', note: 'notes' }

/**
 * アプリが置くテンプレートの見本（tasks/ からのパス）。ないときだけ置き、すでにあるファイルには触れない
 * 手で直しても「原本と違う」にはしない（自分の使い方に合わせて直してもらうものなので）
 */
export const SAMPLE_TEMPLATES: ReadonlyArray<{ name: string; content: string }> = [
  { name: `${TEMPLATES_DIR}/notes/議事メモ.md`, content: sampleMeeting },
  { name: `${TEMPLATES_DIR}/notes/手順.md`, content: sampleHowto },
  { name: `${TEMPLATES_DIR}/notes/参照.md`, content: sampleReference },
  { name: `${TEMPLATES_DIR}/notes/解説.md`, content: sampleExplanation },
  { name: `${TEMPLATES_DIR}/notes/入口.md`, content: sampleIndex }
]

/** テンプレートの名前（ファイル名から .md を除いたもの）として読むファイルか */
function templateNameOf(fileName: string): string | null {
  return isTicketFileName(fileName) ? fileName.slice(0, -'.md'.length) : null
}

/** 新規作成に使うテンプレート。id と created を入れた中身を返す */
export interface ChosenTemplate {
  fill: (id: string, created: string) => string
}

export interface RuleFilesDeps {
  /** フォルダが使える状態か（更新の前に確かめる） */
  isReady: () => boolean
  /** ファイルを OS のごみ箱に移す（原本と違うファイルを差し替えるときに使う） */
  trash?: (path: string) => Promise<void>
}

export class RuleFiles {
  constructor(
    private readonly paths: FolderPaths,
    private readonly deps: RuleFilesDeps
  ) {}

  /**
   * tickets/ と notes/共通/ を作り、ルールのファイル（RULE_FILES）とテンプレートの見本（SAMPLE_TEMPLATES）が
   * なければ原本を置く（既存のファイルには触れない）
   */
  async initFolder(): Promise<void> {
    await mkdir(this.paths.tickets, { recursive: true })
    await mkdir(join(this.paths.notes, COMMON_FOLDER), { recursive: true })
    for (const { name, content } of [...RULE_FILES, ...SAMPLE_TEMPLATES]) {
      const path = this.pathOf(name)
      await mkdir(dirname(path), { recursive: true })
      try {
        await writeFile(path, content, { flag: 'wx' })
      } catch (error) {
        if (!isErrno(error, 'EEXIST')) throw error
      }
    }
  }

  /**
   * ルールのファイルが、このアプリの原本と同じか・前の版の原本かを調べる（ruleFileState）
   * テンプレートの見本は、あるかないかだけを調べる（あれば中身を問わず same）
   */
  async checkRuleFiles(): Promise<RuleFileStatus[]> {
    const files = [
      ...RULE_FILES.map((f) => ({ ...f, sample: false })),
      ...SAMPLE_TEMPLATES.map((f) => ({ ...f, sample: true }))
    ]
    return Promise.all(
      files.map(async ({ name, content, sample }): Promise<RuleFileStatus> => {
        try {
          const current = await readFile(this.pathOf(name), 'utf8')
          const state = sample
            ? 'same'
            : ruleFileState(current, content, PAST_RULE_HASHES[name] ?? [])
          return { name, state, sample }
        } catch (error) {
          if (isErrno(error, 'ENOENT')) return { name, state: 'missing', sample }
          throw error
        }
      })
    )
  }

  /**
   * 指定したルールのファイルを原本にする。ないものは置き、違うもの（前の版のものも）は今のファイルを OS のごみ箱に移してから置く
   * テンプレートの見本は、ないときだけ置く。RULES.md か skill を選んだら、RULES.md と skill をすべて一緒に更新する
   * @param names RULE_FILES・SAMPLE_TEMPLATES の名前。それ以外は受け付けない
   */
  async updateRuleFiles(names: string[]): Promise<RuleFileStatus[]> {
    if (!this.deps.isReady()) throw new Error('tasks フォルダが使える状態ではありません')
    const known = [...RULE_FILES, ...SAMPLE_TEMPLATES]
    const expanded = withRuleBundle(
      names,
      known.map((f) => f.name)
    )
    const targets = expanded.map((name) => {
      const file = known.find((f) => f.name === name)
      if (!file) throw new Error(`ルールのファイルではありません：${name}`)
      return file
    })
    const statuses = await this.checkRuleFiles()
    for (const { name, content } of targets) {
      const state = statuses.find((s) => s.name === name)?.state
      if (state === 'same') continue
      const path = this.pathOf(name)
      await mkdir(dirname(path), { recursive: true })
      const replaced = state === 'different' || state === 'older'
      if (replaced) {
        const trash = this.deps.trash
        if (!trash) throw new Error('ごみ箱が使えないので差し替えられません')
        await trash(path)
      }
      try {
        await writeFile(path, content, { flag: 'wx' })
      } catch (error) {
        if (!isErrno(error, 'EEXIST')) throw error
        // ごみ箱に移してから置くまでの間に、同期などで同じ名前のファイルが現れた
        throw new Error(
          `${name} を置けませんでした。同じ名前のファイルが外部で作られたので、もう一度確かめてください` +
            (replaced ? '（元のファイルはごみ箱にあります）' : ''),
          { cause: error }
        )
      }
    }
    return this.checkRuleFiles()
  }

  /** tasks/templates/ のテンプレートの名前を読む（フォルダがなければ空） */
  async listTemplates(): Promise<TemplateList> {
    const [tickets, notes] = await Promise.all([
      this.listTemplateNames('ticket'),
      this.listTemplateNames('note')
    ])
    return { tickets, notes }
  }

  private async listTemplateNames(kind: TemplateKind): Promise<string[]> {
    try {
      const entries = await readdir(join(this.paths.root, TEMPLATES_DIR, TEMPLATE_SUBDIRS[kind]), {
        withFileTypes: true
      })
      return entries
        .filter((e) => e.isFile())
        .map((e) => templateNameOf(e.name))
        .filter((n): n is string => n !== null)
        .sort((a, b) => a.localeCompare(b, 'ja'))
    } catch (error) {
      if (isErrno(error, 'ENOENT')) return []
      throw error
    }
  }

  /**
   * 新規作成に使うテンプレートを読み、id と created を入れる関数を返す
   * 既定（TEMPLATE.md・NOTE_TEMPLATE.md）は `id:` `created:` の行がなければエラーにする（RULES.md の決まり）。
   * tasks/templates/ のテンプレートは、行がなければ足す
   * @param name tasks/templates/ のテンプレートの名前。null なら既定。一覧にない名前は受け付けない
   */
  async chosenTemplate(kind: TemplateKind, name: string | null): Promise<ChosenTemplate> {
    if (name === null) {
      const template = kind === 'ticket' ? await this.ticketTemplate() : await this.noteTemplate()
      const label = kind === 'ticket' ? 'TEMPLATE.md' : 'NOTE_TEMPLATE.md'
      return { fill: (id, created) => fillTemplate(template, id, created, label) }
    }
    // 画面から来た名前でパスを作らないよう、フォルダにあるテンプレートの名前と同じものだけを使う
    if (!(await this.listTemplateNames(kind)).includes(name)) {
      throw new Error(`テンプレート「${name}」が見つかりません`)
    }
    const text = await readFile(
      join(this.paths.root, TEMPLATES_DIR, TEMPLATE_SUBDIRS[kind], `${name}.md`),
      'utf8'
    )
    if (!splitFrontmatter(text)) {
      throw new Error(
        `テンプレート「${name}」に frontmatter（先頭の --- で囲んだ部分）がありません`
      )
    }
    const order = kind === 'note' ? NOTE_FIELD_ORDER : undefined
    return { fill: (id, created) => setFields(text, { id, created }, order) }
  }

  /** チケットの既定のテンプレート（TEMPLATE.md）。なければ同梱の原本 */
  ticketTemplate(): Promise<string> {
    return this.readTemplateFile('TEMPLATE.md', bundledTemplate)
  }

  /** ノートの既定のテンプレート（NOTE_TEMPLATE.md）。なければ同梱の原本 */
  noteTemplate(): Promise<string> {
    return this.readTemplateFile('NOTE_TEMPLATE.md', bundledNoteTemplate)
  }

  /** フォルダのテンプレートを読む。なければ同梱の原本を使う */
  private async readTemplateFile(name: string, bundled: string): Promise<string> {
    try {
      return await readFile(join(this.paths.root, name), 'utf8')
    } catch (error) {
      if (isErrno(error, 'ENOENT')) return bundled
      throw error
    }
  }

  /** ルールのファイルの名前（tasks/ からのパス。区切りは `/`）から、絶対パスを作る */
  private pathOf(name: string): string {
    return join(this.paths.root, ...name.split('/'))
  }
}
