/**
 * 側邊欄的 Azure DevOps Wiki：勾選要看的 Wiki（可以同時勾好幾個，每個 Wiki 一組樹狀目錄）、
 * 搜尋頁面名稱與內容（所有勾選的 Wiki 一起搜），點一下頁面在主要區域以唯讀方式開啟。
 * 每一組的內容見 wiki-section.ts；只勾一個時不顯示組名，看起來和以前只能選一個時一樣。
 */
import { t } from "../i18n.ts";
import { needsProject, pickWikis, pickerOrder } from "../wiki-groups.ts";
import { icon } from "./icons.ts";
import { setupMenu } from "./menu.ts";
import { MultiSelect } from "./multi-select.ts";
import { showLoadError } from "./issues-panel.ts";
import { WikiSection } from "./wiki-section.ts";

export interface WikiInfo {
  id: string;
  name: string;
  project: string;
}

export interface WikiTreePage {
  path: string;
  children: WikiTreePage[];
}

export interface WikiPanelHooks<W extends WikiInfo> {
  /** 讀 Wiki 清單、頁面樹；有副本時可以先回傳副本，背景讀完再呼叫 `update`（重新整理）。 */
  wikis(update: () => void): Promise<W[]>;
  pages(wiki: W, update: () => void): Promise<WikiTreePage[]>;
  /** 按「重試」時先忘掉剛讀到的結果（一定向伺服器讀）。 */
  forget?(): void;
  /** 在主要區域開啟頁面。 */
  open(wiki: W, path: string): void;
  /** 勾選的 Wiki（id，照顯示的順序）。 */
  load(): string[];
  save(ids: string[]): void;
  /** 收合起來的組（Wiki id）。 */
  collapsed?: { load(): string[]; save(ids: string[]): void };
  /** 每個 Wiki 各自記住的釘選頁面、顯示哪些最上層頁面。 */
  prefs(wikiId: string): WikiPrefs;
  savePrefs(wikiId: string, prefs: WikiPrefs): void;
  /** 拖曳頁面時帶的 Markdown 連結（拖到文件裡插入）；沒有網址時回傳 null。 */
  link?(wiki: W, path: string): string | null;
  /** 搜尋頁面內容（`path` 是頁面路徑）；伺服器沒有搜尋功能時 `available` 是 false。 */
  searchContent?(wiki: W, text: string): Promise<WikiContentSearch>;
  /** 新增頁面：`parent` 是上層頁面（null 是最上層）；不能新增的 Wiki（例如程式碼 Wiki）回傳 false 時不顯示按鈕。 */
  create?(wiki: W, parent: string | null): void;
  /** 這個 Wiki 的最近修改（誰改了哪幾頁）；`scope` 是樹狀目錄目前的範圍（見 `scope()`）。 */
  recent?(wiki: W, scope: string[] | null): void;
  /** 哪些頁面連到這一頁。 */
  backlinks?(wiki: W, path: string): void;
  /** 下載到電腦（有子頁面的連同底下的頁面）：每一列的按鈕、右鍵選單。 */
  download?(wiki: W, path: string): void;
  canCreate?(wiki: W): boolean;
  /**
   * 調整頁面在同一層的順序（`index` 從 0 算起，是搬完之後的位置）：拖曳、右鍵選單「往上移／往下移」、Alt+↑／↓。
   * 失敗時丟出錯誤（面板放回原位）。沒給，或 `canCreate` 是 false 的 Wiki（例如程式碼 Wiki）不能排序。
   */
  reorder?(wiki: W, path: string, index: number): Promise<void>;
  /**
   * 改名或搬移（右鍵選單「改名或搬移…」；拖曳到別的頁面中間＝搬進去當子頁面、拖到別層的前後＝搬到那一層）。
   * `to` 是拖曳時放下的位置（上層頁面，null 是最上層；在那一層排第幾個）。
   */
  move?(wiki: W, path: string, to?: { parent: string | null; index: number }): void;
  /** 釘選放在別的地方（例如左側圖示列）：給了就用它，面板上不列「已釘選」。 */
  pins?: WikiPins<W>;
  /** 拖曳頁面時另外帶的資料（型別 → 內容），例如拖到圖示列變成捷徑。 */
  dragData?(wiki: W, path: string): Record<string, string>;
}

export interface WikiPins<W> {
  has(wiki: W, path: string): boolean;
  toggle(wiki: W, path: string): void;
  /** 釘選按鈕的說明：[還沒釘選時, 已釘選時]。 */
  labels: [string, string];
}

export interface WikiContentSearch {
  available: boolean;
  results: { path: string; snippet: string }[];
}

export interface WikiPrefs {
  pinned: string[];
  /** 樹狀目錄只顯示這些最上層頁面（沒有或空的就是全部顯示）。 */
  shown?: string[];
  /** 「只看這裡」：樹狀目錄從這個頁面底下開始（沒有就是整個 Wiki）。 */
  root?: string;
}


export class WikiPanel<W extends WikiInfo> {
  #h: WikiPanelHooks<W>;
  /** 勾選要看哪些 Wiki。 */
  #picker: MultiSelect;
  /** 只勾一個 Wiki 時的「新增頁面」「最近修改」（勾好幾個時每一組的組名列上各有一份）。 */
  #newBtn: HTMLButtonElement;
  #recentBtn: HTMLButtonElement;
  #input: HTMLInputElement;
  #searchRow: HTMLElement;
  /** Wiki 清單的讀取中、錯誤；只勾一個 Wiki 時換成那一組的狀態（同一個位置）。 */
  #status: HTMLElement;
  #statusSlot: HTMLElement;
  #groups: HTMLElement;
  #wikis: W[] = [];
  #sections: WikiSection<W>[] = [];
  #current: { wiki: string; path: string } | null = null;
  /** 要標出的頁面（`reveal`），Wiki 清單或頁面還沒讀到時先記著，讀到後再標。 */
  #pendingReveal: { wiki: string; path: string } | null = null;
  #seq = 0;
  #loaded = false;
  /** Wiki 清單讀取失敗時要重做的事（網路恢復時再試一次）。 */
  #retry: (() => void) | null = null;
  #contentOff = { value: false };
  /** 樹狀目錄的右鍵選單（對哪一組的哪一頁）。 */
  #menuAnchor: HTMLButtonElement;
  #menuSection: WikiSection<W> | null = null;
  #menuPath: string | null = null;

  constructor(el: HTMLElement, hooks: WikiPanelHooks<W>) {
    this.#h = hooks;
    el.classList.add("workitems", "wiki-panel");
    const bar = document.createElement("div");
    bar.className = "workitems-filters wiki-filters";
    // 勾選要看的 Wiki（可以打字找、「只選這個」）；勾著的排在選單最上面。
    this.#picker = new MultiSelect({
      label: "Wiki",
      all: t("所有 Wiki"),
      caption: t("勾選要看的 Wiki（可以同時看好幾個）"),
      onChange: (ids) => this.#choose(ids.length ? ids : this.#wikis.map((w) => w.id)),
    });
    this.#picker.el.classList.add("wiki-picker");
    this.#newBtn = this.#bigButton("file-plus", t("新增頁面"), "wiki-new", () => {
      const s = this.#sections[0];
      if (s) this.#h.create?.(s.wiki, null);
    });
    this.#recentBtn = this.#bigButton("history", t("最近修改"), "wiki-new wiki-recent", () => {
      const s = this.#sections[0];
      if (s) this.#h.recent?.(s.wiki, s.scope());
    });
    this.#recentBtn.title = t("這個 Wiki 最近誰改了哪幾頁");
    const actions = document.createElement("div");
    actions.className = "wiki-actions";
    actions.append(this.#newBtn, this.#recentBtn);
    bar.append(this.#picker.el, actions);
    this.#input = document.createElement("input");
    this.#input.type = "search";
    this.#input.className = "workitems-search";
    const searchLabel = hooks.searchContent ? t("搜尋頁面名稱與內容") : t("搜尋頁面名稱");
    this.#input.placeholder = searchLabel;
    this.#input.setAttribute("aria-label", searchLabel);
    this.#input.addEventListener("input", () => {
      for (const s of this.#sections) s.render();
    });
    // ↓ 從搜尋框移到清單。
    this.#input.addEventListener("keydown", (e) => {
      if (e.key !== "ArrowDown" || e.isComposing) return;
      const first = this.#pageButtons()[0];
      if (!first) return;
      e.preventDefault();
      first.focus();
    });
    this.#searchRow = document.createElement("div");
    this.#searchRow.className = "workitems-searchrow";
    this.#searchRow.append(this.#input);
    this.#status = document.createElement("p");
    this.#status.className = "workitems-status";
    this.#statusSlot = document.createElement("div");
    this.#statusSlot.className = "wiki-status-slot";
    this.#statusSlot.append(this.#status);
    this.#groups = document.createElement("div");
    this.#groups.className = "wiki-groups";
    this.#groups.addEventListener("keydown", (e) => this.#keydown(e));
    // 樹狀目錄的右鍵選單：只看這裡、新增子頁面、釘選。
    this.#menuAnchor = document.createElement("button");
    this.#menuAnchor.type = "button";
    this.#menuAnchor.className = "insert-anchor";
    this.#menuAnchor.tabIndex = -1;
    this.#menuAnchor.id = `wiki-menu-${Math.random().toString(36).slice(2)}`;
    document.body.append(this.#menuAnchor);
    const at = () => (this.#menuSection && this.#menuPath ? { s: this.#menuSection, path: this.#menuPath } : null);
    setupMenu(this.#menuAnchor, null, [
      {
        label: t("只看這裡"),
        icon: "folder-open",
        when: () => {
          const m = at();
          return !!m && !!m.s.find(m.path)?.children.length && m.path !== m.s.rootPath();
        },
        run: () => at()?.s.setRoot(this.#menuPath),
      },
      { label: t("顯示整個 Wiki"), icon: "list-tree", when: () => !!this.#menuSection?.rootPath(), run: () => this.#menuSection?.setRoot(null) },
      "-",
      {
        label: t("新增子頁面…"),
        icon: "file-plus",
        when: () => !!at()?.s.canCreate(),
        run: () => {
          const m = at();
          if (m) this.#h.create?.(m.s.wiki, m.path);
        },
      },
      {
        label: t("改名或搬移…"),
        icon: "text-cursor-input",
        when: () => !!at()?.s.canMove(),
        run: () => {
          const m = at();
          if (m) this.#h.move?.(m.s.wiki, m.path);
        },
      },
      {
        label: t("往上移"),
        icon: "arrow-up",
        when: () => {
          const m = at();
          return !!m && m.s.neighbor(m.path, -1) !== null;
        },
        run: () => {
          const m = at();
          if (m) m.s.step(m.path, -1);
        },
      },
      {
        label: t("往下移"),
        icon: "arrow-down",
        when: () => {
          const m = at();
          return !!m && m.s.neighbor(m.path, 1) !== null;
        },
        run: () => {
          const m = at();
          if (m) m.s.step(m.path, 1);
        },
      },
      {
        label: t("哪些頁面連到這一頁…"),
        icon: "link-2",
        when: () => !!this.#h.backlinks && !!at(),
        run: () => {
          const m = at();
          if (m) this.#h.backlinks?.(m.s.wiki, m.path);
        },
      },
      {
        label: t("下載到電腦…"),
        icon: "download",
        when: () => !!this.#h.download && !!at(),
        run: () => {
          const m = at();
          if (m) this.#h.download?.(m.s.wiki, m.path);
        },
      },
      {
        label: this.#h.pins?.labels[0] ?? t("釘選這一頁"),
        icon: "pin",
        when: () => {
          const m = at();
          return !!m && !m.s.isPinned(m.path);
        },
        run: () => {
          const m = at();
          if (m) m.s.togglePin(m.path);
        },
      },
      {
        label: this.#h.pins?.labels[1] ?? t("取消釘選"),
        icon: "pin-off",
        when: () => {
          const m = at();
          return !!m && m.s.isPinned(m.path);
        },
        run: () => {
          const m = at();
          if (m) m.s.togglePin(m.path);
        },
      },
    ]);
    // 各組放在同一個會捲動的區塊：上面的 Wiki 選單與搜尋框留在原地，
    // 展開頁面、清單變長時這裡出現捲軸（面板本身不捲，以前清單超出的部分直接被切掉）。
    const scroll = document.createElement("div");
    scroll.className = "wiki-scroll";
    scroll.append(this.#groups);
    scroll.addEventListener("scroll", () => scroll.classList.toggle("scrolled", scroll.scrollTop > 0), { passive: true });
    el.append(bar, this.#searchRow, this.#statusSlot, scroll);
    this.#layout();
  }

  /** 面板上方有文字的按鈕（只勾一個 Wiki 時）。 */
  #bigButton(name: string, label: string, className: string, run: () => void): HTMLButtonElement {
    const b = document.createElement("button");
    b.type = "button";
    b.className = className;
    b.title = label;
    b.setAttribute("aria-label", label);
    b.append(icon(name), Object.assign(document.createElement("span"), { textContent: label }));
    b.hidden = true;
    b.addEventListener("click", run);
    return b;
  }

  /** 第一次顯示面板時才讀取。 */
  shown(): void {
    if (!this.#loaded) void this.refresh();
    // 面板藏著時標出的頁面捲不過去：顯示出來後再捲到看得到的地方。
    else requestAnimationFrame(() => this.#scrollToCurrent());
  }

  #scrollToCurrent(): void {
    const id = this.#current?.wiki;
    this.#sections.find((s) => s.wiki.id === id)?.scrollToCurrent();
  }

  /** 連線狀態改變時清掉舊的內容。 */
  reset(): void {
    this.#loaded = false;
    this.#seq++;
    this.#wikis = [];
    this.#setSections([]);
    this.#picker.setOptions([]);
    this.#picker.value = [];
    this.#status.textContent = "";
    this.#contentOff.value = false;
    this.#layout();
  }

  /** 重新讀取 Wiki 清單與勾選的 Wiki 的頁面（各組一起讀）。 */
  async refresh(quiet = false): Promise<void> {
    this.#loaded = true;
    const seq = ++this.#seq;
    if (!quiet || !this.#sections.length) this.#status.textContent = t("讀取中…");
    try {
      const wikis = await this.#h.wikis(() => {
        if (seq === this.#seq) void this.refresh(true);
      });
      if (seq !== this.#seq) return;
      this.#wikis = wikis;
      this.#retry = null;
      this.#status.textContent = wikis.length ? "" : t("這個組織（或集合）還沒有任何 Wiki");
      // 等著要標出的頁面在沒勾的 Wiki：先加進來（不存，下次打開還是原本勾的）。
      const saved = this.#sections.length ? this.#sections.map((s) => s.wiki.id) : this.#h.load();
      const ids = pickWikis(wikis, saved, this.#pendingReveal?.wiki ?? null);
      await this.#show(ids, quiet);
    } catch (e) {
      if (seq !== this.#seq) return;
      // 下次打開面板時再試一次。
      this.#loaded = false;
      this.#retry = () => void this.refresh();
      this.#setSections([]);
      this.#layout();
      showLoadError(this.#status, e, this.#retry);
    }
  }

  /** 在選單勾選了別的 Wiki。 */
  #choose(ids: string[]): void {
    const picked = pickWikis(this.#wikis, ids);
    this.#h.save(picked);
    void this.#show(picked, false);
  }

  /** 顯示這幾個 Wiki（已經在的組留著，`quiet` 時只在背景更新）；新的組一起讀頁面。 */
  async #show(ids: string[], quiet: boolean): Promise<void> {
    const byId = new Map(this.#wikis.map((w) => [w.id, w]));
    const old = new Map(this.#sections.map((s) => [s.wiki.id, s]));
    const collapsed = new Set(this.#h.collapsed?.load() ?? []);
    const loads: Promise<void>[] = [];
    const next = ids.flatMap((id) => {
      const wiki = byId.get(id);
      if (!wiki) return [];
      let s = old.get(id);
      if (s) {
        s.setWiki(wiki);
        // 已經讀到的組只在背景更新（重新整理時不清掉畫面）。
        loads.push(s.load(quiet || s.ready));
      } else {
        s = this.#section(wiki);
        s.setCollapsed(collapsed.has(id));
        loads.push(s.load());
      }
      return [s];
    });
    this.#setSections(next);
    this.#picker.setOptions(pickerOrder(this.#wikis, ids).map((w) => [w.id, this.#label(w)]));
    this.#picker.value = ids;
    this.#picker.hidden = this.#wikis.length < 2;
    this.#layout();
    await Promise.all(loads);
  }

  #label(w: W): string {
    return needsProject(w) ? t("{project}／{name}", { project: w.project, name: w.name }) : w.name;
  }

  #section(wiki: W): WikiSection<W> {
    return new WikiSection(wiki, {
      hooks: this.#h,
      query: () => this.#input.value.trim(),
      current: (id) => (this.#current?.wiki === id ? this.#current.path : null),
      pick: (w, path) => {
        this.#mark(w.id, path);
        this.#h.open(w, path);
      },
      menu: (s, path, e) => this.#openMenu(s, path, e),
      collapse: (s, collapsed) => {
        s.setCollapsed(collapsed);
        const ids = new Set(this.#h.collapsed?.load() ?? []);
        if (collapsed) ids.add(s.wiki.id);
        else ids.delete(s.wiki.id);
        this.#h.collapsed?.save([...ids]);
      },
      loaded: (s) => {
        const pending = this.#pendingReveal;
        if (pending && pending.wiki === s.wiki.id) {
          this.#pendingReveal = null;
          this.#mark(s.wiki.id, pending.path);
          this.#scrollToCurrent();
        } else if (this.#current?.wiki === s.wiki.id) s.mark(this.#current.path);
      },
      contentOff: this.#contentOff,
    });
  }

  /** 換上這些組（拿掉的組丟掉，順序照 `next`）。 */
  #setSections(next: WikiSection<W>[]): void {
    for (const s of this.#sections) if (!next.includes(s)) s.dispose();
    this.#sections = next;
    // 順序沒變時不搬動（搬動會讓樹上的焦點不見）。
    const same = next.length === this.#groups.children.length && next.every((s, i) => this.#groups.children[i] === s.el);
    if (!same) this.#groups.replaceChildren(...next.map((s) => s.el));
  }

  /** 只勾一個 Wiki 時：不顯示組名列，按鈕、篩選與狀態放在面板上方（和以前一樣）；好幾個時各組自己有。 */
  #layout(): void {
    const single = this.#sections.length === 1 ? this.#sections[0] : null;
    for (const s of this.#sections) s.setSingle(s === single);
    this.#newBtn.hidden = !single?.canCreate();
    this.#recentBtn.hidden = !single || !this.#h.recent;
    // 搜尋框本身不搬動（搬動會失去焦點），只換右邊的篩選按鈕。
    for (const b of [...this.#searchRow.children]) if (b !== this.#input && b !== single?.filterBtn) b.remove();
    if (single && single.filterBtn.parentElement !== this.#searchRow) this.#searchRow.append(single.filterBtn);
    const status = single ? single.status : this.#status;
    if (this.#statusSlot.firstElementChild !== status) this.#statusSlot.replaceChildren(status);
    this.#groups.classList.toggle("multi", this.#sections.length > 1);
  }

  #openMenu(s: WikiSection<W>, path: string, e: MouseEvent): void {
    this.#menuSection = s;
    this.#menuPath = path;
    // 用鍵盤（選單鍵、Shift+F10）開啟時沒有滑鼠位置，放在那一列下面。
    const b = (e.target as HTMLElement).closest<HTMLElement>(".wiki-row")?.querySelector<HTMLElement>(".wiki-page");
    const r = (b ?? (e.target as HTMLElement)).getBoundingClientRect();
    const x = e.clientX || r.left + 16;
    const y = e.clientY || r.bottom;
    Object.assign(this.#menuAnchor.style, { left: `${x}px`, top: `${y}px`, width: "0px", height: "0px" });
    const open = () => {
      if (!document.getElementById(`${this.#menuAnchor.id}-popover`)?.matches(":popover-open")) this.#menuAnchor.click();
    };
    // Linux 在按下右鍵時就觸發 contextmenu：等放開再開，免得放開時被當成點在選單外。
    if (e.buttons & 2) window.addEventListener("pointerup", () => setTimeout(open), { once: true });
    else open();
  }

  /** 上次讀取失敗就重新讀取（網路恢復、切回視窗時呼叫）。 */
  retryFailed(): void {
    const retry = this.#retry;
    this.#retry = null;
    if (retry) return retry();
    for (const s of this.#sections) {
      const r = s.retry;
      s.retry = null;
      r?.();
    }
  }

  /** 游標移到搜尋框（選取原本的字，直接打字就換掉）。 */
  focusSearch(): void {
    this.#input.focus();
    this.#input.select();
  }

  /** 勾選的 Wiki（照顯示的順序）。 */
  get wikis(): W[] {
    return this.#sections.map((s) => s.wiki);
  }

  /** 這個 Wiki 有沒有在面板上。 */
  has(wikiId: string): boolean {
    return this.#sections.some((s) => s.wiki.id === wikiId);
  }

  /** 面板上這個 Wiki 的頁面樹（不在面板上或還沒讀到時是 null）。 */
  pagesOf(wikiId: string): WikiTreePage[] | null {
    const s = this.#sections.find((x) => x.wiki.id === wikiId);
    return s?.ready ? s.pages : null;
  }

  /**
   * 這個 Wiki 的樹狀目錄目前的範圍（見 WikiSection.scope）：「只看這裡」的資料夾，或篩選後顯示的最上層頁面；
   * 顯示整個 Wiki 或不在面板上時是 null。
   */
  scopeOf(wikiId: string): string[] | null {
    return this.#sections.find((s) => s.wiki.id === wikiId)?.scope() ?? null;
  }

  /** 所有組的頁面按鈕（由上而下）。 */
  #pageButtons(): HTMLButtonElement[] {
    return this.#sections.flatMap((s) => s.buttons());
  }

  /** 鍵盤操作：↑↓ 移動（跨組）、→ 展開（已展開就移到第一個子頁面）、← 收合（已收合就移到上一層）、Home／End、Enter 開啟。 */
  #keydown(e: KeyboardEvent): void {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>(".wiki-page");
    const s = b ? this.#sections.find((x) => x.el.contains(b)) : undefined;
    if (!b || !s) return;
    // Alt+↑／↓：和同一層上一頁或下一頁交換位置（和大綱搬移章節一樣）。
    if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
      if (!s.inTree(b)) return;
      e.preventDefault();
      s.step(b.dataset.path!, e.key === "ArrowUp" ? -1 : 1);
      return;
    }
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.isComposing) return;
    const all = this.#pageButtons();
    const i = all.indexOf(b);
    const path = b.dataset.path!;
    const inTree = s.inTree(b);
    const expanded = b.closest("li")?.getAttribute("aria-expanded");
    let target: HTMLElement | undefined;
    switch (e.key) {
      case "ArrowDown":
        target = all[i + 1];
        break;
      case "ArrowUp":
        target = i > 0 ? all[i - 1] : this.#input;
        break;
      case "Home":
        target = all[0];
        break;
      case "End":
        target = all[all.length - 1];
        break;
      case "ArrowRight":
        if (!inTree) return;
        if (expanded === "false") {
          s.toggle(path);
          s.focusPage(path);
        } else if (expanded === "true") target = all[i + 1];
        break;
      case "ArrowLeft":
        if (!inTree) return;
        if (expanded === "true") {
          s.toggle(path);
          s.focusPage(path);
        } else s.focusPage(path.slice(0, path.lastIndexOf("/")));
        break;
      default:
        return;
    }
    e.preventDefault();
    target?.focus();
  }

  /** 釘選在別的地方改了（例如從圖示列移除），重畫釘選按鈕。 */
  refreshPins(): void {
    // 搜尋中不重畫（免得重新搜尋內容），下次重畫時自然更新。
    if (this.#input.value.trim()) return;
    for (const s of this.#sections) s.render();
  }

  /** 標出這一頁（其他組的都取消）。 */
  #mark(wikiId: string, path: string | null): void {
    this.#current = path === null ? null : { wiki: wikiId, path };
    for (const s of this.#sections) s.mark(s.wiki.id === wikiId ? path : null);
  }

  /**
   * 在樹上標出這一頁（和檔案面板標出目前的檔案一樣）：那個 Wiki 沒勾時先加一組（不存），收合著就展開；
   * Wiki 清單或頁面還沒讀到時等讀到再標；展開上層、捲到看得到的地方。
   */
  reveal(wikiId: string, path: string): void {
    const s = this.#sections.find((x) => x.wiki.id === wikiId);
    if (s?.ready) {
      this.#pendingReveal = null;
      if (s.collapsed) s.setCollapsed(false);
      this.#mark(wikiId, path);
      this.#scrollToCurrent();
      return;
    }
    this.#pendingReveal = { wiki: wikiId, path };
    this.#current = { wiki: wikiId, path };
    for (const x of this.#sections) if (x !== s) x.mark(null);
    // 清單已經讀到、那個 Wiki 不在面板上：加一組（讀到頁面後再標）。
    if (!s && this.#wikis.some((w) => w.id === wikiId)) void this.#show([...this.#sections.map((x) => x.wiki.id), wikiId], false);
  }

  /** 標示目前開著的頁面（null 表示都沒開）；`wikiId` 沒給時是目前標著的那個 Wiki（或第一組）。 */
  select(path: string | null, wikiId?: string): void {
    if (path === null) {
      this.#pendingReveal = null;
      this.#mark("", null);
      return;
    }
    this.reveal(wikiId ?? this.#current?.wiki ?? this.#sections[0]?.wiki.id ?? "", path);
  }
}
