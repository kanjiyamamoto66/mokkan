// 開いているフォルダ（tasks/）の一覧。個人のフォルダ1つと、チームのフォルダ0個以上を、フォルダの ID ごとの
// TaskStore で持ち、キーからフォルダを選んで呼び出す。画面には、すべてのフォルダを合わせた状態を送る
// （docs/architecture.md の「フォルダの一覧の役」）

import type { AppState, FolderState, KeyMoves, KeyRef, PathRef } from '../shared/api'
import {
  PERSONAL_FOLDER,
  fileKey,
  isFileKey,
  splitFileKey,
  type FileKey,
  type FolderId
} from '../shared/folder'
import { mergeTagColors, type FolderInfo, type FolderKind } from '../shared/folders'
import type { TaskStore, TaskStoreOptions } from './taskStore'

/** FolderRegistry が TaskStore に求めるもの（テストでは偽物を渡す） */
export type FolderStore = Pick<
  TaskStore,
  'start' | 'stop' | 'discardAllEmpty' | 'renameUntitledFiles' | 'getState'
>

/** 開くフォルダ（設定から作る。個人のフォルダが先頭、チームのフォルダは設定の順） */
export interface FolderConfig {
  id: FolderId
  kind: FolderKind
  /** フォルダの場所。個人のフォルダがまだ選ばれていなければ null */
  path: string | null
  /** 表示名と色（個人設定。既定はフォルダの名前と、そこから決める色） */
  label: string
  hue: number
  /** 色を選んでいるか（false なら表示名から決めた色） */
  hueChosen: boolean
  /** このフォルダで使う自分の名前（作成者・起動時の名前の付け足し）。既定は全体の名前 */
  userName: string
  /** このフォルダだけの自分の名前（チームのフォルダの個人設定）。なければ null */
  ownUserName: string | null
}

export interface FolderRegistryDeps<S extends FolderStore> {
  /** 開くフォルダの一覧（呼ぶたびに今の設定から作る） */
  configs: () => FolderConfig[]
  /** TaskStore を作る（ごみ箱など外とのやり取りは、ここで渡す） */
  createStore: (
    dir: string | null,
    onChange: (state: FolderState) => void,
    options: TaskStoreOptions
  ) => S
  /** 状態が変わったとき（画面に送る） */
  onChange: (state: AppState) => void
}

/** まだ何も読み込んでいないフォルダの状態 */
function emptyFolderState(tasksDir: string | null): FolderState {
  return {
    tasksDir,
    folderStatus: tasksDir ? 'missing' : 'unset',
    tickets: [],
    notes: [],
    noteFolders: [],
    noteFiles: [],
    tagColors: {},
    tagFile: { error: null, conflicts: [] },
    members: null,
    memberFile: { error: null, conflicts: [] },
    renamedOnStart: 0,
    days: {}
  }
}

/**
 * フォルダごとの状態を、画面に送る1つの状態にする（個人のフォルダが先頭の並びで渡す）
 * 個人のフォルダの場所・状態・ノートのフォルダ・時間割はそのまま、チケット・ノート・notes/ の下のファイルはすべてのフォルダを合わせる
 */
export function mergeFolderStates(
  folders: ReadonlyArray<{ config: FolderConfig; state: FolderState }>
): AppState {
  const personal =
    folders.find((f) => f.config.id === PERSONAL_FOLDER)?.state ?? emptyFolderState(null)
  const infos: FolderInfo[] = folders.map(({ config, state }) => ({
    id: config.id,
    kind: config.kind,
    label: config.label,
    hue: config.hue,
    hueChosen: config.hueChosen,
    userName: config.userName,
    ownUserName: config.ownUserName,
    tasksDir: state.tasksDir,
    status: state.folderStatus,
    renamedOnStart: state.renamedOnStart,
    noteFolders: state.noteFolders,
    tagFile: state.tagFile,
    members: state.members,
    memberFile: state.memberFile
  }))
  return {
    folders: infos,
    tasksDir: personal.tasksDir,
    folderStatus: personal.folderStatus,
    tickets: folders.flatMap((f) => f.state.tickets),
    notes: folders.flatMap((f) => f.state.notes),
    noteFiles: folders.flatMap((f) => f.state.noteFiles),
    noteFolders: personal.noteFolders,
    tagColors: mergeTagColors(
      folders.map((f) => ({ kind: f.config.kind, tagColors: f.state.tagColors }))
    ),
    renamedOnStart: folders.reduce((sum, f) => sum + f.state.renamedOnStart, 0),
    days: personal.days
  }
}

export class FolderRegistry<S extends FolderStore = TaskStore> {
  private readonly stores = new Map<FolderId, S>()

  constructor(private readonly deps: FolderRegistryDeps<S>) {}

  /** 個人のフォルダを開いているか（起動の途中・終わった後は false） */
  get ready(): boolean {
    return this.stores.has(PERSONAL_FOLDER)
  }

  /** そのフォルダの TaskStore */
  get(folder: FolderId): S {
    const store = this.stores.get(folder)
    if (!store) throw new Error('まだ準備ができていません')
    return store
  }

  /** 個人のフォルダの TaskStore */
  personal(): S {
    return this.get(PERSONAL_FOLDER)
  }

  /**
   * そのフォルダで使う自分の名前（作成者・完了した人など。チームのフォルダは上書きできる）
   * @throws 設定にないフォルダ
   */
  userNameOf(folder: FolderId): string {
    const config = this.deps.configs().find((c) => c.id === folder)
    if (!config) throw new Error('設定にないフォルダです')
    return config.userName
  }

  /** 開いているフォルダ（設定の順） */
  openFolders(): Array<{ folder: FolderId; store: S }> {
    return this.deps.configs().flatMap((c) => {
      const store = this.stores.get(c.id)
      return store ? [{ folder: c.id, store }] : []
    })
  }

  /**
   * キーから、フォルダの TaskStore とフォルダの中のパスを選ぶ
   * @throws キーの形でない・開いていないフォルダのキー
   */
  resolve(key: unknown): { store: S; folder: FolderId; path: string } {
    if (typeof key !== 'string' || !isFileKey(key)) {
      throw new Error('ファイルのキーが正しくありません')
    }
    const { folder, path } = splitFileKey(key)
    return { store: this.get(folder), folder, path }
  }

  /** 画面に送る状態（すべてのフォルダを合わせたもの） */
  getState(): AppState {
    return mergeFolderStates(
      this.deps.configs().flatMap((config) => {
        const store = this.stores.get(config.id)
        return store ? [{ config, state: store.getState() }] : []
      })
    )
  }

  /**
   * フォルダを今の設定の場所で開き直す（読み込みと監視をやり直す）。起動時と、フォルダを選び直したり準備したりしたとき
   * 読み込んだ後に1回だけ、ID だけのファイル名に見出しを付け足す（チームのフォルダでは、作成者が自分のものだけ）
   */
  async restart(folder: FolderId = PERSONAL_FOLDER): Promise<AppState> {
    const config = this.deps.configs().find((c) => c.id === folder)
    if (!config) throw new Error('設定にないフォルダです')
    // 作り直すまでは、前の TaskStore に呼び出しを渡す
    const old = this.stores.get(folder)
    await old?.discardAllEmpty()
    await old?.stop()
    const store = this.deps.createStore(config.path, () => this.emit(), { folderId: folder })
    this.stores.set(folder, store)
    try {
      await store.start()
      await store.renameUntitledFiles(config.userName, config.kind === 'team')
    } catch (error) {
      console.error('[mokkan] tasks フォルダを読み込めませんでした', error)
    }
    const state = this.getState()
    this.deps.onChange(state)
    return state
  }

  /**
   * 設定のフォルダの一覧に合わせる。設定にあって開いていないフォルダを開き、設定から外したフォルダを閉じる
   * （開いているフォルダはそのまま。個人のフォルダを開き直すのは restart）
   */
  async sync(): Promise<AppState> {
    const configs = this.deps.configs()
    for (const folder of [...this.stores.keys()]) {
      if (!configs.some((c) => c.id === folder)) await this.close(folder)
    }
    for (const config of configs) {
      if (!this.stores.has(config.id)) await this.restart(config.id)
    }
    const state = this.getState()
    this.deps.onChange(state)
    return state
  }

  /** フォルダを閉じる（作ったまま空で残っているものを片付けて、監視を止める。ファイルには触らない） */
  private async close(folder: FolderId): Promise<void> {
    const store = this.stores.get(folder)
    if (!store) return
    this.stores.delete(folder)
    try {
      await store.discardAllEmpty()
    } catch (error) {
      console.error('[mokkan] フォルダを閉じる前の片付けに失敗しました', error)
    }
    await store.stop()
  }

  /** すべてのフォルダの、作ったまま空で残っているチケットを片付けて、監視を止める（終了の前） */
  async closeAll(): Promise<void> {
    for (const store of this.stores.values()) {
      try {
        await store.discardAllEmpty()
      } catch (error) {
        console.error('[mokkan] 終了前の片付けに失敗しました', error)
      }
      await store.stop()
    }
  }

  private emit(): void {
    if (this.ready) this.deps.onChange(this.getState())
  }
}

// ---- TaskStore が返したフォルダの中のパスを、画面に渡すキーに変える ----

/** 作った・移したファイルのパス（PathRef）を、キー（KeyRef）にする。ほかの項目はそのまま */
export function toKeyRef<T extends PathRef>(
  folder: FolderId,
  result: T
): Omit<T, 'fileName'> & KeyRef {
  const { fileName, ...rest } = result
  return { ...rest, key: fileKey(folder, fileName) }
}

/** status ごとに PathRef を持つかが違う結果（RepeatResult・FromNoteResult）を、キーの形にする */
export function toKeyResult<T extends { status: string }>(
  folder: FolderId,
  result: T
): T extends PathRef ? Omit<T, 'fileName'> & KeyRef : T {
  return ('fileName' in result ? toKeyRef(folder, result as T & PathRef) : result) as never
}

/** 移したファイルの対応（元のパス → 移した後のパス）を、キーの対応にする */
export function toKeyMoves(folder: FolderId, moves: Record<string, string>): KeyMoves {
  const result: Record<FileKey, FileKey> = {}
  for (const [from, to] of Object.entries(moves)) {
    result[fileKey(folder, from)] = fileKey(folder, to)
  }
  return result
}
