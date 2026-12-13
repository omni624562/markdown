/**
 * 公式與範圍裡的儲存格參照：插入、刪除列時跟著移動（和 Excel 一樣），共用公式展開成每一格自己的公式。
 *
 * - 插入：插入位置（含）以下的列往下移；範圍跨過插入的位置時變大。
 * - 刪除：刪掉的列裡的單一格子變成 `#REF!`；範圍刪掉一部分時縮小，整個刪掉時變成 `#REF!`。
 * - 絕對參照（`$`）也一樣移動（插入、刪除列時 Excel 也會改）。
 *
 * 只處理字串以外的部分（`"…"` 裡的不動）；函數名稱（`LOG10(`）、表格參照（`表格1[欄]`）、外部活頁簿（`[1]工作表!A1`）不動。
 */

/** 列的變動：`at` 是第幾列開始（從 1 開始），`count` 正的是插入幾列、負的是刪除幾列。 */
export interface RowShift {
  at: number;
  count: number;
}

const MAX_ROW = 1048576;

/** 一列移到哪裡；`null` 是被刪掉了。 */
export function shiftRow(row: number, shift: RowShift): number | null {
  if (row < shift.at) return row;
  if (shift.count > 0) return Math.min(MAX_ROW, row + shift.count);
  const end = shift.at - shift.count - 1;
  return row > end ? row + shift.count : null;
}

/** 一段列（`top`～`bottom`）移到哪裡；整段被刪掉時是 `null`。 */
export function shiftSpan(top: number, bottom: number, shift: RowShift): [number, number] | null {
  if (shift.count > 0) return [shiftRow(top, shift)!, shiftRow(bottom, shift)!];
  const end = shift.at - shift.count - 1;
  const a = top < shift.at ? top : top > end ? top + shift.count : shift.at;
  const b = bottom < shift.at ? bottom : bottom > end ? bottom + shift.count : shift.at - 1;
  return a > b ? null : [a, b];
}

// 工作表名稱（可以加引號）＋驚嘆號；前面不能是名稱的一部分、外部活頁簿的 `]`、另一個 `!`。
const PREFIX = String.raw`(?:'(?:[^']|'')+'|[A-Za-z_\u0080-￿][\w.\u0080-￿]*)!`;
const CELL = String.raw`\$?[A-Z]{1,3}\$?\d+`;
const REF = new RegExp(String.raw`(?<![\w.$!\]'\u0080-￿])(${PREFIX})?(${CELL}(?::${CELL})?|\$?\d+:\$?\d+|\$?[A-Z]{1,3}:\$?[A-Z]{1,3})(?![\w(\[!\u0080-￿])`, "g");

/** 公式裡每一個參照交給 `fn` 換掉（`sheet` 是工作表名稱，沒寫時是 `undefined`）；字串裡的不動。 */
function eachRef(formula: string, fn: (sheet: string | undefined, ref: string) => string): string {
  return formula
    .split(/("(?:[^"]|"")*")/)
    .map((part, i) => (i % 2 ? part : part.replace(REF, (_, prefix: string | undefined, ref: string) => (prefix ?? "") + fn(prefix ? sheetName(prefix) : undefined, ref))))
    .join("");
}

/** `'工作表 1'!` → `工作表 1`。 */
function sheetName(prefix: string): string {
  const name = prefix.slice(0, -1);
  return name.startsWith("'") ? name.slice(1, -1).replace(/''/g, "'") : name;
}

interface Part {
  col: string;
  colAbs: boolean;
  row?: number;
  rowAbs: boolean;
}

function parsePart(text: string): Part {
  const m = /^(\$?)([A-Z]*)(\$?)(\d*)$/.exec(text)!;
  return m[2] ? { col: m[2], colAbs: !!m[1], row: m[4] ? Number(m[4]) : undefined, rowAbs: !!m[3] } : { col: "", colAbs: false, row: Number(m[4]), rowAbs: !!m[1] };
}

function partText(p: Part): string {
  return (p.col ? (p.colAbs ? "$" : "") + p.col : "") + (p.row === undefined ? "" : (p.rowAbs ? "$" : "") + p.row);
}

/** 一個參照（`A1`、`A1:B3`、`3:5`、`A:C`）的列跟著移動；整個被刪掉時回傳 `null`。 */
export function shiftRef(ref: string, shift: RowShift): string | null {
  const [a, b] = ref.split(":").map(parsePart);
  if (a.row === undefined) return ref; // 整欄：列不會變
  if (!b) {
    const row = shiftRow(a.row, shift);
    return row === null ? null : partText({ ...a, row });
  }
  const span = shiftSpan(Math.min(a.row, b.row!), Math.max(a.row, b.row!), shift);
  if (!span) return null;
  const [top, bottom] = a.row <= b.row! ? span : [span[1], span[0]];
  return `${partText({ ...a, row: top })}:${partText({ ...b, row: bottom })}`;
}

/**
 * 公式裡指到 `sheet` 這個工作表的參照跟著移動。`here` 是公式在不在這個工作表上（沒寫工作表名稱的參照指的是公式所在的工作表）。
 * 整個被刪掉的參照變成 `#REF!`。
 */
export function shiftFormula(formula: string, sheet: string, here: boolean, shift: RowShift): string {
  const target = sheet.toLowerCase();
  return eachRef(formula, (name, ref) => {
    if (name === undefined ? !here : name.toLowerCase() !== target) return ref;
    return shiftRef(ref, shift) ?? "#REF!";
  });
}

/** 範圍清單（`A1:B2 D5`，條件式格式設定、資料驗證用）跟著移動；整個被刪掉的拿掉，全部被刪掉時是空字串。 */
export function shiftSqref(sqref: string, shift: RowShift): string {
  return sqref
    .split(/\s+/)
    .filter(Boolean)
    .map((ref) => shiftRef(ref, shift))
    .filter((ref): ref is string => ref !== null)
    .join(" ");
}

/** 欄的字母 → 位置（從 1 開始）。 */
function colNumber(letters: string): number {
  let n = 0;
  for (const ch of letters) n = n * 26 + ch.charCodeAt(0) - 64;
  return n;
}

function colLetters(n: number): string {
  let s = "";
  for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

/** 共用公式搬到別的格子（相對參照跟著位移 `rows`、`cols`，絕對參照不變），和 Excel 填滿公式一樣。 */
export function moveFormula(formula: string, rows: number, cols: number): string {
  if (!rows && !cols) return formula;
  const move = (p: Part): Part => ({
    ...p,
    col: p.col && !p.colAbs ? colLetters(Math.max(1, colNumber(p.col) + cols)) : p.col,
    row: p.row !== undefined && !p.rowAbs ? Math.max(1, p.row + rows) : p.row,
  });
  return eachRef(formula, (_, ref) => ref.split(":").map(parsePart).map(move).map(partText).join(":"));
}
