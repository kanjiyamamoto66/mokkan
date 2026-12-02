# コードの作り

mokkan のコードの層と、層をまたぐときの決まりです。ファイルごとの役目の一覧は `CLAUDE.md` の「コードの置き場所」にあります。ここには、ファイルが増えても変わらない決まりを書きます。

## 層

コードは `src/` の下の4つの層に分かれます。矢印は「import してよい」向きです。

```text
src/renderer（画面）──┐
                      ├──▶ src/shared（ファイルに触らない処理と型）
src/main（裏方）──────┤
src/preload ──────────┘
```

| 層 | 役目 | 動く場所 | import してよいもの |
| --- | --- | --- | --- |
| `src/shared` | 画面と裏方の両方から使う、ファイルに触らない処理と、IPC の型（`api.ts`） | 裏方・画面・Node の上のテスト | `src/shared` の中・ファイルに触らないパッケージ（`yaml`・`unified`・`remark-*` など） |
| `src/main` | ファイルの読み書きと監視、設定、ウィンドウ、IPC の受け口 | Electron の main プロセス（Node） | `src/shared`・Node の組み込み・electron・chokidar など |
| `src/preload` | 画面に `window.api` を渡す（IPC を呼ぶだけ） | 画面の中の preload（sandbox） | `src/shared`・electron（`contextBridge`・`ipcRenderer`）・`@electron-toolkit/preload` |
| `src/renderer` | 画面（React） | 画面のプロセス（sandbox、Node は使えない） | `src/shared`・画面のパッケージ（React・Milkdown など） |

- 画面から裏方の機能を使うときは、import ではなく `window.api`（preload が渡す IPC）を通します。型は `src/shared/api.ts` の `MokkanApi` です。
- `src/main/ipc.ts` は electron を import しません（Node の上でテストするため）。clipboard・`shell` などの electron の機能は、`index.ts` から関数として渡します（`ticketHandlers(folders, openPath)`・`helpHandlers(writeClipboard, …)` など）。
- テストのファイル（`*.test.ts`）は、見本のファイルを読むために Node の組み込み（`node:fs`・`node:path`）を使ってよいです。見本のチケット・ノートにキーを付ける道具（`src/shared/testing.ts`）も、テストだけが使います。層をまたぐ import の決まりは、テストでも同じです。

### ESLint で守る

上の決まりは `eslint.config.mjs` の `no-restricted-imports` で守ります。破ると `npm run lint`（CI でも）が止まり、理由の文が出ます。

| 対象 | import できないもの |
| --- | --- |
| `src/shared/**` | Node の組み込み（`node:*`・`fs`・`path` など）・electron・`@electron-toolkit/utils`・`@electron-toolkit/preload`・chokidar・`src/main`・`src/preload`・`src/renderer` |
| `src/renderer/**` | Node の組み込み・electron・`@electron-toolkit/utils`・`@electron-toolkit/preload`・chokidar・`src/main`・`src/preload` |
| `src/preload/**` | `src/main`・`src/renderer` |
| `src/main/**` | `src/renderer`・`src/preload` |
| `src/main/ipc.ts`・`ipc.test.ts` | 上の `src/main/**` のものと、electron・`@electron-toolkit/utils`・`@electron-toolkit/preload` |
| `*.test.ts` 以外のすべて | テストの道具（`src/shared/testing.ts`） |
| `*.test.ts` | 上のものから、Node の組み込みとテストの道具を除いたもの |

- 型だけの import（`import type`）も止めます。
- 見分けるのは import の文字だけです（パスを解決しない）。相対パスは「`../` を重ねた先が `main`・`preload`・`renderer` のフォルダ」で見分けます。画面の別名 `@renderer/` は、画面の外からは止めます。`import()` と `require()` は見ないので、使わないでください。
- 決まりを変えるときは、この文書と `eslint.config.mjs` を一緒に直します。

## 主な部品

| 部品 | 役目 |
| --- | --- |
| `TaskStore`（`src/main/taskStore.ts`） | 1つの `tasks/` フォルダ（`root`）のチケットとノートの読み込み・監視・保存・作成・移動・削除と、分けた部品（下の「TaskStore の部品」）をまとめる役。メソッドはフォルダの中のパスで受け取り、パスで返す。持っている内容と部品の状態から `AppState` を作り、変わったら `onChange` で知らせる。ごみ箱など外とのやり取りと、自分のフォルダの ID（読み込んだ Ticket・Note の `key` を作るのと、時間割を付けるかを決めるのに使う）は、作るときに渡す（`TaskStoreOptions`） |
| `TaskStore` の部品（`src/main/store/`） | 時間割（`DayStore`）・タグの色（`TagColorStore`）・メンバーの一覧（`MemberStore`）・ルールのファイルとテンプレート（`RuleFiles`）・検索と点検（`fileQuery.ts`）。役目と付け方は下の「TaskStore の部品」 |
| `FolderRegistry`（`src/main/folderRegistry.ts`） | 開いているフォルダの一覧（下の「フォルダの一覧の役」）。フォルダの ID ごとに `TaskStore` を持ち、キーからフォルダを選ぶ（`resolve`）。開き直す（`restart`）・設定に合わせて開く・閉じる（`sync`）・終了の前に止める（`closeAll`）。フォルダごとの状態（`FolderState`）を合わせて `AppState` にする（`mergeFolderStates`） |
| `ipc.ts`（`src/main/ipc.ts`） | IPC で画面から来た値を確かめる関数（`requireString`・`normalizeTitle` など）と、ハンドラーをまとめて作る関数（`ticketHandlers`・`settingsHandlers` など）。キーを `FolderRegistry` で分けて `TaskStore` を呼び、返ってきたパスをキーにする |
| `index.ts`（`src/main/index.ts`） | ウィンドウを作り、IPC のハンドラーを登録する。`FolderRegistry` を作る。electron の機能（clipboard・`shell`・ダイアログ）はここで使う |
| `settings.ts`（`src/main/settings.ts`） | 個人設定（userData の `settings.json`）。`tasks/` の場所・自分の名前・並び順・絞り込みなど。データ（`tasks/` の中）には置かない |
| `api.ts`（`src/shared/api.ts`） | IPC のチャンネル名（`IPC`）と型（`AppState`・`MokkanApi` など） |
| `folder.ts`（`src/shared/folder.ts`） | フォルダの ID（`FolderId`）とファイルのキー（`FileKey`）の型、組み立てと分解（`fileKey`・`splitFileKey`）、パスの代わりにキーが渡されていないかの確かめ（`assertFolderPath`） |
| preload（`src/preload/index.ts`） | `MokkanApi` を `ipcRenderer.invoke` で作り、`window.api` として画面に渡す |
| `App.tsx`（`src/renderer/src/App.tsx`） | 画面の全体を組み立てる。状態と操作は画面の hook（下の「画面の hook」）から受け取り、部品（`components/`）に渡す |
| 画面の hook（`src/renderer/src/hooks/`） | `App.tsx` の状態と操作を、まとまりごとに持つ（下の「画面の hook」） |

## ファイルのキー

ファイルを指す文字は2つあり、使い分けます。

| 名前 | 形 | 使うところ |
| --- | --- | --- |
| フォルダの中のパス（`Ticket.fileName`・`Note.fileName`） | `x.md`・`archive/x.md`・`notes/案件A/x.md` | `TaskStore` のメソッド・リンクの相対パス（`src/shared/links.ts`）・アーカイブとノートのフォルダの判定・画面に出すファイル名 |
| キー（`Ticket.key`・`Note.key`。型は `FileKey`） | `<フォルダの ID>:<フォルダの中のパス>`（`personal:notes/案件A/x.md`） | IPC の引数と結果・画面の選択と「← 戻る」の履歴・React の key・警告（`TicketWarning.keys`）・検索と点検と被リンクの結果 |

- キーの組み立てと分解は `src/shared/folder.ts` の関数だけで行い、ほかの場所でキーの文字を切り貼りしません。
- `FileKey` と `FolderId` はブランド型（ただの `string` を渡すと型チェックで止まる）なので、画面から裏方へパスを渡し間違えると `npm run typecheck` で分かります。
- **フォルダの ID とキーはファイルに書きません**（本文のリンク・「宿題」の書き戻し・時間割の行・AI に頼む文）。リンクの計算（`relativeLinkPath`・`resolveLinkPath`・`tasksPathOf`）と `notePromptText` は、キーが渡されたら `assertFolderPath` で止めます。リンクの相対パスは同じフォルダの中でだけ計算します（フォルダをまたぐ参照は ID の文字だけ）。
- フォルダの ID は、個人のフォルダが `personal`、チームのフォルダが `t-` と場所の SHA-256 の先頭8文字。設定には書かず、起動のたびに作ります。キーを再起動の後まで覚えている所はありません。

### フォルダの一覧の役（`FolderRegistry`）

- フォルダの ID ごとに `TaskStore` を持ちます。個人のフォルダ（`personal`）1つと、設定のチームのフォルダ（`t-` と場所の SHA-256 の先頭8文字。`src/main/folderIds.ts`）を開きます。開くフォルダの一覧（`FolderConfig`：場所・表示名・色）は、`index.ts` の `folderConfigs` が設定から作ります。個人のフォルダと同じ場所・重なったチームのフォルダは開きません。
- 画面に送る `AppState` は、フォルダごとの状態を合わせたものです（`mergeFolderStates`）。チケット・ノート・`notes/` の下の md 以外のファイルはすべてのフォルダのもの、場所・状態・ノートのフォルダ・時間割は個人のフォルダのもの、タグの色は個人のフォルダを優先して合わせたもの（`mergeTagColors`）。フォルダごとの状態（表示名・色・見つからないか・`TAGS.md` の問題）は `AppState.folders`（`FolderInfo`）。
- チームのフォルダが見つからない・準備されていないときは、そのフォルダだけを警告し（`folderWarnings`）、ほかのフォルダは使えます。
- ハンドラーは、画面から来たキーを `resolve` で確かめて、フォルダの `TaskStore` とフォルダの中のパスに分け、`TaskStore` をパスで呼びます。キーの形でない・開いていないフォルダのキーは、ここで断ります。
- `TaskStore` が返したパス（作ったファイル・移したファイルの対応・繰り返しの次回分など）は、`toKeyRef`・`toKeyResult`・`toKeyMoves` でキーにしてから画面に返します。
- フォルダごとの操作のうち、まとめてアーカイブは開いているすべてのフォルダで行います（`openFolders`）。チケットとノートの新規作成・notes/ の中のフォルダの作成・テンプレートの一覧・ルールのファイルの確認と更新・点検・フォルダの場所のコピーと「開く」は、画面が渡したフォルダの `TaskStore` を呼びます（`get`。渡されなければ個人のフォルダ。作る先は画面の `createTarget` が、チケットは絞り込みから、ノートは木で選んでいる場所〔`NoteScope`〕から決める）。検索はすべてのフォルダ（画面が選んだフォルダだけにも絞れる）の `TaskStore` を呼んで当たりを合わせ、被リンクは同じフォルダの被リンクに、ほかのフォルダから ID の文字で指しているもの（`referencesTo`）を足します。タグの色の書き込みと時間割（`days/`）は、個人のフォルダの `TaskStore` を呼びます（`personal()`）。
- フォルダをまたぐ参照は、md のリンクにせず ID の文字で書きます。画面は ID で開いているすべてのフォルダから探し、同じ ID がいくつかあれば書いたファイルと同じフォルダのものを選びます（`findById`）。`[[` の候補は、同じフォルダなら md のリンク、ほかのフォルダなら ID の文字を入れます。時間割の行は、個人のフォルダのものは md のリンク、チームのフォルダのチケットは `タイトル（ID）`（`refIdOf`・`idRefContent`）です。
- 自分の名前は、全体の名前を既定にし、チームのフォルダごとに上書きできます（設定の `teamFolders[].userName`）。`FolderConfig.userName` がそのフォルダで使う名前で、作成者・完了にした人・起動時の名前の付け足し（`restart`）に使います（`userNameOf`）。画面の「自分」の絞り込みは、全体の名前とフォルダごとの名前をまとめて選びます（`myNames`）。

### TaskStore の部品（`src/main/store/`）

`TaskStore` から、フォルダ（個人・チーム）によって扱いが分かれるものを部品として分けています。部品は、フォルダの場所（`FolderPaths`。`folderPaths(tasksDir)` で作る）と、要るもの（フォルダが使える状態か・画面に知らせる・ごみ箱）だけを受け取り、一時フォルダで部品ごとにテストします。

| 部品 | 持つもの | 付け方 |
| --- | --- | --- |
| `DayStore`（`dayStore.ts`） | 時間割（`days/`）の日のファイルの更新日時・読み書き（`readDay`・`updateDay`）・作業する時間（`readWorkHours`・`saveWorkHours`）・書き込みの待ち行列 | 個人のフォルダの `TaskStore` にだけ付ける（`TaskStore.days`。チームのフォルダとフォルダが選ばれていないときは `null`）。IPC は `TaskStore.days` を直接呼ぶ |
| `TagColorStore`（`tagColorStore.ts`） | タグの色（`TAGS.md`）・読めない理由・競合コピー・書き込みの待ち行列 | フォルダごと。IPC は `TaskStore.setTagColor` を呼び、`TaskStore` が渡す |
| `MemberStore`（`memberStore.ts`） | メンバーの一覧（`MEMBERS.md`）・読めない理由・競合コピー | フォルダごと。読むだけ（アプリは書かない）。状態は `FolderState.members`・`memberFile` で画面に送る |
| `RuleFiles`（`ruleFiles.ts`） | ルールのファイルとテンプレートの見本の原本（`RULE_FILES`・`SAMPLE_TEMPLATES`）・準備する（`initFolder`）・確認と更新・テンプレートの一覧と読み込み（`chosenTemplate`）。中身は持たず、呼ばれるたびに読む | フォルダごと。IPC は `TaskStore` のメソッドを呼び、`TaskStore` が渡す。新規作成のテンプレートも `TaskStore` がここから読む |
| `fileQuery.ts` | 検索（`searchFiles`）・点検（`lintAll`）・被リンク（`backlinksTo`）・ずれたリンクを直す（`fixLinkIn`）。状態は持たず、ファイルの一覧と読み方を受け取る | `TaskStore` の `search`・`lint`・`backlinks`・`fixLink` が、自分の一覧を渡して呼ぶ。フォルダをまたいで探すときは、`ipc.ts` がフォルダごとに呼んで合わせる |

- **監視はフォルダごとに1つ**（`TaskStore` の chokidar）。時間割とタグの色は `WatchedPart`（`watchedPart.ts`）の形で、受け持つファイルか（`owns`）・起動時に読む（`loadAll`）・変わった（`changed`）・消えた（`removed`）を受け取ります。監視を部品ごとに作らないのは、Windows で監視が増えると変更の通知が遅れやすく、画面に送る間隔（`scheduleEmit`）も揃えたいためです。
- 部品の書き込みは、`PartHost` の `isReady`（フォルダが使える状態か）を確かめてから行い、書いた後に `scheduleEmit` で画面に知らせます。
- `isErrno`・`readOptional`（`files.ts`）は、`TaskStore` と部品が共通で使う小さな道具です。

### 画面の hook（`src/renderer/src/hooks/`）

`App.tsx` の状態と操作は、まとまりごとの hook が持ちます。`App.tsx` は上から順に hook を呼び、返ってきたものを部品に渡して画面を組み立てます。

| hook | 持つもの |
| --- | --- |
| `useAppState` | 裏方から受け取った最新の `AppState`（`getState`・`onStateChange`） |
| `useErrorMessage` | 画面の上に出すエラーと、裏方の操作を呼んで失敗を出す `run` |
| `useListPrefs` | 表示の切り替え・絞り込み・並び順（個人設定に保存）・ガントのまとめ方・ノートのフォルダと種類・時間割の日付・編集画面の幅（個人設定に保存） |
| `useSavedFilter` | 絞り込みを個人設定（`listFilter`）に残し、フォルダを読み込んだ後に1回だけ前回のものに戻す（今は使えない値は `pruneFilter` で外す。外しただけでは保存し直さない。戻す前に変えていたらそちらを優先）。設定でフォルダを外したら絞り込みからも外す。解除と「絞り込み中」は `isFiltering`・`clearedFilter` |
| `useRuleUpdates` | ルールのファイルの更新を勧めるフォルダ（`needsRuleUpdate`）を、使える状態のフォルダごとに確かめる。版を上げたときの帯のフォルダ名と、設定の「ルールのファイル」の「（更新あり）」と初めに開くフォルダに使う |
| `useListData` | `AppState` と絞り込みから作る一覧（一覧・ノート・カレンダー・ガント・タグ・担当者・警告・タイトル）。今の表示に要るものだけを `useMemo` で計算する |
| `useSelection` | 編集画面で開いているもの・「← 戻る」の履歴と戻る先（戻るキーとマウスの「戻る」も）・アーカイブで移したときの切り替え・検索の結果から開く（`jump`）・閉じたときの片付け（`afterClose`）・外したフォルダのファイルを開いていたら閉じる（`inOpenFolder`。外したその描画で編集画面に渡さない） |
| `useDialogs` | 窓（設定・アーカイブ・ヘルプ・点検）・設定への案内と「はじめに」・名前の付け足しの案内の帯・自分の名前 |
| `useCreate` | テンプレートの一覧と前回の選択・新規作成（「＋ 新規」・Ctrl+N）・ノートのフォルダを作る |

- hook の中の計算（履歴の積み方・戻る先・移したときの切り替え・作る先・テンプレートの選び直し・警告のまとめ・エラーの文）は、React に依らない関数（`selection.ts`・`create.ts`・`listData.ts`・`errors.ts`）にして、`hooks.test.ts` で Node の上で試します。hook のつなぎは開発版で確かめます。
- **新しく作るものの作る先は `createTarget`（`create.ts`）だけで決めます**（チケットは絞り込みのタグ、ノートは左の木のフォルダ）。作る先のフォルダ（`createFolder`）もここで決めます。フォルダの絞り込みは `useListPrefs` の絞り込みにあります。
- 開発中の StrictMode では effect が2回呼ばれます。閉じたときの片付け（`useSelection`）は、前に開いていたものと今のものが違うときだけ `afterClose` を呼ぶので、2回呼ばれても1回だけ片付けます。

## データの流れ

### ファイル → 画面

1. `TaskStore` が `tasks/` を読み込み、chokidar で監視する（アプリが書いたときも、AI・ほかのエディタ・同期サービスが書いたときも同じ通知で読む）。
2. 変わったら、少し待ってまとめて（`scheduleEmit`）、`AppState` を作って `onChange` を呼ぶ。
3. `FolderRegistry` から `index.ts` がそれを受け取り、`IPC.stateChanged` で画面に送る。
4. 画面は `window.api.onStateChange` で受け取り、`useAppState` の状態にする（起動したときは `getState` で取る）。

`AppState` に入るのは一覧に要るもの（frontmatter から読んだ値など）だけです。本文や時間割の中身は、画面が開くときに `readTicket`・`readDay` で読みます。`notes/` の下の md 以外のファイル（`AppState.noteFiles`。`NoteFile`、`src/shared/noteFile.ts`）は、名前・大きさ・更新日時だけです。中身は、PDF と画像を右の欄でプレビューするときだけ、`readNoteFile` で読みます（`previewTypeOf` の種類だけ、`PREVIEW_MAX_BYTES`＝50MB まで。`Uint8Array` で画面に渡し、画面は blob: の URL にして iframe か `<img>` に出す）。

### 画面の操作 → ファイル

1. 画面が `window.api.saveTicket(…)` などを呼ぶ。
2. preload が `ipcRenderer.invoke` で裏方に送る。
3. 裏方のハンドラー（`ipc.ts`・`index.ts`）が値を確かめ、キーを `FolderRegistry` でフォルダとパスに分けて、そのフォルダの `TaskStore` を呼ぶ。
4. `TaskStore` がファイルに書く。書いた結果は、監視の通知から上の「ファイル → 画面」の流れで画面に戻る。

保存は「画面が最後に読んだ中身」と一緒に送り、ファイルの今の中身がそれと同じときだけ書きます（違えば書かずに、画面で選ばせる）。

## IPC の決まり

- **画面から来た値は信用しない**。ハンドラーは、型・長さ・制御文字などを `ipc.ts` の関数で確かめてから使います。
- **画面から来た文字で、そのままパスを作らない**。ファイルのキーは、キーの形で開いているフォルダのものだけを受け付け（`FolderRegistry.resolve`）、`TaskStore` は読み込んでいるもの（`has`）だけを受け付け、パスにするとき（`pathOf`）もファイル名に区切りの文字がないことと、ノートのフォルダが `notes/` の外や隠しフォルダを指さないこと（`isSafeNoteFolder`）を確かめます。テンプレートは、フォルダにある名前と同じものだけを読みます（`readChosenTemplate`）。
- **画面から来た文字を、そのままクリップボードに書かない**。点検の結果（`copyLintReport`）・ヘルプの文（`helpHandlers`。id で引く）・ノートの頼む文（`copyNotePrompt`。読み込んでいるノートのキーのときだけ）・フォルダの場所（`copyTasksDir`）は、裏方が文を作ります。画面の `navigator.clipboard` は、権限をすべて断っているので使えません。
- **外のものを開くのは http/https の URL だけ**（`isExternalUrl`）。画面はページを移らず（`will-navigate` を止める。`navigationAction`）、新しいウィンドウも作りません。右の欄に PDF を出しているときの http/https への移動は、PDF の中のリンクなので既定のブラウザで開きます（PDF ビューアのリンクは、移動を始めたフレームが空で、主の窓を移そうとするため、PDF ビューアのフレームがあるかで見分ける）。ダウンロードはしないので、PDF ビューアの保存ボタンも含めて `will-download` で止めます。PDF ビューアを使うため主の窓は `plugins: true` にし、CSP に `img-src blob:`・`frame-src blob:` を足しています。ファイルを既定のアプリで開くのは、読み込んでいるチケット・ノート（`openExternal`）と、一覧にある `notes/` の下の md 以外のファイルのうち開いてよい拡張子のもの（`openNoteFile`。`canOpenNoteFile`。ほかは「フォルダで表示」の `revealNoteFile` だけ）です。どちらもキーで受け取り、パスは `TaskStore` が一覧から作ります（`ticketPath`・`noteFilePath`。`noteFilePath` は開く直前に、ふつうのファイルか〔シンボリックリンクに置き換わっていないか〕も確かめる）。
- **画面は sandbox で動かす**。preload で Node の機能が要るようになったら、preload に足さず、裏方に IPC で頼みます。
- チャンネルを足すときは、`api.ts`（`IPC` と `MokkanApi`）・preload・ハンドラーの3か所を一緒に足します。
