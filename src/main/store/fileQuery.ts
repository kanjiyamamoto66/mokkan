// 検索・ノートの点検・被リンク・ずれたリンクを直す。状態は持たず、渡されたファイルの一覧を呼ばれるたびに読む
// （ファイルだけがデータ）。1つのフォルダの一覧を渡す。フォルダをまたいで探すときは、呼ぶ側（ipc.ts）が
// フォルダごとに呼んで合わせる

import type { SaveResult } from '../../shared/api'
import {
  backlinksOf,
  lintFiles,
  referencesTo,
  replaceLinkDestination,
  type Backlink,
  type LintEntry,
  type LintItem
} from '../../shared/lint'
import { idFromHref, relativeLinkPath } from '../../shared/links'
import type { Note } from '../../shared/note'
import type { NoteFileIndex } from '../../shared/noteFile'
import {
  compareHits,
  searchFile,
  splitTerms,
  type SearchHit,
  type SearchOptions
} from '../../shared/search'
import type { Ticket } from '../../shared/ticket'

/** 検索で返す件数の上限 */
export const MAX_SEARCH_HITS = 50

/** 探す対象（チケット・ノート・アーカイブ） */
export type QueryFile = Ticket | Note

/** ファイルの中身を読む（読めなければ投げる） */
export type ReadFileText = (file: QueryFile) => Promise<string>

/**
 * チケット・ノート・アーカイブを、タイトルと本文から探す
 * 本文は持ち続けず、探すたびにファイルを読む（ファイルだけがデータ）
 * @returns 当たったもの（タイトルに当たったもの→最近更新したものの順、最大 MAX_SEARCH_HITS 件）
 */
export async function searchFiles(
  files: readonly QueryFile[],
  read: ReadFileText,
  query: string,
  options: SearchOptions
): Promise<SearchHit[]> {
  const terms = splitTerms(query)
  if (terms.length === 0) return []
  const hits = await Promise.all(
    files.map(async (e) => {
      try {
        return searchFile(e, await read(e), terms, options)
      } catch {
        // 同期中で読めない・消えたなど。次に探すときにまた読む
        return null
      }
    })
  )
  return hits
    .filter((h): h is SearchHit => h !== null)
    .sort(compareHits)
    .slice(0, MAX_SEARCH_HITS)
}

/** ファイルの中身を読む（検索と同じく、呼ばれるたびに読む）。読めないファイルは飛ばす */
export async function readEntries(
  files: readonly QueryFile[],
  read: ReadFileText
): Promise<LintEntry[]> {
  const entries = await Promise.all(
    files.map(async (file) => {
      try {
        return { file, text: await read(file) }
      } catch {
        // 同期中で読めない・消えたなど。次に呼ばれたときにまた読む
        return null
      }
    })
  )
  return entries.filter((e): e is LintEntry => e !== null)
}

/**
 * ノートの点検（切れたリンク・見直していない知識など）。結果は持ち続けず、ファイルにも書かない
 * @param today 今日（`YYYY-MM-DD`）
 * @param noteFiles 同じフォルダの notes/ の下の資料の索引（noteFileIndex）。本文の資料へのリンクが切れていないかを見る
 */
export async function lintAll(
  files: readonly QueryFile[],
  read: ReadFileText,
  today: string,
  noteFiles?: NoteFileIndex
): Promise<LintItem[]> {
  return lintFiles(await readEntries(files, read), today, noteFiles)
}

/** そのチケット・ノート（フォルダの中のパス）へのリンク（本文の md のリンクと ID）があるファイル */
export async function backlinksTo(
  path: string,
  files: readonly QueryFile[],
  read: ReadFileText
): Promise<Backlink[]> {
  return backlinksOf(path, await readEntries(files, read))
}

/** 本文にその ID を書いているファイル（ほかのフォルダのチケット・ノートへの被リンク） */
export async function referencesIn(
  ids: readonly string[],
  files: readonly QueryFile[],
  read: ReadFileText
): Promise<Backlink[]> {
  if (ids.length === 0) return []
  return referencesTo(ids, await readEntries(files, read))
}

/** リンクを直すときに使う、ファイルの読み書き（読んだ中身と同じときだけ書く） */
export interface LinkFixer {
  read(path: string): Promise<string | null>
  save(path: string, base: string, next: string): Promise<SaveResult>
}

/**
 * ずれたリンク（点検で見つけたもの）を、リンク先の今のファイルへの相対パスに書き換える
 * 人が「直す」を押したときだけ呼ぶ。そのリンク先のリンクのほかは1文字も変えない
 * @param path リンクのあるファイル（フォルダの中のパス）
 * @param href ファイルに書いてあるリンク先
 * @throws リンクやリンク先が見つからない・書き換えている間にファイルが変わったとき
 */
export async function fixLinkIn(
  files: readonly QueryFile[],
  fixer: LinkFixer,
  path: string,
  href: string
): Promise<void> {
  const id = idFromHref(href)
  const target = id ? files.find((f) => f.id === id || f.fileId === id) : undefined
  if (!target) throw new Error('リンク先のチケット・ノートが見つかりません')
  const text = await fixer.read(path)
  if (text === null) throw new Error('リンクのあるファイルが見つかりません')
  const fixed = replaceLinkDestination(text, href, relativeLinkPath(path, target.fileName))
  if (fixed === null)
    throw new Error('リンクが見つかりません（すでに直したか、書き換えられています）')
  const result = await fixer.save(path, text, fixed)
  if (result.status !== 'saved') {
    throw new Error(
      '直している間にファイルが変わったので、書き換えませんでした。もう一度点検してください'
    )
  }
}
