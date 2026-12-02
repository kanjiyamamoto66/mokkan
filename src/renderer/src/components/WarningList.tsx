import { splitFileKey, type FileKey } from '../../../shared/folder'
import type { TicketWarning } from '../../../shared/ticket'

interface Props {
  warnings: TicketWarning[]
  onOpen: (key: FileKey) => void
}

/** 競合コピーやIDの食い違い、親子関係の問題を知らせる。ファイルは自動で直さない */
function WarningList({ warnings, onOpen }: Props): React.JSX.Element | null {
  if (warnings.length === 0) return null

  return (
    <details className="warnings">
      <summary>⚠ 確認が必要なファイルが {warnings.length} 件あります</summary>
      <ul>
        {warnings.map((w, i) => (
          <li key={`${w.kind}-${i}`}>
            <span className="message">{w.message}</span>
            {/* 開くのはキー、出すのはフォルダの中のパス */}
            {w.keys.map((k) => (
              <button key={k} className="link" onClick={() => onOpen(k)}>
                {splitFileKey(k).path}
              </button>
            ))}
          </li>
        ))}
      </ul>
    </details>
  )
}

export default WarningList
