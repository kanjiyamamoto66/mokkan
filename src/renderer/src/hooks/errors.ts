// 裏方の操作が失敗したときに画面に出す文（React に依らないので Node でテストする）

/** IPC のエラーの文から、Electron が前に付ける「Error invoking remote method '…': Error: 」を外す */
export function errorText(error: unknown): string {
  return (error as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
}
