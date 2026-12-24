/**
 * 工作項目的「附件」段落：清單換成檔案小方塊（副檔名或縮圖、檔名、大小與時間）或一列一個檔案的清單，
 * 點一下就開啟（ZIP 是列出裡面的檔案；不在允許清單裡的類型改成另存），右邊是「另存新檔」與「刪除附件…」（先確認）。內容還是同一份 Markdown（複製成文件時是附件連結清單）。
 *
 * 標題列有排序、卡片／清單切換，附件超過 8 個時有篩選框；附件很多時先收合（卡片 2 列、清單 8 個，下一列露出一半），
 * 「顯示其他 N 個附件」展開。排序、檢視方式、有沒有展開記在設定裡（所有工作項目共用）。
 */
import { attachmentKind, extLabel, fileSize } from "../attachments.ts";
import type { AdoWorkItemAttachment } from "../desktop.ts";
import { t } from "../i18n.ts";
import { dateTime } from "../issue-doc.ts";
import type { AttachmentSort } from "../settings.ts";
import { icon } from "./icons.ts";
import { type MenuEntry, setupMenu } from "./menu.ts";

/** 附件的排序、檢視方式與有沒有展開（設定）。 */
export interface AttachmentPrefs {
  attachmentSort: AttachmentSort;
  attachmentView: "cards" | "list";
  attachmentsExpanded: boolean;
}

export interface AttachmentHandlers {
  open(href: string): void;
  save(href: string): void;
  /** 刪除附件（先確認）；沒給時不顯示刪除按鈕。 */
  remove?(href: string, name: string): void;
  /** 在 oMarker 裡修改附件的內容（文字檔）；`editable` 回傳 false 的附件、沒給時不顯示「修改」按鈕。 */
  edit?(href: string): void;
  editable?(name: string): boolean;
  /** 圖片的縮圖（data: 網址）。 */
  thumb(href: string): Promise<string>;
  /** 附件的資料（和清單同樣的順序；排序用大小、上傳時間）。 */
  items?: readonly AdoWorkItemAttachment[];
  prefs?(): AttachmentPrefs;
  setPrefs?(patch: Partial<AttachmentPrefs>): void;
}

/** 「附件（{n}）」標題：任何數字都算（單複數的翻譯也都比對）。 */
function isAttachmentsTitle(text: string): boolean {
  const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const forms = [1, 2].map((n) => escape(t("附件（{n}）", { n: 987650 + n })).replace(String(987650 + n), "\\d+"));
  return new RegExp(`^(?:${forms.join("|")})$`).test(text.trim());
}

/** 檔案類型的顏色（副檔名小方塊）。 */
function tone(name: string): string {
  if (/\.(xlsx?|csv|ods)$/i.test(name)) return "sheet";
  if (/\.(docx?|odt|rtf)$/i.test(name)) return "doc";
  if (/\.pdf$/i.test(name)) return "pdf";
  if (/\.(pptx?|odp)$/i.test(name)) return "slide";
  if (/\.(zip|7z|rar|tar|gz)$/i.test(name)) return "zip";
  return attachmentKind(name) === "text" ? "text" : "other";
}

/** 一個附件：資料與兩種顯示方式（卡片、清單的一列）。 */
interface Entry {
  name: string;
  size: number | null;
  created: number | null;
  ext: string;
  tile: HTMLElement;
  row: HTMLTableRowElement;
}

/** 收合時清單顯示幾個、卡片顯示幾列；超過幾個附件時出現篩選框。 */
const LIST_ROWS = 8;
const CARD_ROWS = 2;
const FILTER_FROM = 8;

const SORT_LABELS: Record<AttachmentSort, () => string> = {
  "date-desc": () => t("日期（新到舊）"),
  "date-asc": () => t("日期（舊到新）"),
  "name-asc": () => t("名稱（A → Z）"),
  "name-desc": () => t("名稱（Z → A）"),
  "size-desc": () => t("大小（大到小）"),
  "size-asc": () => t("大小（小到大）"),
  type: () => t("類型（相同類型放一起）"),
};

function compare(sort: AttachmentSort): (a: Entry, b: Entry) => number {
  const byName = (a: Entry, b: Entry) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });
  // 沒有大小、時間的放最後。
  const num = (x: number | null, y: number | null, dir: 1 | -1) => (x === null ? (y === null ? 0 : 1) : y === null ? -1 : (x - y) * dir);
  switch (sort) {
    case "name-asc":
      return byName;
    case "name-desc":
      return (a, b) => byName(b, a);
    case "size-desc":
      return (a, b) => num(a.size, b.size, -1) || byName(a, b);
    case "size-asc":
      return (a, b) => num(a.size, b.size, 1) || byName(a, b);
    case "date-asc":
      return (a, b) => num(a.created, b.created, 1) || byName(a, b);
    case "type":
      return (a, b) => a.ext.localeCompare(b.ext) || byName(a, b);
    default:
      return (a, b) => num(a.created, b.created, -1) || byName(a, b);
  }
}

/** 排序選單（每次重畫都會建一個）：按鈕已經不在畫面上的選單拿掉，不要越積越多。 */
const menus: { button: HTMLElement; root: HTMLElement }[] = [];
function sortMenu(button: HTMLButtonElement, entries: () => MenuEntry[]): void {
  for (const m of menus.splice(0).filter((m) => (m.button.isConnected ? (menus.push(m), false) : true))) m.root.remove();
  menus.push({ button, root: setupMenu(button, null, entries) });
}

/** 附件段落（`.ado-att-view`）換回文件時要做的事（見 resumeAttachments）。 */
const resumes = new WeakMap<Element, () => void>();

export function decorateAttachments(body: HTMLElement, h: AttachmentHandlers): void {
  const title = [...body.querySelectorAll("h2")].find((el) => isAttachmentsTitle(el.textContent ?? ""));
  const list = title?.nextElementSibling;
  if (!list || list.tagName !== "UL") return;
  const entries: Entry[] = [];
  // 有附件可以修改時，其他附件的那一格留空：清單裡的另存、刪除才會上下對齊。
  const names = [...list.querySelectorAll(":scope > li a[href]")].map((a) => a.textContent ?? "");
  const anyEditable = !!h.edit && names.some((n) => h.editable?.(n) ?? false);
  for (const [index, li] of [...list.querySelectorAll(":scope > li")].entries()) {
    const a = li.querySelector<HTMLAnchorElement>("a[href]");
    if (!a) continue;
    const href = a.getAttribute("href")!;
    const name = a.textContent ?? "";
    const meta = (li.textContent ?? "").slice(name.length).replace(/^・/, "").trim();
    const item = h.items?.[index]?.name === name ? h.items[index] : h.items?.find((x) => x.name === name);
    const kind = attachmentKind(name);
    // 點一下是開啟（圖片放大、ZIP 列出裡面的檔案），不用另外提示；只有不直接開啟、改成另存的類型說明原因。
    const tip = kind === "save" ? t("按一下另存新檔（為了安全不直接開啟）") : "";
    const activate = (e: Event) => {
      if ((e.target as Element).closest(".ado-att-btn")) return;
      e.preventDefault();
      e.stopPropagation();
      if (kind === "save") h.save(href);
      else h.open(href);
    };
    const badge = () => {
      const b = document.createElement("span");
      b.className = `ado-att-icon ${tone(name)}`;
      b.textContent = extLabel(name);
      return b;
    };
    const saveButton = () => {
      const save = document.createElement("button");
      save.type = "button";
      save.className = "ado-att-btn icon-only";
      save.title = t("另存新檔");
      save.setAttribute("aria-label", t("另存「{name}」", { name }));
      save.append(icon("download"));
      save.addEventListener("click", () => h.save(href));
      return save;
    };
    // 修改內容（文字檔）：鉛筆，在分頁裡修改、存回伺服器。
    const editButton = () => {
      const edit = document.createElement("button");
      edit.type = "button";
      edit.className = "ado-att-btn icon-only ado-att-edit";
      edit.title = t("修改內容");
      edit.setAttribute("aria-label", t("修改「{name}」的內容", { name }));
      edit.append(icon("pencil"));
      edit.addEventListener("click", () => h.edit!(href));
      return edit;
    };
    const editable = !!h.edit && (h.editable?.(name) ?? false);
    // 對齊用的空位：和鉛筆一樣大，看不到也按不到。
    const blankButton = () => {
      const b = editButton();
      b.className = "ado-att-btn icon-only ado-att-blank";
      b.disabled = true;
      b.tabIndex = -1;
      b.setAttribute("aria-hidden", "true");
      return b;
    };
    /** 修改、另存、刪除的按鈕（卡片、清單的一列各一組）。 */
    const buttons = (aligned = false) => {
      const lead = editable ? [editButton()] : aligned && anyEditable ? [blankButton()] : [];
      if (!h.remove) return [...lead, saveButton()];
      const del = document.createElement("button");
      del.type = "button";
      del.className = "ado-att-btn icon-only ado-att-delete";
      del.title = t("刪除附件…");
      del.setAttribute("aria-label", t("刪除附件「{name}」…", { name }));
      del.append(icon("trash"));
      // 送原本的附件網址（清單裡的連結多了 `?fileName=`）。
      del.addEventListener("click", () => h.remove!(item?.url ?? href, name));
      return [...lead, saveButton(), del];
    };
    const link = () => {
      const l = document.createElement("a");
      l.className = "ado-att-name";
      l.href = href;
      l.textContent = name;
      l.title = name;
      return l;
    };
    // 卡片。
    const tile = document.createElement("div");
    tile.className = "ado-att";
    if (tip) tile.title = tip;
    const tileBadge = badge();
    const text = document.createElement("span");
    text.className = "ado-att-text";
    const small = document.createElement("small");
    small.textContent = meta;
    text.append(link(), small);
    tile.append(tileBadge, text, ...buttons());
    tile.addEventListener("click", activate);
    // 清單的一列：名稱、類型、大小、日期、另存。
    const row = document.createElement("tr");
    row.className = "ado-att-row";
    if (tip) row.title = tip;
    const rowBadge = badge();
    const cell = (content: string | Node[], className = "") => {
      const td = document.createElement("td");
      if (className) td.className = className;
      if (typeof content === "string") td.textContent = content;
      else td.append(...content);
      return td;
    };
    const nameBox = document.createElement("span");
    nameBox.className = "ado-att-row-name";
    nameBox.append(rowBadge, link());
    row.append(
      cell([nameBox], "ado-att-cell-name"),
      cell(extLabel(name), "ado-att-cell-type"),
      cell(item?.size != null ? fileSize(item.size) : "", "ado-att-cell-size"),
      cell(item?.created ? dateTime(item.created) : "", "ado-att-cell-date"),
      cell(buttons(true), "ado-att-cell-save"),
    );
    row.addEventListener("click", activate);
    if (kind === "image") {
      for (const b of [tileBadge, rowBadge]) b.classList.add("thumb");
      void h
        .thumb(href)
        .then((src) => {
          for (const b of [tileBadge, rowBadge]) {
            b.textContent = "";
            b.style.backgroundImage = `url("${src}")`;
          }
        })
        .catch(() => {});
    }
    const created = item?.created ? Date.parse(item.created) : NaN;
    entries.push({ name, size: item?.size ?? null, created: Number.isNaN(created) ? null : created, ext: extLabel(name).toLowerCase(), tile, row });
  }
  const view = document.createElement("div");
  view.className = "ado-att-view";
  const grid = document.createElement("div");
  grid.className = "ado-atts";
  view.append(grid);
  list.replaceWith(view);
  if (!h.prefs || entries.length < 2) {
    // 只有一個附件（或沒有設定可用）：照原本的順序排卡片，不需要排序、切換。
    grid.append(...entries.map((e) => e.tile));
    return;
  }
  const prefs = h.prefs;
  const setPrefs = (patch: Partial<AttachmentPrefs>) => {
    h.setPrefs?.(patch);
    render();
  };

  // ---------- 標題列的工具：篩選、排序、卡片／清單 ----------
  const tools = document.createElement("span");
  tools.className = "ado-att-tools";
  let query = "";
  if (entries.length > FILTER_FROM) {
    const filter = document.createElement("input");
    filter.type = "search";
    filter.className = "ado-att-filter";
    filter.placeholder = t("篩選附件…");
    filter.setAttribute("aria-label", t("篩選附件"));
    filter.addEventListener("input", () => {
      query = filter.value.trim().toLowerCase();
      render();
    });
    filter.addEventListener("keydown", (e) => {
      // 標題列是 <summary>：空白鍵、Enter 不要收合段落。
      e.stopPropagation();
      if (e.key === "Escape" && filter.value) {
        e.preventDefault();
        filter.value = "";
        query = "";
        render();
      }
    });
    tools.append(filter);
  }
  const sort = document.createElement("button");
  sort.type = "button";
  sort.className = "ado-att-sort";
  sort.id = `ado-att-sort-${Math.random().toString(36).slice(2)}`;
  sortMenu(sort, () =>
    (Object.keys(SORT_LABELS) as AttachmentSort[]).map((key) => ({
      label: SORT_LABELS[key](),
      checked: () => prefs().attachmentSort === key,
      run: () => setPrefs({ attachmentSort: key }),
    })),
  );
  const seg = document.createElement("span");
  seg.className = "ado-att-views";
  seg.setAttribute("role", "group");
  seg.setAttribute("aria-label", t("附件的顯示方式"));
  const viewButton = (mode: "cards" | "list", iconName: string, label: string) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = `ado-att-view-${mode}`;
    b.append(icon(iconName), document.createTextNode(label));
    b.addEventListener("click", () => setPrefs({ attachmentView: mode }));
    return b;
  };
  const cardsButton = viewButton("cards", "layout-grid", t("卡片"));
  const listButton = viewButton("list", "list", t("清單"));
  seg.append(cardsButton, listButton);
  tools.append(sort, seg);
  // 標題列是 <summary>：按工具之間的空白不要收合段落（按鈕、篩選框本身不會）。
  tools.addEventListener("click", (e) => {
    e.stopPropagation();
    if (!(e.target as Element).closest("button, input")) e.preventDefault();
  });
  view.prepend(tools);

  // ---------- 清單的表格 ----------
  // 表格不吃 max-height：收合時裁的是外面這一層。
  const tableBox = document.createElement("div");
  tableBox.className = "ado-att-list";
  const table = document.createElement("table");
  table.className = "ado-att-table";
  tableBox.append(table);
  const columns: { label: string; className: string; sorts: AttachmentSort[] }[] = [
    { label: t("名稱"), className: "ado-att-cell-name", sorts: ["name-asc", "name-desc"] },
    { label: t("類型"), className: "ado-att-cell-type", sorts: ["type"] },
    { label: t("大小"), className: "ado-att-cell-size", sorts: ["size-desc", "size-asc"] },
    { label: t("日期"), className: "ado-att-cell-date", sorts: ["date-desc", "date-asc"] },
  ];
  const headRow = document.createElement("tr");
  const headCells = columns.map((c) => {
    const th = document.createElement("th");
    th.className = c.className;
    th.scope = "col";
    const b = document.createElement("button");
    b.type = "button";
    b.className = "ado-att-col";
    b.title = t("依「{name}」排序（再按一次反過來）", { name: c.label });
    // 按欄名排序：已經是這一欄就反過來。
    b.addEventListener("click", () => {
      const i = c.sorts.indexOf(prefs().attachmentSort);
      setPrefs({ attachmentSort: c.sorts[(i + 1) % c.sorts.length] });
    });
    th.append(b);
    return { th, b, c };
  });
  const last = document.createElement("th");
  last.className = "ado-att-cell-save";
  headRow.append(...headCells.map((x) => x.th), last);
  const thead = document.createElement("thead");
  thead.append(headRow);
  const tbody = document.createElement("tbody");
  table.append(thead, tbody);

  // ---------- 收合、篩選的結果 ----------
  const found = document.createElement("p");
  found.className = "ado-att-found";
  const more = document.createElement("button");
  more.type = "button";
  more.className = "ado-att-more";
  more.addEventListener("click", () => setPrefs({ attachmentsExpanded: !prefs().attachmentsExpanded }));
  view.append(found, more);

  /** 收合時顯示幾個（卡片是 2 列，看一列放得下幾個）。 */
  const limit = () => {
    if (prefs().attachmentView === "list") return LIST_ROWS;
    const cols = getComputedStyle(grid).gridTemplateColumns.split(" ").filter(Boolean).length || 3;
    return cols * CARD_ROWS;
  };
  /** 收合：只看得到前幾個，下一列露出一半（看得出還有）；被蓋住的不能點、Tab 不會停。 */
  const clip = () => {
    const box = prefs().attachmentView === "list" ? tableBox : grid;
    const items = prefs().attachmentView === "list" ? [...tbody.rows] : [...grid.children];
    const shown = items.filter((el) => !(el as HTMLElement).hidden);
    const n = limit();
    const collapse = !query && !prefs().attachmentsExpanded && shown.length > n;
    box.classList.toggle("ado-att-clipped", collapse);
    box.style.maxHeight = "";
    for (const el of shown) (el as HTMLElement).inert = false;
    more.hidden = query !== "" || shown.length <= n;
    more.replaceChildren(icon(collapse ? "chevron-down" : "chevron-up"), document.createTextNode(collapse ? t("顯示其他 {n} 個附件", { n: shown.length - n }) : t("收合")));
    if (!collapse) return;
    const peek = shown[n] as HTMLElement;
    const top = box.getBoundingClientRect().top;
    const r = peek.getBoundingClientRect();
    box.style.maxHeight = `${Math.ceil(r.top - top + r.height / 2)}px`;
    for (const el of shown.slice(n)) (el as HTMLElement).inert = true;
  };

  function render(): void {
    const p = prefs();
    const sorted = [...entries].sort(compare(p.attachmentSort));
    const match = (e: Entry) => !query || e.name.toLowerCase().includes(query);
    for (const e of sorted) e.tile.hidden = e.row.hidden = !match(e);
    const list = p.attachmentView === "list";
    if (list) {
      tbody.replaceChildren(...sorted.map((e) => e.row));
      if (grid.isConnected) grid.replaceWith(tableBox);
    } else {
      grid.replaceChildren(...sorted.map((e) => e.tile));
      if (tableBox.isConnected) tableBox.replaceWith(grid);
    }
    sort.replaceChildren(icon("arrow-down-up"), document.createTextNode(t("排序：{name}", { name: SORT_LABELS[p.attachmentSort]() })));
    cardsButton.setAttribute("aria-pressed", String(!list));
    listButton.setAttribute("aria-pressed", String(list));
    for (const { th, b, c } of headCells) {
      const on = c.sorts.includes(p.attachmentSort);
      th.classList.toggle("sorted", on);
      th.setAttribute("aria-sort", on ? (/-desc$/.test(p.attachmentSort) ? "descending" : "ascending") : "none");
      b.replaceChildren(document.createTextNode(c.label), document.createTextNode(on && c.sorts.length > 1 ? (/-desc$/.test(p.attachmentSort) ? " ▼" : " ▲") : ""));
    }
    const hits = sorted.filter(match).length;
    found.hidden = !query;
    found.textContent = hits ? t("{total} 個附件中有 {n} 個符合", { total: entries.length, n: hits }) : t("沒有符合「{text}」的附件", { text: query });
    // 篩選時不收合，也就不用量位置：馬上套用，收合時蓋住的（inert）立刻可以點，「顯示其他 N 個附件」和截掉的高度也不會多留一個畫面。
    if (query) clip();
    // 其他時候量位置要等排好（卡片一列放幾個看寬度）。
    else requestAnimationFrame(clip);
  }
  // 寬度變了（一列放得下的卡片數不同）：重新決定收合到哪裡。
  // 畫面離開文件就停止觀察：重畫之後換掉的舊畫面才不會一直被抓著、越積越多。
  const watch = new ResizeObserver(() => (view.isConnected ? clip() : watch.disconnect()));
  /** 開始觀察寬度，照目前的設定排一次。 */
  const start = () => {
    watch.observe(view);
    render();
  };
  // 切到別的分頁時畫面只是先留著，切回來換上的還是這一個（不重畫），觀察卻已經停了：那時重新開始。
  // 離開的這段時間寬度變了，或在別的工作項目換了排序、卡片或清單、展開（設定是共用的），也在這時候跟上。
  resumes.set(view, start);
  start();
}

/** 留著的畫面換回文件之後呼叫（切換分頁回來，沒有重畫）：附件段落重新觀察寬度、照目前的設定排一次。 */
export function resumeAttachments(body: HTMLElement): void {
  for (const view of body.querySelectorAll(".ado-att-view")) resumes.get(view)?.();
}

/** 排序、檢視方式等工具移到附件段落的標題列（段落整理好之後呼叫；「加入附件…」在它右邊）。 */
export function placeAttachmentTools(body: HTMLElement): void {
  const tools = body.querySelector<HTMLElement>(".ado-att-view > .ado-att-tools");
  const head = body.querySelector<HTMLElement>('.ado-sec[data-kind="attachments"] > .ado-sec-head');
  if (!tools || !head) return;
  const add = head.querySelector(".ado-attach-add");
  head.insertBefore(tools, add);
}
