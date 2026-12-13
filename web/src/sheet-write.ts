/**
 * Excel 內建檢視改好的儲存格寫回活頁簿（.xlsx）：只改有編輯的工作表裡、有編輯的那幾格，
 * 其他檔案（格式、圖表、巨集、樞紐分析表、隱藏的工作表……）原樣保留，所以 oMarker 看不到的內容不會不見。
 *
 * - 文字寫成 inline string（不動共用字串表，Excel 下次存檔時會自己整理）。
 * - 看起來是數字、百分比、日期（格子是日期格式時）的寫成數字，和在 Excel 裡輸入一樣。
 * - 公式不重算：活頁簿設定成開啟時全部重新計算（`fullCalcOnLoad`），用 Excel 開就是新的結果。
 */
import JSZip from "jszip";
import { columnName, plainNumber } from "./office-read.ts";
import { formatDate, formatNumber } from "./sheet-style.ts";

/** 一格要寫的值。 */
export type CellValue = { kind: "empty" } | { kind: "number"; v: string } | { kind: "bool"; v: boolean } | { kind: "text"; v: string };

/** 一個工作表要改的格子（`path` 是工作表在活頁簿裡的位置，`kinds` 是儲存格格式是不是日期、數字格式代碼）。 */
export interface SheetEdits {
  path: string;
  cells: { row: number; col: number; text: string; style: number }[];
  kinds: { date: boolean; code?: string }[];
}

const NUMBER = /^[-+]?(?:\d{1,3}(?:,\d{3})+|\d+)?(?:\.\d+)?(?:[eE][-+]?\d+)?$/;
const DATE = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/;

/** 輸入的文字換成要寫的值（和在 Excel 裡輸入一樣：數字、百分比、TRUE／FALSE；格子是日期格式時日期換成序號）。 */
export function cellValue(text: string, kind?: { date: boolean; code?: string }): CellValue {
  const s = text.trim();
  if (!s) return { kind: "empty" };
  // 「文字」格式（@）的格子：輸入什麼就存什麼。
  if (kind?.code === "@") return { kind: "text", v: text };
  if (/\d/.test(s) && NUMBER.test(s)) return { kind: "number", v: String(Number(s.replace(/,/g, ""))) };
  const percent = /^(.*\d)\s*%$/.exec(s);
  if (percent && NUMBER.test(percent[1])) return { kind: "number", v: String(Number(percent[1].replace(/,/g, "")) / 100) };
  if (/^(true|false)$/i.test(s)) return { kind: "bool", v: /^true$/i.test(s) };
  const date = kind?.date ? DATE.exec(s) : null;
  if (date) {
    const [y, m, d, h, mi, sec] = date.slice(1).map((x) => Number(x ?? 0));
    const at = Date.UTC(y, m - 1, d, h, mi, sec);
    const check = new Date(at);
    if (check.getUTCFullYear() === y && check.getUTCMonth() === m - 1 && check.getUTCDate() === d) {
      return { kind: "number", v: String(Math.round(((at - Date.UTC(1899, 11, 30)) / 86400000) * 1e10) / 1e10) };
    }
  }
  return { kind: "text", v: text };
}

/** 活頁簿 `<workbook>` 裡元素的順序（`calcPr` 要放在這些前面）。 */
const AFTER_CALC = ["oleSize", "customWorkbookViews", "pivotCaches", "smartTagPr", "smartTagTypes", "webPublishing", "fileRecoveryPr", "webPublishObjects", "extLst"];

function kids(node: Element, local: string): Element[] {
  return [...node.children].filter((c) => c.localName === local);
}

/** XML 文件寫回文字（保留原本開頭的 `<?xml …?>` 宣告）。 */
function serialize(doc: Document, original: string): string {
  const declaration = /^\s*(<\?xml[^?]*\?>)/.exec(original)?.[1];
  const body = new XMLSerializer().serializeToString(doc).replace(/^<\?xml[^?]*\?>\s*/, "");
  return declaration ? `${declaration}\r\n${body}` : body;
}

async function parse(zip: JSZip, path: string): Promise<{ doc: Document; text: string }> {
  const file = zip.file(path);
  if (!file) throw new Error(`missing ${path}`);
  const text = await file.async("string");
  const doc = new DOMParser().parseFromString(text, "application/xml");
  if (doc.getElementsByTagName("parsererror").length) throw new Error(`invalid ${path}`);
  return { doc, text };
}

/** 一格寫成新的值（保留儲存格格式 `s`；公式的格子不會傳進來）。 */
function setCell(doc: Document, c: Element, value: CellValue): void {
  const ns = c.namespaceURI;
  for (const child of [...c.children]) if (["v", "is", "f"].includes(child.localName)) child.remove();
  c.removeAttribute("t");
  const el = (name: string, text?: string) => {
    const e = doc.createElementNS(ns, name);
    if (text !== undefined) e.textContent = text;
    return e;
  };
  if (value.kind === "number") c.append(el("v", value.v));
  else if (value.kind === "bool") {
    c.setAttribute("t", "b");
    c.append(el("v", value.v ? "1" : "0"));
  } else if (value.kind === "text") {
    c.setAttribute("t", "inlineStr");
    const t = el("t", value.v);
    if (/^\s|\s$|\n/.test(value.v)) t.setAttributeNS("http://www.w3.org/XML/1998/namespace", "xml:space", "preserve");
    const is = el("is");
    is.append(t);
    c.append(is);
  }
}

/** 找到（或照順序加上）第 `row` 列（從 0 開始）。 */
function rowElement(doc: Document, data: Element, row: number): Element {
  const r = row + 1;
  const rows = kids(data, "row");
  const hit = rows.find((x) => Number(x.getAttribute("r")) === r);
  if (hit) return hit;
  const e = doc.createElementNS(data.namespaceURI, "row");
  e.setAttribute("r", String(r));
  data.insertBefore(e, rows.find((x) => Number(x.getAttribute("r")) > r) ?? null);
  return e;
}

/** 欄的位置（`B12` → 1）。 */
function colOf(ref: string): number {
  const letters = /^[A-Z]+/.exec(ref)?.[0] ?? "";
  let n = 0;
  for (const ch of letters) n = n * 26 + ch.charCodeAt(0) - 64;
  return n - 1;
}

/** 找到（或照順序加上）一格。 */
function cellElement(doc: Document, row: Element, rowIndex: number, col: number, style: number): Element {
  const ref = `${columnName(col)}${rowIndex + 1}`;
  const cells = kids(row, "c");
  const hit = cells.find((x) => x.getAttribute("r") === ref);
  if (hit) return hit;
  const e = doc.createElementNS(row.namespaceURI, "c");
  e.setAttribute("r", ref);
  if (style) e.setAttribute("s", String(style));
  row.insertBefore(e, cells.find((x) => colOf(x.getAttribute("r") ?? "") > col) ?? null);
  // `spans`（這一列用到哪幾欄）只是提示，加了格子之後可能不對：拿掉，Excel 會自己算。
  row.removeAttribute("spans");
  return e;
}

/** 把編輯寫進活頁簿，回傳新的檔案內容。 */
export async function writeSheetEdits(data: ArrayBuffer, edits: SheetEdits[]): Promise<Uint8Array> {
  const zip = await JSZip.loadAsync(data);
  for (const sheet of edits) {
    if (!sheet.cells.length) continue;
    const { doc, text } = await parse(zip, sheet.path);
    const data = doc.getElementsByTagNameNS("*", "sheetData")[0];
    if (!data) throw new Error(`invalid ${sheet.path}`);
    for (const cell of sheet.cells) {
      const value = cellValue(cell.text, sheet.kinds[cell.style]);
      const row = rowElement(doc, data, cell.row);
      const c = cellElement(doc, row, cell.row, cell.col, cell.style);
      setCell(doc, c, value);
      // 清空、沒有格式的格子整個拿掉（和 Excel 一樣）。
      if (value.kind === "empty" && !c.getAttribute("s")) c.remove();
    }
    zip.file(sheet.path, serialize(doc, text));
  }
  // 公式在開啟時重新計算（oMarker 不會算公式，改了數字之後合計要等 Excel 算）。
  const { doc: book, text: bookText } = await parse(zip, "xl/workbook.xml");
  const root = book.documentElement;
  let calc = kids(root, "calcPr")[0];
  if (!calc) {
    calc = book.createElementNS(root.namespaceURI, "calcPr");
    root.insertBefore(calc, [...root.children].find((c) => AFTER_CALC.includes(c.localName)) ?? null);
  }
  calc.setAttribute("fullCalcOnLoad", "1");
  zip.file("xl/workbook.xml", serialize(book, bookText));
  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE", compressionOptions: { level: 6 } });
}

/** 寫進去的值在檢視裡怎麼顯示（照格子的數字、日期格式），以及是不是數字（靠右）。 */
export function displayText(text: string, kind?: { date: boolean; code?: string }): { text: string; number: boolean } {
  const value = cellValue(text, kind);
  if (value.kind === "empty") return { text: "", number: false };
  if (value.kind === "bool") return { text: value.v ? "TRUE" : "FALSE", number: false };
  if (value.kind === "text") return { text: value.v, number: false };
  const n = Number(value.v);
  if (kind?.date && kind.code) return { text: formatDate(n, kind.code), number: true };
  const shown = kind?.code ? formatNumber(n, kind.code) : null;
  return { text: shown?.text ?? plainNumber(value.v), number: true };
}

/**
 * 剪貼簿裡的表格：Excel 複製的是以 Tab 分隔欄、換行分隔列的文字，格子裡有換行、Tab 或引號時整格用引號括起來
 * （引號寫成兩個）。回傳列 → 欄的文字；最後一個換行不算一列。
 */
export function parseClipboardTable(text: string): string[][] {
  const s = text.replace(/\r\n?/g, "\n").replace(/\n$/, "");
  if (!s) return [];
  const nextSep = (from: number) => {
    const m = /[\t\n]/.exec(s.slice(from));
    return m ? from + m.index : s.length;
  };
  const rows: string[][] = [];
  let row: string[] = [];
  let i = 0;
  for (;;) {
    let field = "";
    let end = -1;
    if (s[i] === '"') {
      // 引號括起來的格子：到「引號後面接著 Tab、換行或結尾」為止。
      for (let j = i + 1; j < s.length; j++) {
        if (s[j] === '"' && s[j + 1] === '"') {
          field += '"';
          j++;
        } else if (s[j] === '"' && (j + 1 === s.length || s[j + 1] === "\t" || s[j + 1] === "\n")) {
          end = j + 1;
          break;
        } else field += s[j];
      }
    }
    if (end < 0) {
      // 沒有引號（或引號沒有成對）：照原樣。
      end = nextSep(i);
      field = s.slice(i, end);
    }
    row.push(field);
    i = end;
    if (i >= s.length) {
      rows.push(row);
      return rows;
    }
    if (s[i] === "\n") {
      rows.push(row);
      row = [];
    }
    i++;
  }
}
