// TaskStore の監視（chokidar。フォルダごとに1つ）から、変わったファイルを受け取る部品の形
// 監視を部品ごとに作らないのは、Windows で監視が増えると変更の通知が遅れやすく、
// 画面に送る間隔（TaskStore がまとめて送る）も揃えたいため

export interface WatchedPart {
  /** 監視で入れるフォルダ（tasks/ の直下のほかに、中のファイルを受け持つフォルダ） */
  readonly watchedDirs: readonly string[]
  /** この部品が受け持つファイルか（監視の ignored と、変更の振り分けに使う。パスは chokidar が渡す形のまま） */
  owns(path: string): boolean
  /** 監視の準備ができた後に、受け持つファイルをすべて読む */
  loadAll(): Promise<void>
  /** 受け持つファイルが足された・変わった */
  changed(path: string): Promise<void>
  /** 受け持つファイルが消えた */
  removed(path: string): Promise<void>
}

/** 部品が TaskStore から受け取るもの */
export interface PartHost {
  /** フォルダが使える状態か（書き込みの前に確かめる） */
  isReady(): boolean
  /** 状態が変わったので、画面に送る（まとめて送る） */
  scheduleEmit(): void
}
