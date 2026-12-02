import {
  SORT_KEYS,
  UNASSIGNED,
  type ListFilter,
  type ListSort,
  type Priority,
  type SortDirection,
  type SortKey,
  type Status
} from '../../../shared/ticket'
import type { TagColors } from '../../../shared/tagColor'
import { groupTags, tagChipLabel } from '../../../shared/tagKey'
import { PRIORITY_LABELS, SORT_DIRECTION_LABELS, SORT_LABELS, STATUS_LABELS } from '../labels'
import { tagStyle } from '../tagStyle'
import type { FolderInfo } from '../../../shared/folders'
import { folderStyle } from '../folderStyle'
import { clearedFilter, isFiltering } from '../hooks/listData'

interface Props {
  filter: ListFilter
  /** 開いているフォルダ。2つ以上あるときだけ、フォルダの絞り込みを出す */
  folders: FolderInfo[]
  tags: string[]
  /** これまでに入力された担当者の名前 */
  assignees: string[]
  /** 自分の名前（全体の名前と、チームのフォルダごとの名前。myNames）。空なら「自分」の選択は出さない */
  myNames: string[]
  /** 「着手日が先のものも表示」を出すか（一覧だけ） */
  showFutureStartOption: boolean
  /** 最新の絞り込み条件から新しい条件を作る関数を渡す（連続して押しても取りこぼさない） */
  onChange: (update: (filter: ListFilter) => ListFilter) => void
  /** 一覧の並び順。渡したときだけ並べ替えの選択を出す（一覧だけ） */
  sort?: ListSort
  onSortChange?: (sort: ListSort) => void
  /** タグの絞り込みだけを出す（ノートの一覧。タグの選択は一覧・カレンダー・ガントと共通） */
  tagsOnly?: boolean
  /** タグの色（TAGS.md） */
  tagColors: TagColors
  /** 行の右端に置く操作（ノートの一覧の「点検」など） */
  actions?: React.ReactNode
}

const FILTER_STATUSES: Status[] = ['todo', 'doing', 'waiting']
const PRIORITIES: Priority[] = [1, 2, 3]

/** 基準を選んだときの向き。作成日・更新日時は新しいものから見たいことが多いので降順にする */
const INITIAL_DIRECTION: Record<SortKey, SortDirection> = {
  due: 'asc',
  start: 'asc',
  priority: 'asc',
  created: 'desc',
  modified: 'desc',
  status: 'asc',
  title: 'asc'
}

/**
 * 担当者の選択肢。自分を先頭に、未割り当てを最後に置く
 * 「自分」は自分の名前（フォルダごとに違うこともある）をまとめて選ぶ
 */
function assigneeChoices(
  assignees: string[],
  myNames: string[]
): { key: string; values: string[]; label: string; title?: string }[] {
  return [
    ...(myNames.length > 0
      ? [{ key: 'me', values: myNames, label: '自分', title: `自分（${myNames.join('・')}）` }]
      : []),
    ...assignees
      .filter((a) => !myNames.includes(a))
      .map((a) => ({ key: `name:${a}`, values: [a], label: a })),
    { key: 'unassigned', values: [UNASSIGNED], label: '未割り当て' }
  ]
}

/** 選択肢の名前がすべて選ばれていれば外し、そうでなければすべて選ぶ */
function toggleAll(list: string[], values: string[]): string[] {
  return values.every((v) => list.includes(v))
    ? list.filter((v) => !values.includes(v))
    : [...list, ...values.filter((v) => !list.includes(v))]
}

function toggle<T>(list: T[], value: T): T[] {
  return list.includes(value) ? list.filter((v) => v !== value) : [...list, value]
}

function FilterBar({
  filter,
  folders,
  tags,
  assignees,
  myNames,
  showFutureStartOption,
  onChange,
  sort,
  onSortChange,
  tagsOnly = false,
  tagColors,
  actions
}: Props): React.JSX.Element {
  // 絞り込みは起動の後も残るので、まとめて外せるようにする。
  // 何も絞り込んでいなくても押せない形で出しておく（絞り込んだときにボタンが増えて、一覧がずれないように）
  const filtering = isFiltering(filter, tagsOnly)
  const clear = (
    <button
      className="ghost clear-filter"
      disabled={!filtering}
      title={
        !filtering
          ? '絞り込んでいるときに、まとめて外せます'
          : tagsOnly
            ? '選んだタグを外します'
            : '絞り込みをすべて外します（並び順はそのまま）'
      }
      onClick={() => onChange((f) => clearedFilter(f, tagsOnly))}
    >
      絞り込みを解除
    </button>
  )
  const tagChip = (tag: string, label: string): React.JSX.Element => (
    <button
      key={tag}
      className={filter.tags.includes(tag) ? 'chip tag-colored on' : 'chip tag-colored'}
      style={tagStyle(tag, tagColors)}
      title={tag}
      onClick={() => onChange((f) => ({ ...f, tags: toggle(f.tags, tag) }))}
    >
      {label}
    </button>
  )
  // キー（顧客/A社 の「顧客」）ごとにまとめて出す。キーのないタグは最後（キーのあるタグがあるときだけ「その他」と書く）
  const groups = groupTags(tags)
  const hasKeys = groups.some((g) => g.key !== null)
  const tagGroup = tags.length > 0 && (
    <div
      className="group tag-filter"
      title="同じキーのタグはどれかに合うもの、違うキーのタグはすべてに合うものを出します"
    >
      <span className="label">タグ</span>
      {groups.map((g) => {
        if (g.key === null) {
          const chips = g.tags.map((tag) => tagChip(tag, tag))
          return hasKeys ? (
            <span key="(none)" className="tag-key-group">
              <span className="tag-key-label">その他</span>
              {chips}
            </span>
          ) : (
            chips
          )
        }
        const all = g.tags.every((t) => filter.tags.includes(t))
        return (
          <span key={`key:${g.key}`} className="tag-key-group">
            <button
              className={all ? 'chip tag-key on' : 'chip tag-key'}
              title={`「${g.key}」のタグすべてで絞り込む（もう一度押すと外す）`}
              onClick={() =>
                onChange((f) => ({
                  ...f,
                  tags: all
                    ? f.tags.filter((t) => !g.tags.includes(t))
                    : [...f.tags, ...g.tags.filter((t) => !f.tags.includes(t))]
                }))
              }
            >
              {g.key}
            </button>
            {g.tags.map((tag) => tagChip(tag, tagChipLabel(tag, tags)))}
          </span>
        )
      })}
    </div>
  )
  if (tagsOnly) {
    return (
      <div className="filters">
        {tagGroup}
        <div className="group filter-actions">
          {clear}
          {actions}
        </div>
      </div>
    )
  }

  return (
    <div className="filters">
      {folders.length > 1 && (
        <div className="group" title="選んだフォルダのものだけを出します（選んでいなければすべて）">
          <span className="label">フォルダ</span>
          {folders.map((folder) => (
            <button
              key={folder.id}
              className={
                filter.folders.includes(folder.id)
                  ? 'chip folder-chip tag-colored on'
                  : 'chip folder-chip tag-colored'
              }
              style={folderStyle(folder.hue)}
              // 長い表示名は欠けるので、表示名も添える
              title={folder.tasksDir ? `${folder.label}：${folder.tasksDir}` : folder.label}
              onClick={() => onChange((f) => ({ ...f, folders: toggle(f.folders, folder.id) }))}
            >
              {folder.label}
            </button>
          ))}
        </div>
      )}
      {sort && onSortChange && (
        <div className="group">
          <span className="label">並び順</span>
          <select
            className="sort-key"
            aria-label="並べ替えの基準"
            value={sort.key}
            onChange={(e) => {
              const key = e.target.value as SortKey
              onSortChange({ key, direction: INITIAL_DIRECTION[key] })
            }}
          >
            {SORT_KEYS.map((k) => (
              <option key={k} value={k}>
                {SORT_LABELS[k]}
              </option>
            ))}
          </select>
          <button
            className="chip"
            title="並べる向きを切り替える"
            onClick={() =>
              onSortChange({ ...sort, direction: sort.direction === 'asc' ? 'desc' : 'asc' })
            }
          >
            {sort.direction === 'asc' ? '↑' : '↓'} {SORT_DIRECTION_LABELS[sort.key][sort.direction]}
          </button>
        </div>
      )}
      <div className="group">
        <span className="label">状態</span>
        {FILTER_STATUSES.map((s) => (
          <button
            key={s}
            className={filter.statuses.includes(s) ? 'chip on' : 'chip'}
            onClick={() => onChange((f) => ({ ...f, statuses: toggle(f.statuses, s) }))}
          >
            {STATUS_LABELS[s]}
          </button>
        ))}
      </div>
      <div className="group">
        <span className="label">優先度</span>
        {PRIORITIES.map((p) => (
          <button
            key={p}
            className={filter.priorities.includes(p) ? 'chip on' : 'chip'}
            onClick={() => onChange((f) => ({ ...f, priorities: toggle(f.priorities, p) }))}
          >
            <span className={`priority-dot p${p}`} aria-hidden />
            {PRIORITY_LABELS[p]}
          </button>
        ))}
      </div>
      {/* 長さの変わらない項目の後ろ（ふつうは1行目の終わり）に置く。タグなどの後ろだと、折り返して1行増えやすい */}
      <div className="group">{clear}</div>
      {tagGroup}
      {(assignees.length > 0 || myNames.length > 0) && (
        <div className="group">
          <span className="label">担当者</span>
          {assigneeChoices(assignees, myNames).map(({ key, values, label, title }) => (
            <button
              key={key}
              className={values.every((v) => filter.assignees.includes(v)) ? 'chip on' : 'chip'}
              title={title}
              onClick={() => onChange((f) => ({ ...f, assignees: toggleAll(f.assignees, values) }))}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      {showFutureStartOption && (
        <label className="check">
          <input
            type="checkbox"
            checked={filter.showFutureStart}
            onChange={(e) => onChange((f) => ({ ...f, showFutureStart: e.target.checked }))}
          />
          着手日が先のものも表示
        </label>
      )}
      <label className="check">
        <input
          type="checkbox"
          checked={filter.showDone}
          onChange={(e) => onChange((f) => ({ ...f, showDone: e.target.checked }))}
        />
        完了も表示
      </label>
      <label className="check">
        <input
          type="checkbox"
          checked={filter.showArchived}
          onChange={(e) => onChange((f) => ({ ...f, showArchived: e.target.checked }))}
        />
        アーカイブも表示
      </label>
      {actions && <div className="group filter-actions">{actions}</div>}
    </div>
  )
}

export default FilterBar
