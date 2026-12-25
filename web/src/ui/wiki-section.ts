/**
 * Wiki 面板裡的一組（一個 Wiki）：組名列（收合、新增頁面、最近修改、篩選最上層頁面）、
 * 已釘選、「只看這裡」、樹狀目錄與「內容符合」。只勾一個 Wiki 時不顯示組名列，按鈕放回面板上方（和以前一樣）。
 */
import { t } from "../i18n.ts";
import { flattenPages, pageName, snippetParts } from "../wiki-text.ts";
import { dropIndex, movePage, parentOf, siblingsOf } from "../wiki-order.ts";
import { needsProject } from "../wiki-groups.ts";
import { icon } from "./icons.ts";
import { MultiSelect } from "./multi-select.ts";
import { noteCopy, showLoadError } from "./issues-panel.ts";
import type { WikiContentSearch, WikiInfo, WikiPanelHooks, WikiPrefs, WikiTreePage } from "./wiki-panel.ts";

/** 最多釘選幾頁。 */
const PINNED_LIMIT = 30;
/** 搜尋結果最多列出幾頁。 */
const MAX_RESULTS = 200;
/** 搜尋內容：至少幾個字、停止輸入多久後才搜尋。 */
const CONTENT_MIN = 2;
const CONTENT_DELAY = 500;

/** 面板給每一組的東西。 */
export interface WikiSectionHost<W extends WikiInfo> {
  hooks: WikiPanelHooks<W>;
  /** 搜尋框的字（去掉前後空白）。 */
  query(): string;
  /** 這個 Wiki 目前開著的頁面（不是這個 Wiki 的就是 null）。 */
  current(wikiId: string): string | null;
  /** 點了某一頁：標出來並開啟。 */
  pick(wiki: W, path: string): void;
  /** 在某一列按右鍵。 */
  menu(section: WikiSection<W>, path: string, e: MouseEvent): void;
  /** 按組名收合或展開。 */
  collapse(section: WikiSection<W>, collapsed: boolean): void;
  /** 頁面樹讀到了（等著要標出的頁面在這裡時標出來）。 */
  loaded(section: WikiSection<W>): void;
  /** 伺服器沒有內容搜尋功能（各組共用：只要知道一次）。 */
  contentOff: { value: boolean };
}

export class WikiSection<W extends WikiInfo> {
  readonly el: HTMLElement;
  /** 讀取中、找到幾頁、讀取失敗：只勾一個 Wiki 時面板把它搬到搜尋框下面（和以前同一個位置）。 */
  readonly status: HTMLElement;
  /** 篩選最上層頁面的按鈕：只勾一個 Wiki 時放在搜尋框右邊，否則在組名列。 */
  readonly filterBtn: HTMLButtonElement;
  wiki: W;
  pages: WikiTreePage[] = [];
  /** 頁面樹讀到了沒有。 */
  ready = false;
  collapsed = false;
  #host: WikiSectionHost<W>;
  #h: WikiPanelHooks<W>;
  #head: HTMLElement;
  #toggleBtn: HTMLButtonElement;
  #nameEl: HTMLElement;
  #projectEl: HTMLElement;
  #newBtn: HTMLButtonElement;
  #recentBtn: HTMLButtonElement;
  #body: HTMLElement;
  #quick: HTMLElement;
  #rootBar: HTMLElement;
  #list: HTMLUListElement;
  #content: HTMLElement;
  #filterCount: HTMLElement;
  #filter: MultiSelect;
  #prefs: WikiPrefs = { pinned: [] };
  #expanded = new Set<string>();
  #single = true;
  #seq = 0;
  /** 上次讀取失敗時要重做的事。 */
  retry: (() => void) | null = null;
  #contentTimer = 0;
  #contentSeq = 0;
  /** 搜過的內容結果（搜尋字 → 結果或錯誤訊息）。 */
  #contentCache = new Map<string, WikiContentSearch | string>();
  /** 拖曳中、可以調整順序的頁面。 */
  #dragPath: string | null = null;
  /** 正在請伺服器調整順序（一次一個，失敗時才放得回原位）。 */
  #reordering = false;

  constructor(wiki: W, host: WikiSectionHost<W>) {
    this.wiki = wiki;
    this.#host = host;
    this.#h = host.hooks;
    this.#prefs = this.#h.prefs(wiki.id);
    this.el = document.createElement("section");
    this.el.className = "wiki-group";
    this.el.dataset.wiki = wiki.id;

    // 組名列：Wiki 名稱（點了收合）、灰色的專案，右邊是這個 Wiki 的按鈕。
    this.#head = document.createElement("header");
    this.#head.className = "wiki-group-head";
    this.#toggleBtn = document.createElement("button");
    this.#toggleBtn.type = "button";
    this.#toggleBtn.className = "wiki-group-toggle";
    this.#nameEl = document.createElement("span");
    this.#nameEl.className = "wiki-group-name";
    this.#projectEl = document.createElement("span");
    this.#projectEl.className = "wiki-group-project";
    this.#toggleBtn.append(icon("chevron-down"), this.#nameEl, this.#projectEl);
    this.#toggleBtn.addEventListener("click", () => host.collapse(this, !this.collapsed));
    this.#newBtn = this.#tool("file-plus", t("新增頁面"), () => this.#h.create?.(this.wiki, null));
    this.#recentBtn = this.#tool("history", t("最近修改"), () => this.#h.recent?.(this.wiki, this.scope()));
    this.#recentBtn.title = t("這個 Wiki 最近誰改了哪幾頁");
    this.filterBtn = document.createElement("button");
    this.filterBtn.type = "button";
    this.#filterCount = document.createElement("span");
    this.#filterCount.className = "workitems-filter-count";
    this.#filterCount.hidden = true;
    this.filterBtn.append(icon("sliders-horizontal"), this.#filterCount);
    // 和工作項目的篩選同一種選單：可以打字找、「全部」一次勾或取消、「只選這個」，下面寫已選幾項。勾了馬上套用。
    this.#filter = new MultiSelect({
      label: t("顯示哪些最上層頁面"),
      all: "",
      button: this.filterBtn,
      live: true,
      caption: t("顯示哪些最上層頁面"),
      onChange: (paths) => this.#setShown(paths),
    });
    const tools = document.createElement("span");
    tools.className = "wiki-group-tools";
    tools.append(this.#newBtn, this.#recentBtn, this.filterBtn);
    this.#head.append(this.#toggleBtn, tools);

    this.status = document.createElement("p");
    this.status.className = "workitems-status wiki-group-status";
    this.#quick = document.createElement("div");
    this.#quick.className = "wiki-quick";
    this.#quick.hidden = true;
    this.#rootBar = document.createElement("div");
    this.#rootBar.className = "wiki-root";
    this.#rootBar.hidden = true;
    this.#list = document.createElement("ul");
    this.#list.className = "wiki-tree";
    this.#list.setAttribute("role", "tree");
    this.#list.setAttribute("aria-label", t("Wiki 頁面"));
    // 樹狀目錄在 Tab 順序裡只佔一個位置（目前聚焦的那一列）。
    this.#list.addEventListener("focusin", (e) => {
      const b = (e.target as HTMLElement).closest<HTMLButtonElement>(".wiki-page");
      if (b) this.#rove(b);
    });
    this.#content = document.createElement("section");
    this.#content.className = "wiki-content";
    this.#content.hidden = true;
    this.#body = document.createElement("div");
    this.#body.className = "wiki-group-body";
    this.#body.append(this.status, this.#quick, this.#rootBar, this.#list, this.#content);
    this.el.append(this.#head, this.#body);

    this.#list.addEventListener("contextmenu", (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>(".wiki-row")?.querySelector<HTMLElement>(".wiki-page");
      if (!b) return;
      e.preventDefault();
      host.menu(this, b.dataset.path!, e);
    });
    // 把頁面拖到文件裡，插入 `[頁面名稱](網址)`；樹狀目錄裡的頁面也可以拖到同一層的別的位置（調整順序）。
    this.el.addEventListener("dragstart", (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>(".wiki-page");
      if (!b || !e.dataTransfer) return;
      const path = b.dataset.path!;
      const link = this.#h.link?.(this.wiki, path);
      const extra = this.#h.dragData?.(this.wiki, path) ?? {};
      const reorder = this.#list.contains(b) && this.#canReorder();
      if (!link && !Object.keys(extra).length && !reorder) return;
      if (link) e.dataTransfer.setData("text/plain", link);
      for (const [type, value] of Object.entries(extra)) e.dataTransfer.setData(type, value);
      this.#dragPath = reorder ? path : null;
      e.dataTransfer.effectAllowed = reorder ? "copyMove" : "copy";
    });
    this.el.addEventListener("dragend", () => {
      this.#dragPath = null;
      this.#clearDrop();
    });
    this.#list.addEventListener("dragover", (e) => {
      const at = this.#dropAt(e);
      if (!at) return this.#clearDrop();
      e.preventDefault();
      e.dataTransfer!.dropEffect = "move";
      this.#clearDrop(at.row);
      at.row.dataset.drop = at.zone;
    });
    this.#list.addEventListener("dragleave", (e) => {
      if (!this.#list.contains(e.relatedTarget as Node)) this.#clearDrop();
    });
    this.#list.addEventListener("drop", (e) => {
      const at = this.#dropAt(e);
      const path = this.#dragPath;
      this.#dragPath = null;
      this.#clearDrop();
      if (!at || !path) return;
      e.preventDefault();
      // 同一層：直接調整順序；搬到別層（或搬進去當子頁面）：開改名或搬移的對話框確認。
      if (at.same) void this.#reorder(path, at.index);
      else this.#h.move?.(this.wiki, path, { parent: at.parent, index: at.index });
    });
    this.setWiki(wiki);
    this.#updateFilter();
  }

  /** 組名列上的小按鈕（只有圖示，名稱在滑鼠提示裡）。 */
  #tool(name: string, label: string, run: () => void): HTMLButtonElement {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "wiki-group-btn";
    b.title = label;
    b.setAttribute("aria-label", label);
    b.append(icon(name));
    b.addEventListener("click", run);
    return b;
  }

  /** Wiki 清單重新讀到時換上新的資料（名稱可能改了）。 */
  setWiki(wiki: W): void {
    this.wiki = wiki;
    this.#nameEl.textContent = wiki.name;
    this.#projectEl.textContent = needsProject(wiki) ? wiki.project : "";
    this.#projectEl.hidden = !needsProject(wiki);
    this.#newBtn.hidden = !this.canCreate();
    this.#recentBtn.hidden = !this.#h.recent;
  }

  /** 只勾一個 Wiki：不顯示組名列，篩選按鈕交給面板放。 */
  setSingle(single: boolean): void {
    this.#single = single;
    this.#head.hidden = single;
    this.el.classList.toggle("single", single);
    this.filterBtn.classList.add("wiki-filter-toggle");
    this.filterBtn.classList.toggle("workitems-filter-toggle", single);
    this.filterBtn.classList.toggle("wiki-group-btn", !single);
    if (!single) {
      if (this.status.parentElement !== this.#body) this.#body.prepend(this.status);
      const tools = this.#head.querySelector(".wiki-group-tools")!;
      if (this.filterBtn.parentElement !== tools) tools.append(this.filterBtn);
    }
    this.#applyCollapsed();
  }

  setCollapsed(collapsed: boolean): void {
    this.collapsed = collapsed;
    this.#applyCollapsed();
  }

  /** 收合的組只留組名列；搜尋時照樣列出這一組找到的頁面。 */
  #applyCollapsed(): void {
    const shut = !this.#single && this.collapsed && !this.#host.query();
    this.#body.hidden = shut;
    this.el.classList.toggle("collapsed", shut);
    this.#toggleBtn.setAttribute("aria-expanded", String(!shut));
    this.#toggleBtn.querySelector("svg")?.replaceWith(icon(shut ? "chevron-right" : "chevron-down"));
    // 名稱很長、被截掉時，完整的名稱與專案在滑鼠提示裡。
    const name = needsProject(this.wiki) ? t("{project}／{name}", { project: this.wiki.project, name: this.wiki.name }) : this.wiki.name;
    this.#toggleBtn.title = shut ? t("展開「{name}」", { name }) : t("收合「{name}」", { name });
  }

  /** 讀頁面樹；`quiet`：同一個 Wiki 的背景更新，畫面留著不清掉。 */
  async load(quiet = false): Promise<void> {
    const seq = ++this.#seq;
    const wiki = this.wiki;
    this.#prefs = this.#h.prefs(wiki.id);
    if (!quiet) {
      this.ready = false;
      this.pages = [];
      this.#list.replaceChildren();
      this.#quick.hidden = true;
      this.#rootBar.hidden = true;
      this.#renderContent("");
      this.status.textContent = t("讀取中…");
    }
    try {
      const pages = await this.#h.pages(wiki, () => {
        if (seq === this.#seq) void this.load(true);
      });
      if (seq !== this.#seq) return;
      this.pages = pages;
      this.ready = true;
      this.retry = null;
      this.render();
      this.#host.loaded(this);
    } catch (e) {
      if (seq !== this.#seq) return;
      this.retry = () => void this.load();
      showLoadError(this.status, e, this.retry);
    }
  }

  /** 不再顯示：還在讀的結果不要了。 */
  dispose(): void {
    this.#seq++;
    this.#contentSeq++;
    clearTimeout(this.#contentTimer);
    this.el.remove();
  }

  /** 忘掉搜過的內容（重新連線時）。 */
  forgetContent(): void {
    this.#contentCache.clear();
  }

  render(): void {
    this.#applyCollapsed();
    if (!this.ready) return;
    const raw = this.#host.query();
    const q = raw.toLowerCase();
    this.#renderQuick(!q);
    this.#updateFilter();
    if (!this.pages.length) {
      this.#rootBar.hidden = true;
      this.status.textContent = t("這個 Wiki 還沒有頁面");
      this.#list.replaceChildren();
      this.#renderContent("");
      return;
    }
    // 「只看這裡」或篩選了最上層頁面時，樹狀目錄與搜尋都只在這個範圍裡（篩選按鈕上的數字與提示說明藏了幾個）。
    const root = this.#root();
    this.#renderRoot(root);
    const top = root ? root.children : this.#topPages();
    if (q) {
      const found: WikiTreePage[] = [];
      const walk = (list: WikiTreePage[]) => {
        for (const p of list) {
          if (pageName(p.path).toLowerCase().includes(q)) found.push(p);
          walk(p.children);
        }
      };
      walk(this.#scope());
      this.status.textContent = found.length ? t("找到 {n} 頁", { n: found.length }) : t("找不到符合的頁面");
      // 只找了一部分（篩選了最上層頁面或「只看這裡」）而其他地方還有符合的：講清楚，並可以直接找整個 Wiki。
      let everywhere = 0;
      const count = (list: WikiTreePage[]) => {
        for (const p of list) {
          if (pageName(p.path).toLowerCase().includes(q)) everywhere++;
          count(p.children);
        }
      };
      count(this.pages);
      if (everywhere > found.length) {
        const all = document.createElement("button");
        all.type = "button";
        all.className = "btn btn-small wiki-search-all";
        all.textContent = t("找整個 Wiki（{n} 頁）", { n: everywhere });
        all.addEventListener("click", () => {
          this.#prefs.shown = [];
          this.setRoot(null);
        });
        this.status.textContent = found.length ? t("目前的範圍裡找到 {n} 頁", { n: found.length }) : t("目前的範圍裡找不到符合的頁面");
        this.status.append(" ", all);
      }
      this.#list.replaceChildren(...found.slice(0, MAX_RESULTS).map((p) => this.#row(p, 0, true)));
      this.#rove();
      this.#renderContent(raw);
      return;
    }
    this.#renderContent("");
    this.status.textContent = "";
    noteCopy(this.status, this.pages, () => {
      this.#h.forget?.();
      void this.load();
    });
    const rows: HTMLLIElement[] = [];
    const walk = (list: WikiTreePage[], depth: number) => {
      for (const p of list) {
        rows.push(this.#row(p, depth, false));
        if (this.#expanded.has(p.path)) walk(p.children, depth + 1);
      }
    };
    walk(top, 0);
    this.#list.replaceChildren(...rows);
    this.#rove();
  }

  find(path: string): WikiTreePage | null {
    const walk = (list: WikiTreePage[]): WikiTreePage | null => {
      for (const p of list) {
        if (p.path === path) return p;
        if (path.startsWith(`${p.path}/`)) return walk(p.children);
      }
      return null;
    };
    return walk(this.pages);
  }

  /** 「只看這裡」的資料夾（頁面不在了或沒有子頁面就當成沒有設定）。 */
  #root(): WikiTreePage | null {
    const path = this.#prefs.root;
    const page = path ? this.find(path) : null;
    return page?.children.length ? page : null;
  }

  rootPath(): string | null {
    return this.#root()?.path ?? null;
  }

  setRoot(path: string | null): void {
    this.#prefs.root = path ?? undefined;
    if (path) this.#expanded.add(path);
    this.#savePrefs();
    this.render();
  }

  /** 樹狀目錄上方：「只看這裡」的資料夾名稱（點一下開啟那一頁）與「返回整個 Wiki」。 */
  #renderRoot(root: WikiTreePage | null): void {
    this.#rootBar.hidden = !root;
    if (!root) return;
    const name = document.createElement("button");
    name.type = "button";
    name.className = "wiki-root-name";
    name.title = root.path.slice(1).replaceAll("/", " › ");
    name.append(icon("folder-open"), Object.assign(document.createElement("span"), { textContent: pageName(root.path) }));
    name.addEventListener("click", () => this.#host.pick(this.wiki, root.path));
    const back = document.createElement("button");
    back.type = "button";
    back.className = "wiki-hidden-show wiki-root-back";
    back.textContent = t("返回整個 Wiki");
    back.addEventListener("click", () => this.setRoot(null));
    this.#rootBar.replaceChildren(name, back);
  }

  /**
   * 樹狀目錄目前的範圍（頁面路徑，含底下的子頁面）：「只看這裡」的資料夾，或篩選後顯示的最上層頁面；
   * 顯示整個 Wiki 時是 null。最近修改等清單用它，才不會列出樹狀目錄裡藏起來的頁面。
   */
  scope(): string[] | null {
    const root = this.#root();
    if (root) return [root.path];
    const top = this.#topPages();
    return top.length < this.pages.length ? top.map((p) => p.path) : null;
  }

  /** 搜尋的範圍：「只看這裡」的資料夾（含它自己），或篩選後顯示的最上層頁面。 */
  #scope(): WikiTreePage[] {
    const root = this.#root();
    return root ? [root] : this.#topPages();
  }

  /** 篩選後要顯示的最上層頁面（勾的頁面都不在了，就全部顯示）。 */
  #topPages(): WikiTreePage[] {
    const shown = new Set(this.#prefs.shown ?? []);
    const top = this.pages.filter((p) => shown.has(p.path));
    return top.length ? top : this.pages;
  }

  #setShown(paths: string[]): void {
    // 全部勾選等於沒有篩選。
    this.#prefs.shown = paths.length >= this.pages.length ? [] : paths;
    this.#savePrefs();
    this.render();
  }

  /** 篩選按鈕：有隱藏頁面時標出數字；選單的選項是目前的最上層頁面。 */
  #updateFilter(): void {
    const hidden = this.pages.length - this.#topPages().length;
    const paths = new Set(this.pages.map((p) => p.path));
    this.#filter.setOptions(this.pages.map((p) => [p.path, pageName(p.path)]));
    // 勾的頁面都不在了等於沒有篩選；已經不在的頁面不列出來。
    this.#filter.value = hidden ? (this.#prefs.shown ?? []).filter((p) => paths.has(p)) : [];
    // 「只看這裡」時篩選最上層頁面沒有意義，先藏起來。
    this.filterBtn.hidden = this.pages.length < 2 || !!this.#root();
    this.filterBtn.classList.toggle("active", hidden > 0);
    this.#filterCount.hidden = !hidden;
    this.#filterCount.textContent = String(hidden);
    const label = hidden ? t("篩選：已隱藏 {n} 個最上層頁面", { n: hidden }) : t("篩選：只顯示勾選的最上層頁面");
    this.filterBtn.title = label;
    this.filterBtn.setAttribute("aria-label", label);
  }

  /** 「釘選」、樹狀目錄與「內容符合」裡所有的頁面按鈕（由上而下；收合時沒有）。 */
  buttons(): HTMLButtonElement[] {
    if (this.#body.hidden) return [];
    const quick = this.#quick.hidden ? [] : [...this.#quick.querySelectorAll<HTMLButtonElement>(".wiki-page")];
    const content = this.#content.hidden ? [] : [...this.#content.querySelectorAll<HTMLButtonElement>(".wiki-page")];
    return [...quick, ...this.#list.querySelectorAll<HTMLButtonElement>(".wiki-page"), ...content];
  }

  inTree(b: HTMLElement): boolean {
    return this.#list.contains(b);
  }

  /** 名稱搜尋結果下方的「內容符合」：停止輸入一下子後才搜尋，同樣的字不重複搜尋。 */
  #renderContent(text: string): void {
    clearTimeout(this.#contentTimer);
    const wiki = this.wiki;
    if (!this.#h.searchContent || [...text].length < CONTENT_MIN) {
      this.#contentSeq++;
      this.#content.hidden = true;
      this.#content.replaceChildren();
      return;
    }
    const heading = document.createElement("h3");
    heading.textContent = t("內容符合");
    const note = (message: string) => {
      const p = document.createElement("p");
      p.className = "wiki-content-note";
      p.textContent = message;
      this.#content.replaceChildren(heading, p);
      this.#content.hidden = false;
    };
    if (this.#host.contentOff.value) {
      note(t("伺服器沒有啟用 Wiki 內容搜尋（需要安裝 Search 擴充功能），目前只能搜尋頁面名稱"));
      return;
    }
    const key = text.toLowerCase();
    const cached = this.#contentCache.get(key);
    if (cached !== undefined) {
      if (typeof cached === "string") note(cached);
      else this.#showContent(heading, cached);
      return;
    }
    note(t("搜尋內容中…"));
    const seq = ++this.#contentSeq;
    this.#contentTimer = window.setTimeout(async () => {
      let result: WikiContentSearch | string;
      try {
        result = await this.#h.searchContent!(wiki, text);
      } catch (e) {
        result = String(e);
      }
      if (typeof result !== "string" && !result.available) this.#host.contentOff.value = true;
      else this.#contentCache.set(key, result);
      if (seq === this.#contentSeq) this.#renderContent(text);
    }, CONTENT_DELAY);
  }

  #showContent(heading: HTMLElement, found: WikiContentSearch): void {
    // 只列搜尋範圍裡的頁面（伺服器搜尋整個 Wiki）。
    const exists = new Set(flattenPages(this.#scope()));
    const results = found.results.filter((r) => exists.has(r.path));
    heading.textContent = t("內容符合（{n}）", { n: results.length });
    if (!results.length) {
      const p = document.createElement("p");
      p.className = "wiki-content-note";
      p.textContent = t("沒有頁面內容符合");
      this.#content.replaceChildren(heading, p);
      this.#content.hidden = false;
      return;
    }
    const current = this.#host.current(this.wiki.id);
    const ul = document.createElement("ul");
    for (const r of results) {
      const li = document.createElement("li");
      li.className = "wiki-row";
      const b = document.createElement("button");
      b.type = "button";
      b.className = "wiki-page";
      b.dataset.path = r.path;
      b.title = r.path;
      b.draggable = !!(this.#h.link || this.#h.dragData);
      b.tabIndex = -1;
      const name = document.createElement("span");
      name.className = "wiki-name";
      name.textContent = pageName(r.path);
      b.append(name);
      const where = r.path.slice(1, r.path.lastIndexOf("/"));
      if (where) {
        const meta = document.createElement("span");
        meta.className = "wiki-where";
        meta.textContent = where;
        b.append(meta);
      }
      const parts = snippetParts(r.snippet);
      if (parts.length) {
        const snip = document.createElement("span");
        snip.className = "wiki-snippet";
        for (const part of parts) {
          if (!part.hit) snip.append(part.text);
          else {
            const mark = document.createElement("mark");
            mark.textContent = part.text;
            snip.append(mark);
          }
        }
        b.append(snip);
      }
      if (r.path === current) b.setAttribute("aria-current", "true");
      b.addEventListener("click", () => this.#host.pick(this.wiki, r.path));
      li.append(b);
      ul.append(li);
    }
    this.#content.replaceChildren(heading, ul);
    this.#content.hidden = false;
  }

  /** 樹狀目錄裡只有 `active`（沒給就是目前的頁面或第一列）可以用 Tab 移到。 */
  #rove(active?: HTMLButtonElement): void {
    const buttons = [...this.#list.querySelectorAll<HTMLButtonElement>(".wiki-page")];
    const target = active ?? buttons.find((b) => b.getAttribute("aria-current") === "true") ?? buttons[0];
    for (const b of buttons) {
      b.tabIndex = b === target ? 0 : -1;
      // 列上的小按鈕（新增子頁面、下載、釘選）也只有這一列的在 Tab 順序裡，不然每一列多三站，要按幾百次才出得去。
      for (const extra of b.closest(".wiki-row")?.querySelectorAll<HTMLButtonElement>(".wiki-add, .wiki-pin") ?? []) extra.tabIndex = b === target ? 0 : -1;
    }
  }

  focusPage(path: string): void {
    this.#list.querySelector<HTMLButtonElement>(`.wiki-page[data-path="${CSS.escape(path)}"]`)?.focus();
  }

  #row(page: WikiTreePage, depth: number, flat: boolean): HTMLLIElement {
    const li = document.createElement("li");
    li.setAttribute("role", "treeitem");
    li.className = "wiki-row";
    li.style.setProperty("--depth", String(depth));
    const open = this.#expanded.has(page.path);
    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "wiki-toggle";
    toggle.tabIndex = -1;
    if (!flat && page.children.length) {
      li.setAttribute("aria-expanded", String(open));
      toggle.append(icon(open ? "chevron-down" : "chevron-right"));
      toggle.setAttribute("aria-label", open ? t("收合") : t("展開"));
      toggle.addEventListener("click", () => this.toggle(page.path));
    } else toggle.disabled = true;
    const b = document.createElement("button");
    b.type = "button";
    b.className = "wiki-page";
    b.dataset.path = page.path;
    b.title = page.path;
    b.draggable = !!(this.#h.link || this.#h.dragData || this.#h.reorder);
    const name = document.createElement("span");
    name.className = "wiki-name";
    name.textContent = pageName(page.path);
    b.append(name);
    if (flat) {
      const where = page.path.slice(0, page.path.lastIndexOf("/"));
      if (where) {
        const meta = document.createElement("span");
        meta.className = "wiki-where";
        meta.textContent = where.slice(1);
        b.append(meta);
      }
    }
    if (page.path === this.#host.current(this.wiki.id)) b.setAttribute("aria-current", "true");
    b.addEventListener("click", () => {
      if (!flat && page.children.length && !open) this.toggle(page.path);
      this.#host.pick(this.wiki, page.path);
    });
    li.append(toggle, b);
    if (this.#h.download) {
      // 不佔位置（見 styles.css 的 `.wiki-over`）：放在一個寬度是 0 的格子裡，往左蓋在名稱的尾端。
      const over = document.createElement("span");
      over.className = "wiki-over";
      over.append(this.#downloadButton(page));
      li.append(over);
    }
    if (this.canCreate()) li.append(this.#addButton(page.path));
    li.append(this.#pinButton(page.path));
    return li;
  }

  canCreate(): boolean {
    return !!this.#h.create && (this.#h.canCreate?.(this.wiki) ?? true);
  }

  /** 可以改名或搬移：和新增頁面一樣只限專案 Wiki。 */
  canMove(): boolean {
    return !!this.#h.move && this.canCreate();
  }

  /** 可以調整順序：專案 Wiki、顯示樹狀目錄時（搜尋結果是平的清單，不能排）。 */
  #canReorder(): boolean {
    return !!this.#h.reorder && (this.#h.canCreate?.(this.wiki) ?? true) && !this.#host.query();
  }

  /** 同一層裡上一頁或下一頁（篩選藏起來的最上層頁面跳過）；不能排序或已經在最前／最後時回傳 null。 */
  neighbor(path: string, step: -1 | 1): string | null {
    if (!this.#canReorder()) return null;
    const all = siblingsOf(this.pages, path);
    if (!all) return null;
    const shown = all === this.pages ? this.#topPages() : all;
    const i = shown.findIndex((p) => p.path === path);
    return i < 0 ? null : (shown[i + step]?.path ?? null);
  }

  /** 往上或往下移一個位置。 */
  step(path: string, step: -1 | 1): void {
    const target = this.neighbor(path, step);
    const index = target === null ? null : dropIndex(this.pages, path, target, step > 0);
    if (index !== null) void this.#reorder(path, index);
  }

  /**
   * 拖曳中的頁面放在哪裡：一列的上面三成是前面、下面三成是後面、中間是搬進去當子頁面
   * （展開著的頁面下半部也是搬進去，線畫在它和子頁面之間會看起來像放進去）。
   * 同一層的前後只是調整順序（`same`）；別層的前後、搬進去要能搬移才行。自己和底下的子頁面不能放。
   */
  #dropAt(e: DragEvent): { row: HTMLElement; zone: "before" | "after" | "into"; parent: string | null; index: number; same: boolean } | null {
    const drag = this.#dragPath;
    const row = (e.target as HTMLElement).closest<HTMLElement>(".wiki-row");
    const path = row?.querySelector<HTMLElement>(".wiki-page")?.dataset.path;
    if (!drag || !row || !path || path === drag || path.startsWith(`${drag}/`)) return null;
    const r = row.getBoundingClientRect();
    const y = (e.clientY - r.top) / r.height;
    const canMove = this.canMove();
    let zone: "before" | "after" | "into" = y < 0.3 ? "before" : y > 0.7 ? "after" : "into";
    if (zone === "into" && !canMove) zone = y < 0.5 ? "before" : "after";
    if (zone === "after" && row.getAttribute("aria-expanded") === "true") {
      if (!canMove) return null;
      zone = "into";
    }
    if (zone === "into") {
      // 已經是它的子頁面：不用搬。
      if (parentOf(drag) === path) return null;
      return { row, zone, parent: path, index: this.find(path)?.children.length ?? 0, same: false };
    }
    if (parentOf(path) === parentOf(drag)) {
      const index = dropIndex(this.pages, drag, path, zone === "after");
      return index === null ? null : { row, zone, parent: parentOf(path) || null, index, same: true };
    }
    if (!canMove) return null;
    const at = siblingsOf(this.pages, path)?.findIndex((p) => p.path === path) ?? -1;
    if (at < 0) return null;
    return { row, zone, parent: parentOf(path) || null, index: zone === "after" ? at + 1 : at, same: false };
  }

  /** 清掉放下位置的線（`keep` 那一列留著）。 */
  #clearDrop(keep?: HTMLElement): void {
    for (const r of this.#list.querySelectorAll<HTMLElement>("[data-drop]")) if (r !== keep) delete r.dataset.drop;
  }

  /** 先在畫面上排好（不用等伺服器），再請伺服器調整；失敗時放回原位。 */
  async #reorder(path: string, index: number): Promise<void> {
    const wiki = this.wiki;
    if (!this.#h.reorder || this.#reordering) return;
    const pages = this.pages;
    const from = movePage(pages, path, index);
    if (from < 0 || from === index) return;
    this.#reordering = true;
    const focused = this.#list.contains(document.activeElement);
    const redraw = () => {
      this.render();
      if (focused) this.focusPage(path);
    };
    redraw();
    try {
      await this.#h.reorder(wiki, path, index);
    } catch {
      // 錯誤訊息由 `reorder` 顯示；這段時間重新讀過頁面樹就不用放回去了。
      if (this.pages === pages) {
        movePage(pages, path, from);
        redraw();
      }
    } finally {
      this.#reordering = false;
    }
  }

  /** 「新增子頁面」的按鈕（滑鼠移到列上才出現）。 */
  #addButton(path: string): HTMLButtonElement {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "wiki-add";
    const label = t("在「{name}」底下新增子頁面", { name: pageName(path) });
    b.title = label;
    b.setAttribute("aria-label", label);
    b.append(icon("plus"));
    b.addEventListener("click", () => this.#h.create?.(this.wiki, path));
    return b;
  }

  /** 「下載到電腦」的按鈕（滑鼠移到列上才出現）；有子頁面的會連同底下的頁面一起下載。 */
  #downloadButton(page: WikiTreePage): HTMLButtonElement {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "wiki-add wiki-download";
    const name = pageName(page.path);
    const label = page.children.length ? t("把「{name}」和底下的頁面下載到電腦…", { name }) : t("把「{name}」下載到電腦…", { name });
    b.title = label;
    b.setAttribute("aria-label", label);
    b.append(icon("download"));
    b.addEventListener("click", () => this.#h.download?.(this.wiki, page.path));
    return b;
  }

  /** 釘選／取消釘選的按鈕（滑鼠移到列上才出現；已釘選的一直顯示）。 */
  #pinButton(path: string): HTMLButtonElement {
    const pinned = this.isPinned(path);
    const b = document.createElement("button");
    b.type = "button";
    b.className = "wiki-pin";
    b.classList.toggle("pinned", pinned);
    const labels = this.#h.pins?.labels ?? [t("釘選這一頁"), t("取消釘選")];
    const label = pinned ? labels[1] : labels[0];
    b.title = label;
    b.setAttribute("aria-label", label);
    b.setAttribute("aria-pressed", String(pinned));
    b.append(icon(pinned ? "pin-off" : "pin"));
    b.addEventListener("click", () => this.togglePin(path));
    return b;
  }

  isPinned(path: string): boolean {
    const pins = this.#h.pins;
    if (pins) return pins.has(this.wiki, path);
    return this.#prefs.pinned.includes(path);
  }

  togglePin(path: string): void {
    if (this.#h.pins) {
      this.#h.pins.toggle(this.wiki, path);
      this.render();
      return;
    }
    const pinned = this.#prefs.pinned;
    this.#prefs.pinned = pinned.includes(path) ? pinned.filter((p) => p !== path) : [...pinned, path].slice(-PINNED_LIMIT);
    this.#savePrefs();
    this.render();
  }

  #savePrefs(): void {
    this.#h.savePrefs(this.wiki.id, this.#prefs);
  }

  /**
   * 樹狀目錄上方的「已釘選」（搜尋時不顯示；已刪除的頁面不列出）。釘選放在別的地方（圖示列）時不顯示。
   * 不列「最近看過」：看過的頁面開在分頁裡，切到分頁時樹上也會標出它在哪裡。
   */
  #renderQuick(show: boolean): void {
    const exists = new Set(flattenPages(this.pages));
    const pinned = this.#h.pins ? [] : this.#prefs.pinned.filter((p) => exists.has(p));
    if (!pinned.length) {
      this.#quick.replaceChildren();
      this.#quick.hidden = true;
      return;
    }
    const current = this.#host.current(this.wiki.id);
    const box = document.createElement("section");
    const h = document.createElement("h3");
    h.textContent = t("已釘選");
    const ul = document.createElement("ul");
    for (const path of pinned) {
      const li = document.createElement("li");
      li.className = "wiki-row";
      const b = document.createElement("button");
      b.type = "button";
      b.className = "wiki-page";
      b.dataset.path = path;
      b.title = path.slice(1).replaceAll("/", " › ");
      b.draggable = !!(this.#h.link || this.#h.dragData);
      const name = document.createElement("span");
      name.className = "wiki-name";
      name.textContent = pageName(path);
      b.append(name);
      // 只標上一層（完整位置在滑鼠提示裡），一列放得下，清單才整齊。
      const parent = path.slice(0, path.lastIndexOf("/"));
      if (parent) {
        const meta = document.createElement("span");
        meta.className = "wiki-where";
        meta.textContent = pageName(parent);
        b.append(meta);
      }
      if (path === current) b.setAttribute("aria-current", "true");
      b.addEventListener("click", () => this.#host.pick(this.wiki, path));
      li.append(b, this.#pinButton(path));
      ul.append(li);
    }
    box.append(h, ul);
    this.#quick.replaceChildren(box);
    this.#quick.hidden = !show;
  }

  toggle(path: string): void {
    if (this.#expanded.has(path)) this.#expanded.delete(path);
    else this.#expanded.add(path);
    this.render();
  }

  /** 標出目前開著的頁面（`path` 是 null 時都不標）；展開它所在的資料夾。 */
  mark(path: string | null): void {
    if (path) {
      let changed = false;
      for (let i = path.indexOf("/", 1); i > 0; i = path.indexOf("/", i + 1)) {
        const parent = path.slice(0, i);
        if (!this.#expanded.has(parent)) {
          this.#expanded.add(parent);
          changed = true;
        }
      }
      if (changed && !this.#host.query()) this.render();
    }
    for (const b of this.#body.querySelectorAll<HTMLElement>(".wiki-page")) {
      if (path !== null && b.dataset.path === path) b.setAttribute("aria-current", "true");
      else b.removeAttribute("aria-current");
    }
  }

  /** 樹上目前的頁面捲到看得到的地方。 */
  scrollToCurrent(): void {
    this.#list.querySelector<HTMLElement>('.wiki-page[aria-current="true"]')?.scrollIntoView({ block: "nearest" });
  }
}
