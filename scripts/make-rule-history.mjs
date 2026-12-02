// リリースした版のルールのファイルの原本のハッシュ値を、src/main/store/ruleHistory.json に書く（npm run rule-history）
//
// 設定の「ルールのファイル」は、tasks/ のファイルがこの一覧のどれかと同じなら「古い版」として更新を勧め、
// どれとも違えば「手で直したか、新しい版の mokkan で更新したもの」として勧めない（チームのフォルダで、
// 古い版の mokkan が新しい原本を古い原本に戻さないように）。
//
// 一覧はリリースのタグ（v*。package.json の version まで）から作る。今の原本（templates/）と同じ中身は入れない
// （今の原本とは直接比べるので。リリースのタグを付ける前と後で、一覧が変わらないように）。
//   node scripts/make-rule-history.mjs                 書き直す
//   node scripts/make-rule-history.mjs --check         一覧が古くないかを確かめる（release.yml で使う）
//   node scripts/make-rule-history.mjs --repo <場所>   タグを別のクローンから読む
// ルールのファイルの原本を変えたら、その PR で書き直す（変える前の原本が、リリースした版のものなら一覧に入る）。
// 書き直し忘れは、release.yml の --check で止める。

import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const outPath = join(root, 'src', 'main', 'store', 'ruleHistory.json')

const args = process.argv.slice(2)
const check = args.includes('--check')
const repoIndex = args.indexOf('--repo')
const repo = repoIndex >= 0 ? resolve(args[repoIndex + 1] ?? '') : root

const git = (...a) =>
  execFileSync('git', ['-C', repo, ...a], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })

/** 原本（templates/ の中のパス）から、tasks/ に置くときの名前（RULE_FILES の名前）。ルールのファイルでなければ空 */
function ruleNamesOf(source) {
  if (source === 'templates/AI_GUIDE.md') return ['CLAUDE.md', 'AGENTS.md']
  const skill = /^templates\/skills\/([^/]+)\/SKILL\.md$/.exec(source)
  if (skill) return [`.claude/skills/${skill[1]}/SKILL.md`]
  if (/^templates\/[^/]+\.md$/.test(source)) return [source.slice('templates/'.length)]
  return []
}

/** 比べるときと同じく、改行を LF に揃えてからハッシュ値を取る（src/main/store/ruleFiles.ts の ruleHash） */
const hashOf = (text) =>
  createHash('sha256').update(text.replace(/\r\n/g, '\n'), 'utf8').digest('hex')

const parseVersion = (tag) => tag.slice(1).split('.').map(Number)
const compareVersions = (a, b) => {
  const [x, y] = [parseVersion(a), parseVersion(b)]
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0)
  }
  return 0
}

const current = `v${JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version}`
const tags = git('tag', '--list', 'v*')
  .split('\n')
  .map((t) => t.trim())
  .filter((t) => /^v\d+\.\d+\.\d+$/.test(t) && compareVersions(t, current) <= 0)
  .sort(compareVersions)

/** 今の原本（このリポジトリの templates/）のハッシュ値。これと同じ中身は一覧に入れない */
function currentHash(source) {
  try {
    return hashOf(readFileSync(join(root, ...source.split('/')), 'utf8'))
  } catch {
    return null
  }
}

/** @type {Record<string, string[]>} */
const files = {}
for (const tag of tags) {
  const sources = git('ls-tree', '-r', '--name-only', tag, '--', 'templates').split('\n')
  for (const source of sources) {
    const names = ruleNamesOf(source)
    if (names.length === 0) continue
    const hash = hashOf(git('show', `${tag}:${source}`))
    if (hash === currentHash(source)) continue
    for (const name of names) {
      files[name] ??= []
      if (!files[name].includes(hash)) files[name].push(hash)
    }
  }
}
const sortedFiles = Object.fromEntries(
  Object.keys(files)
    .sort()
    .map((k) => [k, files[k]])
)
const history = sortedFiles

if (check) {
  const saved = JSON.parse(readFileSync(outPath, 'utf8'))
  if (JSON.stringify(saved) !== JSON.stringify(history)) {
    console.error(
      `src/main/store/ruleHistory.json がリリースのタグ（${tags.join('・') || 'なし'}）と合いません。npm run rule-history で書き直してください`
    )
    process.exit(1)
  }
  console.log(`ruleHistory.json はリリースのタグ（${tags.join('・')}）と合っています`)
} else {
  writeFileSync(outPath, JSON.stringify(history, null, 2) + '\n')
  const count = Object.values(files).reduce((n, h) => n + h.length, 0)
  console.log(`書きました：src/main/store/ruleHistory.json（${tags.join('・')}。${count} 件）`)
}
