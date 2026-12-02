import { builtinModules } from 'node:module'
import { defineConfig } from 'eslint/config'
import tseslint from '@electron-toolkit/eslint-config-ts'
import eslintConfigPrettier from '@electron-toolkit/eslint-config-prettier'
import eslintPluginReact from 'eslint-plugin-react'
import eslintPluginReactHooks from 'eslint-plugin-react-hooks'
import eslintPluginReactRefresh from 'eslint-plugin-react-refresh'

// ---- 層の決まり（docs/architecture.md の「層」）----
// import の文字だけで見分ける（パスを解決しない）。相対パスは「../ を重ねた先が main などのフォルダ」で止める

/** Node の組み込み（`node:fs`・`fs`・`fs/promises` など） */
const NODE_BUILTIN = `^(?:node:|(?:${builtinModules
  .filter((name) => !name.startsWith('_') && !name.includes('/'))
  .join('|')})(?:/|$))`
/** electron と、electron の上で動く道具 */
const ELECTRON = '^(?:electron|@electron-toolkit/(?:utils|preload))(?:/|$)'
/** ファイルの監視 */
const CHOKIDAR = '^chokidar(?:/|$)'
/** src の下の層（相対パス。renderer には画面の別名 @renderer/ も含める） */
const layer = (...names) =>
  `^(?:(?:\\.\\./)+(?:${names.join('|')})(?:/|$)${names.includes('renderer') ? '|@renderer/' : ''})`

const MESSAGES = {
  sharedNode:
    'src/shared は画面と裏方の両方から使う、ファイルに触らない処理だけを置きます。ファイルや OS に触る処理は src/main に置いてください（docs/architecture.md）',
  sharedElectron:
    'src/shared は electron・chokidar に依存しません（Node の上でテストし、画面からも使うため）。src/main に置いてください（docs/architecture.md）',
  sharedLayer:
    'src/shared から src/main・src/preload・src/renderer は import しません。共通の型や関数は src/shared に移してください（docs/architecture.md）',
  rendererNode:
    '画面（src/renderer）は sandbox で動くので Node の機能は使えません。ファイルは src/main で扱い、window.api（IPC）を通してください（docs/architecture.md）',
  rendererElectron:
    '画面（src/renderer）から electron は使えません。裏方の機能は window.api（src/preload）を通してください（docs/architecture.md）',
  rendererLayer:
    '画面（src/renderer）から src/main・src/preload は import しません。型と関数は src/shared に置き、裏方の呼び出しは window.api を通してください（docs/architecture.md）',
  preloadLayer:
    'src/preload は IPC を画面に渡すだけです。src/main・src/renderer は import せず、型は src/shared/api.ts から取ってください（docs/architecture.md）',
  mainLayer:
    '裏方（src/main）から src/renderer・src/preload は import しません。共通のものは src/shared に置いてください（docs/architecture.md）',
  ipcElectron:
    'src/main/ipc.ts は Node の上でテストするので electron を import しません。electron の機能は index.ts から引数で渡してください（docs/architecture.md）',
  testing:
    'src/shared/testing.ts はテスト（*.test.ts）だけで使う道具です。本番のコードからは import しません（docs/architecture.md）'
}

/**
 * no-restricted-imports の設定を作る。同じファイルに当たる設定は後のものが丸ごと置き換えるので、
 * ファイルごとに要る決まりをすべて並べる
 */
const restrict = (...rules) => ({
  'no-restricted-imports': [
    'error',
    { patterns: rules.map(([regex, message]) => ({ regex, message })) }
  ]
})

/** テストだけで使う道具（src/shared/testing.ts） */
const TESTING = '(?:^|/)testing$'
const testingRule = [TESTING, MESSAGES.testing]

const SHARED = [
  [NODE_BUILTIN, MESSAGES.sharedNode],
  [ELECTRON, MESSAGES.sharedElectron],
  [CHOKIDAR, MESSAGES.sharedElectron],
  [layer('main', 'preload', 'renderer'), MESSAGES.sharedLayer],
  testingRule
]
const RENDERER = [
  [NODE_BUILTIN, MESSAGES.rendererNode],
  [ELECTRON, MESSAGES.rendererElectron],
  [CHOKIDAR, MESSAGES.rendererNode],
  [layer('main', 'preload'), MESSAGES.rendererLayer],
  testingRule
]
const PRELOAD = [[layer('main', 'renderer'), MESSAGES.preloadLayer], testingRule]
const MAIN = [[layer('renderer', 'preload'), MESSAGES.mainLayer], testingRule]
const IPC = [...MAIN, [ELECTRON, MESSAGES.ipcElectron]]

/** テストは見本のファイルを読むので Node の組み込みを、見本を作るのでテストの道具を使ってよい */
const forTests = (rules) => rules.filter(([regex]) => regex !== NODE_BUILTIN && regex !== TESTING)

const layerRules = [
  { files: ['src/shared/**/*.{ts,tsx}'], rules: restrict(...SHARED) },
  { files: ['src/renderer/**/*.{ts,tsx}'], rules: restrict(...RENDERER) },
  { files: ['src/preload/**/*.{ts,tsx}'], rules: restrict(...PRELOAD) },
  { files: ['src/main/**/*.{ts,tsx}'], rules: restrict(...MAIN) },
  { files: ['src/main/ipc.ts'], rules: restrict(...IPC) },
  { files: ['src/shared/**/*.test.ts'], rules: restrict(...forTests(SHARED)) },
  { files: ['src/renderer/**/*.test.ts'], rules: restrict(...forTests(RENDERER)) },
  { files: ['src/main/**/*.test.ts'], rules: restrict(...forTests(MAIN)) },
  { files: ['src/main/ipc.test.ts'], rules: restrict(...forTests(IPC)) }
]

export default defineConfig(
  { ignores: ['**/node_modules', '**/dist', '**/out'] },
  tseslint.configs.recommended,
  eslintPluginReact.configs.flat.recommended,
  eslintPluginReact.configs.flat['jsx-runtime'],
  {
    settings: {
      react: {
        version: 'detect'
      }
    }
  },
  {
    files: ['**/*.{ts,tsx}'],
    plugins: {
      'react-hooks': eslintPluginReactHooks,
      'react-refresh': eslintPluginReactRefresh
    },
    rules: {
      ...eslintPluginReactHooks.configs.recommended.rules,
      ...eslintPluginReactRefresh.configs.vite.rules
    }
  },
  {
    // 開発用の小さなスクリプトは素のJavaScriptなので、型の注記を求めない
    files: ['scripts/**/*.mjs'],
    rules: {
      '@typescript-eslint/explicit-function-return-type': 'off'
    }
  },
  ...layerRules,
  eslintConfigPrettier
)
