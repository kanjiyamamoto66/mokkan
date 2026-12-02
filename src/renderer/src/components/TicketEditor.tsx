// チケットとノートの編集画面。上がプロパティフォーム（frontmatter）、下が本文エディタ（Milkdown）
// ノート（フォルダの中のパスが notes/ で始まる）は、プロパティが会議の日・タグ・作成者だけで、アーカイブはない
// 裏方とのやり取り・一覧との突き合わせはキー（fileKey）、リンクの相対パスなどはフォルダの中のパス（fileName）で行う
//
// 保存の決まり
// - 編集していなければ書き込まない
// - frontmatter は変えた項目の行だけ、本文は編集したブロックだけを書き換える（mergeBody）
// - 保存は最後に読んだ内容（baseText）とファイルが同じときだけ。外部で変わっていたら上書きせずに選ばせる

import type { Editor } from '@milkdown/kit/core'
import { editorViewCtx } from '@milkdown/kit/core'
import type { Node as ProseNode } from '@milkdown/kit/prose/model'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { FromNoteRequest, KeyMoves, RepeatResult } from '../../../shared/api'
import { splitFileKey, type FileKey } from '../../../shared/folder'
import { archivePlan, deleteTargets } from '../../../shared/archive'
import { canPreserveBlocks, mergeBody } from '../../../shared/body'
import {
  FIELD_ORDER,
  NOTE_FIELD_ORDER,
  replaceBody,
  setFields,
  type FieldKey,
  type FieldUpdates
} from '../../../shared/frontmatter'
import {
  encodeLinkPath,
  findById,
  linkCandidates,
  relativeLinkPath,
  type LinkTarget
} from '../../../shared/links'
import { hasHomeworkHeading, isNoteKey, parseNote, type Note } from '../../../shared/note'
import {
  findLinkedNoteFile,
  noteFileIndex,
  type NoteFile,
  type NoteFileIndex
} from '../../../shared/noteFile'
import type { TagColors } from '../../../shared/tagColor'
import {
  formatDate,
  isBlankBody,
  parseTicket,
  splitFrontmatter,
  type Ticket
} from '../../../shared/ticket'
import { selectFirstMatch } from '../editor/findText'
import { refreshIdLinks, type NoteFileLink } from '../editor/idLinks'
import {
  insertLink,
  insertPlainText,
  type LinkQuery,
  type LinkSuggestOptions
} from '../editor/linkSuggest'
import type { FolderLooks } from '../folderStyle'
import { createMarkdownEditor, getMarkdown, startWithTitle } from '../editor/markdown'
import {
  EMPTY_TOOLBAR_STATE,
  getToolbarState,
  runToolbarAction,
  setBlockLevel,
  setLink,
  type ToolbarAction,
  type ToolbarState
} from '../editor/toolbar'
import { pendingSaves } from '../editor/closing'
import Backlinks from './Backlinks'
import ProjectTickets from './ProjectTickets'
import EditorToolbar from './EditorToolbar'
import LinkSuggestList from './LinkSuggestList'
import NoteProperties from './NoteProperties'
import PropertyForm from './PropertyForm'
import { backLabel as backKeyLabel } from '../keys'

/** 入力が止まってから保存するまでの時間 */
const SAVE_DELAY_MS = 600

interface Props {
  /** 開いているチケット・ノートのキー */
  fileKey: FileKey
  /** このアプリで作ったばかりのチケットか（空のまま閉じたら削除する） */
  isNew: boolean
  tickets: Ticket[]
  notes: Note[]
  /** notes/ の下の資料（md 以外のファイル。開いているすべてのフォルダ）。本文の資料へのリンクを開くのに使う */
  noteFiles: NoteFile[]
  /** notes/ の下のフォルダ（ノートを移す先の候補） */
  noteFolders: string[]
  /** 開いているファイルのフォルダのメンバーの一覧（MEMBERS.md）。なければ null（担当者・作成者の候補はこれまでの名前） */
  members: string[] | null
  /** タグの色（TAGS.md） */
  tagColors: TagColors
  /** フォルダの表示名と色。フォルダが1つだけなら null（ほかのフォルダの印を出さない） */
  folderLooks: FolderLooks | null
  onOpen: (key: FileKey) => void
  /** そのタグで絞り込んだチケットの一覧に切り替える（入口のノートの「一覧で見る」） */
  onShowTag: (tag: string) => void
  /** 直前に開いていたチケットやノートに戻る。戻る先がなければ undefined */
  onBack?: () => void
  /** 戻る先のタイトル（ボタンの説明に出す） */
  backLabel?: string
  onClose: () => void
  /** アーカイブ・戻す・ノートを別のフォルダに移すでファイルを移したとき（元のキー → 移した後のキー） */
  onMoved: (moved: KeyMoves) => void
  /** 検索の結果から開いたとき、本文で探して選ぶ語（nonce が変わるたびに探し直す） */
  jump?: { term: string; nonce: number }
}

/**
 * 資料の名前の大文字・小文字を区別しない OS か（Windows・Mac。Linux だけが区別する）。
 * 裏方の点検（TaskStore.lint）と同じ決まりで、本文の資料へのリンクを探す
 */
const IGNORE_CASE =
  typeof navigator === 'undefined' || !/Linux/i.test(navigator.platform || navigator.userAgent)

/** 資料の一覧を受け取る前の、空の索引 */
const EMPTY_NOTE_FILE_INDEX: NoteFileIndex = { ignoreCase: IGNORE_CASE, byKey: new Map() }

type Notice =
  { kind: 'conflict'; text: string } | { kind: 'missing' } | { kind: 'error'; message: string }

/** 編集中の本文の状態（描画に関係しないので ref に持つ） */
interface BodyState {
  /** ファイルにある本文 */
  original: string
  /** original をエディタで読み込んだ直後の書き出し結果 */
  baseline: string
  /** 編集後の書き出し結果。編集していなければ null */
  edited: string | null
}

/** 変えた項目があるときだけ frontmatter を書き換える（frontmatter のないファイルでも本文は編集できるように） */
function applyFields(text: string, fields: FieldUpdates, order: readonly FieldKey[]): string {
  return Object.keys(fields).length > 0 ? setFields(text, fields, order) : text
}

function bodyOf(text: string): string {
  return splitFrontmatter(text)?.body ?? text
}

function TicketEditor({
  fileKey,
  isNew,
  tickets,
  notes,
  noteFiles,
  noteFolders,
  members,
  tagColors,
  folderLooks,
  onOpen,
  onShowTag,
  onBack,
  backLabel,
  onClose,
  onMoved,
  jump
}: Props): React.JSX.Element {
  // フォルダの ID と、フォルダの中のパス（リンクの相対パス・ノートかの判定・ヘッダーの表示に使う）
  const { folder: folderId, path: fileName } = splitFileKey(fileKey)
  const isNote = isNoteKey(fileName)
  const order = isNote ? NOTE_FIELD_ORDER : FIELD_ORDER
  const [ticket, setTicket] = useState<Ticket | null>(null)
  const [note, setNote] = useState<Note | null>(null)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [saving, setSaving] = useState(false)
  const [reloadKey, setReloadKey] = useState(0)
  /** frontmatter があるか（ないファイルはフォームで項目を編集できない） */
  const [hasFrontmatter, setHasFrontmatter] = useState(true)
  /** 編集すると本文全体が書き出し直される（リンク参照定義があるなど） */
  const [wholeBodyRewrite, setWholeBodyRewrite] = useState(false)
  /** カーソル位置の書式（ツールバーのボタンを押された状態で表示する） */
  const [toolbar, setToolbar] = useState<ToolbarState>(EMPTY_TOOLBAR_STATE)
  /** 繰り返しの次回分を作った（またはすでにあった）ときの案内 */
  const [repeatNotice, setRepeatNotice] = useState<Exclude<
    RepeatResult,
    { status: 'none' }
  > | null>(null)

  const rootRef = useRef<HTMLDivElement>(null)
  const editorRef = useRef<Editor | null>(null)
  /** 最後に読んだ（または書いた）ファイルの中身 */
  const baseRef = useRef<string | null>(null)
  const bodyRef = useRef<BodyState>({ original: '', baseline: '', edited: null })
  const fieldsRef = useRef<FieldUpdates>({})
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const chainRef = useRef<Promise<void>>(Promise.resolve())
  const conflictRef = useRef(false)

  const isDirty = (): boolean =>
    bodyRef.current.edited !== null || Object.keys(fieldsRef.current).length > 0

  // 検索の結果から開いたときに探す語。エディタを作った後と、別の語で開き直したときに探す
  const jumpRef = useRef(jump)
  useEffect(() => {
    jumpRef.current = jump
    const editor = editorRef.current
    if (editor && jump) selectFirstMatch(editor, jump.term)
  }, [jump])

  // 本文の中の ID に付けるタイトルと、開く先（エディタは作り直さずに、印だけ付け直す）。
  // ID は開いているすべてのフォルダから探し、同じ ID がいくつかあればこのファイルと同じフォルダのものを選ぶ
  const linksRef = useRef<Array<Ticket | Note>>([])
  // 本文の資料へのリンクを探す索引。このファイルと同じ mokkan のフォルダの資料だけで、資料の一覧が変わったときに作り直す
  // （印は本文を1文字打つたびに付け直すので、リンクごとに一覧をたどらないようにする）
  const noteFilesRef = useRef<NoteFileIndex>(EMPTY_NOTE_FILE_INDEX)
  const looksRef = useRef(folderLooks)
  const onOpenRef = useRef(onOpen)
  useEffect(() => {
    onOpenRef.current = onOpen
    linksRef.current = [...tickets, ...notes]
    noteFilesRef.current = noteFileIndex(noteFiles, folderId, IGNORE_CASE)
    looksRef.current = folderLooks
    const editor = editorRef.current
    if (editor) editor.action((ctx) => refreshIdLinks(ctx.get(editorViewCtx)))
  }, [tickets, notes, noteFiles, folderId, folderLooks, onOpen])
  /**
   * 本文の資料へのリンク（`[見積書](見積書.pdf)`）の行き先。このファイルと同じ mokkan のフォルダの notes/ の下だけを探す
   * （チームのフォルダのノートのリンクで、個人のフォルダの同じ名前のファイルを開かないように）
   */
  const noteFileOf = useCallback(
    (href: string): NoteFileLink | null => {
      const found = findLinkedNoteFile(noteFilesRef.current, fileName, href)
      return found && { name: found.name, key: found.file?.key ?? null }
    },
    [fileName]
  )
  /** 本文の ID のタイトル。ほかのフォルダのものは、フォルダの表示名を添える */
  const titleOfId = useCallback(
    (id: string): string | undefined => {
      const target = findById(linksRef.current, id, folderId)
      if (!target) return undefined
      const other = target.folderId !== folderId ? looksRef.current?.get(target.folderId) : null
      return other ? `${target.title || '（タイトルなし）'}（${other.label}）` : target.title
    },
    [folderId]
  )

  // ---- 本文で `[[` と打ったときのリンクの候補 ----
  const [suggest, setSuggest] = useState<{
    query: LinkQuery
    position: { left: number; top: number }
  } | null>(null)
  const [suggestActive, setSuggestActive] = useState(0)
  // 候補は開いているすべてのフォルダから出す。md のリンク（相対パス）を書くのは同じフォルダのものだけで、
  // ほかのフォルダのものは ID の文字を入れる（フォルダをまたぐ md のリンクは書かない）
  // プロパティ（親チケット・子チケット・元のノート・名前とタグの候補・プロジェクトのチケット）は、
  // このファイルと同じフォルダのものだけで作る（どのフォルダも完結した tasks/ で、親子や元のノートはフォルダをまたがない）
  const folderTickets = useMemo(
    () => tickets.filter((t) => t.folderId === folderId),
    [tickets, folderId]
  )
  const folderNotes = useMemo(() => notes.filter((n) => n.folderId === folderId), [notes, folderId])
  const linkTargets = useMemo<LinkTarget[]>(
    () =>
      [...tickets, ...notes].map((f) => ({
        key: f.key,
        folderId: f.folderId,
        fileName: f.fileName,
        id: f.id,
        title: f.title,
        modified: f.modified
      })),
    [tickets, notes]
  )
  const candidates = useMemo(
    () => (suggest ? linkCandidates(suggest.query.query, linkTargets, fileKey) : []),
    [suggest, linkTargets, fileKey]
  )
  // エディタのプラグインは作ったときの関数を持ち続けるので、最新の値は ref で渡す
  const suggestRef = useRef(suggest)
  const candidatesRef = useRef(candidates)
  const suggestActiveRef = useRef(suggestActive)
  useEffect(() => {
    suggestRef.current = suggest
    candidatesRef.current = candidates
    suggestActiveRef.current = suggestActive
  }, [suggest, candidates, suggestActive])
  /** Esc で閉じた `[[` の位置（打ち直すまで出さない） */
  const dismissedSuggestRef = useRef<number | null>(null)

  /**
   * 候補を選んだら、`[[…` を `[タイトル](相対パス)` のリンクに置き換える。
   * ほかのフォルダのものは ID の文字にする（アプリは ID で探して開き、横にタイトルを出す）
   */
  const pickLink = useCallback(
    (item: LinkTarget) => {
      const editor = editorRef.current
      const current = suggestRef.current
      if (!editor || !current || !item.id) return
      const id = item.id
      editor.action((ctx) => {
        const view = ctx.get(editorViewCtx)
        if (item.folderId === folderId) {
          insertLink(
            view,
            current.query,
            item.title || id,
            // ファイル名の # などは書き換えて入れる（encodeLinkPath）
            encodeLinkPath(relativeLinkPath(fileName, item.fileName))
          )
        } else {
          insertPlainText(view, current.query, id)
        }
      })
      setSuggest(null)
    },
    [fileName, folderId]
  )
  const pickLinkRef = useRef(pickLink)
  useEffect(() => {
    pickLinkRef.current = pickLink
  }, [pickLink])

  const linkSuggestOptions = useRef<LinkSuggestOptions>({
    onQuery: (query, view) => {
      if (!query) {
        dismissedSuggestRef.current = null
        setSuggest(null)
        return
      }
      if (dismissedSuggestRef.current === query.from) return
      const coords = view.coordsAtPos(query.from)
      setSuggest({ query, position: { left: coords.left, top: coords.bottom + 4 } })
      setSuggestActive(0)
    },
    onKey: (event) => {
      const current = suggestRef.current
      if (!current) return false
      const items = candidatesRef.current
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        if (items.length === 0) return true
        const step = event.key === 'ArrowDown' ? 1 : -1
        setSuggestActive((i) => (i + step + items.length) % items.length)
        return true
      }
      if (event.key === 'Enter' || event.key === 'Tab') {
        const item = items[suggestActiveRef.current]
        if (!item) return false
        pickLinkRef.current(item)
        return true
      }
      if (event.key === 'Escape') {
        dismissedSuggestRef.current = current.query.from
        setSuggest(null)
        return true
      }
      return false
    }
  })

  /** ファイルの中身を読み取って、フォームに出す */
  const showParsed = useCallback(
    (text: string): void => {
      if (isNote) setNote(parseNote(fileName, text, folderId))
      else setTicket(parseTicket(fileName, text, folderId))
    },
    [fileName, folderId, isNote]
  )

  /** 今の編集内容からファイル全体を組み立てる */
  const compose = useCallback((): string | null => {
    const base = baseRef.current
    if (base === null) return null
    let text = applyFields(base, fieldsRef.current, order)
    const body = bodyRef.current
    if (body.edited !== null) {
      text = replaceBody(text, mergeBody(body.original, body.baseline, body.edited))
    }
    return text
  }, [order])

  /** 保存する。保存中に呼ばれたら、前の保存が終わってから順に行う */
  const save = useCallback(
    (force = false): Promise<void> => {
      if (timerRef.current) clearTimeout(timerRef.current)
      timerRef.current = null
      const run = async (): Promise<void> => {
        if (!isDirty() || (conflictRef.current && !force)) return
        const base = baseRef.current
        const text = compose()
        if (base === null || text === null) return
        const sentBody = bodyRef.current.edited
        const sentFields = fieldsRef.current
        if (text === base) {
          // 変換結果が元と同じなら書き込まない
          if (bodyRef.current.edited === sentBody) {
            bodyRef.current = { ...bodyRef.current, edited: null }
          }
          if (fieldsRef.current === sentFields) fieldsRef.current = {}
          return
        }
        setSaving(true)
        try {
          const result = await window.api.saveTicket(fileKey, base, text, force)
          if (result.status === 'saved') {
            baseRef.current = result.text
            conflictRef.current = false
            setNotice(null)
            // 保存中に新しい編集がなければ、保存した内容を新しい基準にする
            if (bodyRef.current.edited === sentBody && sentBody !== null) {
              bodyRef.current = { original: bodyOf(result.text), baseline: sentBody, edited: null }
            } else if (sentBody === null) {
              bodyRef.current = { ...bodyRef.current, original: bodyOf(result.text) }
            } else {
              bodyRef.current = {
                ...bodyRef.current,
                original: bodyOf(result.text),
                baseline: sentBody
              }
            }
            if (fieldsRef.current === sentFields) {
              fieldsRef.current = {}
            } else {
              const rest = { ...fieldsRef.current }
              for (const key of Object.keys(sentFields) as Array<keyof FieldUpdates>) {
                if (rest[key] === sentFields[key]) delete rest[key]
              }
              fieldsRef.current = rest
            }
            showParsed(applyFields(result.text, fieldsRef.current, order))
          } else if (result.status === 'conflict') {
            conflictRef.current = true
            setNotice({ kind: 'conflict', text: result.text })
          } else {
            setNotice({ kind: 'missing' })
          }
        } catch (error) {
          setNotice({ kind: 'error', message: (error as Error).message })
        } finally {
          setSaving(false)
        }
      }
      chainRef.current = chainRef.current.then(run, run)
      return chainRef.current
    },
    [compose, fileKey, order, showParsed]
  )

  const scheduleSave = useCallback(() => {
    if (timerRef.current) clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => void save(), SAVE_DELAY_MS)
  }, [save])

  // ファイルを読み、本文エディタを作る（外部の変更を読み込むときも reloadKey を変えて作り直す）
  useEffect(() => {
    let cancelled = false
    let editor: Editor | null = null
    const root = rootRef.current
    if (!root) return

    void (async () => {
      // 同じチケットを閉じてすぐ開き直したときは、前の保存が終わってから読む（古い内容を基準にしないため）
      await pendingSaves.get(fileKey)
      const text = await window.api.readTicket(fileKey)
      if (cancelled) return
      if (text === null) {
        setNotice({ kind: 'missing' })
        return
      }
      baseRef.current = text
      fieldsRef.current = {}
      conflictRef.current = false
      setNotice(null)
      showParsed(text)
      setHasFrontmatter(splitFrontmatter(text) !== null)

      const body = bodyOf(text)
      root.innerHTML = ''
      editor = await createMarkdownEditor({
        root,
        // frontmatter はエディタに渡さない
        markdown: body,
        onChange: (markdown) => {
          if (markdown === bodyRef.current.baseline && bodyRef.current.edited === null) return
          bodyRef.current = { ...bodyRef.current, edited: markdown }
          scheduleSave()
        },
        onSelectionChange: () => {
          if (editorRef.current) setToolbar(getToolbarState(editorRef.current))
        },
        linkSuggest: linkSuggestOptions.current,
        idLinks: {
          titleOf: titleOfId,
          open: (id) => {
            const target = findById(linksRef.current, id, folderId)
            if (target) onOpenRef.current(target.key)
          },
          noteFileOf,
          openFile: (key) => onOpenRef.current(key as FileKey)
        }
      })
      if (cancelled) {
        void editor.destroy()
        return
      }
      editorRef.current = editor
      // 検索の結果から開いたときは、当たった箇所まで動かす
      if (jumpRef.current) selectFirstMatch(editor, jumpRef.current.term)
      const baseline = getMarkdown(editor)
      bodyRef.current = { original: body, baseline, edited: null }
      // ブロック単位で元のテキストを残せない本文なら、編集する前に知らせる
      setWholeBodyRewrite(!isBlankBody(body) && !canPreserveBlocks(body, baseline))
      if (isNew && reloadKey === 0) startWithTitle(editor)
    })()

    return () => {
      cancelled = true
      editorRef.current = null
      void editor?.destroy()
    }
  }, [fileKey, folderId, isNew, reloadKey, scheduleSave, showParsed, titleOfId, noteFileOf])

  // 閉じるとき（別のチケットに切り替えたときも）は、残っている編集を保存する
  useEffect(() => {
    return () => {
      pendingSaves.set(fileKey, save())
    }
  }, [fileKey, save])

  // 外部（AI・他のエディタ・同期サービス）の変更に追従する
  useEffect(() => {
    let cancelled = false
    void (async () => {
      await chainRef.current
      const base = baseRef.current
      if (base === null) return
      const text = await window.api.readTicket(fileKey)
      if (cancelled || baseRef.current !== base) return
      if (text === null) {
        setNotice({ kind: 'missing' })
      } else if (text !== base) {
        if (isDirty()) {
          // 編集中なので上書きせず、どちらを残すか選んでもらう
          conflictRef.current = true
          setNotice({ kind: 'conflict', text })
        } else {
          setReloadKey((k) => k + 1)
        }
      }
    })()
    return () => {
      cancelled = true
    }
  }, [tickets, notes, fileKey])

  /**
   * 繰り返しのチケットを完了にしたら、保存してから次回分を作る（RULES.md「完了にするとき」）
   * 保存できなかった（外部の変更と競合したなど）ときは作らない
   */
  const createNextRepeat = useCallback(async () => {
    await save()
    const base = baseRef.current
    if (conflictRef.current || base === null || parseTicket(fileName, base).status !== 'done') {
      return
    }
    try {
      const result = await window.api.createNextRepeat(fileKey)
      if (result.status !== 'none') setRepeatNotice(result)
    } catch (error) {
      setNotice({ kind: 'error', message: `次回分を作れませんでした：${(error as Error).message}` })
    }
  }, [fileName, fileKey, save])

  /**
   * ノートからチケットを起こし、ノートの「宿題」に書き戻してから、そのチケットを開く
   * 残っている編集を保存してから頼む。外部の変更と競合したら作らない
   * @returns 作れなかったときの理由（作れたら null）
   */
  const createTicketFromNote = async (
    title: string,
    request: FromNoteRequest = {},
    /** 作ったチケットを開くか（AI の候補をまとめて作るときは開かない） */
    open = true
  ): Promise<string | null> => {
    await save()
    const base = baseRef.current
    if (conflictRef.current || base === null) return '保存できていないので、作れませんでした'
    try {
      const result = await window.api.createTicketFromNote(fileKey, base, title, request)
      if (result.status === 'conflict') {
        conflictRef.current = true
        setNotice({ kind: 'conflict', text: result.text })
        return 'ノートが外部で変更されていたので、作りませんでした'
      }
      if (result.status === 'not-written-back') {
        // チケットは作れた（下の「このノートから作ったチケット」に出る）ので、ノートに残って手で書き足してもらう
        return `チケットは作りましたが、「宿題」に書き戻せませんでした（${result.reason}）。「宿題」に「${result.line}」を書き足してください。`
      }
      // 書き戻した内容を新しい基準にしてから、作ったチケットを開く
      baseRef.current = result.noteText
      bodyRef.current = { ...bodyRef.current, edited: null }
      if (open) onOpen(result.key)
      return null
    } catch (error) {
      return (error as Error).message.replace(
        /^Error invoking remote method '[^']+': (Error: )?/,
        ''
      )
    }
  }

  /**
   * カーソルのある「宿題」の箇条書きの項目の文（書式を除いた文字）。「宿題」の中でなければ null
   * 「宿題」の下に小見出し（### A社 など）があっても、その上の「宿題」までさかのぼる
   */
  const homeworkItemAtCursor = (): string | null => {
    const editor = editorRef.current
    if (!editor) return null
    return editor.action((ctx) => {
      const { state } = ctx.get(editorViewCtx)
      const { $from } = state.selection
      let item: ProseNode | null = null
      for (let depth = $from.depth; depth > 0; depth--) {
        if ($from.node(depth).type.name === 'list_item') {
          item = $from.node(depth)
          break
        }
      }
      if (!item) return null
      let level = Infinity
      for (let i = $from.index(0) - 1; i >= 0; i--) {
        const block = state.doc.child(i)
        if (block.type.name !== 'heading') continue
        const blockLevel = Number(block.attrs.level)
        if (blockLevel >= level) continue
        if (block.textContent.trim() === '宿題') return item.firstChild?.textContent.trim() || null
        level = blockLevel
      }
      return null
    })
  }

  /** 保存したノートに「宿題」の見出しがあるか（「＋ ここからチケット」で書き戻すかを出す） */
  const noteHasHomework = (): boolean => hasHomeworkHeading(baseRef.current ?? '')

  /** ノートを notes/ の中の別のフォルダに移す。残っている編集を保存してから移す */
  const moveNote = async (folder: string): Promise<void> => {
    await save()
    if (conflictRef.current) return
    try {
      onMoved(await window.api.moveNote(fileKey, folder))
    } catch (error) {
      setNotice({ kind: 'error', message: `移せませんでした：${(error as Error).message}` })
    }
  }

  /** 本文で選んでいる文字（「＋ ここからチケット」のタイトルの初めの値に使う） */
  const selectedText = (): string => {
    const editor = editorRef.current
    if (!editor) return ''
    return editor.action((ctx) => {
      const { state } = ctx.get(editorViewCtx)
      return state.doc.textBetween(state.selection.from, state.selection.to, ' ').trim()
    })
  }

  /** フォームで項目を変えたとき */
  const changeFields = useCallback(
    (updates: FieldUpdates) => {
      const base = baseRef.current
      if (base === null) return
      if (isNote) {
        fieldsRef.current = { ...fieldsRef.current, ...updates }
        showParsed(applyFields(base, fieldsRef.current, order))
        scheduleSave()
        return
      }
      const before = parseTicket(fileName, applyFields(base, fieldsRef.current, order), folderId)
      fieldsRef.current = { ...fieldsRef.current, ...updates }
      const after = parseTicket(fileName, applyFields(base, fieldsRef.current, order), folderId)
      setTicket(after)
      if (before.status !== 'done' && after.status === 'done' && after.repeat) {
        void createNextRepeat()
      } else {
        scheduleSave()
      }
    },
    [fileName, folderId, isNote, order, showParsed, scheduleSave, createNextRepeat]
  )

  /** チェックボックスの部分をクリックしたら、完了・未完了を切り替える */
  const onEditorMouseDown = (e: React.MouseEvent<HTMLDivElement>): void => {
    const editor = editorRef.current
    const li = (e.target as HTMLElement).closest('li[data-item-type="task"]')
    if (!editor || !(li instanceof HTMLElement)) return
    const box = li.getBoundingClientRect()
    if (e.clientX - box.left > 24 || e.clientY - box.top > 24) return
    e.preventDefault()
    editor.action((ctx) => {
      const view = ctx.get(editorViewCtx)
      const pos = view.posAtDOM(li, 0)
      const $pos = view.state.doc.resolve(pos)
      for (let depth = $pos.depth; depth > 0; depth--) {
        const node = $pos.node(depth)
        if (node.type.name === 'list_item' && node.attrs.checked != null) {
          view.dispatch(
            view.state.tr.setNodeMarkup($pos.before(depth), undefined, {
              ...node.attrs,
              checked: !node.attrs.checked
            })
          )
          return
        }
      }
    })
  }

  /** ツールバーのボタンを押したとき */
  const onToolbarAction = (action: ToolbarAction): void => {
    const editor = editorRef.current
    if (!editor) return
    runToolbarAction(editor, action)
    // 文字を選ばずに太字にしたときなどは本文が変わらないので、ここでも状態を更新する
    setToolbar(getToolbarState(editor))
  }

  /** エディタに操作をして、ツールバーの状態を更新する */
  const withEditor = (run: (editor: Editor) => void): void => {
    const editor = editorRef.current
    if (!editor) return
    run(editor)
    setToolbar(getToolbarState(editor))
  }

  /** 裏方の一覧にあるこのチケット（アーカイブしているか・子孫を調べるのに使う） */
  const stored = tickets.find((t) => t.key === fileKey) ?? null

  /** アーカイブ（tasks/archive/ に移す）。完了していて、未完了の子孫がないときだけ */
  const archive = async (): Promise<void> => {
    if (!ticket || !stored) return
    // 状態はフォームで変えたばかりかもしれないので、画面の値を使う
    const plan = archivePlan({ ...stored, status: ticket.status }, tickets)
    if (!plan.ok) {
      window.alert(plan.reason)
      return
    }
    const children = plan.tickets.length - 1
    const message = `このチケット${children > 0 ? `と子チケット ${children} 件` : ''}を tasks/archive/ に移します。よろしいですか？`
    if (!window.confirm(message)) return
    await save()
    if (conflictRef.current) return
    try {
      onMoved(await window.api.archiveTicket(fileKey))
    } catch (error) {
      setNotice({
        kind: 'error',
        message: `アーカイブできませんでした：${(error as Error).message}`
      })
    }
  }

  /** アーカイブから戻す（アーカイブしている子孫も一緒に戻す） */
  const restore = async (): Promise<void> => {
    await save()
    if (conflictRef.current) return
    try {
      onMoved(await window.api.restoreTicket(fileKey))
    } catch (error) {
      setNotice({ kind: 'error', message: `戻せませんでした：${(error as Error).message}` })
    }
  }

  /** 削除（子孫と一緒に OS のごみ箱に移す。ノートはそのノートだけ） */
  const remove = async (): Promise<void> => {
    let message: string
    if (isNote) {
      if (!notes.some((n) => n.key === fileKey)) return
      message =
        'このノートをごみ箱に移します。このノートから起こしたチケットは残ります。よろしいですか？'
    } else {
      if (!stored) return
      const children = deleteTargets(stored, tickets).length - 1
      message = `このチケット${children > 0 ? `と子チケット ${children} 件` : ''}をごみ箱に移します。よろしいですか？`
    }
    if (!window.confirm(message)) return
    // 消すので、残っている編集は保存しない
    if (timerRef.current) clearTimeout(timerRef.current)
    timerRef.current = null
    bodyRef.current = { ...bodyRef.current, edited: null }
    fieldsRef.current = {}
    try {
      await window.api.deleteTicket(fileKey)
      onClose()
    } catch (error) {
      setNotice({ kind: 'error', message: `削除できませんでした：${(error as Error).message}` })
    }
  }

  const loadExternal = (): void => {
    bodyRef.current = { ...bodyRef.current, edited: null }
    fieldsRef.current = {}
    conflictRef.current = false
    setReloadKey((k) => k + 1)
  }

  const keepMine = (): void => {
    if (!window.confirm('外部の変更はすべて消えます。自分の変更で上書きしますか？')) return
    void save(true)
  }

  return (
    <section className="editor">
      <header className="editor-header">
        {onBack && (
          <button
            className="ghost back"
            onClick={onBack}
            title={`${backLabel ? `「${backLabel}」に` : ''}戻る（${backKeyLabel()}）`}
          >
            ← 戻る
          </button>
        )}
        <span className="file" title={fileName}>
          {fileName}
        </span>
        <span className="save-state">{saving ? '保存中…' : ''}</span>
        {isNote ? null : stored?.archived ? (
          <button className="ghost" onClick={() => void restore()}>
            アーカイブから戻す
          </button>
        ) : (
          ticket?.status === 'done' && (
            <button className="ghost" onClick={() => void archive()}>
              アーカイブ
            </button>
          )
        )}
        <button className="ghost danger" onClick={() => void remove()} title="ごみ箱に移す">
          削除
        </button>
        <button className="ghost" onClick={() => void window.api.openExternal(fileKey)}>
          外部のエディタで開く
        </button>
        <button className="ghost" onClick={onClose} title="閉じる">
          ✕
        </button>
      </header>

      {notice?.kind === 'conflict' && (
        <div className="notice warn" role="alert">
          <p>
            編集中に、このファイルが外部（AI・他のエディタ・同期など）で変更されました。どちらを残しますか？
          </p>
          <div className="actions">
            <button onClick={loadExternal}>外部の変更を読み込む（自分の変更は捨てる）</button>
            <button onClick={keepMine}>自分の変更で上書きする</button>
            <button className="ghost" onClick={() => void window.api.openExternal(fileKey)}>
              外部の内容を見る
            </button>
          </div>
        </div>
      )}
      {notice?.kind === 'missing' && (
        <div className="notice warn" role="alert">
          <p>このファイルは削除されたか、名前が変わりました。</p>
          <button onClick={onClose}>閉じる</button>
        </div>
      )}
      {notice?.kind === 'error' && (
        <div className="notice error" role="alert">
          <p>保存できませんでした：{notice.message}</p>
          <button onClick={() => void save()}>もう一度保存する</button>
        </div>
      )}

      {repeatNotice && (
        <div className="notice info" role="status">
          <p>
            {repeatNotice.status === 'created'
              ? `繰り返しの次回分を作りました（${repeatNotice.due ? `期限 ${repeatNotice.due}` : `着手 ${repeatNotice.start}`}）。`
              : '繰り返しの次回分は、すでに作ってあります。'}
            <button className="link" onClick={() => onOpen(repeatNotice.key)}>
              次回分を開く
            </button>
          </p>
        </div>
      )}
      {wholeBodyRewrite && (
        <div className="notice info">
          <p>
            この本文には、エディタが書き方を変えてしまう記法（リンク参照定義など）があります。本文を編集すると、編集していない部分も含めて本文全体が正式な書き方で保存されます。元の書き方を残したいときは、外部のエディタで編集してください。
          </p>
        </div>
      )}
      {(ticket ?? note)?.parseError && (
        <div className="notice warn">
          <p>{(ticket ?? note)?.parseError}。項目はフォームで編集できません。</p>
        </div>
      )}
      {ticket && !isNote && (
        <PropertyForm
          disabled={!hasFrontmatter}
          ticket={ticket}
          tickets={folderTickets}
          notes={folderNotes}
          members={members}
          today={formatDate(new Date())}
          tagColors={tagColors}
          onChange={changeFields}
          onOpen={onOpen}
        />
      )}
      {note && isNote && (
        <NoteProperties
          disabled={!hasFrontmatter}
          note={note}
          notes={folderNotes}
          tickets={folderTickets}
          members={members}
          folderLabel={folderLooks?.get(folderId)?.label ?? null}
          tagColors={tagColors}
          onChange={changeFields}
          onOpen={onOpen}
          onCreateTicket={createTicketFromNote}
          selectedText={selectedText}
          homeworkItem={homeworkItemAtCursor}
          hasHomework={noteHasHomework}
          folders={noteFolders}
          onMove={(folder) => void moveNote(folder)}
        />
      )}
      {note && isNote && (
        <ProjectTickets
          note={note}
          tickets={folderTickets}
          today={formatDate(new Date())}
          onOpen={onOpen}
          onShowTag={onShowTag}
        />
      )}
      {(ticket || note) && (
        <Backlinks
          fileKey={fileKey}
          isNote={isNote}
          stamp={linkTargets}
          folderLooks={folderLooks}
          onOpen={onOpen}
        />
      )}
      <EditorToolbar
        state={toolbar}
        disabled={!ticket && !note}
        onAction={onToolbarAction}
        onHeading={(level) => withEditor((editor) => setBlockLevel(editor, level))}
        onLink={(href) => withEditor((editor) => setLink(editor, href))}
      />
      <div className="body-editor" ref={rootRef} onMouseDown={onEditorMouseDown} />
      {suggest && (
        <LinkSuggestList
          folderId={folderId}
          folderLooks={folderLooks}
          items={candidates}
          active={suggestActive}
          position={suggest.position}
          onPick={pickLink}
        />
      )}
    </section>
  )
}

export default TicketEditor
