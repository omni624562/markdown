/**
 * 桌面版（Tauri）專用的橋接：原生對話框、資料夾工作區、檔案監看、全文搜尋、圖片存檔、AI 協作。
 * 在一般瀏覽器裡 `desktop` 為 null，其餘程式碼照常走網頁 API。
 */
import { isMobileApp } from "./platform.ts";
import type { UsageHistory } from "./usage-summary.ts";
import type { DocInfo } from "./doc-index.ts";
import type { FileRef } from "./links.ts";
import type { FolderListing } from "./folder-list.ts";
import type { ZipExtracted, ZipListing, ZipOpened } from "./zip-list.ts";
import { adoOnline } from "./ado-online.ts";
import { t } from "./i18n.ts";
import type { WikiPageInfo } from "./wiki-coedit.ts";
import type { Iteration } from "./work-item-fields.ts";
import type { SprintData } from "./sprint-review.ts";
import type { KindStates } from "./work-item-filter.ts";

interface TauriCore {
  /** `args` 是位元組時當成請求本文直接傳送（大檔案不用轉成 base64），其他資料放在標頭。 */
  invoke<T>(cmd: string, args?: Record<string, unknown> | Uint8Array, options?: { headers: Record<string, string> }): Promise<T>;
  convertFileSrc(path: string, protocol?: string): string;
  /** 原生端送資料給這個頁面的通道（Rust 的 `tauri::ipc::Channel`）：當作指令的參數傳過去，只有建立它的 webview 收得到。 */
  Channel: new <T>() => { onmessage: (message: T) => void };
}

interface TauriEvent {
  listen<T>(event: string, handler: (e: { payload: T }) => void): Promise<() => void>;
}

declare global {
  interface Window {
    __TAURI__?: { core: TauriCore; event: TauriEvent };
  }
}

/** 視窗內容區裡的一塊範圍（實體像素），Office 預覽用。 */
export interface PreviewArea {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** 一個副檔名現在由誰開啟（見 desktop/src/file_types.rs）。 */
export interface FileTypeState {
  ext: string;
  registered: boolean;
  isDefault: boolean;
  app: string | null;
}

export interface FileTypesStatus {
  supported: boolean;
  exe: string;
  movedFrom: string | null;
  types: FileTypeState[];
}

export interface DesktopFile {
  path: string;
  name: string;
  text: string;
  /**
   * 檔案的編碼（"utf-8"、"utf-16le"、"big5"…，見 app/file-format.ts）；解讀不乾淨（會有亂碼）時為 "unknown"。
   */
  encoding: string;
}

/** 檔案存檔時用的格式（狀態列的編碼與換行）。 */
export interface FileFormatInfo {
  encoding: string;
  crlf: boolean;
  bom: boolean;
}

export interface SaveRequest {
  path: string | null;
  suggestedName: string;
  text: string;
  filterName: string;
  extensions: string[];
  /** 使用者已確認要覆蓋被別的程式改過的檔案。 */
  force?: boolean;
  /** 另存新檔對話框一開始顯示的資料夾（見 files.ts 的 setSaveDirectory）。 */
  directory?: string | null;
}

export type DesktopSaveOutcome =
  | { status: "saved"; path: string; name: string }
  | { status: "conflict"; path: string; name: string; diskText: string }
  /** 檔案的編碼（例如 Big5）寫不進某些字（`chars`），沒有寫入。 */
  | { status: "unencodable"; path: string; name: string; encoding: string; chars: string }
  | { status: "cancelled" };

export interface Folder {
  path: string;
  name: string;
}

/** 下載儲存庫的結果。 */
export interface Cloned extends Folder {
  /** 之前已經下載到這個位置，這次只是開啟。 */
  existing: boolean;
}

export interface Entry {
  name: string;
  path: string;
  isDir: boolean;
  /** 滑鼠停留時顯示的資訊（遠端檔案的大小、權限、修改時間）。 */
  detail?: string;
}

/** 匯入 Word：選到的檔案與要轉存的 Markdown 檔位置。 */
/** 匯出 Word 用的圖片（`url` 是 Markdown 裡寫的網址，`data` 是 Base64）。 */
export interface DocxImageData {
  url: string;
  kind: "png" | "jpg" | "gif" | "bmp";
  width: number;
  height: number;
  data: string;
}

/** 匯出 Word 用的公式：TeX 原文和換好的 Word 方程式。 */
export interface DocxMathData {
  tex: string;
  /** 獨立一行的公式（`$$…$$`）。 */
  display: boolean;
  omml: string;
}

export interface DocxImport {
  name: string;
  mdPath: string;
  /** Word 檔的內容（原始位元組，不經過 base64）。 */
  data: ArrayBuffer;
}

/** 資料夾中一份 Markdown 文件的內容（`text` 省略代表和上次讀到的一樣）。 */
export interface DocText {
  path: string;
  rel: string;
  mtime: number;
  /** 解析結果；和上次讀到的修改時間一樣時省略。 */
  info?: DocInfo | null;
}

/** 改名後要更新連結的文件：現在的路徑、改之前與改之後的內容。 */
export interface LinkUpdate {
  path: string;
  before: string;
  text: string;
}

export interface FileItem {
  path: string;
  /** 相對於工作區、以 / 分隔的路徑。 */
  rel: string;
}

export interface LineMatch {
  line: number;
  text: string;
  /** 符合範圍（UTF-16），相對於 `text`。 */
  ranges: [number, number][];
  column: number;
}

export interface SearchResult {
  files: { path: string; rel: string; matches: LineMatch[] }[];
  total: number;
  truncated: boolean;
}

export type StartupTarget = ({ kind: "file" } & DesktopFile) | ({ kind: "folder" } & Folder);

export interface Recent {
  folders: string[];
  files: string[];
}

/** 專案：開過的資料夾，加上自訂名稱、顏色、群組與釘選。 */
export interface Project {
  path: string;
  /** 顯示用的名稱：自訂名稱，沒有就是資料夾名稱。 */
  label: string;
  name: string | null;
  color: string | null;
  group: string | null;
  pinned: boolean;
  /** 上次開啟的時間（Unix 毫秒）；0 代表不知道。 */
  lastOpened: number;
  /** 資料夾裡有 `.comet.json`（COMET 專案）。 */
  comet?: boolean;
}

export interface ProjectChange {
  name: string | null;
  color: string | null;
  group: string | null;
  pinned: boolean;
}

export type AiTool = "claude" | "codex";
/** 可以開啟專案的 AI 桌面版（`codex://`、`claude://` 網址）。 */
export type AiApp = "codex" | "claude";
export type TermProgram = "shell" | AiTool;

/** 主畫面能送給終端機的要求（Rust 的 `view::Request`）。 */
export type TermRequest =
  | { kind: "show" }
  | { kind: "start"; program: TermProgram }
  | { kind: "sendToAi"; text: string; preferred: TermProgram }
  | { kind: "setupToken" }
  | { kind: "cometSetup" }
  | { kind: "available"; claude: boolean; codex: boolean }
  | { kind: "style"; theme: string | null; fontSize: number; palette: string | null; accent: string | null }
  | { kind: "focus" };

/** 用參數執行 `comet setup`（COMET 專案）。Sprint 網址與「集合網址＋專案＋團隊＋Sprint」二選一。 */
export interface CometSetupRequest {
  /** 專案資料夾（必須是目前開啟的資料夾）。 */
  dir: string;
  sprintUrl?: string;
  collectionUrl?: string;
  project?: string;
  team?: string;
  iterationPath?: string;
  /** Sprint 編號（`comet setup --assume-yes` 沒有 Sprint 網址時一定要有）。 */
  sprintNumber?: number;
  /** 指派給：姓名、完整帳號或員工編號。 */
  assignedTo: string;
  cadenceDays?: number;
  /** 完成後執行 my-tasks 確認連得上 Azure DevOps。 */
  connectionTest: boolean;
  /** 設定使用者的 PATH 與 VSCode settings（第一次使用 COMET 需要）。 */
  localTools: boolean;
}

/** `comet setup` 的輸出（一行一個事件）與結束。 */
export type CometSetupEvent = { kind: "line"; text: string } | { kind: "done"; ok: boolean; code: number | null; error: string | null };

/** 終端機送給主畫面的通知（Rust 的 `view::Notice`）。 */
export type TermNotice = { kind: "show" } | { kind: "hide" } | { kind: "command"; id: string };

export interface McpInfo {
  url: string;
  /** 固定的連接埠被別的程式占用，改用了別的連接埠（之前手動註冊的 AI 工具要重新註冊）。 */
  portMoved?: boolean;
}

/** 給 MCP 伺服器的編輯器狀態。 */
export interface LocalDataSizes {
  offline: number;
  attachments: number;
  history: number;
}

export interface EditorSnapshot {
  active: {
    path: string | null;
    name: string;
    text: string;
    /** 內容和上次同步時相同（`text` 是空的，原生端沿用上次的內容）。 */
    sameText?: boolean;
    dirty: boolean;
    selection: { text: string; fromLine: number; toLine: number } | null;
  } | null;
  open: { path: string | null; name: string; dirty: boolean }[];
}

/** AI 透過 MCP 提出的修改。 */
export interface ReplaceResult {
  files: number;
  replacements: number;
  skipped: string[];
  failed: string[];
}

/** AI 要求在終端機執行的指令，等使用者同意。 */
export interface AiCommand {
  id: number;
  command: string;
  reason: string;
  cwd: string;
}

export interface AiProposal {
  id: number;
  path: string | null;
  kind: "edits" | "selection";
  edits: { old_text: string; new_text: string }[];
  replacement: string;
  summary: string;
}

export interface AppVersion {
  version: string;
  /** CI 建置流水號；自己編譯的版本沒有。 */
  build: number | null;
  commit: string | null;
  /** 建置日期（CI 建置時才有）。 */
  date?: string | null;
  updatable: boolean;
}

export interface UpdateManifest {
  build: number;
  version: string;
  commit: string;
  date: string;
  notes: string;
  /** CHANGELOG.md 中這一版的完整說明（Markdown；舊的更新資訊沒有）。 */
  changes?: string;
  url: string;
  sha256: string;
  size: number;
  /** 壓縮過的下載（實際下載的大小；舊的更新資訊沒有）。 */
  packed?: { url: string; size: number };
  /** 最近幾版的說明（新的在前）：一次跳過好幾版時合起來列出。舊的更新資訊沒有。 */
  history?: { version: string; notes: string }[];
}

export interface GitChange {
  path: string;
  status: "modified" | "added" | "deleted" | "renamed" | "untracked" | "conflicted";
}

export interface GitStatus {
  /** 內建 Git，一律可以使用。 */
  available: boolean;
  /** 開啟的資料夾是不是 Git 儲存庫。 */
  repo: boolean;
  /** 內建 Git 不執行外部程式，一律為 true（保留給舊介面）。 */
  trusted: boolean;
  branch: { name: string; upstream: string | null; ahead: number; behind: number } | null;
  changes: GitChange[];
  /** 遠端（origin）的網址。 */
  remote: string | null;
  /** 正在逐段處理合併衝突（還沒按「完成合併」）。 */
  merging: boolean;
}

export interface GitBranches {
  current: string | null;
  local: string[];
  /** 只在遠端上、本機還沒有的分支。 */
  remote: string[];
}

/** 合併衝突的檔案：磁碟上是「都採用本機」的內容，`theirs` 是「都採用遠端」的內容。 */
export interface GitConflict {
  path: string;
  theirs: string | null;
  /** 不能逐段處理時的說明（例如一邊刪除了檔案）。 */
  note: string | null;
}

export interface GitHubAccount {
  login: string;
  id: number;
  name: string | null;
}

/** 裝置碼登入：在 GitHub 網頁輸入 `userCode`（換權杖用的代碼只留在原生端）。 */
export interface GitHubDeviceCode {
  userCode: string;
  verificationUri: string;
  interval: number;
  expiresIn: number;
}

export interface GitHubRepo {
  fullName: string;
  name: string;
  private: boolean;
  description: string | null;
  updatedAt: string | null;
  cloneUrl: string;
}

/** Azure DevOps 的連線（雲端版或公司自架的 Azure DevOps Server）。 */
export interface AdoAccount {
  /** 集合或組織的網址。 */
  url: string;
  /** 登入者的顯示名稱。 */
  name: string;
  account?: string | null;
}

export interface AdoRepo {
  name: string;
  project: string;
  cloneUrl: string;
  webUrl: string | null;
  /** 專案 Wiki。 */
  wiki: boolean;
  /** 還沒有任何分支的空儲存庫（可以把本機資料夾上傳到這裡）。舊版原生端沒有這一項。 */
  empty?: boolean;
}

export interface AdoWiki {
  id: string;
  name: string;
  project: string;
  projectId: string;
  /** 從程式碼儲存庫發佈的 Wiki。 */
  code: boolean;
  repositoryId: string;
  /** 程式碼 Wiki 在儲存庫裡的資料夾（專案 Wiki 是 `/`）。 */
  mappedPath: string;
  version: string | null;
  webUrl: string | null;
}

export interface AdoWikiPage {
  path: string;
  /** 頁面編號（瀏覽器網址列上的數字）；舊版伺服器沒有。 */
  id: number | null;
  children: AdoWikiPage[];
}

export interface AdoWorkItem {
  id: number;
  title: string;
  state: string;
  /** 類型，例如 Bug、Task、User Story。 */
  kind: string;
  project: string;
  assignedTo: string | null;
  changed: string | null;
  /** 優先順序（1 最高）；流程範本沒有這個欄位時是 null。 */
  priority: number | null;
  /** 區域（例如「產品\\前端」）；更新前存下的離線副本沒有。 */
  area?: string | null;
  webUrl: string;
  /** 剩餘、已完成工時（小時；Task 才有，流程範本沒有這些欄位時沒有）。 */
  remaining?: number | null;
  completed?: number | null;
  /** 目標日期（Target Date，ISO 8601）；沒有填、流程範本沒有，或更新前存下的離線副本沒有。 */
  targetDate?: string | null;
}

export interface AdoWorkItemDetail extends AdoWorkItem {
  createdBy: string | null;
  /** 狀態的原因（例如 Fixed）；舊版或讀不到時沒有。 */
  reason?: string | null;
  /** 區域、反覆項目（例如「產品\\前端」）。 */
  area: string | null;
  iteration: string | null;
  /** 開始、完成、目標日期（ISO 8601；流程範本沒有這些欄位或沒有填時沒有）。 */
  startDate?: string | null;
  finishDate?: string | null;
  targetDate?: string | null;
  /** 規劃：活動（例如 Development）、原始估計（小時）、整合的組建；這個類型沒有或沒有填時沒有。剩餘、已完成工時在上面。 */
  activity?: string | null;
  originalEstimate?: number | null;
  integrationBuild?: string | null;
  tags: string[];
  /** 說明（HTML）。 */
  description: string | null;
  /** 驗收條件或重現步驟（HTML）。 */
  details: string | null;
  /** 系統資訊（Bug，HTML）。 */
  systemInfo?: string | null;
  /** 留言（舊到新，內容是 HTML）。`id` 是伺服器可以編輯、刪除留言時才有（TFS 2019 沒有）。 */
  comments: { id: number | null; author: string; created: string | null; text: string }[];
  /** 修訂版本（更新時用來確認這段時間沒有被別人改過）。 */
  rev: number | null;
  /** 看得到的人（建立者、指派給、最後修改、留言的人）的大頭貼網址，以顯示名稱為鍵；舊的離線副本沒有。 */
  avatars?: Record<string, string>;
  /** 相關的工作項目；讀不到時是空的。 */
  relations: AdoWorkItemRelation[];
  /** 附件（舊的離線副本沒有）。 */
  attachments?: AdoWorkItemAttachment[];
}

/** 要更新的工作項目欄位（沒給的不改）。 */
/** 順序改了的工作項目；`before` 是 null 表示原本還沒排過。 */
export interface RankChange {
  id: number;
  before: number | null;
  after: number;
}

export interface AdoWorkItemChange {
  /** 加入附件：先用 adoAttachmentUpload 上傳，這裡放回傳的網址。 */
  attachments?: string[];
  /** 拿掉的附件（網址）：改好的 Excel 附件上傳成新的附件後，拿掉原本的那一個（已經不在時不更新）。 */
  attachmentsRemove?: string[];
  state?: string;
  assignToMe?: boolean;
  /** 留言（HTML）。 */
  comment?: string;
  title?: string;
  /** 優先順序（1～4）。 */
  priority?: number;
  /** 反覆項目（Sprint）的路徑。 */
  iteration?: string;
  /** 標籤；空的清單表示清除。 */
  tags?: string[];
  /** 說明（HTML）；空字串表示清除。 */
  description?: string;
  /** 驗收條件（HTML）；空字串表示清除。 */
  acceptanceCriteria?: string;
  /** 重現步驟（HTML，Bug）；空字串表示清除。 */
  reproSteps?: string;
  /** 指派給誰（帳號）；空字串表示取消指派。 */
  assignedTo?: string;
  /** 剩餘工時、已完成工時（小時）。 */
  remaining?: number;
  completed?: number;
  /** 開始、完成、目標日期（ISO 8601）；空字串表示清除。 */
  startDate?: string;
  finishDate?: string;
  targetDate?: string;
  /** 換上層（原本的上層拿掉）；0 表示移除上層。 */
  parent?: number;
  /** 加入、移除的關聯。 */
  linksAdd?: AdoLinkChange[];
  linksRemove?: AdoLinkChange[];
  /** 開啟時的修訂版本（被別人改過就不更新）。 */
  rev?: number | null;
}

/** 加入或移除的一個關聯：種類與對方的編號。 */
export interface AdoLinkChange {
  kind: "parent" | "child" | "related" | "predecessor" | "successor";
  id: number;
}

/** 團隊成員（留言 @ 人用）。 */
export interface AdoTeamMember {
  name: string;
  /** 帳號：指派時送這個。 */
  unique: string;
  /** 身分的編號：留言裡 @ 人用（舊版伺服器沒給時是空字串）。 */
  id: string;
  /** 大頭貼網址（身分搜尋的結果沒有）。 */
  image?: string;
}

export interface AdoWorkItemAttachment {
  name: string;
  /** 伺服器上的附件網址。 */
  url: string;
  size: number | null;
  /** 上傳時間。 */
  created: string | null;
  comment: string | null;
}

/** Wiki 最近修改的一筆。 */
export interface AdoWikiChange {
  /** 頁面的路徑（例如 `/產品/安裝說明`）。 */
  path: string;
  change: "add" | "edit" | "delete" | "rename";
  author: string;
  date: string;
  comment: string;
  commitId: string;
}

/** 下載到電腦的結果：`path` 是存下來的檔案（只有一頁）或資料夾；`failed…` 是讀不到、沒有存下來的。 */
export interface AdoWikiDownload {
  path: string;
  pages: number;
  attachments: number;
  failedPages: number;
  failedAttachments: number;
}

/** Wiki 每一頁的內文（找哪些頁面連到某一頁用）；`skipped` 是讀不到的頁面數。 */
export interface AdoWikiSources {
  pages: { path: string; text: string }[];
  skipped: number;
}

/** 修改記錄裡改了的一個欄位；長文字欄位（說明等）只標出有修改，`old`、`new` 是 null。 */
export interface AdoFieldChange {
  /** 欄位的參考名稱（例如 System.State）。 */
  field: string;
  old: string | null;
  new: string | null;
  long: boolean;
}

/** 修改記錄裡加入或移除的關聯：工作項目（`id`）或附件、超連結（`name`）。 */
export interface AdoRevisionLink {
  kind: "parent" | "child" | "related" | "predecessor" | "successor" | "attachment" | "hyperlink" | "other";
  id: number | null;
  name: string;
  /** 附件的網址（比較同一個附件的新舊版本用）；其他關聯沒有。 */
  url?: string;
}

/** 工作項目修改記錄的一筆。 */
export interface AdoWorkItemRevision {
  rev: number;
  author: string;
  date: string | null;
  fields: AdoFieldChange[];
  /** 這次加的留言（HTML）。 */
  comment: string | null;
  added: AdoRevisionLink[];
  removed: AdoRevisionLink[];
}

export interface AdoWorkItemRelation extends AdoWorkItem {
  link: "parent" | "child" | "related" | "predecessor" | "successor" | "other";
  /** 伺服器上的連結名稱（例如 Tested By），`other` 時顯示。 */
  linkName: string;
}

/** Azure DevOps 的團隊。 */
export interface AdoTeam {
  id: string;
  name: string;
  /** 專案的預設團隊。 */
  default: boolean;
  /** 目前登入的人是這個團隊的成員（舊版伺服器讀不到時都是 false）。 */
  mine: boolean;
}

/** 團隊選用的 Sprint。 */
export interface AdoTeamIteration {
  id: string;
  name: string;
  /** 反覆項目路徑（例如 `產品\Sprint 102`）。 */
  path: string;
  start: string | null;
  finish: string | null;
  /** 目前的 Sprint。 */
  current: boolean;
}

/** 工作項目清單的篩選條件。 */
export interface AdoWorkItemFilter {
  /** 依指派給誰或建立者篩選人。 */
  role: "assigned" | "created";
  /** `@me`（我）、空字串（不限）或名字（部分符合即可）。 */
  person: string;
  /** 指定的幾個人（名字，部分符合；例如「我的成員」）：符合其中一個就算。有值時不看 `person`。 */
  people: string[];
  state: "open" | "closed" | "all";
  /** 指定的狀態（例如 New、Active）；空的是照 `state`。 */
  states: string[];
  /** 類型、專案、區域都可以複選；空的是不限。 */
  kinds: string[];
  projects: string[];
  /** 區域路徑（包含底下的區域）。 */
  areas: string[];
  /** Sprint（反覆項目）路徑，剛好在那個 Sprint 的；專案本身的路徑是「沒有排進 Sprint」。不會存起來：每次打開都回到本週的 Sprint。 */
  iterations: string[];
}

/** 改過某個檔案的提交。 */
export interface FileCommit {
  id: string;
  short: string;
  summary: string;
  author: string;
  /** Unix 秒。 */
  time: number;
}

export interface GitRef {
  name: string;
  /** head：目前所在的分支。 */
  kind: "head" | "branch" | "remote" | "tag";
}

export interface LogCommit {
  id: string;
  parents: string[];
  summary: string;
  author: string;
  email: string;
  /** Unix 秒。 */
  time: number;
  refs: GitRef[];
  /** 只在本機、還沒推送。 */
  unpushed: boolean;
  /** 遠端有、本機還沒拉取。 */
  unpulled: boolean;
}

export interface LogPage {
  commits: LogCommit[];
  more: boolean;
  head: string | null;
}

export interface ChangedFile {
  /** 儲存庫裡的相對路徑（用 / 分隔）。 */
  path: string;
  oldPath: string | null;
  status: "added" | "deleted" | "modified" | "renamed";
  additions: number;
  deletions: number;
  binary: boolean;
}

export interface ChangeList {
  files: ChangedFile[];
  truncated: boolean;
}

export interface CommitDetail {
  id: string;
  parents: string[];
  message: string;
  author: string;
  email: string;
  time: number;
  committer: string;
  commitTime: number;
  changes: ChangeList;
}

export interface FilePair {
  before: string | null;
  after: string | null;
  note: string | null;
}

/** 會改變目前位置的操作：`before`／`after` 用來「復原」。 */
export interface GitOpResult {
  message: string;
  before: string | null;
  after: string | null;
}

export interface MergeOutcome {
  message: string;
  before: string | null;
  conflicts: GitConflict[];
}

export interface StatCommit {
  author: string;
  time: number;
  /** 時區（分鐘）。 */
  offset: number;
}

export interface FileVersion {
  /** 保存時間（Unix 毫秒）。 */
  id: number;
  /** `save`：存檔的內容；`disk`：存檔前磁碟上的內容（例如被其他程式改過）。 */
  kind: "save" | "disk";
  size: number;
}

/** Claude API 助理這個月的用量（美元，估計值）。 */
export interface AssistantUsage {
  month: string;
  usd: number;
  limit: number;
}

/** 附在問題裡的圖片（Base64，不含 `data:` 開頭）。 */
export interface AssistantImage {
  mediaType: "image/png" | "image/jpeg" | "image/gif" | "image/webp" | "application/pdf";
  data: string;
}

export interface AssistantMessage {
  role: "user" | "assistant";
  content: string;
  /** 只有使用者的訊息能附圖片。 */
  images?: AssistantImage[];
  /** 目前的文件（一般問答）：送成可以標出處的區塊，回答會指出根據的是哪一段。 */
  doc?: { name: string; text: string };
  /** 問整個專案時挑出的筆記：一篇一個可以標出處的區塊，標題是筆記在專案裡的位置。 */
  notes?: { name: string; text: string }[];
}

/** 助理的一個批次（見 desktop/src/assistant_batch.rs）。 */
export interface AssistantBatch {
  id: string;
  /** 送出的時間（`2026-11-15 21:30`）。 */
  created: string;
  folder: string;
  action: string;
  total: number;
  state: "processing" | "done" | "canceled";
  canceling: boolean;
  /** 處理中：已經完成幾份。 */
  finished: number;
  /** 領完結果：寫了幾個檔案、幾份失敗、費用。 */
  written: number;
  failed: number;
  usd: number;
  /** 寫出來的結果檔裡還在的（路徑）。 */
  outputs: string[];
  /** 處理完了，但要先打開這個資料夾才能把結果寫回去。 */
  needsFolder: string | null;
  /** 這次檢查才剛領完結果。 */
  justDone: boolean;
}

export type AssistantRunEvent =
  | { kind: "delta"; id: number; text: string }
  /** 上網查資料時回答引用的網頁。 */
  | { kind: "source"; id: number; url: string; title: string }
  /** 剛剛那一段回答根據的原文（文件裡的位置或 PDF 的頁碼）。 */
  | { kind: "cite"; id: number; cites: { text: string; title: string | null; start: number | null; page: number | null }[] }
  /** `local`：地端模型的回答（沒有費用，帶 token 數；見 desktop/src/local_model.rs）。 */
  | { kind: "done"; id: number; usd: number; monthUsd: number; stop: "max_tokens" | "refusal" | "pause_turn" | null; local?: boolean; inputTokens?: number; outputTokens?: number }
  | { kind: "error"; id: number; message: string };

export type AiRunEvent =
  | { kind: "delta"; id: number; text: string }
  | { kind: "done"; id: number; text: string; costUsd: number | null; tokens: number | null }
  | { kind: "error"; id: number; message: string };

/** 遠端檔案的路徑開頭：WebDAV 是 `webdav://<連線代號>/路徑`，SSH 是 `ssh://<連線代號>/路徑`。 */
const REMOTE_SCHEMES = ["webdav://", "ssh://"] as const;

export function isRemote(path: string | null | undefined): path is string {
  return !!path && REMOTE_SCHEMES.some((s) => path.startsWith(s));
}

/** 遠端路徑的連線代號（不是遠端路徑時回傳 null）。 */
export function remoteId(path: string | null | undefined): string | null {
  if (!isRemote(path)) return null;
  return path.slice(path.indexOf("://") + 3).split("/")[0] || null;
}

/** 連線的根目錄路徑（`webdav://代號` 或 `ssh://代號`）。 */
export function remoteRoot(c: Pick<DavConnection, "id" | "kind">): string {
  return `${c.kind === "ssh" ? "ssh" : "webdav"}://${c.id}`;
}

const davUrls = new Map<string, string>();

/** 給人看的路徑：遠端檔案換成「伺服器網址/路徑」，不顯示內部的連線代號。 */
export function displayPath(path: string): string {
  const id = remoteId(path);
  if (!id) return path;
  const base = davUrls.get(id);
  if (!base) return path;
  const rest = path.slice(path.indexOf("://") + 3).split("/").slice(1);
  return [base.replace(/\/+$/, ""), ...rest].join("/");
}

/** 已儲存的遠端連線（WebDAV 或 SSH；密碼不會傳到前端）。 */
export interface DavConnection {
  id: string;
  kind: "webdav" | "ssh";
  name: string;
  url: string;
  username: string;
  hasPassword: boolean;
}

/** 連線到 SSH 主機的設定。 */
export interface SshConnectRequest {
  host: string;
  port: number | null;
  username: string;
  /** 密碼或金鑰的密語；空白就只用金鑰登入。 */
  password: string;
  /**
   * 跳板主機的密碼：原生端回傳 `NEED_JUMP_PASSWORD` 之後另外詢問的（不會拿上面的密碼去試）。
   * 空白就只用金鑰或 ssh-agent 登入跳板主機。
   */
  jumpPassword?: string;
  keyPath: string;
  /** 跳板主機（`帳號@主機:連接埠`），不需要時是空字串。 */
  jump: string;
  root: string;
  remember: boolean;
}

/** 最近一次儲存設定（AI 相關的指令要等它完成）。 */
let settingsSaved: Promise<unknown> = Promise.resolve();
const afterSettings = <T>(run: () => Promise<T>): Promise<T> => settingsSaved.catch(() => {}).then(run);

function bridge(core: TauriCore, event: TauriEvent) {
  // 遠端（WebDAV、SSH）路徑改用 dav_* 指令；其他照舊。
  const route = <T>(path: string | null | undefined, local: () => Promise<T>, remote: () => Promise<T>) =>
    isRemote(path) ? remote() : local();
  const davConnections = () =>
    core.invoke<DavConnection[]>("dav_connections").then((list) => {
      for (const c of list) {
        let url = c.url;
        try {
          url = decodeURI(url);
        } catch {
          // 保留原樣
        }
        davUrls.set(c.id, url);
      }
      return list;
    });
  /** 遠端資料夾不支援的功能：`message` 是完整的說明。 */
  const unsupported = (message: string) => Promise.reject(new Error(message));
  return {
    startupTarget: () => core.invoke<StartupTarget | null>("startup_target"),
    /** 從工作列的跳躍清單打開 oMarker 時帶的動作（`new`、`open`、`open-folder`、`check`）；只回答一次。 */
    startupTask: () => core.invoke<string | null>("startup_task"),
    /** 預設用 oMarker 開啟的檔案類型（Windows，見 app/file-types.ts）。 */
    fileTypes: () => core.invoke<FileTypesStatus>("file_types"),
    /** 勾選（登記 oMarker，出現在「開啟方式」清單）或取消勾選。 */
    fileTypesSet: (ext: string, on: boolean) => core.invoke<FileTypesStatus>("file_types_set", { ext, on }),
    /** 登記這些類型，一個一個打開 Windows 的「開啟方式」視窗（使用者按「一律」）。 */
    fileTypesChoose: (exts: string[]) => core.invoke<FileTypesStatus>("file_types_choose", { exts }),
    /** oMarker 換了位置：登記過的類型改到現在的位置。 */
    fileTypesFix: () => core.invoke<FileTypesStatus>("file_types_fix"),
    /** 打開 Windows 設定的「預設應用程式」。 */
    fileTypesSettings: () => core.invoke<void>("file_types_settings"),
    /** 工作列跳躍清單的「通知」：前幾則沒看過的（只顯示數字時是空的）與總數。 */
    setJumpNotices: (items: { id: number; title: string }[], total: number) => core.invoke<void>("set_jump_notices", { items, total }),
    openFile: () => core.invoke<DesktopFile | null>("open_file"),
    /** 拖進視窗的檔案（依代號與順序）用原本的路徑開啟；拿不到路徑時是 null。 */
    droppedFile: (id: string, index: number) => core.invoke<DesktopFile | null>("dropped_file", { id, index }),
    /** 拖進來的 PDF、Office 文件、郵件：回傳路徑給分頁檢視（拿不到路徑或不是這些類型時是 null）。 */
    droppedViewPath: (id: string, index: number) => core.invoke<string | null>("dropped_view_path", { id, index }),
    /** 把拖進來的檔案或資料夾複製到專案的資料夾裡（拖到檔案樹上），回傳新路徑；拿不到路徑時是 null。 */
    droppedCopy: (id: string, index: number, dir: string) => core.invoke<string | null>("dropped_copy", { id, index, dir }),
    reopenFile: (path: string) =>
      route(
        path,
        () => core.invoke<DesktopFile>("reopen_file", { path }),
        () => core.invoke<DesktopFile>("dav_read", { path }),
      ),
    /**
     * 左側圖示列上的檔案捷徑（清單改變時送整份）：這些檔案之後就算不在「最近開啟」裡也開得了。
     * 原生端只接受目前就能開啟的檔案，前端不能藉此開啟任意路徑。
     */
    setFileShortcuts: (paths: string[]) => core.invoke<void>("set_file_shortcuts", { paths }),
    /** 本機檔案存檔時用的編碼、換行；不是開過的本機檔案時是 null。 */
    fileFormat: (path: string) => core.invoke<FileFormatInfo | null>("file_format", { path }),
    /**
     * 換存檔時用的編碼、換行或 BOM（下次存檔生效）。給了 `text` 時先檢查新的編碼寫得進這些內容，
     * 寫不進時丟出錯誤、不換。
     */
    setFileFormat: (path: string, change: { encoding?: string; crlf?: boolean; bom?: boolean; text?: string }) =>
      core.invoke<FileFormatInfo>("set_file_format", { path, ...change }),
    /** 用指定的編碼重新讀取開過的本機檔案（畫面上是亂碼時）。 */
    reopenWithEncoding: (path: string, encoding: string) => core.invoke<DesktopFile>("reopen_with_encoding", { path, encoding }),
    saveFile: (req: SaveRequest) =>
      route(
        req.path,
        () => core.invoke<DesktopSaveOutcome>("save_file", { ...req }),
        () => core.invoke<DesktopSaveOutcome>("dav_write", { path: req.path, text: req.text, force: req.force ?? false }),
      ),
    setTitle: (title: string) => core.invoke<void>("set_title", { title }),
    /** 介面大小（1 是 100%）。 */
    /** 接著的螢幕裡最高的縮放比例（1.75 是 175%）。 */
    maxScreenScale: () => core.invoke<number | null>("max_screen_scale"),
    setUiZoom: (scale: number) => core.invoke<void>("set_ui_zoom", { scale }),
    /** Windows 版用網頁的頂端列當標題列。 */
    customTitleBar: () => core.invoke<boolean>("custom_title_bar"),
    windowControl: (action: "minimize" | "toggle-maximize" | "close" | "drag" | "state") =>
      core.invoke<boolean>("window_control", { action }),
    /** 視窗全螢幕（簡報用；最大化的視窗會先還原，離開時恢復）。 */
    windowFullscreen: (on: boolean) => core.invoke<void>("window_fullscreen", { on }),
    /** 檔案所在的資料夾現在連得到嗎（網路磁碟斷線後偵測恢復用）。 */
    probePath: (path: string) =>
      route(
        path,
        () => core.invoke<boolean>("probe_path", { path }),
        () => core.invoke<boolean>("dav_probe", { path }),
      ),
    loadSettings: () => core.invoke<string | null>("load_settings"),
    /**
     * 儲存設定。從關閉改成「啟用 AI 協作」「Claude API 助理」時，原生端會用系統的對話框再確認一次；
     * 使用者拒絕時那些開關存成關閉，回傳 false。需要 AI 的指令會等最近一次存檔完成（原生端以設定檔為準）。
     */
    saveSettings: (json: string) => (settingsSaved = core.invoke<boolean>("save_settings", { json })),

    openFolder: () => core.invoke<Folder | null>("open_folder"),
    /** 新專案預設放在哪裡（「文件」資料夾）。 */
    projectDefaultParent: () => core.invoke<string | null>("project_default_parent"),
    /** 「瀏覽…」：選新專案要放在哪個資料夾；取消時是 null。 */
    pickProjectParent: () => core.invoke<string | null>("pick_project_parent"),
    /** 建立新專案的資料夾並開啟（加進專案清單）。 */
    createProject: (req: { parent: string; name: string; notebook: boolean; git: boolean; dailyFolder?: string }) =>
      core.invoke<Folder>("create_project", req),
    /** 這台電腦有沒有安裝 COMET CLI（`comet` 指令）。 */
    cometInstalled: () => core.invoke<boolean>("comet_installed"),
    /** `comet` 已經在 PATH 裡（做過 COMET 的本機設定）。 */
    cometPathReady: () => core.invoke<boolean>("comet_path_ready"),
    /** 在背景用參數執行 `comet setup`；輸出與結果用 `onCometSetup` 收。 */
    cometSetupRun: (req: CometSetupRequest) => core.invoke<void>("comet_setup_run", { req }),
    onCometSetup: (fn: (e: CometSetupEvent) => void) => event.listen<CometSetupEvent>("comet-setup", (e) => fn(e.payload)),
    /** 關閉目前的專案（本機或遠端資料夾）。 */
    closeFolder: () => core.invoke<void>("close_folder"),
    /**
     * 遠端資料夾可以帶剛輸入的密碼，`remember` 決定要不要存進系統的認證管理員；
     * `jumpPassword` 是 SSH 跳板主機的密碼（原生端回傳 `NEED_JUMP_PASSWORD` 時才詢問）。
     * 第一次連線的 SSH 主機由原生端用系統的對話框確認主機金鑰。
     */
    reopenFolder: (path: string, password?: string, remember?: boolean, jumpPassword?: string) =>
      route(
        path,
        () => core.invoke<Folder>("reopen_folder", { path }),
        () =>
          core.invoke<Folder>("dav_reconnect", {
            id: remoteId(path),
            password,
            jumpPassword,
            remember: remember ?? false,
          }),
      ),
    currentFolder: () => core.invoke<Folder | null>("current_folder"),
    recent: () => core.invoke<Recent>("recent"),
    /** 後端回給使用者的訊息用哪個語言。 */
    setLanguage: (lang: string) => core.invoke<void>("set_language", { lang }),
    projects: () => core.invoke<Project[]>("projects_list"),
    projectUpdate: (path: string, change: ProjectChange) => core.invoke<Project>("project_update", { path, change }),
    /**
     * 把專案的資料夾改名（留在原本的上層資料夾裡）；專案的設定、信任的路徑、檔案的歷史跟著新路徑。
     * 目前開著的專案要先關閉。回傳改名後的專案。
     */
    projectRenameFolder: (path: string, name: string) => core.invoke<Project>("project_rename_folder", { path, name }),
    projectForget: (path: string) => core.invoke<void>("project_forget", { path }),
    /**
     * 刪除專案：從清單移除；`trashFolder` 時把資料夾移到資源回收筒，原生端會先用系統的對話框再確認一次，
     * 使用者選「否」時回傳 false（什麼都沒做）。
     */
    projectDelete: (path: string, trashFolder: boolean) => core.invoke<void>("project_delete", { path, trashFolder }),
    /** 在 Codex 桌面版開啟專案（專案清單裡的本機資料夾）。 */
    projectOpenCodex: (path: string) => core.invoke<void>("project_open_codex", { path }),
    /** 在 Claude 桌面版的 Claude Code 開啟專案（專案清單裡的本機資料夾）。 */
    projectOpenClaude: (path: string) => core.invoke<void>("project_open_claude", { path }),
    /** 傳給 ChatGPT：把文字帶進 ChatGPT 的輸入框（網址由原生端組，見 desktop/src/chatgpt.rs）。原生端看存好的設定，所以等設定存好。 */
    chatgptSend: (target: "desktop" | "web", text: string) =>
      afterSettings(() => core.invoke<void>("chatgpt_send", { target, text })),
    /** 這台電腦有沒有安裝 Codex、Claude 桌面版（系統有沒有登記開啟 codex://、claude:// 網址的程式）。 */
    aiAppsInstalled: () => core.invoke<Record<AiApp, boolean> | null>("ai_apps_installed"),
    /** 重新指定搬走的專案資料夾；取消時回傳 null。 */
    projectRelocate: (path: string) => core.invoke<Project | null>("project_relocate", { path }),
    projectReveal: (path: string) => core.invoke<void>("project_reveal", { path }),
    listDir: (path: string) =>
      route(
        path,
        () => core.invoke<Entry[]>("list_dir", { path }),
        () => core.invoke<Entry[]>("dav_list", { path }),
      ),
    /** 連結檢查：本機路徑存不存在（網路路徑、相對路徑不檢查，回傳 null）。 */
    pathsExist: (paths: string[]) => core.invoke<(boolean | null)[]>("paths_exist", { paths }),
    /** 工作區內所有文件；`root` 是目前開啟的資料夾。 */
    listFiles: (root: string) =>
      route(
        root,
        () => core.invoke<FileItem[]>("list_files"),
        () => core.invoke<FileItem[]>("dav_list_files"),
      ),
    createEntry: (parent: string, name: string, isDir: boolean) =>
      route(
        parent,
        () => core.invoke<string>("create_entry", { parent, name, isDir }),
        () => core.invoke<string>("dav_create", { parent, name, isDir }),
      ),
    renameEntry: (path: string, newName: string) =>
      route(
        path,
        () => core.invoke<string>("rename_entry", { path, newName }),
        () => core.invoke<string>("dav_rename", { path, newName }),
      ),
    /** 把檔案或資料夾移到專案裡的另一個資料夾（只有本機的專案）；回傳移動後的路徑。 */
    moveEntry: (path: string, dir: string) => core.invoke<string>("move_entry", { path, dir }),
    /** 從電腦上傳檔案到遠端資料夾；同名時自動加上編號，回傳上傳後的路徑。 */
    davUpload: (dir: string, name: string, data: ArrayBuffer) =>
      core.invoke<string>("dav_upload", new Uint8Array(data), {
        headers: { "x-dir": encodeURIComponent(dir), "x-name": encodeURIComponent(name) },
      }),
    /** 把遠端檔案下載到電腦（選存放位置）；取消時回傳 null。 */
    davDownload: (path: string) => core.invoke<string | null>("dav_download", { path }),
    /** 本機移到資源回收筒；遠端資料夾沒有資源回收筒，會直接刪除。 */
    trashEntry: (path: string) =>
      route(
        path,
        () => core.invoke<void>("trash_entry", { path }),
        () => core.invoke<void>("dav_delete", { path }),
      ),
    revealEntry: (path: string) =>
      route(path, () => core.invoke<void>("reveal_entry", { path }), () => unsupported(t("遠端資料夾不支援在檔案總管中顯示"))),
    /** 用系統預設的程式開啟 PDF（只接受目前資料夾裡、或開過的 PDF）。 */
    openWithDefault: (path: string) =>
      route(path, () => core.invoke<void>("open_with_default", { path }), () => unsupported(t("遠端資料夾裡的 PDF 要先下載到電腦再開啟"))),
    /** 選擇 PDF 的存檔位置；取消時回傳 null。 */
    pickPdfPath: (suggestedName: string, directory: string | null = null) =>
      core.invoke<string | null>("pick_pdf_path", { suggestedName, directory }),
    /** 把主視窗目前的內容（列印樣式）直接存成 PDF。 */
    printToPdf: (
      path: string,
      layout: { widthMm: number; heightMm: number; marginTopMm: number; marginBottomMm: number; marginSideMm: number },
    ) => core.invoke<void>("print_to_pdf", { path, layout }),
    /** 匯出 Word：在後端把 Markdown 轉成 .docx，回傳檔案內容。 */
    exportDocx: (markdown: string, title: string, images: DocxImageData[], math: DocxMathData[] = []) =>
      core.invoke<ArrayBuffer>("export_docx", { markdown, title, images, math }),
    /** 選擇 Word 檔並讀取；取消時回傳 null。 */
    importDocx: async (): Promise<DocxImport | null> => {
      const picked = await core.invoke<Omit<DocxImport, "data"> | null>("import_docx");
      if (!picked) return null;
      return { ...picked, data: await core.invoke<ArrayBuffer>("import_docx_data") };
    },
    /** 讀取資料夾中的 Markdown 文件（`known` 是上次讀到的修改時間，沒變的不重讀）。 */
    scanDocs: (known: Record<string, number>, root: string) =>
      route(
        root,
        () => core.invoke<DocText[]>("scan_docs", { known }),
        () => unsupported(t("遠端資料夾不支援待辦總覽、標籤與反向連結")),
      ),
    /** 讀取資料夾中幾份文件的內容；讀不到的是 null。 */
    readDocs: (paths: string[]) => core.invoke<(string | null)[]>("read_docs", { paths }),
    /**
     * `from` 改名成 `to` 之後，在後端讀取這幾份沒有開啟的文件（改名前的路徑）並改寫其中的連結；
     * 只回傳有改到的文件。`files` 是改名前資料夾中的檔案。
     */
    linkUpdates: (paths: string[], files: FileRef[], from: string, to: string) =>
      core.invoke<LinkUpdate[]>("link_updates", { paths, files, from, to }),
    /** 改寫一份沒有開啟的文件；磁碟上的內容和 `expected` 不同時拒絕。 */
    updateDoc: (path: string, expected: string, text: string) =>
      route(
        path,
        () => core.invoke<void>("update_doc", { path, expected, text }),
        () => unsupported(t("遠端資料夾不支援直接修改沒有開啟的檔案")),
      ),
    /** 資料夾全文取代；`skip` 是有未存檔變更的已開啟檔案。 */
    replaceInFolder: (query: string, replacement: string, caseSensitive: boolean, regex: boolean, skip: string[], root: string) =>
      route(
        root,
        () => core.invoke<ReplaceResult>("replace_in_folder", { query, replacement, caseSensitive, regex, skip }),
        () => unsupported(t("遠端資料夾不支援全文取代")),
      ),
    search: (query: string, caseSensitive: boolean, regex: boolean, root: string) =>
      route(
        root,
        () => core.invoke<SearchResult>("search", { query, caseSensitive, regex }),
        () => unsupported(t("遠端資料夾不支援全文搜尋")),
      ),
    saveImage: (docPath: string, dataBase64: string, ext: string) =>
      route(
        docPath,
        () => core.invoke<string>("save_image", { docPath, dataBase64, ext }),
        () => core.invoke<string>("dav_save_image", { docPath, dataBase64, ext }),
      ),
    /** 讀取工作區內另一份文件的內容（自動完成標題用，不影響存檔衝突判斷）。 */
    peekText: (path: string) =>
      route(
        path,
        () => core.invoke<string>("peek_text", { path }),
        () => core.invoke<string>("dav_peek", { path }),
      ),
    /** 在預設瀏覽器開啟外部連結（http、https、mailto）。 */
    openExternal: (url: string) => core.invoke<void>("open_external", { url }),
    davConnections,
    davConnect: (url: string, username: string, password: string, remember: boolean, allowHttp: boolean) =>
      core
        .invoke<Folder>("dav_connect", { url, username, password, remember, allowHttp })
        .then(async (f) => (await davConnections().catch(() => []), f)),
    sshConnect: (req: SshConnectRequest) =>
      core
        .invoke<Folder>("ssh_connect", {
          ...req,
          keyPath: req.keyPath || null,
          password: req.password || null,
          jumpPassword: req.jumpPassword || null,
          jump: req.jump || null,
        })
        .then(async (f) => (await davConnections().catch(() => []), f)),
    davForget: (id: string) => core.invoke<void>("dav_forget", { id }),
    /** 遠端圖片（預覽用），回傳 data: 網址。 */
    davImage: (path: string) => core.invoke<string>("dav_image", { path }),
    /** 遠端資料夾裡的 PDF、Office 文件、郵件下載到本機暫存資料夾給分頁檢視；回傳本機的位置。 */
    davViewFile: (path: string) => core.invoke<string>("dav_view_file", { path }),
    /** 關掉了遠端檔案的分頁：不再檢查它有沒有被改過。 */
    davClose: (path: string) => core.invoke<void>("dav_close", { path }),

    aiTools: () => core.invoke<{ claude: string | null; codex: string | null }>("ai_tools"),
    listFonts: () => core.invoke<{ name: string; label?: string; mono: boolean }[]>("list_fonts"),
    /**
     * 終端機面板在視窗中的位置（null 表示隱藏）。終端機本身在獨立的 webview，主畫面不能寫入。
     * 回傳 true 表示終端機排在主畫面下方（Linux），不是疊在面板的位置上。
     */
    termLayout: (bounds: { x: number; y: number; width: number; height: number } | null) =>
      afterSettings(() => core.invoke<boolean>("term_layout", { bounds })),
    termForward: (request: TermRequest) => core.invoke<void>("term_forward", { request }),
    mcpStart: () => afterSettings(() => core.invoke<McpInfo>("mcp_start")),
    /** 把手動註冊的指令（含權杖）放進剪貼簿；由原生端複製，權杖不經過網頁。 */
    mcpCopyRegistration: (tool: AiTool) => core.invoke<void>("mcp_copy_registration", { tool }),
    mcpStop: () => core.invoke<void>("mcp_stop"),
    mcpSync: (snapshot: EditorSnapshot) => core.invoke<void>("mcp_sync", { snapshot }),
    /** 回傳 false 表示 AI 已經不在等這個決定（逾時）。 */
    mcpRespond: (id: number, decision: { ok: boolean; message: string }) =>
      core.invoke<boolean>("mcp_respond", { id, decision }),
    /** 匯出二進位檔（例如 .docx）：顯示另存對話框後寫入，取消時回傳 null。 */
    exportBinary: (suggestedName: string, dataBase64: string, filterName: string, extensions: string[], directory: string | null = null) =>
      core.invoke<string | null>("export_binary", { suggestedName, dataBase64, filterName, extensions, directory }),
    /** 在工作區的 .github/workflows/ 建立工作流程檔（不覆蓋）。 */
    createWorkflow: (name: string, text: string) => core.invoke<string>("create_workflow", { name, text }),
    aiRun: (id: number, tool: AiTool, prompt: string) =>
      afterSettings(() => core.invoke<void>("ai_run", { id, tool, prompt })),
    aiCancel: (id: number) => core.invoke<void>("ai_cancel", { id }),
    /** Claude API 助理：金鑰只存在原生端（Windows 認證管理員），網頁只知道有沒有。 */
    assistantKeyStatus: () => core.invoke<boolean>("assistant_key_status"),
    assistantKeySet: (key: string) => core.invoke<void>("assistant_key_set", { key }),
    assistantKeyForget: () => core.invoke<void>("assistant_key_forget"),
    assistantUsage: () => core.invoke<AssistantUsage>("assistant_usage"),
    assistantUsageHistory: () => core.invoke<UsageHistory>("assistant_usage_history"),
    assistantSend: (id: number, request: { model: string; system: string; messages: AssistantMessage[]; webSearch?: boolean; webFetch?: string[]; deep?: boolean; sources?: string[] }) =>
      afterSettings(() => core.invoke<void>("assistant_send", { id, request })),
    /** 這一題準確的輸入 token 數與輸入費用（不產生回答）。 */
    assistantCount: (request: { model: string; system: string; messages: AssistantMessage[]; webSearch?: boolean; webFetch?: string[]; deep?: boolean; sources?: string[] }) =>
      afterSettings(() => core.invoke<{ tokens: number; usd: number }>("assistant_count", { request })),
    /** 這些檔案裡來自 Azure DevOps 的（所在的儲存庫有遠端在 Azure DevOps 上，或在下載的 Wiki 裡）。 */
    assistantAdoFiles: (paths: string[]) => core.invoke<string[]>("assistant_ado_files", { paths }),
    assistantCancel: (id: number) => core.invoke<void>("assistant_cancel", { id }),
    /** 地端模型（只有桌面版）：送出、測試連線（回傳伺服器上的模型名稱）、選填的 API 金鑰。回覆和 Claude 一樣以 `assistant-run` 事件回傳，停止也用 `assistantCancel`。 */
    localModelSend: (id: number, request: { system: string; messages: AssistantMessage[]; deep?: boolean; sources?: string[] }) =>
      afterSettings(() => core.invoke<void>("local_model_send", { id, request })),
    localModelTest: (url: string, noProxy: boolean) => core.invoke<string[]>("local_model_test", { url, noProxy }),
    localModelKeyStatus: () => core.invoke<boolean>("local_model_key_status"),
    localModelKeySet: (key: string) => core.invoke<void>("local_model_key_set", { key }),
    localModelKeyForget: () => core.invoke<void>("local_model_key_forget"),
    /** 把資料夾裡的文件送成一個批次（Message Batches；費用是平常的一半，結果之後才有）。 */
    assistantBatchCreate: (request: { model: string; system: string; folder: string; action: string; suffix: string; items: { path: string; content: string }[] }) =>
      afterSettings(() => core.invoke<AssistantBatch>("assistant_batch_create", { request })),
    assistantBatchList: () => core.invoke<AssistantBatch[]>("assistant_batch_list"),
    /** 問批次的狀態；處理完了就領結果、寫成原檔旁邊的新檔（`justDone`）。 */
    assistantBatchCheck: (id: string) => core.invoke<AssistantBatch>("assistant_batch_check", { id }),
    assistantBatchCancel: (id: string) => core.invoke<AssistantBatch>("assistant_batch_cancel", { id }),
    assistantBatchRemove: (id: string) => core.invoke<void>("assistant_batch_remove", { id }),

    gitStatus: () => core.invoke<GitStatus>("git_status"),
    githubAccount: () => core.invoke<GitHubAccount | null>("github_account"),
    githubLoginStart: () => core.invoke<GitHubDeviceCode>("github_login_start"),
    /** 等使用者在瀏覽器輸入 `githubLoginStart` 的代碼並授權。 */
    githubLoginWait: () => core.invoke<GitHubAccount>("github_login_wait"),
    githubLoginCancel: () => core.invoke<void>("github_login_cancel"),
    githubLogout: () => core.invoke<void>("github_logout"),
    githubRepos: () => core.invoke<GitHubRepo[]>("github_repos"),
    /** 選擇放在哪個資料夾後下載並開啟；取消時回傳 null。 */
    /** 下載儲存庫並開啟；選的位置已經是同一個儲存庫時直接開啟（`existing`）。取消時回傳 null。 */
    githubClone: (fullName: string) => core.invoke<Cloned | null>("github_clone", { fullName }),
    /**
     * 把開啟的資料夾上傳成新的儲存庫，回傳儲存庫網址。公開的儲存庫（或會換掉原本的 origin）原生端會用系統的
     * 對話框再確認一次；使用者選「否」時是 null。
     */
    githubPublish: (name: string, isPrivate: boolean) =>
      core.invoke<string | null>("github_publish", { name, private: isPrivate }),
    gitFileHistory: (path: string) => core.invoke<FileCommit[]>("git_file_history", { path }),
    gitFileAt: (path: string, id: string) => core.invoke<string>("git_file_at", { path, id }),
    gitWebUrl: (path: string, from?: number, to?: number) => core.invoke<string>("git_web_url", { path, from, to }),
    gitLog: (skip: number, limit: number, all: boolean, path: string | null, text: string | null) =>
      core.invoke<LogPage>("git_log", { skip, limit, all, path, text }),
    gitCommitDetail: (id: string) => core.invoke<CommitDetail>("git_commit_detail", { id }),
    gitCompare: (from: string, to: string) => core.invoke<ChangeList>("git_compare", { from, to }),
    gitWorktreeChanges: () => core.invoke<ChangeList>("git_worktree_changes"),
    /** `to` 是 null 時是工作目錄裡的檔案；`from` 是 null 時是 `to` 的上一個提交。 */
    gitFilePair: (from: string | null, to: string | null, path: string, oldPath: string | null) =>
      core.invoke<FilePair>("git_file_pair", { from, to, path, oldPath }),
    gitAbsPath: (path: string) => core.invoke<string>("git_abs_path", { path }),
    gitStats: () => core.invoke<StatCommit[]>("git_stats"),
    gitBranchAt: (id: string, name: string, checkout: boolean) => core.invoke<GitOpResult>("git_branch_at", { id, name, checkout }),
    gitDeleteBranch: (name: string) => core.invoke<string>("git_delete_branch", { name }),
    gitTag: (id: string, name: string, message: string) => core.invoke<string>("git_tag", { id, name, message }),
    gitDeleteTag: (name: string) => core.invoke<string>("git_delete_tag", { name }),
    gitMergeBranch: (name: string) => core.invoke<MergeOutcome>("git_merge_branch", { name }),
    gitRevert: (id: string) => core.invoke<GitOpResult>("git_revert", { id }),
    gitCherryPick: (id: string) => core.invoke<GitOpResult>("git_cherry_pick", { id }),
    gitReset: (id: string) => core.invoke<GitOpResult>("git_reset", { id }),
    gitAmendMessage: (message: string) => core.invoke<GitOpResult>("git_amend_message", { message }),
    gitUndo: (to: string, expect: string, keepFiles: boolean) => core.invoke<string>("git_undo", { to, expect, keepFiles }),
    gitBranches: () => core.invoke<GitBranches>("git_branches"),
    gitCheckout: (name: string) => core.invoke<string>("git_checkout", { name }),
    gitCreateBranch: (name: string) => core.invoke<string>("git_create_branch", { name }),
    gitMergeStart: () => core.invoke<GitConflict[]>("git_merge_start"),
    gitMergeConflicts: () => core.invoke<string[]>("git_merge_conflicts"),
    gitMergeFinish: () => core.invoke<string>("git_merge_finish"),
    gitMergeAbort: () => core.invoke<string>("git_merge_abort"),
    gitCreatePr: (title: string, body: string, newBranch: string | null) =>
      core.invoke<string>("git_create_pr", { title, body, newBranch }),
    adoAccount: () => core.invoke<AdoAccount | null>("ado_account"),
    /** 連線狀態（狀態列用）。 */
    adoPing: () =>
      core.invoke<{ status: "ok" | "offline" | "auth" | "error" | "none"; name: string | null; message: string }>("ado_ping"),
    /** 逐項檢查權杖能做什麼（登入、專案、工作項目讀寫、Wiki、程式碼）。 */
    adoCheck: () =>
      core.invoke<{ id: string; label: string; status: "ok" | "fail" | "unknown"; detail: string }[]>("ado_check"),
    /** 儲存診斷資料（先選檔案；常用請求的回應拿掉人名、信箱、標題與內容）；取消時是 null。 */
    adoDiagnosticsSave: () => core.invoke<string | null>("ado_diagnostics_save"),
    /** 換成另一台伺服器時原生端會用系統的對話框再確認一次；使用者選「否」時是 null（保留原本的連線）。 */
    adoConnect: (url: string, pat: string) => core.invoke<AdoAccount | null>("ado_connect", { url, pat }),
    adoDisconnect: () => core.invoke<void>("ado_disconnect"),
    adoRepos: () => core.invoke<AdoRepo[]>("ado_repos"),
    adoClone: (cloneUrl: string, name: string) => core.invoke<Cloned | null>("ado_clone", { cloneUrl, name }),
    /** 把目前開啟的資料夾上傳到 Azure DevOps（`existing`：上傳到已經存在的空儲存庫），回傳網頁網址；使用者取消時是 null。 */
    adoPublish: (project: string, name: string, existing: boolean) =>
      core.invoke<string | null>("ado_publish", { project, name, existing }),
    adoWorkItems: (search: string, filter?: AdoWorkItemFilter) => core.invoke<AdoWorkItem[]>("ado_work_items", { search, filter }),
    adoWorkItemFilters: () =>
      core.invoke<{ projects: string[]; kinds: string[]; stateSets?: KindStates[] }>("ado_work_item_filters"),
    adoWorkItemScope: (project: string | null) =>
      core.invoke<{ areas: string[]; people: string[]; stateSets?: KindStates[] }>("ado_work_item_scope", { project }),
    /** 工作項目內文裡的圖片（要用權杖讀），回傳 data: 網址。 */
    adoImage: (url: string) => core.invoke<string>("ado_image", { url }),
    adoWorkItem: (id: number) => core.invoke<AdoWorkItemDetail>("ado_work_item", { id }),
    /** 工作項目目前的修訂版本（只讀這個欄位）；讀不到時是 null。 */
    adoWorkItemRev: (id: number) => core.invoke<number | null>("ado_work_item_rev", { id }),
    /** 依編號讀取工作項目（讀不到的略過）。 */
    adoWorkItemsByIds: (ids: number[]) => core.invoke<AdoWorkItem[]>("ado_work_items_by_ids", { ids }),
    /** 工作項目的上層項目（`links` 是 [項目, 上層]），「依上層項目分組」用。 */
    adoWorkItemParents: (ids: number[]) =>
      core.invoke<{ links: [number, number][]; parents: AdoWorkItem[] }>("ado_work_item_parents", { ids }),
    /** 工作項目的修改記錄（最新的在前）。 */
    adoWorkItemHistory: (id: number) => core.invoke<AdoWorkItemRevision[]>("ado_work_item_history", { id }),
    /** 上層項目底下、符合搜尋文字與篩選條件的子項目（`links` 是 [子項目, 上層]）。 */
    adoWorkItemChildren: (parents: number[], search: string, filter: AdoWorkItemFilter) =>
      core.invoke<{ links: [number, number][]; items: AdoWorkItem[] }>("ado_work_item_children", { parents, search, filter }),
    /** 這個類型的工作項目可以設定的狀態。 */
    adoWorkItemStates: (project: string, kind: string) => core.invoke<string[]>("ado_work_item_states", { project, kind }),
    /** 這個類型有哪些日期欄位（startDate、finishDate、targetDate）。 */
    adoWorkItemTypeDates: (project: string, kind: string) =>
      core.invoke<("startDate" | "finishDate" | "targetDate")[]>("ado_work_item_type_dates", { project, kind }),
    /** 建立工作項目時這個類型有哪些欄位：優先順序、原始估計，活動的可選值（沒有活動欄位時是 null）。 */
    adoWorkItemTypeFields: (project: string, kind: string) =>
      core.invoke<{ priority: boolean; estimate: boolean; activity: string[] | null }>("ado_work_item_type_fields", { project, kind }),
    /** 專案裡已經有的標籤（依名稱排序；伺服器沒有標籤的 API 時是空的清單）。 */
    adoProjectTags: (project: string) => core.invoke<string[]>("ado_project_tags", { project }),
    /** 建立工作項目（`description` 是 HTML）。 */
    adoWorkItemCreate: (item: {
      project: string;
      kind: string;
      title: string;
      description: string | null;
      assignToMe: boolean;
      /** 指派給誰（團隊成員的帳號）；有給時不看 `assignToMe`。 */
      assignedTo?: string | null;
      parent: number | null;
      /** 放進哪個 Sprint（反覆項目的路徑）。 */
      iteration?: string | null;
      /** 剩餘工時；沒給時用原始估計。 */
      remaining?: number | null;
      priority?: number | null;
      area?: string | null;
      tags?: string[];
      activity?: string | null;
      originalEstimate?: number | null;
    }) =>
      core.invoke<AdoWorkItem>("ado_work_item_create", { item }),
    /** 改狀態、指派給我、留言（HTML）、標題、優先順序、Sprint、標籤；`rev` 是開啟時的修訂版本。 */
    /** 上傳檔案成工作項目的附件（還沒掛到工作項目上），回傳附件的網址。 */
    adoAttachmentUpload: (project: string, name: string, data: ArrayBuffer) =>
      core.invoke<string>("ado_attachment_upload", new Uint8Array(data), {
        headers: { "x-project": encodeURIComponent(project), "x-name": encodeURIComponent(name) },
      }),
    adoWorkItemUpdate: (id: number, change: AdoWorkItemChange) =>
      core.invoke<void>("ado_work_item_update", { id, change: { ...change, rev: change.rev ?? null } }),
    /** 刪除工作項目：移到回收筒（網頁版可以還原），子項目不會一起刪除。 */
    adoWorkItemDelete: (id: number) => core.invoke<void>("ado_work_item_delete", { id }),
    /** 調整 Backlog 的順序：把 `moved` 移到 `order`（移動之後，同一層的先後）裡的位置。回傳改了哪些，復原時送回去。 */
    adoReorder: (order: number[], moved: number) => core.invoke<RankChange[]>("ado_reorder", { order, moved }),
    /** 復原剛才的移動（之後又被別人改過就不動，回傳錯誤）。 */
    adoReorderUndo: (changes: RankChange[]) => core.invoke<void>("ado_reorder_undo", { changes }),
    /** 從回收筒還原工作項目（刪除後的「復原」）。 */
    adoWorkItemRestore: (project: string, id: number) => core.invoke<void>("ado_work_item_restore", { project, id }),
    /** 改一則留言（`html` 是新的內容）；只能改自己的。 */
    adoCommentUpdate: (project: string, id: number, commentId: number, html: string) =>
      core.invoke<void>("ado_comment_update", { project, id, commentId, html }),
    /** 刪除一則留言；只能刪自己的。 */
    adoCommentDelete: (project: string, id: number, commentId: number) =>
      core.invoke<void>("ado_comment_delete", { project, id, commentId }),
    /** 專案的團隊（預設團隊排第一個）。 */
    adoTeams: (project: string) => core.invoke<AdoTeam[]>("ado_teams", { project }),
    /** 專案預設團隊的成員（留言 @ 人時先列出）。 */
    adoProjectMembers: (project: string) => core.invoke<AdoTeamMember[]>("ado_project_members", { project }),
    /** 用伺服器的身分搜尋找人（找得到團隊以外的人）。 */
    adoSearchPeople: (query: string) => core.invoke<AdoTeamMember[]>("ado_search_people", { query }),
    /** 用顯示名稱找那個人的信箱（在 Teams 開對話用）；找不到或同名的有好幾個信箱時是 null。 */
    adoPersonMail: (name: string) => core.invoke<string | null>("ado_person_mail", { name }),
    /** 打開 Teams 的對話：裝了 Teams 開 App（"app"；`paste` 時等 Teams 到最前面後貼上剪貼簿，貼了是 "pasted"），否則開網頁版（"web"）。 */
    adoOpenTeamsChat: (appUrl: string, webUrl: string, paste = false, name = "") =>
      core.invoke<TeamsOpened>("ado_open_teams_chat", { appUrl, webUrl, paste, name }),
    /** 團隊選用的 Sprint（依開始日期排）。 */
    adoTeamIterations: (project: string, team: string) => core.invoke<AdoTeamIteration[]>("ado_team_iterations", { project, team }),
    /** 一個 Sprint 的工作項目（選了區域時只查那些區域，含子區域；最多 600 個）、其中的上下層關係，與不在 Sprint 裡的上層。 */
    adoSprintItems: (project: string, iteration: string, areas: string[] = []) => core.invoke<SprintData>("ado_sprint_items", { project, iteration, areas }),
    /** 專案的反覆項目（Sprint），第一個是專案本身。 */
    adoIterations: (project: string) => core.invoke<Iteration[]>("ado_iterations", { project }),
    adoWikis: () => core.invoke<AdoWiki[]>("ado_wikis"),
    adoWikiPages: (w: AdoWiki) =>
      core.invoke<AdoWikiPage[]>("ado_wiki_pages", { projectId: w.projectId, wikiId: w.id, version: w.code ? w.version : null }),
    /** 頁面編號對應的頁面路徑（網址只寫了編號時用）；伺服器太舊或沒有這一頁時是 null。 */
    adoWikiPagePath: (w: AdoWiki, pageId: number) =>
      core.invoke<string | null>("ado_wiki_page_path", { projectId: w.projectId, wikiId: w.id, pageId }),
    adoWikiPage: (w: AdoWiki, path: string) =>
      core.invoke<{ content: string; webUrl: string | null; etag: string | null }>("ado_wiki_page", {
        projectId: w.projectId,
        wikiId: w.id,
        path,
        version: w.code ? w.version : null,
      }),
    /** 離線副本：存一份（`kept` 時不會自動刪掉）、讀回來、取消保留。 */
    offlinePut: (key: string, value: string, kept: boolean) => core.invoke<void>("offline_put", { key, value, kept }),
    offlineGet: (key: string) => core.invoke<string | null>("offline_get", { key }),
    offlineRelease: (key: string) => core.invoke<void>("offline_release", { key }),
    /** 這台電腦上存下的資料各佔多少位元組：離線副本、暫存的附件、文件的歷史。 */
    localDataSizes: () => core.invoke<LocalDataSizes>("local_data_sizes"),
    /** 清掉選的幾種；回傳刪不掉、還留著的位元組數。 */
    localDataClear: (what: { offline: boolean; attachments: boolean; history: boolean }) => core.invoke<LocalDataSizes>("local_data_clear", { what }),
    /** 搜尋 Wiki 內容（`path` 是 Wiki 儲存庫裡的檔案路徑）；伺服器沒有搜尋功能時 `available` 是 false。 */
    adoWikiSearch: (w: AdoWiki, text: string) =>
      core.invoke<{ available: boolean; results: { path: string; snippet: string }[] }>("ado_wiki_search", {
        project: w.project,
        wiki: w.name,
        text,
      }),
    /** Git 儲存庫裡的文字檔（例如連結指到的 Markdown 檔）。 */
    adoRepoText: (f: { project: string; repo: string; path: string; version: string | null; versionType: string | null }) =>
      core.invoke<string>("ado_repo_text", {
        project: f.project,
        repo: f.repo,
        path: f.path,
        version: f.version,
        versionType: f.versionType,
      }),
    /** 工作項目的附件（文字檔）。 */
    adoAttachmentText: (url: string) => core.invoke<string>("ado_attachment_text", { url }),
    /** 附件的內容裡寫的資料夾路徑（原生端自己從附件讀出來並記下，之後才列得出來）；不是路徑時是 null。 */
    adoAttachmentFolder: (url: string) => core.invoke<string | null>("ado_attachment_folder", { url }),
    /** 在檔案總管開啟附件寫的資料夾（或它底下的資料夾）。 */
    adoBrowseReveal: (path: string) => core.invoke<void>("ado_browse_reveal", { path }),
    /** 列出附件寫的資料夾，或它底下的子資料夾（別的位置不行）。 */
    adoBrowseFolder: (path: string) => core.invoke<FolderListing>("ado_browse_folder", { path }),
    /** 從清單開了這個檔案：記成開過的檔案（重開程式後分頁還開得回來、列在最近開啟）。 */
    adoBrowseOpened: (path: string) => core.invoke<void>("ado_browse_opened", { path }),
    /** 附件下載到暫存資料夾，標上「從網際網路下載」，用預設的程式開啟（只開允許清單裡的類型）。 */
    adoAttachmentOpen: (url: string, name: string) => core.invoke<void>("ado_attachment_open", { url, name }),
    /** 讀取 Office 文件（.docx、.xlsx、.pptx）的內容給分頁檢視（只限工作區、開過的檔案與下載的附件）。 */
    readOffice: (path: string) => core.invoke<ArrayBuffer>("read_office", { path }),
    /**
     * Excel 內建檢視改好的活頁簿存回原本的檔案（只限目前開啟的資料夾裡的 .xlsx）。`expected` 是開啟時內容的 SHA-256；
     * 磁碟上的檔案在那之後被改過時不寫入，回傳 `conflict`（`force` 時照樣覆蓋）。
     */
    /** 告訴原生端現在有沒有還沒存的修改（有的話關視窗、從系統匣結束前先問，見 `onQuitRequested`）。 */
    setUnsavedEdits: (unsaved: boolean) => core.invoke<void>("set_unsaved_edits", { unsaved }),
    /** 要結束了，但有還沒存的修改：問過使用者之後呼叫 `quitApp` 結束（取消就不呼叫）。 */
    onQuitRequested: (fn: () => void) => event.listen("quit-requested", () => fn()),
    /** 結束 oMarker（問過還沒存的修改之後）。 */
    quitApp: () => core.invoke<void>("quit_app"),
    saveSheet: (path: string, dataBase64: string, expected: string, force = false) =>
      core.invoke<{ kind: "saved"; hash: string } | { kind: "conflict" }>("save_sheet", { path, dataBase64, expected, force }),
    /** Windows 有安裝 Office、這種檔案有預覽元件（和檔案總管的預覽窗格一樣）時是 true。 */
    officePreviewAvailable: (path: string) => core.invoke<boolean>("office_preview_available", { path }),
    /**
     * 用 Office 的預覽元件開啟，蓋在視窗的 `area`（實體像素，相對於視窗內容區）上。一次只有一個；
     * `officePreviewPlace` 移動（`null` 藏起來，`holes` 是被選單蓋住、要挖空的地方），`officePreviewClose` 關掉。
     */
    officePreviewOpen: (path: string, area: PreviewArea) => core.invoke<void>("office_preview_open", { path, area }),
    officePreviewPlace: (area: PreviewArea | null, holes: PreviewArea[]) => core.invoke<void>("office_preview_place", { area, holes }),
    officePreviewClose: () => core.invoke<void>("office_preview_close"),
    /** 檔案有「從網路下載」的標記（例如工作項目的附件），Windows 不讓預覽時是 true。 */
    officePreviewBlocked: (path: string) => core.invoke<boolean>("office_preview_blocked", { path }),
    /** 拿掉「從網路下載」的標記（使用者確認過才呼叫；和檔案總管的「解除封鎖」一樣）。 */
    officePreviewUnblock: (path: string) => core.invoke<"cancelled" | "once" | "always">("office_preview_unblock", { path }),
    /**
     * 準備在分頁裡檢視 PDF、Office 文件（授權和 `readOffice`、`openWithDefault` 一樣）：回傳大小，以及這次複製過、
     * 可以直接用的暫存檔（`local`），或要先複製（`copy`）；兩者都沒有時照原本的方式直接開（小檔案）。
     */
    viewPrepare: (path: string) => core.invoke<{ size: number; local: string | null; copy: boolean } | null>("view_prepare", { path }),
    /**
     * 大檔案分段複製到本機的暫存資料夾給分頁檢視，回傳暫存檔的位置。進度從 `onViewCopyProgress` 送來（帶著 `id`），
     * `viewCancel(id)` 取消。`keep`：還開著分頁的暫存檔（清理舊的暫存檔時不刪）。
     */
    viewCopy: (path: string, id: string, keep: string[]) => core.invoke<string>("view_copy", { path, id, keep }),
    viewCancel: (id: string) => core.invoke<void>("view_cancel", { id }),
    onViewCopyProgress: (fn: (p: { id: string; done: number; total: number }) => void) =>
      event.listen<{ id: string; done: number; total: number }>("view-copy-progress", (e) => fn(e.payload)),
    /** 手上的檔案內容（郵件裡的附件、遠端資料夾下載的檔案；Base64）寫到暫存資料夾給分頁檢視；回傳檔案位置。 */
    /** `isolated`：這封郵件是從 ZIP 壓縮檔裡開的，附件放到壓縮檔的暫存資料夾（只能在分頁裡看，不能交給預設的程式）。 */
    viewTempFile: (name: string, data: string, isolated = false) => core.invoke<string>("view_temp_file", isolated ? { name, data, isolated } : { name, data }),
    /**
     * ZIP 壓縮檔的內容（desktop/src/zip_view.rs）：先開啟（回傳編號），再用編號列出資料夾、讀裡面的檔案。
     * 開啟：工作項目的附件、儲存庫裡的檔案（Wiki 的附件）、專案或附件資料夾裡的檔案、手上的內容（郵件的附件；Base64）、
     * 壓縮檔裡的壓縮檔。解出來的檔案只在 oMarker 裡看，原生端不會交給預設的程式開啟。
     */
    adoZipAttachment: (url: string, name: string) => core.invoke<ZipOpened>("ado_zip_attachment", { url, name }),
    adoZipRepoFile: (project: string, repo: string, path: string, version: string | null) =>
      core.invoke<ZipOpened>("ado_zip_repo_file", { projectId: project, repositoryId: repo, path, version }),
    zipOpenFile: (path: string) => core.invoke<ZipOpened>("zip_open_file", { path }),
    zipOpenData: (name: string, data: string) => core.invoke<ZipOpened>("zip_open_data", { name, data }),
    zipOpenNested: (id: string, index: number) => core.invoke<ZipOpened>("zip_open_nested", { id, index }),
    /** 列出壓縮檔裡的一個資料夾（`dir` 用 `/` 分隔，最上層是空字串）。 */
    zipList: (id: string, dir: string) => core.invoke<ZipListing>("zip_list", { id, dir }),
    /** 壓縮檔裡的文字檔（最多 2 MB）。 */
    zipText: (id: string, index: number) => core.invoke<string>("zip_text", { id, index }),
    /** 壓縮檔裡的圖片，回傳 data: 網址。 */
    zipImage: (id: string, index: number) => core.invoke<string>("zip_image", { id, index }),
    /** 壓縮檔裡的 PDF、Office 文件、郵件解到暫存資料夾給分頁檢視；回傳檔案位置。 */
    zipViewFile: (id: string, index: number) => core.invoke<string>("zip_view_file", { id, index }),
    /** 「另存到電腦…」：跳出存檔對話框；按取消時回傳 null。 */
    zipSaveEntry: (id: string, index: number) => core.invoke<string | null>("zip_save_entry", { id, index }),
    /** 「全部解壓縮到資料夾…」：用系統的對話框選資料夾；按取消時回傳 null。 */
    zipExtractAll: (id: string) => core.invoke<ZipExtracted | null>("zip_extract_all", { id }),
    /** 儲存庫裡的 PDF、Office 文件、郵件（例如 Wiki 的附件）下載到暫存資料夾給分頁檢視；回傳檔案位置。 */
    adoRepoFileView: (project: string, repo: string, path: string, version: string | null) =>
      core.invoke<string>("ado_repo_file_view", { projectId: project, repositoryId: repo, path, version }),
    /** 附件下載到暫存資料夾，讓 oMarker 的分頁可以檢視（PDF、Office 文件）；回傳檔案位置。 */
    adoAttachmentView: (url: string, name: string) => core.invoke<string>("ado_attachment_view", { url, name }),
    /** 附件另存新檔；按取消時回傳 null。 */
    adoAttachmentSave: (url: string, name: string) => core.invoke<string | null>("ado_attachment_save", { url, name }),
    /** Git 儲存庫裡的圖片，回傳 data: 網址（儲存庫檔案內容裡的相對路徑圖片）。 */
    adoRepoImage: (project: string, repo: string, path: string, version: string | null) =>
      core.invoke<string>("ado_wiki_image", { projectId: project, repositoryId: repo, path, version }),
    /** 把內容存回 Wiki 頁面；`etag` 是開始編輯時的版本，伺服器上已經不同時回傳衝突。 */
    adoWikiSave: (w: { projectId: string; wikiId: string; path: string }, content: string, etag: string) =>
      core.invoke<{ status: "saved"; etag: string | null } | { status: "conflict"; content: string; etag: string | null }>(
        "ado_wiki_save",
        { projectId: w.projectId, wikiId: w.wikiId, path: w.path, content, etag },
      ),
    /** Wiki 頁面的修改記錄（新的在前）與頁面在儲存庫裡的檔案路徑。 */
    adoWikiHistory: (w: { projectId: string; wikiId: string; repositoryId?: string; path: string }) =>
      core.invoke<{ gitPath: string; revisions: { id: string; author: string; date: string; comment: string }[] }>("ado_wiki_history", {
        projectId: w.projectId,
        wikiId: w.wikiId,
        repositoryId: w.repositoryId ?? null,
        path: w.path,
      }),
    /** Wiki 最近修改：最近 30 次提交改到的頁面（新的在前）。 */
    adoWikiRecent: (w: AdoWiki) =>
      core.invoke<AdoWikiChange[]>("ado_wiki_recent", {
        projectId: w.projectId,
        wikiId: w.id,
        repositoryId: w.repositoryId || null,
        mappedPath: w.mappedPath || "/",
        version: w.version ?? null,
      }),
    /** Wiki 每一頁的內文（讀過、內容沒變的頁面不再讀）。 */
    adoWikiSources: (w: AdoWiki) =>
      core.invoke<AdoWikiSources>("ado_wiki_sources", {
        projectId: w.projectId,
        wikiId: w.id,
        repositoryId: w.repositoryId || null,
        mappedPath: w.mappedPath || "/",
        version: w.version ?? null,
      }),
    /**
     * 把一頁（有子頁面時連同底下所有頁面）下載到電腦：原生端問存在哪裡，取消時回傳 null。
     * `into` 是專案裡的資料夾時直接放進去，不問（拖進檔案樹）。
     */
    adoWikiDownload: (w: AdoWiki, path: string, into: string | null = null) =>
      core.invoke<AdoWikiDownload | null>("ado_wiki_download", {
        projectId: w.projectId,
        wikiId: w.id,
        repositoryId: w.repositoryId || null,
        mappedPath: w.mappedPath || "/",
        version: w.version ?? null,
        path,
        into,
      }),
    adoWikiDownloadCancel: () => core.invoke<void>("ado_wiki_download_cancel"),
    /** 在檔案總管中顯示剛下載的檔案或資料夾。 */
    adoWikiDownloadReveal: (path: string) => core.invoke<void>("ado_wiki_download_reveal", { path }),
    onWikiDownloadProgress: (fn: (p: { done: number; total: number }) => void) =>
      event.listen<{ done: number; total: number }>("wiki-download-progress", (e) => fn(e.payload)),
    /** 建立新的 Wiki 頁面（已經有同名的頁面時失敗），回傳新頁面的版本。 */
    adoWikiCreate: (w: AdoWiki, path: string, content: string) =>
      core.invoke<string | null>("ado_wiki_create", { projectId: w.projectId, wikiId: w.id, path, content }),
    /** 刪除 Wiki 頁面（子頁面一起刪除）。 */
    adoWikiDelete: (w: AdoWiki, path: string, etag: string | null) => core.invoke<void>("ado_wiki_delete", { projectId: w.projectId, wikiId: w.id, path, etag }),
    /** 搬移頁面或調整順序（`newPath` 和 `path` 一樣時只調整順序；`newOrder` 從 0 算起，是搬完之後的位置）。 */
    adoWikiMove: (w: AdoWiki, path: string, newPath: string, newOrder?: number) =>
      core.invoke<void>("ado_wiki_move", { projectId: w.projectId, wikiId: w.id, path, newPath, newOrder: newOrder ?? null }),
    /** Wiki 頁面目前的版本（ETag），不讀內容（判斷頁面有沒有被改過）。 */
    adoWikiPageEtag: (w: AdoWiki, path: string) =>
      core.invoke<string | null>("ado_wiki_page_etag", { projectId: w.projectId, wikiId: w.id, path, version: w.code ? w.version : null }),
    /** Wiki 頁面目前的版本與最後修改的人（不讀內容）。 */
    adoWikiPageInfo: (w: { projectId: string; wikiId: string; repositoryId?: string; path: string }) =>
      core.invoke<WikiPageInfo>("ado_wiki_page_info", {
        projectId: w.projectId,
        wikiId: w.wikiId,
        repositoryId: w.repositoryId ?? null,
        path: w.path,
      }),
    /** Wiki 儲存庫裡的圖片，回傳 data: 網址。 */
    /** 把圖片上傳成 Wiki 的附件，回傳頁面裡引用的路徑（`/.attachments/…`）。`data` 是 base64。 */
    adoWikiAttach: (w: { projectId: string; wikiId: string }, name: string, ext: string, data: string) =>
      core.invoke<string>("ado_wiki_attach", { projectId: w.projectId, wikiId: w.wikiId, name, ext, data }),
    adoWikiImage: (w: AdoWiki, path: string) =>
      core.invoke<string>("ado_wiki_image", { projectId: w.projectId, repositoryId: w.repositoryId, path, version: w.version }),
    /** `paths`：只提交這幾個檔案（變更清單裡勾選的）；省略時提交全部。 */
    /** 提交時有沒有名字與 Email 可以用（Git 的設定，或登入的帳號）。 */
    gitHasIdentity: () => core.invoke<boolean>("git_has_identity"),
    /** 把名字與 Email 記在這個儲存庫的 Git 設定。 */
    gitSetIdentity: (name: string, email: string) => core.invoke<void>("git_set_identity", { name, email }),
    gitCommit: (message: string, paths?: string[]) => core.invoke<string>("git_commit", { message, paths: paths ?? null }),
    gitPull: () => core.invoke<string>("git_pull"),
    /** 只向遠端抓取最新的提交（不合併），回傳更新後的狀態（知道遠端多了幾個提交）。 */
    /** `background`：背景的自動檢查，只連到 GitHub 與已連線的 Azure DevOps。 */
    gitFetch: (background = false) => core.invoke<GitStatus>("git_fetch", { background }),
    /** 一個檔案的 Git 狀態（存檔後只更新這一個）；沒有變更時是 null。 */
    /** 已經提交、還沒推送的檔案（和遠端分支比起來有改的）。 */
    gitUnpushed: () => core.invoke<GitChange[]>("git_unpushed"),
    /** 刪除（或改過）的檔案換回上次提交時的內容。 */
    gitRestore: (path: string) => core.invoke<void>("git_restore", { path }),
    /** 把還沒追蹤的檔案、資料夾加進排除名單（`shared`：寫進 .gitignore；否則只有這台電腦）。回傳新增了幾條規則。 */
    gitExclude: (entries: { path: string; kind: "file" | "dir" | "ext" }[], shared: boolean) => core.invoke<number>("git_exclude", { entries, shared }),
    /** 排除名單：只有這台電腦的規則、.gitignore 有幾條規則與它的路徑。 */
    gitExcluded: () => core.invoke<{ local: string[]; shared: number; gitignore: string | null }>("git_excluded"),
    gitExcludeRemove: (rule: string) => core.invoke<void>("git_exclude_remove", { rule }),
    gitStatusFile: (path: string) => core.invoke<GitChange | null>("git_status_file", { path }),
    gitPush: () => core.invoke<string>("git_push"),
    historyList: (path: string) => core.invoke<FileVersion[]>("history_list", { path }),
    historyRead: (path: string, id: number) => core.invoke<string>("history_read", { path, id }),
    appVersion: () => core.invoke<AppVersion>("app_version"),
    // 等設定存好再檢查：剛換了更新管道時，原生端讀到的是新的管道。
    updateCheck: () =>
      afterSettings(() => core.invoke<{ current: AppVersion; latest: UpdateManifest | null; channel?: "stable" | "early" | null; channelVersion?: string | null }>(
        "update_check",
      )),
    updateInstall: () => core.invoke<void>("update_install"),
    updateRestart: () => core.invoke<void>("update_restart"),
    /** 「新指派給你」的系統通知（Windows）。 */
    notifyWorkItems: (items: { id: number; title: string; kind: string; updated?: boolean }[]) => core.invoke<void>("notify_work_items", { items }),
    /** 指派給我、還沒結束、目標日期在 `before`（`YYYY-MM-DD`）以前的工作項目（到期提醒用，一次查出來）。 */
    adoWorkItemsDue: (before: string) => core.invoke<AdoWorkItem[]>("ado_work_items_due", { before }),
    /** 最近 30 天在討論裡 @提到我的工作項目（舊版伺服器不支援時是錯誤）。 */
    adoWorkItemsMentioned: () => core.invoke<AdoWorkItem[]>("ado_work_items_mentioned"),
    /** 目標日期到了的系統通知（每天一次，好幾個合成一則）。點一下送出 `notification-due`。 */
    notifyDueItems: (items: { id: number; title: string; kind: string; days: number; time: string | null }[]) => core.invoke<void>("notify_due_items", { items }),
    /**
     * 沒看過的通知有幾則（和鈴鐺上的數字一樣）：畫在工作列的圖示上、系統匣的圖示加紅點，`summary` 寫在系統匣的提示文字裡
     * （「今天到期 2、已過期 1」）。0 就拿掉。
     */
    setNoticeBadge: (count: number, summary: string) => core.invoke<void>("set_notice_badge", { count, summary }),
    /** 點了到期的通知、系統匣的「通知」：`id` 是要打開的工作項目（0 是打開通知清單）。 */
    onNotificationDue: (fn: (id: number) => void) => event.listen<number>("notification-due", (e) => fn(e.payload)),
    /** 有新版本時的系統通知；點一下送出 `notification-update`。 */
    notifyAppUpdate: (version: string) => core.invoke<void>("notify_app_update", { version }),
    onNotificationUpdate: (fn: () => void) => event.listen("notification-update", () => fn()),
    /** Azure DevOps 權杖快到期（`days` 是還有幾天，負的是已過期）；點一下送出 `notification-pat`。 */
    notifyPatExpiry: (days: number) => core.invoke<void>("notify_pat_expiry", { days }),
    onNotificationPat: (fn: () => void) => event.listen("notification-pat", () => fn()),
    /** 登入 Windows 時自動啟動 oMarker（寫在目前使用者的「啟動」清單）。 */
    setLaunchAtLogin: (on: boolean) => core.invoke<void>("set_launch_at_login", { on }),
    /** 系統匣選單的「立即檢查」。 */
    onTrayCheck: (fn: () => void) => event.listen("tray-check", () => fn()),
    /** oMarker 開著時，從工作列的跳躍清單點了動作。 */
    onJumpTask: (fn: (name: string) => void) => event.listen<string>("jump-task", (e) => fn(e.payload)),
    /** 點了通知：`id` 是要打開的工作項目（0 是打開清單）。 */
    onNotificationOpen: (fn: (id: number) => void) => event.listen<number>("notification-open", (e) => fn(e.payload)),
    onUpdateProgress: (fn: (p: { downloaded: number; total: number }) => void) =>
      event.listen<{ downloaded: number; total: number }>("update-progress", (e) => fn(e.payload)),

    /** 本機圖片在預覽中可以使用的網址（原生端的 mdimg 協定，只提供工作區與已開啟檔案資料夾內的圖片）。 */
    fileUrl: (path: string) => core.convertFileSrc(path, "mdimg"),
    /** 存檔留下的版本寫好了（版本在背景寫入，存檔回來時可能還沒寫好）。 */
    onHistoryChanged: (fn: (path: string) => void) => event.listen<string>("history-changed", (e) => fn(e.payload)),
    onFileChanged: (fn: (p: { path: string; text: string }) => void) =>
      event.listen<{ path: string; text: string }>("file-changed", (e) => fn(e.payload)),
    /** 又開了一次 exe（例如在檔案總管雙擊另一個檔案）：在原本的視窗開啟。 */
    onOpenTarget: (fn: (t: StartupTarget) => void) => event.listen<StartupTarget>("open-target", (e) => fn(e.payload)),
    /** 中斷連線、移除金鑰時，存的權杖沒有從系統的認證管理員刪掉（訊息是原生端寫好的）。 */
    onCredentialLeft: (fn: (message: string) => void) => event.listen<string>("credential-left", (e) => fn(e.payload)),
    onOpenTargetFailed: (fn: (message: string) => void) =>
      event.listen<string>("open-target-failed", (e) => fn(e.payload)),
    onFileRemoved: (fn: (p: { path: string }) => void) =>
      event.listen<{ path: string }>("file-removed", (e) => fn(e.payload)),
    onTreeChanged: (fn: (p: { dirs: string[] }) => void) =>
      event.listen<{ dirs: string[] }>("tree-changed", (e) => fn(e.payload)),
    onTermNotice: (fn: (n: TermNotice) => void) => event.listen<TermNotice>("term-notice", (e) => fn(e.payload)),
    onAiProposal: (fn: (p: AiProposal) => void) => event.listen<AiProposal>("ai-proposal", (e) => fn(e.payload)),
    onAiRun: (fn: (p: AiRunEvent) => void) => event.listen<AiRunEvent>("ai-run", (e) => fn(e.payload)),
    onAssistantRun: (fn: (p: AssistantRunEvent) => void) =>
      event.listen<AssistantRunEvent>("assistant-run", (e) => fn(e.payload)),
  };
}

export type Desktop = ReturnType<typeof bridge>;

/** 判斷為離線時，Azure DevOps 指令直接失敗（不等連線逾時），見 ado-online.ts。 */
function offlineAware(core: TauriCore): TauriCore {
  return {
    ...core,
    convertFileSrc: (path, protocol) => core.convertFileSrc(path, protocol),
    invoke: async <T>(...args: Parameters<TauriCore["invoke"]>): Promise<T> => {
      await adoOnline.check(args[0], t("目前連不到 Azure DevOps 伺服器（離線中），連上之後再試一次"));
      return core.invoke<T>(...args);
    },
  };
}

// Android 版也有 `window.__TAURI__`，但沒有桌面版的原生指令：當成網頁版（見 platform.ts）。
export const desktop: Desktop | null =
  typeof window !== "undefined" && window.__TAURI__ && !isMobileApp ? bridge(offlineAware(window.__TAURI__.core), window.__TAURI__.event) : null;

/**
 * 有原生端的殼（桌面版或 Android 版）。Android 版的原生端只有 Claude API 助理（`assistant_*`）與 `save_settings`
 * （android/src/lib.rs）；其他指令只有桌面版有，所以其他功能照舊看 `desktop`。
 */
export const native: Desktop | null =
  desktop ?? (typeof window !== "undefined" && window.__TAURI__ && isMobileApp ? bridge(window.__TAURI__.core, window.__TAURI__.event) : null);

/** 在 Teams 打開對話的結果（見 desktop/src/teams_chat.rs 的 `Opened`）。 */
export interface TeamsOpened {
  how: "app" | "web" | "pasted";
  /**
   * 自動貼上的經過：Teams 出現之後幾毫秒貼上、看到什麼才貼（"focus" 游標進了輸入框、"name" 標題已經是跟對方的對話、
   * "title" 標題換了、"wait" 等到上限），以及貼上時游標的狀況（"none" 讀不到、"other" 不在輸入框、"same" 還在原本的輸入框、"new" 新的輸入框）。
   * 各段的時間：`front_ms` 打開連結到 Teams 出現；`title_ms`、`focus_ms` Teams 出現後標題換到那個對話、游標進新的輸入框（沒看到是 null）。
   */
  pasted: {
    ms: number;
    by: "focus" | "name" | "title" | "wait";
    focus?: "none" | "other" | "same" | "new";
    front_ms?: number;
    title_ms?: number | null;
    focus_ms?: number | null;
  } | null;
}
