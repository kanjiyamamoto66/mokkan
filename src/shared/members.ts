// メンバーの一覧（tasks/MEMBERS.md）。担当者・作成者の名前のゆれ（「高橋」「高橋さん」など）を防ぐため、
// 置いてあるフォルダでは、名前の候補を一覧の名前にし、一覧にない担当者を警告する。
// アプリは MEMBERS.md を作らず、書き換えもしない（人か AI が書く。ルールのファイルにも入れない）

import { parse } from 'yaml'
import type { FileKey } from './folder'
import { splitFrontmatter, type Ticket, type TicketWarning } from './ticket'

/** メンバーの一覧を書くファイル（tasks/ 直下） */
export const MEMBERS_FILE = 'MEMBERS.md'

/** 同期サービスの競合コピー（`MEMBERS (1).md` など）か */
export function isMembersConflictFileName(name: string): boolean {
  return name !== MEMBERS_FILE && /^MEMBERS[ _(-].*\.md$/i.test(name)
}

/**
 * MEMBERS.md からメンバーの名前を読む（書いた順。前後の空白を除き、重なりは1つにする）。書き換えは一切しない
 * 名前が1つもなければ null（一覧を使わない）。読めない・形が違うときは error に理由を入れる
 */
export function parseMembers(text: string): { members: string[] | null; error: string | null } {
  const split = splitFrontmatter(text)
  if (!split) return { members: null, error: `${MEMBERS_FILE} に frontmatter がありません` }
  let data: unknown
  try {
    data = parse(split.frontmatter)
  } catch (error) {
    return {
      members: null,
      error: `${MEMBERS_FILE} を読めません：${(error as Error).message.split('\n')[0]}`
    }
  }
  const raw = (data as Record<string, unknown> | null)?.members
  if (raw === null || raw === undefined) return { members: null, error: null }
  if (!Array.isArray(raw)) {
    return {
      members: null,
      error: `${MEMBERS_FILE} の members が名前のリスト（members: [高橋, 山本]）になっていません`
    }
  }
  const members: string[] = []
  const bad: string[] = []
  for (const value of raw) {
    const name = typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''
    // 担当者は「,」で区切るので、「,」のある名前は担当者に書けない
    if (name === '' || name.includes(',')) {
      bad.push(JSON.stringify(value))
      continue
    }
    if (!members.includes(name)) members.push(name)
  }
  return {
    members: members.length > 0 ? members : null,
    error:
      bad.length > 0
        ? `${MEMBERS_FILE} の members に、名前として読めないものがあります（${bad.join('・')}）`
        : null
  }
}

/**
 * 担当者と作成者の入力の候補。メンバーの一覧があればその名前だけ（名前のゆれを防ぐ）、なければこれまでに入力された名前
 * @param members そのフォルダのメンバーの一覧。なければ null
 * @param used これまでに入力された名前
 */
export function nameCandidates(
  members: readonly string[] | null,
  used: Iterable<string>
): string[] {
  if (members) return [...members]
  return [...new Set(used)].filter((n) => n !== '').sort((a, b) => a.localeCompare(b, 'ja'))
}

/**
 * メンバーの一覧にない担当者の警告（一覧があるフォルダだけ）。名前ごとに1つにまとめる
 * 見るのは完了していない・アーカイブしていないチケットの担当者だけ（作成者や完了したものは、前にいたメンバーの名前で
 * 警告が出続けないように見ない）
 * @param members フォルダの ID ごとのメンバーの一覧（ないフォルダは入れない）
 * @param labels フォルダの表示名（フォルダが2つ以上のときに、どのフォルダかを添える）。なければ添えない
 */
export function memberWarnings(
  tickets: readonly Ticket[],
  members: ReadonlyMap<string, readonly string[]>,
  labels?: ReadonlyMap<string, string>
): TicketWarning[] {
  const unknown = new Map<string, { folder: string; name: string; keys: FileKey[] }>()
  for (const t of tickets) {
    if (t.status === 'done' || t.archived) continue
    const folder = t.folderId
    const list = members.get(folder)
    if (!list) continue
    for (const name of t.assignee) {
      if (list.includes(name)) continue
      const id = `${folder}\n${name}`
      const entry = unknown.get(id) ?? { folder, name, keys: [] }
      entry.keys.push(t.key)
      unknown.set(id, entry)
    }
  }
  return [...unknown.values()].map(({ folder, name, keys }) => {
    const where = labels?.get(folder) ? `「${labels.get(folder)}」の` : ''
    return {
      kind: 'member',
      message: `担当者「${name}」は、${where}メンバーの一覧（${MEMBERS_FILE}）にありません。名前のゆれなら一覧の名前に直し、新しいメンバーなら ${MEMBERS_FILE} に足してください`,
      keys
    }
  })
}
