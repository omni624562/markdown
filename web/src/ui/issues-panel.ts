/**
 * 側邊欄的議題清單：Azure DevOps 的工作項目用。
 * 可以搜尋或輸入編號、用篩選列縮小範圍；點一下在主要區域開啟內容。
 */
import { type Freshness, freshnessOf } from "../copy-cache.ts";
import { t } from "../i18n.ts";
import { stateTone } from "../issue-doc.ts";
import { kindKey } from "../work-item-colors.ts";
import { icon } from "./icons.ts";

export interface IssueSummary {
  id: number;
  title: string;
  /** 標題上方的小字，例如「Bug 123・10/20」。 */
  meta: string;
  webUrl: string;
  /** 工作項目的類型：清單左邊的色條用類型的顏色（設定裡可以改）。 */
  kind?: string;
  /** 狀態：顯示在小字右邊，前面的圓點顏色依狀態（新的、進行中、已解決、完成、移除）。 */
  state?: string;
  /** 小字後面另外標的一段（例如依區域分組時，項目所在的子區域「監控」）與它的滑鼠提示（沒給時是 `note`）。 */
  note?: string;
  noteTitle?: string;
  /** 目標日期到了的標記（「今天到期」「過期 2 天」），有顏色；`title` 是滑鼠提示。 */
  due?: { label: string; tone: "today" | "overdue"; title: string };
}

/** 清單的一組（分組時有標題）。 */
export interface IssueGroup<T> {
  title: string | null;
  /** 收合用的識別（標題可能重複時給，例如區域的名稱和「其他」一樣）；沒給時用標題。 */
  key?: string;
  items: T[];
  /**
   * 樹狀（例如依上層項目分組的 Epic → Feature → Story → Task）：畫在 `items` 前面；有標題時畫在標題下面，
   * 跟著標題收合。標題上的數量是 `items` 加上樹裡不是淡色的項目（淡色的上層不算）。
   * 樹的節點各自收合：有標題時收合的識別包含這一組，同一個上層在好幾組出現時各收各的。
   */
  tree?: IssueTreeNode<T>[];
}

/** 樹狀清單的一個節點：項目與它底下的子項目。有子項目的是標題列（卡片、可以收合），子項目縮排。 */
export interface IssueTreeNode<T> {
  item: T;
  /** 不在清單上、只是用來分組的上層（淡色）。 */
  dim?: boolean;
  /** 標題列上的摘要（例如「3 個 User Story・8 個 Task」）。 */
  summary?: string;
  /** 標題列上的進度條（Feature、Story 底下完成了多少，見 ui/progress-bar.ts）；每次重畫時建立。 */
  progress?: () => HTMLElement;
  children: IssueTreeNode<T>[];
}

/** 樹狀清單最多縮排幾層（再深的和第 3 層對齊，窄的側邊欄也放得下）。 */
const TREE_INDENT_MAX = 3;

/** 清單的排列方式（排序或分組）；在清單上方切換，不用重新讀取。 */
export interface Arrangement<T> {
  id: string;
  label: string;
  /** `desc`：編號由大到小（只有 `ordered` 的排列方式會用到）。 */
  arrange(items: T[], desc: boolean): IssueGroup<T>[];
  /** 依編號排序：排列方式旁邊出現「由大到小」的切換按鈕。 */
  ordered?: boolean;
}

export interface IssuesHandlers<T extends IssueSummary> {
  /** 讀清單；有副本時可以先回傳副本，背景讀完再呼叫 `update`（重新整理清單）。 */
  list(search: string, update: () => void): Promise<T[]>;
  /** 按「重試」時先忘掉剛讀到的結果（一定向伺服器讀）。 */
  forget?(): void;
  /**
   * 讀到的清單是空的時候，狀態列那一行字下面另外顯示的內容（例如目前套用了哪些條件、放寬的按鈕）；
   * 不用顯示時回傳 null。讀取失敗時不會呼叫。
   */
  emptyHint?(search: string): HTMLElement | null;
  /** 在主要區域開啟內容。 */
  view(item: T): void;
  /** 狀態列文字：`count` 是結果數量，`search` 是搜尋文字（空白表示預設清單）。 */
  status(count: number, search: string): string;
  placeholder: string;
  /** 排列方式（第一個是預設）與記住上次的選擇。 */
  arrangements?: Arrangement<T>[];
  arrangement?: { load(): string | null; save(id: string): void };
  /** 依編號排序的方向（`ordered` 的排列方式）：記住上次的選擇，true 是由大到小。 */
  order?: { load(): boolean; save(desc: boolean): void };
  /** 樹狀的排列方式上的進度條依工時（否則依數量）：排列方式旁邊出現切換按鈕。 */
  progressMode?: { load(): boolean; save(hours: boolean): void };
  /** 項目前面的小圓點（例如「上次看過之後有更新」）；沒有就回傳 null。 */
  mark?(item: T): { kind: string; label: string } | null;
  /** 拖曳項目時帶的 Markdown 連結（拖到文件裡插入）。 */
  link?(item: T): string;
  /** 拖曳項目時另外帶的資料（型別對應內容，例如拖到左側圖示列變成捷徑）。 */
  dragData?(item: T): Record<string, string>;
  /** 篩選列（改變時呼叫 `refresh()`）；沒有 `placeSearch` 時放在搜尋框下方。 */
  filters?: HTMLElement;
  /** 把搜尋框放進篩選列裡（例如工作項目的搜尋框在篩選條件下面）；沒給時搜尋框在最上面。 */
  placeSearch?(input: HTMLInputElement): void;
  /**
   * 一次改好幾個：Ctrl＋點一下加選、Shift＋點一下選一段，或按「選取」進入選取模式；
   * 選了之後清單上方出現「一起改…」，按了呼叫 `run`。
   */
  bulk?: { run(items: T[]): void };
}

/** 讀取失敗：顯示錯誤與「重試」按鈕（例如網路斷了又接上，不用重新啟動程式）。 */
export function showLoadError(status: HTMLElement, e: unknown, retry: () => void): void {
  const message = document.createElement("span");
  message.textContent = e instanceof Error ? e.message : String(e);
  const b = document.createElement("button");
  b.type = "button";
  b.className = "btn btn-small load-retry";
  b.append(icon("refresh-cw"), t("重試"));
  b.addEventListener("click", retry);
  const hint = document.createElement("span");
  hint.className = "load-hint";
  hint.textContent = t("網路恢復或切回這個視窗時會自動再試一次。");
  status.replaceChildren(message, b, hint);
}

/** 副本存下的時間：今天的只寫時間，其他加上日期；不知道時間的寫「上次」。 */
export function copyTime(savedAt: number): string {
  if (!savedAt) return t("上次");
  const d = new Date(savedAt);
  const hm = `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
  return d.toDateString() === new Date().toDateString() ? hm : `${d.getMonth() + 1}/${d.getDate()} ${hm}`;
}

/**
 * 顯示的是副本時，在狀態列後面加註：背景更新中，或這次讀不到（附「重試」）。
 * 回傳是否加了註記。
 */
export function noteCopy(status: HTMLElement, value: unknown, retry: () => void): boolean {
  const f: Freshness | null = freshnessOf(value);
  if (!f) {
    status.classList.remove("from-copy");
    return false;
  }
  status.classList.add("from-copy");
  const note = document.createElement("span");
  note.className = "copy-note";
  if (f.state === "updating") {
    note.textContent = t("（{time} 的資料，更新中…）", { time: copyTime(f.savedAt) });
    status.append(" ", note);
    // 一行放不下被截掉時，滑鼠移上去看得到完整的（含這段註記）。
    if (status.title) status.title = `${status.title} ${note.textContent}`;
    return true;
  }
  note.textContent = t("連不上伺服器，顯示 {time} 存下的資料。", { time: copyTime(f.savedAt) });
  if (f.error) note.title = f.error;
  const b = document.createElement("button");
  b.type = "button";
  b.className = "btn btn-small load-retry";
  b.append(icon("refresh-cw"), t("重試"));
  b.addEventListener("click", retry);
  status.append(" ", note, b);
  return true;
}

/** 「10/20」這樣的短日期。 */
/** 清單裡方向鍵會停的地方：每一列、每個分組的標題。 */
const ROW_STOPS = ".workitem, .workitems-group > button";
const stopKey = (el: HTMLElement): string => (el.dataset.id ? `#${el.dataset.id}` : (el.dataset.key ?? ""));

export function shortDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : `${d.getMonth() + 1}/${d.getDate()}`;
}

export class IssuesPanel<T extends IssueSummary> {
  #h: IssuesHandlers<T>;
  #input: HTMLInputElement;
  #status: HTMLElement;
  #list: HTMLUListElement;
  /** 清單是空的時候的說明（`emptyHint`），在清單上面；平常藏著。 */
  #empty: HTMLElement;
  #seq = 0;
  /** 目前在主要區域開著的項目（清單上標示出來）。 */
  #current: number | null = null;
  /** 清單上每一列對應的項目（重畫小圓點用）。 */
  #rowItems = new WeakMap<HTMLElement, T>();
  #timer = 0;
  #loaded = false;
  /** 上次讀取失敗：網路恢復時再試一次。 */
  #failed = false;
  /** 最近一次讀到的清單（切換排列方式時重畫）。 */
  #items: T[] = [];
  #arrange: HTMLSelectElement | null = null;
  /** 收起來的分組。 */
  #collapsed = new Set<string>();
  /** 「全部收合／全部展開」（有分組時才出現）。 */
  /** Tab 停在哪一列（列的編號或分組的識別）；重畫之後照這個找回來。 */
  #stopKey: string | null = null;
  #foldAll: HTMLButtonElement | null = null;
  #orderButton: HTMLButtonElement | null = null;
  #progressButton: HTMLButtonElement | null = null;
  /** 依編號排序時由大到小。 */
  #desc = false;
  /** 目前畫面上可以收合的分組。 */
  #groupKeys: string[] = [];
  /** 選取的項目（一起改用）；`#selecting` 是選取模式（點一下就是選取，不是開啟）。 */
  #selected = new Set<number>();
  #selecting = false;
  /** Shift＋點一下選一段時的起點。 */
  #anchor: number | null = null;
  /** 畫面上每個編號對應的項目（分組標題列的上層項目也算）。 */
  #byId = new Map<number, T>();
  #bulkBar: HTMLElement | null = null;
  #selectButton: HTMLButtonElement | null = null;

  constructor(el: HTMLElement, handlers: IssuesHandlers<T>) {
    this.#h = handlers;
    el.classList.add("workitems");
    this.#input = document.createElement("input");
    this.#input.type = "search";
    this.#input.className = "workitems-search";
    this.#input.placeholder = handlers.placeholder;
    this.#input.setAttribute("aria-label", handlers.placeholder);
    this.#input.addEventListener("input", () => {
      clearTimeout(this.#timer);
      this.#timer = window.setTimeout(() => void this.refresh(), 400);
    });
    this.#input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        clearTimeout(this.#timer);
        void this.refresh();
      }
    });
    this.#status = document.createElement("p");
    this.#status.className = "workitems-status";
    let statusRow: HTMLElement = this.#status;
    const arrangements = handlers.arrangements;
    const tools = document.createElement("span");
    tools.className = "workitems-tools";
    if (arrangements?.length) {
      const select = document.createElement("select");
      select.className = "workitems-arrange";
      select.setAttribute("aria-label", t("排列方式"));
      select.title = t("排列方式");
      for (const a of arrangements) select.append(new Option(a.label, a.id));
      const saved = handlers.arrangement?.load();
      if (saved && arrangements.some((a) => a.id === saved)) select.value = saved;
      select.addEventListener("change", () => {
        handlers.arrangement?.save(select.value);
        this.#render();
      });
      this.#arrange = select;
      // 編號由小到大／由大到小（樹狀的排列方式才有）。
      const order = document.createElement("button");
      order.type = "button";
      order.className = "workitems-order";
      order.hidden = true;
      this.#desc = handlers.order?.load() ?? false;
      order.addEventListener("click", () => {
        this.#desc = !this.#desc;
        handlers.order?.save(this.#desc);
        this.#render();
        order.focus();
      });
      this.#orderButton = order;
      // 進度條依數量／依工時（樹狀的排列方式才有）。
      const progress = document.createElement("button");
      progress.type = "button";
      progress.className = "workitems-progress";
      progress.hidden = true;
      progress.addEventListener("click", () => {
        handlers.progressMode?.save(!handlers.progressMode.load());
        this.#render();
        progress.focus();
      });
      if (handlers.progressMode) this.#progressButton = progress;
      const fold = document.createElement("button");
      fold.type = "button";
      fold.className = "workitems-fold";
      fold.hidden = true;
      fold.addEventListener("click", () => {
        // 有任何一組開著就全部收合，否則全部展開。
        const collapse = this.#groupKeys.some((k) => !this.#collapsed.has(k));
        for (const k of this.#groupKeys) {
          if (collapse) this.#collapsed.add(k);
          else this.#collapsed.delete(k);
        }
        this.#render();
        this.#list.scrollTop = 0;
        fold.focus();
      });
      this.#foldAll = fold;
      tools.append(select, order, progress, fold);
    }
    if (handlers.bulk) tools.append(this.#bulkTools());
    if (tools.childElementCount) {
      statusRow = document.createElement("div");
      statusRow.className = "workitems-statusrow";
      statusRow.append(this.#status, tools);
    }
    this.#list = document.createElement("ul");
    this.#list.className = "workitems-list";
    // 清單自己捲動（上面的搜尋與篩選固定不動）；捲下去時上緣出現分隔線。
    this.#list.addEventListener("scroll", () => this.#list.classList.toggle("scrolled", this.#list.scrollTop > 0), { passive: true });
    this.#empty = document.createElement("div");
    this.#empty.className = "workitems-empty";
    this.#empty.hidden = true;
    handlers.placeSearch?.(this.#input);
    // 清單上按 Esc：取消選取。
    this.#list.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && (this.#selected.size || this.#selecting)) {
        e.preventDefault();
        e.stopPropagation();
        this.clearSelection();
        return;
      }
      this.#arrowKey(e);
    });
    // 整份清單只佔一個 Tab 停駐點（停在上次的那一列），列與列之間用方向鍵，不用按幾十次 Tab 才離開。
    this.#list.addEventListener("focusin", (e) => {
      const el = (e.target as HTMLElement).closest<HTMLElement>(ROW_STOPS);
      if (el) this.#tabStop(el);
    });
    el.append(...(handlers.placeSearch ? [] : [this.#input]), ...(handlers.filters ? [handlers.filters] : []), statusRow, ...(this.#bulkBar ? [this.#bulkBar] : []), this.#empty, this.#list);
  }

  /**
   * 換掉清單是空的時候的說明（null 是拿掉）。鍵盤焦點原本在裡面的按鈕上時（按了放寬的按鈕，重新讀完）：
   * 移到新的說明的第一個按鈕，沒有說明了就移到清單的第一項或搜尋框，不要掉到頁面最上面。
   */
  #showEmpty(hint: HTMLElement | null): void {
    const focused = this.#empty.contains(document.activeElement);
    this.#empty.classList.remove("updating");
    this.#empty.replaceChildren(...(hint ? [hint] : []));
    this.#empty.hidden = !hint;
    if (focused) (this.#empty.querySelector<HTMLElement>("button") ?? this.#list.querySelector<HTMLElement>(".workitem") ?? this.#input).focus();
  }

  /** 「選取」按鈕與選了之後出現的「已選 N 項・一起改…・取消選取」。 */
  #bulkTools(): HTMLElement {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "workitems-fold workitems-pick";
    b.title = t("選取好幾個一起改（也可以 Ctrl＋點一下加選、Shift＋點一下選一段）");
    b.setAttribute("aria-label", t("選取好幾個一起改"));
    b.setAttribute("aria-pressed", "false");
    b.append(icon("list-checks"));
    b.addEventListener("click", () => {
      if (this.#selecting) this.clearSelection();
      else {
        this.#selecting = true;
        this.#syncSelection();
      }
    });
    this.#selectButton = b;
    const bar = document.createElement("div");
    bar.className = "workitems-bulk";
    bar.hidden = true;
    bar.setAttribute("role", "toolbar");
    bar.setAttribute("aria-label", t("選取的項目"));
    const count = Object.assign(document.createElement("span"), { className: "workitems-bulk-count" });
    const run = document.createElement("button");
    run.type = "button";
    run.className = "btn btn-small btn-primary workitems-bulk-run";
    run.textContent = t("一起改…");
    run.addEventListener("click", () => {
      const items = this.selectedItems();
      if (items.length) this.#h.bulk?.run(items);
    });
    const clear = document.createElement("button");
    clear.type = "button";
    clear.className = "btn btn-small";
    clear.textContent = t("取消選取");
    clear.addEventListener("click", () => this.clearSelection());
    bar.append(count, run, clear);
    this.#bulkBar = bar;
    return b;
  }

  /** 選取的項目（依清單上的順序）。 */
  selectedItems(): T[] {
    const order = [...this.#list.querySelectorAll<HTMLElement>(".workitem")].map((b) => Number(b.dataset.id));
    const ids = [...new Set([...order.filter((id) => this.#selected.has(id)), ...this.#selected])];
    return ids.map((id) => this.#byId.get(id)).filter((it): it is T => !!it);
  }

  /** 取消選取，離開選取模式。 */
  clearSelection(): void {
    this.#selected.clear();
    this.#selecting = false;
    this.#anchor = null;
    this.#syncSelection();
  }

  /** 選取狀態畫到清單與上方的列。 */
  #syncSelection(): void {
    const on = this.#selecting || this.#selected.size > 0;
    for (const b of this.#list.querySelectorAll<HTMLElement>(".workitem")) {
      const picked = this.#selected.has(Number(b.dataset.id));
      b.classList.toggle("selected", picked);
      if (on) b.setAttribute("aria-pressed", String(picked));
      else b.removeAttribute("aria-pressed");
    }
    this.#list.classList.toggle("selecting", on);
    this.#selectButton?.setAttribute("aria-pressed", String(this.#selecting));
    this.#selectButton?.classList.toggle("active", this.#selecting);
    const bar = this.#bulkBar;
    if (!bar) return;
    bar.hidden = !on;
    const n = this.#selected.size;
    bar.querySelector(".workitems-bulk-count")!.textContent = n ? t("已選 {n} 項", { n }) : t("點項目選取");
    bar.querySelector<HTMLButtonElement>(".workitems-bulk-run")!.disabled = !n;
  }

  /** 點一下項目時：選取（回傳 true）或照常開啟（false）。 */
  #pick(id: number, e: MouseEvent): boolean {
    if (!this.#h.bulk || !(this.#selecting || e.ctrlKey || e.metaKey || e.shiftKey)) return false;
    if (e.shiftKey && this.#anchor !== null) {
      const order = [...this.#list.querySelectorAll<HTMLElement>(".workitem")].map((b) => Number(b.dataset.id));
      const [a, b] = [order.indexOf(this.#anchor), order.indexOf(id)];
      if (a >= 0 && b >= 0) for (const x of order.slice(Math.min(a, b), Math.max(a, b) + 1)) this.#selected.add(x);
      else this.#selected.add(id);
    } else {
      if (this.#selected.has(id)) this.#selected.delete(id);
      else this.#selected.add(id);
      this.#anchor = id;
    }
    this.#syncSelection();
    return true;
  }

  /** 第一次顯示面板時才讀取。 */
  shown(): void {
    if (!this.#loaded) void this.refresh();
    // 面板藏著時標出的項目捲不過去：顯示出來後再捲到看得到的地方。
    else requestAnimationFrame(() => this.#currentRow()?.scrollIntoView({ block: "nearest" }));
  }

  /** 標出來的那一列；同一項出現好幾次時（在好幾組當淡色的上層）優先用它自己的那一列。 */
  #currentRow(): HTMLElement | null {
    return this.#list.querySelector<HTMLElement>('li:not(.workitems-dim) > .workitem[aria-current="true"]') ?? this.#list.querySelector<HTMLElement>('.workitem[aria-current="true"]');
  }

  /** 連線狀態或資料夾改變時清掉舊的內容。 */
  reset(): void {
    this.#loaded = false;
    this.#seq++;
    this.#list.replaceChildren();
    this.#showEmpty(null);
    this.#status.textContent = "";
    this.#status.title = "";
  }

  /** 重新讀取；`quiet`：清單留著、不顯示「讀取中…」（背景讀完副本的更新時）。 */
  async refresh(quiet = false): Promise<void> {
    this.#loaded = true;
    const seq = ++this.#seq;
    const search = this.#input.value.trim();
    if (!quiet) {
      // 已經有清單時不換掉上面那一行字（換成「讀取中…」再換回來看起來像整個重刷）：只淡一點表示正在更新。
      if (this.#items.length) {
        this.#status.classList.add("updating");
        // 伺服器慢的時候（超過 0.7 秒）還是要講「讀取中…」，不然淡掉的舊清單和舊的件數看起來像沒反應。
        window.setTimeout(() => {
          if (seq !== this.#seq || !this.#status.classList.contains("updating")) return;
          this.#status.textContent = t("讀取中…");
          this.#status.title = "";
        }, 700);
      } else {
        this.#status.textContent = t("讀取中…");
        this.#status.title = "";
      }
      // 空清單的說明先留著（淡一點），讀完再換：按了裡面的按鈕，鍵盤焦點不會中途不見。
      this.#empty.classList.add("updating");
    }
    try {
      const items = await this.#h.list(search, () => {
        // 背景讀完：搜尋文字沒變才重畫（變了的話新的讀取已經在跑）。
        if (seq === this.#seq) void this.refresh(true);
      });
      if (seq !== this.#seq) return;
      // 背景更新、清單已經有內容：先回來的是剛才讀過的副本（「…的資料，更新中…」）就不換上，等新的讀完再換。
      // 換上副本時那一行會多一段說明（窄的時候變兩行），新的讀完又變回一行，清單上下跳一下。
      if (quiet && this.#items.length && freshnessOf(items)?.state === "updating") return;
      this.#failed = false;
      this.#status.classList.remove("updating");
      this.#status.textContent = this.#h.status(items.length, search);
      // 側邊欄窄時文字會截短，滑鼠移上去看完整的。
      this.#status.title = this.#status.textContent;
      noteCopy(this.#status, items, () => {
        this.#h.forget?.();
        void this.refresh();
      });
      this.#items = items;
      this.#render();
      this.#showEmpty(items.length ? null : (this.#h.emptyHint?.(search) ?? null));
    } catch (e) {
      if (seq !== this.#seq) return;
      this.#status.classList.remove("updating");
      // 下次打開面板時再試一次。
      this.#loaded = false;
      this.#failed = true;
      showLoadError(this.#status, e, () => void this.refresh());
      this.#list.replaceChildren();
      this.#showEmpty(null);
    }
  }

  /** 上次讀取失敗就重新讀取（網路恢復、切回視窗時呼叫）。 */
  retryFailed(): void {
    if (this.#failed) void this.refresh();
  }

  /** 依目前的排列方式畫出清單（分組時每組有可以收合的標題）。 */
  #render(): void {
    const arrangement = this.#h.arrangements?.find((a) => a.id === this.#arrange?.value);
    const groups = arrangement ? arrangement.arrange(this.#items, this.#desc) : [{ title: null, items: this.#items }];
    this.#showOrder(!!arrangement?.ordered);
    const rows: HTMLLIElement[] = [];
    this.#byId.clear();
    this.#groupKeys = [];
    const prefix = `${arrangement?.id}:`;
    for (const group of groups) {
      const treeKey = this.#treeKey(prefix, group);
      if (group.tree) {
        // 收合的節點底下也算，收起來的組裡的也算（「全部展開」才會打開裡面收起來的）。
        const walk = (nodes: IssueTreeNode<T>[]) => {
          for (const n of nodes) {
            if (!n.children.length) continue;
            this.#groupKeys.push(`${treeKey}${n.item.id}`);
            walk(n.children);
          }
        };
        walk(group.tree);
      }
      if (group.title !== null) {
        const key = this.#groupKey(prefix, group);
        this.#groupKeys.push(key);
        const open = !this.#collapsed.has(key);
        const li = document.createElement("li");
        li.className = "workitems-group";
        // 組裡是樹（依區域＋上層項目分組）：組與組之間畫分隔線。
        li.classList.toggle("workitems-group-tree", !!group.tree);
        const b = document.createElement("button");
        b.type = "button";
        b.setAttribute("aria-expanded", String(open));
        const name = document.createElement("span");
        name.className = "workitems-group-name";
        name.textContent = group.title || t("（未設定）");
        name.title = name.textContent;
        name.classList.toggle("wrap", name.textContent.length > 24);
        const count = document.createElement("span");
        count.className = "workitems-group-count";
        count.textContent = String(group.items.length + (group.tree ? listedCount(group.tree) : 0));
        b.append(icon(open ? "chevron-down" : "chevron-right"), name, count);
        b.addEventListener("click", () => {
          if (open) this.#collapsed.add(key);
          else this.#collapsed.delete(key);
          this.#render();
          this.#list.querySelector<HTMLElement>(`.workitems-group button[data-key="${CSS.escape(key)}"]`)?.focus();
        });
        b.dataset.key = key;
        li.append(b);
        rows.push(li);
        if (!open) continue;
      }
      if (group.tree) this.#treeRows(group.tree, 0, treeKey, rows);
      rows.push(...group.items.map((it) => this.#row(it)));
    }
    this.#list.replaceChildren(...rows);
    // 重新讀到的清單裡沒有的就不算選取了。
    for (const id of this.#selected) if (!this.#byId.has(id)) this.#selected.delete(id);
    this.#syncSelection();
    this.#updateFoldAll();
    this.#tabStop();
  }

  /** 清單裡唯一的 Tab 停駐點：`el`，沒給就是原本那一個（重畫後照編號找回來）、開著的項目或第一列。 */
  #tabStop(el?: HTMLElement): void {
    const stops = [...this.#list.querySelectorAll<HTMLElement>(ROW_STOPS)];
    const keep = el ?? stops.find((s) => this.#stopKey !== null && stopKey(s) === this.#stopKey) ?? stops.find((s) => s.getAttribute("aria-current") === "true") ?? stops[0];
    for (const s of stops) s.tabIndex = s === keep ? 0 : -1;
    // 收合的箭頭用 ←、→（或滑鼠），不另外佔一個停駐點。
    for (const toggle of this.#list.querySelectorAll<HTMLElement>(".workitems-group-toggle")) toggle.tabIndex = -1;
    if (el) this.#stopKey = stopKey(el);
  }

  /** ↑、↓、Home、End 在列與分組標題之間移動；←、→ 收合、展開有子項目的那一列。 */
  #arrowKey(e: KeyboardEvent): void {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const from = (e.target as HTMLElement).closest<HTMLElement>(ROW_STOPS);
    if (!from) return;
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      const toggle = from.parentElement?.querySelector<HTMLElement>(":scope > .workitems-group-toggle");
      if (!toggle || (toggle.getAttribute("aria-expanded") === "true") === (e.key === "ArrowRight")) return;
      e.preventDefault();
      const id = from.dataset.id;
      toggle.click();
      this.#list.querySelector<HTMLElement>(`.workitem[data-id="${id}"]`)?.focus();
      return;
    }
    const stops = [...this.#list.querySelectorAll<HTMLElement>(ROW_STOPS)];
    const at = stops.indexOf(from);
    const to = e.key === "ArrowDown" ? at + 1 : e.key === "ArrowUp" ? at - 1 : e.key === "Home" ? 0 : e.key === "End" ? stops.length - 1 : -1;
    if (to < 0 || to >= stops.length || to === at) return;
    e.preventDefault();
    stops[to].focus();
  }

  /** 分組標題收合用的識別（排列方式＋組的 `key` 或標題）。 */
  #groupKey(prefix: string, group: IssueGroup<T>): string {
    return `${prefix}${group.key ?? group.title}`;
  }

  /** 樹的節點收合用的識別（後面接項目編號）：有標題的組加上組的識別，同一個上層在好幾組裡各收各的。 */
  #treeKey(prefix: string, group: IssueGroup<T>): string {
    return group.title === null ? `${prefix}tree:` : `${this.#groupKey(prefix, group)}:tree:`;
  }

  /** 編號排序方向的按鈕：目前的排列方式依編號排序時才顯示；圖示是現在的方向，按一下換成另一個方向。 */
  #showOrder(shown: boolean): void {
    const b = this.#orderButton;
    if (!b) return;
    b.hidden = !shown;
    b.setAttribute("aria-pressed", String(this.#desc));
    b.setAttribute("aria-label", t("編號由大到小"));
    b.title = this.#desc ? t("編號由大到小（按一下改成由小到大）") : t("編號由小到大（按一下改成由大到小）");
    b.replaceChildren(icon(this.#desc ? "arrow-down-1-0" : "arrow-down-0-1"));
    const p = this.#progressButton;
    if (!p) return;
    p.hidden = !shown;
    const hours = !!this.#h.progressMode?.load();
    p.setAttribute("aria-pressed", String(hours));
    p.setAttribute("aria-label", t("進度依工時"));
    p.title = hours ? t("進度依工時（按一下改成依數量）") : t("進度依數量（按一下改成依工時）");
    // 依數量的圖示不用「選取」那個打勾清單，兩個按鈕才分得出來。
    p.replaceChildren(icon(hours ? "clock" : "hash"));
  }

  /** 「全部收合／全部展開」：兩組以上才顯示；有任何一組開著就是「全部收合」。 */
  #updateFoldAll(): void {
    const b = this.#foldAll;
    if (!b) return;
    b.hidden = this.#groupKeys.length < 2;
    const collapse = this.#groupKeys.some((k) => !this.#collapsed.has(k));
    const label = collapse ? t("全部收合") : t("全部展開");
    b.title = label;
    b.setAttribute("aria-label", label);
    b.replaceChildren(icon(collapse ? "chevrons-down-up" : "chevrons-up-down"));
  }

  /**
   * 樹狀清單（`depth` 是第幾層，`treeKey` 見 `#treeKey`）：有子項目的節點是標題列（左邊收合箭頭，卡片本身可以點開那個項目，
   * 下面一行是摘要），收起來時不畫子項目；子項目每一層縮排一點、左邊一條線。
   */
  #treeRows(nodes: IssueTreeNode<T>[], depth: number, treeKey: string, rows: HTMLLIElement[]): void {
    // 最上層有可以展開的項目時，沒有子項目的那幾列也空出箭頭的位置，卡片才對得齊（下面幾層本來就有空）。
    const alignLeaves = depth === 0 && nodes.some((n) => n.children.length);
    for (const node of nodes) {
      const li = this.#row(node.item, !!node.dim);
      if (depth) {
        li.classList.add("workitems-child");
        li.dataset.depth = String(Math.min(depth, TREE_INDENT_MAX));
      }
      rows.push(li);
      if (!node.children.length) {
        li.classList.toggle("workitems-tree-leaf", alignLeaves);
        continue;
      }
      const key = `${treeKey}${node.item.id}`;
      const open = !this.#collapsed.has(key);
      li.classList.add("workitems-group-card");
      const toggle = document.createElement("button");
      toggle.type = "button";
      toggle.className = "workitems-group-toggle";
      toggle.dataset.key = key;
      toggle.setAttribute("aria-expanded", String(open));
      const n = node.children.length;
      const label = open ? t("收合 {n} 個子項目", { n }) : t("展開 {n} 個子項目", { n });
      toggle.title = label;
      toggle.setAttribute("aria-label", label);
      toggle.append(icon(open ? "chevron-down" : "chevron-right"));
      toggle.addEventListener("click", () => {
        if (open) this.#collapsed.add(key);
        else this.#collapsed.delete(key);
        this.#render();
        this.#list.querySelector<HTMLElement>(`.workitems-group-toggle[data-key="${CSS.escape(key)}"]`)?.focus();
      });
      li.prepend(toggle);
      if (node.summary) {
        const summary = document.createElement("span");
        summary.className = "workitem-summary";
        summary.textContent = node.summary;
        li.querySelector(".workitem")?.append(summary);
      }
      if (node.progress) li.querySelector(".workitem")?.append(node.progress());
      if (open) this.#treeRows(node.children, depth + 1, treeKey, rows);
    }
  }

  /** 清單的一列；`dim` 是樹裡淡色的上層（不在清單上，或在別的組）。 */
  #row(item: T, dim = false): HTMLLIElement {
    const li = document.createElement("li");
    li.classList.toggle("workitems-dim", dim);
    const b = document.createElement("button");
    b.type = "button";
    b.className = "workitem";
    b.title = t("#{id}：{title}", { id: item.id, title: item.title });
    const top = document.createElement("span");
    top.className = "workitem-meta";
    top.append(Object.assign(document.createElement("span"), { className: "workitem-meta-text", textContent: item.meta }));
    if (item.note) top.append(Object.assign(document.createElement("span"), { className: "workitem-note", textContent: item.note, title: item.noteTitle ?? item.note }));
    if (item.due) top.append(Object.assign(document.createElement("span"), { className: `workitem-due ${item.due.tone}`, textContent: item.due.label, title: item.due.title }));
    if (item.state) {
      const state = document.createElement("span");
      state.className = "workitem-state";
      const dot = document.createElement("span");
      dot.className = `ado-state-dot ${stateTone(item.state)}`;
      dot.setAttribute("aria-hidden", "true");
      state.append(dot, item.state);
      top.append(state);
    }
    const title = document.createElement("span");
    title.className = "workitem-title";
    title.textContent = item.title;
    b.append(top, title);
    b.dataset.id = String(item.id);
    if (item.kind) b.dataset.wiKind = kindKey(item.kind);
    if (item.id === this.#current) b.setAttribute("aria-current", "true");
    li.append(b);
    this.#rowItems.set(b, item);
    this.#byId.set(item.id, item);
    this.#applyMark(b, item);
    b.addEventListener("click", (e) => {
      if (this.#pick(item.id, e)) return;
      this.select(item.id);
      this.#h.view(item);
    });
    const { link, dragData } = this.#h;
    if (link || dragData) {
      b.draggable = true;
      b.addEventListener("dragstart", (e) => {
        if (!e.dataTransfer) return;
        if (link) e.dataTransfer.setData("text/plain", link(item));
        for (const [type, data] of Object.entries(dragData?.(item) ?? {})) e.dataTransfer.setData(type, data);
        e.dataTransfer.effectAllowed = "copy";
      });
    }
    return li;
  }

  #applyMark(b: HTMLElement, item: T): void {
    b.querySelector(".workitem-dot")?.remove();
    // 淡色的上層只是用來分組：在別的組也有它自己的列時，小圓點標在那一列就好。
    const mark = b.closest(".workitems-dim") ? null : (this.#h.mark?.(item) ?? null);
    b.classList.toggle("workitem-marked", !!mark);
    if (!mark) return;
    const dot = document.createElement("span");
    dot.className = `workitem-dot ${mark.kind}`;
    dot.title = mark.label;
    dot.setAttribute("role", "img");
    dot.setAttribute("aria-label", mark.label);
    b.querySelector(".workitem-meta-text")?.prepend(dot);
  }

  /** 讀過清單、而且沒有在搜尋（顯示的是篩選列的清單）。 */
  get showingList(): boolean {
    return this.#loaded && !this.#input.value.trim();
  }

  /** 清掉搜尋框裡的文字（不重新讀取；呼叫端接著會 `refresh()`）。 */
  clearSearch(): void {
    clearTimeout(this.#timer);
    this.#input.value = "";
  }

  /** 目前的排列方式與編號順序（沒有排列選單時 id 是 null）。 */
  get arrangement(): { id: string | null; desc: boolean } {
    return { id: this.#arrange?.value || null, desc: this.#desc };
  }

  /** 換排列方式與編號順序（例如套用存起來的一組篩選）：記下來並重畫；不認得的 id 不動。 */
  setArrangement(id: string | undefined, desc: boolean): void {
    const select = this.#arrange;
    const known = !!id && !!select && !!this.#h.arrangements?.some((a) => a.id === id);
    if ((!known || select!.value === id) && this.#desc === desc) return;
    if (known && select!.value !== id) {
      select!.value = id!;
      this.#h.arrangement?.save(id!);
    }
    if (this.#desc !== desc) {
      this.#desc = desc;
      this.#h.order?.save(desc);
    }
    if (this.#loaded && !this.#failed) this.#render();
  }

  /** 排列方式要的資料讀到了（例如分組用的上層項目）：依目前的排列方式重畫，不重新讀取清單。 */
  rearrange(): void {
    if (this.#loaded && !this.#failed) this.#render();
  }

  /** 重畫清單上的小圓點（例如開啟項目、背景檢查之後）。 */
  refreshMarks(): void {
    for (const b of this.#list.querySelectorAll<HTMLElement>(".workitem")) {
      const item = this.#rowItems.get(b);
      if (item) this.#applyMark(b, item);
    }
  }

  /** 標示目前在主要區域開著的項目（null 表示都沒開）。 */
  select(id: number | null): void {
    this.#current = id;
    // 分組收起來時，展開它所在的那一組（和檔案面板展開資料夾一樣），才看得到。
    if (id !== null) {
      const arrangement = this.#h.arrangements?.find((a) => a.id === this.#arrange?.value);
      const groups = arrangement?.arrange(this.#items, this.#desc) ?? [];
      const prefix = `${arrangement?.id}:`;
      // 樹狀：它所有的上層（`dim`：它在這裡是淡色的上層）。
      const path = (nodes: IssueTreeNode<T>[], treeKey: string): { keys: string[]; dim: boolean } | null => {
        for (const n of nodes) {
          if (n.item.id === id) return { keys: [], dim: !!n.dim };
          const below = path(n.children, treeKey);
          if (below) return { keys: [`${treeKey}${n.item.id}`, ...below.keys], dim: below.dim };
        }
        return null;
      };
      // 它出現的地方要展開的組與上層。淡色的上層可能在好幾組各出現一次：有它自己的列時只展開那裡，不然展開第一個。
      const found: { keys: string[]; dim: boolean }[] = [];
      for (const g of groups) {
        const head = g.title === null ? [] : [this.#groupKey(prefix, g)];
        if (g.items.some((it) => it.id === id)) found.push({ keys: head, dim: false });
        const inTree = g.tree ? path(g.tree, this.#treeKey(prefix, g)) : null;
        if (inTree) found.push({ keys: [...head, ...inTree.keys], dim: inTree.dim });
      }
      const own = found.filter((f) => !f.dim);
      const keys = (own.length ? own : found.slice(0, 1)).flatMap((f) => f.keys);
      const closed = keys.filter((k) => this.#collapsed.has(k));
      if (closed.length) {
        for (const k of closed) this.#collapsed.delete(k);
        this.#render();
      }
    }
    for (const b of this.#list.querySelectorAll<HTMLElement>(".workitem")) {
      if (b.dataset.id === String(id)) b.setAttribute("aria-current", "true");
      else b.removeAttribute("aria-current");
    }
    this.#currentRow()?.scrollIntoView({ block: "nearest" });
  }
}

/** 樹裡清單上的項目有幾個（淡色的上層不算）。 */
function listedCount<T>(nodes: IssueTreeNode<T>[]): number {
  return nodes.reduce((n, node) => n + (node.dim ? 0 : 1) + listedCount(node.children), 0);
}
