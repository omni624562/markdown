/**
 * Excel 篩選的「依顏色」（見 sheet-filter.ts）：▾ 選單最上面列出這一欄用到的儲存格底色與文字顏色，各一個色塊（寫有幾列），
 * 按一下只顯示那個顏色的列，可以選好幾個，再按一次取消。底色與文字顏色都選時，兩個都要符合。
 * 看到的顏色為準：設定格式化的條件標出的顏色也算；白色的底、黑色的字和沒設定的當作同一種。
 */
import { t } from "../i18n.ts";
import { type Sheet, sheetConditions } from "../office-read.ts";

export type ColorKind = "fill" | "text";
/** 一欄選了哪些顏色（`""` 是無填滿、自動）。 */
export type ColorPick = Record<ColorKind, Set<string>>;
/** 某一格看到的顏色。 */
export type ColorOf = (kind: ColorKind, row: number, col: number) => string;

const PLAIN: Record<ColorKind, string> = { fill: "#FFFFFF", text: "#000000" };

/** 工作表每一格的顏色（設定格式化的條件先算好一次，之後查很快）。 */
export function sheetColors(sheet: Sheet): ColorOf {
  const conds = sheetConditions(sheet);
  return (kind, row, col) => {
    const format = sheet.formats[sheet.styles[row]?.[col] ?? 0];
    const cond = conds?.get(`${row},${col}`);
    const c = kind === "fill" ? (cond?.fill ?? format?.fill) : (cond?.color ?? sheet.colors[row]?.[col] ?? format?.color);
    const hex = c?.toUpperCase() ?? "";
    return hex === PLAIN[kind] ? "" : hex;
  };
}

export const picked = (p: ColorPick | undefined): boolean => !!p && p.fill.size + p.text.size > 0;

/** 這一格的顏色符不符合選的（沒選的那一種不限）。 */
export function matches(p: ColorPick, colorOf: ColorOf, row: number, col: number): boolean {
  return (["fill", "text"] as const).every((kind) => !p[kind].size || p[kind].has(colorOf(kind, row, col)));
}

/** 這一欄用到的顏色與列數：多的在前面，沒設定顏色的放最後。 */
export function countColors(kind: ColorKind, colorOf: ColorOf, from: number, to: number, col: number): [string, number][] {
  const n = new Map<string, number>();
  for (let r = from; r < to; r++) {
    const c = colorOf(kind, r, col);
    n.set(c, (n.get(c) ?? 0) + 1);
  }
  return [...n].sort((a, b) => (a[0] === "" ? 1 : b[0] === "" ? -1 : b[1] - a[1]));
}

/** 底色上的字用黑的還是白的。 */
function onFill(hex: string): string {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return r * 0.299 + g * 0.587 + b * 0.114 > 140 ? "#000" : "#fff";
}

/** 選單最上面的顏色區；這一欄底色與文字顏色都只有一種（也沒有選）時是 null。 */
export function colorSection(counts: Record<ColorKind, [string, number][]>, pick: ColorPick, changed: () => void): HTMLElement | null {
  const box = document.createElement("div");
  box.className = "sheet-colors";
  const buttons: { b: HTMLButtonElement; kind: ColorKind; color: string }[] = [];
  const clear = document.createElement("button");
  clear.type = "button";
  clear.className = "sheet-colors-clear";
  clear.textContent = t("清除顏色");
  const paint = () => {
    for (const { b, kind, color } of buttons) b.setAttribute("aria-pressed", String(pick[kind].has(color)));
    clear.hidden = !picked(pick);
  };
  clear.addEventListener("click", () => {
    pick.fill.clear();
    pick.text.clear();
    paint();
    buttons[0]?.b.focus();
    changed();
  });
  for (const kind of ["fill", "text"] as const) {
    if (counts[kind].length < 2 && !pick[kind].size) continue;
    const name = kind === "fill" ? t("儲存格底色") : t("文字顏色");
    const head = document.createElement("div");
    head.className = "sheet-colors-head";
    head.append(name);
    if (!buttons.length) head.append(clear);
    const row = document.createElement("div");
    row.className = "sheet-colors-row";
    row.role = "group";
    row.setAttribute("aria-label", name);
    // 選了的顏色後來沒有了（改過內容）：照樣列出來，才取消得掉。
    const list = [...counts[kind], ...[...pick[kind]].filter((c) => !counts[kind].some(([x]) => x === c)).map((c): [string, number] => [c, 0])];
    for (const [color, n] of list) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "sheet-color";
      const plain = kind === "fill" ? t("無填滿") : t("自動");
      if (kind === "fill" && color) {
        b.style.backgroundColor = color;
        b.style.color = onFill(color);
      }
      if (kind === "text") {
        const a = document.createElement("span");
        a.className = "sheet-color-a";
        a.setAttribute("aria-hidden", "true");
        a.textContent = "A";
        if (color) a.style.color = color;
        b.append(a);
      }
      b.append(color ? String(n) : `${plain} ${n}`);
      b.setAttribute("aria-label", t("{kind} {color}（{n} 列）", { kind: name, color: color || plain, n }));
      b.addEventListener("click", () => {
        if (!pick[kind].delete(color)) pick[kind].add(color);
        paint();
        changed();
      });
      buttons.push({ b, kind, color });
      row.append(b);
    }
    box.append(head, row);
  }
  if (!buttons.length) return null;
  paint();
  return box;
}
