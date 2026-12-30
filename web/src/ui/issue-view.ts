/**
 * 工作項目、Wiki 頁面開在主要區域的唯讀檢視（蓋在編輯區與預覽上面，或並排在右邊）：
 * 上方是位置、標題與動作（最常用的一個用文字按鈕，其他用圖示，少用的放在分頁的右鍵選單），
 * 內容由預覽同一套流程顯示。Ctrl+F 在內容中尋找，Esc 回到文件。
 * 每一項是分頁列上的一個分頁（app/item-tabs.ts）；這個檢視一次顯示一個，切換分頁時換上那個分頁的狀態。
 */
import { formatKeys } from "../commands.ts";
import { t } from "../i18n.ts";
import { type Crumb, Crumbs } from "./crumbs.ts";
import { icon } from "./icons.ts";
import { type MenuEntry, setupMenu } from "./menu.ts";
import { logError } from "../error-log.ts";

/** 內容從哪裡來：標頭用顏色、圖示與文字標示（看得出不是本機的檔案）。 */
/** 內容區平常的類別；各種檢視（PDF、圖片、Office）自己再加，換檢視時還原成這個。 */
const BODY_CLASS = "markdown-body issue-body";
/** 段落數或字數超過這些的頁面，畫面外的段落先不排版。 */
const BIG_PAGE_BLOCKS = 400;
const BIG_PAGE_CHARS = 150_000;

/** 沒有別人可以通知時的說明（建立者、被指派的人只有自己）。 */

export interface IssueOrigin {
  kind: "ado" | "wiki" | "repo" | "image" | "pdf" | "office" | "today" | "sprint";
  icon: string;
  text: string;
  /** 可以在這裡修改並存回（Excel、Word、PowerPoint 的內建檢視）：狀態列不標「唯讀」。 */
  editable?: boolean;
}

/** 標頭上的來源標籤（例如「Azure DevOps Wiki」「唯讀」）。 */
export function sourceBadge(text: string, iconName?: string, className = "source-badge"): HTMLElement {
  const b = document.createElement("span");
  b.className = className;
  if (iconName) b.append(icon(iconName));
  b.append(text);
  return b;
}

export interface IssueSource {
  /** 辨認是不是同一個（例如 `ado:123`）。 */
  key: string;
  origin: IssueOrigin;
  /** 標題前面的小字，例如「Bug 123」「#45」。 */
  label: string;
  title: string;
  webUrl: string;
  /** 「複製成 Markdown 文件」的檔名。 */
  fileName: string;
  /**
   * 上次讀到之後伺服器上的內容沒變（例如工作項目只問修訂版本，很便宜）：切換分頁回來時用，
   * 沒變就直接顯示記住的內容，不必整份重讀、重畫。沒有這個的來源每次都重讀。
   */
  unchanged?(): Promise<boolean>;
  /** 讀取內容（Markdown）。 */
  load(): Promise<string>;
  /** 標頭上的位置（例如 Wiki 頁面的上層頁面），點一下切換過去；`open` 沒給的只顯示文字。 */
  crumbs?: Crumb[];
  /** 「插入連結到目前的文件」（沒有可以連結的，例如「今天」總覽，不給）。 */
  insertLink?(): void;
  /** 「編輯」：在分頁裡編輯、存回伺服器（不能編輯的不給）。 */
  edit?(): void;
  /** 「修改記錄」（Wiki 頁面）。 */
  history?(): void;
  /** 「新增子頁面」（Wiki 頁面；不能新增的不給）。 */
  addChild?(): void;
  /** 「刪除這一頁」（Wiki 頁面；不能刪除的不給）。 */
  remove?(): void;
  /**
   * 標頭上「在瀏覽器開啟」的位置換成這個（沒有網址的檔案，例如 PDF、Office 文件：「用預設的程式開啟」；
   * 壓縮檔裡的：「另存到電腦…」）。
   */
  external?: { label: string; icon: string; run(): void };
  /** 「刪除工作項目」（Azure DevOps 工作項目）：放在選單最後面，紅字。 */
  deleteItem?(): void;
  /** 右上角的「Teams」選單的項目（建立者、指派的人、留言與修改紀錄裡的人、「其他人…」）；沒有這個函式時不顯示按鈕。 */
  teams?(): MenuEntry[];
  /** 「哪些頁面連到這一頁」（Wiki 頁面）。 */
  backlinks?(): void;
  /** 「改名或搬移」（Wiki 頁面；不能搬的不給）。 */
  move?(): void;
  /** 「下載到電腦」（Wiki 頁面：有子頁面的連同底下的頁面）。 */
  download?(): void;
  /** 「放到左側圖示列」：有沒有放、放上去或拿掉（不能放的不給）。 */
  shortcut?: { has(): boolean; toggle(): void };
  /** 標頭的「專注」：是不是正在專注在這一項、開始或結束（工作項目才有）。 */
  focus?: { has(): boolean; toggle(): void };
  /** 內容裡的連結（`href` 是原始寫法）：自己處理了就回傳 true，否則用瀏覽器開。 */
  link?(href: string): boolean;
  /** 內容畫好之後調整樣子（例如工作項目比照 TFS 網頁）；每次重畫都會呼叫。 */
  decorate?(body: HTMLElement): void;
  /**
   * 切換分頁回來、直接換上之前畫好的畫面時呼叫（沒有重畫，不會呼叫 `decorate`）：
   * 畫面離開文件時停掉的東西（例如觀察寬度）在這裡接回去。
   */
  restored?(body: HTMLElement): void;
  /** 狀態列上顯示的摘要（例如工作項目的狀態、留言數、更新時間）；還沒讀到時回傳空的。 */
  facts?(): IssueFact[];
}

/** 狀態列上的一項摘要。 */
export interface IssueFact {
  text: string;
  /** 滑鼠提示（完整的說明）。 */
  title?: string;
  /** 前面的狀態圓點（`ado-state-dot` 的顏色，例如 `active`、`closed`）。 */
  dot?: string;
}

export interface IssueViewHooks {
  /** 畫面調整（`decorate`）出錯：內容照常顯示，錯誤已經記進錯誤紀錄；這裡負責提示。 */
  decorateFailed?(message: string): void;
  /**
   * 把 Markdown 顯示在 `into`（預覽同一套流程：移除原始 HTML、程式碼上色、圖片處理）。
   * 回傳的東西（例如大綱的標題）跟著畫好的畫面一起留著，切換回來直接換上畫面時交給 `restored`。
   */
  render(markdown: string, into: HTMLElement): unknown;
  /** 切換分頁回來時直接換上之前畫好的畫面（沒有重畫）：`data` 是當時 `render` 回傳的東西。 */
  restored?(into: HTMLElement, data: unknown): void;
  /** 畫面整個換掉了（換上留著的畫面，或換到別的分頁）：畫的那一套要忘掉之前的畫面，下次整個重畫。 */
  detached?(): void;
  /** 內容裡的網址（連到工作項目、Wiki 頁面的可以在 oMarker 裡開）。 */
  open(url: string): void;
  /** 「在瀏覽器開啟」：一定用瀏覽器開（`open` 會把這個項目自己的網址又開在 oMarker 裡）。 */
  browse(url: string): void;
  copyAsDocument(name: string, markdown: string): void;
  /** 和文件並排顯示（文件在左、這個檢視在右）或佔滿整個區域。 */
  side?: { on(): boolean; toggle(): void };
  /** 「傳給 ChatGPT」（設定打開時才有，見 app/chatgpt.ts）。 */
  chatgpt?: { enabled(): boolean; send(markdown: string): void };
  /** 開啟（或上一頁／下一頁切換到）一個項目，內容讀取之前（例如更新側邊欄清單上的標示）。 */
  opened(source: IssueSource): void;
  /** 內容裡的連結（項目自己沒處理時）：例如儲存庫裡的 Markdown 檔，在這裡開啟；處理了就回傳 true。 */
  follow?(href: string): boolean;
  /** 檢視關閉了（例如清掉側邊欄清單上的標示）。 */
  closed(): void;
  /** 按 Esc：回到文件（分頁留著）；沒給時關閉。 */
  dismiss?(): void;
  /** 狀態列上的摘要換了（關閉時是空的）。 */
  facts?(list: IssueFact[]): void;
  /** 本機的離線副本：讀到內容就存一份，連不上時拿來顯示。 */
  offline?: IssueOffline;
  /** 內容寬度（設定的「工作項目與 Wiki 的寬度」）：標頭的「內容寬度」按鈕切換。 */
  width?: { get(): IssueWidth; set(width: IssueWidth): void };
}

export type IssueWidth = "text" | "wide" | "full";

export interface IssueOffline {
  save(source: IssueSource, markdown: string): void;
  load(source: IssueSource): Promise<{ markdown: string; savedAt: number } | null>;
  /** 有沒有「保留離線」；不能保留的（沒辦法在背景更新）回傳 null，不顯示按鈕。 */
  kept(source: IssueSource): boolean | null;
  /** 切換「保留離線」（`markdown` 是目前顯示的內容）。 */
  toggle(source: IssueSource, markdown: string): void;
}

export interface FindMatch {
  node: Text;
  start: number;
  end: number;
}

/**
 * 內容自己處理尋找（例如 Excel 的表格：要找所有工作表、選到那一格）：用 `registerContentFind` 掛在內容裡的元素上，
 * 找字列開著時改由它找，找字列只顯示「第幾個／共幾個」。
 */
export interface ContentFind {
  /** 找 `query`（空字串是清掉），回傳符合幾個。 */
  search(query: string): number;
  /** 顯示第 `index` 個（從 0 開始）。 */
  show(index: number): void;
  /** 找字列關上：清掉標示。 */
  clear(): void;
}

const contentFinds = new WeakMap<Element, ContentFind>();

export function registerContentFind(el: HTMLElement, find: ContentFind): void {
  el.dataset.contentFind = "";
  contentFinds.set(el, find);
}

/** 在文字節點裡找出所有符合（不分大小寫）。 */
export function findMatches(nodes: Text[], query: string): FindMatch[] {
  const q = query.toLowerCase();
  if (!q) return [];
  const out: FindMatch[] = [];
  for (const node of nodes) {
    const text = (node.nodeValue ?? "").toLowerCase();
    for (let i = text.indexOf(q); i >= 0; i = text.indexOf(q, i + q.length)) {
      out.push({ node, start: i, end: i + q.length });
    }
  }
  return out;
}

function iconButton(label: string, iconName: string, run: () => void, keys?: string): HTMLButtonElement {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "btn icon-only";
  b.title = keys ? t("{label}（{keys}）", { label, keys: formatKeys(keys) }) : label;
  b.setAttribute("aria-label", label);
  b.append(icon(iconName));
  b.addEventListener("click", run);
  return b;
}

/** 焦點在可以打字的地方（輸入框、文字區、可編輯的內容）。 */
function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || target.matches("input, textarea, select");
}

/** 上一頁、下一頁的快速鍵說明（滑鼠移到按鈕上看到的）。 */
const navKeys = (arrow: string, key: string) => [formatKeys(arrow), key].join(t("、"));

/** 支援 CSS Custom Highlight API 時用它標示（不改動內容的 DOM）。 */
const highlights = typeof CSS !== "undefined" && "highlights" in CSS ? CSS.highlights : null;

interface HistoryEntry {
  source: IssueSource;
  scroll: number;
}

/** 一個分頁的狀態：顯示的內容、上一頁與下一頁、捲動位置（切換分頁時存下、換回來時還原）。 */
export interface IssueViewState {
  source: IssueSource;
  back: HistoryEntry[];
  forward: HistoryEntry[];
  scroll: number;
}

/** 上一頁、下一頁各記住幾筆。 */
const HISTORY_LIMIT = 50;
/** 記住最近看過幾份內容（上一頁、下一頁、重新開啟時先顯示，背景再更新）。 */
const CACHE_LIMIT = 30;
/** 留著畫好畫面的分頁數（畫面佔記憶體，比內容的快取少）。 */
const DOM_LIMIT = 12;

/** 「更多」選單的一個動作；`id` 是指令面板裡的指令編號（沒有的只放在選單裡）。 */
export type ItemAction = Extract<MenuEntry, { run(): void }> & { id?: string };

/**
 * 頁面最上面的大標題（Wiki 的頁名；自己畫畫面的頁面在外層加 `data-page-hero`，例如 Sprint 進度）：
 * 標頭只留位置一列，捲過大標題時在位置後面帶出標題。
 */
const PAGE_HERO = ":scope > h1.page-hero, :scope > [data-page-hero] h1.page-hero";

export class IssueView {
  #workspace: HTMLElement;
  #h: IssueViewHooks;
  #pane: HTMLElement;
  #meta: HTMLElement;
  #heading: HTMLElement;
  #label: HTMLElement;
  #crumbs: Crumbs;
  #title: HTMLElement;
  #body: HTMLElement;
  #scroll: HTMLElement;
  #find: HTMLElement;
  #findInput: HTMLInputElement;
  #findCount: HTMLElement;
  #source: IssueSource | null = null;
  #markdown = "";
  #seq = 0;
  /** 上一頁、下一頁（記住捲動位置）。 */
  #back: HistoryEntry[] = [];
  #forward: HistoryEntry[] = [];
  #restoreScroll: number | null = null;
  #failed = false;
  /** 看過的內容（key → Markdown），最近看的放最後面。 */
  #cache = new Map<string, string>();
  /**
   * 最近幾個分頁畫好的畫面（內容、標頭的類型標籤、`render` 回傳的東西）：切換回來時直接換上，
   * 不用重畫 Markdown、流程圖與圖片（分頁多、內容長時切換才不會卡）。內容有變才重畫。
   */
  #dom = new Map<string, { md: string; nodes: Node[]; meta: Node[]; data: unknown; cls: string }>();
  #rendered: unknown = undefined;
  /**
   * 這次執行裡讀到過內容的來源：切換分頁回來時先問 `unchanged`（工作項目一次要讀好幾個請求，
   * 分頁多、來回切換時伺服器慢就會卡），沒變就不重讀。按「重新整理」照樣重讀。
   */
  #loaded = new WeakSet<IssueSource>();
  /** 顯示的是之前讀到的內容、這次更新失敗時的提示。 */
  #stale: HTMLElement;
  #backBtn: HTMLButtonElement;
  #forwardBtn: HTMLButtonElement;
  /** 「保留離線」。 */
  #editBtn: HTMLButtonElement;
  /** 「在瀏覽器開啟」：沒有網址的內容（例如本機圖片）不顯示。 */
  #browseBtn = iconButton(t("在瀏覽器開啟"), "external-link", () => this.#source && this.#h.browse(this.#source.webUrl));
  /** 檔案的「用預設的程式開啟」「另存到電腦…」（見 `IssueSource.external`）。 */
  #externalBtn = Object.assign(iconButton("", "external-link", () => this.#source?.external?.run()), { id: "issue-external" });
  #historyBtn: HTMLButtonElement;
  #teamsBtn: HTMLButtonElement;
  #focusBtn: HTMLButtonElement;
  #actions: MenuEntry[] = [];
  #items: ItemAction[] = [];
  #matches: FindMatch[] = [];
  #current = 0;
  /** 內容自己處理尋找時（見 `ContentFind`）：用的是哪一個、符合幾個。 */
  #custom: ContentFind | null = null;
  #customCount = 0;

  constructor(workspace: HTMLElement, hooks: IssueViewHooks) {
    this.#workspace = workspace;
    this.#h = hooks;
    const pane = document.createElement("section");
    pane.className = "pane issue-pane";
    pane.hidden = true;
    pane.setAttribute("aria-label", t("工作項目內容"));
    pane.tabIndex = -1;

    const head = document.createElement("header");
    head.className = "issue-head";
    const heading = document.createElement("div");
    heading.className = "issue-heading";
    this.#heading = heading;
    this.#meta = document.createElement("div");
    this.#meta.className = "issue-meta";
    this.#label = document.createElement("span");
    this.#label.className = "issue-label";
    this.#crumbs = new Crumbs(this.#label);
    this.#title = document.createElement("h2");
    this.#title.className = "issue-title";
    // 捲動後標頭帶出的標題（工作項目、Wiki 頁面）：按一下捲回最上面。
    this.#title.addEventListener("click", () => {
      if (!this.#pane.classList.contains("issue-title-away")) return;
      const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
      this.#scroll.scrollTo({ top: 0, behavior: still ? "auto" : "smooth" });
    });
    heading.append(this.#meta, this.#title);
    const nav = document.createElement("div");
    nav.className = "issue-nav";
    this.#backBtn = iconButton(t("返回上一頁"), "arrow-left", () => this.back(), "Alt-←");
    this.#forwardBtn = iconButton(t("前往下一頁"), "arrow-right", () => this.forward(), "Alt-→");
    nav.append(this.#backBtn, this.#forwardBtn);
    const actions = document.createElement("div");
    actions.className = "issue-actions";
    // 主要動作：能編輯的（Wiki 頁面）是「編輯」。
    this.#editBtn = document.createElement("button");
    this.#editBtn.type = "button";
    this.#editBtn.className = "btn btn-small btn-primary";
    this.#editBtn.append(icon("pencil"), t("編輯"));
    this.#editBtn.title = t("在同一個分頁編輯，按 Ctrl+S 存回伺服器；按狀態列的「完成編輯」換回閱讀");
    this.#editBtn.hidden = true;
    this.#editBtn.addEventListener("click", () => this.#source?.edit?.());
    this.#historyBtn = iconButton(t("修改紀錄：誰、什麼時候改了這一頁，改了什麼"), "history", () => this.#source?.history?.());
    this.#historyBtn.hidden = true;
    // 「Teams」：寫字、紫色，和其他圖示按鈕分得出來；按了列出要通知的人。
    this.#teamsBtn = document.createElement("button");
    this.#teamsBtn.type = "button";
    this.#teamsBtn.id = "issue-teams";
    this.#teamsBtn.className = "btn btn-small issue-teams";
    this.#teamsBtn.append(icon("message-square"), "Teams");
    this.#teamsBtn.hidden = true;
    // 「專注」：選定現在在做的工作項目（狀態列計時，結束時寫進每日筆記，見 app/focus.ts）。
    this.#focusBtn = document.createElement("button");
    this.#focusBtn.type = "button";
    this.#focusBtn.id = "issue-focus";
    this.#focusBtn.className = "btn btn-small issue-focus";
    this.#focusBtn.hidden = true;
    this.#focusBtn.addEventListener("click", () => this.#source?.focus?.toggle());
    const teamsList: MenuEntry[] = [];
    const teamsMenu = setupMenu(this.#teamsBtn, null, teamsList);
    // 打開的那一刻才產生項目（內容還沒讀到時說「讀取中…」，不是什麼都沒有）。
    const fillTeams = () => {
      const people = this.#source?.teams?.() ?? [];
      teamsList.splice(0, teamsList.length, ...(people.length ? people : [{ heading: t("讀取中…") }]));
    };
    this.#teamsBtn.addEventListener("click", fillTeams);
    // 滑鼠移上來（或鍵盤停在上面）就先讀修改紀錄裡的人，按下去時多半已經有了。
    this.#teamsBtn.addEventListener("pointerenter", () => void this.#source?.teams?.());
    this.#teamsBtn.addEventListener("focus", () => void this.#source?.teams?.());
    // 修改紀錄讀到了：選單開著就重新打開一次，換成完整的項目。
    this.#teamsBtn.addEventListener("ado-refresh-menu", () => {
      if (!teamsMenu.matches(":popover-open")) return;
      fillTeams();
      teamsMenu.hidePopover();
      teamsMenu.showPopover();
    });
    // 插入連結、新增子頁面、放到左側圖示列、複製成 Markdown、刪除、保留離線：標頭的「更多」選單，
    // 分頁的右鍵選單也有同樣的項目（右鍵只是捷徑）；有 `id` 的也登記到指令面板（app/wiki-edit.ts）。
    this.#items = [
      {
        id: "item-insert-link",
        label: t("插入連結到目前的文件"),
        icon: "link",
        when: () => !!this.#source?.insertLink,
        run: () => this.#source?.insertLink?.(),
      },
      {
        id: "item-add-child",
        label: t("新增子頁面…"),
        icon: "file-plus",
        when: () => !!this.#source?.addChild,
        run: () => this.#source?.addChild?.(),
      },
      {
        id: "item-shortcut",
        label: t("放到左側圖示列"),
        icon: "pin",
        when: () => !!this.#source?.shortcut,
        checked: () => !!this.#source?.shortcut?.has(),
        run: () => this.#source?.shortcut?.toggle(),
      },
      {
        id: "item-copy-markdown",
        label: t("複製成 Markdown 文件"),
        icon: "copy",
        // 沒有 Markdown 內容的頁面（Sprint 進度、Office／PDF 等自己畫的檢視）不放，按了也沒有東西可以複製。
        when: () => !!this.#markdown,
        run: () => {
          if (this.#source && this.#markdown) this.#h.copyAsDocument(this.#source.fileName, this.#markdown);
        },
      },
      // 分頁的右鍵選單也有；這裡是看得到的入口。
      {
        id: "item-side",
        label: t("在文件右邊並排顯示"),
        icon: "columns-2",
        when: () => !!this.#h.side,
        checked: () => !!this.#h.side?.on(),
        run: () => this.#h.side?.toggle(),
      },
      {
        label: t("傳給 ChatGPT"),
        icon: "message-square",
        when: () => !!this.#markdown && !!this.#h.chatgpt?.enabled(),
        run: () => {
          if (this.#markdown) this.#h.chatgpt?.send(this.#markdown);
        },
      },
      {
        label: t("改名或搬移…"),
        icon: "text-cursor-input",
        when: () => !!this.#source?.move,
        run: () => this.#source?.move?.(),
      },
      {
        label: t("哪些頁面連到這一頁…"),
        icon: "link-2",
        when: () => !!this.#source?.backlinks,
        run: () => this.#source?.backlinks?.(),
      },
      {
        id: "item-download",
        label: t("下載到電腦…"),
        icon: "download",
        when: () => !!this.#source?.download,
        run: () => this.#source?.download?.(),
      },
      {
        id: "item-delete-page",
        label: t("刪除這一頁…"),
        icon: "trash",
        when: () => !!this.#source?.remove,
        run: () => this.#source?.remove?.(),
      },
      {
        id: "item-keep-offline",
        label: t("保留離線"),
        icon: "download",
        when: () => this.#kept() !== null,
        checked: () => !!this.#kept(),
        run: () => {
          if (this.#source && this.#markdown) this.#h.offline?.toggle(this.#source, this.#markdown);
        },
      },
      {
        id: "item-delete",
        label: t("刪除工作項目…"),
        icon: "trash",
        danger: true,
        when: () => !!this.#source?.deleteItem,
        run: () => this.#source?.deleteItem?.(),
      },
    ];
    this.#actions = this.#items.map(({ id: _id, ...entry }) => entry);
    // 標頭看得到的入口：「更多」（寫字，和視窗右上角只有圖示的按鈕分得出來）。
    const more = document.createElement("button");
    more.type = "button";
    more.id = "issue-more";
    more.className = "btn btn-small issue-more";
    // 說明列出這一頁實際有的動作（工作項目沒有「新增子頁面」，Wiki 頁面沒有「刪除工作項目」）：滑鼠移上去、焦點進來時重算。
    const describe = () => {
      const names = this.#actions.flatMap((a) => (typeof a === "object" && "run" in a && (!a.when || a.when()) ? [a.label.replace(/…$/, "")] : []));
      more.title = names.length ? t("更多動作：{list}", { list: names.join(t("、")) }) : t("更多動作");
    };
    describe();
    more.addEventListener("pointerenter", describe);
    more.addEventListener("focus", describe);
    more.append(icon("ellipsis"), t("更多"));
    setupMenu(more, null, this.#actions);
    // 「內容寬度」：內容只佔中間一欄還是放寬（設定裡也有同樣的選項）。
    const widthBtn = iconButton(t("內容寬度"), "move-horizontal", () => {});
    widthBtn.id = "issue-width";
    widthBtn.hidden = !this.#h.width;
    const widths: [IssueWidth, string][] = [
      ["text", t("跟文字欄寬一樣")],
      ["wide", t("寬（預設）")],
      ["full", t("填滿視窗")],
    ];
    setupMenu(
      widthBtn,
      null,
      widths.map(([value, label]) => ({
        label,
        checked: () => this.#h.width?.get() === value,
        run: () => this.#h.width?.set(value),
      })),
    );
    const sep = document.createElement("span");
    sep.className = "issue-actions-sep";
    sep.setAttribute("aria-hidden", "true");
    actions.append(
      this.#editBtn,
      this.#focusBtn,
      this.#teamsBtn,
      this.#historyBtn,
      this.#browseBtn,
      this.#externalBtn,
      sep,
      iconButton(t("在內容中尋找"), "search", () => this.openFind(), "Mod-f"),
      iconButton(t("重新整理"), "refresh-cw", () => void this.#manualRefresh()),
      widthBtn,
      more,
    );
    head.append(nav, heading, actions);

    this.#find = document.createElement("div");
    this.#find.className = "issue-find";
    this.#find.hidden = true;
    this.#findInput = document.createElement("input");
    this.#findInput.type = "search";
    this.#findInput.placeholder = t("在內容中尋找");
    this.#findInput.setAttribute("aria-label", t("在內容中尋找"));
    this.#findInput.addEventListener("input", () => this.#search());
    this.#findCount = document.createElement("span");
    this.#findCount.className = "issue-find-count";
    this.#findCount.setAttribute("aria-live", "polite");
    this.#find.append(
      this.#findInput,
      this.#findCount,
      iconButton(t("上一個"), "arrow-up", () => this.#step(-1), "Shift-Enter"),
      iconButton(t("下一個"), "arrow-down", () => this.#step(1), "Enter"),
      iconButton(t("關閉尋找"), "x", () => this.#closeFind()),
    );

    this.#scroll = document.createElement("div");
    this.#scroll.className = "issue-scroll";
    this.#scroll.addEventListener("scroll", () => this.#scheduleHeroHead(), { passive: true });
    // 視窗或側邊欄的寬度改變時，標頭的類型標籤重新對齊標題。
    // 右邊的按鈕多了或少了，位置能用的寬度也會變。
    const resized = new ResizeObserver(() => this.#scheduleHeroHead());
    resized.observe(this.#scroll);
    resized.observe(this.#heading);
    this.#body = document.createElement("article");
    this.#body.className = BODY_CLASS;
    this.#stale = document.createElement("p");
    this.#stale.className = "issue-status issue-stale";
    this.#stale.hidden = true;
    this.#scroll.append(this.#stale, this.#body);
    // 內容裡的連結用瀏覽器開，不要把整個視窗導走。
    // 流程圖裡的連結是 SVG 的 <a xlink:href>，`a[href]` 選不到，所以任何 <a> 都要攔下來。
    this.#body.addEventListener("click", (e) => {
      const a = (e.target as Element).closest("a");
      if (!a) return;
      e.preventDefault();
      const raw = a.getAttribute("href") ?? a.getAttributeNS("http://www.w3.org/1999/xlink", "href");
      if (!raw) return;
      // 同一頁裡的標題（目錄、`#原則`）：捲過去。
      if (raw.startsWith("#")) {
        this.#scrollToAnchor(raw.slice(1));
        return;
      }
      if (this.#source?.link?.(raw)) return;
      // 內容沒處理的相對路徑不交給瀏覽器：會被當成 oMarker 自己的網址，開出一個不存在的頁面。
      if (!/^[a-z][a-z0-9+.-]*:/i.test(raw) && !raw.startsWith("//")) return;
      let href: string;
      try {
        href = new URL(raw, document.baseURI).href;
      } catch {
        return;
      }
      if (this.#h.follow?.(href)) return;
      if (/^https?:/i.test(href)) this.#h.open(href);
    });
    pane.append(head, this.#find, this.#scroll);
    // 點在檢視裡（內文的連結、上層頁面、相關項目）：接下來開啟的內容留在這個分頁。
    // 在別的地方按鍵或點一下（例如 Ctrl+P、側邊欄）就取消，那些開在自己的分頁。
    // 捕獲階段：在內文的連結處理（往下開啟內容）之前就記下。
    pane.addEventListener("click", () => (this.#clickedInside = Date.now()), true);
    const outside = (e: Event) => {
      if (!pane.contains(e.target as Node)) this.#clickedInside = 0;
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", outside, true);
    pane.addEventListener("keydown", (e) => this.#keydown(e));
    // 滑鼠的「上一頁」「下一頁」側鍵。
    pane.addEventListener("mouseup", (e) => {
      if (e.button !== 3 && e.button !== 4) return;
      e.preventDefault();
      if (e.button === 3) this.back();
      else this.forward();
    });
    workspace.querySelector(".outline-right")?.before(pane) ?? workspace.append(pane);
    this.#pane = pane;
  }

  /** 捲到內容裡 id 是 `fragment` 的元素（大小寫不同、或寫成標題文字也找得到）。 */
  #scrollToAnchor(fragment: string): void {
    let id = fragment;
    try {
      id = decodeURIComponent(fragment);
    } catch {
      // 照原樣找。
    }
    const slug = (s: string) => s.trim().toLowerCase().replace(/\s+/g, "-");
    const withId = [...this.#body.querySelectorAll<HTMLElement>("[id]")];
    const target =
      withId.find((el) => el.id === id) ??
      withId.find((el) => el.id.toLowerCase() === id.toLowerCase()) ??
      [...this.#body.querySelectorAll<HTMLElement>("h1, h2, h3, h4, h5, h6")].find((h) => slug(h.textContent ?? "") === slug(id));
    target?.scrollIntoView({ block: "start" });
  }

  get isOpen(): boolean {
    return !this.#pane.hidden;
  }

  /** 正顯示自己畫的畫面（沒有 Markdown 內容：今天總覽、Sprint 進度、PDF、Office）。 */
  get drawsItself(): boolean {
    return this.isOpen && !this.#markdown && !!this.#source?.decorate;
  }

  /** 顯示中的內容有伺服器上的修改紀錄（Wiki 頁面、工作項目）。 */
  get hasHistory(): boolean {
    return this.isOpen && !!this.#source?.history;
  }

  /** 打開顯示中內容的修改紀錄（和標頭的「修改紀錄」按鈕一樣）；沒有時回傳 false。 */
  openHistory(): boolean {
    if (!this.hasHistory) return false;
    this.#source?.history?.();
    return true;
  }

  /** 捲回最上面（再按一次開著的捷徑時）。 */
  scrollToTop(): void {
    this.#scroll.scrollTo({ top: 0, behavior: "smooth" });
  }

  /** 顯示中內容的 Markdown（連結檢查用）；還沒讀到是空字串。 */
  get markdown(): string {
    return this.#markdown;
  }

  /** 捲到內容裡的某個元素並閃一下（例如連結檢查找到的連結）。 */
  reveal(el: HTMLElement): void {
    if (!this.#body.contains(el)) return;
    el.scrollIntoView({ block: "center" });
    el.classList.remove("issue-flash");
    void el.offsetWidth;
    el.classList.add("issue-flash");
  }

  /** 內容的根元素（找連結等用）。 */
  get body(): HTMLElement {
    return this.#body;
  }

  /** 顯示中內容的「刪除工作項目」（不是工作項目或沒有開著時是 null），指令面板用。 */
  get deleteShown(): (() => void) | null {
    return this.isOpen ? (this.#source?.deleteItem ?? null) : null;
  }

  /** 顯示中內容的標題（沒有開著時是空字串），助理用。 */
  get shownTitle(): string {
    return this.isOpen ? (this.#source?.title ?? "") : "";
  }

  /** 顯示中的內容（沒有開著時是 null），分頁的右鍵選單用來判斷按的是不是這一個。 */
  get shownKey(): string | null {
    return this.isOpen ? (this.#source?.key ?? null) : null;
  }

  /** 對顯示中內容的動作（新增子頁面、放到左側圖示列、複製成 Markdown、刪除、保留離線），放在分頁的右鍵選單。 */
  /** 顯示中的工作項目、Wiki 頁面可以做的動作（登記到指令面板用；`when` 不含「有沒有顯示」）。 */
  get items(): readonly ItemAction[] {
    return this.#items;
  }

  /** 焦點在這個檢視裡（並排顯示時，用來分辨 Ctrl+F 要在哪邊找）。 */
  get hasFocus(): boolean {
    return this.#pane.contains(document.activeElement);
  }

  /** 最近一次點在檢視裡的時間（0：之後在別的地方按過鍵或點過）。 */
  #clickedInside = 0;

  /**
   * 現在要開啟的內容是不是從這個檢視裡點出來的（連結、上層頁面等）；問過一次就清掉。
   * 讀取很慢時（例如等伺服器回應）30 秒內都算。
   */
  takeInsideClick(): boolean {
    const inside = this.isOpen && Date.now() - this.#clickedInside < 30_000;
    this.#clickedInside = 0;
    return inside;
  }

  /** 顯示中的項目（沒有開著時是 null）。 */
  get source(): IssueSource | null {
    return this.#source;
  }

  /** 目前分頁的狀態（切換到別的分頁前存下）；沒有開著時回傳 null。 */
  snapshot(): IssueViewState | null {
    if (!this.#source) return null;
    return { source: this.#source, back: [...this.#back], forward: [...this.#forward], scroll: this.#scroll.scrollTop };
  }

  /** 換上一個分頁的狀態（看過的內容先顯示在原本的捲動位置，背景再更新）。 */
  async restore(state: IssueViewState): Promise<void> {
    this.#seq++;
    this.#back = [...state.back];
    this.#forward = [...state.forward];
    this.#restoreScroll = state.scroll;
    await this.#open(state.source);
  }

  /** 開啟（或切換到）一個工作項目、issue、Wiki 頁面；原本開著的記到「上一頁」。 */
  async show(source: IssueSource): Promise<void> {
    if (this.#source && this.#source.key !== source.key) {
      this.#remember(this.#back);
      this.#forward = [];
    }
    await this.#open(source);
  }

  back(): void {
    this.#go(this.#back, this.#forward);
  }

  /**
   * 這項內容不在了（例如工作項目刪除了）：從上一頁、下一頁拿掉；正在顯示它時回到上一頁。
   * 正在顯示它又沒有上一頁時回傳 false（由呼叫的地方關掉分頁）。
   */
  leave(key: string): boolean {
    const keep = (e: HistoryEntry) => e.source.key !== key;
    this.#back = this.#back.filter(keep);
    this.#forward = this.#forward.filter(keep);
    if (this.#source?.key !== key) {
      this.#updateNav();
      return true;
    }
    const entry = this.#back.pop();
    if (!entry) return false;
    this.#restoreScroll = entry.scroll;
    void this.#open(entry.source);
    return true;
  }

  forward(): void {
    this.#go(this.#forward, this.#back);
  }

  #go(from: HistoryEntry[], to: HistoryEntry[]): void {
    const entry = from.pop();
    if (!entry || !this.#source) return;
    this.#remember(to);
    this.#restoreScroll = entry.scroll;
    void this.#open(entry.source);
  }

  #remember(list: HistoryEntry[]): void {
    if (!this.#source) return;
    list.push({ source: this.#source, scroll: this.#scroll.scrollTop });
    if (list.length > HISTORY_LIMIT) list.shift();
  }

  #updateNav(): void {
    this.#backBtn.disabled = !this.#back.length;
    this.#forwardBtn.disabled = !this.#forward.length;
    const title = (list: HistoryEntry[]) => list[list.length - 1]?.source.title;
    const label = (name: string, list: HistoryEntry[], keys: string) =>
      list.length
        ? t("{label}：{title}（{keys}）", { label: name, title: title(list)!, keys })
        : t("{label}（{keys}）", { label: name, keys });
    this.#backBtn.title = label(t("返回上一頁"), this.#back, navKeys("Alt-←", "<"));
    this.#forwardBtn.title = label(t("前往下一頁"), this.#forward, navKeys("Alt-→", ">"));
  }

  /** 有沒有「保留離線」；不能保留的回傳 null（分頁的右鍵選單裡不列出）。 */
  #kept(): boolean | null {
    return this.#source ? (this.#h.offline?.kept(this.#source) ?? null) : null;
  }

  async #open(source: IssueSource): Promise<void> {
    // 換到別的項目：把這一個畫好的畫面留起來，等一下切回來直接換上。
    if (this.#source && this.#source.key !== source.key) this.#keepDom();
    this.#source = source;
    this.#h.opened(source);
    this.#h.facts?.([]);
    this.#updateNav();
    this.#pane.dataset.source = source.origin.kind;
    this.#browseBtn.hidden = !source.webUrl;
    const external = source.external;
    this.#externalBtn.hidden = !external;
    if (external) {
      this.#externalBtn.title = external.label;
      this.#externalBtn.setAttribute("aria-label", external.label);
      this.#externalBtn.replaceChildren(icon(external.icon));
    }
    this.#pane.dataset.sourceName = source.origin.text;
    // 這一區的名稱照正在看的內容（Wiki 頁面、Sprint 進度…），不是一律叫「工作項目內容」。
    this.#pane.setAttribute("aria-label", source.origin.kind === "ado" ? t("工作項目內容") : source.origin.kind === "wiki" ? t("Wiki 頁面內容") : source.origin.text || t("工作項目內容"));
    if (source.origin.editable) this.#pane.dataset.editable = "true";
    else delete this.#pane.dataset.editable;
    // 換內容時標頭的標題直接藏起來，不要淡出：淡出的那一下已經換成新分頁的標題，看起來像閃了一下。
    this.#pane.classList.add("issue-switching");
    this.#pane.classList.remove("issue-hero", "issue-page-hero", "issue-scrolled", "issue-title-away");
    requestAnimationFrame(() => requestAnimationFrame(() => this.#pane.classList.remove("issue-switching")));
    this.#crumbs.set(source.label, source.crumbs);
    // 來源只用一個圖示標示（狀態列和上方的色條也標了來源與「唯讀」），位置一列放完。
    const origin = document.createElement("span");
    origin.className = "issue-origin";
    origin.title = source.origin.text;
    origin.setAttribute("aria-label", source.origin.text);
    origin.append(icon(source.origin.icon));
    this.#meta.replaceChildren(origin, this.#label);
    this.#scheduleHeroHead();
    this.#title.textContent = source.title;
    this.#title.title = source.title;
    this.#editBtn.hidden = !source.edit;
    this.#historyBtn.hidden = !source.history;
    this.#teamsBtn.hidden = true;
    this.updateFocus();
    this.#pane.hidden = false;
    this.#workspace.classList.add("issue-open");
    this.#closeFind();
    this.#pane.focus();
    await this.refresh(true, true);
  }

  /**
   * 向伺服器重新讀取內容。`quiet`：看過的內容先顯示出來，背景讀取，有變動才重畫（捲動位置不變）；
   * 否則先清掉、顯示「讀取中…」（按「重新整理」時）。`reuse`：開啟（切換分頁回來）時，同一個來源剛剛讀過就不再讀。
   */
  /** 「Teams」按鈕：工作項目一律顯示在同一個位置（不會這個有、那個沒有）；要通知誰打開選單時才列。 */
  #updateTeams(): void {
    this.#teamsBtn.hidden = !this.#source?.teams;
  }

  /** 「專注」按鈕跟著專注狀態換：專注中的那一項顯示「專注中」（按了結束）。 */
  updateFocus(): void {
    const focus = this.#source?.focus;
    this.#focusBtn.hidden = !focus;
    if (!focus) return;
    const on = focus.has();
    this.#focusBtn.classList.toggle("is-on", on);
    this.#focusBtn.setAttribute("aria-pressed", String(on));
    this.#focusBtn.replaceChildren(icon("target"), on ? t("專注中") : t("專注"));
    this.#focusBtn.title = on
      ? t("正在專注在這個工作項目；按一下結束，寫進今天的每日筆記")
      : t("專注在這個工作項目：狀態列計時，通知先收起來，結束時寫進今天的每日筆記");
  }

  /**
   * 「重新整理」按鈕：已經有內容時畫面留著、捲動位置不變，上方寫「更新中…」，讀到之後只換掉有變的；
   * 還沒有內容（或上次沒讀到）才整頁換成「讀取中…」。
   */
  #manualRefresh(): Promise<void> {
    if (!this.#markdown || this.#failed) return this.refresh();
    this.#stale.classList.remove("issue-error");
    this.#stale.classList.add("updating");
    this.#stale.textContent = t("更新中…");
    this.#stale.hidden = false;
    return this.reload();
  }

  async refresh(quiet = false, reuse = false): Promise<void> {
    const source = this.#source;
    if (!source) return;
    const seq = ++this.#seq;
    const cached = quiet ? this.#cache.get(source.key) : undefined;
    this.#failed = false;
    this.#stale.hidden = true;
    let loading: HTMLElement | null = null;
    // 這次執行還沒讀過：有離線副本就先顯示副本（不用等伺服器），讀到再換上新的。
    const copy = cached === undefined && quiet ? await this.#h.offline?.load(source).catch(() => null) : null;
    if (seq !== this.#seq) return;
    let restored = false;
    if (cached !== undefined) {
      restored = reuse && this.#restoreDom(cached);
      if (!restored) this.#display(cached);
      // 同一個來源讀過（內容與畫面調整要用的資料都還在），伺服器上又沒變：不用再讀、不用重畫。
      if (reuse && source.unchanged && this.#loaded.has(source)) {
        const same = await source.unchanged().catch(() => false);
        if (seq !== this.#seq) return;
        if (same) return;
      }
    } else if (copy) {
      this.#display(copy.markdown);
      this.#stale.classList.remove("issue-error");
      this.#stale.classList.add("updating");
      this.#stale.textContent = t("顯示的是 {time} 存下的內容，正在更新…", { time: new Date(copy.savedAt).toLocaleString() });
      this.#stale.hidden = false;
    } else {
      this.#markdown = "";
      loading = document.createElement("p");
      loading.className = "issue-status";
      loading.textContent = t("讀取中…");
      this.#body.className = BODY_CLASS;
      this.#body.replaceChildren(loading);
    }
    try {
      const md = await source.load();
      if (seq !== this.#seq) return;
      this.#loaded.add(source);
      this.#cache.delete(source.key);
      this.#cache.set(source.key, md);
      if (this.#cache.size > CACHE_LIMIT) this.#cache.delete(this.#cache.keys().next().value!);
      if (copy) this.#stale.hidden = true;
      // 先顯示的是快取或副本時，內容一樣也要重畫：畫面調整（留言工具等）要靠這次讀到的資料。
      const early = cached !== undefined || !!copy;
      // 換上的是留著的畫面：畫面調整用的資料和當時一樣，內容沒變就不用重畫。
      if (md !== this.#markdown || loading || (early && !restored && source.decorate)) this.#display(md, early);
      // 內容沒變也要更新摘要（例如「更新於幾分鐘前」）。
      else this.#h.facts?.(source.facts?.() ?? []);
      this.#h.offline?.save(source, md);
    } catch (e) {
      if (seq !== this.#seq) return;
      const message = e instanceof Error ? e.message : String(e);
      // 這次還沒顯示任何內容：有離線副本就先顯示副本。
      const fallback = copy ?? (loading ? await this.#h.offline?.load(source).catch(() => null) : null);
      if (seq !== this.#seq) return;
      if (fallback && loading) {
        this.#display(fallback.markdown);
        loading = null;
      }
      const target = loading ?? this.#stale;
      target.textContent = loading
        ? message
        : fallback
          ? t("顯示的是 {time} 存下的離線副本，這次讀取失敗：{message}", { time: new Date(fallback.savedAt).toLocaleString(), message })
          : t("顯示的是之前讀到的內容，這次更新失敗：{message}", { message });
      target.classList.add("issue-error");
      target.classList.remove("updating");
      target.hidden = false;
      const retry = document.createElement("button");
      retry.type = "button";
      retry.className = "btn btn-small load-retry";
      retry.append(icon("refresh-cw"), t("重試"));
      retry.addEventListener("click", () => void this.refresh(!loading));
      target.append(retry);
      this.#failed = true;
    }
  }

  /**
   * 改了內容之後（例如換了工作項目的狀態）在背景重新讀取：畫面留著、捲動位置不變，讀到之後只換掉有變的內容，
   * 不會先清掉變成「讀取中…」。讀取失敗時上方顯示錯誤與「重試」，內容照舊。
   */
  async reload(): Promise<void> {
    const source = this.#source;
    if (!source) return;
    const seq = ++this.#seq;
    try {
      const md = await source.load();
      if (seq !== this.#seq) return;
      this.#cache.delete(source.key);
      this.#cache.set(source.key, md);
      this.#stale.hidden = true;
      this.#failed = false;
      this.#display(md, true);
      this.#h.offline?.save(source, md);
    } catch (e) {
      if (seq !== this.#seq) return;
      const message = e instanceof Error ? e.message : String(e);
      this.#stale.textContent = t("顯示的是之前讀到的內容，這次更新失敗：{message}", { message });
      this.#stale.classList.add("issue-error");
      this.#stale.classList.remove("updating");
      this.#stale.hidden = false;
      const retry = document.createElement("button");
      retry.type = "button";
      retry.className = "btn btn-small load-retry";
      retry.append(icon("refresh-cw"), t("重試"));
      retry.addEventListener("click", () => void this.reload());
      this.#stale.append(retry);
      this.#failed = true;
    }
  }

  /** 顯示內容；`keepScroll`：背景更新時留在原本的位置，否則回到記住的位置（或最上面）。 */
  #keepDom(): void {
    const key = this.#source?.key;
    // 內容是空字串的（Office、PDF、圖片等自己畫的檢視）也留著，切回來不用重畫；還在「讀取中…」的不留。
    if (!key || !this.#body.firstChild || (!this.#markdown && this.#body.querySelector(":scope > .issue-status"))) return;
    this.#dom.delete(key);
    this.#dom.set(key, { md: this.#markdown, nodes: [...this.#body.childNodes], meta: [...this.#meta.childNodes], data: this.#rendered, cls: this.#body.className });
    if (this.#dom.size > DOM_LIMIT) this.#dom.delete(this.#dom.keys().next().value!);
    this.#body.replaceChildren();
    this.#meta.replaceChildren();
    this.#markdown = "";
    this.#h.detached?.();
  }

  /** 換上留著的畫面（內容和那時一樣才換）；換上了回傳 true。 */
  #restoreDom(md: string): boolean {
    const key = this.#source?.key;
    const kept = key ? this.#dom.get(key) : undefined;
    if (!kept || kept.md !== md) return false;
    this.#dom.delete(key!);
    this.#h.detached?.();
    this.#markdown = md;
    this.#rendered = kept.data;
    // 內容區的類別跟著畫面一起換回來（PDF 是滿版的、工作項目不是）。
    this.#body.className = kept.cls;
    this.#body.replaceChildren(...kept.nodes);
    this.#meta.replaceChildren(...kept.meta);
    this.#h.restored?.(this.#body, kept.data);
    this.#source?.restored?.(this.#body);
    // 「Teams」按鈕：換回留著的畫面不會再跑 #decorate()，這裡也要更新（否則切回分頁後按鈕不見）。
    this.#updateTeams();
    // 標頭有類型標籤的才是工作項目：Wiki 頁面留著的是來源圖示與位置，也不是空的。
    const kind = !!this.#meta.querySelector(".ado-hero-kind");
    const page = !kind && !!this.#body.querySelector(PAGE_HERO);
    this.#pane.classList.toggle("issue-hero", kind || page);
    this.#pane.classList.toggle("issue-page-hero", page);
    this.#h.facts?.(this.#source?.facts?.() ?? []);
    this.#scroll.scrollTop = this.#restoreScroll ?? 0;
    this.#restoreScroll = null;
    this.#scheduleHeroHead();
    if (!this.#find.hidden) this.#search();
    return true;
  }

  #display(md: string, keepScroll = false): void {
    const top = this.#scroll.scrollTop;
    this.#markdown = md;
    this.#rendered = this.#h.render(md, this.#body);
    this.#decorate();
    this.#h.facts?.(this.#source?.facts?.() ?? []);
    this.#scroll.scrollTop = keepScroll ? top : (this.#restoreScroll ?? 0);
    if (!keepScroll) this.#restoreScroll = null;
    if (!this.#find.hidden) this.#search();
  }

  /** 上次讀取失敗就重新讀取（網路恢復、切回視窗時呼叫）；有之前讀到的內容就留著，背景更新。 */
  retryFailed(): void {
    if (this.isOpen && this.#failed) void this.refresh(true);
  }

  /** 用已經讀到的內容重畫（主題或設定改變時，不用重新向伺服器讀取）。 */
  rerender(): void {
    // 主題、設定改了：留著的畫面都不能用了。
    this.#dom.clear();
    if (this.isOpen && this.#markdown) {
      this.#rendered = this.#h.render(this.#markdown, this.#body);
      this.#decorate();
    }
  }

  #decorate(): void {
    // 畫面調整（留言工具等）出錯時內容照常顯示，不要被當成「讀取失敗」整個藏起來。
    // 內容區是共用的：上一個檢視加在上面的類別（PDF 的滿版、圖片的置中、Office 的樣式）要先拿掉，
    // 否則看過 PDF 之後回到工作項目，內容會一直貼著分頁邊緣、佔滿整個寬度。
    this.#body.className = BODY_CLASS;
    // 很長的頁面（上千個段落）：畫面外的段落先不排版（樣式見 `.big-page`），不然光排版就要好幾秒。
    this.#body.classList.toggle("big-page", this.#body.childElementCount > BIG_PAGE_BLOCKS || this.#markdown.length > BIG_PAGE_CHARS);
    try {
      this.#source?.decorate?.(this.#body);
      // 讀到內容才知道要通知誰。
      this.#updateTeams();
    } catch (e) {
      console.error(e);
      this.#h.decorateFailed?.(logError(this.#source?.key ?? "issue-view", e).message);
    }
    // 工作項目：內容最上面的類型標籤與編號搬到標頭這一列（和上一頁、下一頁、右邊的按鈕同一列），
    // 標題接在下面，不再多佔一列；往下捲到看不到標題時，標頭帶出標題。
    // Wiki 頁面（內容最上面是頁名的大標題 `h1.page-hero`）：標頭只留位置一列，捲過大標題時在位置後面帶出頁名。
    const kind = this.#body.querySelector<HTMLElement>(".ado-hero > .ado-hero-kind");
    if (kind) this.#meta.replaceChildren(kind);
    const page = !kind && !!this.#body.querySelector(PAGE_HERO);
    this.#pane.classList.toggle("issue-hero", !!kind || page);
    this.#pane.classList.toggle("issue-page-hero", page);
    this.#scheduleHeroHead();
  }

  /**
   * 標頭的類型標籤往右推到和內容的標題對齊（內容置中、寬度有上限）；
   * 捲動時：內容捲到標頭下面就畫出分隔線，看不到標題時標頭顯示標題。
   */
  #heroFrame = 0;
  /**
   * 下一個畫面再量位置、調整標頭：剛換上內容就量會逼瀏覽器把整份長內容排版一次，
   * 接著其他改動又讓它重排一次（長的工作項目、Wiki 打開時多花好幾百毫秒）。同一個畫面裡只量一次。
   */
  #scheduleHeroHead(): void {
    if (!this.#heroFrame) this.#heroFrame = requestAnimationFrame(() => ((this.#heroFrame = 0), this.#updateHeroHead()));
  }

  #updateHeroHead(): void {
    const hero = this.#pane.classList.contains("issue-hero");
    const h1 = hero ? this.#body.querySelector<HTMLElement>(`.ado-hero h1, ${PAGE_HERO}`) : null;
    // 頁面自己畫的大標題（例如「Sprint 105 進度」）可能比分頁的標題完整：標頭帶出的跟大標題一樣。
    if (h1 && this.#pane.classList.contains("issue-page-hero")) {
      const text = h1.textContent?.trim();
      if (text && this.#title.textContent !== text) this.#title.textContent = this.#title.title = text;
    }
    const heading = this.#heading;
    if (h1 && !this.#pane.hidden) {
      // padding 在 heading 裡面，不影響它自己的位置：直接量兩者左邊的距離。
      const indent = Math.max(0, Math.round(h1.getBoundingClientRect().left - heading.getBoundingClientRect().left));
      heading.style.paddingLeft = indent ? `${indent}px` : "";
    } else heading.style.paddingLeft = "";
    this.#pane.classList.toggle("issue-scrolled", hero && this.#scroll.scrollTop > 2);
    // 還沒排版（切換分頁時窗格先藏著、內容剛換上）量到的位置都是 0，會被當成「捲過標題」而閃一下：
    // 標題要真的有大小、內容也真的捲動過才算。
    const box = h1?.getBoundingClientRect();
    const away = !!box && box.height > 0 && this.#scroll.scrollTop > 0 && box.bottom <= this.#scroll.getBoundingClientRect().top + 2;
    this.#pane.classList.toggle("issue-title-away", away);
    const indent = Number.parseFloat(heading.style.paddingLeft) || 0;
    this.#crumbs.fit(heading.clientWidth - indent, away && this.#pane.classList.contains("issue-page-hero"));
  }

  close(): void {
    if (!this.isOpen) return;
    this.#seq++;
    this.#closeFind();
    // 切到文件分頁：畫好的畫面留著，切回來直接換上（Excel 的大表格重畫要好幾秒）。
    this.#keepDom();
    this.#pane.hidden = true;
    this.#workspace.classList.remove("issue-open");
    this.#source = null;
    this.#back = [];
    this.#forward = [];
    this.#restoreScroll = null;
    this.#body.replaceChildren();
    this.#h.facts?.([]);
    this.#h.closed();
  }

  /** 不要再用留著的畫面與讀過的內容（例如從檔案面板重新開啟 Office 檔：要重新讀檔）。 */
  forget(key: string): void {
    this.#dom.delete(key);
    this.#cache.delete(key);
  }

  /** 開啟找字列（Ctrl+F）。 */
  openFind(): void {
    this.#find.hidden = false;
    const selected = getSelection()?.toString().trim();
    if (selected && !selected.includes("\n") && this.#body.contains(getSelection()?.anchorNode ?? null)) {
      this.#findInput.value = selected;
    }
    this.#findInput.focus();
    this.#findInput.select();
    this.#search();
  }

  #closeFind(): void {
    this.#find.hidden = true;
    this.#matches = [];
    this.#custom?.clear();
    this.#custom = null;
    this.#customCount = 0;
    highlights?.delete("issue-find");
    highlights?.delete("issue-find-current");
  }

  #keydown(e: KeyboardEvent): void {
    if (e.isComposing) return;
    if (e.key === "Escape") {
      e.preventDefault();
      if (!this.#find.hidden) {
        this.#closeFind();
        this.#pane.focus();
      } else if (this.#h.dismiss) this.#h.dismiss();
      else this.close();
    } else if (e.altKey && !e.ctrlKey && !e.metaKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
      e.preventDefault();
      if (e.key === "ArrowLeft") this.back();
      else this.forward();
    } else if ((e.key === "<" || e.key === ">") && !e.ctrlKey && !e.metaKey && !e.altKey && !isTyping(e.target)) {
      // 內容是唯讀的：在留言框、搜尋框等輸入的地方以外，< > 直接換上一頁、下一頁。
      e.preventDefault();
      if (e.key === "<") this.back();
      else this.forward();
    } else if (e.key === "Enter" && e.target === this.#findInput) {
      e.preventDefault();
      this.#step(e.shiftKey ? -1 : 1);
    }
  }

  #textNodes(): Text[] {
    const out: Text[] = [];
    const walker = document.createTreeWalker(this.#body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) out.push(n as Text);
    return out;
  }

  /** 內容裡看得到的、自己處理尋找的元素（見 `ContentFind`）。 */
  #contentFind(): ContentFind | null {
    for (const el of this.#body.querySelectorAll<HTMLElement>("[data-content-find]")) {
      const find = contentFinds.get(el);
      if (find && el.isConnected && !el.closest("[hidden]")) return find;
    }
    return null;
  }

  #search(): void {
    const custom = this.#contentFind();
    if (this.#custom && this.#custom !== custom) this.#custom.clear();
    this.#custom = custom;
    if (custom) {
      this.#matches = [];
      highlights?.delete("issue-find");
      highlights?.delete("issue-find-current");
      this.#customCount = custom.search(this.#findInput.value.trim());
      this.#current = 0;
      this.#paint();
      return;
    }
    this.#matches = findMatches(this.#textNodes(), this.#findInput.value.trim());
    this.#current = 0;
    this.#paint();
  }

  #step(delta: number): void {
    const n = this.#custom ? this.#customCount : this.#matches.length;
    if (!n) return;
    this.#current = (this.#current + delta + n) % n;
    this.#paint();
  }

  #range(m: FindMatch): Range {
    const r = document.createRange();
    r.setStart(m.node, m.start);
    r.setEnd(m.node, m.end);
    return r;
  }

  #paint(): void {
    const n = this.#custom ? this.#customCount : this.#matches.length;
    const q = this.#findInput.value.trim();
    this.#findCount.textContent = !q ? "" : n ? t("{current}／{total}", { current: this.#current + 1, total: n }) : t("沒有結果");
    this.#findCount.classList.toggle("issue-find-none", !!q && !n);
    if (this.#custom) {
      if (n) this.#custom.show(this.#current);
      return;
    }
    if (!highlights) return;
    if (!n) {
      highlights.delete("issue-find");
      highlights.delete("issue-find-current");
      return;
    }
    // 目前的符合處在收合的區塊（<details>）裡：展開，才看得到、捲得過去。
    for (let el = this.#matches[this.#current].node.parentElement; el; el = el.parentElement) {
      if (el instanceof HTMLDetailsElement && !el.open) el.open = true;
      // 只顯示前面一段的長內容（例如很長的留言）：整段打開。
      if (el.classList.contains("clamped")) {
        el.classList.remove("clamped");
        if (el.nextElementSibling?.classList.contains("clamp-more")) el.nextElementSibling.remove();
      }
      if (el === this.#body) break;
    }
    const ranges = this.#matches.map((m) => this.#range(m));
    highlights.set("issue-find", new Highlight(...ranges));
    const current = ranges[this.#current];
    highlights.set("issue-find-current", new Highlight(current));
    // 捲到目前的符合處（放在可視範圍中間）。
    const box = current.getBoundingClientRect();
    const view = this.#scroll.getBoundingClientRect();
    if (box.top < view.top + 40 || box.bottom > view.bottom - 40) {
      this.#scroll.scrollTop += box.top - view.top - view.height / 2;
    }
  }
}
