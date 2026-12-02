import { app, shell, BrowserWindow, clipboard, dialog, ipcMain, Menu, session } from 'electron'
import { join } from 'path'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import icon from '../../resources/icon.png?asset'
import { IPC, type AppState } from '../shared/api'
import { PERSONAL_FOLDER, fileKey } from '../shared/folder'
import { applyFolderLook, defaultFolderLabel, folderLook, spreadHues } from '../shared/folders'
import { DEFAULT_WORK_HOURS } from '../shared/day'
import { lintToMarkdown } from '../shared/lint'
import { formatDate } from '../shared/ticket'
import {
  getAiService,
  getLastVersion,
  getListFilter,
  getListSort,
  getPaneWidths,
  getPersonalFolderPrefs,
  getTasksDir,
  getTeamFolders,
  getTemplateChoice,
  getUserName,
  saveAiService,
  saveLastVersion,
  saveListFilter,
  saveListSort,
  savePaneWidth,
  savePersonalFolderPrefs,
  saveTasksDir,
  saveTeamFolders,
  saveTemplateChoice,
  saveUserName
} from './settings'
import {
  helpHandlers,
  isExternalUrl,
  normalizeCreateNoteRequest,
  normalizeDayEdit,
  normalizeFolderLook,
  normalizeFromNoteOptions,
  normalizeTag,
  normalizeTemplateName,
  normalizeTitle,
  normalizeUserName,
  navigationAction,
  noteFileHandlers,
  onboardingHandlers,
  optionalFolderId,
  requireDate,
  requireFolderId,
  requireString,
  requireStringArray,
  settingsHandlers,
  ticketHandlers
} from './ipc'
import type { DayStore } from './store/dayStore'
import { FolderRegistry, toKeyResult, type FolderConfig } from './folderRegistry'
import { sameFolder, teamFolderId } from './folderIds'
import { TaskStore } from './taskStore'

// 開発中は設定やキャッシュを配布版と分ける（%APPDATA%\mokkan-dev）
if (!app.isPackaged) {
  app.setPath('userData', join(app.getPath('appData'), 'mokkan-dev'))
}

// 同じ tasks/ を2つのウィンドウで監視・保存しないよう、起動は1つだけにする。
// 2つ目に起動されたら、すでに開いているウィンドウを前に出して終わる。
// ロックは userData ごとなので、開発版（mokkan-dev）とインストール版は同時に動かせる
const isPrimaryInstance = app.requestSingleInstanceLock()
if (!isPrimaryInstance) {
  app.quit()
}

let mainWindow: BrowserWindow | null = null

function sendState(state: AppState): void {
  mainWindow?.webContents.send(IPC.stateChanged, state)
}

/**
 * 開くフォルダの一覧（個人のフォルダが先頭、チームのフォルダは設定の順）。表示名と色は個人設定。
 * 表示名の既定は、個人のフォルダが「個人」、チームのフォルダがフォルダの名前（`tasks` なら1つ上のフォルダの名前）。
 * 色を選んでいないフォルダの色は、ほかのフォルダの色から離す（spreadHues）。
 * 自分の名前は全体の名前を既定にし、チームのフォルダごとに上書きできる。
 * 個人のフォルダと同じ場所・ほかのチームのフォルダと同じ場所のチームのフォルダは開かない（足すときにも断る）
 */
function folderConfigs(): FolderConfig[] {
  const personalDir = getTasksDir()
  const userName = getUserName()
  const personal: FolderConfig = {
    id: PERSONAL_FOLDER,
    kind: 'personal',
    path: personalDir,
    ...folderLook(getPersonalFolderPrefs(), '個人'),
    userName,
    ownUserName: null
  }
  const teams: FolderConfig[] = []
  for (const team of getTeamFolders()) {
    const id = teamFolderId(team.path)
    if (teams.some((t) => t.id === id)) continue
    if (personalDir && sameFolder(team.path, personalDir)) continue
    teams.push({
      id,
      kind: 'team',
      path: team.path,
      ...folderLook(team, defaultFolderLabel(team.path)),
      userName: team.userName ?? userName,
      ownUserName: team.userName ?? null
    })
  }
  return spreadHues([personal, ...teams])
}

/** フォルダを選ぶダイアログを開く。キャンセルしたら null */
async function pickFolder(title: string): Promise<string | null> {
  const options: Electron.OpenDialogOptions = {
    title,
    properties: ['openDirectory', 'createDirectory']
  }
  const result = mainWindow
    ? await dialog.showOpenDialog(mainWindow, options)
    : await dialog.showOpenDialog(options)
  return result.canceled || result.filePaths.length === 0 ? null : result.filePaths[0]
}

// 開いているフォルダ（個人のフォルダとチームのフォルダ）。呼び出しはキーからフォルダを選んで TaskStore に渡す
const folders = new FolderRegistry({
  configs: folderConfigs,
  // 削除は OS のごみ箱に移す（同期フォルダなら、同期サービスの側でも戻せることが多い）
  createStore: (dir, onChange, options) =>
    new TaskStore(dir, onChange, { ...options, trash: (path) => shell.trashItem(path) }),
  onChange: sendState
})

app.on('second-instance', () => {
  // Mac はウィンドウを閉じてもアプリが残るので、ウィンドウがなければ作り直す
  if (!mainWindow) {
    if (app.isReady() && folders.ready) createWindow()
    return
  }
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.focus()
})

function registerIpc(): void {
  ipcMain.handle(IPC.getState, () => folders.getState())

  // 個人のフォルダを選び直す。チームのフォルダはそのまま
  ipcMain.handle(IPC.chooseFolder, async () => {
    const dir = await pickFolder('個人の tasks フォルダを選ぶ')
    if (!dir) return folders.getState()
    if (getTeamFolders().some((t) => sameFolder(t.path, dir))) {
      throw new Error('チームのフォルダと同じ場所は、個人のフォルダにできません')
    }
    saveTasksDir(dir)
    return folders.restart(PERSONAL_FOLDER)
  })

  ipcMain.handle(IPC.initFolder, async (_, folder: unknown) => {
    const id = folder === undefined ? PERSONAL_FOLDER : requireFolderId(folder)
    await folders.get(id).initFolder()
    return folders.restart(id)
  })

  // フォルダを今の場所で開き直す（同期が外れて見つからなかったフォルダを、戻った後に読み直す。ファイルには触らない）
  ipcMain.handle(IPC.reopenFolder, (_, folder: unknown) => folders.restart(requireFolderId(folder)))

  // チームのフォルダを足す。個人のフォルダや、すでに足したフォルダと同じ場所は断る
  ipcMain.handle(IPC.addTeamFolder, async () => {
    const dir = await pickFolder('チームの tasks フォルダを選ぶ')
    if (!dir) return folders.getState()
    const personalDir = getTasksDir()
    if (personalDir && sameFolder(dir, personalDir)) {
      throw new Error('個人のフォルダと同じ場所です。チームのフォルダには別の場所を選んでください')
    }
    const teams = getTeamFolders()
    if (teams.some((t) => sameFolder(t.path, dir))) {
      throw new Error('このフォルダは、すでにチームのフォルダに入っています')
    }
    saveTeamFolders([...teams, { path: dir }])
    return folders.sync()
  })

  // チームのフォルダを外す（設定から外して監視を止めるだけ。フォルダのファイルには触らない）
  ipcMain.handle(IPC.removeTeamFolder, async (_, folder: unknown) => {
    const id = requireFolderId(folder)
    if (id === PERSONAL_FOLDER) throw new Error('個人のフォルダは外せません')
    saveTeamFolders(getTeamFolders().filter((t) => teamFolderId(t.path) !== id))
    return folders.sync()
  })

  // フォルダの表示名と色（個人設定）。表示が変わるだけなので、フォルダは開き直さない
  ipcMain.handle(IPC.setFolderLook, (_, folder: unknown, look: unknown) => {
    const id = requireFolderId(folder)
    const patch = normalizeFolderLook(look)
    if (id === PERSONAL_FOLDER) {
      savePersonalFolderPrefs(applyFolderLook(getPersonalFolderPrefs(), patch))
    } else {
      const teams = getTeamFolders()
      const index = teams.findIndex((t) => teamFolderId(t.path) === id)
      if (index < 0) throw new Error('設定にないフォルダです')
      const { path, ...prefs } = teams[index]
      teams[index] = { path, ...applyFolderLook(prefs, patch) }
      saveTeamFolders(teams)
    }
    const state = folders.getState()
    sendState(state)
    return state
  })

  // チームのフォルダだけの自分の名前（個人設定）。null か空なら全体の名前に戻す。
  // 開き直さない（起動時の名前の付け足しは、次に開いたときから新しい名前で行う）
  ipcMain.handle(IPC.setFolderUserName, (_, folder: unknown, userName: unknown) => {
    const id = requireFolderId(folder)
    if (id === PERSONAL_FOLDER) {
      throw new Error('個人のフォルダの名前は、設定の「自分の名前」で変えてください')
    }
    const name = userName === null ? '' : normalizeUserName(userName)
    const teams = getTeamFolders()
    const index = teams.findIndex((t) => teamFolderId(t.path) === id)
    if (index < 0) throw new Error('設定にないフォルダです')
    const next = { ...teams[index] }
    delete next.userName
    if (name !== '') next.userName = name
    teams[index] = next
    saveTeamFolders(teams)
    const state = folders.getState()
    sendState(state)
    return state
  })

  // 作成者には、作る先のフォルダの自分の名前を入れる
  // 作る先は、画面が絞り込みから決めて渡す（渡されていなければ個人のフォルダ）。テンプレートはそのフォルダのもの
  // 絞り込みでタグを1つだけ選んでいるときは、そのタグを初めの値にする（画面から渡す）
  ipcMain.handle(IPC.createTicket, async (_, tags: unknown, template: unknown, folder: unknown) => {
    const id = optionalFolderId(folder)
    return {
      key: fileKey(
        id,
        await folders
          .get(id)
          .createTicket(
            folders.userNameOf(id),
            tags === undefined ? [] : requireStringArray(tags, 'tags').map(normalizeTag),
            normalizeTemplateName(template)
          )
      )
    }
  })
  // ノートは、ノートの画面の木で選んでいる mokkan のフォルダに作る（渡されなければ個人のフォルダ。
  // 時間割の議事メモは個人のフォルダ）。テンプレートと作成者の名前は、そのフォルダのもの
  ipcMain.handle(IPC.createNote, async (_, request: unknown, folder: unknown) => {
    const id = optionalFolderId(folder)
    return {
      key: fileKey(
        id,
        await folders
          .get(id)
          .createNote(folders.userNameOf(id), normalizeCreateNoteRequest(request))
      )
    }
  })
  // チケットは、ノートと同じフォルダに作る
  ipcMain.handle(
    IPC.createTicketFromNote,
    async (_, noteKey: unknown, noteBase: unknown, title: unknown, options: unknown) => {
      const { store, folder, path } = folders.resolve(noteKey)
      const result = await store.createTicketFromNote(
        path,
        requireString(noteBase, 'noteBase'),
        normalizeTitle(title),
        folders.userNameOf(folder),
        normalizeFromNoteOptions(options)
      )
      return toKeyResult(folder, result)
    }
  )
  ipcMain.handle(IPC.createNextRepeat, async (_, key: unknown) => {
    const { store, folder, path } = folders.resolve(key)
    return toKeyResult(folder, await store.createNextRepeat(path, folders.userNameOf(folder)))
  })
  ipcMain.handle(IPC.completeTicket, async (_, key: unknown) => {
    const { store, folder, path } = folders.resolve(key)
    return toKeyResult(
      folder,
      await store.completeTicket(path, formatDate(new Date()), folders.userNameOf(folder))
    )
  })
  // 時間割（days/）は個人のフォルダだけに置く（TaskStore.days）
  const personalDays = (): DayStore => {
    const days = folders.personal().days
    if (!days) throw new Error('tasks フォルダが使える状態ではありません')
    return days
  }
  ipcMain.handle(IPC.readDay, (_, date: unknown) => personalDays().readDay(requireDate(date)))
  ipcMain.handle(IPC.updateDay, (_, date: unknown, base: unknown, edit: unknown) =>
    personalDays().updateDay(
      requireDate(date),
      base === null ? null : requireString(base, 'base'),
      normalizeDayEdit(edit),
      formatDate(new Date())
    )
  )

  const handlers = {
    ...ticketHandlers(folders, (path) => shell.openPath(path)),
    ...noteFileHandlers(folders, {
      openPath: (path) => shell.openPath(path),
      showItemInFolder: (path) => shell.showItemInFolder(path)
    }),
    ...helpHandlers(
      (text) => clipboard.writeText(text),
      (key) => {
        try {
          const { store, path } = folders.resolve(key)
          return store.getState().notes.some((n) => n.fileName === path) ? path : null
        } catch {
          return null
        }
      }
    ),
    ...settingsHandlers({
      getListSort,
      saveListSort,
      getListFilter,
      saveListFilter,
      getPaneWidths,
      savePaneWidth,
      getUserName,
      // 全体の名前は、名前を上書きしていないフォルダの名前にもなるので、画面に状態を送り直す
      saveUserName: (name) => {
        saveUserName(name)
        sendState(folders.getState())
      },
      getTemplateChoice,
      saveTemplateChoice,
      getAiService,
      saveAiService,
      // フォルダが選ばれていなければ、作業する時間は既定（9:00〜18:00）
      getWorkHours: async () =>
        (await folders.personal().days?.readWorkHours()) ?? DEFAULT_WORK_HOURS,
      saveWorkHours: (hours) => personalDays().saveWorkHours(hours)
    })
  }
  for (const [channel, handler] of Object.entries(handlers)) {
    ipcMain.handle(channel, (_, ...args: unknown[]) => handler(...args))
  }

  // 設定ボタンへの案内。案内が要らなければ、その場で今の版を覚える
  const onboarding = onboardingHandlers({
    version: app.getVersion(),
    getLastVersion,
    saveLastVersion,
    getUserName,
    // 個人のフォルダと、使える状態のチームのフォルダの、どれかのルールのファイルが原本と違えば案内する
    // （個人のフォルダが使えないときは、確かめられずに失敗し、次の起動で確かめ直す）
    checkRuleFiles: async () => {
      const stores = folders
        .openFolders()
        .filter(
          ({ folder, store }) =>
            folder === PERSONAL_FOLDER || store.getState().folderStatus === 'ready'
        )
      return (await Promise.all(stores.map(({ store }) => store.checkRuleFiles()))).flat()
    }
  })
  for (const [channel, handler] of Object.entries(onboarding)) {
    ipcMain.handle(channel, (_, ...args: unknown[]) => handler(...args))
  }

  // 点検の結果を md にしてクリップボードに入れる（ファイルには書かない）。
  // 画面から任意の文字を受け取らないよう、裏方で点検し直して md を作る。
  // 画面の navigator.clipboard は、権限をすべて断っている（下の setPermissionCheckHandler）ので使えない
  ipcMain.handle(IPC.copyLintReport, async (_, folder: unknown) => {
    const items = await folders.get(optionalFolderId(folder)).lint()
    clipboard.writeText(lintToMarkdown(items, formatDate(new Date())))
    return items.length
  })

  // 文は画面から受け取らず、裏方がそのフォルダ（渡されなければ個人のフォルダ）の場所を書く
  ipcMain.handle(IPC.copyTasksDir, (_, folder: unknown) => {
    const tasksDir = folders.get(optionalFolderId(folder)).getState().tasksDir
    if (!tasksDir) throw new Error('tasks/ のフォルダが選ばれていません')
    clipboard.writeText(tasksDir)
  })

  ipcMain.handle(IPC.revealFolder, async (_, folder: unknown) => {
    const tasksDir = folders.get(optionalFolderId(folder)).getState().tasksDir
    if (tasksDir) await shell.openPath(tasksDir)
  })
}

/** ウィンドウのタイトル。開発版は (dev) を付けて、インストール版と見分けられるようにする */
function windowTitle(): string {
  return `mokkan ${app.getVersion()}${app.isPackaged ? '' : ' (dev)'}`
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    // 上の帯は、ボタンをすべてアイコンだけにすると画面の幅 740px まで1行に収まる（表示の切り替えは5つ）。
    // それより狭めると「＋ 新規」が画面の外に出るので、窓はここまでにする。minWidth は枠を含む幅なので、
    // Windows の枠（左右で十数 px）の分を足しておく
    minWidth: 760,
    show: false,
    autoHideMenuBar: true,
    title: windowTitle(),
    ...(process.platform === 'linux' ? { icon } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      // preload は CommonJS で出力し、@electron-toolkit/preload も同梱している（electron.vite.config.ts）ので
      // sandbox の中でも動く。preload で Node の機能が要るようになったら、裏方に IPC で頼むこと
      sandbox: true,
      // notes/ の下の PDF を右の欄に出すのに、Chromium の PDF ビューアを使う（blob: の URL を iframe で読む）
      plugins: true
    }
  })

  // index.html の <title> で、バージョンのないタイトルに上書きされないようにする
  mainWindow.on('page-title-updated', (event) => {
    event.preventDefault()
  })

  mainWindow.on('ready-to-show', () => {
    mainWindow?.show()
  })

  mainWindow.on('closed', () => {
    mainWindow = null
  })

  // 新しいウィンドウは作らず、http/https のリンクだけを既定のブラウザで開く。
  // file: などは開くとファイルやプログラムが実行されうるので無視する
  mainWindow.webContents.setWindowOpenHandler((details) => {
    if (isExternalUrl(details.url)) {
      shell.openExternal(details.url).catch((error) => {
        console.error(`[mokkan] ${details.url} を開けませんでした`, error)
      })
    } else {
      console.warn(`[mokkan] http/https 以外のリンクは開きません：${details.url}`)
    }
    return { action: 'deny' }
  })

  // 画面は1ページだけで、ページを移ることはない。HTML ファイルをウィンドウにドラッグしたときなどに
  // ほかのページへ移ると、そのページからも preload の window.api（ファイルの読み書き）が使えてしまうので止める。
  // 右の欄の PDF の中の http/https のリンクは、主の窓を移そうとするので、止めて既定のブラウザで開く（navigationAction）
  mainWindow.webContents.on('will-navigate', (event) => {
    const contents = mainWindow?.webContents
    if (!contents) return
    const action = navigationAction(
      event.url,
      contents.getURL(),
      contents.mainFrame.framesInSubtree.map((f) => f.url)
    )
    if (action === 'allow') return
    event.preventDefault()
    if (action === 'external') {
      shell.openExternal(event.url).catch((error) => {
        console.error(`[mokkan] ${event.url} を開けませんでした`, error)
      })
    } else {
      console.warn(`[mokkan] ページの移動を止めました：${event.url}`)
    }
  })

  // HMR for renderer base on electron-vite cli.
  // Load the remote URL for development or the local html file for production.
  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

app.whenReady().then(async () => {
  // app.quit() は待たずに戻るので、2つ目の起動では読み込みも監視も始めない
  if (!isPrimaryInstance) return

  electronApp.setAppUserModelId('com.kanjiyamamoto66.mokkan')

  // カメラ・マイク・通知・位置などの権限は使わないので、求められてもすべて断る
  session.defaultSession.setPermissionRequestHandler((_, __, callback) => callback(false))
  session.defaultSession.setPermissionCheckHandler(() => false)

  // アプリはファイルをダウンロードしない。右の欄の PDF ビューアの保存ボタンもここに来るので止める
  // （元のファイルはすでにフォルダにあり、別の場所にコピーを作らせないため。印刷は通す）
  session.defaultSession.on('will-download', (event, item) => {
    event.preventDefault()
    console.warn(`[mokkan] ダウンロードを止めました：${item.getURL().slice(0, 80)}`)
  })

  // Default open or close DevTools by F12 in development
  // and ignore CommandOrControl + R in production.
  // see https://github.com/alex8088/electron-toolkit/tree/master/packages/utils
  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  // Mac はアプリのメニューがないと、コピー・貼り付け・元に戻すなどのショートカットが効かない。
  // Electron の既定のメニューには再読み込みや開発者ツールもあるので、要るものだけにする
  // （ファイル＝閉じる ⌘W、表示＝フルスクリーン ⌃⌘F。Mac の windowMenu には「閉じる」が入らない）
  if (process.platform === 'darwin') {
    Menu.setApplicationMenu(
      Menu.buildFromTemplate([
        { role: 'appMenu' },
        { role: 'fileMenu' },
        { role: 'editMenu' },
        { label: '表示', submenu: [{ role: 'togglefullscreen' }] },
        { role: 'windowMenu' }
      ])
    )
  }

  registerIpc()
  await folders.restart(PERSONAL_FOLDER)
  // チームのフォルダは、見つからないものがあっても個人のフォルダとほかのフォルダは使えるようにする
  await folders.sync()
  createWindow()

  app.on('activate', function () {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

// 終了する前に、作ったまま空で残っているチケットを片付ける
let cleanedUp = false
app.on('before-quit', (event) => {
  if (cleanedUp || !folders.ready) return
  event.preventDefault()
  void folders.closeAll().finally(() => {
    cleanedUp = true
    app.quit()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
