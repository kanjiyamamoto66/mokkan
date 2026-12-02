// 新規作成の計算（useCreate が使う。React に依らないので Node でテストする）

import type { TemplateKind, TemplateList } from '../../../shared/api'
import { PERSONAL_FOLDER, type FolderId } from '../../../shared/folder'
import { createFolder, type FolderInfo } from '../../../shared/folders'
import type { NoteScope } from './listData'
import type { PaneView } from '../../../shared/paneWidth'
import type { ListFilter } from '../../../shared/ticket'

/** 「＋ 新規」と Ctrl+N で作るもの。ノートの画面ではノート、ほかの画面ではチケット */
export function newKindOf(view: PaneView): TemplateKind {
  return view === 'notes' ? 'note' : 'ticket'
}

/**
 * 新しく作るものの作る先と初めの値。作る先はここだけで決める
 * - チケット：絞り込みで選んでいるフォルダに作る（選んでいなければ個人のフォルダ。createFolder）。
 *   タグを1つだけ選んでいるときは、そのタグを初めの値にする
 * - ノート：左の木で選んでいる mokkan のフォルダの、notes/ の中の選んでいるフォルダに作る
 *   （すべてを選んでいる・そのフォルダが使えない状態なら個人のフォルダ。notes/ の中のフォルダがなくなっていたら直下）
 * どちらもテンプレートは作る先のフォルダ（folderId）の templates/ から選ぶ
 */
export type CreateTarget =
  | { kind: 'ticket'; folderId: FolderId; tags: string[] }
  | { kind: 'note'; folderId: FolderId; folder: string }

export function createTarget(
  kind: TemplateKind,
  filter: Pick<ListFilter, 'tags' | 'folders'>,
  folders: readonly FolderInfo[],
  noteScope: NoteScope
): CreateTarget {
  if (kind === 'note') {
    const chosen = folders.find((f) => f.id === noteScope.folder && f.status === 'ready')
    if (!chosen) return { kind, folderId: PERSONAL_FOLDER, folder: '' }
    return {
      kind,
      folderId: chosen.id,
      folder: chosen.noteFolders.includes(noteScope.path) ? noteScope.path : ''
    }
  }
  return {
    kind,
    folderId: createFolder(filter.folders, folders),
    tags: filter.tags.length === 1 ? [...filter.tags] : []
  }
}

/**
 * 前回選んだテンプレートのうち、作る先のフォルダにあるもの。なければ標準（null）で作る
 * （選んだ名前は覚えたままにし、そのテンプレートがあるフォルダに作るときにまた使う）
 */
export function keepChoice(
  choice: Record<TemplateKind, string | null>,
  list: TemplateList
): Record<TemplateKind, string | null> {
  return {
    ticket: choice.ticket && list.tickets.includes(choice.ticket) ? choice.ticket : null,
    note: choice.note && list.notes.includes(choice.note) ? choice.note : null
  }
}
