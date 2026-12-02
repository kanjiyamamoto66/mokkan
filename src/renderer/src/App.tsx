import { useCallback, useMemo } from 'react'
import {
  CalendarDays,
  ChartGantt,
  CircleHelp,
  Clock,
  FolderOpen,
  List,
  NotebookText,
  Settings,
  type LucideIcon
} from 'lucide-react'
import CalendarView from './components/CalendarView'
import FilterBar from './components/FilterBar'
import GanttView from './components/GanttView'
import TimetableView from './components/TimetableView'
import FolderSetup from './components/FolderSetup'
import SearchBox from './components/SearchBox'
import SettingsDialog from './components/SettingsDialog'
import ArchiveDialog from './components/ArchiveDialog'
import TicketEditor from './components/TicketEditor'
import NoteList from './components/NoteList'
import NoteFileView from './components/NoteFileView'
import NoteLintPanel from './components/NoteLintPanel'
import NoteFolderTree from './components/NoteFolderTree'
import NewButton from './components/NewButton'
import TicketList from './components/TicketList'
import WarningList from './components/WarningList'
import PaneSplitter from './components/PaneSplitter'
import HelpDialog from './components/HelpDialog'
import type { PaneView } from '../../shared/paneWidth'
import { archiveFolders, myNames } from '../../shared/folders'
import { splitFileKey } from '../../shared/folder'
import { isNoteFileKey } from '../../shared/noteFile'
import { useAppState } from './hooks/useAppState'
import { useCreate } from './hooks/useCreate'
import { useDialogs } from './hooks/useDialogs'
import { useErrorMessage } from './hooks/useErrorMessage'
import { useListData } from './hooks/useListData'
import { useListPrefs } from './hooks/useListPrefs'
import { isFiltering } from './hooks/listData'
import { useRuleUpdates } from './hooks/useRuleUpdates'
import { useSavedFilter } from './hooks/useSavedFilter'
import { useSelection } from './hooks/useSelection'

type View = PaneView

const VIEWS: readonly View[] = ['list', 'calendar', 'gantt', 'timetable', 'notes']
const VIEW_LABELS: Record<View, string> = {
  list: '一覧',
  calendar: 'カレンダー',
  gantt: 'ガント',
  timetable: '時間割',
  notes: 'ノート'
}

/** 上の帯の、表示の切り替えのアイコン（帯が狭いときはアイコンだけにする） */
const VIEW_ICONS: Record<View, LucideIcon> = {
  list: List,
  calendar: CalendarDays,
  gantt: ChartGantt,
  timetable: Clock,
  notes: NotebookText
}

/**
 * 画面の全体。状態と操作は hooks/ のまとまりごとの hook が持ち（docs/architecture.md の「画面の hook」）、
 * ここでは画面を組み立てる
 */
function App(): React.JSX.Element {
  const state = useAppState()
  const { error, setError, run } = useErrorMessage()
  const prefs = useListPrefs()
  const {
    view,
    setView,
    filter,
    setFilter,
    sort,
    changeSort,
    setGrouping,
    setNoteScope,
    noteTypes,
    setNoteTypes,
    timetableDate,
    setTimetableDate,
    editorWidth,
    resizeEditor,
    commitEditorWidth
  } = prefs
  const data = useListData(state, prefs)
  const {
    today,
    folders,
    folderLooks,
    tickets,
    notes,
    timetableTickets,
    personalNotes,
    noteFolders,
    tagColors,
    visible,
    activeScope,
    notesForTree,
    visibleNotes,
    noteFiles,
    visibleNoteFiles,
    hiddenNoteFiles,
    tags,
    assignees,
    events,
    ganttKeys,
    ganttGrouping,
    rows,
    warnings,
    titles
  } = data
  const folderIds = useMemo(() => folders.map((f) => f.id), [folders])
  const { selected, select, open, openFromSearch, jump, close, applyMoved, goBack, backLabel } =
    useSelection(data.titleOfKey, folderIds, setError)
  const ready = state?.folderStatus === 'ready'
  const dialogs = useDialogs(ready)
  const { newKind, targetFolder, templates, choice, loadTemplates, createWith, createNoteFolder } =
    useCreate({
      prefs,
      folders,
      folderReady: ready,
      run,
      select
    })

  // 「自分」の絞り込みは、全体の名前とチームのフォルダごとの名前をまとめて選ぶ
  const ownNames = useMemo(() => myNames(dialogs.userName, folders), [dialogs.userName, folders])

  // 絞り込みは個人設定に残し、起動したときに前回のものに戻す（今は使えないフォルダ・タグ・名前は外す）
  const filterChoices = useMemo(
    () =>
      ready
        ? { folders: folders.map((f) => f.id), tags, names: [...assignees, ...ownNames] }
        : null,
    [ready, folders, tags, assignees, ownNames]
  )
  useSavedFilter(filter, setFilter, filterChoices)

  // 版を上げたときの「ルールのファイルが新しくなりました」に、どのフォルダかを添える（フォルダが2つ以上のとき）
  const { updates: ruleUpdates } = useRuleUpdates(
    folders,
    ready && dialogs.onboarding === 'rules-updated' && folders.length > 1
  )
  const ruleUpdateWhere =
    ruleUpdates && ruleUpdates.length > 0
      ? `（${ruleUpdates.map((id) => folders.find((f) => f.id === id)?.label ?? id).join('・')}）`
      : ''

  // まとめてアーカイブは、絞り込みで選んでいるフォルダだけ（選んでいなければ個人のフォルダだけ）
  const archiveTargets = useMemo(
    () => archiveFolders(filter.folders, folders),
    [filter.folders, folders]
  )
  const archiveDoneBefore = useCallback(
    async (cutoff: string) =>
      applyMoved(await window.api.archiveDoneBefore(cutoff, archiveTargets)),
    [applyMoved, archiveTargets]
  )

  if (!state) return <div className="loading">読み込み中…</div>

  return (
    <div className="app">
      <header className="header">
        <h1 className="brand">mokkan</h1>
        {ready && (
          <nav className="views">
            {VIEWS.map((v) => {
              const Icon = VIEW_ICONS[v]
              return (
                <button
                  key={v}
                  className={view === v ? 'view with-icon shrink-4 on' : 'view with-icon shrink-4'}
                  onClick={() => setView(v)}
                  title={VIEW_LABELS[v]}
                  aria-label={VIEW_LABELS[v]}
                >
                  <Icon className="icon" aria-hidden="true" />
                  <span className="btn-label">{VIEW_LABELS[v]}</span>
                </button>
              )
            })}
          </nav>
        )}
        {ready && <SearchBox folders={folders} folderLooks={folderLooks} onOpen={openFromSearch} />}
        <div className="folder" title={state.tasksDir ?? ''}>
          <span className="folder-path">{state.tasksDir ?? 'フォルダ未設定'}</span>
        </div>
        {state.tasksDir && (
          <button
            className="ghost with-icon shrink-2"
            onClick={() => run(() => window.api.revealFolder())}
            title={`フォルダを開く：${state.tasksDir}`}
            aria-label="フォルダを開く"
          >
            <FolderOpen className="icon" aria-hidden="true" />
            <span className="btn-label">フォルダを開く</span>
          </button>
        )}
        <button
          className={
            dialogs.onboarding ? 'ghost with-icon shrink-3 has-dot' : 'ghost with-icon shrink-3'
          }
          onClick={dialogs.openSettings}
          title={dialogs.onboarding ? '設定（確かめてほしいことがあります）' : '設定'}
          aria-label="設定"
        >
          <Settings className="icon" aria-hidden="true" />
          <span className="btn-label">設定</span>
        </button>
        <button
          className="ghost with-icon help-button"
          onClick={() => dialogs.setHelpTopic(view)}
          title="ヘルプ：この画面でできることと、手元の AI に頼めること"
          aria-label="ヘルプ"
        >
          <CircleHelp className="icon" aria-hidden="true" />
        </button>
        <NewButton
          label={view === 'notes' ? '新規ノート' : '新規'}
          disabled={!ready}
          choice={choice[newKind]}
          templates={newKind === 'note' ? templates.notes : templates.tickets}
          target={folderLooks?.get(targetFolder) ?? null}
          onOpenMenu={loadTemplates}
          onCreate={(template) => void createWith(template)}
        />
      </header>

      {error && (
        <div className="error" role="alert">
          {error}
          <button className="ghost" onClick={() => setError(null)}>
            閉じる
          </button>
        </div>
      )}

      {ready && dialogs.onboarding && (
        <div className="banner" role="status">
          <span>
            {dialogs.onboarding === 'first'
              ? 'はじめに、設定で自分の名前を入れてください（新しいチケットの作成者や、担当者の絞り込みの「自分」に使います）。'
              : `ルールのファイルが新しくなりました${ruleUpdateWhere}。設定で更新できます（更新しないと、AI が古い決まりで動きます）。`}
          </span>
          <span className="actions">
            <button className="primary" onClick={dialogs.openSettings}>
              設定を開く
            </button>
            <button className="ghost" onClick={dialogs.closeOnboardingBanner}>
              閉じる
            </button>
          </span>
        </div>
      )}

      {ready && state.renamedOnStart > 0 && dialogs.renameNoticeClosedFor !== state.tasksDir && (
        <div className="banner" role="status">
          <span>
            {state.renamedOnStart} 件のファイル名に見出しを付けました（ID だけの名前だったもの）。
          </span>
          <button
            className="ghost"
            onClick={() => dialogs.setRenameNoticeClosedFor(state.tasksDir)}
          >
            閉じる
          </button>
        </div>
      )}

      {ready ? (
        <div
          className={[
            'panes',
            `view-${view}`,
            selected ? 'with-editor' : '',
            editorWidth !== null ? 'custom-width' : ''
          ].join(' ')}
          style={
            editorWidth !== null
              ? ({ '--editor-width': `${editorWidth}px` } as React.CSSProperties)
              : undefined
          }
        >
          {view === 'notes' && (
            <NoteFolderTree
              folders={folders}
              notes={notesForTree}
              selected={activeScope}
              onSelect={setNoteScope}
              types={noteTypes}
              onTypesChange={setNoteTypes}
              onCreateFolder={createNoteFolder}
            />
          )}
          <main className="main">
            <WarningList warnings={warnings} onOpen={open} />
            {/* 点検はすべてのノートを見るので、絞り込みは出さない。時間割はその日の予定なので出さない */}
            {!(view === 'notes' && dialogs.lintOpen) && view !== 'timetable' && (
              <FilterBar
                filter={filter}
                folders={folders}
                tags={tags}
                assignees={assignees}
                myNames={ownNames}
                showFutureStartOption={view === 'list'}
                sort={view === 'list' ? sort : undefined}
                onSortChange={changeSort}
                onChange={setFilter}
                tagsOnly={view === 'notes'}
                tagColors={tagColors}
                actions={
                  view === 'notes' && (
                    <button
                      className="ghost"
                      onClick={() => dialogs.setLintOpen(true)}
                      title="切れたリンク・見直していない知識・入口から外れた知識などを探します"
                    >
                      点検…
                    </button>
                  )
                }
              />
            )}
            {view === 'list' && (
              <>
                <TicketList
                  tickets={visible}
                  today={today}
                  titles={titles}
                  selected={selected?.key ?? null}
                  tagColors={tagColors}
                  folderLooks={folderLooks}
                  onOpen={open}
                />
                <footer className="footer">
                  <span>
                    {visible.length} 件を表示中{isFiltering(filter) ? '・絞り込み中' : ''}（未完了{' '}
                    {tickets.filter((t) => t.status !== 'done').length} 件 / 全{' '}
                    {tickets.filter((t) => !t.archived).length} 件
                    {tickets.some((t) => t.archived) &&
                      ` / アーカイブ ${tickets.filter((t) => t.archived).length} 件`}
                    ）
                  </span>
                  <button className="ghost" onClick={() => dialogs.setArchiveOpen(true)}>
                    まとめてアーカイブ…
                  </button>
                </footer>
              </>
            )}
            {view === 'notes' && dialogs.lintOpen && (
              <NoteLintPanel
                stamp={state}
                folders={folders.filter((f) => f.status === 'ready')}
                initialFolder={activeScope.folder}
                onOpen={open}
                onSelectFolder={(scope) => {
                  setNoteScope(scope)
                  dialogs.setLintOpen(false)
                }}
                onClose={() => dialogs.setLintOpen(false)}
              />
            )}
            {view === 'notes' && !dialogs.lintOpen && (
              <>
                <NoteList
                  notes={visibleNotes}
                  tickets={tickets}
                  files={visibleNoteFiles}
                  hiddenFiles={hiddenNoteFiles}
                  scope={activeScope}
                  folderLooks={folderLooks}
                  selected={selected?.key ?? null}
                  tagColors={tagColors}
                  onOpen={open}
                />
                <footer className="footer">
                  <span>
                    {visibleNotes.length} 件を表示中
                    {isFiltering(filter, true) ? '・タグで絞り込み中' : ''}（全 {notes.length} 件）
                  </span>
                </footer>
              </>
            )}
            {view === 'calendar' && (
              <CalendarView
                items={events}
                selected={selected?.key ?? null}
                tagColors={tagColors}
                tags={tags}
                folderLooks={folderLooks}
                onOpen={open}
              />
            )}
            {view === 'timetable' && (
              <TimetableView
                date={timetableDate ?? today}
                today={today}
                onDateChange={(date) => setTimetableDate(date === today ? null : date)}
                tickets={tickets}
                candidateTickets={timetableTickets}
                notes={personalNotes}
                folderLooks={folderLooks}
                noteFolders={noteFolders}
                days={state.days}
                selected={selected?.key ?? null}
                onOpen={open}
                onError={setError}
              />
            )}
            {view === 'gantt' && (
              <GanttView
                rows={rows}
                grouping={ganttGrouping}
                groupKeys={ganttKeys}
                today={today}
                selected={selected?.key ?? null}
                compact={selected !== null}
                tagColors={tagColors}
                tags={tags}
                folderLooks={folderLooks}
                onGroupingChange={setGrouping}
                onOpen={open}
              />
            )}
          </main>
          {selected && (
            <PaneSplitter
              width={editorWidth}
              onResize={resizeEditor}
              onCommit={commitEditorWidth}
            />
          )}
          {/* notes/ の下の md 以外のファイルは、編集画面の代わりにファイルの欄を出す（中身は読まない） */}
          {selected && isNoteFileKey(selected.key) && (
            <NoteFileView
              key={selected.key}
              fileKey={selected.key}
              file={noteFiles.find((f) => f.key === selected.key)}
              folderLooks={folderLooks}
              run={run}
              onBack={goBack}
              backLabel={backLabel}
              onClose={close}
            />
          )}
          {selected && !isNoteFileKey(selected.key) && (
            <TicketEditor
              key={selected.key}
              fileKey={selected.key}
              isNew={selected.isNew}
              tickets={tickets}
              notes={notes}
              noteFiles={noteFiles}
              // ノートを移す先は、開いているファイルと同じ mokkan のフォルダの notes/ の中
              noteFolders={
                folders.find((f) => f.id === splitFileKey(selected.key).folder)?.noteFolders ?? []
              }
              // 担当者・作成者の候補は、開いているファイルのフォルダのメンバーの一覧（MEMBERS.md）
              members={
                folders.find((f) => f.id === splitFileKey(selected.key).folder)?.members ?? null
              }
              tagColors={tagColors}
              folderLooks={folderLooks}
              onOpen={open}
              // 入口のノートの「一覧で見る」：そのプロジェクトのタグの未完了のチケットを一覧に出す
              onShowTag={prefs.showTagInList}
              onBack={goBack}
              backLabel={backLabel}
              onClose={close}
              onMoved={applyMoved}
              jump={jump}
            />
          )}
        </div>
      ) : (
        <FolderSetup
          state={state}
          onChoose={() => run(() => window.api.chooseFolder())}
          onInit={() => run(() => window.api.initFolder())}
        />
      )}

      {dialogs.archiveOpen && (
        <ArchiveDialog
          tickets={tickets}
          folders={folders}
          targetFolders={archiveTargets}
          today={today}
          onArchive={archiveDoneBefore}
          onClose={() => dialogs.setArchiveOpen(false)}
        />
      )}

      {dialogs.helpTopic && (
        <HelpDialog
          initial={dialogs.helpTopic}
          folders={folders}
          onClose={() => dialogs.setHelpTopic(null)}
        />
      )}

      {dialogs.settingsOpen && (
        <SettingsDialog
          userName={dialogs.userName}
          folderReady={ready}
          folders={folders}
          onSave={dialogs.saveUserName}
          onClose={dialogs.closeSettings}
        />
      )}
    </div>
  )
}

export default App
