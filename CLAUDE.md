# CLAUDE.md

このリポジトリで作業するときに、最初に読むファイルです。応答とコメントは日本語で書いてください。

## プロジェクトの概要

標準のmdファイル群をデータベースにした、個人や少人数のチームで使うタスク管理デスクトップアプリ（名称：mokkan）です。1チケット＝1つのmdファイル（YAMLのfrontmatter＋本文）で、人・AI・アプリが同じファイルを直接読み書きします。

- 仕様の全体は `docs/spec.md` にあります。設計判断の根拠もそこに書いてあるので、迷ったら先に読んでください。
- `templates/RULES.md`・`templates/TEMPLATE.md`・`templates/NOTE_TEMPLATE.md` は、データ側（`tasks/` フォルダ）に置くファイルの原本です。`templates/AI_GUIDE.md` は、`tasks/` に `CLAUDE.md` と `AGENTS.md` の2つの名前で置く、AI向けの案内の原本です。`templates/samples/notes/` は、`tasks/templates/notes/` に日本語の名前で置くノートのテンプレートの見本です（名前の対応は `src/main/store/ruleFiles.ts` の `SAMPLE_TEMPLATES`）。
- `templates/skills/<名前>/SKILL.md` は、`tasks/.claude/skills/<名前>/SKILL.md` に置く標準の skill（AI の作業の手順）の原本です。作業の手順の本文は skill だけに書き、`templates/RULES.md` には「作業の手順（skill）」の一覧だけを置きます。skill を書き換えるときは、公式の [Agent Skills のベストプラクティス](https://platform.claude.com/docs/ja/agents-and-tools/agent-skills/best-practices) に沿い（名前は `mokkan-` と動名詞・description に何をするかといつ使うか・500行未満・進み具合のチェックリストと書いた後に見直す手順。description は `"…"` で囲む。「確かめる」は人に確かめることだけに使う）、`tests/skill-evals/` の評価を `npm run skill-evals` で Haiku・Sonnet・Opus に試します（見本は `make-sandbox.mjs` で作り直す。`--only read|write` で読む場面・書く場面に絞れる。利用の上限に注意）。

## 進め方

要望や不具合は GitHub の Issue にし、決めることがあるものは Issue のコメントで方針を決めてから実装します。次の候補は仕様書の「今後の候補」にあります。

## 必ず守ること

このアプリの価値は「どのツールで開いても壊れない標準md」にあります。次のルールは、コードを書くときに常に守ってください。

1. **編集していない部分は1文字も変えない**：開いて保存しただけで差分を出さない。frontmatterは変わった行だけを書き換え、本文は実際に編集されたときだけ書き出す。
2. **frontmatterをWYSIWYGエディタに渡さない**：ファイルを開いたらfrontmatterと本文を分け、本文だけをMilkdownに渡す。
3. **書き出しの書き方を固定する**：Milkdown（remark-stringify）の出力を `templates/RULES.md` の「正式な書き方」に合わせる。変換を往復させるテスト（読み込み→書き出し→元と一致）を必ず用意する。
4. **標準md以外の記法を出力しない**：`[[リンク]]`、コールアウト、`==ハイライト==` などの独自記法はアプリから一切出さない。
5. **ファイルだけがデータ**：アプリ独自のDBやキャッシュを正として扱わない。キャッシュを持つ場合も、ファイルからいつでも作り直せるようにする。
6. **ファイル名の扱い**：ファイル名は `ID.md` か `ID_任意の文字.md`。アプリは先頭のIDだけを読む。自動で名前を変えるのは、起動時に `tickets/`・`notes/` の ID だけのファイル（作成者が自分か空のもの。チームのフォルダでは自分のものだけ）に見出しを付けるときだけ（`renameUntitledFiles`）で、それ以外は変えない。新規作成は、同名ファイルがないときだけ作る方法（排他的な作成）で書き込む。
7. **外部の変更に追従する**：AIや他のエディタ、同期サービスによる変更を監視して反映する。編集中に外から変わった場合は、上書きせずにユーザーに選ばせる。
8. **同期フォルダ前提の安全策**：チケット・ノートとして読むのは md だけ。`notes/` の下の md 以外のファイルは、名前・大きさ・更新日時だけを一覧に出し、中身は読まず（PDF と画像のプレビューのときだけ読む）、書き換え・名前の変更・移動・削除もしない。隠しファイルと同期の一時ファイルは出さない。同じ `id` を持つファイルが複数ある、またはファイル名とfrontmatterのIDが食い違う場合は、競合として警告する。

## コードの置き場所

ファイルに触るのは裏方（`src/main`）だけです。画面に依存しない処理は `src/shared` に置き、Node 上でテストします。層と import の向き・データの流れ・IPC の決まりは `docs/architecture.md` にあり、import の向きは ESLint（`no-restricted-imports`）で守っています。下の表はファイルごとの役目です。

| 場所 | 内容 |
| --- | --- |
| `src/shared/ticket.ts` | チケットの読み取り・ID・テンプレートの埋め込み・絞り込みと並べ替え・警告 |
| `src/shared/frontmatter.ts` | frontmatter の書き換え。変えた項目の行だけを書き換える（`setFields`） |
| `src/shared/body.ts` | 本文の保存。編集していないブロックを元のテキストに戻す（`mergeBody`、`canPreserveBlocks`） |
| `src/shared/schedule.ts` | カレンダーの予定と、ガントの行（親子の木・まとめ棒の期間・はみ出しの警告・祖先を薄く・タグごと）の計算 |
| `src/shared/note.ts` | ノート（`notes/` とその下のフォルダ）の読み取り（種類・見直した日・フォルダ）・キーとフォルダ（`splitNoteKey`・`noteKey`・`isSafeNoteFolder`・`folderNameError`・`projectTag`）・一覧の絞り込みと並び順・ノートから起こしたチケット・「宿題」への書き戻し（`attachHomework`・`appendHomework`・`hasHomeworkHeading`）と項目の読み取り（`parseHomeworkItem`） |
| `src/shared/noteFile.ts` | `notes/` の下の md 以外のファイル（資料。`NoteFile`）・一覧に出す名前か（`isListedNoteFileName`：md・隠しファイル・`~$`・一時ファイル・`desktop.ini` などを除く）・既定のアプリで開いてよいか（`canOpenNoteFile`・`OPENABLE_EXTENSIONS`）・右の欄でプレビューする種類と上限（`previewTypeOf`・`PREVIEW_MAX_BYTES`）・本文のリンク先が notes/ の下の資料か（`noteFileLinkTarget`）とその行き先（`findLinkedNoteFile`。1つの mokkan のフォルダの資料の索引 `noteFileIndex` から、`noteFileMatchKey` で NFC と、Windows・Mac では大文字・小文字もそろえて探す。開くのと点検の両方で使う）・資料のキーか（`isNoteFileKey`）・種類（`noteFileKind`）・大きさの文字（`formatFileSize`）・並び順（`compareNoteFiles`） |
| `src/shared/archive.ts` | アーカイブ（`archive/` に移す）・戻す・削除の対象（子孫を含む）を決める |
| `src/shared/tagColor.ts` | タグの色（`tasks/TAGS.md` の読み取りと、変えたタグの行だけの書き換え・名前から決める色相） |
| `src/shared/help.ts` | ヘルプ（「？」）の中身。「はじめに」（AI に指定するフォルダ・起動のしかた `START_LAUNCH`・最初に頼む文 `START_PROMPTS`・標準の skill の一覧 `START_SKILLS`。初めての起動で設定の後に開く）と、画面ごとの操作の説明と AI に頼む文の例（`helpPromptText`。文で使う skill の名前も添える。コピーは id で裏方が引く `helpHandlers`。フォルダの場所は `copyTasksDir`）・ノートの「AI に頼む文をコピー」の文（`notePromptText`） |
| `src/shared/ruleFiles.ts` | 標準の skill の名前（`SKILL_NAMES`）と置き場所（`skillPath`）・RULES.md と skill を一緒に更新するまとまり（`isRuleBundle`・`withRuleBundle`。初めから選ぶものは `initialRuleChoice`）・更新を勧めるか（`needsRuleUpdate`。版を上げたときの案内と「（更新あり）」）・設定の画面に出す名前（`ruleFileLabel`） |
| `src/shared/members.ts` | メンバーの一覧（`tasks/MEMBERS.md`。frontmatter の `members`）の読み取り（`parseMembers`。アプリは書かない）・担当者と作成者の候補（`nameCandidates`：一覧があればその名前だけ）・一覧にない担当者の警告（`memberWarnings`：完了していないチケットだけ） |
| `src/shared/tagKey.ts` | キーと値のタグ（`顧客/A社`）の分け方（`splitTag`）・キーごとのまとめ（`groupTags`）・絞り込みの判定（`matchesTags`：同じキーは「または」、違うキーは「かつ」） |
| `src/shared/repeat.ts` | 繰り返し（`repeat`）の書式の読み取り、次回の日付の計算、規則がその日に当たるか（`occursOn`。時間割のいつもの予定）、次回分のチケットの中身の組み立て |
| `src/shared/day.ts` | 時間割（`days/YYYY-MM-DD.md`）の予定の行の読み取り（`parseDay`。崩れた行は `broken`）と書き換え（`applyDayEdit`。足す・書き換える・消す。ほかの行は変えない）・いつもの予定（`days/routine.md`。`parseRoutine`・`routineFor`）・チームのフォルダのチケットの行（`タイトル（ID）`。`refIdOf`・`idRefContent`）・新しい日のファイル（`newDayText`）・重なった予定の列（`layoutColumns`）・その日の候補（`dayCandidates`）・作業する時間（`WorkHours`・`busyMinutes`。routine.md の frontmatter の `work` の読み書きは `routineWorkHours`・`setRoutineWorkHours`。AI も読めるよう個人設定には置かない） |
| `src/shared/duration.ts` | 所要時間（チケットの `estimate`。`30m`・`1h`・`1h30m`）の読み書き |
| `src/shared/search.ts` | 全文検索の当たりの判定（語の分け方・文字起こしを除く・当たった箇所の文）。ファイルを読むのは `TaskStore.search`（探すたびに読む） |
| `src/shared/links.ts` | 他のチケット・ノートへの md のリンク（相対パス・リンク先の ID・リンク先が指すファイル `resolveLinkPath`・リンク先の書き換え `encodeLinkPath` と読み分け `splitHref`）と、文の中の ID（`findIds`）・リンクの候補の絞り込み（開いているすべてのフォルダ。自分はキーで除く）・ID で探す（`findById`：同じ ID がいくつかあれば同じフォルダのものを先に）・探すための文字の揃え方（`normalizeForSearch`）・外部のブラウザで開いてよい URL か（`isExternalUrl`。http/https だけ。画面の本文のリンクと裏方の `setWindowOpenHandler` の両方で使う） |
| `src/shared/lint.ts` | ノートの点検（`lintFiles`：切れたリンク・ずれたリンク・入口がない・入口から外れた知識・見直していない知識・確かめていない記述・長すぎる知識）・被リンク（`backlinksOf`。ほかのフォルダから ID で指しているものは `referencesTo`）・本文のリンクと ID の読み取り（`bodyRefs`、remark で読み、コードの中は除く。資料へのリンクと画像の埋め込みは `bodyFileLinks`。切れたかは `findLinkedNoteFile` と、`TaskStore.lint` が作って渡す資料の索引〔`noteFileIndex`。Linux 以外は大文字・小文字を区別しない〕で決める）・ずれたリンクを直す（`replaceLinkDestination`）・結果の md（`lintToMarkdown`）。ファイルを読むのは `TaskStore.lint`・`backlinks`・`fixLink`（呼ばれるたびに読む） |
| `src/shared/api.ts` | 裏方と画面の間の IPC の型とチャンネル名。ファイルは `FileKey` で受け渡す（作ったファイルは `KeyRef`、移したファイルは `KeyMoves`。`TaskStore` の中では `PathRef`） |
| `src/shared/folder.ts` | フォルダの ID（`FolderId`。個人は `PERSONAL_FOLDER`）とファイルのキー（`FileKey`。`personal:notes/…`）の型・組み立てと分解（`fileKey`・`splitFileKey`・`isFileKey`）・キーをパスの代わりに渡していないかの確かめ（`assertFolderPath`）。使い分けは `docs/architecture.md` の「ファイルのキー」 |
| `src/shared/folders.ts` | 開いているフォルダの情報（`FolderInfo`：個人かチームか・表示名・色・場所・状態・`TAGS.md` の問題・メンバーの一覧 `members` と `MEMBERS.md` の問題）・設定の確かめ（`asTeamFolders`・`asFolderPrefs`・`folderLabelError`）・表示名と色の既定と変更（`folderLook`・`applyFolderLook`。表示名の既定は `defaultFolderLabel`〔`tasks` なら1つ上の名前〕、色の既定は近い色をずらす `spreadHues`。種類を添えた表示名は `labelWithKind`）・タグの色を合わせる（`mergeTagColors`。個人のフォルダを優先）・フォルダごとの警告（`folderWarnings`）・フォルダごとの自分の名前（`userNameError`・「自分」の絞り込みの名前 `myNames`）・チケットを作る先のフォルダ（`createFolder`：絞り込みで選んでいるフォルダ、なければ個人） |
| `src/shared/testing.ts` | テストだけで使う道具（見本にキーを付ける `withKey`・`personalKey`・`pathOfKey`）。本番のコードからは import しない（ESLint で止める） |
| `src/main/taskStore.ts` | `tasks/` の読み込み・監視（`tickets/`・`archive/`・`notes/`。`notes/` の下の md 以外のファイルは大きさと更新日時だけ〔`noteFiles`・開くときのパスは `noteFilePath`〕。`days/`・`TAGS.md`・`MEMBERS.md` の変更は部品に渡す）・チケットを完了にする（`completeTicket`）・作成（チケット・ノート・ノートから起こすチケット）・保存・空チケットの削除・繰り返しの次回分の作成・アーカイブ・ごみ箱への削除・起動時の見出しの付け足し（`renameUntitledFiles`）と、下の部品をまとめる役（ルールのファイル・タグの色・検索と点検は `TaskStore` のメソッドから部品に渡す。時間割は `TaskStore.days`） |
| `src/main/store/` | `TaskStore` から分けた部品（分け方は `docs/architecture.md` の「TaskStore の部品」）。`dayStore.ts`（時間割の読み書き `readDay`・`updateDay`・作業する時間 `readWorkHours`・`saveWorkHours`。個人のフォルダだけ）・`tagColorStore.ts`（タグの色の書き込み `setTagColor`）・`memberStore.ts`（メンバーの一覧 `MEMBERS.md` の読み込み。書かない）・`ruleFiles.ts`（ルールのファイル `RULE_FILES`・テンプレートの見本 `SAMPLE_TEMPLATES` の確認と更新・前の版の原本か〔`ruleFileState`。一覧は `ruleHistory.json`〕・テンプレートの一覧と読み込み）・`fileQuery.ts`（全文検索・点検・被リンク・ずれたリンクを直す）・`watchedPart.ts`（監視の変更を受け取る部品の形）・`folderPaths.ts`（フォルダの中の場所）・`files.ts`（`isErrno`・`readOptional`） |
| `src/main/ipc.ts` | IPC の入力の確かめ（`requireString`・`requireStringArray`・`normalizeTitle`・`normalizeTag`・`requireHue`・`normalizeFromNoteOptions`）、ハンドラー（`notes/` の下の資料を開く・プレビュー用に読むのは `noteFileHandlers`）、主の窓のページの移動をどうするか（`navigationAction`）、設定への案内の判定（`decideOnboarding`・`onboardingHandlers`）。外部のブラウザで開いてよい URL か（`isExternalUrl`）は `src/shared/links.ts` にあり、ここから export し直している。electron に依存しないので Node 上でテストできる |
| `src/shared/aiService.ts` | 使っている AI の選択肢（`AI_SERVICES`）と画面に出す名前。「はじめに」の起動のしかたの書き分けだけに使う |
| `src/main/settings.ts` | `tasks/` の場所（個人のフォルダ）・チームのフォルダの一覧（`teamFolders`：場所・表示名・色・自分の名前）・個人のフォルダの表示名と色（`personalFolder`）や一覧の並び順・絞り込み（`listFilter`。起動したときに戻す）・自分の名前・最後に案内を済ませた版（`lastVersion`）・使っている AI（`aiService`）・画面ごとの編集画面の幅（`paneWidths`。値の確かめは `src/shared/paneWidth.ts`）などの個人設定（userData に保存。開発中は `%APPDATA%\mokkan-dev`） |
| `src/main/folderRegistry.ts` | 開いているフォルダの一覧（`FolderRegistry`）。フォルダの ID ごとに `TaskStore` を持ち、キーからフォルダとパスを選ぶ（`resolve`）・開き直す（`restart`。読み込みの後に `renameUntitledFiles`。チームのフォルダでは作成者が自分のものだけ）・設定に合わせてチームのフォルダを開く・閉じる（`sync`）・終了の前に片付ける（`closeAll`）・フォルダごとの自分の名前（`userNameOf`）。フォルダごとの状態を合わせて画面に送る（`mergeFolderStates`）。`TaskStore` が返したパスをキーにする関数（`toKeyRef`・`toKeyResult`・`toKeyMoves`） |
| `src/main/folderIds.ts` | チームのフォルダの ID（`teamFolderId`：`t-` と場所の SHA-256 の先頭8文字。設定には書かず起動のたびに作る）・同じフォルダか（`sameFolder`。Windows と Mac は大文字と小文字を区別しない） |
| `src/main/index.ts` | ウィンドウと IPC の登録（`FolderRegistry` を作って渡す。開くフォルダの一覧は `folderConfigs` が設定から作る。チームのフォルダを足す・外す・表示名と色・フォルダごとの自分の名前の IPC。作成者などの名前は `userNameOf` でフォルダごとに選ぶ）。画面は sandbox で動かし、ページの移動（`will-navigate`。今のページの読み込み直しは通し、PDF の中の http/https のリンクは既定のブラウザで開く）・ダウンロード（`will-download`。PDF ビューアの保存ボタン）・権限の要求（カメラ・通知など）は断る。PDF のプレビューのため `plugins: true` |
| `src/preload/index.ts` | 画面に渡す API（`window.api`） |
| `src/renderer/src/App.tsx` | 画面の全体の組み立て（上の帯のボタン〔狭いときにアイコンだけにする順と幅は `main.css` の `.header` のコンテナークエリー〕・表示ごとの部品・設定への案内と名前の付け足しの案内の帯）。状態と操作は `hooks/` の hook から受け取る |
| `src/renderer/src/hooks/` | `App.tsx` の状態と操作をまとまりごとに持つ hook（`docs/architecture.md` の「画面の hook」）。`useAppState`（状態の受け取り）・`useErrorMessage`（上に出すエラーと `run`）・`useListPrefs`（表示の切り替え・絞り込み・並び順・ノートの画面の木で選んでいる場所〔`NoteScope`：mokkan のフォルダと notes/ の中のフォルダ〕・時間割の日付・編集画面の幅）・`useListData`（一覧の計算）・`useSavedFilter`（絞り込みを個人設定に残し、起動したときに戻す。今は使えない値は `listData.ts` の `pruneFilter` で外す。解除は `clearedFilter`）・`useRuleUpdates`（ルールのファイルの更新を勧めるフォルダ。版を上げたときの帯と設定の「（更新あり）」）・`useSelection`（選択中のチケットと「← 戻る」の履歴・アーカイブで移したときの切り替え・検索の結果から開く）・`useDialogs`（窓と案内・自分の名前）・`useCreate`（テンプレートの選択と新規作成。作る先のフォルダと初めの値は `create.ts` の `createTarget`、テンプレートは作る先のフォルダのもの）。中の計算は React に依らない関数（`selection.ts`・`create.ts`・`listData.ts`・`errors.ts`）にして `hooks.test.ts` で試す |
| `src/renderer/src/components/` | 一覧・絞り込み・警告・編集画面・プロパティフォーム・カレンダー・ガント・時間割（`TimetableView`。議事メモを作る窓 `MeetingNoteDialog` も）・凡例（`Legend`）・タグと担当者の入力（`TagInput`）・タグの色の選択（`TagColorPicker`）・繰り返しの指定（`RepeatInput`）・本文のツールバー（`EditorToolbar`）・`[[` の候補（`LinkSuggestList`）・検索欄（`SearchBox`）・設定とルールのファイル（`SettingsDialog`）・まとめてアーカイブ（`ArchiveDialog`）・ノートの一覧（`NoteList`。下に `notes/` の下の md 以外のファイルの「ファイル」の欄）・資料の欄（`NoteFileView`。編集画面の場所に出し、「既定のアプリで開く」「フォルダで表示」。PDF と画像のプレビューは `NoteFilePreview`。アイコンは `NoteFileIcon`）・ノートのフォルダの木と種類の絞り込み（`NoteFolderTree`。チームのフォルダがあれば mokkan のフォルダごとに分ける）・新規作成のボタンとテンプレートの選択（`NewButton`）・ノートのプロパティと「＋ ここからチケット」「AI に頼む文をコピー」（`NoteProperties`）・ノートの点検の結果（`NoteLintPanel`。点検はフォルダごと）・編集画面の「このノートへのリンク」（`Backlinks`）・入口のノートの「このプロジェクトのチケット」（`ProjectTickets`。対象は `projectOpenTickets`）・一覧と編集画面の境目（`PaneSplitter`）・ヘルプ（`HelpDialog`）。編集画面（`TicketEditor`）はチケットとノートの両方を開く |
| `src/renderer/src/tagStyle.ts` | タグの色を画面に付ける（色相を `--tag-h` で渡す）・タグの色を保存する |
| `src/renderer/src/editor/markdown.ts` | Milkdown の組み立てと書き出し設定（`STRINGIFY_OPTIONS`）。往復テストは同じ場所の `markdown.test.ts`（jsdom） |
| `src/renderer/src/editor/idLinks.ts` | 本文の中の ID と、他のチケット・ノートへの md のリンク（リンク先の ID で探す）に印とタイトルを付け、Ctrl+クリック（Mac は ⌘+クリック）で開く ProseMirror のプラグイン（画面の飾りだけで、本文は変えない）。`notes/` の下の資料へのリンク（`noteFileOf`。`TicketEditor` が資料の一覧が変わったときに同じフォルダの索引〔`noteFileIndex`〕を作り、`findLinkedNoteFile` で引く）は同じ操作で資料の欄を開き、一覧になければ「見つからないリンク先」の印にする。http/https のリンクも同じ操作で `window.open` に渡し、裏方が既定のブラウザで開く（編集できる場所のリンクは、Chromium がクリックしても開かないため）。テストは `idLinks.test.ts`（jsdom） |
| `src/renderer/src/editor/linkSuggest.ts` | 本文で `[[`（`「「`）と打つとリンクの候補を出し、選ぶと `[タイトル](相対パス)` を入れる ProseMirror のプラグイン。候補の絞り込みと相対パスは `src/shared/links.ts`。テストは `linkSuggest.test.ts`（jsdom） |
| `src/renderer/src/editor/tableCursor.ts` | 本文の表で、カーソルのあるセルと行・列に印を付ける ProseMirror のプラグイン（画面の飾りだけ）。テストは `tableCursor.test.ts`（jsdom） |
| `src/renderer/src/editor/findText.ts` | 検索の結果から開いたときに、本文で当たった箇所を選んで見えるところまで動かす。テストは `findText.test.ts`（jsdom） |
| `src/renderer/src/editor/toolbar.ts` | 本文エディタのツールバーの操作（見出し・太字・斜体・取り消し線・コード・リスト・チェックボックス・字下げ・引用・コードブロック・区切り線・リンク・表の挿入と行・列の追加と削除・元に戻す／やり直す）。テストは `toolbar.test.ts`（jsdom） |
| `tests/` | テンプレートの文字コード・改行のテストと、往復テスト用のサンプル（`tests/fixtures/canonical.md`） |
| `scripts/make-sandbox.mjs` | 動作確認用のサンプルデータを作る（`npm run sandbox`） |
| `scripts/make-icons.mjs` | アイコンの原本 `build/icon.svg` から ico・png・icns を作る（`npm run icons`） |
| `scripts/run-skill-evals.mjs` | 標準の skill の評価（`tests/skill-evals/`）を、作り直した見本で `claude -p` を呼んで動かし、期待する skill が呼ばれたかを採点して、ほかは別の Claude に判定させる（`npm run skill-evals`）。`followUp` のある場面は同じ会話の2回目で書かせ、書いたファイルも判定する |
| `scripts/make-rule-history.mjs` | リリースのタグ（`v*`）の `templates/` から、ルールのファイルの前の版の原本のハッシュ値を作る（`npm run rule-history`）。今の原本と同じ中身は入れない（タグを付ける前と後で変わらないように）。`--check` は `release.yml` で使う |
| `scripts/take-screenshots.mjs` | README と `docs/guide.md` のスクリーンショット（`docs/images/`）を、見本のデータ（`sandbox/screenshots`）で起動した開発版から CDP で撮る（`npm run screenshots`。手順はファイルの先頭）。見本のフォルダでなければ止め、フォルダの場所と自分の名前は見本のものに置き換えてから撮る |
| `docs/architecture.md` | コードの層と import の向き（`eslint.config.mjs` の `no-restricted-imports` で守る）・主な部品の役目・データの流れ・IPC の決まり。層の決まりを変えるときは、ここと `eslint.config.mjs` を一緒に直す |
| `docs/guide.md` | 使い方（画面ごとにできること）。見出しはヘルプのタブの名前と同じにする（ヘルプからその節を開く。`help.test.ts` で確かめる）。画面を変えたら、ここも直す |
| `electron-builder.yml` | インストーラーの設定（下の「インストーラーとリリース」を参照） |

## 実装の注意

### 本文の保存（`mergeBody`）

- Milkdown は本文全体を書き出し直す。設定（`STRINGIFY_OPTIONS`）で正式な書き方に揃えても、`[` → `\[`、裸のURL → `<URL>`、表の区切り行、行末2スペースの改行などは変わってしまう。
- そこで `mergeBody` が、書き出し結果を一番外側のブロック（段落・見出し・リスト・表など）に分け、編集していないブロックは元のファイルのテキストに戻す。その場で書き換えたブロックの前後の空行も元のまま残す。
- 限界：書き換えはブロック単位。リストの1項目を変えると、そのリスト全体が正式な書き方で書き出される。
- 表は、`markdown.ts` の `remarkCanonicalTable` が remark-gfm の書き出しを差し替えて、列の幅を揃えない形（区切り行は `| --- |`）で書き出す。処理は `mdast-util-gfm-table`（remark-gfm の依存。devDependencies に明記）を使う。
- 表のセルの中の `\|`（エスケープした縦棒。コードの中も）は、列の区切りにならず、表を編集しても `\|` のまま書き出される（`markdown.test.ts` に往復テストあり）。テストで md を JS の文字列に書くときは `String.raw` を使う（`'\|'` は `|` になり、列の区切りに見えてしまう）。
- 例外：元の本文と読み込み直後の書き出し結果で、ブロックの数か中身（書式を除いた文字）が食い違うと、ブロックの対応が取れない（リンク参照定義 `[a]: URL` はエディタが展開して消す、など）。このときは編集すると本文全体を書き出し直す。編集画面は開いたときに案内を出す。

### 保存と競合

- 編集画面は、入力が止まってから（600ms）保存する。裏方の `saveTicket` は、ファイルの今の中身が「最後に読んだ内容」と同じときだけ書き込む。違えば上書きせず、画面でユーザーに選ばせる。
- 一時ファイル＋rename では書き込まない（同期サービスで版の履歴が切れる、Windows で開かれているファイルの置き換えに失敗する）。理由は `saveTicket` のコメントを参照。
- 空のまま閉じた新規チケットは、このアプリがそのセッションで作り、項目も変えていないものだけを削除する。React の StrictMode は開発中に画面部品を作り直すので、削除は画面部品の片付けではなく `editor/closing.ts` の `afterClose` で行う。

### アーカイブと削除

- `archive/` のチケットは、`Ticket.fileName`（フォルダの中のパス）を `archive/ファイル名` にして区別する。画面と裏方の間ではキー（`Ticket.key`。`personal:archive/ファイル名`）で指す。ファイル名から読む ID（`fileId`）はファイル名だけから読む。
- 監視は `tasks/` から、`tickets/`・`archive/` の直下の md と、`notes/` の下の md と md 以外のファイル（フォルダの中も。`.` で始まるフォルダは除く。md 以外は `isListedNoteFileName` で隠しファイルと一時ファイルを除く）、`days/` の直下の日のファイル（`YYYY-MM-DD.md`）と `routine.md`、`tasks/` 直下の `TAGS.md`・`MEMBERS.md` とその競合コピーだけ。`days/` のファイルは中身を持たず、更新日時だけを `AppState.days` に入れる（時間割の画面が `readDay` で読み、更新日時が変わったら読み直す）。ほかのフォルダは chokidar の `ignored` で入らない。`notes/` の下のフォルダは `MAX_NOTE_FOLDER_DEPTH`（9段）まで読み、監視の `depth` もそれに合わせる（`depth` を決めない無制限の監視では、Windows で変更の通知が数秒遅れ、テストが落ちることがあった）。`archive/` は最初のアーカイブで、`notes/` は「準備する」か最初のノートで作られる。

### ノート

- ノートは `Ticket` とは別の型（`Note`）で、`AppState.notes` に入る。フォルダの中のパスは `notes/ファイル名`、フォルダの中なら `notes/フォルダ/…/ファイル名`（区切りはいつも `/`。`splitNoteKey`・`noteKey`）。`Note.folder` は notes/ の中のフォルダで、mokkan が開いているフォルダの ID は `Note.folderId`。読み書き・保存・競合・ごみ箱への削除は、チケットと同じ IPC（`readTicket`・`saveTicket` など）にノートのキー（`Note.key`）を渡して行う。キーからパスを作るとき（`pathOf`）は、`isSafeNoteFolder` で `notes/` の外や隠しフォルダを指さないことを確かめる。
- `notes/` の下のフォルダは、mokkan のフォルダごとに `FolderInfo.noteFolders`（空のフォルダも含む。個人のフォルダの分は `AppState.noteFolders` にもある）。ノートの画面の木で選んでいる場所は `NoteScope`（mokkan のフォルダと notes/ の中のフォルダ。`activeNoteScope`・`inNoteScope`）。作る（`createNoteFolder`）・ノートを移す（`moveNote`、rename だけ）は、あるフォルダ（`noteFolders` にあるもの）だけを受け付ける。作るフォルダの名前の決まりは `folderNameError`（読むときの `isSafeNoteFolder` より厳しい）。
- ノートの種類（`type`：`record`・`knowledge`・`index`。ない・知らない値は `record`）と見直した日（`reviewed`）は `Note` に入る。`NOTE_FIELD_ORDER` は `id, type, date, reviewed, tags, author, created`。
- テンプレートは `tasks/templates/tickets|notes/*.md`（`listTemplates`）。画面から来たテンプレートの名前でパスを作らず、フォルダにある名前と同じものだけを読む（`readChosenTemplate`）。既定（`TEMPLATE.md`・`NOTE_TEMPLATE.md`）は `fillTemplate`、それ以外は `setFields` で id と created を入れ、`setDefaultsWhereEmpty` でテンプレートで空の項目にだけ初めの値を入れる。見本（`SAMPLE_TEMPLATES`）はルールのファイルと同じ画面で扱うが、ないときだけ置き、中身は比べない（`RuleFileStatus.sample`）。前回選んだテンプレートは個人設定の `templateChoice`。
- ID はチケットとノートをまたいで重ならないようにする（`writeNewFile` で確かめ、`findWarnings(tickets, notes)` で警告する）。`findWarnings` にノートを渡さないと、`source` のあるチケットがすべて「元のノートが見つからない」になる。
- ノートの frontmatter は `NOTE_FIELD_ORDER` の並び順で書き換える（`setFields` の第3引数）。
- 「＋ここからチケット」（`createTicketFromNote`）は、画面が最後に読んだノートの中身を受け取り、ファイルがそれと同じときだけチケットを作って「宿題」に書き戻す。「宿題」の見出しがないノート（`hasHomeworkHeading`）には書き戻さない。チケットのタグには、ノートのタグとプロジェクトのタグ（`projectTag`：`notes/` の直下のフォルダ名。`共通` は除く）を付ける。書き戻しは、選んだ「宿題」の項目の行末に付ける `attachHomework`（項目の文で探す）か、見つからなければ最後に行を足す `appendHomework` で、付けたもののほかは変えない。書き戻すのは `→ [ID](../tickets/ファイル名)` の md のリンクで、チケットのファイル名は初めから `ID_タイトル.md` にする（起動時の名前の付け足しでリンクが切れないように）。
- 移すときは rename だけ。移す先に同じ名前のファイルがあれば、どれも移さない。削除は `shell.trashItem` でごみ箱に移し、完全には消さない（TaskStore には `trash` として渡す。テストでは偽物を渡す）。
- `notes/` の下の md 以外のファイル（資料）は `NoteFile`（`src/shared/noteFile.ts`）で、`AppState.noteFiles` に入る。`lstat` で大きさと更新日時だけを読み、ふつうのファイルでないもの（シンボリックリンクなど）と、`notes/` からの途中にシンボリックリンク・ジャンクションのフォルダがあるもの（`isInsideNotes`：`realpath` が `realpath(notesDir)` に名前をつないだものと同じか）は出さない。監視の chokidar はリンクにしたフォルダの中もたどるので、名前（`noteFileOf`）だけで決めない。起動のときの読み込み（`loadNotesIn` の readdir）はリンクのフォルダをたどらないので、監視で来たノート（`isInLinkedNoteFolder`）とフォルダ（`addDir`）も同じ確かめで除き、起動し直すと消える食い違いをなくしている。キーはノートと同じ形（`personal:notes/案件A/見積書.pdf`）なので、画面はファイル名で見分ける（`isNoteFileKey`）。ノートの IPC（`readTicket` など）は、`has` が md のチケット・ノートだけなので、資料のキーを断る。
- 資料を開くのは `openNoteFile`（`shell.openPath`。開いてよい拡張子 `OPENABLE_EXTENSIONS` だけ）と `revealNoteFile`（`shell.showItemInFolder`）だけ（`noteFileHandlers`）。パスは `TaskStore.noteFilePath` が一覧から作り、開く直前にもう一度 `lstat` と `realpath` で確かめる。チームのフォルダにはほかの人が置いた実行できるファイルも同期されて来るので、拡張子の一覧を広げるときは、実行できるもの（`exe`・`bat`・`ps1`・`js`・`lnk`・`html` など）と、スクリプトを書ける `svg`、Mac で開くと `notes/` の中に展開される `zip` を入れない。
- PDF と画像のプレビューは `readNoteFile`（`TaskStore.readNoteFile`。`noteFilePath` で確かめてから開き、開いた後の大きさで上限を確かめ、その大きさだけ読む）で中身を受け取り、画面が blob: の URL にして出す。`file://` の URL やパスは画面に渡さない（カスタムプロトコルは Electron の PDF ビューアと相性が悪い）。blob の種類（MIME）は拡張子から決める（`previewTypeOf`）ので、html などを足さない。PDF ビューアの保存は `will-download` で、PDF の中のリンクは `navigationAction` で扱う（どちらも `src/main/index.ts`）。

### 時間割

- 画面は `TimetableView`（部品を足さず自前で描く。1時間 48px）。予定の書き換えは、裏方に「何行目の、画面が読んだときの行（`raw`）を、どう変えるか」（`DayEdit`）と、画面が読んだファイルの中身（`base`）を渡す（`updateDay`）。裏方は今の中身が `base` と同じで、その行が `raw` のままのときだけ書く。ファイルがなければ作り、今日か先の日なら `routine.md` の当たる行を写す。
- 画面は書き換えを待ち行列で1件ずつ送り、`base` には最後に読んだ中身（`textRef`。どの日の中身かと組で持つ）を使う（続けて足すと2件目が「ほかで書き換えられた」になった）。書き込みの途中で日を移ったら、前の日の結果は画面に出さず、残りの書き換えはその日を読み直して `base` にする。裏方は行の番号がずれても、`raw` と同じ行が1つだけなら探し直す（`findLine`）。いつもの予定をその日だけ外すときは、`touch`（中身を変えずにファイルを作る）でいつもの予定を写してから消す。
- ドラッグの書き換えは `setState` に渡す関数の中で呼ばない（React の開発中の StrictMode はそれを2回呼ぶので、2回書きに行き、2回目が「ほかで書き換えられた」になった）。動かしている途中の値は ref にも持つ。
- 予定のリンク先は、リンク先のパスで探してから ID で探す（同じ ID の競合コピーがあるときに、リンクしたほうを完了にするため）。md のリンクは個人のフォルダのファイルだけを指す。チームのフォルダのチケットは `タイトル（ID）` で書き（フォルダをまたぐ md のリンクは書かない）、ID で全フォルダから探す（同じ ID なら個人のフォルダのもの）。候補は個人のフォルダのものと、チームのフォルダで自分が担当のもの（`timetableCandidates`）。
- チケットを完了にするのは裏方の `completeTicket`（`status` と `done` の行だけを変え、`createNextRepeat` も呼ぶ）。MTG の議事メモは `createNote` に `title`・`date` を渡して作る。

### カレンダーとガント

- FullCalendar は 7 系を使う。daygrid やテーマは `@fullcalendar/react` の中にある（`@fullcalendar/react/daygrid` など）。6 系の別パッケージ（`@fullcalendar/daygrid` など）は入れない。`temporal-polyfill` は peer 依存なので、コードから使っていなくても消さない。
- SVAR React Gantt は MIT 版だけを使う。PRO 版の機能（日付のないタスク・グループ化・まとめタスクの期間の自動計算など）は使わず、アプリ側で補う。
- SVAR の名前の列は自前で描く。列の id を `text` にすると、SVAR が木の列として独自の字下げと開閉ボタンを付ける。
- SVAR は文字列の id の前に `:` を付けて `data-id` に入れる。日付のない行の棒は、これを使って CSS で隠している。
- SVAR は幅が650px以下だと、グリッドか棒の一方だけを表示する。狭いときは棒（日程）を出す。
- SVAR のテーマの div（`Willow` / `WillowDark`）は高さを持たないので、CSS で `height: 100%` を渡している。渡さないとガントが中身の高さまで伸び、最後の行が横スクロールバーに隠れ、縦にスクロールできなくなる。
- SVAR の棒には class を付けられないので、`GanttView` が行ごとの CSS（`data-id` で選ぶ）で `--bar-bg` などの変数を入れ、塗り方は `main.css` で決める。SVAR の `.wx-task:not(.wx-split).wx-xxx` より強くするため、`main.css` では `.wx-bar.wx-bar` と重ねている。
- FullCalendar の予定には style を渡せないので、タグの色は色相ごとの class（`mk-hue-210` など）を `<style>` で作って付ける。予定の塗り方は FullCalendar のクラシックのテーマより強い `.calendar .mk-event.mk-doing` などで上書きする。
- カレンダーの並び順は、`calendarItems` が1つの数（`order`）にして `eventOrder="mkOrder"` で渡す。比べる関数にすると、親子のまとまりと既定の順を混ぜたときに順が矛盾する。FullCalendar は 0 を「値なし」と同じに扱うことがあるので、1から数える。

### 色とタグの色

- 色の意味の決まりは仕様書の「色の意味」。色は `main.css` の変数（状態＝`--status-*`、優先度＝`--priority-*`、注意＝`--danger`、選択中＝`--selected-ring`）を使い、画面の部品に色を直接書かない。ダークモードの値も変数で切り替える。
- タグの色は色相だけを `tasks/TAGS.md` に保存し、画面では `--tag-h` を渡して `.tag-colored` が淡い色を作る（`tagStyle`）。選んでいないタグは名前から色相を決める（`autoHue`）。
- `TAGS.md` の書き換え（`setTagColor`）は、選んだその場で読んで変えたタグの行だけを書き換え、待ち行列で1件ずつ行う。`TAGS.md` はルールのファイル（`RULE_FILES`）に入れない。

### 本文のリンク

- 他のチケット・ノートへは標準の md のリンク（`[タイトル](../notes/ID_….md)`）で書き、アプリはリンク先のファイル名の先頭の ID だけで探す（`idFromHref`）。名前が変わっても、archive/ に移っても開ける。
- `[[` は入力のきっかけにすぎず、ファイルには残さない。候補は開いているすべてのフォルダから出し、ほかのフォルダのものは md のリンクではなく ID の文字を入れる（`insertPlainText`。フォルダをまたぐ md のリンクは書かない）。本文の ID は全フォルダから探し、同じ ID がいくつかあれば同じフォルダのものを開く（`findById`）。日本語入力の変換中のキーは扱わない（`view.composing`）。
- エディタを通さずに書くリンク（「宿題」への書き戻し・時間割・点検）は、空白や括弧のあるリンク先を `<…>` で囲む（`markdownLinkDestination`）。
- リンク先のファイル名の `%`・`#`・`?` は `%25`・`%23`・`%3F` に書き換えて書く（`encodeLinkPath`。`markdownLinkDestination` と `[[` の候補で使う）。そのまま書くと、`#`・`?` から後ろが見出しや問い合わせとして読まれ、リンク先が見つからなくなる。読むときは `splitHref` で、`#` をそのまま書いた古いリンクも、`#` の手前がファイル名にならなければ全体をファイル名として読む。
- 相対パス（`relativeLinkPath`）は、`notes/` の中のフォルダの深さに合わせて `../` を重ねる。ノートを別のフォルダに移しても、本文のリンクは書き換えない。

### 起動時の見出しの付け足し

- `FolderRegistry.restart` で、`start` の後に `renameUntitledFiles` を呼ぶ（起動時と、フォルダを開き直したとき）。対象の条件は仕様書の「ファイル名」の節。
- rename は Windows で同じ名前のファイルを上書きするので、直前に `existsSync` で確かめてから変える（コピーして消す方法は同期サービスの版の履歴が切れるので使わない。`moveTickets` と同じ）。

### 検索と AI

- 全文検索は、探すたびに裏方がファイルを読む（`TaskStore.search`）。本文を持ち続けない。
- ノートの点検と被リンクも、呼ばれるたびに裏方がファイルを読む（`TaskStore.lint`・`backlinks`）。結果はファイルに書かない。アプリが書き換えるのは、人が「直す」を押したずれたリンクだけ（`fixLink`。`replaceLinkDestination` でそのリンク先の範囲だけを置き換え、`saveTicket` で読んだ中身と同じときだけ書く）。
- 点検の「md でコピー」は、裏方で点検し直して md を作り、electron の `clipboard` に書く（`copyLintReport`）。画面の `navigator.clipboard` は、権限をすべて断っているので使えない。画面から任意の文字を受け取る IPC は作らない。
- アプリから AI を呼ぶことはしない（パソコンの `claude -p`・`agent -p` などを呼ぶと、コマンドの探し方やログインが利用者に分かりにくく、デスクトップアプリだけを入れた PC では使えないため）。AI に頼む作業は、利用者が AI のアプリを `tasks/` で使って行う。アプリはそのための文をコピーするだけ（ノートの下の「AI に頼む文をコピー」は `copyNotePrompt`。画面からはノートのキーだけを受け取り、読み込んでいるノートのときだけ `notePromptText` で文を作る）。
- 設定の「使っている AI」（`aiService`）は、「はじめに」の起動のしかた（`START_LAUNCH`）を書き分けるためだけに使う。

## コマンド

| コマンド | 内容 |
| --- | --- |
| `npm run dev` | 開発モードで起動（画面の変更はすぐ反映、裏方を変えたら自動で再起動） |
| `npm run sandbox` | `sandbox/tasks` にサンプルデータを作る。開発モードは既定でここを読む |
| `npm test` | Vitest（テストは `src/**/*.test.ts` か `tests/**/*.test.ts`） |
| `npm run typecheck` / `npm run lint` | 変更したら両方通す |
| `npm run format` | Prettier。mdは「編集していない部分は変えない」ため `.prettierignore` で対象外にしている |
| `npm run build:win` | Windows 用のインストーラー（NSIS のワンクリック形式、ユーザーごとに入れる）を `dist/` に作る |
| `npm run build:mac` | Mac 用のアプリを Apple シリコン用と Intel 用に作り、ad-hoc 署名をして zip にする（`scripts/package-mac.sh`。Mac の上でだけ動く） |
| `npm run build:linux` | Linux 用の deb（x64）を `dist/` に作る（Linux の上でだけ動く。Windows では WSL2 の中で実行する） |
| `npm run icons` | `build/icon.svg` から `build/icon.ico`・`build/icon.png`・`build/icon.icns`・`resources/icon.png` を作る（Electron で描く。追加のパッケージなし） |
| `npm run rule-history` | リリースした前の版のルールのファイルの原本のハッシュ値を、リリースのタグから `src/main/store/ruleHistory.json` に書く（`scripts/make-rule-history.mjs`。タグが別のクローンにあるときは `-- --repo <場所>`、確かめるだけなら `-- --check`）。`templates/` のルールのファイルの原本を変えたら、その PR で動かす |
| `npm run skill-evals` | 標準の skill の評価を Haiku・Sonnet・Opus で動かす（`--models`・`--skills`・`--concurrency` で絞れる。パソコンの Claude Code を呼ぶ。CI では動かさない） |

- 別のデータフォルダを使うときは、環境変数 `MOKKAN_TASKS_DIR` で指定するか、設定の「フォルダ」の「フォルダを変える…」で選ぶ（環境変数が最優先。個人のフォルダの場所で、チームのフォルダは設定の `teamFolders`）。

## インストーラーとリリース

- 設定は `electron-builder.yml`。同梱するのは `out/`・`resources/`・`package.json` と、`dependencies` のパッケージだけ。
- ビルドは、出力にまとめたパッケージのライセンスの一覧を `out/*/THIRD_PARTY_LICENSES.md` に作る（`electron.vite.config.ts` の `license`）。インストーラーは、それと mokkan の `LICENSE` をインストール先の `licenses/` に置く（`extraFiles`）。
- **`dependencies` には、裏方（`src/main`）が実行時に require するものだけを置く**（今は `@electron-toolkit/utils`・`chokidar`・`yaml`）。画面や preload で使うパッケージは Vite が出力にまとめるので `devDependencies` に入れる。`dependencies` に入れると、インストーラーに `node_modules` として二重に入る。
- 起動は1つだけ（`requestSingleInstanceLock`）。2つ目は、開いているウィンドウを前に出して終わる。ロックは userData ごとなので、開発版とインストール版は同時に動かせる。
- リリース：`package.json` の `version` を上げて main にマージし、`v<version>` のタグを main のコミットに付けて push すると、`.github/workflows/release.yml` がインストーラーを GitHub Release に置く（main 以外のコミットや、version と違うタグ、ルールのファイルの前の版の一覧 `ruleHistory.json` がタグと合わないときは止まる）。自動更新（electron-updater）とコード署名はまだ使っていない。
- `release.yml` はジョブを4つに分けている。`build`（Windows）・`build-mac`（Mac）・`build-linux`（Linux）は読み取りの権限だけで、依存パッケージを入れてテストとビルドをし、インストーラー・zip・deb を成果物として渡す。`release`（Ubuntu）だけが書き込みの権限を持ち、依存パッケージを入れずに、ハッシュ値（`SHA256SUMS.txt`）を作って Release を作る。依存パッケージに悪いコードが入っても、Release を書き換えるトークンに届かないようにするため。
- `electron-builder.yml` の `electronFuses` で、配布するアプリで使わない機能を切っている（`ELECTRON_RUN_AS_NODE`・`NODE_OPTIONS`・`--inspect` を無効にし、コードは app.asar からだけ読んで改ざんを確かめる）。子プロセスに `process.fork` は使えないので、Node のプロセスが要るときは `utilityProcess` を使う。`grantFileProtocolExtraPrivileges` は、画面を `file://` から ES モジュールで読んでいるので切らない。
- インストール版の動作確認は、`dist/win-unpacked/mokkan.exe --remote-debugging-port=<空いているポート> --user-data-dir=<別のフォルダ>` で起動すれば、Chrome DevTools Protocol（CDP）で画面を操作して確かめられる。`--user-data-dir` を付けないと、インストールした mokkan と同じ設定フォルダを使い、それが動いていれば「起動は1つだけ」の仕組みで終わってしまう（環境変数の `APPDATA` では設定フォルダは変わらない）。

### Mac

- Mac 用は `electron-builder --mac --dir` でアプリだけを作り、`scripts/package-mac.sh` が ad-hoc 署名（`codesign --sign -`）をし直して zip にする。electron-builder は証明書がないと署名を飛ばすが、Fuses を書き込むと Electron の本体の署名が壊れ、Apple シリコンでは起動できなくなるため。署名の識別子（`com.kanjiyamamoto66.mokkan`）を確かめ、CI では起動して 15 秒落ちないかも確かめる（`MOKKAN_SMOKE_TEST=1`）。
- アイコンの `build/icon.icns` は `npm run icons` が作る（PNG をそのまま入れた形）。
- アプリのメニューは、Mac だけ「アプリ・ファイル（閉じる ⌘W）・編集・表示（フルスクリーンだけ）・ウィンドウ」にする（ないとコピー・貼り付けのショートカットが効かない。既定のメニューの再読み込みと開発者ツールは出さない。Mac の windowMenu には「閉じる」が入らないので fileMenu を足す）。ウィンドウを閉じても終わらず、Dock から開き直せる。
- キーの表示は `src/renderer/src/keys.ts`（Windows は `Ctrl+N`、Mac は `⌘N`）。「← 戻る」は Mac では ⌘[（⌥← は文字の移動なので使わない）。
- アプリのキー（新規・検索・本文のリンクのクリック）は `isModKey` で受け取る。Mac では ⌘ だけを見て、⌃ は受け取らない（⌃N・⌃K は文字の移動と削除、⌃+クリックは右クリックのため）。
- Mac はファイル名の濁点などを分けた形（NFD）で返すことがあるので、リンク先のパスを比べるときは NFC に揃える（`lintFiles`）。

### Linux

- 配るのは deb（x64）だけ。AppImage は Ubuntu 24.04 以降の AppArmor の制限で sandbox が動かないことがあるので作らない（理由は仕様書の「配り方」）。deb の postinst（electron-builder のもの）が、AppArmor が有効なら `/etc/apparmor.d/mokkan` を置き、user namespace が使えなければ chrome-sandbox を setuid にする。
- `electron-builder.yml` の `deb.depends` は electron-builder の既定の依存に、音（`libasound2t64 | libasound2`）と描画（`libgbm1`）を足したもの（既定のままだと、最小構成の Ubuntu では `libasound.so.2` がなくて起動しない）。`deb.recommends` に日本語と絵文字のフォント（`fonts-noto-cjk`・`fonts-noto-color-emoji`）。`main.css` のフォントの並びにも `Noto Sans CJK JP` を入れている（中国語の字形が選ばれないように）。
- Wayland でウィンドウとアイコンを結び付けるため、`package.json` の `desktopName`（`mokkan.desktop`）と `linux.syncDesktopName` を使う。
- キーの表示と受け取りは Windows と同じ（Ctrl）。設定は `~/.config/mokkan`、削除したファイルは `~/.local/share/Trash` に移る。
- CI と release.yml では、`npm run build:linux` の後に `scripts/smoke-linux.sh` が deb を入れ（sudo）、sandbox の用意を確かめ、xvfb で起動して 15 秒落ちないかを確かめる。
- Windows で開発するときは、WSL2（WSLg で画面が出る）で確かめられる。リポジトリのファイルを WSL の中（`~/` の下）に写して `npm ci`・`npm run build:linux` をし、deb を `sudo apt install ./…deb` で入れ、`mokkan --remote-debugging-port=<ポート>` で起動すれば、WSL の中の Node から CDP で操作できる。Electron は root では sandbox なしでないと起動しないので、起動はふつうのユーザーで行う。

## PRとCI

- 変更はブランチを切って PR にする。main に直接 push しない。
- CI：PRとmainへのpushで、GitHub Actions（`.github/workflows/ci.yml`）が、windows-latest で `npm ci` → typecheck → lint → test → `electron-vite build` を、macos-latest で `npm ci` → test → `npm run build:mac`（起動の確認つき）を、ubuntu-latest で `npm ci` → test → `npm run build:linux` → `scripts/smoke-linux.sh`（deb を入れて起動の確認）を実行する。Mac 用の zip と Linux 用の deb は、main への push のときだけ成果物（`mokkan-mac`・`mokkan-linux`、1日）として置くので、試す人はそこから取ってこられる（PR では置かない。非公開のリポジトリは成果物の置き場所が無料で 500MB までで、1回で約 350MB になるため。上限に当たっても CI は失敗にしない）。フォークからの PR でも動くよう、権限は読み取りだけで、Secret は使わない。
- ワークフローのアクションはコミットの SHA で固定する（横にバージョンをコメントで書く）。更新は Dependabot（`.github/dependabot.yml`）が週に1回 PR にする。
- PR を積み重ねる（前の PR のブランチを向き先にする）ときは注意する。GitHub が向き先を main に変えるのは、向き先のブランチが消されたときだけなので、続けてマージすると後ろの PR は feature のブランチに入り、main には入らない。1つマージしたらそのブランチを消してから次をマージするか、最後に main 向きの PR を1つ出す。

## 技術構成

| 役割 | 採用 |
| --- | --- |
| デスクトップアプリ | Electron 45（TypeScript）。雛形とビルドは electron-vite 6 |
| 画面 | React 19 |
| 本文エディタ | Milkdown 7（`@milkdown/kit`。`@milkdown/react` は使わない） |
| frontmatter | yaml（書式を保ったまま書き換える） |
| 本文のブロック分け | unified / remark-parse / remark-gfm（Milkdown と同じバージョン） |
| カレンダー | FullCalendar 7（MITの標準機能のみ） |
| ガントチャート | SVAR React Gantt（MIT版。有料のPRO機能は使わない） |
| アイコン | Lucide（`lucide-react`、ISC）。上の帯のボタンに使う。画面側だけなので devDependencies |
| ファイル監視 | chokidar 6（Node 22.22 以上が必要） |
| AI との連携 | なし。利用者の AI のアプリ（Claude Code・Cursor など）が `tasks/` を直接読み書きする。アプリは頼む文をコピーするだけ |
| Node.js | 24 LTS（`.node-version` に記載）。Electron が同梱する Node のメジャー版に合わせる（`@types/node` も同じ） |
| パッケージマネージャー | npm |
| テストランナー | Vitest（画面側の往復テストは jsdom） |

上の表にない部品を足すときは、採用する前に最新の状況を確認してから提案してください。

## データの置き場所について

- タスクのデータ（`tasks/`）は、クラウドの同期フォルダ（Google Drive・OneDrive・Dropbox など。ファイルを PC にも置く設定）に置いても使えるようにしています。
- **このリポジトリは同期フォルダの外に置いてください。** 同期フォルダの中に `.git` を置くと壊れることがあります。
- 開発中の動作確認には、リポジトリ内の `.gitignore` 済みの `sandbox/` か、リポジトリ外の適当なフォルダを使ってください。

## 作業環境

- 動作を保証するのは Windows と Linux（deb、x64）です。Mac は基本の動作だけを確かめています（Apple シリコン用と Intel 用）。パスの区切り（`path.join` を使い、`\` や `/` を決め打ちしない）や改行コード（ファイルはLFで保存）に注意してください。
- Linux 版は WSL2 の Ubuntu で確かめる（上の「インストーラーとリリース」の「Linux」）。
- Mac 版は、CI（macos-latest）のテスト・ビルド・起動の確認と、実機での確認で確かめる。
- Node.js は `.node-version` の版を使います（fnm などで切り替える）。
- 日本語入力（IME）の動作は自動テストでは確かめられないので、エディタ周りを変えたら実際に入力して確かめてください。
- `npm run dev` で、使う側と import を別々の編集で続けて足すと、Vite が古い変換を返して「X is not defined」で画面が真っ白（真っ黒）になることがある。ファイルを保存し直してから再読み込みすると直る。
