// 裏方（main）と画面（renderer）の間でやりとりする型

import type { AiService } from './aiService'
import type { DayEdit, WorkHours } from './day'
import type { FileKey, FolderId } from './folder'
import type { FolderInfo, FolderLookPatch } from './folders'
import type { Backlink, LintItem } from './lint'
import type { Note } from './note'
import type { NoteFile } from './noteFile'
import type { PaneView, PaneWidths } from './paneWidth'
import type { SearchHit, SearchOptions } from './search'
import type { TagColors } from './tagColor'
import type { ListFilter, ListSort, Ticket } from './ticket'

/**
 * tasks/ フォルダの状態
 * - unset：まだ選ばれていない
 * - missing：選んだフォルダが見つからない（同期フォルダや外付けのドライブが未接続など）
 * - not-initialized：フォルダはあるが tickets/ がない
 * - ready：読み込める
 */
export type FolderStatus = 'unset' | 'missing' | 'not-initialized' | 'ready'

/** 1つのフォルダ（tasks/）の状態（TaskStore が作る。FolderRegistry が合わせて AppState にする） */
export interface FolderState {
  tasksDir: string | null
  folderStatus: FolderStatus
  tickets: Ticket[]
  /** tasks/notes/ のノート（その下のフォルダの中のものも） */
  notes: Note[]
  /** tasks/notes/ の下のフォルダ（`案件A`・`案件A/定例` など。空のフォルダも含む。名前の順） */
  noteFolders: string[]
  /** tasks/notes/ の下の md 以外のファイル（隠しファイルと一時ファイルを除く。中身は読まない） */
  noteFiles: NoteFile[]
  /** tasks/TAGS.md に書いたタグの色（タグ → 色相）。選んでいないタグは入らない */
  tagColors: TagColors
  /** TAGS.md の確認が必要なこと（読めない理由と、同期サービスの競合コピーのファイル名） */
  tagFile: { error: string | null; conflicts: string[] }
  /** tasks/MEMBERS.md のメンバーの名前（書いた順）。ファイルがない・名前がなければ null（一覧を使わない） */
  members: string[] | null
  /** MEMBERS.md の確認が必要なこと（読めない理由と、同期サービスの競合コピーのファイル名） */
  memberFile: { error: string | null; conflicts: string[] }
  /** 起動時に、ID だけのファイル名に見出しを付け足した件数 */
  renamedOnStart: number
  /**
   * tasks/days/ の時間割のファイル（日付か 'routine'）と更新日時（ミリ秒）。中身は readDay で読む
   * （更新日時が変わったら、開いている時間割を読み直す）。個人のフォルダだけ（ほかは空）
   */
  days: Record<string, number>
}

/** 画面に送る状態。開いているフォルダをすべて合わせたもの */
export interface AppState {
  /** 開いているフォルダ（個人のフォルダが先頭、チームのフォルダは設定の順） */
  folders: FolderInfo[]
  /** 個人のフォルダの場所と状態（使えなければ、フォルダを選ぶ・準備する画面を出す） */
  tasksDir: string | null
  folderStatus: FolderStatus
  /** すべてのフォルダのチケット（Ticket.folderId でフォルダを見分ける） */
  tickets: Ticket[]
  /** すべてのフォルダのノート */
  notes: Note[]
  /** すべてのフォルダの notes/ の下の md 以外のファイル */
  noteFiles: NoteFile[]
  /** 個人のフォルダの notes/ の下のフォルダ（時間割の議事メモの作る先。フォルダごとのものは folders[].noteFolders） */
  noteFolders: string[]
  /** タグの色。個人のフォルダの TAGS.md を優先し、なければチームのフォルダの色（mergeTagColors） */
  tagColors: TagColors
  /** 起動時に、ID だけのファイル名に見出しを付け足した件数（すべてのフォルダの合計） */
  renamedOnStart: number
  /** 個人のフォルダの時間割のファイルと更新日時 */
  days: Record<string, number>
}

/** 画面と裏方の間で、作ったり移したりしたファイルを指す形（キー） */
export interface KeyRef {
  key: FileKey
}

/** 裏方の中（TaskStore）で、ファイルを指す形（フォルダの中のパス）。IPC に出す前に KeyRef に変える */
export interface PathRef {
  fileName: string
}

/** 作ったファイルのキー */
export type CreateResult = KeyRef

/** 移した（アーカイブ・戻す・ノートの移動）ファイルの、元のキーから移した後のキーへの対応 */
export type KeyMoves = Record<FileKey, FileKey>

/**
 * 保存の結果
 * - saved：書き込んだ（text は書き込んだ内容）
 * - conflict：最後に読んでから外部で変わっていたので書き込まなかった（text は今のファイルの内容）
 * - missing：ファイルがなくなっていた
 */
export type SaveResult =
  { status: 'saved'; text: string } | { status: 'conflict'; text: string } | { status: 'missing' }

/**
 * 繰り返しの次回分を作った結果
 * - created：作った（key は次回分のファイル）
 * - exists：同じ次回分がすでにあったので作らなかった（key はそのファイル）
 * - none：完了していない・繰り返しがないなど、作る対象ではなかった
 * Ref は、画面との間では KeyRef、TaskStore の中では PathRef
 */
export type RepeatResult<Ref = KeyRef> =
  | ({ status: 'created'; due: string | null; start: string | null } & Ref)
  | ({ status: 'exists' } & Ref)
  | { status: 'none' }

/** ノートからチケットを起こすときの、タイトルのほかの値 */
export interface FromNoteRequest {
  /** 「宿題」の項目の文。あればその行の最後に「→ リンク」を付ける */
  homeworkItem?: string | null
  /** 担当者。空なら自分 */
  assignee?: string[]
  /** 期限（YYYY-MM-DD） */
  due?: string | null
}

/**
 * ノートからチケットを起こした結果
 * - created：チケットを作り、ノートの「宿題」に書き戻した（noteText は書き戻した後のノートの中身）。
 *   「宿題」の見出しがないノートには書き戻さない（noteText は今のノートの中身のまま）
 * - conflict：ノートが最後に読んでから外部で変わっていたので、何も作らなかった（text は今のノートの中身）
 * - not-written-back：チケットは作ったが、ノートに書き戻せなかった（作っている間にノートが外部で変わった、
 *   書き込みに失敗したなど）。line は「宿題」に書くはずだった行（手で書き足してもらう）
 * Ref（作ったチケット）は、画面との間では KeyRef、TaskStore の中では PathRef
 */
export type FromNoteResult<Ref = KeyRef> =
  | ({ status: 'created'; noteText: string } & Ref)
  | { status: 'conflict'; text: string }
  | ({ status: 'not-written-back'; line: string; reason: string } & Ref)

/**
 * tasks/ 直下のルールのファイル（RULES.md など）とテンプレートの見本が、アプリの原本と同じか
 * - same：同じ（見本は、あれば中身を問わず same）
 * - older：リリースした前の版の原本と同じ（更新を勧める）
 * - different：どの版の原本とも違う（手で直した、または新しい版の mokkan で更新した。更新は勧めない）
 * - missing：ない
 */
export interface RuleFileStatus {
  /** tasks/ からのパス（`RULES.md`・`templates/notes/議事メモ.md` など） */
  name: string
  state: 'same' | 'older' | 'different' | 'missing'
  /** テンプレートの見本か（ないときだけ置く。手で直しても「違う」にしない）。なければルールのファイル */
  sample?: boolean
}

/** 新規作成で選べるテンプレート */
export type TemplateKind = 'ticket' | 'note'

/** tasks/templates/ のテンプレートの名前（ファイル名から .md を除いたもの。名前の順） */
export interface TemplateList {
  tickets: string[]
  notes: string[]
}

/** 新しいノートを作るときの指定 */
export interface CreateNoteRequest {
  /** tasks/templates/notes/ のテンプレートの名前。null なら既定（NOTE_TEMPLATE.md） */
  template?: string | null
  /** 作る先の notes/ の中のフォルダ。空文字なら notes/ の直下 */
  folder?: string
  /** 見出し（タイトル）。あれば本文の `#` に入れ、ファイル名にも付ける */
  title?: string | null
  /** ノートの日付（YYYY-MM-DD）。なければ今日（時間割の MTG から議事メモを作るときは、その日） */
  date?: string | null
}

/**
 * 設定ボタンへの案内
 * - first：初めての起動。自分の名前を入れてもらう
 * - rules-updated：バージョンアップで、ルールのファイルが原本と違う
 */
export type Onboarding = 'first' | 'rules-updated'

export interface MokkanApi {
  getState(): Promise<AppState>
  /** 状態が変わるたびに呼ばれる。戻り値の関数で購読をやめる */
  onStateChange(listener: (state: AppState) => void): () => void
  /**
   * 個人のフォルダを選ぶダイアログを開き、個人のフォルダだけを開き直す。キャンセルしたら今の状態を返す
   * （チームのフォルダと同じ場所は選べない）
   */
  chooseFolder(): Promise<AppState>
  /**
   * tickets/ を作り、ルールのファイル（RULES.md・テンプレート・CLAUDE.md・AGENTS.md）がなければ置く
   * @param folder 準備するフォルダ。なければ個人のフォルダ
   */
  initFolder(folder?: FolderId): Promise<AppState>
  /**
   * フォルダを今の場所で開き直す（見つからなかったフォルダを、同期が戻った後に読み直す）。ファイルには触らない
   * @param folder 開き直すフォルダ（開いている一覧にあるもの）
   */
  reopenFolder(folder: FolderId): Promise<AppState>
  /** チームのフォルダを選ぶダイアログを開いて足す。キャンセルしたら今の状態を返す */
  addTeamFolder(): Promise<AppState>
  /** チームのフォルダを設定から外し、監視を止める（フォルダのファイルには触らない） */
  removeTeamFolder(folder: FolderId): Promise<AppState>
  /** フォルダの表示名と色（個人設定）を変える。書いていない項目はそのまま、null の項目は既定に戻す */
  setFolderLook(folder: FolderId, look: FolderLookPatch): Promise<AppState>
  /** チームのフォルダだけの自分の名前を変える（null か空なら、全体の名前に戻す） */
  setFolderUserName(folder: FolderId, userName: string | null): Promise<AppState>
  /**
   * テンプレート（既定は TEMPLATE.md）から新しいチケットを作る。着手日に今日・担当者と作成者に自分の名前を入れる
   * （テンプレートに値が書いてある項目は、テンプレートの値のまま）
   * @param tags 初めに付けるタグ（絞り込みでタグを1つだけ選んでいるときのそのタグ）
   * @param template tasks/templates/tickets/ のテンプレートの名前。null なら既定
   */
  createTicket(tags?: string[], template?: string | null, folder?: FolderId): Promise<CreateResult>
  /** テンプレート（既定は NOTE_TEMPLATE.md）から新しいノートを作る */
  /** ノートを作る（folder を渡さなければ個人のフォルダ。テンプレートと作成者の名前はそのフォルダのもの） */
  createNote(request?: CreateNoteRequest, folder?: FolderId): Promise<CreateResult>
  /** tasks/templates/ のテンプレートの名前を読む */
  listTemplates(folder?: FolderId): Promise<TemplateList>
  /** 前回選んだテンプレート（個人設定）。既定なら null */
  getTemplateChoice(kind: TemplateKind): Promise<string | null>
  setTemplateChoice(kind: TemplateKind, name: string | null): Promise<void>
  /** 使っている AI（個人設定。既定は Claude Code）。「はじめに」とヘルプの起動のしかたの書き分けだけに使う */
  getAiService(): Promise<AiService>
  setAiService(service: AiService): Promise<void>
  /**
   * notes/ の中にフォルダを作る
   * @param parent 作る場所（notes/ の中のフォルダ。空文字なら notes/ の直下）
   * @returns 作ったフォルダ（`案件A/定例` など）
   */
  createNoteFolder(parent: string, name: string, folder?: FolderId): Promise<string>
  /**
   * ノートを notes/ の中の別のフォルダに移す（名前は変えない）
   * @param folder 移す先（空文字なら notes/ の直下）
   * @returns 元のキーから、移した後のキーへの対応（archiveTicket と同じ形）
   */
  moveNote(key: FileKey, folder: string): Promise<KeyMoves>
  /**
   * ノートからチケットを起こし、ノートの「宿題」に書き戻す
   * @param noteBase 画面が最後に読んだノートの中身。ファイルがこれと違えば何もしない
   */
  createTicketFromNote(
    noteKey: FileKey,
    noteBase: string,
    title: string,
    options?: FromNoteRequest
  ): Promise<FromNoteResult>
  /** ルールのファイルが原本と同じかを調べる */
  checkRuleFiles(folder?: FolderId): Promise<RuleFileStatus[]>
  /** 指定したルールのファイルを原本にする（違うものは今のファイルをごみ箱に移してから置く） */
  updateRuleFiles(names: string[], folder?: FolderId): Promise<RuleFileStatus[]>
  /** 完了した繰り返しのチケットの次回分を作る（完了にした操作のあとで呼ぶ） */
  createNextRepeat(key: FileKey): Promise<RepeatResult>
  /** チケットを完了にし（status と done の行だけを変える）、繰り返しがあれば次回分を作る（時間割から） */
  completeTicket(key: FileKey): Promise<RepeatResult>
  /** その日の時間割（days/YYYY-MM-DD.md）といつもの予定（days/routine.md）の中身。ないものは null */
  readDay(date: string): Promise<{ text: string | null; routine: string | null }>
  /**
   * その日の時間割を書き換える。ファイルの今の中身が base と同じときだけ書く（なかったなら base は null）。
   * ファイルがなければ作り、今日か先の日ならいつもの予定を写す
   */
  updateDay(date: string, base: string | null, edit: DayEdit): Promise<SaveResult>
  /** 作業する時間（tasks/days/routine.md の frontmatter の work。0時からの分） */
  getWorkHours(): Promise<WorkHours>
  setWorkHours(hours: WorkHours): Promise<void>
  /** チケット（またはノート）のファイルの中身を読む。ないときは null */
  readTicket(key: FileKey): Promise<string | null>
  /**
   * チケットを保存する。ファイルの今の中身が baseText と同じときだけ書き込む
   * @param force 外部の変更があっても上書きする（ユーザーが「自分の変更を残す」を選んだとき）
   */
  saveTicket(key: FileKey, baseText: string, newText: string, force?: boolean): Promise<SaveResult>
  /** このアプリで作ったばかりで、タイトルも本文も空のままなら削除する。削除したら true */
  discardIfEmpty(key: FileKey): Promise<boolean>
  /**
   * 完了したチケットを、子孫と一緒に archive/ に移す
   * @returns 元のキーから、移した後のキーへの対応
   */
  archiveTicket(key: FileKey): Promise<KeyMoves>
  /** アーカイブしたチケットを、アーカイブしている子孫と一緒に tickets/ に戻す。戻り値は archiveTicket と同じ */
  restoreTicket(key: FileKey): Promise<KeyMoves>
  /**
   * 完了日が cutoff（YYYY-MM-DD）以前のチケットを、まとめて archive/ に移す。戻り値は archiveTicket と同じ
   * @param folders 移すフォルダ（絞り込みで選んでいるもの。archiveFolders）。なければ個人のフォルダだけ
   */
  archiveDoneBefore(cutoff: string, folders?: FolderId[]): Promise<KeyMoves>
  /** チケットを子孫と一緒に OS のごみ箱に移す。移した件数を返す */
  deleteTicket(key: FileKey): Promise<number>
  /** チケットを既定のアプリ（外部のエディタ）で開く */
  openExternal(key: FileKey): Promise<void>
  /**
   * notes/ の下の md 以外のファイルを、既定のアプリで開く（AppState.noteFiles にあるもので、開いてよい拡張子だけ。
   * canOpenNoteFile）。開けない種類なら断る
   */
  openNoteFile(key: FileKey): Promise<void>
  /** notes/ の下の md 以外のファイルを、エクスプローラー（Mac は Finder）で選んだ状態で開く */
  revealNoteFile(key: FileKey): Promise<void>
  /**
   * notes/ の下の PDF・画像の中身を読む（右の欄のプレビュー用。previewTypeOf の種類だけ、PREVIEW_MAX_BYTES まで）。
   * ほかの種類・大きすぎるファイルなら断る
   */
  readNoteFile(key: FileKey): Promise<Uint8Array>
  /** tasks/ フォルダをエクスプローラーで開く */
  revealFolder(folder?: FolderId): Promise<void>
  /** 保存した一覧の並び順（個人設定）。保存していなければ null */
  getListSort(): Promise<ListSort | null>
  setListSort(sort: ListSort): Promise<void>
  /** 前回の絞り込み（個人設定）。保存していなければ null */
  getListFilter(): Promise<ListFilter | null>
  setListFilter(filter: ListFilter): Promise<void>
  /** 画面ごとの編集画面の幅（個人設定）。動かしていない画面は入らない */
  getPaneWidths(): Promise<PaneWidths>
  /** 編集画面の幅を保存する。null なら初めの幅に戻す */
  setPaneWidth(view: PaneView, width: number | null): Promise<void>
  /** 自分の名前（個人設定）。新しく作るチケットの作成者に入れる。未設定なら空文字 */
  getUserName(): Promise<string>
  /** 自分の名前を保存する。前後の空白を除いた、保存した名前を返す */
  setUserName(userName: string): Promise<string>
  /**
   * 設定ボタンへの案内が要るか。初めての起動なら first、バージョンアップでルールのファイルが原本と違えば rules-updated、
   * 要らなければ null（そのときは今の版を覚える）。tasks/ のフォルダが使える状態になってから呼ぶ
   */
  getOnboarding(): Promise<Onboarding | null>
  /** チケット・ノート・アーカイブを、タイトルと本文から探す */
  search(query: string, options: SearchOptions): Promise<SearchHit[]>
  /** ノートの点検（切れたリンク・見直していない知識など）。呼ぶたびにファイルを読む。結果はファイルに書かない */
  lint(folder?: FolderId): Promise<LintItem[]>
  /** そのチケット・ノートへのリンク（本文の md のリンクと ID）があるファイル */
  backlinks(key: FileKey): Promise<Backlink[]>
  /**
   * 点検で見つけたずれたリンクを、リンク先の今のファイルへの相対パスに書き換える
   * @param href ファイルに書いてあるリンク先（LintItem.href）
   */
  fixLink(key: FileKey, href: string): Promise<void>
  /** 点検し直し、結果を md の箇条書きにしてクリップボードに入れる（ファイルには書かない）。見つかった件数を返す */
  copyLintReport(folder?: FolderId): Promise<number>
  /** ヘルプの「AI に頼む文」（help.ts の id）をクリップボードに入れる */
  copyHelpPrompt(id: string): Promise<void>
  /** ノートからタスクを起こしてもらう、AI に頼む文（help.ts の notePromptText）をクリップボードに入れる */
  copyNotePrompt(noteKey: FileKey): Promise<void>
  /** 今の tasks/ のフォルダの場所をクリップボードに入れる（AI をそこで起動してもらうため） */
  copyTasksDir(folder?: FolderId): Promise<void>
  /** 案内を閉じた（または設定を開いた）。今の版を覚え、次からは出さない */
  dismissOnboarding(): Promise<void>
  /** タグの色（色相 0〜359）を tasks/TAGS.md に書く。null なら指定を外す（名前から決める色に戻す） */
  setTagColor(tag: string, hue: number | null): Promise<void>
}

/** IPC のチャンネル名 */
export const IPC = {
  getState: 'mokkan:get-state',
  stateChanged: 'mokkan:state-changed',
  chooseFolder: 'mokkan:choose-folder',
  initFolder: 'mokkan:init-folder',
  reopenFolder: 'mokkan:reopen-folder',
  addTeamFolder: 'mokkan:add-team-folder',
  removeTeamFolder: 'mokkan:remove-team-folder',
  setFolderLook: 'mokkan:set-folder-look',
  setFolderUserName: 'mokkan:set-folder-user-name',
  createTicket: 'mokkan:create-ticket',
  createNote: 'mokkan:create-note',
  listTemplates: 'mokkan:list-templates',
  getTemplateChoice: 'mokkan:get-template-choice',
  setTemplateChoice: 'mokkan:set-template-choice',
  getAiService: 'mokkan:get-ai-service',
  setAiService: 'mokkan:set-ai-service',
  createNoteFolder: 'mokkan:create-note-folder',
  moveNote: 'mokkan:move-note',
  createTicketFromNote: 'mokkan:create-ticket-from-note',
  checkRuleFiles: 'mokkan:check-rule-files',
  updateRuleFiles: 'mokkan:update-rule-files',
  createNextRepeat: 'mokkan:create-next-repeat',
  completeTicket: 'mokkan:complete-ticket',
  readDay: 'mokkan:read-day',
  updateDay: 'mokkan:update-day',
  getWorkHours: 'mokkan:get-work-hours',
  setWorkHours: 'mokkan:set-work-hours',
  readTicket: 'mokkan:read-ticket',
  saveTicket: 'mokkan:save-ticket',
  discardIfEmpty: 'mokkan:discard-if-empty',
  archiveTicket: 'mokkan:archive-ticket',
  restoreTicket: 'mokkan:restore-ticket',
  archiveDoneBefore: 'mokkan:archive-done-before',
  deleteTicket: 'mokkan:delete-ticket',
  openExternal: 'mokkan:open-external',
  openNoteFile: 'mokkan:open-note-file',
  revealNoteFile: 'mokkan:reveal-note-file',
  readNoteFile: 'mokkan:read-note-file',
  revealFolder: 'mokkan:reveal-folder',
  getListSort: 'mokkan:get-list-sort',
  setListSort: 'mokkan:set-list-sort',
  getListFilter: 'mokkan:get-list-filter',
  setListFilter: 'mokkan:set-list-filter',
  getPaneWidths: 'mokkan:get-pane-widths',
  setPaneWidth: 'mokkan:set-pane-width',
  getUserName: 'mokkan:get-user-name',
  setUserName: 'mokkan:set-user-name',
  setTagColor: 'mokkan:set-tag-color',
  getOnboarding: 'mokkan:get-onboarding',
  dismissOnboarding: 'mokkan:dismiss-onboarding',
  search: 'mokkan:search',
  lint: 'mokkan:lint',
  backlinks: 'mokkan:backlinks',
  fixLink: 'mokkan:fix-link',
  copyLintReport: 'mokkan:copy-lint-report',
  copyHelpPrompt: 'mokkan:copy-help-prompt',
  copyNotePrompt: 'mokkan:copy-note-prompt',
  copyTasksDir: 'mokkan:copy-tasks-dir'
} as const
