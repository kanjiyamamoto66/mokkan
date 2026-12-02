// どのフォルダ（個人・チーム）のものかを、表示名と色で出す小さな印。
// フォルダが1つだけのときは出さない（looks が null）。色はタグの色と同じ作り方（--tag-h）で、形はタグと分ける。
// 個人のフォルダのものには、ふつうは出さない（一覧のほとんどの行に同じ印が付き、狭い一覧で行が2段になるので。
// 印のないものが個人のフォルダのもの）。ほかのフォルダのものだけを並べる所（被リンク・リンクの候補）では出す

import { PERSONAL_FOLDER, type FolderId } from '../../../shared/folder'
import { folderStyle, type FolderLooks } from '../folderStyle'

function FolderBadge({
  folder,
  looks,
  showPersonal = false
}: {
  folder: FolderId
  looks: FolderLooks | null
  /** 個人のフォルダのものにも出す（ほかのフォルダのものだけを並べる所） */
  showPersonal?: boolean
}): React.JSX.Element | null {
  const look = looks?.get(folder)
  if (!look || (folder === PERSONAL_FOLDER && !showPersonal)) return null
  return (
    <span
      className="folder-badge tag-colored"
      style={folderStyle(look.hue)}
      title={`フォルダ：${look.label}`}
    >
      {look.label}
    </span>
  )
}

export default FolderBadge
