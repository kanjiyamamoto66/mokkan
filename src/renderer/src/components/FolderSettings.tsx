// 設定の画面の「フォルダ」：個人のフォルダ1つと、チームのフォルダの一覧。
// チームのフォルダを足す・外す（外しても、フォルダのファイルには触らない）・表示名と色を変える（この PC だけの設定）。
// 個人のフォルダの場所を変える操作もここに置く（チームのフォルダはそのまま）。
// チームのフォルダでは、自分の名前をフォルダごとに変えられる（空なら全体の名前）

import { useState } from 'react'
import type { FolderStatus } from '../../../shared/api'
import { MAX_FOLDER_LABEL, MAX_USER_NAME_LENGTH, type FolderInfo } from '../../../shared/folders'
import { errorText } from '../hooks/errors'
import { folderStyle } from '../folderStyle'
import TagColorPicker from './TagColorPicker'

const STATUS_LABELS: Record<FolderStatus, string> = {
  ready: '',
  unset: 'まだ選ばれていません',
  missing:
    '見つかりません（同期が外れていないか、場所が変わっていないかを確かめ、戻ったら「開き直す」を押してください）',
  'not-initialized': 'tickets/ がありません（「準備する」で使えるようになります）'
}

interface RowProps {
  folder: FolderInfo
  /** 全体の自分の名前（チームのフォルダの名前の欄の既定） */
  userName: string
  busy: boolean
  /** 裏方の操作を呼ぶ（失敗したら理由を出す） */
  act: (action: () => Promise<unknown>) => Promise<void>
}

function FolderRow({ folder, userName, busy, act }: RowProps): React.JSX.Element {
  const [label, setLabel] = useState(folder.label)
  const [ownName, setOwnName] = useState(folder.ownUserName ?? '')
  const [picking, setPicking] = useState(false)
  const personal = folder.kind === 'personal'
  // メンバーの一覧（MEMBERS.md）があれば、自分の名前の候補に出し、一覧にない名前なら注意を添える
  const memberListId = `folder-members-${folder.id}`
  const notMember =
    folder.members !== null && folder.userName !== '' && !folder.members.includes(folder.userName)

  /** 表示名を保存する（変わっていなければ書かない。空なら既定のフォルダの名前に戻す） */
  const saveLabel = (): void => {
    const next = label.trim()
    if (next === folder.label) return
    void act(async () => {
      const state = await window.api.setFolderLook(folder.id, { label: next === '' ? null : next })
      setLabel(state.folders.find((f) => f.id === folder.id)?.label ?? next)
    })
  }

  /** このフォルダだけの自分の名前を保存する（変わっていなければ書かない。空なら全体の名前に戻す） */
  const saveOwnName = (): void => {
    const next = ownName.trim()
    if (next === (folder.ownUserName ?? '')) return
    void act(async () => {
      const state = await window.api.setFolderUserName(folder.id, next === '' ? null : next)
      setOwnName(state.folders.find((f) => f.id === folder.id)?.ownUserName ?? '')
    })
  }

  return (
    <li className="folder-setting">
      <div className="folder-setting-head">
        <span className="folder-kind">{personal ? '個人' : 'チーム'}</span>
        <button
          type="button"
          className="folder-color tag-colored"
          style={folderStyle(folder.hue)}
          title="色を変える"
          aria-label={`「${folder.label}」の色を変える`}
          onClick={() => setPicking((p) => !p)}
        />
        <input
          className="folder-label"
          value={label}
          maxLength={MAX_FOLDER_LABEL}
          aria-label={`${personal ? '個人' : 'チーム'}のフォルダの表示名`}
          placeholder="フォルダの名前"
          onChange={(e) => setLabel(e.target.value)}
          onBlur={saveLabel}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              saveLabel()
            }
          }}
        />
        <span className="spacer" />
        {folder.tasksDir && folder.status !== 'missing' && (
          <button
            type="button"
            className="ghost"
            title={`エクスプローラーで開く：${folder.tasksDir}`}
            onClick={() => void act(() => window.api.revealFolder(folder.id))}
          >
            開く
          </button>
        )}
        {folder.status === 'missing' && (
          <button
            type="button"
            className="ghost"
            title="同期が戻ったり、フォルダを元の場所に戻したりした後に、読み直します"
            onClick={() => void act(() => window.api.reopenFolder(folder.id))}
          >
            開き直す
          </button>
        )}
        {folder.status === 'not-initialized' && !personal && (
          <button
            type="button"
            className="ghost"
            disabled={busy}
            onClick={() => void act(() => window.api.initFolder(folder.id))}
          >
            準備する
          </button>
        )}
        {personal ? (
          <button
            type="button"
            className="ghost"
            disabled={busy}
            title="個人のフォルダを別の場所にします（チームのフォルダはそのまま）"
            onClick={() => void act(() => window.api.chooseFolder())}
          >
            フォルダを変える…
          </button>
        ) : (
          <button
            type="button"
            className="ghost"
            disabled={busy}
            title="mokkan の一覧から外します。フォルダのファイルは消えません"
            onClick={() => {
              // 外すと、この PC での表示名・色・自分の名前の設定も消えるので、確かめてから外す
              if (
                !window.confirm(
                  `「${folder.label}」を mokkan の一覧から外します。フォルダのファイルはそのまま残ります。この PC での表示名・色・このフォルダでの自分の名前の設定は消えます。よろしいですか？`
                )
              ) {
                return
              }
              void act(() => window.api.removeTeamFolder(folder.id))
            }}
          >
            外す
          </button>
        )}
      </div>
      <small className="folder-path" title={folder.tasksDir ?? ''}>
        {folder.tasksDir ?? '（未設定）'}
      </small>
      {!personal && (
        <label className="folder-user-name">
          <span>自分の名前</span>
          <input
            value={ownName}
            maxLength={MAX_USER_NAME_LENGTH}
            placeholder={userName ? `${userName}（全体の名前）` : '全体の名前'}
            aria-label={`「${folder.label}」での自分の名前`}
            list={folder.members ? memberListId : undefined}
            onChange={(e) => setOwnName(e.target.value)}
            onBlur={saveOwnName}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                saveOwnName()
              }
            }}
          />
          {folder.members && (
            <datalist id={memberListId}>
              {folder.members.map((m) => (
                <option key={m} value={m} />
              ))}
            </datalist>
          )}
          <small>このフォルダの作成者・「自分」の絞り込みに使います。空なら全体の名前です。</small>
          {notMember && (
            <small className="folder-user-name-warn">
              「{folder.userName}
              」は、このフォルダのメンバーの一覧（MEMBERS.md）にありません。一覧の名前に合わせると、担当者の名前がそろいます。
            </small>
          )}
        </label>
      )}
      {STATUS_LABELS[folder.status] && (
        <small className="folder-status">{STATUS_LABELS[folder.status]}</small>
      )}
      {picking && (
        <TagColorPicker
          tag={folder.label}
          hue={folder.hue}
          chosen={folder.hueChosen}
          onPick={(hue) => void act(() => window.api.setFolderLook(folder.id, { hue }))}
          onClose={() => setPicking(false)}
        />
      )}
    </li>
  )
}

function FolderSettings({
  folders,
  userName
}: {
  folders: FolderInfo[]
  userName: string
}): React.JSX.Element {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const act = async (action: () => Promise<unknown>): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      await action()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="dialog-section">
      <h3>フォルダ</h3>
      <p className="dialog-note">
        個人のフォルダ（時間割を置く）1つと、チームで共有するフォルダをいくつでも開けます。どれも同じ形の
        tasks フォルダです。表示名と色はこの PC だけの設定で、ファイルには書きません。
      </p>
      <ul className="folder-settings">
        {folders.map((f) => (
          <FolderRow key={f.id} folder={f} userName={userName} busy={busy} act={act} />
        ))}
      </ul>
      <button
        type="button"
        className="ghost"
        disabled={busy}
        onClick={() => void act(() => window.api.addTeamFolder())}
      >
        チームのフォルダを足す…
      </button>
      {error && <p className="dialog-error">{error}</p>}
    </section>
  )
}

export default FolderSettings
