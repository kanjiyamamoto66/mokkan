import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import type { Onboarding } from '../../../shared/api'
import type { HelpTopic } from '../../../shared/help'

export interface Dialogs {
  /** 自分の名前（個人設定）。担当者の絞り込みの「自分」と、新しいチケットの作成者に使う */
  userName: string
  saveUserName: (name: string) => Promise<void>
  /** 設定の窓 */
  settingsOpen: boolean
  /** 設定を開く（設定への案内が出ていれば閉じる） */
  openSettings: () => void
  /** 設定を閉じる（初めての起動なら、続けて「はじめに」を出す） */
  closeSettings: () => void
  /** まとめてアーカイブの窓 */
  archiveOpen: boolean
  setArchiveOpen: Dispatch<SetStateAction<boolean>>
  /** 開いているヘルプのタブ。閉じていれば null */
  helpTopic: HelpTopic | null
  setHelpTopic: Dispatch<SetStateAction<HelpTopic | null>>
  /** ノートの画面で、一覧の代わりに点検の結果を出しているか */
  lintOpen: boolean
  setLintOpen: Dispatch<SetStateAction<boolean>>
  /** 設定ボタンへの案内（初めての起動とバージョンアップ）。出さなければ null */
  onboarding: Onboarding | null
  /** 案内の帯の「閉じる」（初めての起動なら、続けて「はじめに」を出す） */
  closeOnboardingBanner: () => void
  /** 見出しを付けたことの案内を閉じたフォルダ（フォルダを変えた先で付けたら、また出す） */
  renameNoticeClosedFor: string | null
  setRenameNoticeClosedFor: Dispatch<SetStateAction<string | null>>
}

/**
 * 窓（設定・アーカイブ・ヘルプ・点検）と案内（設定への案内・「はじめに」・名前の付け足しの案内の帯）と自分の名前
 * @param folderReady フォルダが使える状態か（フォルダを選んだ後に1回だけ、設定への案内を確かめる）
 */
export function useDialogs(folderReady: boolean): Dialogs {
  const [userName, setUserName] = useState('')
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [archiveOpen, setArchiveOpen] = useState(false)
  const [helpTopic, setHelpTopic] = useState<HelpTopic | null>(null)
  const [lintOpen, setLintOpen] = useState(false)
  const [renameNoticeClosedFor, setRenameNoticeClosedFor] = useState<string | null>(null)

  /** 初めての起動で、名前の設定の後に「はじめに」（AI の案内）を出すか */
  const startGuidePending = useRef(false)
  const showStartGuideIfPending = useCallback(() => {
    if (!startGuidePending.current) return
    startGuidePending.current = false
    setHelpTopic('start')
  }, [])
  useEffect(() => {
    window.api
      .getUserName()
      .then(setUserName)
      .catch((e) => console.error('[mokkan] 自分の名前の設定を読めませんでした', e))
  }, [])
  // 初めての起動とバージョンアップのときに、設定ボタンへ案内する。フォルダを選んだ後に1回だけ確かめる
  const [onboarding, setOnboarding] = useState<Onboarding | null>(null)
  const onboardingChecked = useRef(false)
  useEffect(() => {
    if (!folderReady || onboardingChecked.current) return
    onboardingChecked.current = true
    window.api
      .getOnboarding()
      .then((result) => {
        // 初めての起動では、名前の設定（または帯を閉じた）後に「はじめに」を出す
        if (result === 'first') startGuidePending.current = true
        setOnboarding(result)
      })
      .catch((e) => console.error('[mokkan] 設定の案内を確かめられませんでした', e))
  }, [folderReady])
  /** 案内を閉じる（今の版を覚え、次からは出さない） */
  const dismissOnboarding = useCallback(() => {
    setOnboarding(null)
    window.api
      .dismissOnboarding()
      .catch((e) => console.error('[mokkan] 設定の案内を閉じられませんでした', e))
  }, [])
  const closeOnboardingBanner = useCallback(() => {
    dismissOnboarding()
    showStartGuideIfPending()
  }, [dismissOnboarding, showStartGuideIfPending])
  const openSettings = useCallback(() => {
    setSettingsOpen(true)
    if (onboarding) dismissOnboarding()
  }, [onboarding, dismissOnboarding])
  const closeSettings = useCallback(() => {
    setSettingsOpen(false)
    showStartGuideIfPending()
  }, [showStartGuideIfPending])
  const saveUserName = useCallback(async (name: string) => {
    setUserName(await window.api.setUserName(name))
  }, [])

  return {
    userName,
    saveUserName,
    settingsOpen,
    openSettings,
    closeSettings,
    archiveOpen,
    setArchiveOpen,
    helpTopic,
    setHelpTopic,
    lintOpen,
    setLintOpen,
    onboarding,
    closeOnboardingBanner,
    renameNoticeClosedFor,
    setRenameNoticeClosedFor
  }
}
