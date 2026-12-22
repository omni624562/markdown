/**
 * Excel 內建檢視的篩選（和 Excel「資料 → 篩選」一樣）：按「篩選」後，標題列（凍結的最後一列；沒凍結時是第一列有兩格以上資料的列）
 * 每一欄右邊多一個 ▾，打開是那一欄所有的值（勾選框，可以打字找），只顯示勾著的列；
 * 上面有這一欄用到的顏色，按了只顯示那個顏色的列（見 sheet-filter-colors.ts）。只影響畫面，不改檔案；再按一次「篩選」全部取消。
 * 篩選掉的列只是藏起來（列號、編輯、插入刪除列都照原本的位置）。
 */
import { t } from "../i18n.ts";
import type { Sheet } from "../office-read.ts";
import { icon } from "../ui/icons.ts";
import { MultiSelect } from "../ui/multi-select.ts";
import { announce } from "../ui/toast.ts";
import { type ColorOf, type ColorPick, colorSection, countColors, matches, picked, sheetColors } from "./sheet-filter-colors.ts";

export interface SheetFilterHost {
  view: HTMLElement;
  tools: HTMLElement;
  sheets: Sheet[];
  /** 目前的工作表。 */
  index(): number;
  /** 目前的凍結窗格（含在檢視裡調整過的）。 */
  frozen(): { rows: number; cols: number };
  /** 重畫目前的工作表。 */
  redraw(): void;
}

export interface SheetFilter {
  /** 畫好工作表之後：標題列加上 ▾、藏起篩選掉的列。 */
  apply(): void;
  /** 第 `sheet` 個工作表的第 `row` 列有沒有被篩選掉。 */
  hidden(sheet: number, row: number): boolean;
}

interface FilterState {
  /** 標題列（這一列下面的才篩選）。 */
  header: number;
  /** 每一欄只顯示哪些值（沒有的欄不篩選）。 */
  cols: Map<number, Set<string>>;
  /** 每一欄只顯示哪些顏色。 */
  colors: Map<number, ColorPick>;
}

const BLANK = "\u0000";

const cellText = (sheet: Sheet, row: number, col: number) => sheet.rows[row]?.[col] ?? "";

/** 標題列：凍結的最後一列，否則第一列有兩格以上資料的（上面的大標題跳過），都沒有時是第一列有資料的。 */
export function headerRow(rows: string[][], frozen: number): number {
  if (frozen > 0) return frozen - 1;
  const filled = (r: string[]) => r.filter((v) => v !== "").length;
  const wide = rows.findIndex((r) => filled(r) >= 2);
  if (wide >= 0) return wide;
  return Math.max(0, rows.findIndex((r) => filled(r) > 0));
}

export function setupSheetFilter(host: SheetFilterHost): SheetFilter {
  const { view, sheets } = host;
  const states = new Map<number, FilterState>();
  /** 每一欄的選單（工作表、欄 → 選單）：重畫時把按鈕搬到新的標題格裡。 */
  const menus = new Map<string, MultiSelect>();

  /** 每個工作表的顏色：重畫、改過內容（設定格式化的條件會變）後重新算。 */
  const colorCache = new Map<number, ColorOf>();
  const colorsOf = (i: number): ColorOf => {
    let c = colorCache.get(i);
    if (!c) colorCache.set(i, (c = sheetColors(sheets[i])));
    return c;
  };
  const filtered = (st: FilterState, col: number) => st.cols.has(col) || picked(st.colors.get(col));

  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.className = "btn btn-small sheet-filter";
  toggle.title = t("篩選：標題列每一欄可以選只顯示哪些值、哪些顏色（只影響畫面，不改檔案）");
  toggle.addEventListener("click", () => {
    const i = host.index();
    if (states.has(i)) {
      states.delete(i);
      announce(t("已取消篩選"));
    } else {
      const header = headerRow(sheets[i].rows, host.frozen().rows);
      states.set(i, { header, cols: new Map(), colors: new Map() });
      announce(t("第 {n} 列是標題列：按欄右邊的 ▾ 選要顯示哪些值", { n: header + 1 }));
    }
    host.redraw();
  });
  host.tools.append(toggle);

  const hidden = (i: number, row: number): boolean => {
    const st = states.get(i);
    const sheet = sheets[i];
    if (!st || !sheet || row <= st.header || row >= sheet.rows.length) return false;
    for (const [col, keep] of st.cols) {
      const v = cellText(sheet, row, col);
      if (!keep.has(v === "" ? BLANK : v)) return true;
    }
    for (const [col, pick] of st.colors) if (picked(pick) && !matches(pick, colorsOf(i), row, col)) return true;
    return false;
  };

  /** 一欄的選單（第一次用到時建立）。 */
  const menuFor = (i: number, col: number): MultiSelect => {
    const key = `${i}:${col}`;
    const found = menus.get(key);
    if (found) return found;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "sheet-filter-btn";
    // 打開前先換成這一欄現在的值（修改過內容也是最新的）。
    button.addEventListener("click", () => {
      const st = states.get(i);
      const sheet = sheets[i];
      if (!st || !sheet) return;
      const values = new Set<string>();
      for (let r = st.header + 1; r < sheet.rows.length; r++) {
        const v = cellText(sheet, r, col);
        values.add(v === "" ? BLANK : v);
      }
      const sorted = [...values].sort((a, b) => (a === BLANK ? 1 : b === BLANK ? -1 : a.localeCompare(b, undefined, { numeric: true })));
      menu.setOptions(sorted.map((v) => [v, v === BLANK ? t("（空白）") : v]));
      menu.value = st.cols.has(col) ? [...st.cols.get(col)!] : [];
    });
    // 不要當成點了標題格（選格子、展開被截掉的格子）。
    button.addEventListener("click", (e) => e.stopPropagation());
    button.addEventListener("dblclick", (e) => e.stopPropagation());
    const menu = new MultiSelect({
      label: t("篩選第 {col} 欄", { col: columnName(col) }),
      all: t("全部"),
      button,
      top: () => {
        const st = states.get(i);
        const sheet = sheets[i];
        if (!st || !sheet) return null;
        colorCache.delete(i);
        const pick = st.colors.get(col) ?? { fill: new Set<string>(), text: new Set<string>() };
        st.colors.set(col, pick);
        const count = (kind: "fill" | "text") => countColors(kind, colorsOf(i), st.header + 1, sheet.rows.length, col);
        return colorSection({ fill: count("fill"), text: count("text") }, pick, () => i === host.index() && apply());
      },
      onChange: (values) => {
        const st = states.get(i);
        if (!st) return;
        if (values.length) st.cols.set(col, new Set(values));
        else st.cols.delete(col);
        if (i === host.index()) apply();
      },
    });
    menus.set(key, menu);
    return menu;
  };

  function apply(): void {
    const i = host.index();
    const st = states.get(i);
    const sheet = sheets[i];
    toggle.setAttribute("aria-pressed", String(!!st));
    colorCache.delete(i);
    const rows = view.querySelectorAll<HTMLTableRowElement>("table.sheet-grid tbody tr");
    let shown = 0;
    let total = 0;
    if (st && sheet) {
      const width = Math.max(0, ...sheet.rows.map((r) => r.length));
      const head = rows[st.header];
      for (const td of head?.querySelectorAll<HTMLElement>("td[data-c]") ?? []) {
        const col = Number(td.dataset.c);
        if (col >= width) continue;
        const menu = menuFor(i, col);
        const active = filtered(st, col);
        menu.el.replaceChildren(icon(active ? "funnel" : "chevron-down"));
        menu.el.classList.toggle("active", active);
        const label = active ? t("第 {col} 欄已篩選…", { col: columnName(col) }) : t("篩選第 {col} 欄…", { col: columnName(col) });
        menu.el.title = label;
        menu.el.setAttribute("aria-label", label);
        td.classList.add("sheet-filter-head");
        td.append(menu.el);
      }
      for (let r = st.header + 1; r < sheet.rows.length; r++) {
        const tr = rows[r];
        if (!tr) continue;
        total++;
        tr.hidden = hidden(i, r);
        if (!tr.hidden) shown++;
      }
    }
    toggle.replaceChildren(icon("funnel"), document.createTextNode(st && [...st.cols.keys(), ...st.colors.keys()].some((c) => filtered(st, c)) ? t("篩選：{shown}／{total} 列", { shown, total }) : t("篩選")));
  }

  apply();
  return { apply, hidden };
}

/** 欄的字母（0 → A、26 → AA）。 */
function columnName(col: number): string {
  let s = "";
  for (let n = col + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}
