// 個人設定の画面（tasks/ の外の settings.json に保存する。共有するデータには書かない）

import { useEffect, useRef, useState } from 'react'
import {
  AI_SERVICES,
  AI_SERVICE_NAMES,
  asAiService,
  type AiService
} from '../../../shared/aiService'
import type { RuleFileStatus } from '../../../shared/api'
import {
  initialRuleChoice,
  isRuleBundle,
  ruleFileLabel,
  withRuleBundle
} from '../../../shared/ruleFiles'
import { formatTime, parseTime } from '../../../shared/day'
import { PERSONAL_FOLDER, type FolderId } from '../../../shared/folder'
import { useRuleUpdates } from '../hooks/useRuleUpdates'
import { labelWithKind, type FolderInfo } from '../../../shared/folders'
import FolderSettings from './FolderSettings'

interface Props {
  userName: string
  /** tasks フォルダが使える状態か（ルールのファイルの確認を出すか） */
  folderReady: boolean
  /** 開いているフォルダ（個人のフォルダが先頭） */
  folders: FolderInfo[]
  onSave: (userName: string) => Promise<void>
  onClose: () => void
}

const RULE_STATE_LABELS: Record<RuleFileStatus['state'], string> = {
  same: '最新',
  older: '前の版',
  different: '原本と違う（手で直したか、新しい版の mokkan で更新したもの）',
  missing: 'ない'
}

function errorMessage(e: unknown): string {
  return (e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
}

/**
 * tasks/ のルールのファイル（RULES.md・テンプレート・CLAUDE.md・AGENTS.md・skill）を、このアプリの原本にする
 * 違うファイルは、今のファイルを OS のごみ箱に移してから置き換える（手で直した内容はごみ箱から戻せる）
 * フォルダごとに確かめて更新する（使える状態のフォルダが2つ以上あれば、どのフォルダかを選ぶ）
 */
function RuleFiles({ folders }: { folders: FolderInfo[] }): React.JSX.Element {
  const [folderId, setFolderId] = useState<FolderId | null>(null)
  // 更新を勧めるフォルダ（前の版のもの・ないものがある）。選ぶ欄に「（更新あり）」を付け、初めはそのフォルダを開く
  // （個人のフォルダが最新でチームのフォルダだけ古いときに、開いても全部「最新」に見えて迷わないように）
  const { updates, refresh } = useRuleUpdates(folders, folders.length > 1)
  // 初めに確かめ終わったときに1回だけ、更新のあるフォルダを選ぶ（更新した後に、ほかのフォルダへ勝手に移らないように）。
  // 描画の中で前の値から決める React の書き方（effect で setState すると描画が1回余分になる）
  if (folderId === null && updates !== null) setFolderId(updates[0] ?? PERSONAL_FOLDER)
  // 選んでいたフォルダが外れたり使えなくなったりしたら、個人のフォルダ（並びの先頭）に戻す
  const folder = folders.find((f) => f.id === (folderId ?? PERSONAL_FOLDER)) ?? folders[0]

  return (
    <section className="dialog-section">
      <h3>ルールのファイル</h3>
      <p className="dialog-note">
        tasks フォルダの RULES.md などを、このアプリの版の原本にします。AI
        がノートの書き方やタスクの起こし方に従うには、最新の RULES.md・CLAUDE.md・AGENTS.md と
        skill（.claude/skills/ に置く作業の手順）が要ります。RULES.md と skill
        は一緒に更新します。テンプレートの見本は、ないときだけ置きます（手で直したものは置き換えません）。
        フォルダごとに確かめます。チームのフォルダのファイルは、ほかの人とも共有しています。
      </p>
      {folders.length > 1 && (
        <label className="dialog-field">
          <span>フォルダ</span>
          <select
            value={folder?.id ?? ''}
            onChange={(e) => setFolderId(e.target.value as FolderId)}
          >
            {folders.map((f) => (
              <option key={f.id} value={f.id}>
                {`${labelWithKind(f.label, f.kind)}${updates?.includes(f.id) ? '（更新あり）' : ''}`}
              </option>
            ))}
          </select>
        </label>
      )}
      {/* フォルダを選び直したら、確かめた結果と選んだファイルは作り直す */}
      {folder && <RuleFileList key={folder.id} folder={folder} onUpdated={refresh} />}
    </section>
  )
}

/**
 * 1つのフォルダのルールのファイルの確認と更新
 * 最新のもの（とある見本）は初めはたたみ、更新できるものだけを並べる（選べる行が埋もれないように）
 * @param onUpdated 更新した後（「（更新あり）」の印を確かめ直す）
 */
function RuleFileList({
  folder,
  onUpdated
}: {
  folder: FolderInfo
  onUpdated: () => void
}): React.JSX.Element {
  const [files, setFiles] = useState<RuleFileStatus[] | null>(null)
  const [showAll, setShowAll] = useState(false)
  const [chosen, setChosen] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const show = (statuses: RuleFileStatus[]): void => {
    setFiles(statuses)
    // 前の版のもの・ないものだけを初めから選ぶ。原本と違うもの（手で直した・新しい版で更新した）は選ばない。
    // ただし RULES.md と skill は一緒に更新するので、どれかを選んだら、原本と違うまとまりのほかのものも選ぶ
    setChosen(new Set(initialRuleChoice(statuses)))
  }

  useEffect(() => {
    window.api
      .checkRuleFiles(folder.id)
      .then(show)
      .catch((e) => setError(errorMessage(e)))
  }, [folder.id])

  const update = async (): Promise<void> => {
    if (!files) return
    const names = files.filter((f) => chosen.has(f.name)).map((f) => f.name)
    // 裏方は RULES.md と skill をまとめて更新するので、確認もまとまりに広げた名前で出す
    const updated = withRuleBundle(
      names,
      files.map((f) => f.name)
    )
    const replaced = files.filter((f) => updated.includes(f.name) && f.state === 'different')
    const others =
      folder.kind === 'team'
        ? 'ほかの人が新しい版の mokkan で更新したものなら、古い原本に戻ります。'
        : ''
    const shared =
      folder.kind === 'team'
        ? `チームのフォルダ「${folder.label}」のファイルは、ほかの人とも共有しています。`
        : ''
    if (
      replaced.length > 0 &&
      !window.confirm(
        `${shared}${replaced.map((f) => f.name).join('・')} は原本と違います（手で直したか、新しい版の mokkan で更新したもの）。${others}今のファイルをごみ箱に移してから、この版の原本に置き換えます。よろしいですか？`
      )
    ) {
      return
    }
    setBusy(true)
    setError(null)
    setMessage(null)
    try {
      show(await window.api.updateRuleFiles(names, folder.id))
      const count = updated.filter((n) => files.some((f) => f.name === n && f.state !== 'same'))
      setMessage(`${count.length} 件を最新にしました。`)
      onUpdated()
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      {files === null && !error && <p className="dialog-note">確かめています…</p>}
      {files && files.every((f) => f.state === 'same') && (
        <p className="dialog-note">このフォルダのルールのファイルは、すべて最新です。</p>
      )}
      {files && (
        <ul className="rule-files">
          {files
            .filter((f) => showAll || f.state !== 'same')
            .map((f) => (
              <li key={f.name}>
                <label className="check">
                  <input
                    type="checkbox"
                    disabled={f.state === 'same' || busy}
                    checked={chosen.has(f.name)}
                    onChange={(e) => {
                      const next = new Set(chosen)
                      // RULES.md と skill は一緒に更新するので、チェックもまとめて付け外しする
                      const group = isRuleBundle(f.name)
                        ? files.filter((g) => isRuleBundle(g.name) && g.state !== 'same')
                        : [f]
                      for (const g of group) {
                        if (e.target.checked) next.add(g.name)
                        else next.delete(g.name)
                      }
                      setChosen(next)
                    }}
                  />
                  <code title={f.name}>{ruleFileLabel(f.name)}</code>
                  <span className={`rule-state ${f.state}`}>
                    {f.sample
                      ? f.state === 'missing'
                        ? 'テンプレートの見本（ない）'
                        : 'テンプレートの見本（ある）'
                      : RULE_STATE_LABELS[f.state]}
                  </span>
                </label>
              </li>
            ))}
        </ul>
      )}
      {files && files.some((f) => f.state === 'same') && (
        <button type="button" className="link" onClick={() => setShowAll((v) => !v)}>
          {showAll
            ? '最新のものをたたむ'
            : `最新のもの（${files.filter((f) => f.state === 'same').length} 件）も表示`}
        </button>
      )}
      {message && <p className="dialog-note">{message}</p>}
      {error && <p className="dialog-error">{error}</p>}
      {files && (
        <div className="dialog-actions">
          <button type="button" disabled={busy || chosen.size === 0} onClick={() => void update()}>
            選んだファイルを最新にする
          </button>
        </div>
      )}
    </>
  )
}

/**
 * 作業する時間（時間割で薄く塗り、入り切るかの目安に使う）。「保存」で tasks/days/routine.md の
 * frontmatter の work に書く（AI が時間割を組むときにも読めるように、個人設定ではなくファイルに置く）
 */
function WorkHoursSetting(): React.JSX.Element {
  const [start, setStart] = useState('')
  const [end, setEnd] = useState('')
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    window.api
      .getWorkHours()
      .then((hours) => {
        setStart(formatTime(hours.start))
        setEnd(formatTime(hours.end))
      })
      .catch((e) => setError(errorMessage(e)))
  }, [])

  const save = async (): Promise<void> => {
    setError(null)
    setMessage(null)
    const s = parseTime(start)
    const e = parseTime(end)
    if (s === null || e === null || e <= s) {
      setError('始まりと終わりを 9:00 のように入れ、終わりを始まりより後にしてください')
      return
    }
    try {
      await window.api.setWorkHours({ start: s, end: e })
      setMessage('保存しました。')
    } catch (err) {
      setError(errorMessage(err))
    }
  }

  return (
    <section className="dialog-section">
      <h3>時間割</h3>
      <div className="dialog-field">
        <span>作業する時間</span>
        <span className="dialog-inline">
          <input
            aria-label="作業する時間の始まり"
            value={start}
            size={5}
            onChange={(e) => setStart(e.target.value)}
          />
          〜
          <input
            aria-label="作業する時間の終わり"
            value={end}
            size={5}
            onChange={(e) => setEnd(e.target.value)}
          />
          <button type="button" onClick={() => void save()}>
            保存
          </button>
        </span>
        <small>
          時間割でこの時間を薄く塗り、候補のチケットが入り切るかの目安に使います。tasks フォルダの
          days/routine.md に書くので、AI が時間割を組むときにも使います。
        </small>
      </div>
      {message && <p className="dialog-note">{message}</p>}
      {error && <p className="dialog-error">{error}</p>}
    </section>
  )
}

/** 使っている AI（「はじめに」とヘルプの起動のしかたの書き分けに使う）。選んだらすぐ保存する */
function AiServiceSetting(): React.JSX.Element {
  const [service, setService] = useState<AiService | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    window.api
      .getAiService()
      .then(setService)
      .catch((e) => setError(errorMessage(e)))
  }, [])

  const change = async (next: AiService): Promise<void> => {
    setError(null)
    try {
      await window.api.setAiService(next)
      setService(next)
    } catch (e) {
      setError(errorMessage(e))
    }
  }

  return (
    <section className="dialog-section">
      <h3>AI</h3>
      <label className="dialog-field">
        <span>使っている AI</span>
        <select
          value={service ?? ''}
          disabled={service === null}
          onChange={(e) => {
            const next = asAiService(e.target.value)
            if (next) void change(next)
          }}
        >
          {AI_SERVICES.map((s) => (
            <option key={s} value={s}>
              {AI_SERVICE_NAMES[s]}
            </option>
          ))}
        </select>
        <small>
          「？」の「はじめに」で、選んだ AI を mokkan
          のデータのフォルダで起動するやり方を案内します。アプリから AI
          を呼ぶことはありません。選ぶとすぐに保存します。
        </small>
      </label>
      {error && <p className="dialog-error">{error}</p>}
    </section>
  )
}

function SettingsDialog({
  userName,
  folderReady,
  folders,
  onSave,
  onClose
}: Props): React.JSX.Element {
  const [name, setName] = useState(userName)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    inputRef.current?.focus()
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  const save = async (): Promise<void> => {
    setSaving(true)
    setError(null)
    try {
      await onSave(name)
      onClose()
    } catch (e) {
      setError(
        (e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
      )
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="dialog-backdrop" onMouseDown={onClose}>
      <div
        className="dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-title"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <h2 id="settings-title">設定</h2>
        <p className="dialog-note">
          この PC だけの設定です。tasks
          フォルダには保存しません（作業する時間とルールのファイルを除く）。
        </p>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void save()
          }}
        >
          <label className="dialog-field">
            <span>自分の名前</span>
            <input
              ref={inputRef}
              value={name}
              maxLength={100}
              placeholder="未設定"
              onChange={(e) => setName(e.target.value)}
            />
            <small>
              新しく作るチケットの作成者（author）に入ります。担当者の絞り込みの「自分」にも使います。チームのフォルダでは、下の「フォルダ」でフォルダごとの名前に変えられます。
            </small>
          </label>
          {error && <p className="dialog-error">{error}</p>}
          <div className="dialog-actions">
            <button type="button" className="ghost" onClick={onClose}>
              キャンセル
            </button>
            <button type="submit" className="primary" disabled={saving}>
              保存
            </button>
          </div>
        </form>
        <FolderSettings folders={folders} userName={userName} />
        {folderReady && <WorkHoursSetting />}
        <AiServiceSetting />
        {folderReady && <RuleFiles folders={folders.filter((f) => f.status === 'ready')} />}
      </div>
    </div>
  )
}

export default SettingsDialog
