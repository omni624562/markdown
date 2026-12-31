/**
 * 工作區的檔案樹：延遲載入子資料夾、鍵盤操作（WAI-ARIA tree 模式）、右鍵選單、原地改名。
 */
import { type Entry } from "../desktop.ts";
import { t } from "../i18n.ts";
import { dirname, isInside } from "../paths.ts";
import { containWheel } from "./contain-wheel.ts";
import { icon } from "./icons.ts";

export type TreeAction = "new-file" | "new-folder" | "upload" | "download" | "rename" | "trash" | "reveal" | "copy-path" | "insert-link";

export interface FileTreeHandlers {
  list(dir: string): Promise<Entry[]>;
  open(path: string): void;
  action(action: TreeAction, entry: Entry): void;
  /** 上次列出的 `dir`（記得的話）：打開專案時先照這個畫，實際列出的到了再換上。 */
  known?(dir: string): Entry[] | null;
  /** 展開或收合了資料夾（記住每個專案展開到哪裡）。 */
  expandedChanged?(): void;
  /** 是不是遠端資料夾（SSH、WebDAV）：可以上傳、下載，不能在檔案總管中顯示。 */
  remote?(): boolean;
  /** 從電腦拖曳檔案、資料夾到樹上：`dir` 是放下的資料夾（本機的專案是複製進去，遠端資料夾是上傳）。 */
  dropFiles?(dir: string, files: File[]): void;
  /** 從 oMarker 別的地方拖進來的東西（例如 Wiki 頁面）：`type` 是拖曳資料的類型，放下時把那筆資料交給 `drop`。 */
  dropData?: { type: string; drop(dir: string, value: string): void };
  /** 檔案（不是資料夾）的選單由外面提供（和原始碼控制共用同一份）：打開了回傳 true，否則用內建的選單。 */
  fileMenu?(entry: Entry, x: number, y: number): boolean;
  /** 右鍵選單最後多加的項目（例如「放到左側圖示列」）；`when` 回傳 false 時不列出。 */
  menuItems?(entry: Entry): { label: string; when?: () => boolean; run(): void }[];
  /** 拖曳檔案或資料夾時帶的資料（例如拖到左側圖示列變成捷徑）；null 表示不能拖。 */
  dragData?(entry: Entry): Record<string, string> | null;
  /** 在檔案樹裡把檔案或資料夾拖到另一個資料夾：移動（沒有這個時不能在樹裡拖來拖去）。 */
  move?(entry: Entry, dir: string): void;
  /** 名稱後面的小標記（例如 COMET 的檔案標「C」）；`title` 是滑鼠移上去的說明。 */
  mark?(entry: Entry): { text: string; title: string } | null;
}

const MENU: { action: TreeAction; label: string; dirOnly?: boolean; fileOnly?: boolean; remote?: boolean; key?: string }[] = [
  { action: "new-file", label: t("新增檔案"), dirOnly: true },
  { action: "new-folder", label: t("新增資料夾"), dirOnly: true },
  { action: "upload", label: t("從電腦上傳檔案…"), dirOnly: true, remote: true },
  { action: "download", label: t("下載到電腦…"), fileOnly: true, remote: true },
  { action: "rename", label: t("重新命名"), key: "F2" },
  { action: "trash", label: t("移到資源回收筒…"), key: "Delete" },
  { action: "reveal", label: t("在檔案總管中顯示") },
  { action: "copy-path", label: t("複製路徑") },
  { action: "insert-link", label: t("插入連結到目前的文件"), fileOnly: true },
];

/** 在檔案樹裡拖曳移動時帶的資料（被拖的路徑）。 */
const TREE_DRAG_TYPE = "application/x-omarker-tree-path";

export class FileTree {
  #el: HTMLElement;
  #handlers: FileTreeHandlers;
  #root: Entry | null = null;
  #expanded = new Set<string>();
  #active: string | null = null;
  #menu: HTMLElement;
  /** Git 狀態：檔案路徑 → 標記（M、U、A、D、R、!），以及含有變更的資料夾。 */
  #status = new Map<string, string>();
  #changedDirs = new Set<string>();
  /** 正在樹裡拖曳的檔案或資料夾（拖到另一個資料夾就移動）。 */
  #dragging: Entry | null = null;
  /** 已經畫出內容的專案（照記得的或實際列出的）。 */
  #shown: string | null = null;
  /** 合併成一列的連續資料夾（`src/main/java`）：那一列 → 最前面那個資料夾。 */
  #chainStart = new WeakMap<HTMLElement, Entry>();

  constructor(el: HTMLElement, handlers: FileTreeHandlers) {
    this.#el = el;
    this.#handlers = handlers;
    el.role = "tree";
    el.addEventListener("keydown", (e) => this.#onKey(e));
    this.#setupDrop();
    // 拖曳檔案（例如拖到左側圖示列）：資料由 `dragData` 決定，沒有就不能拖。
    // 也可以拖到另一個資料夾移動（`move`）。
    el.addEventListener("dragstart", (e) => {
      const row = (e.target as HTMLElement).closest<HTMLElement>(".tree-row");
      if (!row || !e.dataTransfer) return;
      const entry = this.#entryOf(row);
      const data = this.#handlers.dragData?.(entry) ?? null;
      const movable = this.#movable();
      if (!data && !movable) {
        e.preventDefault();
        return;
      }
      e.dataTransfer.effectAllowed = movable ? "copyMove" : "copy";
      for (const [type, value] of Object.entries(data ?? {})) e.dataTransfer.setData(type, value);
      if (movable) {
        e.dataTransfer.setData(TREE_DRAG_TYPE, entry.path);
        this.#dragging = entry;
      }
    });
    el.addEventListener("dragend", () => (this.#dragging = null));

    this.#menu = document.createElement("div");
    this.#menu.className = "menu";
    this.#menu.popover = "auto";
    this.#menu.role = "menu";
    containWheel(this.#menu);
    this.#menu.addEventListener("keydown", (e) => {
      const items = [...this.#menu.querySelectorAll<HTMLElement>("button")];
      const i = items.indexOf(document.activeElement as HTMLElement);
      if (e.key === "ArrowDown") items[(i + 1) % items.length]?.focus();
      else if (e.key === "ArrowUp") items[(i - 1 + items.length) % items.length]?.focus();
      else return;
      e.preventDefault();
    });
    document.body.append(this.#menu);
  }

  /** 從電腦拖曳檔案到資料夾（或檔案所在的資料夾、空白處＝最上層）：交給 `dropFiles`（複製進專案，遠端資料夾是上傳）。 */
  #setupDrop(): void {
    const target = (e: DragEvent): HTMLElement | null => {
      const types = e.dataTransfer?.types ?? [];
      const files = !!this.#handlers.dropFiles && types.includes("Files");
      const data = this.#handlers.dropData;
      if (!this.#root || !(files || (data && types.includes(data.type)))) return null;
      return (e.target as HTMLElement).closest<HTMLElement>(".tree-row") ?? this.#el;
    };
    const dirOf = (el: HTMLElement): string => {
      const path = el.dataset.path;
      if (!path) return this.#root!.path;
      return el.dataset.dir ? path : dirname(path);
    };
    const clear = () => this.#el.querySelectorAll(".tree-drop").forEach((n) => n.classList.remove("tree-drop"));
    // 在樹裡拖曳：放到資料夾（或檔案所在的資料夾、空白處＝專案的最上層）就移過去。
    const moveTarget = (e: DragEvent): string | null => {
      const from = this.#dragging;
      if (!this.#root || !from || !e.dataTransfer?.types.includes(TREE_DRAG_TYPE)) return null;
      const el = (e.target as HTMLElement).closest<HTMLElement>(".tree-row") ?? this.#el;
      const dir = dirOf(el);
      // 本來就在那裡、移到自己或自己底下：不能放。
      if (dir === dirname(from.path) || dir === from.path || (from.isDir && isInside(dir, from.path))) return null;
      return dir;
    };
    const mark = (dir: string) => {
      const row = dir === this.#root!.path ? this.#el : this.#el.querySelector<HTMLElement>(`.tree-row[data-path="${CSS.escape(dir)}"]`);
      row?.classList.add("tree-drop");
    };
    this.#el.addEventListener("dragover", (e) => {
      if (!this.#dragging || !e.dataTransfer?.types.includes(TREE_DRAG_TYPE)) return;
      e.stopPropagation();
      clear();
      const dir = moveTarget(e);
      if (!dir) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      mark(dir);
    });
    this.#el.addEventListener("drop", (e) => {
      const from = this.#dragging;
      const dir = moveTarget(e);
      if (!from || !e.dataTransfer?.types.includes(TREE_DRAG_TYPE)) return;
      clear();
      e.preventDefault();
      e.stopPropagation();
      this.#dragging = null;
      if (dir) this.#handlers.move?.(from, dir);
    });
    this.#el.addEventListener("dragover", (e) => {
      const el = target(e);
      if (!el) return;
      e.preventDefault();
      // 不要讓整個視窗的「拖曳開檔」接手。
      e.stopPropagation();
      e.dataTransfer!.dropEffect = "copy";
      clear();
      const dir = dirOf(el);
      const row = dir === this.#root!.path ? this.#el : this.#el.querySelector<HTMLElement>(`.tree-row[data-path="${CSS.escape(dir)}"]`);
      row?.classList.add("tree-drop");
    });
    this.#el.addEventListener("dragleave", (e) => {
      if (!this.#el.contains(e.relatedTarget as Node)) clear();
    });
    this.#el.addEventListener("drop", (e) => {
      const el = target(e);
      clear();
      if (!el) return;
      e.preventDefault();
      e.stopPropagation();
      // 視窗層的拖曳開檔也在數 dragenter／dragleave：讓它收起覆蓋層。
      window.dispatchEvent(new DragEvent("dragleave"));
      const data = this.#handlers.dropData;
      const value = data ? e.dataTransfer?.getData(data.type) : "";
      if (data && value) return data.drop(dirOf(el), value);
      const files = [...(e.dataTransfer?.files ?? [])];
      if (files.length) this.#handlers.dropFiles?.(dirOf(el), files);
    });
  }

  /** 可以在樹裡拖曳移動：有 `move`、不是遠端資料夾。 */
  #movable(): boolean {
    return !!this.#handlers.move && !this.#handlers.remote?.();
  }

  get root(): Entry | null {
    return this.#root;
  }

  /** 建立之後再加上的功能（各自的模組加上去，例如左側圖示列的檔案捷徑）。 */
  extend(more: Pick<FileTreeHandlers, "menuItems" | "dragData" | "move" | "fileMenu">): void {
    this.#handlers = { ...this.#handlers, ...more };
  }

  /** 換一個工作區（null 代表沒有開啟資料夾）；`expanded` 是要展開的資料夾（上次的狀態）。 */
  async setRoot(path: string | null, name = "", expanded: string[] = []): Promise<void> {
    this.#expanded.clear();
    this.#root = path ? { path, name, isDir: true } : null;
    if (path) {
      this.#expanded.add(path);
      for (const dir of expanded) if (isInside(dir, path)) this.#expanded.add(dir);
    }
    await this.#renderAll();
  }

  /** 目前展開的資料夾（不含根目錄）。 */
  get expanded(): string[] {
    return [...this.#expanded].filter((d) => d !== this.#root?.path);
  }

  /** 重新列出指定的資料夾（檔案監看通知有變動時呼叫）；不指定時全部重新整理。 */
  async refresh(dirs?: string[]): Promise<void> {
    if (!this.#root) return;
    if (!dirs) return this.#renderAll();
    for (const dir of dirs) {
      if (!this.#expanded.has(dir)) continue;
      const group = this.#el.querySelector<HTMLElement>(`[role=group][data-dir="${CSS.escape(dir)}"]`);
      if (group) await this.#fill(group, dir, Number(group.dataset.level));
      // 最上層，或合併在別的列裡的資料夾（沒有自己的內容區）：整個重畫，合併的方式可能變了。
      else return this.#renderAll();
    }
    this.#markActive();
  }

  /** 顯示 Git 狀態標記。`status` 的鍵是檔案路徑，值是一個字母（M、U、A、D、R、!）。 */
  setStatus(status: Map<string, string>): void {
    this.#status = status;
    this.#changedDirs = new Set();
    for (const path of status.keys()) {
      for (let dir = dirname(path); dir && dir !== dirname(dir); dir = dirname(dir)) {
        if (this.#changedDirs.has(dir)) break;
        this.#changedDirs.add(dir);
      }
    }
    for (const row of this.#el.querySelectorAll<HTMLElement>(".tree-row")) this.#decorate(row);
  }

  #decorate(row: HTMLElement): void {
    const path = row.dataset.path!;
    const mark = row.dataset.dir === "1" ? (this.#changedDirs.has(path) ? "•" : "") : (this.#status.get(path) ?? "");
    let badge = row.querySelector<HTMLElement>(".git-badge");
    if (!mark) {
      badge?.remove();
      row.removeAttribute("data-git");
      return;
    }
    if (!badge) {
      badge = document.createElement("span");
      badge.className = "git-badge";
      row.append(badge);
    }
    badge.textContent = mark;
    row.dataset.git = mark;
  }

  /** 標示目前開啟的檔案，並展開它所在的資料夾。 */
  async setActive(path: string | null): Promise<void> {
    this.#active = path;
    const root = this.#root?.path;
    if (path && root && path !== root && isInside(path, root)) {
      let collapsed = false;
      for (let dir = dirname(path); dir !== root && isInside(dir, root); dir = dirname(dir)) {
        if (!this.#expanded.has(dir)) {
          this.#expanded.add(dir);
          collapsed = true;
        }
      }
      if (collapsed) return this.#renderAll();
    }
    this.#markActive();
  }

  /** 在資料夾內顯示一個輸入框，讓使用者輸入新項目名稱。回傳輸入的名稱，取消時為 null。 */
  /** 在檔案樹裡問名稱：`initial` 是預設填好的名稱（可以是空字串，`placeholder` 是空白時的提示）；空白或 Esc 回傳 null。 */
  async promptName(dir: string, initial: string, kind: "file" | "folder" | "rename", target?: string, placeholder = ""): Promise<string | null> {
    if (dir !== this.#root?.path && !this.#expanded.has(dir)) {
      this.#expanded.add(dir);
      await this.refresh([dir]);
    }
    return new Promise((resolve) => {
      const input = document.createElement("input");
      input.className = "tree-input";
      input.value = initial;
      input.placeholder = placeholder;
      input.setAttribute("aria-label", kind === "rename" ? t("新名稱") : kind === "folder" ? t("資料夾名稱") : t("檔案名稱"));
      let done = false;
      const finish = (value: string | null) => {
        if (done) return;
        done = true;
        row.remove();
        if (targetRow) targetRow.hidden = false;
        resolve(value?.trim() ? value.trim() : null);
      };
      input.addEventListener("keydown", (e) => {
        if (e.isComposing) return;
        if (e.key === "Enter") finish(input.value);
        else if (e.key === "Escape") finish(null);
        else return;
        e.preventDefault();
        e.stopPropagation();
      });
      input.addEventListener("blur", () => finish(input.value));

      const row = document.createElement("div");
      row.className = "tree-row tree-editing";
      let targetRow: HTMLElement | null = null;
      if (kind === "rename" && target) {
        targetRow = this.#el.querySelector<HTMLElement>(`.tree-row[data-path="${CSS.escape(target)}"]`);
        // 合併在別的列裡的資料夾（`src/main` 的 `src`）：輸入框放在那一列下面，那一列留著。
        const merged = targetRow ? null : (this.#el.querySelector<HTMLElement>(`.tree-seg[data-path="${CSS.escape(target)}"]`)?.closest<HTMLElement>(".tree-row") ?? null);
        row.style.setProperty("--level", (targetRow ?? merged)?.style.getPropertyValue("--level") || "0");
        row.append(icon(merged || targetRow?.dataset.dir === "1" ? "folder" : "file-text"), input);
        (targetRow ?? merged)?.after(row);
        if (targetRow) targetRow.hidden = true;
      } else {
        const group =
          dir === this.#root?.path
            ? this.#el
            : this.#el.querySelector<HTMLElement>(`[role=group][data-dir="${CSS.escape(dir)}"]`);
        // 合併在別的列裡的資料夾（`src/main` 的 `src`）沒有自己的內容區：輸入框放在那一列下面。
        const merged = group ? null : (this.#el.querySelector<HTMLElement>(`.tree-seg[data-path="${CSS.escape(dir)}"]`)?.closest<HTMLElement>(".tree-row") ?? null);
        const level = merged ? Number(merged.style.getPropertyValue("--level")) + 1 : group === this.#el ? 0 : Number(group?.dataset.level ?? 0);
        row.style.setProperty("--level", String(level));
        row.append(icon(kind === "folder" ? "folder" : "file-text"), input);
        if (merged) merged.after(row);
        else (group ?? this.#el).prepend(row);
      }
      input.focus();
      // 預設只選取檔名，不含副檔名。
      const dot = initial.lastIndexOf(".");
      input.setSelectionRange(0, kind !== "folder" && dot > 0 ? dot : initial.length);
    });
  }

  async #renderAll(): Promise<void> {
    if (!this.#root) {
      this.#shown = null;
      this.#el.replaceChildren();
      return;
    }
    const root = this.#root.path;
    // 還沒畫過這個專案：先照記得的畫出來（不用等磁碟、遠端主機），下面實際列出的到了再換上。
    const known = this.#handlers.known;
    if (known?.(root) && this.#shown !== root) {
      // 記得的畫不出來也沒關係：下面照實際列出的畫。
      await this.#fill(this.#el, root, 0, async (dir) => known(dir) ?? []).catch(() => {});
      if (this.#root?.path !== root) return;
      this.#shown = root;
      this.#markActive();
    }
    await this.#fill(this.#el, root, 0);
    if (this.#root?.path !== root) return;
    this.#shown = root;
    this.#markActive();
  }

  /** 列出 `dir` 放進 `container`；展開的子資料夾一起列（同時送出，不一個等一個），都到了才換上。 */
  async #fill(
    container: HTMLElement,
    dir: string,
    level: number,
    list: (dir: string) => Promise<Entry[]> = this.#handlers.list,
    loaded?: Entry[],
  ): Promise<void> {
    let entries: Entry[];
    try {
      entries = loaded ?? (await list(dir));
    } catch (e) {
      const err = document.createElement("p");
      err.className = "tree-empty";
      err.textContent = t("無法讀取資料夾：{error}", { error: e instanceof Error ? e.message : String(e) });
      container.replaceChildren(err);
      return;
    }
    const items: HTMLElement[] = await Promise.all(entries.map((entry) => this.#item(entry, level, list)));
    if (!entries.length) {
      const empty = document.createElement("p");
      const root = container === this.#el;
      // 展開的子資料夾是空的：寫一行「（空的）」，不然展開了什麼都沒有，看不出是空的還是沒讀到。
      empty.className = root ? "tree-empty" : "tree-empty tree-empty-sub";
      if (!root) empty.style.setProperty("--level", String(level));
      empty.textContent = root ? t("這個資料夾裡沒有 Markdown、純文字或 JSON 檔案。") : t("（空的）");
      items.push(empty);
    }
    container.replaceChildren(...items);
  }

  /**
   * 一個項目（一列，展開的資料夾加上它的內容）。展開的資料夾裡如果只有一個資料夾，就和它合併成一列（`src/main/java`），
   * 一路合併下去：少佔幾列、少縮排幾層。這一列代表最後那個資料夾（展開、收合、新增檔案都是它）。
   * `auto`：使用者剛展開時，合併進來的資料夾也一起展開（不然按了只是名稱變長，看不到內容）。
   */
  async #item(first: Entry, level: number, list: (dir: string) => Promise<Entry[]> = this.#handlers.list, auto = false): Promise<HTMLElement> {
    const chain = [first];
    let children: Entry[] | undefined;
    while (first.isDir && this.#expanded.has(chain[chain.length - 1].path)) {
      try {
        children = await list(chain[chain.length - 1].path);
      } catch {
        // 讀不到：照一般展開的資料夾處理（下面再列一次，顯示錯誤）。
        children = undefined;
        break;
      }
      if (children.length !== 1 || !children[0].isDir) break;
      chain.push(children[0]);
      if (auto) this.#expanded.add(children[0].path);
      children = undefined;
    }
    const last = chain[chain.length - 1];
    const item = document.createElement("div");
    item.role = "none";
    const row = this.#row(last, level, chain);
    this.#chainStart.set(row, first);
    item.append(row);
    if (last.isDir && this.#expanded.has(last.path)) {
      const group = this.#group(last.path, level + 1);
      item.append(group);
      await this.#fill(group, last.path, level + 1, list, children);
    }
    return item;
  }

  #group(dir: string, level: number): HTMLElement {
    const g = document.createElement("div");
    g.role = "group";
    g.dataset.dir = dir;
    g.dataset.level = String(level);
    g.style.setProperty("--level", String(level));
    return g;
  }

  /** 右鍵選單：Linux 等系統在按下右鍵時就觸發 contextmenu，放開時會被當成點在選單外而立刻關閉，所以等放開後再顯示。 */
  #context(e: MouseEvent, entry: Entry): void {
    e.preventDefault();
    const show = () => this.#showMenu(entry, e.clientX, e.clientY);
    if (e.buttons & 2) window.addEventListener("pointerup", () => setTimeout(show), { once: true });
    else show();
  }

  #row(entry: Entry, level: number, chain: Entry[] = [entry]): HTMLElement {
    const row = document.createElement("div");
    row.className = "tree-row";
    row.role = "treeitem";
    row.tabIndex = -1;
    row.dataset.path = entry.path;
    row.dataset.dir = entry.isDir ? "1" : "";
    row.dataset.name = entry.name;
    // 不放路徑的滑鼠提示：檔案在哪裡，樹狀目錄本身已經看得出來。只有額外的說明（例如 COMET 的標記）才提示。
    if (entry.detail) row.title = entry.detail;
    row.style.setProperty("--level", String(level));
    row.draggable = this.#movable() || !!this.#handlers.dragData?.(entry);
    if (entry.isDir) {
      row.setAttribute("aria-expanded", String(this.#expanded.has(entry.path)));
      row.append(icon("chevron-right"), icon("folder"));
    } else {
      row.append(icon("file-text"));
    }
    const name = document.createElement("span");
    if (chain.length > 1) {
      // 合併的資料夾：每一段可以各自按右鍵（重新命名、新增檔案…）；點一下一樣是展開、收合最後那個。
      name.className = "tree-chain";
      chain.forEach((part, i) => {
        if (i) name.append(Object.assign(document.createElement("i"), { textContent: "/" }));
        const seg = document.createElement("span");
        seg.className = "tree-seg";
        seg.dataset.path = part.path;
        seg.textContent = part.name;
        if (i < chain.length - 1) {
          seg.addEventListener("contextmenu", (e) => {
            e.stopPropagation();
            this.#focus(row);
            this.#context(e, part);
          });
        }
        name.append(seg);
      });
    } else name.textContent = entry.name;
    row.append(name);
    const mark = this.#handlers.mark?.(entry);
    if (mark) {
      const abbr = document.createElement("abbr");
      abbr.className = "tree-mark";
      abbr.textContent = mark.text;
      abbr.title = mark.title;
      row.append(abbr);
      row.title = row.title ? `${row.title}\n${mark.title}` : mark.title;
    }
    // 看得到的選單入口（右鍵是捷徑）：滑鼠移到列上或選取時出現「⋯」，點了打開同一份選單。
    const more = document.createElement("button");
    more.type = "button";
    more.className = "tree-more";
    more.tabIndex = -1;
    more.title = t("更多動作（重新命名、歷史…）");
    more.setAttribute("aria-label", t("{name} 的更多動作", { name: entry.name }));
    more.append(icon("ellipsis"));
    more.addEventListener("click", (e) => {
      e.stopPropagation();
      this.#focus(row);
      const r = more.getBoundingClientRect();
      this.#showMenu(entry, r.left, r.bottom + 2);
    });
    row.append(more);
    this.#decorate(row);
    row.addEventListener("click", () => {
      this.#focus(row);
      if (entry.isDir) void this.#toggle(row, entry);
      else this.#handlers.open(entry.path);
    });
    row.addEventListener("contextmenu", (e) => {
      this.#focus(row);
      this.#context(e, entry);
    });
    return row;
  }

  async #toggle(row: HTMLElement, entry: Entry, expand?: boolean): Promise<void> {
    const open = expand ?? !this.#expanded.has(entry.path);
    const item = row.parentElement!;
    if (open) {
      this.#expanded.add(entry.path);
      // 整個項目重畫：裡面只有一個資料夾時會合併成一列（從這一列最前面的資料夾算起）。
      const next = await this.#item(this.#chainStart.get(row) ?? entry, Number(row.style.getPropertyValue("--level")), this.#handlers.list, true);
      if (!item.isConnected) return;
      const focused = row === document.activeElement;
      item.replaceWith(next);
      this.#markActive();
      const nextRow = next.querySelector<HTMLElement>(":scope > .tree-row")!;
      if (focused || row.tabIndex === 0) {
        nextRow.tabIndex = 0;
        if (focused) nextRow.focus();
      }
      this.#handlers.expandedChanged?.();
      return;
    } else {
      this.#expanded.delete(entry.path);
      item.querySelector(":scope > [role=group]")?.remove();
    }
    row.setAttribute("aria-expanded", String(open));
    this.#handlers.expandedChanged?.();
  }

  #entryOf(row: HTMLElement): Entry {
    return { path: row.dataset.path!, name: row.dataset.name ?? "", isDir: row.dataset.dir === "1" };
  }

  #focus(row: HTMLElement): void {
    for (const r of this.#el.querySelectorAll<HTMLElement>(".tree-row[tabindex='0']")) r.tabIndex = -1;
    row.tabIndex = 0;
    row.focus();
  }

  #revealFrame = 0;
  /**
   * 把目前的檔案捲進畫面：等這個畫面畫好之後才做。切換分頁時編輯區、預覽剛換上另一份文件，
   * 這時捲動會逼瀏覽器馬上把整個畫面（長文件）重新排版一次，之後畫面更新時又排一次。
   */
  #reveal(row: HTMLElement): void {
    cancelAnimationFrame(this.#revealFrame);
    this.#revealFrame = requestAnimationFrame(() =>
      setTimeout(() => {
        if (row.isConnected && row.getAttribute("aria-selected") === "true") row.scrollIntoView({ block: "nearest" });
      }),
    );
  }

  #markActive(): void {
    let found = false;
    for (const row of this.#el.querySelectorAll<HTMLElement>(".tree-row")) {
      const on = row.dataset.path === this.#active;
      row.setAttribute("aria-selected", String(on));
      if (on) {
        found = true;
        this.#reveal(row);
      }
    }
    // 至少讓一列可以用 Tab 鍵聚焦。
    if (!this.#el.querySelector(".tree-row[tabindex='0']")) {
      const first = this.#el.querySelector<HTMLElement>(found ? ".tree-row[aria-selected=true]" : ".tree-row");
      if (first) first.tabIndex = 0;
    }
  }

  #onKey(e: KeyboardEvent): void {
    const row = (e.target as HTMLElement).closest<HTMLElement>(".tree-row");
    if (!row || e.isComposing || (e.target as HTMLElement).tagName === "INPUT") return;
    const rows = [...this.#el.querySelectorAll<HTMLElement>(".tree-row:not([hidden])")];
    const i = rows.indexOf(row);
    const entry = this.#entryOf(row);
    switch (e.key) {
      case "ArrowDown":
        if (rows[i + 1]) this.#focus(rows[i + 1]);
        break;
      case "ArrowUp":
        if (rows[i - 1]) this.#focus(rows[i - 1]);
        break;
      case "ArrowRight":
        if (entry.isDir && row.getAttribute("aria-expanded") !== "true") void this.#toggle(row, entry, true);
        else if (rows[i + 1]) this.#focus(rows[i + 1]);
        break;
      case "ArrowLeft":
        if (entry.isDir && row.getAttribute("aria-expanded") === "true") void this.#toggle(row, entry, false);
        else {
          const parent = row.parentElement?.parentElement?.closest("[role=none]")?.querySelector<HTMLElement>(":scope > .tree-row");
          if (parent) this.#focus(parent);
        }
        break;
      case "Enter":
        if (entry.isDir) void this.#toggle(row, entry);
        else this.#handlers.open(entry.path);
        break;
      case "F2":
        this.#handlers.action("rename", entry);
        break;
      case "Delete":
        this.#handlers.action("trash", entry);
        break;
      case "ContextMenu": {
        const r = row.getBoundingClientRect();
        this.#showMenu(entry, r.left + 24, r.bottom);
        break;
      }
      default:
        return;
    }
    e.preventDefault();
  }

  #showMenu(entry: Entry, x: number, y: number): void {
    if (!entry.isDir && this.#handlers.fileMenu?.(entry, x, y)) return;
    const remote = !!this.#handlers.remote?.();
    const items: { label: string; key?: string; run(): void }[] = [
      ...MENU.filter((m) => {
        if ((m.dirOnly && !entry.isDir) || (m.fileOnly && entry.isDir)) return false;
        // 遠端資料夾才能上傳、下載；遠端的檔案不在這台電腦上，不能在檔案總管中顯示。
        return m.remote ? remote : !(remote && m.action === "reveal");
      }).map((m) => ({ label: m.label, key: m.key, run: () => this.#handlers.action(m.action, entry) })),
      ...(this.#handlers.menuItems?.(entry) ?? []).filter((m) => m.when?.() ?? true),
    ];
    this.#menu.replaceChildren(
      ...items.map((m) => {
        const b = document.createElement("button");
        b.type = "button";
        b.role = "menuitem";
        b.append(Object.assign(document.createElement("span"), { textContent: m.label }));
        if (m.key) b.append(Object.assign(document.createElement("kbd"), { textContent: m.key }));
        b.addEventListener("click", () => {
          this.#menu.hidePopover();
          m.run();
        });
        return b;
      }),
    );
    this.#menu.style.left = `${Math.min(x, window.innerWidth - 240)}px`;
    this.#menu.style.top = `${Math.min(y, window.innerHeight - 260)}px`;
    this.#menu.style.right = "auto";
    this.#menu.showPopover();
    this.#menu.querySelector<HTMLElement>("button")?.focus();
  }
}
