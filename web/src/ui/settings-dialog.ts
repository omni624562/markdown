import { PHONE_HIDDEN_ROWS, PhoneSettings, isPhone } from "./settings-phone.ts";
import { FOCUS_LOG_STYLES, focusLogStyleName } from "../focus-text.ts";
import {
  DEFAULTS,
  FONT_SIZE_RANGE,
  QUICK_ACTION_LIMITS,
  type QuickAction,
  type Settings,
  type SettingsStore,
  termCheckLabel,
  DUE_TIMES,
} from "../settings.ts";
import { desktop } from "../desktop.ts";
import { tokenPageUrl } from "../ado-token-page.ts";
import { PAT_LEAD, patDaysLeft, patLabel } from "../pat-expiry.ts";
import { fontStack, installedFonts } from "../fonts.ts";
import { type LangPref, langPref, langPrefs, setLangPref, t } from "../i18n.ts";
import { icon } from "./icons.ts";
import { toast } from "./toast.ts";
import { confirmReset } from "./settings-reset.ts";
import { COMMON_KINDS, isCustomKind, kindColor, kindKey } from "../work-item-colors.ts";
import { ACCENTS, DEFAULT_PALETTE, PALETTES, type PaletteId, accentColors, parseAccent } from "../palette.ts";
import { WORK_ITEMS_VAR } from "../daily-notes.ts";
import { searchWords } from "../search-words.ts";
import { markChanged } from "./settings-changed.ts";
import { type Service, type ServiceCards, serviceCards } from "./settings-services.ts";

type ThemePref = "system" | "light" | "dark";

/** 「外觀 → 配色」：明暗、配色風格與強調色（和主題一樣存在這台電腦的瀏覽器資料裡，不在設定檔）。 */
export interface LookHooks {
  theme(): ThemePref;
  setTheme(pref: ThemePref): void;
  palette(): PaletteId;
  setPalette(id: PaletteId): void;
  /** 空字串（配色預設）、預設顏色的名稱或自訂的 #rrggbb。 */
  accent(): string;
  setAccent(value: string): void;
}

/** 「檔案類型」那一頁（只有 Windows 桌面版，見 app/file-types.ts）：打開設定時重新查狀態。 */
export interface FileTypesHooks {
  desc: string;
  content: HTMLElement[];
  refresh(): void;
}

/** 桌面版提供：偵測已安裝的 AI 工具、取得手動註冊 MCP 伺服器的指令。 */
export interface AiHooks {
  available(): Promise<{ claude: string | null; codex: string | null }>;
  copyRegistration(tool: "claude" | "codex"): Promise<void>;
  /** 這台電腦有沒有 ChatGPT 桌面版（「傳給 ChatGPT」的桌面版選項，見 app/chatgpt.ts）。 */
  chatgptDesktop?(): boolean;
  /** 「Claude API 助理」那一頁的說明與內容（見 app/assistant-settings.ts）。 */
  assistant?(): { desc: string; content: HTMLElement[] } | null;
  /** 「地端模型」那一頁（只有桌面版，見 app/local-model-settings.ts）。 */
  localModel?(): { desc: string; content: HTMLElement[] } | null;
  /** 只有 Claude API 助理（Android 版）：沒有 AI 協作（Claude Code、Codex）。 */
  assistantOnly?: boolean;
}

const SELECT_OPTIONS: Partial<Record<keyof Settings, [string, string][]>> = {
  focusLogStyle: FOCUS_LOG_STYLES.map((s) => [s, s === "table" ? t("{name}（預設）", { name: focusLogStyleName(s) }) : focusLogStyleName(s)]),
  updateChannel: [
    ["stable", t("穩定版（建議）")],
    ["early", t("搶先版")],
  ],
  updateCheck: [
    ["12", t("每 12 小時")],
    ["24", t("每天（預設）")],
    ["168", t("每週")],
  ],
  backgroundCheck: [
    ["10", t("每 10 分鐘")],
    ["15", t("每 15 分鐘")],
    ["30", t("每 30 分鐘（預設）")],
    ["60", t("每小時")],
  ],
  dueNotifyAt: DUE_TIMES.map((v): [string, string] => [v, v === "09:00" ? t("{time}（預設）", { time: v }) : v]),
  previewWidth: [
    ["narrow", t("窄")],
    ["medium", t("中")],
    ["wide", t("寬（預設）")],
  ],
  itemWidth: [
    ["text", t("跟文字欄寬一樣")],
    ["wide", t("寬（預設）")],
    ["full", t("填滿視窗")],
  ],
  docFont: [
    ["sans", t("黑體（預設）")],
    ["serif", t("明體")],
    ["kai", t("楷體")],
    ["mono", t("等寬")],
    ["custom", t("自訂…")],
  ],
  uiScale: [
    ["90", "90%"],
    ["100", t("100%（預設）")],
    ["110", "110%"],
    ["125", "125%"],
    ["150", "150%"],
  ],
  imageScale: [
    ["highest", t("依縮放比例最高的螢幕（預設）")],
    ["current", t("依目前的螢幕")],
  ],
  tabStyle: [
    ["line", t("頂端一條線")],
    ["card", t("卡片（預設）")],
    ["underline", t("底線")],
  ],
  panelStyle: [
    ["spaced", t("圓角區塊、留間隔（預設）")],
    ["joined", t("相連")],
  ],
  docLineHeight: [
    ["compact", t("緊湊")],
    ["normal", t("標準")],
    ["relaxed", t("寬鬆")],
  ],
  aiTool: [
    ["claude", "Claude Code"],
    ["codex", "Codex"],
  ],
  chatgptSend: [
    ["off", t("關閉（預設）")],
    ["desktop", t("ChatGPT 桌面版")],
    ["web", t("網頁版（chatgpt.com）")],
  ],
  newDocKind: [
    ["text", t("純文字（預設）")],
    ["markdown", "Markdown"],
  ],
  diagramCurve: [
    ["rounded", t("直角轉彎（預設）")],
    ["basis", t("曲線")],
  ],
  mindmapLayout: [
    ["tree", t("左右展開（預設）")],
    ["layered", t("往下展開")],
  ],
  diagramColors: [
    ["palette", t("跟著配色（預設）")],
    ["classic", t("Mermaid 原本的顏色")],
  ],
  gitCompareLayout: [
    ["side", t("左右並排（預設）")],
    ["stacked", t("上下對照")],
  ],
  gitSyncMinutes: [
    ["5", t("每 {n} 分鐘", { n: 5 })],
    ["10", t("每 {n} 分鐘", { n: 10 })],
    ["30", t("每 {n} 分鐘", { n: 30 })],
    ["60", t("每小時")],
  ],
};
/** 設定的「GitHub」頁：GitHub 帳號（桌面版）。 */
export interface GitHubHooks {
  account(): { login: string } | null;
  login(): void;
  logout(): void;
}

/** 設定的 Azure DevOps 頁：連線、通知與工作項目類型的顏色（桌面版）。 */
export interface AdoSettingsHooks {
  account(): { name: string; url: string } | null;
  connect(url: string, pat: string): Promise<boolean>;
  disconnect(): void;
  /** 伺服器上的工作項目類型（設定類型的顏色時列出來）。 */
  kinds(): Promise<string[]>;
  /** 伺服器上的專案（選預設專案時列出來）。 */
  projects(): Promise<string[]>;
  /** 專案裡的團隊（選預設團隊時列出來）。 */
  teams(project: string): Promise<{ name: string; default: boolean }[]>;
  /** 逐項檢查權杖能做什麼。 */
  check(): Promise<{ label: string; status: "ok" | "fail" | "unknown"; detail: string }[]>;
  /** 儲存診斷資料（伺服器的實際回應，拿掉個人資料）。 */
  diagnostics(): void;
  /** 權杖的到期日（`2027-01-05`，沒填是空字串）；伺服器查不到，由使用者填。 */
  patExpiry(): string;
  /** 記下權杖的到期日（空字串是清掉），鈴鐺跟著更新。 */
  setPatExpiry(date: string): void;
  /** 用瀏覽器打開伺服器上建立權杖的網頁。 */
  openUrl(url: string): void;
}

/** 桌面版提供：目前版本與手動檢查更新。 */
export interface UpdateHooks {
  /** `label` 是版本號，`detail` 顯示在下面（例如發佈日期），`title` 是滑鼠停留時的技術資訊。 */
  version(): Promise<{ label: string; detail: string; title: string }>;
  /** 已經下載好、等重新啟動的新版本。 */
  pending(): string | null;
  /** 正在檢查更新（按鈕暫時不能按）。 */
  checking(): boolean;
  /** 正在下載的新版本與進度（百分比）；沒有在下載時是 null。 */
  downloading(): { version: string; percent: number } | null;
  /** 上一次檢查得到的更新管道：設定的、實際跟的（還沒有穩定版時是搶先版）與目前的版本。 */
  channel(): { asked: string; used: "stable" | "early"; version: string } | null;
  /** 換了更新管道：查一下那個管道目前是哪一版。 */
  probeChannel(): void;
  /** 更新狀態改變時呼叫 `fn`。 */
  onChange(fn: () => void): void;
  check(): void;
  restart(): void;
}

/** 「關於」頁的連結與說明。 */
export interface AboutHooks {
  /** 網頁版沒有更新機制時，直接顯示的版本號。 */
  version: string;
  openUrl(url: string): void;
  shortcuts(): void;
  welcome(): void;
  changelog(): void;
  /** 開 GitHub 的新問題，內文先放好版本資訊。 */
  report(): void;
}

/** 「版面」頁的左側圖示列：面板圖示的順序與顯示；釘在標題列的指令按鈕也在這裡調整。 */
export interface ActivityHooks {
  /** 面板圖示（依目前的順序）。`available` 是這台電腦、這個資料夾能不能用。 */
  panels(): { id: string; label: string; icon: string; available: boolean }[];
  command(id: string): { title: string; icon: string } | null;
  /** 執行一個指令（設定頁上的按鈕和指令面板做同一件事）。 */
  run?(id: string): void;
  /** 選一個指令釘到標題列。 */
  add(): void;
}

/** 原始碼與問題回報。 */

/** AI 區中，總開關關閉時一起停用的選項。 */
const AI_DEPENDENT: (keyof Settings)[] = ["aiTool", "mcpServer", "aiTerminal", "markExternalChanges"];

interface Field {
  key: keyof Settings;
  label: string;
  hint?: string;
  /** 只有桌面版有（網頁版用瀏覽器本身的功能）。 */
  desktopOnly?: boolean;
}

/** 一組放在同一張卡片裡的選項；`title` 顯示在卡片上方。 */
interface Group {
  title?: string;
  fields: Field[];
}

/** 「外觀」頁（另外還有配色）。 */
const LOOK_GROUPS: Group[] = [
  {
    title: t("字型"),
    fields: [
      { key: "docFont", label: t("內文字型"), hint: t("即時預覽、預覽與 PDF 使用") },
      {
        key: "docFontCustom",
        label: t("自訂內文字型"),
        hint: t("輸入或從清單挑選電腦上的字型；這個字型缺字時，用預設字型補上"),
      },
      { key: "codeFont", label: t("程式碼字型"), hint: t("原始碼檢視與程式碼區塊；留空使用內建的等寬字型") },
      { key: "editorFontSize", label: t("字級"), hint: t("也可以按 Ctrl+= 或 Ctrl+- 調整") },
    ],
  },
];

/** 「預覽與圖表」頁。 */
const PREVIEW_GROUPS: Group[] = [
  {
    title: t("公式與圖表"),
    fields: [
      { key: "math", label: t("顯示數學公式"), hint: t("$…$ 與 $$…$$，使用 KaTeX") },
      { key: "mermaid", label: t("顯示流程圖"), hint: t("```mermaid 程式碼區塊") },
      { key: "diagramCurve", label: t("流程圖的連線"), hint: t("流程圖、狀態圖這類圖的連線；圖裡自己指定的照圖裡的") },
      { key: "diagramColors", label: t("圖表的顏色"), hint: t("方塊與框線用配色的強調色；圖裡自己指定的照圖裡的") },
      { key: "mindmapLayout", label: t("心智圖的方向"), hint: t("圖裡自己指定的照圖裡的") },
    ],
  },
  {
    title: t("Office 檔案"),
    fields: [
      {
        key: "officePreview",
        label: t("用 Office 預覽"),
        hint: t("Windows 有安裝 Office 時，Word、PowerPoint 檔用 Office 的預覽顯示，版面、格式與圖表和在 Office 裡一樣；檢視時也可以按「改用內建檢視」切換。Excel 檔先用內建檢視（切分頁比較順，也可以直接修改），要看 Office 的預覽時按「改用 Office 預覽」"),
        desktopOnly: true,
      },
    ],
  },
];

/** 「隱私與安全」頁：從外面進來的內容。 */
const PRIVACY_GROUPS: Group[] = [
  {
    title: t("從外面進來的內容"),
    fields: [
      { key: "blockRemoteImages", label: t("封鎖遠端圖片"), hint: t("不載入網路上的圖片，避免別人得知你何時開啟文件") },
      {
        key: "officePreviewUnblock",
        label: t("從網路下載的檔案自動解除封鎖"),
        hint: t("工作項目的附件等從網路下載的檔案，Windows 不讓預覽；開啟後不再詢問，直接解除封鎖並用 Office 預覽。只在你信任這些檔案的來源時開啟"),
        desktopOnly: true,
      },
    ],
  },
];

/** 「版面」頁（另外還有左側圖示列）。 */
const LAYOUT_GROUPS: Group[] = [
  {
    title: t("大小與間距"),
    fields: [
      {
        key: "uiScale",
        label: t("介面大小"),
        hint: t("整個視窗一起放大或縮小（選單、側邊欄、按鈕）；文件的字級在「外觀」另外設定"),
        desktopOnly: true,
      },
      { key: "docLineHeight", label: t("行距") },
      { key: "previewWidth", label: t("文字欄寬"), hint: t("預覽與匯出的版面寬度") },
    ],
  },
  {
    title: t("工作項目與 Wiki"),
    fields: [
      { key: "itemWidth", label: t("工作項目與 Wiki 的寬度"), hint: t("在 oMarker 裡看工作項目、Wiki 頁面時的內容寬度；頁面上方的「內容寬度」按鈕也能切換") },
      {
        key: "imageScale",
        label: t("工作項目與 Wiki 的圖片大小"),
        hint: t("截圖照哪個螢幕的縮放比例顯示成截圖當時的大小。同事在 100% 的螢幕截的圖太小時，改成「依目前的螢幕」"),
        desktopOnly: true,
      },
    ],
  },
  {
    title: t("視窗與工具列"),
    fields: [
      {
        key: "tabStyle",
        label: t("分頁樣式"),
        hint: t("目前的分頁怎麼標示：頂端一條線、和內文接在一起的卡片，或底下一條線"),
      },
      {
        key: "panelStyle",
        label: t("區塊樣式"),
        hint: t("側邊欄、編輯區、右側欄連在一起，或各自是圓角的區塊、中間留一點間隔（視窗很窄時一律相連）"),
      },
      { key: "fixedToolbar", label: t("固定顯示格式工具列"), hint: t("關閉時，選取文字才會浮出格式按鈕") },
      { key: "outlineRight", label: t("大綱放在右邊"), hint: t("視窗夠寬時，大綱固定在內文右邊，目前的章節會亮起來") },
      {
        key: "viewSwitchLabels",
        label: t("檢視切換顯示文字"),
        hint: t("狀態列右邊的「原始碼／即時預覽／分割／預覽」；關閉時只顯示圖示，名稱在滑鼠提示裡"),
      },
      { key: "lineNumbers", label: t("顯示行號"), hint: t("原始碼檢視") },
    ],
  },
];

/** 指令的名稱（說明文字提到指令時用）：建立設定對話框時從指令中心取，指令改名時跟著變。 */
let commandTitle = (id: string): string => id;

/** 「編輯與輸入」頁（另外還有自動存檔）。 */
const EDIT_GROUPS: Group[] = [
  {
    title: t("新文件"),
    fields: [{ key: "newDocKind", label: t("新文件的格式"), hint: t("新增的空白文件用哪一種格式；開啟已經存在的檔案一律照它的副檔名。之後可以從右下角的格式選單改") }],
  },
  {
    title: t("輸入輔助"),
    fields: [
      { key: "autoPairBrackets", label: t("自動補上右括號與引號"), hint: t("包含全形「」『』（）《》【】") },
      { key: "autoSymbols", label: t("打字自動轉符號"), hint: t("<= 變 ≤、-> 變 →、!= 變 ≠；轉換後按 Backspace 可以還原") },
      { key: "tableAutoFormat", label: t("表格自動對齊"), hint: t("在表格中按 Tab 時，依中文字寬對齊直線") },
      {
        key: "termCheck",
        label: termCheckLabel(),
        hint: t("中國用語、常見錯字與中文裡的半形標點畫上波浪底線，滑鼠移上去就能修正"),
      },
      {
        key: "spellCheck",
        label: t("英文拼字檢查"),
        hint: t("拼錯的英文字畫上紅色波浪底線，滑鼠移上去可以換成建議的拼法或加入字典；程式碼、網址與縮寫不檢查"),
      },
    ],
  },
  {
    title: t("貼上"),
    fields: [
      { key: "smartPaste", label: t("貼上時轉成 Markdown"), hint: t("網頁、Google 文件、Word 保留標題、清單與表格；Ctrl+Shift+V 貼純文字") },
      { key: "imageCompress", label: t("壓縮貼上的大圖片"), hint: t("超過 2000 像素的圖片自動縮小，大照片改存成 JPEG") },
    ],
  },
];

/** 「每日筆記」頁（存在開啟的資料夾裡：只有桌面版）。 */
const DAILY_FIELDS: Field[] = [
  {
    key: "dailyFolder",
    label: t("放在哪個資料夾"),
    hint: t("開啟的資料夾裡的子資料夾，例如「每日筆記」或「筆記/每日」；留空就放在最上層。檔名是日期，例如 2026-11-02.md"),
  },
  {
    key: "dailyTemplate",
    label: t("範本"),
    // 提到的指令名稱從指令中心取（開設定時才算），指令改名時跟著變。
    get hint() {
      return t("建立今天的筆記時用的範本；自訂範本可以用「☰」→「{menu}」→「{command}」新增。範本裡單獨一行寫 {name}，會換成指派給你、還沒結束的工作項目（待辦清單）", {
        menu: t("編輯與工具"),
        command: commandTitle("save-as-template"),
        name: WORK_ITEMS_VAR,
      });
    },
  },
  {
    key: "focusLogStyle",
    label: t("專注紀錄的樣式"),
    hint: t("專注在一個工作項目、結束時寫進今天筆記的「專注紀錄」段落要怎麼排：表格、時間軸、勾選清單、依工作項目彙總、提示框或精簡；每次結束會依這個樣式重排整段"),
  },
];

/**
 * 設定對話框。每個選項改了立即生效、立即儲存，所以不需要「確定」按鈕。
 */
export class SettingsDialog {
  #dialog: HTMLDialogElement;
  #store: SettingsStore;

  #ai: AiHooks | null;
  #fileTypes: FileTypesHooks | null = null;
  #actions!: HTMLElement;
  /** 重新整理 Git 與 Azure DevOps 頁的帳號狀態（登入、登出、連線後）。 */
  #refreshGit = () => {};
  #page = 0;
  /** 手機版面的兩層設定（分類清單 → 那一頁）。 */
  #phone: PhoneSettings | null = null;
  /** 依搜尋文字篩選選項（空白時回到分類頁）。 */
  #filter: (query: string) => void = () => {};
  /** 每一頁的舊名稱（見 #section）。 */
  #aliases = new Map<HTMLElement, string[]>();
  /** 併進別頁的舊分類名稱 → 那一頁裡的小標題（`open()` 會捲到那裡）。 */
  #anchors = new Map<string, HTMLElement>();
  /** 「連線與 AI」的服務卡片（只有一個服務時沒有這一頁）。 */
  #cards: ServiceCards | null = null;
  /** 顯示某一頁（卡片的「設定…」、頁面上方的「‹ 連線與 AI」）。 */
  #show: (section: HTMLElement) => void = () => {};

  constructor(
    store: SettingsStore,
    lookHooks: LookHooks,
    ai: AiHooks | null = null,
    update: UpdateHooks | null = null,
    github: GitHubHooks | null = null,
    ado: AdoSettingsHooks | null = null,
    about: AboutHooks | null = null,
    activityHooks: ActivityHooks | null = null,
    fileTypes: FileTypesHooks | null = null,
  ) {
    this.#fileTypes = fileTypes;
    this.#ai = ai;
    this.#store = store;
    if (activityHooks) commandTitle = (id) => activityHooks.command(id)?.title ?? id;
    const d = document.createElement("dialog");
    d.className = "settings";
    d.setAttribute("aria-labelledby", "settings-title");
    this.#dialog = d;

    const header = document.createElement("header");
    const h = document.createElement("h2");
    h.id = "settings-title";
    h.textContent = t("設定");
    // 改了就套用、存起來，沒有「確定」這一步：右上角只放關閉（「完成」會讓人以為要按了才會存）。
    const close = document.createElement("button");
    close.type = "button";
    close.className = "btn icon-only settings-close";
    close.title = t("關閉設定");
    close.setAttribute("aria-label", t("關閉設定"));
    close.append(icon("x"));
    close.addEventListener("click", () => d.close());
    // 選項不少：可以直接搜尋（比對名稱與說明）。
    const search = document.createElement("input");
    search.type = "search";
    search.className = "settings-search";
    search.placeholder = t("搜尋設定…");
    search.setAttribute("aria-label", t("搜尋設定"));
    search.addEventListener("input", () => this.#filter(search.value));
    d.addEventListener("close", () => {
      search.value = "";
      this.#filter("");
    });
    // 手機版面：左上角「←」（在分類清單時關閉設定，在某一頁時回到分類清單）；電腦版不顯示。
    const back = document.createElement("button");
    back.type = "button";
    back.className = "btn icon-only settings-back";
    back.append(icon("arrow-left"));
    header.append(back, h, search, close);
    d.append(header);

    // 左邊是分類，右邊一次只顯示一個分類的選項。
    const layout = document.createElement("div");
    layout.className = "settings-layout";
    const nav = document.createElement("div");
    nav.className = "settings-nav";
    nav.role = "tablist";
    nav.setAttribute("aria-label", t("設定分類"));
    nav.setAttribute("aria-orientation", "vertical");
    const body = document.createElement("div");
    body.className = "settings-body";
    layout.append(nav, body);
    d.append(layout);

    // 介面語言：存在 localStorage，切換後重新載入介面（所有模組在載入時就決定好語言）。
    const langRow = this.#row("language", t("介面語言"), t("切換後會重新載入介面，開著的分頁和沒存的內容都會保留"), () => {
      const sel = document.createElement("select");
      sel.id = "setting-language";
      for (const p of langPrefs()) sel.append(new Option(p.label, p.id, false, langPref() === p.id));
      sel.addEventListener("change", () => {
        setLangPref(sel.value as LangPref);
        location.reload();
      });
      return sel;
    });
    const reset = document.createElement("button");
    reset.type = "button";
    reset.className = "btn";
    reset.append(icon("rotate-ccw"), t("恢復預設值…"));
    reset.addEventListener("click", async () => {
      if (!(await confirmReset(store.value))) return;
      store.reset();
      this.#sync();
      toast(t("已恢復預設值"), { tone: "success" });
    });
    // 分類分成四組，左邊各有一個小標題（見 #buildNav）：同一件事放在同一頁。
    const DOC = t("文件");
    const UI = t("介面");
    const SERVICE = t("服務");
    const SYSTEM = t("系統");
    const add = (section: HTMLElement, group: string, sub = false): HTMLElement => {
      section.dataset.navGroup = group;
      if (sub) section.dataset.sub = "1";
      body.append(section);
      return section;
    };

    // ── 文件 ──
    const edit = add(this.#section(t("編輯與輸入"), "pen-line", t("打字、貼上與存檔時 oMarker 幫你做的事"), [t("編輯")]), DOC);
    for (const g of EDIT_GROUPS) edit.append(...this.#group(g.title, this.#rows(g.fields)));
    edit.append(...this.#group(t("存檔"), this.#rows([{ key: "autoSave", label: t("自動存檔"), hint: t("已經存過的檔案，停止打字後自動存回磁碟") }])));

    const preview = add(this.#section(t("預覽與圖表"), "eye", t("數學公式、流程圖與 Office 檔案怎麼顯示")), DOC);
    for (const g of PREVIEW_GROUPS) preview.append(...this.#group(g.title, this.#rows(g.fields)));

    // 每日筆記存在開啟的資料夾裡：只有桌面版。
    if (desktop) add(this.#section(t("每日筆記"), "calendar", t("今天的筆記放在哪裡、用哪個範本，以及專注紀錄怎麼排")), DOC).append(...this.#group(undefined, this.#rows(DAILY_FIELDS)));

    // ── 介面 ──
    const look = add(this.#section(t("外觀"), "palette", t("配色、明暗與字型")), UI);
    look.append(...this.#paletteGroup(lookHooks, d));
    for (const g of LOOK_GROUPS) look.append(...this.#group(g.title, this.#rows(g.fields)));

    const layoutPage = add(this.#section(t("版面"), "layout-panel-left", t("介面大小、分頁樣式、行距與左側圖示列")), UI);
    for (const g of LAYOUT_GROUPS) layoutPage.append(...this.#group(g.title, this.#rows(g.fields)));
    if (activityHooks) layoutPage.append(...this.#activityGroup(activityHooks));

    // 語言與啟動：以前的「一般」只留下語言與背景執行；「檔案類型」（檔案總管按兩下用 oMarker 開啟哪些副檔名）也併進來。
    const startup = add(
      this.#section(desktop ? t("語言與啟動") : t("語言"), "languages", desktop ? t("介面語言、背景執行，以及哪些檔案用 oMarker 開啟") : undefined, [t("一般")]),
      UI,
    );
    startup.append(...this.#group(desktop ? t("語言") : undefined, [langRow]));
    // 常駐與背景檢查（桌面版）：關閉視窗後仍在系統匣檢查工作項目與新版本（app/background-checks.ts）。
    if (desktop) {
      startup.append(
        ...this.#group(
          t("背景執行"),
          this.#rows([
              {
                key: "closeToTray",
                label: t("關閉視窗時縮到系統匣"),
                hint: t("按 ✕ 不結束程式，在右下角的系統匣繼續檢查工作項目與新版本；要結束請在系統匣的圖示按右鍵選「結束」"),
              },
              {
                key: "launchAtLogin",
                label: t("開機時自動啟動"),
                hint: t("登入 Windows 時自動開啟 oMarker，縮在右下角的系統匣，在背景檢查工作項目；也可以在工作管理員的「啟動應用程式」停用"),
              },
              { key: "backgroundCheck", label: t("背景檢查間隔"), hint: t("多久檢查一次你的工作項目（新指派、有更新、到期提醒）") },
            ]),
        ),
      );
    }
    if (fileTypes) {
      const [title, card] = this.#group(t("檔案類型"), fileTypes.content);
      const hint = Object.assign(document.createElement("p"), { className: "settings-group-hint", textContent: fileTypes.desc });
      startup.append(title, hint, card);
      // 用舊的分類名稱開啟時（`open("檔案類型")`）捲到這一組。
      for (const name of [t("檔案類型"), t("預設開啟"), t("預設應用程式")]) this.#anchors.set(name, title);
    }

    // ── 服務：連線與 AI ──（各自一頁，從「連線與 AI」的卡片進去；手機版面直接列在分類清單裡）
    const services: Service[] = [];
    const LINKS = t("連線");
    const state = (key: "githubEnabled" | "adoEnabled" | "remoteEnabled" | "aiEnabled" | "claudeApiEnabled" | "localModelEnabled") => () => store.value[key];
    // 卡片上的狀態只寫開關說不了的事（帳號、還沒連線、權杖快到期）：開著或關著看開關就知道，不再重複寫「已啟用」「關閉」。
    // 整合功能的開關放在自己那一頁的最上面：關掉的功能不顯示，原生端也拒絕它的指令。
    // 切換後要重新載入介面才套用，但在設定裡不馬上載入（整個視窗會閃一下）：關閉設定時才套用（見 app/settings-ui.ts）。
    // 這一頁先照開關的樣子顯示：關掉就收起下面的設定；剛打開、內容還沒載入時說明一句，要馬上設定可以按「現在套用」。
    const enable = (section: HTMLElement, key: "githubEnabled" | "adoEnabled" | "remoteEnabled", label: string, hint: string) => {
      const [card] = this.#group(undefined, this.#rows([{ key, label, hint }]));
      card.classList.add("feature-switch");
      (section.querySelector(".settings-desc") ?? section.querySelector("h3"))!.after(card);
      // 介面載入時這項功能是不是開著（這一頁的內容那時候才建立）。
      const loaded = store.value[key];
      const note = document.createElement("p");
      note.className = "settings-note feature-note";
      const apply = document.createElement("button");
      apply.type = "button";
      apply.className = "btn btn-small";
      apply.textContent = t("現在套用");
      apply.addEventListener("click", () => d.dispatchEvent(new CustomEvent("apply-features")));
      const text = document.createElement("span");
      text.textContent = t("已經打開，關閉設定後就能使用。要馬上設定這一頁，可以現在套用（介面會重新載入一次）。");
      note.append(text, apply);
      card.after(note);
      const show = () => {
        section.classList.toggle("feature-off", !store.value[key]);
        note.hidden = !(store.value[key] && !loaded);
      };
      store.subscribe(show);
      show();
    };
    // 下載、上傳儲存庫與顯示工作項目是一次性的動作，在 ⋯ 選單、指令面板與 Git 面板：設定裡只放帳號與選項。
    const githubPage = github ? this.#githubPage(github) : null;
    const adoPage = ado ? this.#adoPage(ado) : null;
    if (desktop) {
      // 功能關掉時沒有那一頁的內容，還是留一頁放開關，才開得回來。
      // GitHub 是 Git 可以連的其中一個服務：Git 自己的設定在「Git」那一頁（一律可以用，沒有開關）。
      const hub = add(githubPage?.section ?? this.#section("GitHub", "github", t("登入後可以下載儲存庫、把資料夾上傳到 GitHub")), SERVICE, true);
      enable(hub, "githubEnabled", t("使用 GitHub"), t("關掉後不顯示登入、下載與上傳，Git 照常可以用；關閉設定後套用"));
      services.push({
        section: hub,
        group: LINKS,
        desc: t("登入後下載、上傳儲存庫"),
        toggle: this.#cardSwitch("githubEnabled"),
        enabled: state("githubEnabled"),
        status: () => {
          if (!store.value.githubEnabled) return null;
          // 卡片很窄：已登入時只寫帳號，名稱才顯示得完整一點。
          const a = github?.account();
          return a ? { text: a.login, tone: "on" } : { text: t("還沒登入"), tone: "off" };
        },
      });
      const adoSection = add(adoPage?.section ?? this.#section("Azure DevOps", "briefcase-business", t("公司自架的 Azure DevOps／TFS 或雲端版")), SERVICE, true);
      enable(adoSection, "adoEnabled", t("使用 Azure DevOps"), t("工作項目、Wiki 與儲存庫；關掉後不顯示，也不能使用，關閉設定後套用"));
      services.push({
        section: adoSection,
        group: LINKS,
        desc: t("工作項目、Wiki 與儲存庫"),
        toggle: this.#cardSwitch("adoEnabled"),
        enabled: state("adoEnabled"),
        status: () => {
          if (!store.value.adoEnabled) return null;
          const a = ado?.account();
          if (!a) return { text: t("還沒連線"), tone: "off" };
          // 權杖快到期（或已經到期）最要緊：直接顯示在卡片上。
          const days = patDaysLeft(ado!.patExpiry(), new Date());
          if (days !== null && days <= PAT_LEAD) return { text: patLabel(days), tone: "warn" };
          return { text: t("已連線 {name}", { name: hostOf(a.url) }), tone: "on" };
        },
      });
      const remote = add(this.#section(t("遠端資料夾"), "cloud", t("直接開啟、編輯 WebDAV 或 SSH 伺服器上的資料夾")), SERVICE, true);
      enable(remote, "remoteEnabled", t("使用遠端資料夾"), t("關掉後不顯示，也不能使用；關閉設定後套用"));
      // 連線是一次性的動作：這裡的按鈕和指令面板的指令做同一件事（關掉功能時不能按）。
      const connect = (id: string, command: string, label: string, hint: string) =>
        this.#row(id, label, hint, () => {
          const b = document.createElement("button");
          b.type = "button";
          b.className = "btn";
          b.dataset.needs = "remoteEnabled";
          b.append(icon("plug"), t("連線…"));
          b.addEventListener("click", () => {
            d.close();
            activityHooks?.run?.(command);
          });
          return b;
        });
      if (activityHooks?.run) {
        remote.append(
          ...this.#group(t("連線"), [
            connect("remote-webdav", "connect-webdav", "WebDAV", t("Nextcloud、NAS 這類支援 WebDAV 的伺服器")),
            connect("remote-ssh", "connect-ssh", "SSH", t("用 SSH 連到 Linux 主機上的資料夾")),
          ]),
        );
      }
      services.push({ section: remote, group: LINKS, desc: t("WebDAV、SSH"), toggle: this.#cardSwitch("remoteEnabled"), enabled: state("remoteEnabled") });
    } else {
      if (githubPage) add(githubPage.section, SERVICE, true);
      if (adoPage) add(adoPage.section, SERVICE, true);
    }
    this.#refreshGit = () => {
      githubPage?.refresh();
      adoPage?.refresh();
      this.#cards?.refresh();
      this.#hideEmptyGroups();
    };

    const full = !!this.#ai && !this.#ai.assistantOnly;
    const aiPage = add(this.#aiSection(), SERVICE, true);
    services.push({
      section: aiPage,
      group: "AI",
      desc: full ? t("在終端機用你自己登入的 Claude Code、Codex") : t("把內容傳給 ChatGPT"),
      ...(full ? { toggle: this.#cardSwitch("aiEnabled"), enabled: state("aiEnabled")} : {}),
    });
    // Claude API 助理自成一頁：和上面的 AI 協作（Claude Code、Codex）是不同的開關，只在私人電腦使用。
    const assistant = this.#ai?.assistant?.();
    if (assistant) {
      const page = add(this.#section(t("Claude API 助理"), "message-square", assistant.desc, ["Claude API"]), SERVICE, true);
      page.append(...assistant.content);
      services.push({
        section: page,
        group: "AI",
        desc: t("用你自己的 API 金鑰；只在私人電腦使用"),
        toggle: this.#cardSwitch("claudeApiEnabled"),
        enabled: state("claudeApiEnabled"),
      });
    }
    // 地端模型也自成一頁：公司內部的模型伺服器，和 Claude API 助理分開開關。
    const local = this.#ai?.localModel?.();
    if (local) {
      const page = add(this.#section(t("地端模型"), "server", local.desc), SERVICE, true);
      page.append(...local.content);
      services.push({
        section: page,
        group: "AI",
        desc: t("公司內部的模型伺服器"),
        toggle: this.#cardSwitch("localModelEnabled"),
        enabled: state("localModelEnabled"),
      });
    }
    // 兩個以上的服務才需要總覽；只有一個時（網頁版）那一頁直接列在左邊。
    if (services.length > 1) {
      const hub = this.#section(t("連線與 AI"), "plug", t("要用的打開，不用的關掉；關掉的功能不會出現在選單裡"));
      hub.dataset.navGroup = SERVICE;
      hub.dataset.hub = "1";
      // 手機版面不放總覽：各個服務直接列在分類清單裡。
      hub.classList.add("phone-hide");
      this.#cards = serviceCards(services, (section) => this.#show(section));
      hub.append(...this.#cards.content);
      services[0].section.before(hub);
      for (const s of services) {
        const up = document.createElement("button");
        up.type = "button";
        up.className = "settings-up";
        up.append(icon("chevron-left"), t("連線與 AI"));
        up.addEventListener("click", () => this.#show(hub));
        s.section.prepend(up);
      }
    } else for (const s of services) delete s.section.dataset.sub;
    // Git 是內建的、一律可以用（沒有開關），自己一頁；找的時候會往 GitHub、Azure DevOps 那邊找，所以排在「服務」的最前面。
    if (desktop) {
      const git = add(this.#gitPage(), SERVICE);
      (body.querySelector<HTMLElement>(`section[data-hub]`) ?? services[0]?.section)?.before(git);
    }
    this.#refreshGit();
    d.addEventListener("toggle", () => this.#refreshGit());

    // ── 系統 ──
    const privacy = add(this.#section(t("隱私與安全"), "shield-check", t("從外面進來的內容怎麼處理，以及留在這台電腦上的資料")), SYSTEM);
    for (const g of PRIVACY_GROUPS) privacy.append(...this.#group(g.title, this.#rows(g.fields)));
    if (desktop && activityHooks?.run) {
      privacy.append(
        ...this.#group(t("這台電腦上的資料"), [
          this.#row("clear-local-data", t("這台電腦上的資料"), t("看過的工作項目與 Wiki 頁面、同事資料、下載的附件、助理的對話；電腦要歸還或轉給別人前請先清除"), () => {
            const b = document.createElement("button");
            b.type = "button";
            b.className = "btn";
            b.append(icon("trash"), t("清除…"));
            b.addEventListener("click", () => activityHooks.run!("clear-local-data"));
            return b;
          }),
        ]),
      );
    }

    const aboutPage = add(this.#aboutSection(update, about, d), SYSTEM);
    aboutPage.append(...this.#group(t("重設"), [this.#row("reset", t("所有設定"), t("恢復成預設值；明暗、配色與版面配置不受影響"), () => reset)]));
    const { tabs, sections } = this.#buildNav(nav, body);
    this.#phone = new PhoneSettings({ dialog: d, title: h, back, search, tabs, sections, shown });

    d.addEventListener("click", (e) => {
      if (e.target === d) d.close();
    });
    document.body.append(d);
    store.subscribe(() => this.#sync());
  }

  /** 外部狀態改變（例如登入 GitHub）後更新畫面。 */
  refresh(): void {
    this.#refreshGit();
  }

  /** 開啟設定；`page` 是分類名稱（例如「AI 協作」）。 */
  open(page?: string): void {
    this.#sync();
    this.#fileTypes?.refresh();
    for (const id of ["#assistant-settings", "#local-model-settings"]) this.#dialog.querySelector(id)?.dispatchEvent(new Event("assistant-refresh"));
    this.#dialog.showModal();
    // 焦點放在目前的分類上（不要一打開就把框框畫在「完成」按鈕上）。
    this.#dialog.querySelector<HTMLElement>("[role=tab][aria-selected=true]")?.focus();
    void this.#refreshTools();
    this.#phone?.opened();
    if (page) {
      // 呼叫端可能傳中文原文或翻譯過的名稱，也可能是改名、合併前的舊名稱。
      const names = [page, t(page)];
      const tab = [...this.#dialog.querySelectorAll<HTMLButtonElement>("[role=tab]")].find((b) => {
        const section = this.#dialog.querySelector<HTMLElement>(`#${b.getAttribute("aria-controls")}`);
        return [b.querySelector(".settings-tab-name")?.textContent ?? "", ...(section ? (this.#aliases.get(section) ?? []) : [])].some((n) => names.includes(n));
      });
      // 併進別頁的舊分類（例如「檔案類型」）：開那一頁，捲到那一組。
      const anchor = names.map((n) => this.#anchors.get(n)).find(Boolean);
      const section = anchor?.closest<HTMLElement>("section") ?? (tab ? this.#dialog.querySelector<HTMLElement>(`#${tab.getAttribute("aria-controls")}`) : null);
      // 焦點跟著移到這個分類（不然焦點框還留在原本的分類上，看起來像選了兩個）。
      if (section) this.#show(section);
      if (anchor) this.reveal(anchor);
    }
  }

  /**
   * 把某一組設定捲到內容區的最上面。只捲右邊的內容區：`scrollIntoView` 會連整個對話框一起往上推，
   * 標題、搜尋欄和關閉鈕就被推出去看不到了。
   */
  reveal(target: HTMLElement): void {
    const body = target.closest<HTMLElement>(".settings-body");
    if (!body) return;
    body.scrollTop += target.getBoundingClientRect().top - body.getBoundingClientRect().top - parseFloat(getComputedStyle(body).paddingTop || "0");
  }

  /** 每個 section 成為左邊的一個分類；方向鍵上下切換。 */
  #buildNav(nav: HTMLElement, body: HTMLElement): { tabs: HTMLButtonElement[]; sections: HTMLElement[] } {
    const sections = [...body.querySelectorAll<HTMLElement>(":scope > section")];
    const hub = sections.findIndex((s) => s.dataset.hub);
    const visible = (el: HTMLElement | undefined): boolean => !!el && el.getClientRects().length > 0;
    const tabs = sections.map((section, i) => {
      const id = `settings-page-${i}`;
      section.id = id;
      section.role = "tabpanel";
      const tab = document.createElement("button");
      tab.type = "button";
      tab.role = "tab";
      tab.id = `${id}-tab`;
      tab.setAttribute("aria-controls", id);
      section.setAttribute("aria-labelledby", tab.id);
      const name = document.createElement("span");
      name.className = "settings-tab-name";
      name.textContent = section.querySelector("h3")?.textContent ?? "";
      tab.append(icon(section.dataset.icon ?? "settings"), name);
      if (section.classList.contains("phone-hide")) tab.classList.add("phone-hide");
      // 服務各自的頁從「連線與 AI」的卡片進去：左邊不列（手機版面的分類清單才列，見 styles.css）。
      if (section.dataset.sub) tab.classList.add("settings-subtab");
      tab.addEventListener("click", () => {
        show(i);
        this.#phone?.entered();
      });
      return tab;
    });
    /** 目前的分類（左邊標成選取；`data-current` 標在那一節上）。 */
    const select = (i: number) => {
      this.#page = i;
      tabs.forEach((t, j) => {
        t.setAttribute("aria-selected", String(j === i));
        t.tabIndex = j === i ? 0 : -1;
      });
      sections.forEach((s, j) => s.toggleAttribute("data-current", j === i));
      // 在某個服務的頁時，左邊標在「連線與 AI」上。
      if (hub >= 0) tabs[hub].classList.toggle("has-current", !!sections[i]?.dataset.sub);
      // 回到總覽時重畫卡片（在服務的頁改了帳號、權杖到期日）。
      if (i === hub) this.#cards?.refresh();
      // 分類排成一列（窄視窗、手機）可以左右捲：選到的那個捲進畫面裡。
      tabs[i]?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    };
    // 一次只顯示一個分類（不像 VS Code 把所有分類接成一頁）：捲到底就是這個分類的結尾。
    const show = (i: number) => {
      body.classList.remove("searching");
      sections.forEach((s, j) => (s.hidden = j !== i));
      select(i);
      body.scrollTop = 0;
    };
    this.#show = (section) => {
      const i = sections.indexOf(section);
      if (i < 0) return;
      show(i);
      this.#phone?.entered();
      (visible(tabs[i]) ? tabs[i] : tabs[hub])?.focus();
    };
    nav.addEventListener("keydown", (e) => {
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      e.preventDefault();
      // 只在左邊看得到的分類之間移動（服務各自的頁不在左邊）；目前在服務的頁時從「連線與 AI」算起。
      const list = tabs.map((_, i) => i).filter((i) => visible(tabs[i]));
      const at = list.indexOf(visible(tabs[this.#page]) ? this.#page : hub);
      const next = list[(at + (e.key === "ArrowDown" ? 1 : -1) + list.length) % list.length];
      if (next === undefined) return;
      show(next);
      tabs[next].focus();
    });
    // 分類分組：每一組第一個分類的上面放小標題。
    let group = "";
    for (const [i, tab] of tabs.entries()) {
      const g = sections[i].dataset.navGroup ?? "";
      if (g && g !== group) {
        const h = document.createElement("div");
        h.className = "settings-nav-heading";
        h.role = "presentation";
        h.textContent = g;
        nav.append(h);
      }
      group = g;
      nav.append(tab);
    }
    show(0);
    // 搜尋不到任何設定時的說明（不然右邊一片空白）。
    const none = Object.assign(document.createElement("p"), { className: "settings-none", hidden: true });
    none.setAttribute("role", "status");
    body.prepend(none);
    // 搜尋不到的列用 class 藏起來，不動 `hidden`：`hidden` 是依狀態藏的（例如還沒連線時的帳號列），清掉搜尋後要維持原樣。
    this.#filter = (query) => {
      const q = query.trim().toLowerCase();
      // 「儲存」「主題」「dark」這些常打的說法也找得到「存檔」「配色」「深色」。
      const words = searchWords(q);
      const rows = [...body.querySelectorAll<HTMLElement>(".settings-row")];
      for (const r of rows) {
        const text = (r.textContent ?? "").toLowerCase();
        r.classList.toggle("search-miss", !!q && !words.some((w) => text.includes(w)));
      }
      this.#hideEmptyGroups();
      none.hidden = !q || rows.some(shown);
      if (!none.hidden) none.textContent = t("找不到符合「{query}」的設定。試試別的說法，或清掉搜尋從左邊的分類找。", { query: query.trim() });
      if (!q) {
        nav.classList.remove("searching");
        show(this.#page);
        return;
      }
      nav.classList.add("searching");
      // 搜尋時列出所有分類裡符合的項目（分類之間畫線隔開）。
      body.classList.add("searching");
      sections.forEach((sec) => (sec.hidden = !rows.some((r) => sec.contains(r) && shown(r))));
      tabs.forEach((tab) => tab.setAttribute("aria-selected", "false"));
      body.scrollTop = 0;
    };
    return { tabs, sections };
  }

  /** 卡片裡的選項都藏起來時（還沒連線、搜尋不到），卡片連同上方的小標題一起藏起來，不留一張空卡片。 */
  #hideEmptyGroups(): void {
    for (const card of this.#dialog.querySelectorAll<HTMLElement>(".settings-group")) {
      const empty = ![...card.querySelectorAll<HTMLElement>(":scope > .settings-row")].some(shown);
      card.hidden = empty;
      const title = card.previousElementSibling;
      if (title instanceof HTMLElement && title.classList.contains("settings-group-title")) title.hidden = empty;
    }
  }

  #aiSection(): HTMLElement {
    const section = this.#section(
      t("AI 協作"),
      "sparkles",
      t("使用你自己安裝並登入的 Claude Code 或 Codex。編輯器不會儲存帳號或金鑰；AI 提出的修改一律先標示差異，由你決定是否套用。"),
    );
    // 手機版面不放：Claude Code／Codex 需要電腦版，「傳給 ChatGPT」也是電腦上的流程。
    section.classList.add("phone-hide");
    // 傳給 ChatGPT：和上面的 AI 協作無關（不用開啟），網頁版也能用。
    const chatgpt = this.#group(t("傳給 ChatGPT"), [
      this.#row(
        "chatgptSend",
        t("傳給 ChatGPT"),
        t("在「複製」旁邊多一項「傳給 ChatGPT」，把選取的文字、Wiki 頁面、工作項目等帶進 ChatGPT 的輸入框。一按下去內容就會送到 OpenAI（公司以外的服務；網頁版是放在網址裡帶過去，不是等你在 ChatGPT 按送出才送），公司資料請先確認規定允許。桌面版的方式還沒有官方保證，不能用時請改用網頁版。"),
        () => this.#control("chatgptSend"),
      ),
    ]);
    if (!this.#ai || this.#ai.assistantOnly) {
      const p = document.createElement("p");
      p.className = "settings-note";
      p.textContent = t("AI 協作（Claude Code／Codex）需要桌面版。");
      section.append(p, ...chatgpt);
      return section;
    }
    section.append(
      ...this.#group(undefined, [
        this.#row("aiEnabled", t("啟用 AI 協作"), t("開啟後可以使用終端機與 AI 快速動作"), () => this.#control("aiEnabled")),
      ]),
    );
    const permissions = this.#group(t("AI 可以做的事"), [
      this.#row("aiTool", t("AI 快速動作使用"), undefined, () => this.#control("aiTool")),
      this.#row("mcpServer", t("讀取目前的文件"), t("Claude Code／Codex 可以讀取你正在看的文件並提出修改；只接受本機連線"), () =>
        this.#control("mcpServer"),
      ),
      this.#row("aiTerminal", t("在終端機執行指令"), t("AI 要執行指令（例如 git、轉檔）時，每次都會先問你；需要開啟上一項"), () =>
        this.#control("aiTerminal"),
      ),
      this.#row("markExternalChanges", t("標示外部修改"), t("其他程式改了已開啟的檔案時，標示改了哪裡，可以逐段還原"), () =>
        this.#control("markExternalChanges"),
      ),
    ]);
    permissions[permissions.length - 1].dataset.aiGroup = "1";
    section.append(...permissions);

    const register = document.createElement("div");
    register.className = "settings-buttons";
    for (const [tool, label] of [
      ["claude", "Claude Code"],
      ["codex", "Codex"],
    ] as const) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "btn btn-small";
      b.append(icon("copy"), label);
      b.title = t("複製 {name} 的註冊指令", { name: label });
      b.setAttribute("aria-label", b.title);
      b.dataset.aiDependent = "1";
      b.addEventListener("click", async () => {
        try {
          await this.#ai!.copyRegistration(tool);
          toast(t("已複製。在終端機貼上執行一次，之後在任何地方啟動都能連到編輯器（編輯器要開著）。"), { duration: 8000 });
        } catch (e) {
          toast(t("無法取得註冊指令：{error}", { error: e instanceof Error ? e.message : String(e) }), { tone: "error" });
        }
      });
      register.append(b);
    }
    const outside = this.#group(t("在其他終端機使用"), [
      this.#row("register", t("註冊指令"), t("從編輯器的終端機啟動會自動連線；其他終端機要先執行一次註冊指令"), () => register),
    ]);
    outside[outside.length - 1].dataset.aiGroup = "1";
    section.append(...outside);

    this.#actions = document.createElement("div");
    this.#actions.className = "quick-actions";
    this.#actions.dataset.aiGroup = "1";
    const add = document.createElement("button");
    add.type = "button";
    add.className = "quick-action-add";
    add.dataset.aiDependent = "1";
    add.append(icon("plus"), t("新增動作"));
    add.addEventListener("click", () => {
      const list = [...this.#store.value.quickActions, { name: t("新動作"), prompt: t("請描述要 AI 怎麼處理選取的文字") }];
      this.#store.update({ quickActions: list });
      this.#renderActions();
      this.#actions.querySelector<HTMLInputElement>(".quick-action:last-child input")?.select();
    });
    const title = document.createElement("h4");
    title.className = "settings-group-title";
    title.textContent = t("AI 快速動作");
    const hint = document.createElement("p");
    hint.className = "settings-group-hint";
    hint.textContent = t("選取文字後按 Ctrl+J（或按右鍵）執行；提示詞會連同選取的文字一起送出。");
    section.append(title, hint, this.#actions, add, ...chatgpt);
    return section;
  }

  #renderActions(): void {
    if (!this.#actions) return;
    const save = () => {
      const rows = [...this.#actions.querySelectorAll<HTMLElement>(".quick-action")];
      const list: QuickAction[] = rows.map((r) => ({
        name: r.querySelector("input")!.value,
        prompt: r.querySelector("textarea")!.value,
      }));
      this.#store.update({ quickActions: list });
    };
    const disabled = !this.#store.value.aiEnabled;
    this.#actions.replaceChildren(
      ...this.#store.value.quickActions.map((a, i) => {
        const row = document.createElement("div");
        row.className = "quick-action";
        const name = document.createElement("input");
        name.value = a.name;
        name.maxLength = QUICK_ACTION_LIMITS.name;
        name.setAttribute("aria-label", t("第 {n} 個動作的名稱", { n: i + 1 }));
        name.placeholder = t("動作名稱");
        const prompt = document.createElement("textarea");
        prompt.value = a.prompt;
        prompt.rows = 2;
        prompt.maxLength = QUICK_ACTION_LIMITS.prompt;
        prompt.setAttribute("aria-label", t("「{name}」的提示詞", { name: a.name }));
        prompt.placeholder = t("要 AI 怎麼處理選取的文字");
        const del = document.createElement("button");
        del.type = "button";
        del.className = "quick-action-delete";
        del.title = t("刪除這個動作");
        del.setAttribute("aria-label", t("刪除「{name}」", { name: a.name }));
        del.append(icon("x"));
        del.addEventListener("click", () => {
          row.remove();
          save();
          this.#renderActions();
        });
        for (const el of [name, prompt]) el.addEventListener("change", save);
        for (const el of [name, prompt, del]) el.disabled = disabled;
        row.append(name, del, prompt);
        return row;
      }),
    );
  }

  /** 標出沒有安裝的工具。 */
  async #refreshTools(): Promise<void> {
    // 「傳給 ChatGPT」的桌面版：偵測到 ChatGPT 桌面版才能選（已經選了的照舊留著）。
    const gpt = this.#dialog.querySelector<HTMLSelectElement>("select[data-key=chatgptSend]");
    const desktopOpt = gpt && [...gpt.options].find((o) => o.value === "desktop");
    if (desktopOpt) {
      const found = !!this.#ai?.chatgptDesktop?.();
      desktopOpt.disabled = !found && gpt.value !== "desktop";
      desktopOpt.textContent = found ? t("ChatGPT 桌面版") : t("ChatGPT 桌面版（未偵測到）");
    }
    if (!this.#ai || this.#ai.assistantOnly) return;
    const sel = this.#dialog.querySelector<HTMLSelectElement>("select[data-key=aiTool]");
    try {
      const found = await this.#ai.available();
      const notInstalled = t("（未安裝）");
      for (const opt of sel?.options ?? []) {
        const ok = !!found[opt.value as "claude" | "codex"];
        opt.textContent = `${opt.value === "claude" ? "Claude Code" : "Codex"}${ok ? "" : notInstalled}`;
      }
    } catch (e) {
      console.error(e);
    }
  }

  /** 一個分類頁：標題、一句說明，左邊的分類列會用 `iconName` 的圖示。 */
  /** 「關於」頁：版本與更新、說明文件、原始碼與問題回報、授權。 */
  #aboutSection(update: UpdateHooks | null, about: AboutHooks | null, d: HTMLDialogElement): HTMLElement {
    const section = this.#section(t("更新與關於"), "info", undefined, [t("關於")]);
    const hero = document.createElement("div");
    hero.className = "settings-about";
    const logo = document.createElement("img");
    logo.src = "favicon.svg";
    logo.alt = "";
    const name = document.createElement("div");
    const title = Object.assign(document.createElement("strong"), { textContent: "oMarker" });
    const tagline = Object.assign(document.createElement("p"), {
      // 手機版、網頁版沒有 Git、Azure DevOps（只有桌面版有原生端），只寫做得到的事。
      textContent: desktop ? t("給中文寫作與團隊協作的 Markdown 編輯器：專案、Git、Azure DevOps 與 AI") : t("給中文寫作的 Markdown 編輯器：筆記、文件與 AI"),
    });
    name.append(title);
    // 版本號只寫一次：有更新功能時寫在下面「更新」的第一列（旁邊是發佈日期與「檢查更新」），否則寫在名稱下面。
    if (!update && about) name.append(Object.assign(document.createElement("span"), { textContent: t("版本 {version}", { version: about.version }) }));
    name.append(tagline);
    hero.append(logo, name);
    section.append(hero);

    if (update) {
      const checkBtn = document.createElement("button");
      checkBtn.type = "button";
      checkBtn.className = "btn";
      checkBtn.addEventListener("click", () => (update.pending() ? update.restart() : update.check()));
      const versionRow = this.#row("version", t("版本"), t("讀取中…"), () => {
        const box = document.createElement("div");
        box.className = "settings-buttons";
        checkBtn.id = "setting-check-update";
        box.append(checkBtn);
        return box;
      });
      const label = versionRow.querySelector("label")!;
      const hint = versionRow.querySelector("small")!;
      // 下載中：說明下面一條細的進度條（和狀態列的百分比同步）。
      const bar = document.createElement("div");
      bar.className = "settings-progress";
      bar.setAttribute("role", "progressbar");
      bar.setAttribute("aria-label", t("下載進度"));
      bar.hidden = true;
      const fill = document.createElement("i");
      bar.append(fill);
      hint.after(bar);
      // 新版已經下載好時，版本列直接說明，按鈕改成「重新啟動並更新」。
      const refresh = async () => {
        const v = await update.version();
        const pending = update.pending();
        const down = pending ? null : update.downloading();
        label.textContent = t("版本 {version}", { version: v.label });
        label.title = v.title;
        hint.textContent = pending
          ? t("{version} 已下載完成，重新啟動即可更新（未存檔的內容會保留）", { version: pending })
          : down
            ? t("正在下載 {version}（{percent}%）", down)
            : v.detail;
        hint.classList.toggle("settings-ready", !!pending);
        bar.hidden = !down;
        fill.style.width = `${down?.percent ?? 0}%`;
        bar.setAttribute("aria-valuenow", String(down?.percent ?? 0));
        // 下載中、檢查中：按鈕暫時不能按（下載完才換成「重新啟動並更新」）。
        const checking = !pending && !down && update.checking();
        checkBtn.textContent = pending ? t("重新啟動並更新") : down ? t("下載中…") : checking ? t("檢查中…") : t("檢查更新");
        checkBtn.disabled = checking || !!down;
        checkBtn.classList.toggle("btn-primary", !!pending);
      };
      d.addEventListener("toggle", () => {
        if (d.open) void refresh();
      });
      update.onChange(() => {
        if (d.open) void refresh();
      });
      // 更新管道：說明跟著選的管道換，並說出那個管道目前是哪一版；還沒有穩定版時講清楚暫時跟搶先版。
      const channelRow = this.#row("updateChannel", t("更新管道"), " ", () => this.#control("updateChannel"));
      const channelHint = channelRow.querySelector("small")!;
      const channelText = () => {
        const asked = this.#store.value.updateChannel;
        const stable = asked !== "early";
        const info = update.channel();
        const known = info && info.asked === asked ? info : null;
        if (stable && known?.used === "early")
          return t("穩定版：確認沒問題後才更新。目前還沒有穩定版，暫時跟著搶先版更新");
        if (stable)
          return known
            ? t("穩定版：確認沒問題後才更新，不會每次修改都通知你。目前的穩定版是 {version}", { version: known.version })
            : t("穩定版：確認沒問題後才更新，不會每次修改都通知你");
        return known
          ? t("搶先版：每次修改後就更新，比較快拿到新功能，也比較可能有問題。目前的搶先版是 {version}", { version: known.version })
          : t("搶先版：每次修改後就更新，比較快拿到新功能，也比較可能有問題");
      };
      channelHint.textContent = channelText();
      update.onChange(() => (channelHint.textContent = channelText()));
      this.#store.subscribe((_, changed) => {
        if (!changed.includes("updateChannel")) return;
        channelHint.textContent = channelText();
        update.probeChannel();
      });
      section.append(
        ...this.#group(t("更新"), [
          versionRow,
          this.#row("autoUpdate", t("自動檢查更新"), t("有新版本就通知你，下載前會先詢問"), () => this.#control("autoUpdate")),
          this.#row("updateCheck", t("多久檢查一次新版本"), t("新版本不急，預設每天檢查一次"), () => this.#control("updateCheck")),
          channelRow,
        ]),
      );
    }
    if (about) {
      const button = (id: string, text: string, iconName: string, run: () => void) => () => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "btn";
        b.id = `setting-${id}`;
        b.append(icon(iconName), text);
        b.addEventListener("click", () => {
          d.close();
          run();
        });
        return b;
      };
      const link = (id: string, text: string, open: () => void) => () => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "btn";
        b.id = `setting-${id}`;
        b.append(icon("external-link"), text);
        b.addEventListener("click", open);
        return b;
      };
      section.append(
        ...this.#group(t("說明"), [
          this.#row("shortcuts", t("快速鍵"), t("查看所有快速鍵，也可以換成你習慣的按法"), button("shortcuts", t("開啟"), "keyboard", about.shortcuts)),
          this.#row("welcome", t("3 分鐘認識 oMarker"), t("介紹主要功能的範例文件，可以直接修改"), button("welcome", t("開啟"), "book-open-text", about.welcome)),
          this.#row("changelog", t("更新紀錄"), t("每一版改了什麼"), button("changelog", t("開啟"), "scroll-text", about.changelog)),
        ]),
        ...this.#group(t("意見回饋"), [
          this.#row("report", t("回報問題或建議"), t("在 GitHub 上留言（公開的頁面），會自動附上版本資訊"), link("report", t("回報"), () => about.report())),
        ]),
      );
    }
    return section;
  }

  /** 左側圖示列：可以上下移動、隱藏面板圖示；釘在標題列的指令按鈕可以新增、移除、調整順序。 */
  /** 外觀 → 配色：配色風格（附小縮圖的卡片）、強調色、明暗。挑了馬上套用。 */
  #paletteGroup(look: LookHooks, d: HTMLDialogElement): HTMLElement[] {
    // ---- 配色風格：每張卡片的縮圖用那個配色自己的顏色畫（data-palette，見 palettes.css）。
    const cards = document.createElement("div");
    cards.className = "palette-cards";
    cards.role = "radiogroup";
    cards.id = "setting-palette";
    cards.setAttribute("aria-label", t("配色風格"));
    const part = (cls: string, ...children: HTMLElement[]) => {
      const el = document.createElement("span");
      el.className = cls;
      el.append(...children);
      return el;
    };
    const cardEls = PALETTES.map((p) => {
      const b = document.createElement("button");
      b.type = "button";
      b.role = "radio";
      b.className = "palette-card";
      b.dataset.id = p.id;
      b.title = p.hint;
      const thumb = part(
        "palette-thumb",
        part("pt-top", part("pt-tab"), part("pt-dot")),
        part("pt-side"),
        part("pt-body", part("pt-line pt-heading"), part("pt-line"), part("pt-line pt-short"), part("pt-button")),
      );
      thumb.dataset.palette = p.id;
      thumb.setAttribute("aria-hidden", "true");
      const name = part("palette-card-name");
      name.textContent = p.label;
      const hint = part("palette-card-hint");
      hint.textContent = p.hint;
      b.append(thumb, name, hint);
      b.addEventListener("click", () => {
        look.setPalette(p.id);
        render();
      });
      return b;
    });
    cards.append(...cardEls);
    // 方向鍵在卡片間移動並直接套用（和其他單選按鈕一樣）。
    cards.addEventListener("keydown", (e) => {
      const keys: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
      const step = keys[e.key];
      if (!step) return;
      e.preventDefault();
      const i = cardEls.indexOf(document.activeElement as HTMLButtonElement);
      const next = cardEls[(Math.max(i, 0) + step + cardEls.length) % cardEls.length];
      next.click();
      next.focus();
    });
    const paletteRow = this.#row("palette", t("配色風格"), t("介面的底色、邊框與強調色；選了馬上套用"), () => cards);
    paletteRow.classList.add("settings-row-block");

    // ---- 強調色：配色預設＋七種顏色＋自訂。
    const swatches = document.createElement("div");
    swatches.className = "accent-swatches";
    swatches.role = "radiogroup";
    swatches.id = "setting-accent";
    swatches.setAttribute("aria-label", t("強調色"));
    const swatch = (value: string, label: string, color: string | null) => {
      const b = document.createElement("button");
      b.type = "button";
      b.role = "radio";
      b.className = "accent-swatch";
      b.dataset.value = value;
      b.title = label;
      b.setAttribute("aria-label", label);
      if (color) b.style.setProperty("--swatch", color);
      b.addEventListener("click", () => {
        look.setAccent(value);
        render();
      });
      return b;
    };
    // 「配色預設」：用目前配色風格自己的強調色（顏色跟著風格改）。
    const auto = swatch("", t("配色預設"), null);
    auto.classList.add("accent-auto");
    const autoDot = document.createElement("span");
    autoDot.className = "accent-auto-dot";
    auto.append(autoDot, t("配色預設"));
    const presets = ACCENTS.map((a) => swatch(a.id, a.label, `light-dark(${a.light}, ${a.dark})`));
    // 自訂：瀏覽器的顏色選擇器。太淺或太深時自動調整，按鈕上的字也自動選白色或深色。
    const custom = document.createElement("label");
    custom.className = "accent-swatch accent-custom";
    custom.title = t("自訂顏色…");
    const picker = document.createElement("input");
    picker.type = "color";
    picker.setAttribute("aria-label", t("自訂顏色…"));
    picker.addEventListener("input", () => {
      look.setAccent(parseAccent(picker.value));
      render();
    });
    custom.append(picker, icon("pipette"));
    swatches.append(auto, ...presets, custom);
    const accentRow = this.#row("accent", t("強調色"), t("按鈕、連結、選取範圍、目前的分頁與焦點框；自訂顏色時，按鈕上的字會自動選看得清楚的顏色"), () => swatches);

    // ---- 明暗：和 ⋯ →「外觀」同一份狀態。
    const themeSelect = document.createElement("select");
    themeSelect.id = "setting-theme";
    for (const [v, l] of [
      ["system", t("跟隨系統")],
      ["light", t("淺色")],
      ["dark", t("深色")],
    ] as const) {
      themeSelect.append(new Option(l, v));
    }
    themeSelect.addEventListener("change", () => {
      look.setTheme(themeSelect.value as ThemePref);
      render();
    });
    const themeRow = this.#row("theme", t("明暗"), t("跟隨系統、淺色或深色；也可以在 ☰ →「外觀」切換"), () => themeSelect);
    const themeHint = themeRow.querySelector("small")!;

    // ---- 一鍵還原：森林綠、配色預設的強調色（明暗不變）。
    const resetBtn = document.createElement("button");
    resetBtn.type = "button";
    resetBtn.className = "btn";
    resetBtn.append(icon("rotate-ccw"), t("恢復預設"));
    resetBtn.addEventListener("click", () => {
      look.setPalette(DEFAULT_PALETTE);
      look.setAccent("");
      render();
    });
    const resetRow = this.#row("palette-reset", t("恢復預設配色"), t("森林綠、配色預設的強調色"), () => resetBtn);

    const render = () => {
      const current = look.palette();
      const info = PALETTES.find((p) => p.id === current);
      for (const b of cardEls) {
        const on = b.dataset.id === current;
        b.setAttribute("aria-checked", String(on));
        b.tabIndex = on ? 0 : -1;
      }
      // 圓點用目前配色自己的強調色（不受自訂強調色影響）。
      autoDot.dataset.palette = current;
      const accent = look.accent();
      const isCustom = accent.startsWith("#");
      for (const b of [auto, ...presets]) {
        const on = b.dataset.value === accent;
        b.setAttribute("aria-checked", String(on));
        b.tabIndex = on || (isCustom && b === auto) ? 0 : -1;
      }
      custom.classList.toggle("checked", isCustom);
      custom.style.setProperty("--swatch", isCustom ? accentColors(accent)!.light : "transparent");
      if (isCustom && picker.value !== accent) picker.value = accent;
      // 夜森林固定是深色：明暗的選項沒有作用，先停用並說明。
      themeSelect.value = look.theme();
      themeSelect.disabled = !!info?.darkOnly;
      themeHint.textContent = info?.darkOnly
        ? t("「{name}」固定是深色；換成其他配色後，這個選項才有作用", { name: info.label })
        : t("跟隨系統、淺色或深色；也可以在 ☰ →「外觀」切換");
      resetBtn.disabled = current === DEFAULT_PALETTE && !accent;
    };
    render();
    // 從 ⋯ 選單或指令面板換了配色、明暗：打開設定時更新。
    d.addEventListener("toggle", render);
    return this.#group(t("配色"), [paletteRow, accentRow, themeRow, resetRow]);
  }

  #activityGroup(h: ActivityHooks): HTMLElement[] {
    const list = document.createElement("div");
    list.className = "activity-settings";
    const button = (label: string, iconName: string, run: () => void, disabled = false) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "btn icon-only";
      b.title = label;
      b.setAttribute("aria-label", label);
      b.disabled = disabled;
      b.append(icon(iconName));
      b.addEventListener("click", run);
      return b;
    };
    const move = <T,>(arr: T[], i: number, d: number): T[] => {
      const out = [...arr];
      const [x] = out.splice(i, 1);
      out.splice(i + d, 0, x);
      return out;
    };
    const render = () => {
      const v = this.#store.value;
      const panels = h.panels();
      const rows: HTMLElement[] = [];
      panels.forEach((p, i) => {
        const row = document.createElement("div");
        row.className = "activity-setting";
        const shown = !v.activityHidden.includes(p.id);
        const check = document.createElement("input");
        check.type = "checkbox";
        check.checked = shown;
        check.setAttribute("aria-label", t("顯示「{name}」", { name: p.label }));
        check.addEventListener("change", () =>
          this.#store.update({
            activityHidden: check.checked ? v.activityHidden.filter((x) => x !== p.id) : [...v.activityHidden, p.id],
          }),
        );
        const name = document.createElement("span");
        name.className = "activity-setting-name";
        name.textContent = p.available ? p.label : t("{name}（目前用不到）", { name: p.label });
        const ids = panels.map((x) => x.id);
        row.append(
          icon(p.icon),
          name,
          button(t("往上移"), "arrow-up", () => this.#store.update({ activityOrder: move(ids, i, -1) }), i === 0),
          button(t("往下移"), "arrow-down", () => this.#store.update({ activityOrder: move(ids, i, 1) }), i === panels.length - 1),
          check,
        );
        rows.push(row);
      });
      // 舊版釘上去、後來拿掉的指令不列出來；調整順序或移除時一併清掉。
      const cmds = v.activityCommands.filter((id) => h.command(id));
      if (cmds.length) {
        const sep = document.createElement("p");
        sep.className = "activity-setting-sep";
        sep.textContent = t("標題列上釘選的按鈕");
        rows.push(sep);
      }
      cmds.forEach((id, i) => {
        const c = h.command(id);
        const row = document.createElement("div");
        row.className = "activity-setting";
        const name = document.createElement("span");
        name.className = "activity-setting-name";
        name.textContent = c?.title ?? id;
        row.append(
          icon(c?.icon ?? "command"),
          name,
          button(t("往上移"), "arrow-up", () => this.#store.update({ activityCommands: move(cmds, i, -1) }), i === 0),
          button(t("往下移"), "arrow-down", () => this.#store.update({ activityCommands: move(cmds, i, 1) }), i === cmds.length - 1),
          button(t("取消釘選"), "x", () => this.#store.update({ activityCommands: cmds.filter((x) => x !== id) })),
        );
        rows.push(row);
      });
      const actions = document.createElement("div");
      actions.className = "activity-setting-actions";
      const add = document.createElement("button");
      add.type = "button";
      add.className = "btn";
      add.append(icon("plus"), t("新增按鈕…"));
      add.addEventListener("click", () => h.add());
      const reset = document.createElement("button");
      reset.type = "button";
      reset.className = "btn";
      reset.append(icon("rotate-ccw"), t("恢復預設"));
      reset.addEventListener("click", () =>
        this.#store.update({
          activityOrder: [],
          activityHidden: [...DEFAULTS.activityHidden],
          activityCommands: [...DEFAULTS.activityCommands],
        }),
      );
      actions.append(add, reset);
      list.replaceChildren(...rows, actions);
    };
    render();
    this.#store.subscribe((_, changed) => {
      if (changed.some((k) => k.startsWith("activity"))) render();
    });
    const hint = this.#row(
      "activity",
      t("圖示與順序"),
      t("勾選要顯示的圖示、調整順序；在圖示列上按右鍵或直接拖曳圖示也可以調整。常用的指令（例如 Git 歷史）可以釘到標題列（「☰」的右邊）。"),
      () => list,
    );
    hint.classList.add("settings-row-block");
    return this.#group(t("左側圖示列"), [hint]);
  }

  /** `aliases`：舊的分類名稱，`open()` 用它們也找得到這一頁（例如「Git 與 GitHub」現在是「Git」）。 */
  #section(title: string, iconName: string, desc?: string, aliases: string[] = []): HTMLElement {
    const s = document.createElement("section");
    s.dataset.icon = iconName;
    this.#aliases.set(s, aliases);
    const h = document.createElement("h3");
    h.textContent = title;
    s.append(h);
    if (desc) s.append(Object.assign(document.createElement("p"), { className: "settings-desc", textContent: desc }));
    return s;
  }

  /** 一組選項：卡片上方是小標題，卡片裡的選項用細線分隔。 */
  #group(title: string | undefined, rows: HTMLElement[]): HTMLElement[] {
    const card = document.createElement("div");
    card.className = "settings-group";
    card.append(...rows);
    if (!title) return [card];
    const h = document.createElement("h4");
    h.className = "settings-group-title";
    h.textContent = title;
    return [h, card];
  }

  /** 「連線與 AI」卡片上的開關：和那一頁最上面的開關是同一個設定（`#sync` 一起更新）。 */
  #cardSwitch(key: keyof Settings): HTMLInputElement {
    const input = document.createElement("input");
    input.type = "checkbox";
    input.role = "switch";
    input.className = "switch";
    input.dataset.cardKey = key;
    input.addEventListener("change", () => this.#store.update({ [key]: input.checked }));
    return input;
  }

  #rows(fields: Field[]): HTMLElement[] {
    return fields
      .filter((f) => !f.desktopOnly || desktop)
      .map((f) => this.#row(f.key, f.label, f.hint, () => this.#control(f.key)));
  }

  #row(id: string, label: string, hint: string | undefined, control: () => HTMLElement): HTMLElement {
    const row = document.createElement("div");
    row.className = "settings-row";
    if (PHONE_HIDDEN_ROWS.has(id)) row.classList.add("phone-hide");
    const text = document.createElement("div");
    const l = document.createElement("label");
    l.htmlFor = `setting-${id}`;
    l.textContent = label;
    text.append(l);
    if (hint) {
      const h = document.createElement("small");
      h.textContent = hint;
      text.append(h);
    }
    const c = control();
    if (!c.id) c.id = `setting-${id}`;
    row.append(text, c);
    return row;
  }

  #control(key: keyof Settings): HTMLElement {
    const value = this.#store.value[key];
    if (typeof value === "boolean") {
      const input = document.createElement("input");
      input.type = "checkbox";
      input.role = "switch";
      input.className = "switch";
      input.dataset.key = key;
      input.addEventListener("change", () => this.#store.update({ [key]: input.checked }));
      return input;
    }
    if (key === "docFontCustom" || key === "codeFont") return this.#fontInput(key);
    if (key === "dailyFolder") return this.#textInput(key, t("每日筆記"));
    if (key === "dailyTemplate") {
      // 選項（內建與自訂的範本）在 #sync 時依目前的範本重建。
      const sel = document.createElement("select");
      sel.dataset.key = key;
      sel.addEventListener("change", () => this.#store.update({ dailyTemplate: sel.value }));
      return sel;
    }
    if (key === "editorFontSize") {
      const input = document.createElement("input");
      input.type = "number";
      input.min = String(FONT_SIZE_RANGE.min);
      input.max = String(FONT_SIZE_RANGE.max);
      input.step = "1";
      input.dataset.key = key;
      input.addEventListener("change", () => this.#store.update({ editorFontSize: Number(input.value) }));
      return input;
    }
    const sel = document.createElement("select");
    sel.dataset.key = key;
    for (const [v, l] of SELECT_OPTIONS[key] ?? []) sel.append(new Option(l, v));
    sel.addEventListener("change", () =>
      this.#store.update({ [key]: key === "gitSyncMinutes" ? Number(sel.value) : sel.value }),
    );
    return sel;
  }

  /** 「Git」頁：自動同步與比較的方式。Git 是內建的，一律可以用，所以這一頁沒有開關，排在「服務」裡、「連線與 AI」上面。 */
  #gitPage(): HTMLElement {
    const section = this.#section(
      "Git",
      "git-branch",
      t("自動同步與比較的方式；GitHub、Azure DevOps 與其他 Git 伺服器的儲存庫都適用。Git 已經內建，不需要另外安裝"),
      [t("Git 與 GitHub")],
    );
    section.append(
      ...this.#group(t("自動同步"), [
        this.#row("gitAutoSync", t("自動同步"), t("定時提交、拉取、推送；兩邊改到同一個地方時會暫停，不會蓋掉任何內容"), () =>
          this.#control("gitAutoSync"),
        ),
        this.#row("gitSyncMinutes", t("同步頻率"), undefined, () => this.#control("gitSyncMinutes")),
      ]),
      ...this.#group(t("看改了哪些地方"), [
        this.#row(
          "gitCompareLayout",
          t("比較的方式"),
          t("原始碼控制的變更清單、提交歷史與版本紀錄的比較：上下對照是在文件裡標出原本和現在；左右並排是左邊舊的、右邊現在"),
          () => this.#control("gitCompareLayout"),
        ),
      ]),
    );
    return section;
  }

  /** 「GitHub」頁：帳號（開關由呼叫端放在最上面）。 */
  #githubPage(github: GitHubHooks): { section: HTMLElement; refresh(): void } {
    const section = this.#section("GitHub", "github", t("登入後可以下載儲存庫、把資料夾上傳到 GitHub"));
    const accountBtn = document.createElement("button");
    accountBtn.type = "button";
    accountBtn.id = "setting-github";
    // 登入過期（權杖被撤銷）時不用先登出：直接重新登入就會換成新的權杖。
    const reloginBtn = document.createElement("button");
    reloginBtn.type = "button";
    reloginBtn.className = "btn";
    reloginBtn.textContent = t("重新登入");
    reloginBtn.addEventListener("click", () => github.login());
    const accountRow = this.#row("github", t("GitHub 帳號"), t("讀取中…"), () => {
      const box = document.createElement("span");
      box.className = "setting-buttons";
      box.id = "setting-github-buttons";
      box.append(reloginBtn, accountBtn);
      return box;
    });
    const accountHint = accountRow.querySelector("small")!;
    accountBtn.addEventListener("click", () => (github.account() ? github.logout() : github.login()));
    section.append(...this.#group(t("帳號"), [accountRow]));
    const refresh = () => {
      const a = github.account();
      accountHint.textContent = a ? t("已登入：{name}", { name: a.login }) : t("登入後就能把資料夾同步到 GitHub，在其他電腦也能下載");
      accountBtn.className = a ? "btn" : "btn btn-primary";
      accountBtn.textContent = a ? t("登出") : t("用 GitHub 登入");
      reloginBtn.hidden = !a;
    };
    return { section, refresh };
  }

  /** Azure DevOps 頁：沒連線時輸入網址與權杖；連線後顯示帳號、權限檢查、通知與工作項目類型的顏色。 */
  #adoPage(ado: AdoSettingsHooks): { section: HTMLElement; refresh(): void } {
    // 分類名稱只寫「Azure DevOps」（寫成「Azure DevOps／TFS」在左邊排不下一行）；連線的說明寫「Azure DevOps／TFS」，用 TFS 的人也認得出來。
    const section = this.#section(
      "Azure DevOps",
      "briefcase-business",
      t("公司自架的 Azure DevOps／TFS 或雲端版：連線、通知與工作項目類型的顏色"),
      ["Azure DevOps／TFS", "Azure DevOps/TFS"], // i18n-ignore：舊的分類名稱（以前的呼叫端用它開啟這一頁）
    );
    const input = (id: string, type: string, placeholder: string) => {
      const el = document.createElement("input");
      el.type = type;
      el.id = `setting-${id}`;
      el.className = "font-input ado-input";
      el.placeholder = placeholder;
      el.spellcheck = false;
      el.autocomplete = "off";
      return el;
    };
    const url = input("ado-url", "url", t("https://tfs.公司.com/tfs/DefaultCollection"));
    const pat = input("ado-pat", "password", t("貼上權杖"));
    const urlRow = this.#row("ado-url", t("伺服器網址"), t("集合或組織的網址；貼上專案或儲存庫的網址也可以"), () => url);
    // 「建立權杖」：用瀏覽器打開這台伺服器建立權杖的網頁；還看不出是哪個集合時按了就去填網址。
    const tokenBtn = document.createElement("button");
    tokenBtn.type = "button";
    tokenBtn.className = "btn";
    tokenBtn.id = "setting-ado-token-page";
    tokenBtn.append(icon("external-link"), t("建立權杖"));
    const tokenPage = () => tokenPageUrl(url.value, ado.account()?.url);
    const paintToken = () => {
      const page = tokenPage();
      tokenBtn.setAttribute("aria-disabled", String(!page));
      tokenBtn.title = page ? t("用瀏覽器打開 {url}", { url: page }) : t("先在上面填伺服器網址（要有集合或組織的名稱）");
    };
    tokenBtn.addEventListener("click", () => {
      const page = tokenPage();
      if (page) {
        ado.openUrl(page);
        pat.focus();
      } else url.focus();
    });
    url.addEventListener("input", paintToken);
    const patRow = this.#row(
      "ado-pat",
      t("個人存取權杖（PAT）"),
      t("按「建立權杖」在 Azure DevOps 網頁上建立，權限勾選 Code、Work Items 與 Wiki（都選 Read & write），再把權杖貼回來"),
      () => {
        const box = document.createElement("span");
        box.className = "setting-buttons ado-pat-box";
        box.id = "setting-ado-pat-box";
        box.append(pat, tokenBtn);
        return box;
      },
    );
    // 權杖的到期日（app/pat-reminder.ts）：伺服器不讓權杖查自己的到期日，由使用者填。已連線時改了馬上記下；
    // 輸入新的權杖時先清空，連線成功才記下（沒填就清掉舊的日期）。
    const expiry = input("ado-pat-expiry", "date", "");
    expiry.addEventListener("change", () => {
      if (ado.account() && !editing) {
        ado.setPatExpiry(expiry.value);
        refresh();
      }
    });
    const expiryRow = this.#row(
      "ado-pat-expiry",
      t("權杖到期日"),
      t("建立權杖時網頁上有寫（可以不填）；填了之後，到期前 7 天起每天在鈴鐺提醒你更新權杖，也跳出 Windows 通知"),
      () => expiry,
    );
    const expiryHint = expiryRow.querySelector("small")!;
    const expiryBase = expiryHint.textContent ?? "";
    // 已連線時：權杖過期或要換帳號，不用先中斷連線，直接輸入新的權杖。
    let editing = false;
    const connectBtn = document.createElement("button");
    connectBtn.type = "button";
    connectBtn.id = "setting-ado-connect";
    const renewBtn = document.createElement("button");
    renewBtn.type = "button";
    renewBtn.className = "btn";
    renewBtn.id = "setting-ado-renew";
    renewBtn.addEventListener("click", () => {
      editing = !editing;
      if (editing) url.value = ado.account()?.url ?? url.value;
      pat.value = "";
      expiry.value = editing ? "" : ado.patExpiry();
      refresh();
      if (editing) pat.focus();
    });
    const statusRow = this.#row("ado-connect", t("連線"), t("讀取中…"), () => {
      const box = document.createElement("span");
      box.className = "setting-buttons";
      box.id = "setting-ado-buttons";
      box.append(renewBtn, connectBtn);
      return box;
    });
    const hint = statusRow.querySelector("small")!;
    const label = statusRow.querySelector("label")!;
    const connect = async () => {
      connectBtn.disabled = true;
      const ok = await ado.connect(url.value, pat.value);
      connectBtn.disabled = false;
      if (ok) {
        pat.value = "";
        editing = false;
        ado.setPatExpiry(expiry.value);
      }
      refresh();
    };
    connectBtn.addEventListener("click", () => {
      if (ado.account() && !editing) ado.disconnect();
      else void connect();
    });
    pat.addEventListener("keydown", (e) => {
      if (e.key === "Enter") void connect();
    });
    const notifyRow = this.#row(
      "adoNotify",
      t("新指派或有更新時通知"),
      t("有新的工作項目指派給你、或你的工作項目被別人改了，列在標題列的鈴鐺裡；oMarker 在背景、縮小或在系統匣時也跳出 Windows 通知，點一下就開啟它"),
      () => this.#control("adoNotify"),
    );
    // 目標日期的提醒（app/notifications.ts）：關掉時「每天幾點之後提醒」用不到，一起藏起來。
    const dueRow = this.#row(
      "dueNotify",
      t("目標日期到了提醒我"),
      t("指派給你、還沒結束的工作項目，目標日期（Target Date）當天提醒；已過期的每天提醒一次。列在標題列的鈴鐺裡，也跳出 Windows 通知（好幾個合成一則）"),
      () => this.#control("dueNotify"),
    );
    const dueAtRow = this.#row("dueNotifyAt", t("每天幾點之後提醒"), t("過了這個時間才發當天的提醒；oMarker 比較晚才開的話，開了之後第一次檢查時發"), () => this.#control("dueNotifyAt"));
    // Windows 通知與工作列跳躍清單（desktop/src/notify.rs、jump_list.rs）：分享螢幕時不想讓標題被看到。
    const jumpRow = this.#row(
      "jumpListTitles",
      t("通知與工作列清單顯示標題"),
      t("Windows 通知、在工作列圖示上按右鍵的「通知」清單（最多 5 則）寫出工作項目的標題；關掉只寫類型、編號與有幾則，適合簡報或分享螢幕時"),
      () => this.#control("jumpListTitles"),
    );
    const viewNamesRow = this.#row(
      "viewShortcutNames",
      t("標題列上的篩選捷徑：正在看的那一組顯示完整名稱"),
      t("關閉時每一組都只顯示名稱第一個字的彩色方塊，正在看的那一組加上外框；開啟後，正在看的那一組換成寫著名稱的標籤，其他的還是方塊"),
      () => this.#control("viewShortcutNames"),
    );
    // 權限檢查：逐項列出權杖能做什麼，缺的告訴使用者怎麼補。
    const results = document.createElement("ul");
    results.className = "ado-check-list";
    results.hidden = true;
    // 這個按鈕的結果顯示在設定裡，不能像其他動作一樣先關掉設定。
    const checkBtn = document.createElement("button");
    checkBtn.type = "button";
    checkBtn.className = "btn";
    checkBtn.id = "setting-ado-check";
    checkBtn.textContent = t("檢查");
    checkBtn.addEventListener("click", () => {
      checkBtn.disabled = true;
      results.hidden = false;
      results.replaceChildren(Object.assign(document.createElement("li"), { textContent: t("檢查中…") }));
      void ado
        .check()
        .then((list) => {
          const icons = { ok: "check", fail: "x", unknown: "circle-help" } as const;
          results.replaceChildren(
            ...list.map((c) => {
              const li = document.createElement("li");
              li.className = `ado-check-${c.status}`;
              const name = document.createElement("strong");
              name.textContent = c.label;
              const detail = document.createElement("span");
              detail.textContent = c.detail;
              li.append(icon(icons[c.status]), name, detail);
              return li;
            }),
          );
          if (list.some((c) => c.status === "fail")) {
            const tip = document.createElement("li");
            tip.className = "ado-check-tip";
            tip.textContent = t("缺少的權限：在 Azure DevOps 網頁上編輯這個權杖，勾選需要的項目，再按上面的「更新權杖」貼上（權杖內容不變時不用重貼）。");
            const page = tokenPageUrl(ado.account()?.url ?? "", ado.account()?.url);
            if (page) {
              const b = document.createElement("button");
              b.type = "button";
              b.className = "btn btn-small";
              b.append(icon("external-link"), t("開啟權杖的網頁"));
              b.title = t("用瀏覽器打開 {url}", { url: page });
              b.addEventListener("click", () => ado.openUrl(page));
              tip.append(b);
            }
            results.append(tip);
          }
        })
        .catch((e) => {
          results.replaceChildren(Object.assign(document.createElement("li"), { textContent: e instanceof Error ? e.message : String(e) }));
        })
        .finally(() => (checkBtn.disabled = false));
    });
    const checkRow = this.#row("ado-check", t("權限檢查"), t("確認這個權杖能讀寫哪些東西（不會修改任何資料）"), () => checkBtn);
    const diagnoseRow = this.#row(
      "ado-diagnostics",
      t("診斷資料"),
      t("把伺服器對常用請求的實際回應存成檔案，回報問題時附上。人名、信箱、標題、內容與工作項目欄位的值會拿掉；專案、團隊、Wiki 的名稱還在，寄出前請先開啟看看"),
      () => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "btn";
        b.textContent = t("存檔…");
        b.addEventListener("click", () => {
          this.#dialog.close();
          ado.diagnostics();
        });
        return b;
      },
    );
    const colors = this.#kindColors(ado);
    const defaults = this.#adoDefaults(ado);
    const refresh = () => {
      const a = ado.account();
      if (!a) editing = false;
      paintToken();
      const asking = !a || editing;
      urlRow.hidden = patRow.hidden = !asking;
      // 上面兩列藏起來時，帳號是第一列，不需要分隔線。
      statusRow.style.borderTop = asking ? "" : "0";
      // 到期日：輸入權杖時接在權杖下面；已連線時放在帳號下面。
      if (asking) statusRow.before(expiryRow);
      else statusRow.after(expiryRow);
      dueRow.hidden = !a;
      dueAtRow.hidden = !a || !this.#store.value.dueNotify;
      notifyRow.hidden = jumpRow.hidden = viewNamesRow.hidden = checkRow.hidden = diagnoseRow.hidden = colors.row.hidden = colors.grid.hidden = !a;
      for (const r of defaults.rows) r.hidden = !a;
      colors.account(a?.url ?? null);
      defaults.account(a?.url ?? null);
      if (!a) results.hidden = true;
      label.textContent = a ? t("帳號") : t("連線");
      hint.textContent = a
        ? t("已連線：{name}（{url}）", { name: a.name, url: a.url.replace(/^https?:\/\//, "") })
        : t("輸入網址與權杖後按「連線」；權杖只會送到這台伺服器");
      renewBtn.hidden = !a;
      renewBtn.textContent = editing ? t("取消") : t("更新權杖");
      renewBtn.dataset.editing = String(editing);
      if (!asking) expiry.value = ado.patExpiry();
      const days = asking ? null : patDaysLeft(expiry.value, new Date());
      expiryHint.textContent = days === null ? expiryBase : t("{label}・到期日 {date}", { label: patLabel(days), date: expiry.value.replaceAll("-", "/") });
      expiryRow.classList.toggle("pat-soon", days !== null && days <= PAT_LEAD);
      connectBtn.className = asking ? "btn btn-primary" : "btn";
      connectBtn.textContent = !a ? t("連線") : editing ? t("更新連線") : t("中斷連線");
      // 在這一頁按「連線」後直接呼叫這裡：「工作項目」那一組要跟著出現。
      this.#hideEmptyGroups();
    };
    refresh();
    this.#store.subscribe((_s, changed) => {
      if (changed.includes("dueNotify")) refresh();
    });
    section.append(
      ...this.#group(t("連線"), [urlRow, patRow, expiryRow, statusRow, checkRow, results, diagnoseRow]),
      // 沒連線時這一組都藏起來，連小標題一起（見 #hideEmptyGroups）。
      ...this.#group(t("通知"), [notifyRow, dueRow, dueAtRow, jumpRow]),
      ...this.#group(t("工作項目"), [viewNamesRow, colors.row, colors.grid]),
      ...this.#group(t("預設專案與團隊"), defaults.rows),
    );
    return { section, refresh };
  }

  /**
   * 預設的 Azure DevOps 專案與團隊：建立工作項目、設定 COMET（新專案、設定成 COMET 專案、重新設定）時先選這個專案，
   * 還是可以改；工作項目的 Sprint 依這個團隊。不指定專案時照舊用上次選的；不指定團隊時見 sprintTeam 與 comet-setup.ts。
   * 設定打開著、已經連線時才讀伺服器上的專案與團隊。
   */
  #adoDefaults(ado: AdoSettingsHooks): { rows: HTMLElement[]; account(url: string | null): void } {
    const project = document.createElement("select");
    project.id = "setting-ado-default-project";
    const team = document.createElement("select");
    team.id = "setting-ado-default-team";
    let projects: string[] = [];
    let teams: { name: string; default: boolean }[] = [];
    let shownFor: string | null = null;
    let loadedFor: string | null = null;
    let teamsFor = "";
    const fill = (sel: HTMLSelectElement, options: [string, string][], value: string) => {
      // 存的值不在清單裡（還沒讀到、或伺服器上改了名）：照樣列出來，不會被悄悄改掉。
      if (value && !options.some(([v]) => v === value)) options.push([value, value]);
      sel.replaceChildren(...options.map(([v, l]) => new Option(l, v)));
      sel.value = value;
    };
    const render = () => {
      const s = this.#store.value;
      fill(project, [["", t("不指定（用上次選的）")], ...projects.map((p): [string, string] => [p, p])], s.adoDefaultProject);
      // 專案的預設團隊只列一次：「不指定」那一項就是它（讀到團隊後顯示名稱），下面不再重複；
      // 存的剛好是預設團隊的名稱時（例如以前選過），也顯示成這一項。
      const main = teams.find((x) => x.default);
      fill(
        team,
        [["", main ? t("{name}（預設）", { name: main.name }) : t("專案的預設團隊")], ...teams.filter((x) => x !== main).map((x): [string, string] => [x.name, x.name])],
        main && s.adoDefaultTeam === main.name ? "" : s.adoDefaultTeam,
      );
      team.disabled = !s.adoDefaultProject;
    };
    const loadTeams = () => {
      const p = this.#store.value.adoDefaultProject;
      if (p === teamsFor) return;
      teamsFor = p;
      teams = [];
      render();
      if (!p) return;
      ado
        .teams(p)
        .then((list) => {
          if (teamsFor !== p) return;
          teams = list;
          render();
        })
        .catch(() => (teamsFor = ""));
    };
    project.addEventListener("change", () => this.#store.update({ adoDefaultProject: project.value, adoDefaultTeam: "" }));
    team.addEventListener("change", () => this.#store.update({ adoDefaultTeam: team.value }));
    this.#store.subscribe((_, changed) => {
      if (!changed.includes("adoDefaultProject") && !changed.includes("adoDefaultTeam")) return;
      render();
      if (loadedFor) loadTeams();
    });
    render();
    const rows = [
      this.#row("ado-default-project", t("預設專案"), t("建立工作項目、在「新專案」建立 COMET 專案時先選這個專案，還是可以改；不指定時用上次選的"), () => project),
      this.#row("ado-default-team", t("預設團隊"), t("工作項目的 Sprint 依這個團隊，在「新專案」建立 COMET 專案時也先選它；不指定時 Sprint 依你所屬的團隊，建立 COMET 專案時先選專案的預設團隊"), () => team),
    ];
    return {
      rows,
      // 設定打開著、已經連線時讀一次伺服器上的專案（換了伺服器時重讀）。
      account: (url) => {
        if (url !== shownFor) {
          shownFor = url;
          loadedFor = null;
          projects = [];
          teams = [];
          teamsFor = "";
          render();
        }
        if (!url || loadedFor === url || !this.#dialog.open) return;
        loadedFor = url;
        ado
          .projects()
          .then((list) => {
            if (shownFor !== url) return;
            projects = list;
            render();
            loadTeams();
          })
          .catch(() => (loadedFor = null));
      },
    };
  }

  /**
   * 工作項目類型的顏色：每種類型一個色塊，點一下挑顏色；改過的可以個別恢復，也可以全部恢復預設。
   * 列出伺服器上的類型（讀不到時列常見的類型），加上改過顏色的類型。
   */
  #kindColors(ado: AdoSettingsHooks): { row: HTMLElement; grid: HTMLElement; account(url: string | null): void } {
    let serverKinds: string[] = [];
    /** 目前的伺服器，和讀過類型的伺服器（打開設定時才讀，啟動時不連線）。 */
    let shownFor: string | null = null;
    let loadedFor: string | null = null;
    const grid = document.createElement("div");
    grid.className = "kind-colors";
    const reset = document.createElement("button");
    reset.type = "button";
    reset.className = "btn";
    reset.append(icon("rotate-ccw"), t("恢復預設"));
    reset.setAttribute("aria-label", t("所有類型恢復預設顏色"));
    reset.addEventListener("click", () => this.#store.update({ workItemColors: {} }));
    const row = this.#row(
      "ado-kind-colors",
      t("工作項目類型的顏色"),
      t("分頁的圖示、工作項目的類型標籤、左側圖示列的捷徑都用這個顏色；點色塊可以換"),
      () => reset,
    );
    const without = (kind: string) =>
      Object.fromEntries(Object.entries(this.#store.value.workItemColors).filter(([k]) => kindKey(k) !== kindKey(kind)));
    const render = () => {
      const custom = this.#store.value.workItemColors;
      const seen = new Set<string>();
      const kinds = [...(serverKinds.length ? serverKinds : COMMON_KINDS), ...Object.keys(custom)].filter((k) => {
        const key = kindKey(k);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      reset.disabled = !Object.keys(custom).length;
      grid.replaceChildren(
        ...kinds.map((kind) => {
          const chip = document.createElement("div");
          chip.className = "kind-color";
          chip.dataset.wiKind = kindKey(kind);
          const label = document.createElement("label");
          const input = document.createElement("input");
          input.type = "color";
          input.value = kindColor(kind, custom);
          input.addEventListener("change", () => this.#store.update({ workItemColors: { ...without(kind), [kind]: input.value } }));
          const name = document.createElement("span");
          name.textContent = kind;
          label.append(input, name);
          chip.append(label);
          if (isCustomKind(kind, custom)) {
            chip.classList.add("custom");
            const undo = document.createElement("button");
            undo.type = "button";
            undo.className = "kind-color-reset";
            undo.title = t("恢復「{kind}」的預設顏色", { kind });
            undo.setAttribute("aria-label", undo.title);
            undo.append(icon("x"));
            undo.addEventListener("click", () => this.#store.update({ workItemColors: without(kind) }));
            chip.append(undo);
          }
          return chip;
        }),
      );
    };
    render();
    this.#store.subscribe((_, changed) => {
      if (changed.includes("workItemColors")) render();
    });
    return {
      row,
      grid,
      // 換了伺服器時先列常見的類型；設定打開著時讀一次伺服器上的類型（讀不到就維持常見的類型）。
      account: (url) => {
        if (url !== shownFor) {
          shownFor = url;
          loadedFor = null;
          serverKinds = [];
          render();
        }
        if (!url || loadedFor === url || !this.#dialog.open) return;
        loadedFor = url;
        ado
          .kinds()
          .then((kinds) => {
            if (shownFor !== url) return;
            serverKinds = kinds;
            render();
          })
          .catch(() => (loadedFor = null));
      },
    };
  }

  /** 字型名稱：可以直接輸入，也可以從電腦上安裝的字型挑選；輸入框用該字型顯示當作預覽。 */
  #fontInput(key: "docFontCustom" | "codeFont"): HTMLInputElement {
    const input = document.createElement("input");
    input.type = "text";
    input.className = "font-input";
    input.dataset.key = key;
    input.placeholder = key === "codeFont" ? t("內建等寬字型") : t("例如：微軟正黑體");
    input.spellcheck = false;
    input.autocomplete = "off";
    input.setAttribute("list", "font-choices");
    input.addEventListener("focus", () => this.#loadFonts(), { once: true });
    input.addEventListener("input", () => (input.style.fontFamily = fontPreview(input.value)));
    input.addEventListener("change", () => this.#store.update({ [key]: input.value }));
    return input;
  }

  /** 一般的文字欄位：離開欄位或按 Enter 時存（設定會整理寫法，例如資料夾的分隔符號）。 */
  #textInput(key: "dailyFolder", placeholder: string): HTMLInputElement {
    const input = document.createElement("input");
    input.type = "text";
    input.className = "font-input text-setting";
    input.dataset.key = key;
    input.placeholder = placeholder;
    input.spellcheck = false;
    input.autocomplete = "off";
    input.addEventListener("change", () => {
      this.#store.update({ [key]: input.value });
      // 不合法的寫法（例如 ../）不會存：顯示回目前的設定。
      input.value = this.#store.value[key];
    });
    return input;
  }

  /** 第一次點字型欄位時才讀取安裝的字型（桌面版要掃描字型資料夾）。 */
  #loadFonts(): void {
    if (this.#dialog.querySelector("#font-choices")) return;
    const list = document.createElement("datalist");
    list.id = "font-choices";
    this.#dialog.append(list);
    installedFonts()
      .then((fonts) => {
        for (const f of fonts) {
          const label = [f.label, f.mono ? t("等寬") : ""].filter(Boolean).join("・");
          list.append(new Option(label, f.name));
        }
      })
      .catch(console.error);
  }

  /** 讓畫面上的控制項反映目前的設定值。 */
  #sync(): void {
    const v = this.#store.value;
    const daily = this.#dialog.querySelector<HTMLSelectElement>('select[data-key="dailyTemplate"]');
    if (daily) {
      daily.replaceChildren(
        new Option(t("內建（今天要做、會議與討論、筆記）"), ""),
        ...v.templates.map((tpl) => new Option(tpl.name, tpl.name)),
      );
    }
    for (const el of this.#dialog.querySelectorAll<HTMLInputElement | HTMLSelectElement>("[data-key]")) {
      const value = v[el.dataset.key as keyof Settings];
      if (el instanceof HTMLInputElement && el.type === "checkbox") el.checked = value as boolean;
      else if (el.classList.contains("text-setting")) {
        if (el !== document.activeElement) el.value = String(value);
      } else if (el.classList.contains("font-input")) {
        // 正在輸入時不要蓋掉。
        if (el !== document.activeElement) el.value = String(value);
        el.style.fontFamily = fontPreview(el.value);
      } else el.value = String(value);
      if (AI_DEPENDENT.includes(el.dataset.key as keyof Settings)) el.disabled = !v.aiEnabled;
    }
    for (const el of this.#dialog.querySelectorAll<HTMLInputElement>("[data-card-key]")) el.checked = v[el.dataset.cardKey as keyof Settings] as boolean;
    this.#cards?.refresh();
    for (const el of this.#dialog.querySelectorAll<HTMLButtonElement>("[data-needs]")) el.disabled = !v[el.dataset.needs as keyof Settings];
    // 選的範本被刪掉了：用的是內建的範本。
    if (daily && daily.selectedIndex < 0) daily.value = "";
    const customFont = this.#dialog.querySelector('[data-key="docFontCustom"]')?.closest<HTMLElement>(".settings-row");
    if (customFont) customFont.hidden = v.docFont !== "custom";
    for (const el of this.#dialog.querySelectorAll<HTMLButtonElement>("[data-ai-dependent]")) el.disabled = !v.aiEnabled;
    // AI 總開關關閉時，相關的卡片一起變淡。
    for (const el of this.#dialog.querySelectorAll<HTMLElement>("[data-ai-group]")) el.classList.toggle("is-off", !v.aiEnabled);
    // 正在輸入時不要重畫，避免游標跳走。
    if (!this.#actions?.contains(document.activeElement)) this.#renderActions();
    markChanged(this.#dialog, this.#store);
    this.#hideEmptyGroups();
  }
}

/** 網址的主機名稱（卡片上只顯示這一段）。 */
function hostOf(url: string): string {
  try {
    return new URL(url).host || url;
  } catch {
    return url;
  }
}

/** 選項列看得到：沒有依狀態藏起來，也沒有被搜尋篩掉。 */
function shown(row: HTMLElement): boolean {
  return !row.hidden && !row.classList.contains("search-miss") && !(isPhone() && row.classList.contains("phone-hide"));
}

/** 字型欄位用輸入的字型顯示；名稱不完整時退回介面字型。 */
function fontPreview(name: string): string {
  return fontStack(name, "var(--font-ui)");
}
