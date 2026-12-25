import { t } from "../i18n.ts";
import { isTextFileName } from "../kinds.ts";
import { containWheel } from "./contain-wheel.ts";
import { icon } from "./icons.ts";
import { placeMenu } from "./menu-place.ts";

/** 拖曳分頁時帶的分頁 id（分頁列自己用來改順序）。 */
export const TAB_REORDER_TYPE = "application/x-omarker-tab";

export interface TabInfo {
  id: string;
  name: string;
  /** 滑鼠停留時顯示的完整路徑。 */
  title: string;
  dirty: boolean;
  /** 檔案已從磁碟刪除。 */
  missing?: boolean;
  /** 固定的分頁：顯示圖釘（按一下取消固定），沒有關閉按鈕。 */
  pinned?: boolean;
  /** 不是本機檔案：`wiki` 是編輯中的 Azure DevOps Wiki 頁面（存檔時寫回伺服器）。 */
  source?: "wiki" | "attachment";
  /** 工作項目、Wiki 頁面等唯讀內容的分頁（不是文件）。 */
  item?: {
    icon: string;
    /** 來源（`ado`、`wiki`…），決定圖示的顏色。 */
    origin: string;
    /** 並排顯示在文件右邊。 */
    side: boolean;
    /** 工作項目的類型（`kindKey`）：圖示用這個類型的顏色。 */
    kind?: string;
  };
}

export interface TabBarHandlers {
  /** `via`：用滑鼠點的（文件分頁要把游標放回編輯器）還是用方向鍵切換的（焦點留在分頁上）。 */
  select(id: string, via?: "pointer" | "keyboard"): void;
  close(id: string): void;
  create(): void;
  /** 雙擊分頁改名；回傳 false 表示這個分頁不能直接改名。 */
  canRename(id: string): boolean;
  rename(id: string, name: string): void;
  /** 在分頁上按右鍵（或 Shift+F10、選單鍵）。 */
  menu(id: string, at: DOMRect): void;
  unpin(id: string): void;
  /** 拖曳分頁時帶的資料（例如拖到左側圖示列變成捷徑）；null 表示這個分頁不能拖。 */
  dragData?(id: string): Record<string, string> | null;
  /** 並排中的分頁（合成一個「左｜右」的分頁）右邊的 ×：取消並排。 */
  unpair?(): void;
  /** 拖曳分頁改順序：把 `drag` 放到 `target` 的前面（`before`）或後面。 */
  reorder?(drag: string, target: string, before: boolean): void;
}

/**
 * 分頁列（也是視窗最上方的標題列）。中鍵點分頁可以關閉；雙擊分頁可以改名；右鍵開啟分頁選單；
 * 左右方向鍵在分頁間移動（WAI-ARIA tabs 模式）。
 */
/**
 * 分頁的名稱分成前後兩段：放不下時截掉的是前段的尾巴，後段（最後幾個字和副檔名）留著。
 * 同一個開頭的檔名（「會議紀錄-2026-11…」「會議紀錄-2026-12…」）才分得出來。短的名稱不分。
 */
export function splitName(text: string | null | undefined): HTMLElement[] {
  // 名稱偶爾還沒有（分頁正在換內容時）：當成空的，不要整個分頁列畫不出來。
  const name = text ?? "";
  const span = (cls: string, text: string) => Object.assign(document.createElement("span"), { className: cls, textContent: text });
  const chars = [...name];
  const dot = name.lastIndexOf(".");
  const ext = dot > 0 && name.length - dot <= 6 ? [...name.slice(dot)].length : 0;
  // 分頁最窄時名稱只有 70px 左右：留 4 個字（有副檔名時 3 個字加副檔名），前段至少看得到「…」。
  const tail = ext ? ext + 3 : 4;
  if (chars.length < tail + 6) return [span("tab-name-head", name)];
  return [span("tab-name-head", chars.slice(0, -tail).join("")), span("tab-name-tail", chars.slice(-tail).join(""))];
}

export class TabBar {
  #el: HTMLElement;
  #list: HTMLElement;
  #handlers: TabBarHandlers;
  /** 分頁太多、放不下時出現的「所有分頁」按鈕與清單。 */
  #more: HTMLButtonElement;
  #moreMenu: HTMLDivElement;
  /** 分頁放不下時兩端的「‹」「›」：按一下捲一個分頁，按住一直捲；捲到底的那一邊變灰。 */
  #scrollLeft: HTMLButtonElement;
  #scrollRight: HTMLButtonElement;
  #overflowFrame = 0;
  /** 視窗很窄、只顯示目前的分頁時，「所有分頁」按鈕上的分頁數。 */
  #count = document.createElement("span");
  /** 分頁列捲到的位置（捲動時記下：重畫時不用去讀，讀了會逼瀏覽器馬上把整個畫面重新排版）。 */
  #scrolled = 0;
  /** 重畫之後要在下一個畫面之前做的捲動（換了分頁就捲進畫面，不然回到原本的位置）。 */
  #scrollFrame = 0;
  #reveal = false;
  /** 上次捲進畫面的分頁（換了分頁才再捲）。 */
  #shownActive = "";
  #tabs: TabInfo[] = [];
  /** 正在拖曳的分頁（拖到分頁列上的其他位置就改順序）。 */
  #dragging: string | null = null;
  #activeId = "";

  constructor(el: HTMLElement, handlers: TabBarHandlers) {
    this.#el = el;
    this.#handlers = handlers;
    this.#list = document.createElement("div");
    this.#list.className = "tabs";
    this.#list.role = "tablist";
    this.#list.setAttribute("aria-label", t("已開啟的文件"));
    const add = document.createElement("button");
    add.type = "button";
    add.className = "btn icon-only tab-new";
    add.title = t("新增文件");
    add.setAttribute("aria-label", t("新增文件"));
    add.append(icon("plus"));
    add.addEventListener("click", () => handlers.create());
    this.#more = document.createElement("button");
    this.#more.type = "button";
    this.#more.className = "btn icon-only tab-more";
    this.#more.title = t("所有分頁");
    this.#more.setAttribute("aria-label", t("所有分頁"));
    this.#more.setAttribute("aria-haspopup", "menu");
    this.#more.hidden = true;
    this.#count.className = "tab-more-count";
    this.#more.append(this.#count, icon("chevron-down"));
    this.#moreMenu = document.createElement("div");
    this.#moreMenu.className = "menu tab-more-menu";
    this.#moreMenu.popover = "auto";
    this.#moreMenu.role = "menu";
    containWheel(this.#moreMenu);
    document.body.append(this.#moreMenu);
    this.#more.addEventListener("click", () => this.#openMore());
    this.#moreMenu.addEventListener("keydown", (e) => {
      const items = [...this.#moreMenu.querySelectorAll<HTMLElement>("button")];
      const i = items.indexOf(document.activeElement as HTMLElement);
      if (e.key === "ArrowDown") items[(i + 1) % items.length]?.focus();
      else if (e.key === "ArrowUp") items[(i - 1 + items.length) % items.length]?.focus();
      else return;
      e.preventDefault();
    });
    const arrow = (side: "left" | "right") => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = `btn icon-only tab-scroll tab-scroll-${side}`;
      const label = side === "left" ? t("往左捲動分頁") : t("往右捲動分頁");
      b.title = label;
      b.setAttribute("aria-label", label);
      b.append(icon(side === "left" ? "chevron-left" : "chevron-right"));
      b.hidden = true;
      // 按一下捲一個分頁；按住不放就一直捲（像瀏覽器的分頁列）。
      let repeat = 0;
      const stop = () => {
        clearTimeout(repeat);
        repeat = 0;
      };
      b.addEventListener("pointerdown", (e) => {
        if (e.button !== 0) return;
        this.#scrollByTab(side);
        const again = (delay: number) => (repeat = window.setTimeout(() => (this.#scrollByTab(side), again(120)), delay));
        again(400);
      });
      for (const ev of ["pointerup", "pointerleave", "pointercancel"]) b.addEventListener(ev, stop);
      // 用鍵盤（Enter、空白鍵）按的也捲一個。
      b.addEventListener("click", (e) => {
        if (e.detail === 0) this.#scrollByTab(side);
      });
      return b;
    };
    this.#scrollLeft = arrow("left");
    this.#scrollRight = arrow("right");
    el.replaceChildren(this.#scrollLeft, this.#list, this.#scrollRight, this.#more, add);
    // 分頁變多、視窗變窄時，判斷要不要顯示「所有分頁」按鈕、兩端的箭頭與兩側的淡出提示。
    new ResizeObserver(() => this.#scheduleOverflow()).observe(this.#list);
    this.#list.addEventListener(
      "scroll",
      () => {
        // 重畫後還沒捲回原位之前（內容換掉的那一下捲動位置會歸零）不算。
        if (!this.#scrollFrame) this.#scrolled = this.#list.scrollLeft;
        this.#scheduleOverflow();
      },
      { passive: true },
    );
    // 分頁很多時用滑鼠滾輪左右捲動（捲軸隱藏起來比較乾淨）。
    this.#list.addEventListener(
      "wheel",
      (e) => {
        if (e.deltaY === 0 || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
        if (this.#list.scrollWidth <= this.#list.clientWidth) return;
        e.preventDefault();
        // 以「行」為單位的滾輪（有些滑鼠、設定）換算成像素。
        this.#list.scrollLeft += e.deltaMode === 1 ? e.deltaY * 40 : e.deltaY;
      },
      { passive: false },
    );

    // 拖曳分頁改順序：放開的位置在分頁的左半邊就放到它前面，右半邊放到它後面（畫一條直線標出位置）。
    const dropAt = (e: DragEvent): { target: string; before: boolean; el: HTMLElement } | null => {
      if (!this.#dragging || !this.#handlers.reorder) return null;
      const el = (e.target as HTMLElement).closest<HTMLElement>("[role=tab][data-id]");
      if (!el || el.dataset.id === this.#dragging) return null;
      const r = el.getBoundingClientRect();
      return { target: el.dataset.id!, before: e.clientX < r.left + r.width / 2, el };
    };
    this.#list.addEventListener("dragover", (e) => {
      const at = dropAt(e);
      this.#markDrop(at?.el ?? null, at?.before ?? false);
      if (!at) return;
      e.preventDefault();
      e.dataTransfer!.dropEffect = "move";
    });
    this.#list.addEventListener("dragleave", (e) => {
      if (!this.#list.contains(e.relatedTarget as Node)) this.#markDrop(null, false);
    });
    this.#list.addEventListener("drop", (e) => {
      const at = dropAt(e);
      const drag = this.#dragging;
      this.#endReorder();
      if (!at || !drag) return;
      e.preventDefault();
      this.#handlers.reorder!(drag, at.target, at.before);
    });

    this.#list.addEventListener("keydown", (e) => {
      const tabs = [...this.#list.querySelectorAll<HTMLElement>("[role=tab]")];
      const i = tabs.indexOf(document.activeElement as HTMLElement);
      if (i < 0) return;
      let next = -1;
      if (e.key === "ArrowRight") next = (i + 1) % tabs.length;
      else if (e.key === "ArrowLeft") next = (i - 1 + tabs.length) % tabs.length;
      else if (e.key === "Delete") {
        handlers.close(tabs[i].dataset.id!);
        e.preventDefault();
        return;
      } else if (e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey)) {
        e.preventDefault();
        const r = tabs[i].getBoundingClientRect();
        handlers.menu(tabs[i].dataset.id!, new DOMRect(r.left, r.bottom, 0, 0));
        return;
      }
      if (next < 0) return;
      e.preventDefault();
      tabs[next].focus();
      handlers.select(tabs[next].dataset.id!, "keyboard");
    });
  }

  /**
   * 建立之後再加上的功能（各自的模組加上去，例如左側圖示列的檔案捷徑、拖到編輯區並排）。
   * 好幾個模組都提供拖曳資料時合在一起。
   */
  extend(more: Partial<Pick<TabBarHandlers, "dragData" | "reorder">>): void {
    const prev = this.#handlers.dragData;
    const next = more.dragData;
    const dragData =
      prev && next
        ? (id: string) => {
            const a = prev(id);
            const b = next(id);
            return a || b ? { ...a, ...b } : null;
          }
        : (next ?? prev);
    this.#handlers = { ...this.#handlers, ...more, dragData };
  }

  /**
   * `pair`：並排中的兩份文件（左邊、右邊）。兩個分頁合成一個「左｜右」的分頁，放在左邊那份文件的位置：
   * 游標所在的那一半是目前的分頁（亮起來），點另一半就換過去；最右邊的 × 取消並排。
   */
  /** 按下的分頁先標成目前的分頁（只改樣子；放開時 `select` 才真的切換，分頁列會照實際狀態重畫）。 */
  #pressed(tab: HTMLElement): void {
    if (tab.getAttribute("aria-selected") === "true") return;
    for (const other of this.#el.querySelectorAll<HTMLElement>('.tab[aria-selected="true"]')) other.setAttribute("aria-selected", "false");
    tab.setAttribute("aria-selected", "true");
    // 沒有切換（在分頁外放開、拖去改順序、切換被取消）：標回實際上目前的分頁。
    const undo = () => {
      setTimeout(() => {
        if (!tab.isConnected) return;
        for (const el of this.#el.querySelectorAll<HTMLElement>(".tab[data-id]")) {
          el.setAttribute("aria-selected", String(el.dataset.id === this.#activeId));
        }
      });
    };
    window.addEventListener("pointerup", undo, { once: true });
    // 開始拖曳時瀏覽器取消這次按下（pointercancel）；拖完放開是 dragend。
    window.addEventListener("pointercancel", undo, { once: true });
    tab.addEventListener("dragend", undo, { once: true });
  }

  render(tabs: TabInfo[], activeId: string, pair?: { main: string; side: string }): void {
    this.#el.hidden = false;
    this.#tabs = tabs;
    this.#activeId = activeId;
    const els = tabs.map((info) => {
        const tab = document.createElement("div");
        tab.className = "tab";
        tab.role = "tab";
        tab.dataset.id = info.id;
        tab.tabIndex = info.id === activeId ? 0 : -1;
        tab.title = info.title;
        tab.setAttribute("aria-selected", String(info.id === activeId));
        tab.classList.toggle("missing", !!info.missing);
        tab.classList.toggle("pinned", !!info.pinned);
        tab.classList.toggle("tab-wiki", info.source === "wiki");
        tab.classList.toggle("tab-attachment", info.source === "attachment");
        tab.classList.toggle("tab-item", !!info.item);
        tab.classList.toggle("side-shown", !!info.item?.side);
        if (info.item) tab.dataset.origin = info.item.origin;
        if (info.item?.kind) tab.dataset.wiKind = info.item.kind;
        const name = document.createElement("span");
        name.className = "tab-name";
        name.append(...splitName(info.name));
        if (info.item) {
          const mark = icon(info.item.icon);
          mark.classList.add("tab-icon");
          tab.append(mark);
        }
        const close = document.createElement("button");
        close.type = "button";
        close.className = "tab-close";
        close.tabIndex = -1;
        close.classList.toggle("dirty", info.dirty);
        if (info.pinned) {
          close.title = info.dirty ? t("已釘選（有未存檔的變更）；按一下取消釘選") : t("已釘選；按一下取消釘選");
          close.setAttribute("aria-label", t("取消釘選「{name}」", { name: info.name }));
          close.append(icon("pin"));
        } else {
          close.title = info.dirty ? t("關閉（有未存檔的變更）") : t("關閉");
          close.setAttribute("aria-label", t("關閉「{name}」", { name: info.name }));
          close.append(icon("x"));
        }
        close.addEventListener("click", (e) => {
          e.stopPropagation();
          if (info.pinned) this.#handlers.unpin(info.id);
          else this.#handlers.close(info.id);
        });
        tab.append(name, close);
        tab.addEventListener("contextmenu", (e) => {
          e.preventDefault();
          const at = new DOMRect(e.clientX, e.clientY, 0, 0);
          // Linux 按下右鍵就觸發 contextmenu，等放開後再顯示，以免被當成點在選單外而立刻關閉。
          if (e.buttons & 2) window.addEventListener("pointerup", () => setTimeout(() => this.#handlers.menu(info.id, at)), { once: true });
          else this.#handlers.menu(info.id, at);
        });
        tab.addEventListener("click", () => this.#handlers.select(info.id, "pointer"));
        // 用滑鼠按下去就先把分頁亮起來（放開時才切換內容）：切換大的文件、工作項目時，按下的當下就看得到反應。
        // 觸控不這樣做：手機上目前的分頁比較寬，按下時版面一變，放開時可能落在別的分頁上。
        // 不在按下時就切換：分頁列會重畫，按著拖曳改順序就拖不動了。
        tab.addEventListener("pointerdown", (e) => {
          if (e.pointerType !== "mouse" || e.button !== 0 || (e.target as Element).closest(".tab-close")) return;
          this.#pressed(tab);
        });
        const data = this.#handlers.dragData?.(info.id);
        tab.draggable = !!data || !!this.#handlers.reorder;
        tab.addEventListener("dragstart", (e) => {
          const data = e.dataTransfer && this.#handlers.dragData?.(info.id);
          if (!e.dataTransfer || (!data && !this.#handlers.reorder)) {
            e.preventDefault();
            return;
          }
          this.#dragging = info.id;
          // 拖到分頁列上是改順序（移動）；拖到別的地方（圖示列、編輯區）照原本的用法（複製）。
          e.dataTransfer.effectAllowed = "copyMove";
          e.dataTransfer.setData(TAB_REORDER_TYPE, info.id);
          for (const [type, value] of Object.entries(data ?? {})) e.dataTransfer.setData(type, value);
        });
        tab.addEventListener("dragend", () => this.#endReorder());
        tab.addEventListener("dblclick", (e) => {
          if ((e.target as HTMLElement).closest(".tab-close")) return;
          if (!info.item) this.startRename(info.id);
        });
        tab.addEventListener("auxclick", (e) => {
          if (e.button === 1) {
            e.preventDefault();
            this.#handlers.close(info.id);
          }
        });
        return tab;
      });
    if (pair) this.#pair(els, pair);
    // 重畫時整個換掉分頁元素：原本焦點在分頁上（例如用方向鍵切換）就放回同一個分頁，不要掉到 body。
    const focused = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>("#tab-bar [role=tab]")?.dataset.id;
    // 換了分頁才把它捲進畫面。其他時候重畫（存檔狀態、背景更新…）維持使用者捲到的位置：
    // 不然用滑鼠滾輪捲到最前面或最後面時，一重畫又被拉回目前的分頁，怎麼捲都到不了。
    // 換掉分頁元素的那一下內容是空的，捲動位置會歸零：用捲動時記下的位置捲回去。
    // 捲動放到下一個畫面之前才做：切換分頁時編輯區、預覽剛換上內容，這裡讀寫捲動位置會逼瀏覽器馬上把整個畫面
    // 重新排版一次（長文件時切換會卡一下）；在畫面更新前做，排版只做一次，畫面上也看不到中間的狀態。
    this.#list.replaceChildren(...els);
    if (focused) this.#focusTab(focused);
    // 同一個畫面裡重畫好幾次：只要其中一次換了分頁，就把目前的分頁捲進畫面。
    this.#reveal ||= activeId !== this.#shownActive;
    this.#shownActive = activeId;
    if (this.#scrollFrame) return;
    this.#scrollFrame = requestAnimationFrame(() => {
      this.#scrollFrame = 0;
      const reveal = this.#reveal;
      this.#reveal = false;
      if (reveal) this.#list.querySelector<HTMLElement>("[aria-selected=true]")?.scrollIntoView({ block: "nearest", inline: "nearest" });
      else this.#list.scrollLeft = this.#scrolled;
      this.#scrolled = this.#list.scrollLeft;
      this.#updateOverflow();
    });
  }

  #markDrop(el: HTMLElement | null, before: boolean): void {
    for (const tab of this.#list.querySelectorAll(".drop-before, .drop-after")) tab.classList.remove("drop-before", "drop-after");
    el?.classList.add(before ? "drop-before" : "drop-after");
  }

  #endReorder(): void {
    this.#dragging = null;
    this.#markDrop(null, false);
  }

  /** 讓目前畫面上這個 id 的分頁取得焦點（重畫後元素已經換掉，不能用舊的）。 */
  #focusTab(id: string): void {
    [...this.#list.querySelectorAll<HTMLElement>("[role=tab]")].find((t) => t.dataset.id === id)?.focus({ preventScroll: true });
  }

  /** 把並排中的兩個分頁包成一個「左｜右」的分頁（見 render）。 */
  #pair(els: HTMLElement[], pair: { main: string; side: string }): void {
    const main = els.find((el) => el.dataset.id === pair.main);
    const side = els.find((el) => el.dataset.id === pair.side);
    if (!main || !side) return;
    const group = document.createElement("div");
    group.className = "tab-pair";
    group.role = "presentation";
    const name = (el: HTMLElement) => el.querySelector(".tab-name")?.textContent ?? "";
    group.title = t("並排中：左邊「{left}」、右邊「{right}」", { left: name(main), right: name(side) });
    // 兩半中間一條細線（不用並排圖示，名稱比較好讀）。
    const sep = document.createElement("span");
    sep.className = "tab-pair-sep";
    sep.setAttribute("aria-hidden", "true");
    const close = document.createElement("button");
    close.type = "button";
    close.className = "tab-pair-close";
    close.tabIndex = -1;
    close.title = t("取消並排（兩份文件留在分頁裡）");
    close.setAttribute("aria-label", close.title);
    close.append(icon("x"));
    close.addEventListener("click", (e) => {
      e.stopPropagation();
      this.#handlers.unpair?.();
    });
    els.splice(els.indexOf(main), 1, group);
    els.splice(els.indexOf(side), 1);
    group.append(main, sep, side, close);
  }

  /** 捲動時每個畫面只算一次（要量每個分頁的位置）。 */
  #scheduleOverflow(): void {
    if (!this.#overflowFrame) this.#overflowFrame = requestAnimationFrame(() => ((this.#overflowFrame = 0), this.#updateOverflow()));
  }

  #updateOverflow(): void {
    const list = this.#list;
    const overflow = list.scrollWidth > list.clientWidth + 1;
    // 視窗很窄時只顯示目前的分頁（見 styles.css）：其他分頁藏著，「所有分頁」按鈕寫出一共幾個，按了可以切換。
    const tabs = [...list.querySelectorAll<HTMLElement>("[role=tab]:not(.tab-blank)")];
    const collapsed = tabs.length > 1 && tabs.some((tab) => !tab.getClientRects().length);
    this.#more.hidden = !overflow && !collapsed;
    this.#more.classList.toggle("with-count", collapsed);
    this.#count.textContent = collapsed ? String(tabs.length) : "";
    list.classList.toggle("more-left", overflow && list.scrollLeft > 1);
    list.classList.toggle("more-right", overflow && list.scrollLeft + list.clientWidth < list.scrollWidth - 1);
    const atStart = list.scrollLeft <= 1;
    const atEnd = list.scrollLeft + list.clientWidth >= list.scrollWidth - 1;
    this.#scrollLeft.hidden = this.#scrollRight.hidden = !overflow;
    this.#scrollLeft.disabled = atStart;
    this.#scrollRight.disabled = atEnd;
  }

  /** 往左或往右捲一個分頁：把下一個（還沒完全看到的）分頁整個捲進畫面。 */
  #scrollByTab(side: "left" | "right"): void {
    const list = this.#list;
    const box = list.getBoundingClientRect();
    const tabs = [...list.querySelectorAll<HTMLElement>("[role=tab]")];
    // 邊緣那個只被切掉一點點的分頁不算：捲到它的前一個，每按一下都看得到一個新的分頁。
    if (side === "left") {
      const cut = tabs.filter((tab) => tab.getBoundingClientRect().left < box.left - 1);
      let prev = cut.pop();
      if (prev && box.left - prev.getBoundingClientRect().left < prev.offsetWidth / 2) prev = cut.pop() ?? prev;
      list.scrollLeft = prev ? list.scrollLeft + (prev.getBoundingClientRect().left - box.left) : 0;
    } else {
      const cut = tabs.filter((tab) => tab.getBoundingClientRect().right > box.right + 1);
      let next = cut.shift();
      if (next && next.getBoundingClientRect().right - box.right < next.offsetWidth / 2) next = cut.shift() ?? next;
      list.scrollLeft = next ? list.scrollLeft + (next.getBoundingClientRect().right - box.right) : list.scrollWidth;
    }
    this.#updateOverflow();
  }

  /** 列出所有分頁（目前的打勾、未存檔的加圓點），點一下切換過去，並把它捲進畫面。 */
  #openMore(list: TabInfo[] = this.#tabs, anchor: HTMLElement = this.#more): void {
    const menu = this.#moreMenu;
    menu.replaceChildren(
      ...list.map((t) => {
        const item = document.createElement("button");
        item.type = "button";
        item.role = "menuitemradio";
        const current = t.id === this.#activeId;
        item.setAttribute("aria-checked", String(current));
        item.title = t.title;
        item.append(icon(t.item?.icon ?? (t.pinned ? "pin" : "file")));
        item.append(Object.assign(document.createElement("span"), { textContent: `${t.name}${t.dirty ? "  ●" : ""}` }));
        if (current) item.append(icon("check"));
        item.addEventListener("click", () => {
          menu.hidePopover();
          this.#handlers.select(t.id);
          this.#list.querySelector<HTMLElement>(`[data-id="${CSS.escape(t.id)}"]`)?.scrollIntoView({ block: "nearest", inline: "nearest" });
        });
        return item;
      }),
    );
    menu.showPopover();
    const { width, height } = menu.getBoundingClientRect();
    const p = placeMenu(anchor.getBoundingClientRect(), { width, height }, { width: window.innerWidth, height: window.innerHeight }, "below");
    Object.assign(menu.style, { left: `${p.left}px`, top: `${p.top}px`, right: "auto", bottom: "auto", maxHeight: `${p.maxHeight}px` });
    menu.querySelector<HTMLElement>("[aria-checked=true]")?.focus();
  }

  /** 把分頁名稱換成輸入框；Enter 確定、Esc 取消。 */
  startRename(id: string): void {
    if (!this.#handlers.canRename(id)) return;
    const tab = this.#list.querySelector<HTMLElement>(`[data-id="${CSS.escape(id)}"]`);
    const name = tab?.querySelector<HTMLElement>(".tab-name");
    if (!tab || !name) return;
    // 改名時不能拖曳分頁（才能用滑鼠選取輸入框裡的字）。
    const draggable = tab.draggable;
    tab.draggable = false;
    const input = document.createElement("input");
    input.className = "tab-rename";
    input.value = name.textContent ?? "";
    input.setAttribute("aria-label", t("文件名稱"));
    input.spellcheck = false;
    let done = false;
    const finish = (commit: boolean) => {
      if (done) return;
      done = true;
      const value = input.value.trim();
      input.replaceWith(name);
      tab.draggable = draggable;
      if (commit && value && value !== name.textContent) this.#handlers.rename(id, value);
      // 改名後分頁列可能已經重畫：放回同一個分頁（新的元素）。
      if (tab.isConnected) tab.focus();
      else this.#focusTab(id);
    };
    input.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.isComposing) return;
      if (e.key === "Enter") finish(true);
      else if (e.key === "Escape") finish(false);
      else return;
      // 改檔名後可能接著跳出對話框（例如要不要更新連結）：這次的 Enter 不能按到對話框的按鈕。
      e.preventDefault();
    });
    input.addEventListener("blur", () => finish(true));
    input.addEventListener("click", (e) => e.stopPropagation());
    input.addEventListener("dblclick", (e) => e.stopPropagation());
    name.replaceWith(input);
    input.focus();
    // 先選取主檔名（不含副檔名），和檔案總管一樣。用標題命名的文件沒有副檔名，標題裡的「.」不算。
    const dot = isTextFileName(input.value) ? input.value.lastIndexOf(".") : -1;
    input.setSelectionRange(0, dot > 0 ? dot : input.value.length);
  }
}
