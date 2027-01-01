/**
 * 使用者設定：有型別、會驗證，並在變更時通知訂閱者。
 * 網頁版存在 localStorage；桌面版存在 app 設定資料夾的 settings.json，
 * 不會因為清除 WebView 快取而遺失。
 */
import { FOCUS_LOG_STYLES, type FocusLogStyle } from "./focus-text.ts";
import { validKeys } from "./commands.ts";
import { desktop, native } from "./desktop.ts";
import { cleanFontName } from "./fonts.ts";
import { t } from "./i18n.ts";
import * as storage from "./storage.ts";

/** 背景檢查的間隔（分鐘）。最短 10 分鐘：很多人一起用時，伺服器的負擔才不會太大。 */
export const BACKGROUND_CHECKS = ["10", "15", "30", "60"] as const;
/** 工作項目附件的排序：日期（新到舊、舊到新）、名稱、大小、類型（相同類型放一起）。 */
export const ATTACHMENT_SORTS = ["date-desc", "date-asc", "name-asc", "name-desc", "size-desc", "size-asc", "type"] as const;
export type AttachmentSort = (typeof ATTACHMENT_SORTS)[number];
export type BackgroundCheck = (typeof BACKGROUND_CHECKS)[number];
/** 檢查 oMarker 新版本的間隔（小時）：新版本不急，比工作項目久得多。 */
export const UPDATE_CHECKS = ["12", "24", "168"] as const;
export type UpdateCheck = (typeof UPDATE_CHECKS)[number];
/** 目標日期的提醒每天幾點之後發（每半小時一格）。 */
export const DUE_TIMES: readonly string[] = Array.from({ length: 48 }, (_, i) => `${String(Math.floor(i / 2)).padStart(2, "0")}:${i % 2 ? "30" : "00"}`);
import { cleanFolder } from "./daily-notes.ts";
import { TEMPLATE_LIMITS, type Template } from "./templates.ts";
import { sanitizeKindColors } from "./work-item-colors.ts";

/** 選取段落後可以執行的 AI 快速動作。 */
export interface QuickAction {
  name: string;
  prompt: string;
}

/** Claude API 助理的自訂動作：回答怎麼用見 assistant-text.ts 的 ActionMode。 */
export interface AssistantCustomAction {
  name: string;
  prompt: string;
  mode: "answer" | "replace" | "insert";
  /** 這個動作固定用哪一個模型；沒有就跟著助理標題列目前選的。 */
  provider?: "claude" | "local";
}

export const ASSISTANT_ACTION_LIMITS = { count: 20, name: 30, prompt: 2000 } as const;

export type AiTool = "claude" | "codex";
/** Claude API 助理可以選的模型。 */
export const CLAUDE_MODELS = ["claude-haiku-5-5", "claude-sonnet-5-5", "claude-opus-5-5"] as const;
export type ClaudeModel = (typeof CLAUDE_MODELS)[number];
/** 傳給 ChatGPT：關閉、ChatGPT 桌面版、網頁版（見 app/chatgpt.ts）。 */
export type ChatgptSend = "off" | "desktop" | "web";
/** 自動更新跟哪個版本：穩定版（維護者選定的版本）或搶先版（每次修改後的最新建置）。 */
export type UpdateChannel = "stable" | "early";
/** 助理用 Claude API 還是地端模型。 */
export type AssistantProvider = "claude" | "local";
/** 地端模型的自訂指示最多幾個字（原生端只取前 8000 字）。 */
export const LOCAL_INSTRUCTIONS_MAX = 8000;
/** 地端模型的圖示：自動（依模型名稱）、Gemma 的標誌、伺服器，或自己選的圖片（`custom`）。 */
export const ITEM_WIDTHS = ["text", "wide", "full"] as const;
export type ItemWidth = (typeof ITEM_WIDTHS)[number];

export const LOCAL_ICONS = ["auto", "gemma", "server", "custom"] as const;
export type LocalIcon = (typeof LOCAL_ICONS)[number];
/** 自己選的圖示圖片最多多大（data URL 的字數，約 96 KB 的檔案）。 */
export const LOCAL_ICON_IMAGE_MAX = 131_072;
const ICON_IMAGE = /^data:image\/(png|jpeg|webp|gif|svg\+xml);base64,[A-Za-z0-9+/]+=*$/;

/** 介面大小可以選的百分比。 */
export const UI_SCALES = ["90", "100", "110", "125", "150"] as const;
export type UiScale = (typeof UI_SCALES)[number];

export interface Settings {
  /** 編輯區字級（px）。 */
  editorFontSize: number;
  lineNumbers: boolean;
  /** 桌面版（Windows、有安裝 Office）：Word、Excel、PowerPoint 檔用 Office 自己的預覽元件顯示（和檔案總管的預覽窗格一樣）。預設開啟。 */
  officePreview: boolean;
  /** Excel 檔內建檢視的縮放（百分比，見 `SHEET_ZOOMS`）。 */
  sheetZoom: number;
  /** 工作項目附件的排序、用卡片或清單顯示、附件很多時有沒有展開全部（所有工作項目共用）。 */
  attachmentSort: AttachmentSort;
  attachmentView: "cards" | "list";
  /** 新文件一開始的格式（已經存在的檔案一律照副檔名）。 */
  newDocKind: "text" | "markdown";
  attachmentsExpanded: boolean;
  /** 從網路下載的檔案（例如工作項目的附件）不再詢問，自動解除封鎖並用 Office 預覽。使用者自己開啟才會這樣做，預設關閉。 */
  officePreviewUnblock: boolean;
  /** 自動補上右括號與引號（含全形「」（）等）。 */
  autoPairBrackets: boolean;
  /** 在表格中按 Tab 時自動對齊整個表格。 */
  tableAutoFormat: boolean;
  /** 從網頁、Google 文件、Word 貼上時轉成 Markdown（Ctrl+Shift+V 一律貼純文字）。 */
  smartPaste: boolean;
  /**
   * 編輯區上方固定的格式工具列（JSON 的「格式化」不受影響）。預設關閉：選取文字時才浮出格式按鈕。
   * 舊版的 `formatBar`（預設開啟）不再讀取，讓簡約版面也套用到已經有設定檔的使用者。
   */
  fixedToolbar: boolean;
  /** 大綱固定顯示在內文右邊（視窗夠寬時）；檔案、搜尋等面板仍在左邊。 */
  outlineRight: boolean;
  /** 狀態列的檢視切換（原始碼／即時預覽／分割／預覽）顯示文字；關閉時只有圖示。視窗窄時一律只有圖示。 */
  viewSwitchLabels: boolean;
  /** 不載入文件中的遠端圖片（避免對方知道你何時開啟文件、你的 IP）。 */
  blockRemoteImages: boolean;
  /** 桌面版：已經存過的檔案，停止打字一下子後自動存回磁碟。 */
  autoSave: boolean;
  /** 新指派給我、或我的工作項目有更新：oMarker 在背景時跳出系統通知。 */
  adoNotify: boolean;
  /** 指派給我的工作項目，目標日期（Target Date）到了就提醒（今天到期、已過期；通知清單與 Windows 通知）。 */
  dueNotify: boolean;
  /** 每天幾點之後才發目標日期的提醒（`09:00`）。 */
  dueNotifyAt: string;
  /** Windows 工作列的跳躍清單：「通知」裡列出沒看過的工作項目標題；關掉只顯示有幾則。預設開啟。 */
  jumpListTitles: boolean;
  /** 桌面版：按關閉時縮到系統匣，繼續在背景檢查工作項目與新版本（要結束從系統匣的選單）。預設開啟。 */
  closeToTray: boolean;
  /** 桌面版：登入 Windows 時自動啟動 oMarker（縮在系統匣，在背景檢查）。預設關閉。 */
  launchAtLogin: boolean;
  /** 背景檢查工作項目（新指派、有更新、到期提醒）的間隔（分鐘），最短 10 分鐘。 */
  backgroundCheck: BackgroundCheck;
  /** 檢查 oMarker 新版本的間隔（小時）：每 12 小時、每天（預設）、每週。 */
  updateCheck: UpdateCheck;
  /** 工作項目類型的自訂顏色（類型名稱 → `#rrggbb`）；沒列到的用預設顏色（見 work-item-colors.ts）。 */
  workItemColors: Record<string, string>;
  /** 建立工作項目、設定 COMET 時先選的 Azure DevOps 專案（空字串是不指定：用上次選的）。 */
  adoDefaultProject: string;
  /** 預設專案裡工作項目的 Sprint 依的團隊、設定 COMET 時先選的團隊（空字串是不指定，見 sprintTeam 與 comet-setup.ts）。 */
  adoDefaultTeam: string;
  /** 工作項目篩選「人」選單裡的「我的成員」：常看的幾個人的名字（全部專案共用一份）。 */
  adoMembers: string[];
  /** 標題列上的篩選捷徑：正在看的那一組顯示完整名稱（關閉時每一組都只是名稱第一個字的方塊）。 */
  viewShortcutNames: boolean;
  /** 打字自動轉符號：`<=` → `≤`、`->` → `→` 等（程式碼裡不轉換）。 */
  autoSymbols: boolean;
  /** 標示中國用語與常見錯字（波浪底線），滑鼠移上去可以替換。 */
  termCheck: boolean;
  /** 選擇「不再提示」的詞。 */
  termIgnore: string[];
  /** 英文拼字檢查（拼錯的字畫紅色波浪底線）。 */
  spellCheck: boolean;
  /** 個人字典：「加入字典」的英文字（小寫）。 */
  spellIgnore: string[];
  /** 貼上或拖進很大的圖片時，自動縮小並壓縮。 */
  imageCompress: boolean;
  /** 預覽與匯出的文字欄寬。 */
  previewWidth: "narrow" | "medium" | "wide";
  /** 工作項目、Wiki 頁面的內容寬度：跟著文字欄寬、寬、填滿視窗。 */
  itemWidth: ItemWidth;
  /** 即時預覽、預覽與 PDF 的內文字型（原始碼檢視用程式碼字型，表格才對得齊）。 */
  docFont: "sans" | "serif" | "kai" | "mono" | "custom";
  /** `docFont` 為 `"custom"` 時使用的字型名稱。 */
  docFontCustom: string;
  /** 原始碼檢視與程式碼區塊的字型；空字串表示用內建的等寬字型。 */
  codeFont: string;
  /** 即時預覽、預覽與 PDF 的行距。 */
  docLineHeight: "compact" | "normal" | "relaxed";
  /** 目前的分頁怎麼標示：`line` 頂端一條強調色的線（原本）、`card` 白色卡片接著內文、`underline` 底下一條線。 */
  tabStyle: "line" | "card" | "underline";
  /** 側邊欄、編輯區、右側欄怎麼排：`spaced` 各自是圓角的區塊，中間留一點間隔（預設）、`joined` 連在一起（1.122 以前的樣子）。 */
  panelStyle: "joined" | "spaced";
  /** 介面大小（百分比，桌面版）：整個視窗一起放大或縮小，和文件的字級分開。 */
  uiScale: UiScale;
  /**
   * 工作項目與 Wiki 頁面裡的截圖照哪個螢幕的縮放比例換算大小（桌面版，見 ui/capture-size.ts）：
   * 接著的螢幕裡縮放比例最高的（通常是筆電內建的），或目前所在的螢幕。
   */
  imageScale: "highest" | "current";
  /** 用 KaTeX 顯示 `$…$` 數學公式。 */
  math: boolean;
  /** 顯示 ```mermaid 流程圖。 */
  mermaid: boolean;
  /** 流程圖連線的預設樣子：直角轉彎或曲線（圖裡自己寫了 `curve` 的照圖裡的）。 */
  diagramCurve: "rounded" | "basis";
  /** 心智圖預設往哪裡長：左右展開或往下（圖裡自己寫了 `layout` 的照圖裡的）。 */
  mindmapLayout: "tree" | "layered";
  /** 圖表的顏色：跟著配色（強調色、背景、文字），或 Mermaid 原本的紫色與黃色。 */
  diagramColors: "palette" | "classic";
  /**
   * 整合功能（桌面版）：GitHub、Azure DevOps／TFS、遠端資料夾（WebDAV、SSH）。
   * 關掉時介面不顯示，原生端也拒絕它們的指令（見 desktop/src/features.rs）。
   * Git 本身是內建的、一律可以用（以前的 `gitEnabled` 不再讀取）。
   */
  githubEnabled: boolean;
  adoEnabled: boolean;
  remoteEnabled: boolean;
  /** AI 協作總開關（桌面版）。預設關閉；關閉時下面的 AI 選項都不會生效。 */
  aiEnabled: boolean;
  /** AI 快速動作使用的命令列工具。 */
  aiTool: AiTool;
  /** 讓終端機裡的 Claude Code／Codex 讀取目前的文件並提出修改（編輯器 MCP 伺服器）。 */
  mcpServer: boolean;
  /** 讓 AI 透過編輯器在終端機執行指令（每次都會先詢問）。 */
  aiTerminal: boolean;
  /** 檔案被外部程式修改時，逐段標示變更處，可以保留或還原。 */
  markExternalChanges: boolean;
  /** 傳給 ChatGPT：把選取的文字等帶進 ChatGPT。預設關閉（內容會送到 OpenAI）。 */
  chatgptSend: ChatgptSend;
  /** 已經看過「內容會送到 OpenAI」的提醒（第一次使用時問一次）。 */
  chatgptAcknowledged: boolean;
  /**
   * Claude API 助理（桌面版，預設關閉，只在私人電腦使用）：從關閉改成開啟時原生端會再確認一次。
   * 只有 `assistantProjects` 列出的專案能用；Azure DevOps 的內容一律不送。
   */
  claudeApiEnabled: boolean;
  claudeModel: ClaudeModel;
  /** 每個月的費用上限（美元）；到了就停止送出（原生端檢查）。 */
  claudeMonthlyLimit: number;
  /**
   * 地端模型（桌面版）：公司內部和 OpenAI 相容的模型伺服器，和 Claude API 分開設定、分開開關（見 desktop/src/local_model.rs）。
   * 網址到 `/v1` 為止；上下文長度、回覆上限是 token 數；不經過 Proxy 時直接連線；自訂指示加在每一題的系統提示後面。
   */
  localModelEnabled: boolean;
  localModelUrl: string;
  localModelName: string;
  localModelContext: number;
  localModelMaxTokens: number;
  localModelNoProxy: boolean;
  localModelVision: boolean;
  /** 地端模型也能讀 Azure DevOps 的內容（工作項目、Wiki 頁面、儲存庫）；Claude API 照樣不送。 */
  localModelAdo: boolean;
  localModelInstructions: string;
  /** 標題列、助理的模型選單裡地端模型的圖示；`localModelIconImage` 是自己選的圖片（data URL）。 */
  localModelIcon: LocalIcon;
  localModelIconImage: string;
  /** Claude 和地端模型都開著時，助理用哪一個（助理的模型選單換）。 */
  assistantProvider: AssistantProvider;
  /** 允許使用 AI 助理的專案（資料夾路徑；Claude 與地端模型共用）。 */
  assistantProjects: string[];
  /** 第一次送出時勾了「以後不用再問」的專案。 */
  assistantConfirmed: string[];
  /** 允許助理上網查資料（每一題還要按「上網查」才會用；每次搜尋另外計費）。預設關閉。 */
  claudeWebSearch: boolean;
  /** 助理「更多」選單裡的自訂動作。 */
  assistantActions: AssistantCustomAction[];
  /** 助理的「翻譯」要翻成的語言（`assistant-text.ts` 的 `TRANSLATE_LANGS` 代號或使用者輸入的語言名稱；空字串是自動）。 */
  assistantTranslateTo: string;
  /** 釘在助理輸入框上方的動作（內建動作的代號，自訂動作是 `custom:<名稱>`），照釘的順序。 */
  assistantPinned: string[];
  /** 助理側欄的字級（px）；和編輯區的字級分開。 */
  assistantFontSize: number;
  quickActions: QuickAction[];
  /** 自訂的文件範本（內建範本不在這裡）。 */
  templates: Template[];
  /** 每日筆記放在開啟的資料夾裡的哪個子資料夾（`筆記/每日`）；空字串是最上層。 */
  dailyFolder: string;
  /** 每日筆記用哪個自訂範本（名稱）；空字串是內建的範本。 */
  dailyTemplate: string;
  /** 專注結束時，每日筆記裡「專注紀錄」的樣子（見 focus-text.ts）。 */
  focusLogStyle: FocusLogStyle;
  /** 桌面版：每天檢查一次有沒有新版（下載前會先詢問）。 */
  autoUpdate: boolean;
  /** 更新管道（桌面版）。預設穩定版；還沒有穩定版時先跟搶先版。 */
  updateChannel: UpdateChannel;
  /** 開啟的資料夾是 Git 儲存庫時，定時提交、拉取、推送。預設關閉。 */
  gitAutoSync: boolean;
  gitSyncMinutes: 5 | 10 | 30 | 60;
  /** 和舊版本比較「改了哪些地方」（原始碼控制、提交歷史、版本紀錄）：`stacked` 上下對照（在文件裡標出來）、`side` 左右並排（預設）。 */
  gitCompareLayout: "stacked" | "side";
  /** 左側圖示列：面板圖示的順序（沒列到的照預設順序排在後面）。 */
  activityOrder: string[];
  /** 左側圖示列：隱藏的面板圖示。 */
  activityHidden: string[];
  /**
   * 標題列左邊釘選的指令按鈕（指令的 id），例如「Git：顯示歷史」。鍵名沿用舊版（原本釘在左側圖示列）。
   * 舊版還可以釘在「檔案」面板上方（`filesHeadCommands`）：那個位置拿掉了，讀到時搬到這裡（接在後面），之後不再寫出。
   */
  activityCommands: string[];
  /** 自訂的快速鍵：指令 id → 快速鍵（`Mod-Shift-p`）；空字串是拿掉這個指令的快速鍵。沒列到的用內建的。 */
  keybindings: Record<string, string>;
}

/** 內建的 AI 快速動作（第一次使用時存進設定；英文介面用英文的名稱與指示）。 */
export const DEFAULT_QUICK_ACTIONS: readonly QuickAction[] = Object.freeze([
  { name: t("改寫得更精簡"), prompt: t("把這段文字改寫得更精簡、通順，保留原意與所有重要資訊。") },
  { name: t("修正錯字與語病"), prompt: t("修正這段文字的錯字、標點與語病，盡量不要改動原本的用字與語氣。") },
  { name: t("翻譯成英文"), prompt: t("把這段文字翻譯成自然流暢的英文。") },
  { name: t("翻譯成繁體中文"), prompt: t("把這段文字翻譯成自然流暢的繁體中文（台灣用語）。") },
  { name: t("摘要重點"), prompt: t("用條列式整理這段文字的重點，最多五點。") },
]);

/** AI 快速動作的數量與長度上限。 */
export const QUICK_ACTION_LIMITS = { count: 20, name: 40, prompt: 2000 } as const;

export const DEFAULTS: Readonly<Settings> = Object.freeze({
  editorFontSize: 15,
  lineNumbers: false,
  officePreview: true,
  sheetZoom: 100,
  attachmentSort: "date-desc",
  attachmentView: "cards",
  newDocKind: "text",
  attachmentsExpanded: false,
  officePreviewUnblock: false,
  autoPairBrackets: true,
  tableAutoFormat: true,
  smartPaste: true,
  fixedToolbar: false,
  outlineRight: true,
  viewSwitchLabels: false,
  // 預設封鎖：開啟別人給的文件時，對方的伺服器不會知道你的 IP 與開啟時間。按一下圖片就能載入。
  blockRemoteImages: true,
  autoSymbols: true,
  autoSave: true,
  adoNotify: true,
  dueNotify: true,
  dueNotifyAt: "09:00",
  jumpListTitles: true,
  closeToTray: true,
  launchAtLogin: false,
  backgroundCheck: "30",
  updateCheck: "24",
  workItemColors: {},
  adoDefaultProject: "",
  adoDefaultTeam: "",
  adoMembers: [],
  viewShortcutNames: false,
  termCheck: true,
  termIgnore: [],
  spellCheck: true,
  spellIgnore: [],
  imageCompress: true,
  previewWidth: "wide",
  itemWidth: "wide",
  docFont: "sans",
  docFontCustom: "",
  codeFont: "",
  docLineHeight: "normal",
  tabStyle: "card",
  panelStyle: "spaced",
  uiScale: "100",
  imageScale: "highest",
  math: true,
  mermaid: true,
  diagramCurve: "rounded",
  mindmapLayout: "tree",
  diagramColors: "palette",
  githubEnabled: true,
  adoEnabled: true,
  remoteEnabled: true,
  aiEnabled: false,
  aiTool: "claude",
  chatgptSend: "off",
  chatgptAcknowledged: false,
  claudeApiEnabled: false,
  claudeModel: "claude-sonnet-5-5",
  claudeMonthlyLimit: 10,
  localModelEnabled: false,
  localModelUrl: "",
  localModelName: "",
  localModelContext: 32768,
  localModelMaxTokens: 3072,
  localModelNoProxy: true,
  localModelVision: false,
  localModelAdo: false,
  localModelInstructions: "",
  localModelIcon: "auto",
  localModelIconImage: "",
  assistantProvider: "claude",
  assistantProjects: [],
  assistantConfirmed: [],
  assistantActions: [],
  assistantPinned: ["summary", "rewrite", "translate", "review"],
  assistantTranslateTo: "",
  claudeWebSearch: false,
  assistantFontSize: 13,
  mcpServer: true,
  aiTerminal: true,
  markExternalChanges: true,
  quickActions: DEFAULT_QUICK_ACTIONS.map((a) => ({ ...a })),
  templates: [],
  dailyFolder: t("每日筆記"),
  dailyTemplate: "",
  focusLogStyle: "table",
  autoUpdate: true,
  updateChannel: "stable",
  gitAutoSync: false,
  gitSyncMinutes: 10,
  gitCompareLayout: "side",
  activityOrder: [],
  // 圖示列預設只放常用的面板；待辦總覽、標籤收起來（圖示列按右鍵或設定裡可以打開）。
  activityHidden: ["tasks", "tags"],
  // 預設不釘指令：Git 歷史在原始碼控制面板的標題列與「⋯」→ Git 選單都有，不用再多一個圖示。
  activityCommands: [],
  keybindings: {},
});

/** 標題列最多釘幾個指令按鈕。 */
export const ACTIVITY_LIMIT = 20;

/** 圖示列設定的 id（面板或指令）：只接受英數字與連字號。 */
function idList(v: unknown): string[] | null {
  if (!Array.isArray(v)) return null;
  return [...new Set(v.filter((x): x is string => typeof x === "string" && /^[a-z0-9-]{1,60}$/.test(x)))].slice(0, ACTIVITY_LIMIT);
}

/** 「我的成員」最多幾個人、名字最長幾個字。 */
export const MEMBER_LIMIT = 50;
export const MEMBER_NAME_LIMIT = 100;

/** 「我的成員」的名字：去掉前後空白、空的、重複的（不分大小寫）與有控制字元的；不是陣列時 null。 */
export function memberList(v: unknown): string[] | null {
  if (!Array.isArray(v)) return null;
  const out: string[] = [];
  for (const x of v) {
    if (typeof x !== "string") continue;
    const name = x.trim();
    if (!name || name.length > MEMBER_NAME_LIMIT || /[\u0000-\u001f]/.test(name)) continue;
    if (!out.some((n) => n.toLowerCase() === name.toLowerCase())) out.push(name);
    if (out.length >= MEMBER_LIMIT) break;
  }
  return out;
}

/** 自訂快速鍵最多記幾個。 */
export const KEYBINDING_LIMIT = 300;

/** 自訂快速鍵：id 只接受英數字與連字號，快速鍵要是正確的寫法（或空字串）。 */
function keybindings(v: unknown): { map: Record<string, string>; dropped: boolean } | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const map: Record<string, string> = {};
  const entries = Object.entries(v as Record<string, unknown>);
  for (const [id, keys] of entries.slice(0, KEYBINDING_LIMIT)) {
    if (/^[a-z0-9-]{1,60}$/.test(id) && typeof keys === "string" && (keys === "" || validKeys(keys))) map[id] = keys;
  }
  return { map, dropped: Object.keys(map).length !== entries.length };
}

/** 「不再提示」的詞最多記幾個。 */
export const TERM_IGNORE_LIMIT = 500;

/** 設定裡「檢查兩國用語」這個選項的名稱：設定頁與提到它的提示共用，改名時一起變。 */
export const termCheckLabel = (): string => t("檢查兩國用語、錯字與標點");

/** 個人字典最多記幾個字。 */
export const SPELL_IGNORE_LIMIT = 2000;

export const FONT_SIZE_RANGE = { min: 12, max: 24 } as const;
/** Excel 檔內建檢視可以選的縮放（百分比），和瀏覽器的縮放級距差不多。 */
export const SHEET_ZOOMS = [50, 67, 75, 80, 90, 100, 110, 125, 150, 175, 200] as const;
/** 助理側欄字級的範圍（px）。 */
export const ASSISTANT_FONT_RANGE = { min: 11, max: 22 } as const;

/** 驗證讀進來的設定：型別不對或超出範圍的欄位一律用預設值。 */
export function sanitize(raw: unknown): { settings: Settings; problems: number } {
  const input = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const out: Settings = {
    ...DEFAULTS,
    quickActions: DEFAULTS.quickActions.map((a) => ({ ...a })),
    templates: [],
    termIgnore: [],
    assistantProjects: [],
    assistantConfirmed: [],
    assistantActions: [],
    assistantPinned: [...DEFAULTS.assistantPinned],
    spellIgnore: [],
    activityOrder: [],
    activityHidden: [...DEFAULTS.activityHidden],
    activityCommands: [...DEFAULTS.activityCommands],
    workItemColors: {},
    adoMembers: [],
    keybindings: {},
  };
  let problems = raw && typeof raw === "object" ? 0 : 1;
  type BoolKey = {
    [K in keyof Settings]: Settings[K] extends boolean ? K : never;
  }[keyof Settings];
  const bool = (k: BoolKey) => {
    if (!(k in input)) return;
    if (typeof input[k] === "boolean") out[k] = input[k] as boolean;
    else problems++;
  };
  bool("lineNumbers");
  bool("officePreview");
  bool("officePreviewUnblock");
  bool("attachmentsExpanded");
  if ("attachmentSort" in input) {
    const v = String(input.attachmentSort);
    if ((ATTACHMENT_SORTS as readonly string[]).includes(v)) out.attachmentSort = v as AttachmentSort;
    else problems++;
  }
  if ("attachmentView" in input) {
    const v = String(input.attachmentView);
    if (v === "cards" || v === "list") out.attachmentView = v;
    else problems++;
  }
  if (input.newDocKind === "text" || input.newDocKind === "markdown") out.newDocKind = input.newDocKind;
  bool("autoPairBrackets");
  bool("tableAutoFormat");
  bool("smartPaste");
  bool("fixedToolbar");
  bool("outlineRight");
  bool("viewSwitchLabels");
  bool("blockRemoteImages");
  bool("autoSymbols");
  bool("autoSave");
  bool("adoNotify");
  bool("dueNotify");
  // 以前的「提前幾個工作天」「到期前再提醒一次」「工作列圖示閃」（dueNotifyLead／Soon／Flash 與更舊的
  // dueNotifyBefore／HourBefore）已經拿掉：讀到時略過，下次存檔就不再寫出。
  if ("dueNotifyAt" in input) {
    const v = String(input.dueNotifyAt);
    if (DUE_TIMES.includes(v)) out.dueNotifyAt = v;
    else problems++;
  }
  bool("viewShortcutNames");
  bool("closeToTray");
  bool("launchAtLogin");
  bool("jumpListTitles");
  if ("backgroundCheck" in input) {
    const v = String(input.backgroundCheck);
    if ((BACKGROUND_CHECKS as readonly string[]).includes(v)) out.backgroundCheck = v as BackgroundCheck;
    else problems++;
  }
  if ("updateCheck" in input) {
    const v = String(input.updateCheck);
    if ((UPDATE_CHECKS as readonly string[]).includes(v)) out.updateCheck = v as UpdateCheck;
    else problems++;
  }
  bool("termCheck");
  bool("spellCheck");
  bool("imageCompress");
  bool("math");
  bool("mermaid");
  if (input.diagramCurve === "rounded" || input.diagramCurve === "basis") out.diagramCurve = input.diagramCurve;
  if (input.mindmapLayout === "tree" || input.mindmapLayout === "layered") out.mindmapLayout = input.mindmapLayout;
  if (input.diagramColors === "palette" || input.diagramColors === "classic") out.diagramColors = input.diagramColors;
  bool("githubEnabled");
  bool("adoEnabled");
  bool("remoteEnabled");
  bool("aiEnabled");
  bool("mcpServer");
  bool("aiTerminal");
  bool("markExternalChanges");
  bool("chatgptAcknowledged");
  bool("claudeApiEnabled");
  bool("claudeWebSearch");
  bool("localModelEnabled");
  bool("localModelNoProxy");
  bool("localModelVision");
  bool("localModelAdo");
  for (const key of ["localModelUrl", "localModelName"] as const) {
    if (!(key in input)) continue;
    const v = input[key];
    if (typeof v === "string" && v.length <= 500) out[key] = v.trim();
    else problems++;
  }
  if ("localModelIcon" in input) {
    const v = input.localModelIcon;
    if (typeof v === "string" && (LOCAL_ICONS as readonly string[]).includes(v)) out.localModelIcon = v as LocalIcon;
    else problems++;
  }
  if ("localModelIconImage" in input) {
    const v = input.localModelIconImage;
    if (typeof v === "string" && (v === "" || (v.length <= LOCAL_ICON_IMAGE_MAX && ICON_IMAGE.test(v)))) out.localModelIconImage = v;
    else problems++;
  }
  if ("localModelInstructions" in input) {
    const v = input.localModelInstructions;
    if (typeof v === "string" && v.length <= LOCAL_INSTRUCTIONS_MAX) out.localModelInstructions = v;
    else problems++;
  }
  for (const [key, [min, max]] of [
    ["localModelContext", [1024, 2_000_000]],
    ["localModelMaxTokens", [64, 200_000]],
  ] as const) {
    if (!(key in input)) continue;
    const n = input[key];
    if (typeof n === "number" && Number.isInteger(n) && n >= min && n <= max) out[key] = n;
    else problems++;
  }
  if ("assistantProvider" in input) {
    if (input.assistantProvider === "claude" || input.assistantProvider === "local") out.assistantProvider = input.assistantProvider;
    else problems++;
  }
  if ("claudeModel" in input) {
    const m = input.claudeModel;
    if (CLAUDE_MODELS.includes(m as ClaudeModel)) out.claudeModel = m as ClaudeModel;
    else problems++;
  }
  if ("assistantFontSize" in input) {
    const n = input.assistantFontSize;
    if (typeof n === "number" && Number.isFinite(n)) {
      out.assistantFontSize = Math.round(Math.min(ASSISTANT_FONT_RANGE.max, Math.max(ASSISTANT_FONT_RANGE.min, n)));
    } else problems++;
  }
  if ("assistantTranslateTo" in input) {
    const v = input.assistantTranslateTo;
    if (typeof v === "string" && v.trim().length <= 40) out.assistantTranslateTo = v.trim();
    else problems++;
  }
  if ("claudeMonthlyLimit" in input) {
    const n = input.claudeMonthlyLimit;
    if (typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 1000) out.claudeMonthlyLimit = Math.round(n * 100) / 100;
    else problems++;
  }
  for (const key of ["assistantProjects", "assistantConfirmed", "assistantPinned"] as const) {
    if (!(key in input)) continue;
    const list = input[key];
    if (Array.isArray(list)) {
      out[key] = [...new Set(list.filter((p): p is string => typeof p === "string" && p.length > 0 && p.length <= 1000))].slice(0, 200);
      if (out[key].length !== list.length) problems++;
    } else problems++;
  }
  if ("assistantActions" in input) {
    const list = input.assistantActions;
    if (Array.isArray(list)) {
      const L = ASSISTANT_ACTION_LIMITS;
      out.assistantActions = list
        .filter(
          (a): a is AssistantCustomAction =>
            !!a && typeof a === "object" && typeof a.name === "string" && typeof a.prompt === "string" && ["answer", "replace", "insert"].includes(a.mode),
        )
        .map((a) => ({
          name: a.name.trim().slice(0, L.name),
          prompt: a.prompt.trim().slice(0, L.prompt),
          mode: a.mode,
          ...((a.provider === "claude" || a.provider === "local") && { provider: a.provider }),
        }))
        .filter((a) => a.name && a.prompt)
        .slice(0, L.count);
      if (out.assistantActions.length !== list.length) problems++;
    } else problems++;
  }
  bool("autoUpdate");
  bool("gitAutoSync");
  if ("gitCompareLayout" in input) {
    const v = input.gitCompareLayout;
    if (v === "stacked" || v === "side") out.gitCompareLayout = v;
  }
  if ("gitSyncMinutes" in input) {
    const m = input.gitSyncMinutes;
    if (m === 5 || m === 10 || m === 30 || m === 60) out.gitSyncMinutes = m;
    else problems++;
  }
  if ("focusLogStyle" in input) {
    const v = input.focusLogStyle;
    if (typeof v === "string" && (FOCUS_LOG_STYLES as readonly string[]).includes(v)) out.focusLogStyle = v as FocusLogStyle;
    else problems++;
  }
  if ("updateChannel" in input) {
    if (input.updateChannel === "stable" || input.updateChannel === "early") out.updateChannel = input.updateChannel;
    else problems++;
  }
  if ("aiTool" in input) {
    if (input.aiTool === "claude" || input.aiTool === "codex") out.aiTool = input.aiTool;
    else problems++;
  }
  if ("chatgptSend" in input) {
    const v = input.chatgptSend;
    if (v === "off" || v === "desktop" || v === "web") out.chatgptSend = v;
    else problems++;
  }
  if ("quickActions" in input) {
    const list = input.quickActions;
    if (Array.isArray(list)) {
      out.quickActions = list
        .filter(
          (a): a is QuickAction =>
            !!a && typeof a === "object" && typeof a.name === "string" && typeof a.prompt === "string",
        )
        .map((a) => ({
          name: a.name.trim().slice(0, QUICK_ACTION_LIMITS.name),
          prompt: a.prompt.trim().slice(0, QUICK_ACTION_LIMITS.prompt),
        }))
        .filter((a) => a.name && a.prompt)
        .slice(0, QUICK_ACTION_LIMITS.count);
      if (out.quickActions.length !== list.length) problems++;
    } else problems++;
  }
  if ("templates" in input) {
    const list = input.templates;
    if (Array.isArray(list)) {
      out.templates = list
        .filter((t): t is Template => !!t && typeof t === "object" && typeof t.name === "string" && typeof t.body === "string")
        .map((t) => ({ name: t.name.trim().slice(0, TEMPLATE_LIMITS.name), body: t.body.slice(0, TEMPLATE_LIMITS.body) }))
        .filter((t) => t.name)
        .slice(0, TEMPLATE_LIMITS.count);
      if (out.templates.length !== list.length) problems++;
    } else problems++;
  }
  if ("dailyFolder" in input) {
    const v = typeof input.dailyFolder === "string" ? cleanFolder(input.dailyFolder) : null;
    if (v !== null && v.length <= 200) out.dailyFolder = v;
    else problems++;
  }
  for (const key of ["adoDefaultProject", "adoDefaultTeam"] as const) {
    if (!(key in input)) continue;
    const v = input[key];
    if (typeof v === "string" && v.length <= 256) out[key] = v.trim();
    else problems++;
  }
  if ("dailyTemplate" in input) {
    const v = input.dailyTemplate;
    if (typeof v === "string" && v.length <= TEMPLATE_LIMITS.name) out.dailyTemplate = v.trim();
    else problems++;
  }
  for (const key of ["activityOrder", "activityHidden", "activityCommands"] as const) {
    if (!(key in input)) continue;
    const list = idList(input[key]);
    if (list) {
      out[key] = list;
      if (list.length !== (input[key] as unknown[]).length) problems++;
    } else problems++;
  }
  // 舊版釘在「檔案」面板上方的指令（`filesHeadCommands`）：搬到標題列，接在已經釘的後面（不重複、不超過上限）。
  // 這個鍵不在 Settings 裡，下次存檔就不會再寫出；還沒存之前每次讀取都照樣搬，結果一樣。
  const fromFilesHead = idList(input.filesHeadCommands);
  if (fromFilesHead?.length) out.activityCommands = [...new Set([...out.activityCommands, ...fromFilesHead])].slice(0, ACTIVITY_LIMIT);
  if ("adoMembers" in input) {
    const list = memberList(input.adoMembers);
    if (list) out.adoMembers = list;
    else problems++;
  }
  if ("workItemColors" in input) {
    const v = sanitizeKindColors(input.workItemColors);
    if (v) {
      out.workItemColors = v.colors;
      if (v.dropped) problems++;
    } else problems++;
  }
  if ("keybindings" in input) {
    const v = keybindings(input.keybindings);
    if (v) {
      out.keybindings = v.map;
      if (v.dropped) problems++;
    } else problems++;
  }
  if ("termIgnore" in input) {
    const list = input.termIgnore;
    if (Array.isArray(list)) {
      out.termIgnore = [...new Set(list.filter((w): w is string => typeof w === "string" && w.length > 0 && w.length <= 20))].slice(
        0,
        TERM_IGNORE_LIMIT,
      );
      if (out.termIgnore.length !== list.length) problems++;
    } else problems++;
  }
  if ("spellIgnore" in input) {
    const list = input.spellIgnore;
    if (Array.isArray(list)) {
      const words = list.filter((w): w is string => typeof w === "string" && /^[a-z][a-z']{0,39}$/.test(w));
      out.spellIgnore = [...new Set(words)].slice(-SPELL_IGNORE_LIMIT);
      if (out.spellIgnore.length !== list.length) problems++;
    } else problems++;
  }
  if ("editorFontSize" in input) {
    const n = input.editorFontSize;
    if (typeof n === "number" && Number.isFinite(n)) {
      out.editorFontSize = Math.round(Math.min(FONT_SIZE_RANGE.max, Math.max(FONT_SIZE_RANGE.min, n)));
    } else problems++;
  }
  if ("sheetZoom" in input) {
    const n = input.sheetZoom;
    if (typeof n === "number" && (SHEET_ZOOMS as readonly number[]).includes(n)) out.sheetZoom = n;
    else problems++;
  }
  if ("previewWidth" in input) {
    const w = input.previewWidth;
    if (w === "narrow" || w === "medium" || w === "wide") out.previewWidth = w;
    else problems++;
  }
  if ("itemWidth" in input) {
    const w = input.itemWidth;
    if ((ITEM_WIDTHS as readonly unknown[]).includes(w)) out.itemWidth = w as ItemWidth;
    else problems++;
  }
  if ("docFont" in input) {
    const f = input.docFont;
    if (f === "sans" || f === "serif" || f === "kai" || f === "mono" || f === "custom") out.docFont = f;
    else problems++;
  }
  for (const key of ["docFontCustom", "codeFont"] as const) {
    if (!(key in input)) continue;
    const name = input[key];
    if (typeof name === "string") out[key] = cleanFontName(name);
    else problems++;
  }
  if ("docLineHeight" in input) {
    const h = input.docLineHeight;
    if (h === "compact" || h === "normal" || h === "relaxed") out.docLineHeight = h;
    else problems++;
  }
  if ("tabStyle" in input) {
    const v = input.tabStyle;
    if (v === "line" || v === "card" || v === "underline") out.tabStyle = v;
    else problems++;
  }
  if ("panelStyle" in input) {
    const v = input.panelStyle;
    if (v === "spaced" || v === "joined") out.panelStyle = v;
    else problems++;
  }
  if ("imageScale" in input) {
    const v = input.imageScale;
    if (v === "highest" || v === "current") out.imageScale = v;
    else problems++;
  }
  if ("uiScale" in input) {
    const v = input.uiScale;
    if (typeof v === "string" && (UI_SCALES as readonly string[]).includes(v)) out.uiScale = v as UiScale;
    else problems++;
  }
  return { settings: out, problems };
}

type Listener = (settings: Settings, changed: (keyof Settings)[]) => void;

/** 從關閉改成開啟時，原生端會用系統的對話框再確認一次的開關（使用者拒絕時存成關閉）。 */
const CONFIRMED_SWITCHES = ["aiEnabled", "claudeApiEnabled", "officePreviewUnblock"] as const;

export class SettingsStore {
  #value: Settings;
  #listeners = new Set<Listener>();

  private constructor(value: Settings) {
    this.#value = value;
  }

  /** 讀取設定。`recovered` 為 true 代表設定檔損毀或有欄位無效，已改用預設值。 */
  static async load(): Promise<{ store: SettingsStore; recovered: boolean }> {
    let raw: string | null = null;
    try {
      raw = desktop ? await desktop.loadSettings() : storage.load("settings");
    } catch (e) {
      console.error("讀取設定失敗", e); // i18n-ignore（開發者主控台）
    }
    if (!raw) return { store: new SettingsStore({ ...DEFAULTS }), recovered: false };
    try {
      const { settings, problems } = sanitize(JSON.parse(raw));
      return { store: new SettingsStore(settings), recovered: problems > 0 };
    } catch {
      return { store: new SettingsStore({ ...DEFAULTS }), recovered: true };
    }
  }

  get value(): Readonly<Settings> {
    return this.#value;
  }

  update(patch: Partial<Settings>): void {
    const { settings } = sanitize({ ...this.#value, ...patch });
    // 快捷動作是陣列，用內容比較。
    const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);
    const changed = (Object.keys(settings) as (keyof Settings)[]).filter((k) => !same(settings[k], this.#value[k]));
    if (!changed.length) return;
    this.#value = settings;
    this.#persist();
    for (const l of this.#listeners) l(settings, changed);
  }

  reset(): void {
    this.update({ ...DEFAULTS });
  }

  subscribe(listener: Listener): void {
    this.#listeners.add(listener);
  }

  /** 等目前的設定存好（例如存好之後才重新載入介面）。 */
  saved(): Promise<void> {
    return this.#saving;
  }

  #saving: Promise<void> = Promise.resolve();

  #persist(): void {
    const json = JSON.stringify(this.#value, null, 2);
    if (desktop) {
      const d = desktop;
      this.#saving = d
        .saveSettings(json)
        .then(async (accepted) => {
          if (accepted !== false) return;
          // 使用者在系統的確認對話框拒絕啟用 AI 協作或重新開啟整合功能：原生端存成關閉，開關跟著改回去。
          let stored: Record<string, unknown> = { aiEnabled: false, claudeApiEnabled: false };
          try {
            stored = JSON.parse((await d.loadSettings()) ?? "{}") as Record<string, unknown>;
          } catch {
            // 讀不到時至少把 AI 協作改回關閉（和原生端一樣）。
          }
          const patch: Partial<Settings> = {};
          for (const key of CONFIRMED_SWITCHES) if (this.#value[key] && stored[key] === false) patch[key] = false;
          // 沒有答應把地端模型換到另一台伺服器（API 金鑰會跟著送過去）：網址改回原本的。
          if (typeof stored.localModelUrl === "string" && stored.localModelUrl !== this.#value.localModelUrl) patch.localModelUrl = stored.localModelUrl;
          // 沒有答應讓某個專案使用 Claude：那個專案從清單拿掉。
          if (Array.isArray(stored.assistantProjects)) {
            const kept = stored.assistantProjects as unknown[];
            const projects = this.#value.assistantProjects.filter((p) => kept.includes(p));
            if (projects.length < this.#value.assistantProjects.length) patch.assistantProjects = projects;
          }
          this.update(patch);
        })
        .catch((e) => console.error("儲存設定失敗", e)); // i18n-ignore（開發者主控台）
    }
    else {
      storage.save("settings", json);
      // Android 版：設定存在網頁的儲存空間，另外交一份給原生端（助理送出前要看開關與每月上限）。
      if (native) void native.saveSettings(json).catch(() => {});
    }
  }
}
