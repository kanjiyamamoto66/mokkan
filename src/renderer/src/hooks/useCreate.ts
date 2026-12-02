import { useCallback, useEffect, useMemo, useState } from 'react'
import type { TemplateKind, TemplateList } from '../../../shared/api'
import type { FolderId } from '../../../shared/folder'
import type { FolderInfo } from '../../../shared/folders'
import { isModKey } from '../keys'
import { createTarget, keepChoice, newKindOf } from './create'
import { errorText } from './errors'
import type { Selection } from './selection'
import type { ListPrefs } from './useListPrefs'

export interface Create {
  /** 「＋ 新規」と Ctrl+N で作るもの（ノートの画面ではノート） */
  newKind: TemplateKind
  /** 作る先のフォルダ（絞り込みで選んでいるフォルダ。選んでいなければ個人のフォルダ） */
  targetFolder: FolderId
  /** 作る先のフォルダの tasks/templates/ のテンプレート */
  templates: TemplateList
  /** 前回選んだテンプレート（個人設定）のうち、作る先のフォルダにあるもの。null なら標準 */
  choice: Record<TemplateKind, string | null>
  /** テンプレートを読み直す（新規のメニューを開いたとき） */
  loadTemplates: () => void
  /** テンプレートを選んで作る（選んだものを次からの既定にする） */
  createWith: (template: string | null) => Promise<void>
  /** mokkan のフォルダの notes/ の中にフォルダを作り、左の木で選ぶ。失敗したら理由を返す */
  createNoteFolder: (folder: FolderId, parent: string, name: string) => Promise<string | null>
}

export interface CreateDeps {
  prefs: Pick<ListPrefs, 'view' | 'filter' | 'noteScope' | 'setNoteScope'>
  /** 開いているフォルダ（作る先を決める。notes/ の下のフォルダも持つ） */
  folders: readonly FolderInfo[]
  /** フォルダが使える状態か（テンプレートを読み、Ctrl+N を受け取る） */
  folderReady: boolean
  /** 裏方の操作を呼び、失敗したら画面の上に出す */
  run: (action: () => Promise<unknown>) => Promise<void>
  /** 作ったものを編集画面で開く */
  select: (next: Selection) => void
}

/** テンプレートの選択と新規作成（「＋ 新規」・Ctrl+N）。作る先は createTarget で決める */
export function useCreate({ prefs, folders, folderReady, run, select }: CreateDeps): Create {
  const { view, filter, noteScope, setNoteScope } = prefs
  const newKind = newKindOf(view)
  const target = createTarget(newKind, filter, folders, noteScope)
  const targetFolder = target.folderId
  const [templates, setTemplates] = useState<TemplateList>({ tickets: [], notes: [] })
  const [savedChoice, setSavedChoice] = useState<Record<TemplateKind, string | null>>({
    ticket: null,
    note: null
  })
  const loadTemplates = useCallback(() => {
    window.api
      .listTemplates(targetFolder)
      .then(setTemplates)
      .catch((e) => console.error('[mokkan] テンプレートを読めませんでした', e))
  }, [targetFolder])
  useEffect(() => {
    if (!folderReady) return
    Promise.all([window.api.getTemplateChoice('ticket'), window.api.getTemplateChoice('note')])
      .then(([ticket, note]) => setSavedChoice({ ticket, note }))
      .catch((e) => console.error('[mokkan] テンプレートの設定を読めませんでした', e))
  }, [folderReady])
  // 作る先のフォルダが変わったら、そのフォルダのテンプレートを読み直す
  useEffect(() => {
    if (folderReady) loadTemplates()
  }, [folderReady, loadTemplates])
  const choice = useMemo(() => keepChoice(savedChoice, templates), [savedChoice, templates])
  /** 選んだテンプレートを次からの既定にする */
  const rememberChoice = useCallback((kind: TemplateKind, name: string | null) => {
    setSavedChoice((c) => ({ ...c, [kind]: name }))
    window.api
      .setTemplateChoice(kind, name)
      .catch((e) => console.error('[mokkan] テンプレートの設定を保存できませんでした', e))
  }, [])

  const createWith = useCallback(
    (template: string | null) => {
      // ボタンで作ったとき（今の既定のまま）は覚え直さない。作る先にないテンプレートの名前も覚えたままにする
      if (template !== choice[newKind]) rememberChoice(newKind, template)
      const next = createTarget(newKind, filter, folders, noteScope)
      return run(async () => {
        const { key } =
          next.kind === 'note'
            ? await window.api.createNote({ template, folder: next.folder }, next.folderId)
            : await window.api.createTicket(next.tags, template, next.folderId)
        select({ key, isNew: true })
      })
    },
    [newKind, choice, rememberChoice, filter, folders, noteScope, run, select]
  )

  // 1操作で作れるよう、Ctrl+N（macは⌘N。Mac の ⌃N は次の行への移動なので受け取らない）で新規作成する
  const current = choice[newKind]
  useEffect(() => {
    if (!folderReady) return
    const onKeyDown = (e: KeyboardEvent): void => {
      if (isModKey(e) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'n') {
        e.preventDefault()
        void createWith(current)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [folderReady, createWith, current])

  const createNoteFolder = useCallback(
    async (folder: FolderId, parent: string, name: string): Promise<string | null> => {
      try {
        const path = await window.api.createNoteFolder(parent, name, folder)
        setNoteScope({ folder, path })
        return null
      } catch (e) {
        return errorText(e)
      }
    },
    [setNoteScope]
  )

  return {
    newKind,
    targetFolder,
    templates,
    choice,
    loadTemplates,
    createWith,
    createNoteFolder
  }
}
