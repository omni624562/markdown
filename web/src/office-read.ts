/**
 * Excel（.xlsx）與 PowerPoint（.pptx）讀成 HTML，給分頁唯讀檢視（app/office-view.ts）。
 * 兩種都是 ZIP 裡放 XML：用 JSZip 解開、用瀏覽器的 DOMParser 讀 XML。只取看得到的內容：
 * - Excel：每個工作表的儲存格值（照數字格式顯示的數字、日期、百分比、TRUE/FALSE、文字），合併儲存格、欄寬列高，
 *   以及儲存格的樣式（字型、底色、框線、對齊、換行，見 sheet-style.ts）、設定格式化與下拉清單（見 sheet-cond.ts）；
 *   不含公式結果以外的公式、圖表、圖示集。
 * - PowerPoint：每張投影片的標題、文字（照段落與縮排）、表格與圖片（PNG、JPEG、GIF）；不是原本的版面。
 * 輸出的 HTML 顯示前還要經過 office-html.ts 的白名單。
 */
import JSZip from "jszip";
import { t } from "./i18n.ts";
import { type CondBlock, type CondFormat, type CondRule, type CondStyle, type ListRule, conditionalStyles, parseArea, parseSqref } from "./sheet-cond.ts";
import { BUILTIN_FORMATS, DEFAULT_THEME, borderCss, colorOf, formatDate, formatNumber, sheetFontPixels, themeOrder } from "./sheet-style.ts";

/** 列高最多多高（像素）：格子最多顯示六行，再高只是空白。 */
const MAX_ROW_PIXELS = 128;
import { isCompoundFile, protectedMessage, zipUncompressedSize } from "./zip-size.ts";

/** 解壓縮後超過這個大小就不讀（可能是損毀或惡意的檔案）。 */
const MAX_UNCOMPRESSED = 500 * 1024 * 1024;
/** 每個工作表最多顯示幾列、幾欄（再多畫面也看不完，還會很慢）。 */
export const MAX_ROWS = 2000;
export const MAX_COLS = 200;

async function openZip(data: ArrayBuffer, what: string): Promise<JSZip> {
  const size = zipUncompressedSize(data);
  if (size === null && isCompoundFile(data)) throw new Error(protectedMessage());
  if (size === null) throw new Error(t("這不是有效的 {what} 檔案", { what }));
  if (size > MAX_UNCOMPRESSED) throw new Error(t("這個檔案解壓縮後太大，可能是損毀或惡意的檔案"));
  return JSZip.loadAsync(data);
}

async function xml(zip: JSZip, path: string): Promise<Document | null> {
  const file = zip.file(path);
  if (!file) return null;
  const doc = new DOMParser().parseFromString(await file.async("string"), "application/xml");
  return doc.getElementsByTagName("parsererror").length ? null : doc;
}

/** 名稱空間不管，只看本地名稱。 */
function all(node: Element | Document, local: string): Element[] {
  return [...node.getElementsByTagNameNS("*", local)];
}
function first(node: Element | Document, local: string): Element | null {
  return node.getElementsByTagNameNS("*", local)[0] ?? null;
}
function kids(node: Element, local: string): Element[] {
  return [...node.children].filter((c) => c.localName === local);
}

/** 關聯檔（`_rels/x.xml.rels`）：id → 目標路徑（相對於 `base` 資料夾，整理成 ZIP 裡的完整路徑）。 */
async function rels(zip: JSZip, owner: string): Promise<Map<string, string>> {
  return new Map((await relList(zip, owner)).map((r) => [r.id, r.target]));
}

/** 關聯檔的每一筆：類型（網址的最後一段，例如 `comments`）、目標（外部的網址照原樣）。 */
export async function relList(zip: JSZip, owner: string): Promise<{ id: string; type: string; target: string }[]> {
  const dir = owner.slice(0, owner.lastIndexOf("/") + 1);
  const doc = await xml(zip, `${dir}_rels/${owner.slice(dir.length)}.rels`);
  if (!doc) return [];
  return all(doc, "Relationship").map((r) => {
    const target = r.getAttribute("Target") ?? "";
    const external = r.getAttribute("TargetMode") === "External";
    return {
      id: r.getAttribute("Id") ?? "",
      type: (r.getAttribute("Type") ?? "").split("/").pop() ?? "",
      target: external ? target : target.startsWith("/") ? target.slice(1) : normalize(dir + target),
    };
  });
}

function normalize(path: string): string {
  const out: string[] = [];
  for (const seg of path.split("/")) {
    if (seg === "..") out.pop();
    else if (seg && seg !== ".") out.push(seg);
  }
  return out.join("/");
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (text !== undefined) e.textContent = text;
  return e;
}

// ---------- Excel ----------

export interface Sheet {
  name: string;
  rows: string[][];
  /** 合併儲存格：左上角的位置與跨幾列、幾欄。 */
  merges: { row: number; col: number; rows: number; cols: number }[];
  /** 超過上限沒有顯示的部分。 */
  truncated: boolean;
  /** 每一欄的寬度（像素，照檔案裡記的欄寬）；沒記的欄是 `defaultWidth`。 */
  widths: number[];
  defaultWidth: number;
  /** 每一格用第幾個格式（`formats` 的索引）。 */
  styles: number[][];
  /** 值是數字（含日期）的格子：沒指定對齊時靠右，和 Excel 一樣。 */
  numbers: boolean[][];
  /** 照數字格式要顯示成別的顏色的格子（例如負數用紅色）。 */
  colors: (string | undefined)[][];
  /** 活頁簿的儲存格格式（所有工作表共用）。 */
  formats: CellFormat[];
  /** 自訂的列高（像素）。 */
  heights: number[];
  /** 顯示格線（Excel 裡可以關掉）。 */
  grid: boolean;
  /** 凍結窗格：上面幾列、左邊幾欄捲動時固定不動。 */
  frozen: { rows: number; cols: number };
  /** 超連結（鍵是 `列,欄`）。 */
  links: Map<string, CellLink>;
  /** 註解（鍵是 `列,欄`）：新版的對話式註解含回覆，一則一段。 */
  comments: Map<string, CellComment[]>;
  /** 工作表在活頁簿（壓縮檔）裡的位置，例如 `xl/worksheets/sheet1.xml`（存回時用）。 */
  path: string;
  /** 有公式的格子（鍵是 `列,欄`，值是公式，共用公式的其他格子是空字串）：內建檢視不能改。 */
  formulas: Map<string, string>;
  /** 每一個儲存格格式（`styles` 的值）是不是日期、數字格式的代碼（存回時把輸入的文字換成數字、日期用）。 */
  kinds: { date: boolean; code?: string }[];
  /** 工作表頁籤的顏色。 */
  tabColor?: string;
  /** 設定格式化的條件（畫表格時照目前的值算，見 sheet-cond.ts）。 */
  cond?: CondBlock[];
  /** 數字格子的值（鍵是 `列,欄`；設定格式化的條件用，顯示的文字可能有千分位、百分比）。 */
  raw?: Map<string, number>;
  /** 資料驗證的下拉清單。 */
  lists?: ListRule[];
  /** 在檢視裡調整過的欄寬（像素；只影響畫面，不改檔案）。 */
  colPixels?: (number | undefined)[];
  /** 在檢視裡調整過的列高（像素；0 是自動調整，不照檔案記的列高）。 */
  rowPixels?: (number | undefined)[];
}

/** 儲存格的超連結：外部網址（只留 http、https、mailto），或活頁簿裡的位置（工作表與儲存格）。 */
export interface CellLink {
  href?: string;
  sheet?: string;
  cell?: { row: number; col: number };
  tip?: string;
}

export interface CellComment {
  author: string;
  text: string;
}

/** 一種儲存格格式（styles.xml 的 `<cellXfs><xf>`）換成畫面上用得到的部分。 */
export interface CellFormat {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  /** 字的大小（點，檔案裡記的）；畫面上換算見 `sheetFontPixels`。 */
  size?: number;
  /** 字型的名稱（例如 `Calibri`、`新細明體`）。 */
  font?: string;
  color?: string;
  fill?: string;
  border: { top?: string; right?: string; bottom?: string; left?: string };
  align?: string;
  valign?: string;
  wrap?: boolean;
  indent?: number;
}

/** Excel 的欄寬（以「0」這個字的寬度為單位）換成像素，和 Excel 用預設字型時一樣（8.43 → 64px）。 */
export function columnPixels(width: number): number {
  return Math.round(width * 7 + 5);
}

/** `B12` → 欄 1、列 11（從 0 開始）。 */
export function cellRef(ref: string): { row: number; col: number } | null {
  const m = /^([A-Z]+)(\d+)$/.exec(ref.toUpperCase());
  if (!m) return null;
  let col = 0;
  for (const c of m[1]) col = col * 26 + (c.charCodeAt(0) - 64);
  return { row: Number(m[2]) - 1, col: col - 1 };
}

/** 內建的日期格式（numFmtId）。 */
const DATE_FORMATS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 45, 46, 47, 50, 51, 52, 53, 54, 55, 56, 57, 58]);

/** 格式代碼是日期或時間嗎（去掉引號、方括號、跳脫字元後還有 y、m、d、h、s）。 */
export function isDateFormat(code: string): boolean {
  const plain = code.replace(/"[^"]*"|\[[^\]]*\]|\\./g, "");
  return /[ymdhs]/i.test(plain) && !/^[#0.,% ]*$/.test(plain);
}

/** Excel 的日期序號（1900 年制）→ `2026/07/21` 或 `2026/07/21 14:30`。 */
export function excelDate(serial: number): string {
  const ms = Math.round((serial - 25569) * 86400 * 1000);
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  const date = `${d.getUTCFullYear()}/${pad(d.getUTCMonth() + 1)}/${pad(d.getUTCDate())}`;
  const secs = Math.round((serial % 1) * 86400);
  if (!secs) return date;
  return `${serial >= 1 ? `${date} ` : ""}${pad(Math.floor(secs / 3600))}:${pad(Math.floor((secs % 3600) / 60))}`;
}

/** 數字照原本的精確度顯示（去掉 0.1+0.2 這類浮點數尾巴）。 */
export function plainNumber(v: string): string {
  const n = Number(v);
  return Number.isFinite(n) ? String(Number(n.toPrecision(15))) : v;
}

/** 活頁簿的佈景主題色（xl/theme/theme1.xml），順序和 `<color theme>` 的編號一樣；沒有時用 Office 預設的。 */
async function themeColors(zip: JSZip): Promise<string[]> {
  const doc = await xml(zip, "xl/theme/theme1.xml");
  const scheme = doc && first(doc, "clrScheme");
  if (!scheme) return DEFAULT_THEME;
  const colors = [...scheme.children].map((c) => {
    const v = c.children[0];
    return (v?.getAttribute("lastClr") ?? v?.getAttribute("val") ?? "").toUpperCase();
  });
  return colors.length >= 12 ? themeOrder(colors) : DEFAULT_THEME;
}

export async function readXlsx(data: ArrayBuffer): Promise<Sheet[]> {
  const zip = await openZip(data, "Excel");
  const book = await xml(zip, "xl/workbook.xml");
  if (!book) throw new Error(t("這不是有效的 {what} 檔案", { what: "Excel" }));
  const bookRelList = await relList(zip, "xl/workbook.xml");
  const bookRels = new Map(bookRelList.map((r) => [r.id, r.target]));
  // 對話式註解的作者（xl/persons/person.xml）。
  const people = new Map<string, string>();
  for (const r of bookRelList.filter((r) => r.type === "person")) {
    const doc = await xml(zip, r.target);
    if (doc) for (const p of all(doc, "person")) people.set(p.getAttribute("id") ?? "", p.getAttribute("displayName") ?? "");
  }
  // 共用字串。
  const strings: string[] = [];
  const sst = await xml(zip, "xl/sharedStrings.xml");
  if (sst) for (const si of all(sst, "si")) strings.push(all(si, "t").map((x) => x.textContent ?? "").join(""));
  // 儲存格格式：數字格式（日期、百分比、千分位…）與樣式。
  const kinds: { date: boolean; code?: string }[] = [];
  const formats: CellFormat[] = [];
  const styles = await xml(zip, "xl/styles.xml");
  const theme = await themeColors(zip);
  const color = (node: Element | null | undefined) =>
    node ? colorOf({ rgb: node.getAttribute("rgb"), theme: node.getAttribute("theme"), indexed: node.getAttribute("indexed"), tint: node.getAttribute("tint"), auto: node.getAttribute("auto") }, theme) : undefined;
  /** 設定格式化用的樣式（`<dxfs><dxf>`）。 */
  const dxfs: CondFormat[] = [];
  if (styles) {
    const custom = new Map(all(styles, "numFmt").map((f) => [Number(f.getAttribute("numFmtId")), f.getAttribute("formatCode") ?? ""]));
    const list = (name: string, item: string) => {
      const box = first(styles, name);
      return box ? kids(box, item) : [];
    };
    const on = (node: Element, name: string) => {
      const e = kids(node, name)[0];
      return !!e && !/^(0|false)$/.test(e.getAttribute("val") ?? "1");
    };
    const fonts = list("fonts", "font").map((f) => ({
      bold: on(f, "b"),
      italic: on(f, "i"),
      underline: !!kids(f, "u")[0] && kids(f, "u")[0].getAttribute("val") !== "none",
      strike: on(f, "strike"),
      size: Number(kids(f, "sz")[0]?.getAttribute("val")) || 0,
      name: kids(f, "name")[0]?.getAttribute("val") || undefined,
      color: color(kids(f, "color")[0]),
    }));
    for (const d of list("dxfs", "dxf")) {
      const f = kids(d, "font")[0];
      const p = kids(kids(d, "fill")[0] ?? d, "patternFill")[0];
      const u = f && kids(f, "u")[0];
      dxfs.push({
        bold: (f && on(f, "b")) || undefined,
        italic: (f && on(f, "i")) || undefined,
        underline: (!!u && u.getAttribute("val") !== "none") || undefined,
        strike: (f && on(f, "strike")) || undefined,
        color: f ? color(kids(f, "color")[0]) : undefined,
        // 設定格式化的實心底色記在 bgColor（和儲存格格式相反）。
        fill: p && p.getAttribute("patternType") !== "none" ? (color(kids(p, "bgColor")[0]) ?? color(kids(p, "fgColor")[0])) : undefined,
      });
    }
    const fills = list("fills", "fill").map((f) => {
      const p = kids(f, "patternFill")[0];
      const type = p?.getAttribute("patternType") ?? "none";
      if (!p || type === "none" || type === "gray125") return undefined;
      // 實心以外的花紋（點、斜線）沒辦法照畫，用前景色代替。
      return color(kids(p, "fgColor")[0]) ?? color(kids(p, "bgColor")[0]);
    });
    const borders = list("borders", "border").map((b) => {
      const side = (name: string) => {
        const e = kids(b, name)[0];
        return e ? borderCss(e.getAttribute("style"), color(kids(e, "color")[0])) : undefined;
      };
      return { top: side("top"), right: side("right"), bottom: side("bottom"), left: side("left") };
    });
    for (const xf of list("cellXfs", "xf")) {
      const id = Number(xf.getAttribute("numFmtId") ?? 0);
      const code = custom.get(id) ?? BUILTIN_FORMATS[id];
      kinds.push({ date: DATE_FORMATS.has(id) || (code !== undefined && isDateFormat(code)), code });
      const font = fonts[Number(xf.getAttribute("fontId") ?? 0)];
      const a = kids(xf, "alignment")[0];
      const horizontal = a?.getAttribute("horizontal");
      const vertical = a?.getAttribute("vertical");
      formats.push({
        bold: font?.bold || undefined,
        italic: font?.italic || undefined,
        underline: font?.underline || undefined,
        strike: font?.strike || undefined,
        size: font?.size || undefined,
        font: font?.name,
        color: font?.color,
        fill: fills[Number(xf.getAttribute("fillId") ?? 0)],
        border: borders[Number(xf.getAttribute("borderId") ?? 0)] ?? {},
        align: horizontal ? ({ centerContinuous: "center", distributed: "justify", fill: "left", general: undefined } as Record<string, string | undefined>)[horizontal] ?? horizontal : undefined,
        valign: vertical ? ({ center: "middle", distributed: "middle", justify: "middle" } as Record<string, string>)[vertical] ?? vertical : undefined,
        wrap: a?.getAttribute("wrapText") === "1" || a?.getAttribute("wrapText") === "true" || undefined,
        indent: Number(a?.getAttribute("indent")) || undefined,
      });
    }
  }
  /** 資料驗證的清單還沒換成值的（清單的來源可能在後面的工作表）。 */
  const pendingLists = new Map<Sheet, { areas: ListRule["areas"]; source: string; strict: boolean }[]>();
  const readSheet = async (s: Element): Promise<Sheet> => {
    const id = s.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "id") ?? s.getAttribute("r:id") ?? "";
    const path = bookRels.get(id);
    const doc = path ? await xml(zip, path) : null;
    const sheet: Sheet = { name: s.getAttribute("name") ?? "", rows: [], merges: [], truncated: false, widths: [], defaultWidth: columnPixels(8.43), styles: [], numbers: [], colors: [], formats, heights: [], grid: true, frozen: { rows: 0, cols: 0 }, links: new Map(), comments: new Map(), path: path ?? "", formulas: new Map(), kinds, raw: new Map() };
    if (doc) {
      const pr = first(doc, "sheetPr");
      sheet.tabColor = color(pr ? kids(pr, "tabColor")[0] : undefined);
      const view = first(doc, "sheetView");
      if (view && /^(0|false)$/.test(view.getAttribute("showGridLines") ?? "")) sheet.grid = false;
      // 凍結窗格：<pane xSplit ySplit state="frozen">（只是分割視窗、沒凍結的不算）。
      const pane = view ? kids(view, "pane")[0] : undefined;
      if (pane && /^frozen/.test(pane.getAttribute("state") ?? "")) {
        const split = (a: string) => Math.min(Math.max(0, Math.floor(Number(pane.getAttribute(a)) || 0)), 50);
        sheet.frozen = { rows: split("ySplit"), cols: split("xSplit") };
      }
      // 欄寬：<sheetFormatPr defaultColWidth>、<col min max width>（min、max 從 1 開始）。
      const format = first(doc, "sheetFormatPr");
      const fallback = Number(format?.getAttribute("defaultColWidth"));
      const base = Number(format?.getAttribute("baseColWidth"));
      if (fallback > 0) sheet.defaultWidth = columnPixels(fallback);
      else if (base > 0) sheet.defaultWidth = columnPixels(base + 0.71);
      for (const col of all(doc, "col")) {
        const [min, max, width] = ["min", "max", "width"].map((a) => Number(col.getAttribute(a)));
        if (!(min >= 1 && max >= min && width >= 0)) continue;
        const px = col.getAttribute("hidden") === "1" || col.getAttribute("hidden") === "true" ? 0 : columnPixels(width);
        for (let c = min - 1; c < Math.min(max, MAX_COLS); c++) sheet.widths[c] = px;
      }
      for (const row of all(doc, "row")) {
        const r = Number(row.getAttribute("r")) - 1;
        const ht = Number(row.getAttribute("ht"));
        if (r >= 0 && r < MAX_ROWS && ht > 0 && /^(1|true)$/.test(row.getAttribute("customHeight") ?? "")) sheet.heights[r] = Math.round((ht * 4) / 3);
        for (const c of kids(row, "c")) {
          const at = cellRef(c.getAttribute("r") ?? "");
          if (!at) continue;
          if (at.row >= MAX_ROWS || at.col >= MAX_COLS) {
            sheet.truncated = true;
            continue;
          }
          const type = c.getAttribute("t");
          const v = kids(c, "v")[0]?.textContent ?? "";
          const xf = Number(c.getAttribute("s") ?? 0);
          const formula = kids(c, "f")[0];
          if (formula) sheet.formulas.set(`${at.row},${at.col}`, formula.textContent ?? "");
          let text: string;
          let number = false;
          let color: string | undefined;
          if (type === "s") text = strings[Number(v)] ?? "";
          else if (type === "inlineStr") text = all(c, "t").map((x) => x.textContent ?? "").join("");
          else if (type === "b") text = v === "1" ? "TRUE" : "FALSE";
          else if (type === "str" || type === "e") text = v;
          else if (v === "") text = "";
          else {
            const kind = kinds[xf];
            const n = Number(v);
            number = true;
            sheet.raw!.set(`${at.row},${at.col}`, n);
            if (kind?.date) text = kind.code ? formatDate(n, kind.code) : excelDate(n);
            else {
              const shown = kind?.code ? formatNumber(n, kind.code) : null;
              text = shown?.text ?? plainNumber(v);
              color = shown?.color;
            }
          }
          while (sheet.rows.length <= at.row) sheet.rows.push([]);
          sheet.rows[at.row][at.col] = text;
          if (xf) (sheet.styles[at.row] ??= [])[at.col] = xf;
          if (number) (sheet.numbers[at.row] ??= [])[at.col] = true;
          if (color) (sheet.colors[at.row] ??= [])[at.col] = color;
        }
      }
      for (const m of all(doc, "mergeCell")) {
        const [a, b] = (m.getAttribute("ref") ?? "").split(":").map(cellRef);
        if (a && b && a.row < MAX_ROWS && a.col < MAX_COLS) sheet.merges.push({ row: a.row, col: a.col, rows: b.row - a.row + 1, cols: b.col - a.col + 1 });
      }
      const sheetRels = path ? await relList(zip, path) : [];
      readLinks(doc, sheetRels, sheet);
      await readComments(zip, sheetRels, people, sheet);
      sheet.cond = readConditions(doc, dxfs, color);
      const lists = readValidations(doc);
      if (lists.length) pendingLists.set(sheet, lists);
    }
    return sheet;
  };
  const entries = all(book, "sheet");
  const hidden = (s: Element) => /^(hidden|veryHidden)$/.test(s.getAttribute("state") ?? "");
  const sheets: Sheet[] = [];
  for (const s of entries) if (!hidden(s)) sheets.push(await readSheet(s));
  if (pendingLists.size) {
    // 清單的來源：直接寫的值（"甲,乙"）、範圍（可以在別的工作表，包括藏起來的）、名稱（`<definedName>`）。
    const names = new Map(all(book, "definedName").filter((d) => !d.hasAttribute("localSheetId")).map((d) => [(d.getAttribute("name") ?? "").toLowerCase(), d.textContent ?? ""]));
    const byName = new Map(sheets.map((sh) => [sh.name, sh]));
    const sheetNamed = async (name: string) => {
      if (!byName.has(name)) {
        const entry = entries.find((e) => e.getAttribute("name") === name);
        if (entry) byName.set(name, await readSheet(entry));
      }
      return byName.get(name);
    };
    for (const [sheet, pending] of pendingLists) {
      for (const p of pending) {
        const values = await listValues(p.source, sheet, names, sheetNamed);
        if (values?.length) (sheet.lists ??= []).push({ areas: p.areas, values, strict: p.strict });
      }
    }
  }
  return sheets;
}

/** 設定格式化（`<conditionalFormatting sqref><cfRule>`）。 */
function readConditions(doc: Document, dxfs: CondFormat[], color: (node: Element | undefined) => string | undefined): CondBlock[] {
  const blocks: CondBlock[] = [];
  for (const cf of all(doc, "conditionalFormatting")) {
    // 新版的格式（extLst 裡的 x14:conditionalFormatting）範圍記在 <xm:sqref>。
    const areas = parseSqref(cf.getAttribute("sqref") ?? kids(cf, "sqref")[0]?.textContent ?? "", MAX_ROWS, MAX_COLS);
    if (!areas.length) continue;
    const rules: CondRule[] = [];
    for (const r of kids(cf, "cfRule")) {
      const num = (a: string) => (r.hasAttribute(a) ? Number(r.getAttribute(a)) : undefined);
      const flag = (a: string) => (r.hasAttribute(a) ? /^(1|true)$/.test(r.getAttribute(a) ?? "") : undefined);
      const points = (box: Element | undefined) => (box ? kids(box, "cfvo").map((v) => ({ type: v.getAttribute("type") ?? "", val: v.getAttribute("val") ?? kids(v, "f")[0]?.textContent ?? undefined })) : []);
      const scale = kids(r, "colorScale")[0];
      const bar = kids(r, "dataBar")[0];
      const dxf = num("dxfId");
      const colors = scale ? kids(scale, "color").map((c) => color(c)) : [];
      const barColor = bar ? color(kids(bar, "color")[0]) : undefined;
      rules.push({
        type: r.getAttribute("type") ?? "",
        priority: num("priority") ?? 0,
        stopIfTrue: flag("stopIfTrue"),
        operator: r.getAttribute("operator") ?? undefined,
        formulas: kids(r, "formula").map((f) => f.textContent ?? ""),
        text: r.getAttribute("text") ?? undefined,
        format: dxf !== undefined ? dxfs[dxf] : undefined,
        rank: num("rank"),
        percent: flag("percent"),
        bottom: flag("bottom"),
        aboveAverage: flag("aboveAverage"),
        equalAverage: flag("equalAverage"),
        stdDev: num("stdDev"),
        scale: scale && colors.every(Boolean) ? { points: points(scale), colors: colors as string[] } : undefined,
        bar: bar && barColor ? { points: points(bar), color: barColor } : undefined,
      });
    }
    if (rules.length) blocks.push({ areas, rules });
  }
  return blocks;
}

/** 資料驗證的下拉清單（`<dataValidation type="list" sqref><formula1>`），清單的來源之後再換成值。 */
function readValidations(doc: Document): { areas: ListRule["areas"]; source: string; strict: boolean }[] {
  const out: { areas: ListRule["areas"]; source: string; strict: boolean }[] = [];
  for (const v of all(doc, "dataValidation")) {
    if (v.getAttribute("type") !== "list" || /^(1|true)$/.test(v.getAttribute("showDropDown") ?? "")) continue;
    // 新版的格式（x14:dataValidation）範圍記在 <xm:sqref>、來源記在 <formula1><xm:f>。
    const areas = parseSqref(v.getAttribute("sqref") ?? kids(v, "sqref")[0]?.textContent ?? "", MAX_ROWS, MAX_COLS);
    const source = kids(v, "formula1")[0]?.textContent?.trim() ?? "";
    // 輸入清單以外的值時：Excel 預設擋下來（errorStyle="stop"），警告、資訊只是提醒。
    const strict = /^(1|true)$/.test(v.getAttribute("showErrorMessage") ?? "") && (v.getAttribute("errorStyle") ?? "stop") === "stop";
    if (areas.length && source) out.push({ areas, source, strict });
  }
  return out;
}

/** 清單的來源換成值：`"甲,乙,丙"`、`$A$1:$A$5`、`工作表!$A$1:$A$5`、名稱。認不出來是 null。 */
async function listValues(source: string, here: Sheet, names: Map<string, string>, sheetNamed: (name: string) => Promise<Sheet | undefined>, depth = 0): Promise<string[] | null> {
  const f = source.trim().replace(/^=/, "");
  const quoted = /^"((?:[^"]|"")*)"$/.exec(f);
  if (quoted) return quoted[1].replace(/""/g, '"').split(",").map((x) => x.trim());
  const bang = f.lastIndexOf("!");
  const where = bang >= 0 ? f.slice(0, bang).replace(/^'(.*)'$/, "$1").replace(/''/g, "'") : "";
  const area = parseArea(f.slice(bang + 1), MAX_ROWS, MAX_COLS);
  if (area && /[\d:]/.test(f.slice(bang + 1))) {
    const sheet = where ? await sheetNamed(where) : here;
    if (!sheet) return null;
    const values: string[] = [];
    for (let r = area.top; r <= Math.min(area.bottom, sheet.rows.length - 1); r++)
      for (let c = area.left; c <= area.right && c < MAX_COLS; c++) {
        const v = sheet.rows[r]?.[c] ?? "";
        if (v !== "" && !values.includes(v)) values.push(v);
      }
    return values;
  }
  const named = names.get(f.toLowerCase());
  return named && depth < 3 ? listValues(named, here, names, sheetNamed, depth + 1) : null;
}

/** `A1`、`$B$2`、`A1:C3`（範圍取左上角到右下角）。 */
function cellRange(ref: string): { from: { row: number; col: number }; to: { row: number; col: number } } | null {
  const [a, b] = ref.replace(/\$/g, "").split(":");
  const from = cellRef(a ?? "");
  const to = b ? cellRef(b) : from;
  return from && to ? { from, to } : null;
}

/** 活頁簿裡的位置：`工作表!A1`、`'有 空白'!B2`、只有 `C3`（同一個工作表）。名稱定義之類的認不出來時是 null。 */
export function linkLocation(location: string): { sheet?: string; cell?: { row: number; col: number } } | null {
  const bang = location.lastIndexOf("!");
  const rawSheet = bang >= 0 ? location.slice(0, bang) : "";
  const sheet = rawSheet.replace(/^'(.*)'$/, "$1").replace(/''/g, "'") || undefined;
  const range = cellRange(location.slice(bang + 1));
  if (!range && !sheet) return null;
  return { sheet, cell: range?.from };
}

/** 工作表的超連結（`<hyperlinks><hyperlink ref r:id location tooltip>`）。 */
function readLinks(doc: Document, sheetRels: { id: string; target: string }[], sheet: Sheet): void {
  const targets = new Map(sheetRels.map((r) => [r.id, r.target]));
  for (const h of all(doc, "hyperlink")) {
    const range = cellRange(h.getAttribute("ref") ?? "");
    if (!range) continue;
    const id = h.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "id") ?? h.getAttribute("r:id");
    const tip = h.getAttribute("tooltip") || undefined;
    let link: CellLink | null = null;
    if (id) {
      const target = targets.get(id) ?? "";
      if (/^(https?:|mailto:)/i.test(target)) link = { href: target, tip };
    } else {
      const at = linkLocation(h.getAttribute("location") ?? "");
      if (at) link = { ...at, tip };
    }
    if (!link) continue;
    for (let r = range.from.row; r <= Math.min(range.to.row, MAX_ROWS - 1); r++)
      for (let c = range.from.col; c <= Math.min(range.to.col, MAX_COLS - 1); c++) sheet.links.set(`${r},${c}`, link);
  }
}

/** 工作表的註解：新版的對話式註解（threadedComments，含回覆）優先，其他用舊版的註解（comments）。 */
async function readComments(zip: JSZip, sheetRels: { type: string; target: string }[], people: Map<string, string>, sheet: Sheet): Promise<void> {
  for (const r of sheetRels.filter((r) => r.type === "threadedComment")) {
    const doc = await xml(zip, r.target);
    if (!doc) continue;
    for (const c of all(doc, "threadedComment")) {
      const at = cellRef((c.getAttribute("ref") ?? "").replace(/\$/g, ""));
      if (!at) continue;
      const key = `${at.row},${at.col}`;
      const list = sheet.comments.get(key) ?? [];
      list.push({ author: people.get(c.getAttribute("personId") ?? "") ?? "", text: (first(c, "text")?.textContent ?? "").trim() });
      sheet.comments.set(key, list);
    }
  }
  for (const r of sheetRels.filter((r) => r.type === "comments")) {
    const doc = await xml(zip, r.target);
    if (!doc) continue;
    const authors = all(doc, "author").map((a) => a.textContent ?? "");
    for (const c of all(doc, "comment")) {
      const at = cellRef((c.getAttribute("ref") ?? "").replace(/\$/g, ""));
      if (!at || sheet.comments.has(`${at.row},${at.col}`)) continue;
      const text = all(c, "t").map((x) => x.textContent ?? "").join("");
      const author = authors[Number(c.getAttribute("authorId"))] ?? "";
      // 舊版註解的內容開頭常是「作者:」（Excel 自動加的粗體），已經另外顯示作者就去掉。
      const body = author && text.startsWith(`${author}:`) ? text.slice(author.length + 1) : text;
      sheet.comments.set(`${at.row},${at.col}`, [{ author, text: body.trim() }]);
    }
  }
  // 註解在空白的格子上：表格也要畫到那一格。
  for (const key of sheet.comments.keys()) {
    const [row, col] = key.split(",").map(Number);
    if (row >= MAX_ROWS || col >= MAX_COLS) continue;
    while (sheet.rows.length <= row) sheet.rows.push([]);
    sheet.rows[row][col] ??= "";
  }
}

/** 一個工作表畫成表格（去掉最後面整欄空白的欄）。 */
/** 欄的字母（0 → A、25 → Z、26 → AA），和 Excel 一樣。 */
export function columnName(index: number): string {
  let name = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
}

/** 數字、百分比、日期與時間（靠右、不換行）。 */
function isNumberLike(v: string): boolean {
  return /^[-+]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?%?$/.test(v) || /^\d{4}\/\d{2}\/\d{2}(?: \d{2}:\d{2})?$|^\d{2}:\d{2}$/.test(v);
}

/** 格子的樣式換成 CSS（字型、顏色、底色、對齊、縮排）。值都是自己組的（顏色只有 #RRGGBB），不會帶進檔案裡的文字。 */
function applyFormat(td: HTMLElement, f: CellFormat | undefined, color: string | undefined): void {
  if (f?.bold) td.style.fontWeight = "700";
  if (f?.italic) td.style.fontStyle = "italic";
  const lines = [f?.underline && "underline", f?.strike && "line-through"].filter(Boolean).join(" ");
  if (lines) td.style.textDecoration = lines;
  if (f?.size) td.style.fontSize = `${sheetFontPixels(f.size)}px`;
  // 字型：電腦上有這個字型時照用，沒有時用介面的字型。名稱只留一般的字（不讓引號、反斜線改到 CSS）。
  const font = f?.font?.replace(/["\\;{}<>]/g, "").trim();
  if (font) td.style.fontFamily = `"${font}", var(--font-ui)`;
  if (color ?? f?.color) td.style.color = (color ?? f?.color)!;
  if (f?.fill) td.style.backgroundColor = f.fill;
  if (f?.align) td.style.textAlign = f.align;
  if (f?.valign) td.style.verticalAlign = f.valign;
  if (f?.indent) td.style[f.align === "right" ? "paddingRight" : "paddingLeft"] = `${8 + f.indent * 9}px`;
}

/** 設定格式化：照目前的值算（修改過的格子用顯示的文字）；沒有規則時是 null。 */
export function sheetConditions(sheet: Sheet): Map<string, CondStyle> | null {
  if (!sheet.cond?.length) return null;
  const value = (r: number, c: number) => {
    const text = sheet.rows[r]?.[c] ?? "";
    const raw = sheet.raw?.get(`${r},${c}`);
    if (raw !== undefined) return { text, number: raw };
    const plain = text.trim().replace(/,/g, "");
    if (!plain || !isNumberLike(text.trim()) || plain.includes("/") || plain.includes(":")) return { text };
    const n = Number(plain.replace(/%$/, "")) / (plain.endsWith("%") ? 100 : 1);
    return Number.isFinite(n) ? { text, number: n } : { text };
  };
  return conditionalStyles(sheet.cond, value, sheet.rows.length, Math.max(0, ...sheet.rows.map((r) => r.length)));
}

/** 每個畫好的表格目前套用的設定格式化（修改儲存格後只重畫變了的格子）。 */
const condMaps = new WeakMap<HTMLTableElement, Map<string, CondStyle>>();

/** 修改儲存格之後重算設定格式化，樣式變了的格子重新套用（不用重畫整個表格）。 */
export function repaintConditions(table: HTMLTableElement, sheet: Sheet): void {
  const before = condMaps.get(table) ?? new Map<string, CondStyle>();
  const after = sheetConditions(sheet) ?? new Map<string, CondStyle>();
  condMaps.set(table, after);
  const rows = table.tBodies[0]?.rows;
  for (const key of new Set([...before.keys(), ...after.keys()])) {
    if (JSON.stringify(before.get(key)) === JSON.stringify(after.get(key))) continue;
    const [r, c] = key.split(",").map(Number);
    const td = rows?.[r]?.querySelector<HTMLElement>(`td[data-c="${c}"]`);
    if (!td) continue;
    for (const prop of ["fontWeight", "fontStyle", "textDecoration", "color", "backgroundColor", "backgroundImage", "backgroundSize", "backgroundPosition", "backgroundRepeat"] as const) td.style[prop] = "";
    applyFormat(td, sheet.formats[sheet.styles[r]?.[c] ?? 0], sheet.colors[r]?.[c]);
    const cond = after.get(key);
    if (cond) applyCondition(td, cond);
  }
}

/** 設定格式化算出來的樣式蓋過格子原本的（顏色只有 #RRGGBB）。 */
function applyCondition(td: HTMLElement, s: CondStyle): void {
  if (s.bold) td.style.fontWeight = "700";
  if (s.italic) td.style.fontStyle = "italic";
  const lines = [s.underline && "underline", s.strike && "line-through"].filter(Boolean).join(" ");
  if (lines) td.style.textDecoration = lines;
  if (s.color) td.style.color = s.color;
  if (s.fill) td.style.backgroundColor = s.fill;
  if (s.bar) {
    // 資料橫條：和 Excel 一樣由左往右漸淡。
    td.style.backgroundImage = `linear-gradient(to right, ${s.bar.color}, ${s.bar.color}33)`;
    td.style.backgroundSize = `${s.bar.width}% 70%`;
    td.style.backgroundPosition = "1px center";
    td.style.backgroundRepeat = "no-repeat";
  }
}

/** 空白的列大約的高度（像素），用來估計補滿畫面要幾列。 */
const EMPTY_ROW_PIXELS = 24;

/** 工作表畫成表格：上面有欄的字母、左邊有列號（和 Excel 一樣，看得出格子與位置）。 */
export function sheetTable(sheet: Sheet, fill?: { width: number; height: number }): HTMLTableElement {
  const table = el("table");
  const used = Math.max(0, ...sheet.rows.map((r) => r.length));
  const covered = new Set<string>();
  const spans = new Map<string, { rows: number; cols: number }>();
  for (const m of sheet.merges) {
    spans.set(`${m.row},${m.col}`, m);
    for (let r = m.row; r < m.row + m.rows; r++) for (let c = m.col; c < m.col + m.cols; c++) if (r !== m.row || c !== m.col) covered.add(`${r},${c}`);
  }
  const format = (r: number, c: number): CellFormat | undefined => sheet.formats[sheet.styles[r]?.[c] ?? 0];
  const isNumber = (r: number, c: number) => !!sheet.numbers[r]?.[c] || isNumberLike((sheet.rows[r]?.[c] ?? "").trim());
  // 欄寬照檔案（和在 Excel 裡看到的比例一樣）；藏起來的欄很窄但看得到。檔案沒記任何欄寬時照內容自動排
  // （每一欄都用預設的 64px 會把長字擠成很多行）。
  const fileSized = sheet.widths.some((w) => w !== undefined);
  // 在檢視裡調整過欄寬時也照指定的寬度畫（文字照原本的方式排，不因此改成只排一行）。
  const sized = fileSized || !!sheet.colPixels?.some((w) => w !== undefined);
  const cols = el("colgroup");
  // 數字、日期不換行：欄太窄放不下時加寬到放得下（Excel 會顯示 ####，這裡直接讓它看得到）。
  const fit: number[] = [];
  sheet.rows.forEach((row, r) => row.forEach((v, c) => {
    if (v && isNumber(r, c) && !spans.has(`${r},${c}`)) fit[c] = Math.max(fit[c] ?? 0, v.trim().length * 8 + 20);
  }));
  const px = (c: number) => sheet.colPixels?.[c] ?? Math.max(sheet.widths[c] ?? sheet.defaultWidth, fit[c] ?? 0, 24);
  // 最右邊的長字延伸出表格時，後面多畫幾個空欄讓它放得下（和 Excel 一樣，右邊還有格子）。
  let width = used;
  if (fileSized) {
    sheet.rows.forEach((row, r) => {
      const c = row.length - 1;
      const text = row[c] ?? "";
      const f = format(r, c);
      if (!text || f?.wrap || isNumber(r, c) || (f?.align && f.align !== "left") || spans.has(`${r},${c}`)) return;
      let need = Math.max(...text.split("\n").map((l) => [...l].reduce((n, ch) => n + (ch.charCodeAt(0) > 0x2e7f ? 13 : 7.5), 16))) - px(c);
      let n = c + 1;
      for (; need > 0 && n < Math.min(MAX_COLS, used + 20); n++) need -= px(n);
      width = Math.max(width, n);
    });
  }
  // 補滿看得到的範圍：欄加到超過可見寬度（有記欄寬時才算得出來），列加到大約超過可見高度。
  if (fill && sized) {
    let total = 36;
    for (let c = 0; c < width; c++) total += px(c);
    while (total < fill.width && width < MAX_COLS) total += px(width++);
  }
  const rowCount = Math.min(MAX_ROWS, Math.max(sheet.rows.length, fill ? Math.ceil(fill.height / EMPTY_ROW_PIXELS) : 0));
  const numCol = el("col");
  numCol.className = "sheet-num-col";
  cols.append(numCol);
  for (let c = 0; c < width; c++) {
    const col = el("col");
    if (sized) col.style.width = `${px(c)}px`;
    cols.append(col);
  }
  const head = el("thead");
  const letters = el("tr");
  letters.append(el("th"), ...Array.from({ length: width }, (_, c) => el("th", columnName(c))));
  for (const th of letters.children) th.setAttribute("scope", "col");
  [...letters.children].slice(1, 1 + sheet.frozen.cols).forEach((th, c) => {
    th.classList.add("frozen-col");
    (th as HTMLElement).dataset.c = String(c);
    if (c === sheet.frozen.cols - 1) th.classList.add("freeze-right");
  });
  head.append(letters);
  const body = el("tbody");
  const conds = sheetConditions(sheet);
  if (conds) condMaps.set(table, conds);
  const empty = (r: number, c: number) => !sheet.rows[r]?.[c] && !covered.has(`${r},${c}`) && !spans.has(`${r},${c}`);
  for (let r = 0; r < rowCount; r++) {
    const row = sheet.rows[r] ?? [];
    const tr = el("tr");
    // 很高的列（裝了很長的內容）照樣只顯示前幾行，不留一大片空白；展開格子時整列跟著變高。
    const fixed = sheet.rowPixels?.[r];
    if (fixed) {
      // 在檢視裡調整過的列高：照指定的高度，內容超過時截掉（可以點一下展開）。
      tr.style.height = `${fixed}px`;
      tr.style.setProperty("--row-h", `${fixed}px`);
      tr.classList.add("sized-row");
    } else if (fixed !== 0 && sheet.heights[r]) tr.style.height = `${Math.min(sheet.heights[r], MAX_ROW_PIXELS)}px`;
    const num = el("th", String(r + 1));
    num.setAttribute("scope", "row");
    if (r < sheet.frozen.rows) {
      tr.className = "frozen-row";
      if (r === sheet.frozen.rows - 1) tr.classList.add("freeze-bottom");
    }
    tr.append(num);
    for (let c = 0; c < width; c++) {
      if (covered.has(`${r},${c}`)) continue;
      const td = el("td");
      const text = row[c] ?? "";
      const f = format(r, c);
      // 內容放在一層裡：太長時只顯示前幾行（`office-view` 量過後加上「展開」）。
      const box = el("div");
      box.className = "sheet-cell";
      td.dataset.c = String(c);
      const link = sheet.links.get(`${r},${c}`);
      if (link && text) {
        // 超連結：點了由 office-view 處理（網址交給 followLink，活頁簿裡的位置切過去）。
        const a = el("a", text);
        a.className = "sheet-link";
        a.href = link.href ?? "#";
        if (link.sheet !== undefined) a.dataset.sheet = link.sheet;
        if (link.cell) a.dataset.cell = `${link.cell.row},${link.cell.col}`;
        a.title = link.tip ?? link.href ?? [link.sheet, link.cell && `${columnName(link.cell.col)}${link.cell.row + 1}`].filter(Boolean).join("!");
        if (sheet.colors[r]?.[c] ?? f?.color) a.style.color = "inherit";
        box.append(a);
      } else box.textContent = text;
      td.append(box);
      const notes = sheet.comments.get(`${r},${c}`);
      if (notes?.length) {
        // 註解：右上角的紅色三角形，滑過、點一下或按 Enter 顯示（office-view 處理）。
        const mark = el("button");
        mark.type = "button";
        mark.className = "sheet-comment";
        mark.dataset.comment = notes.map((n) => (n.author ? `${n.author}：${n.text}` : n.text)).join("\n\n"); // i18n-ignore 作者與內容之間的冒號
        mark.setAttribute("aria-label", t("註解：{text}", { text: mark.dataset.comment }));
        td.classList.add("commented");
        td.append(mark);
      }
      if (c < sheet.frozen.cols) {
        td.classList.add("frozen-col");
        if (c + (spans.get(`${r},${c}`)?.cols ?? 1) >= sheet.frozen.cols) td.classList.add("freeze-right");
      }
      const span = spans.get(`${r},${c}`) ?? { rows: 1, cols: 1 };
      if (span.rows > 1) td.setAttribute("rowspan", String(span.rows));
      if (span.cols > 1) td.setAttribute("colspan", String(span.cols));
      const classes: string[] = [];
      // 數字、日期沒指定對齊時靠右、不換行（和 Excel 一樣）。
      if (isNumber(r, c)) classes.push("num");
      if (fileSized && text && !f?.wrap && !isNumber(r, c)) {
        // 沒設定「自動換行」的文字只排一行（和 Excel 一樣）；靠左的字右邊是空格子時延伸過去，直到下一個有內容的格子。
        classes.push("line");
        let reach = 0;
        // 凍結的欄的字只延伸到凍結線（和 Excel 一樣）：不然捲動時會蓋住右邊的格子，也點不到那些格子。
        const stop = c < sheet.frozen.cols ? sheet.frozen.cols : width;
        if (!f?.align || f.align === "left") for (let n = c + span.cols; n < stop && empty(r, n); n++) reach += px(n);
        if (reach) {
          classes.push("spill");
          let own = 0;
          for (let n = c; n < c + span.cols; n++) own += px(n);
          box.style.width = `${own + reach - 17}px`;
        }
      }
      if (classes.length) td.classList.add(...classes);
      applyFormat(td, f, sheet.colors[r]?.[c]);
      const cond = conds?.get(`${r},${c}`);
      if (cond) applyCondition(td, cond);
      // 框線：每一格畫自己的右邊、下面（左邊、上面的由前一格畫），所以右邊的格子設定的左框線、下面的格子設定的上框線也畫在這裡。
      const right = format(r, c + span.cols - 1)?.border.right ?? format(r, c + span.cols)?.border.left;
      const bottom = format(r + span.rows - 1, c)?.border.bottom ?? format(r + span.rows, c)?.border.top;
      if (right) td.style.borderRight = right;
      if (bottom) td.style.borderBottom = bottom;
      if (c === 0 && f?.border.left) td.style.borderLeft = f.border.left;
      if (r === 0 && f?.border.top) td.style.borderTop = f.border.top;
      tr.append(td);
    }
    body.append(tr);
  }
  table.className = ["sheet-grid", sized && "sized", !sheet.grid && "no-grid"].filter(Boolean).join(" ");
  if (sized) table.style.width = `${36 + Array.from({ length: width }, (_, c) => px(c)).reduce((a, b) => a + b, 0)}px`;
  table.append(cols, head, body);
  return table;
}

// ---------- PowerPoint ----------

const IMAGE_TYPES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif" };

export async function readPptx(data: ArrayBuffer): Promise<HTMLElement[]> {
  const zip = await openZip(data, "PowerPoint");
  const pres = await xml(zip, "ppt/presentation.xml");
  if (!pres) throw new Error(t("這不是有效的 {what} 檔案", { what: "PowerPoint" }));
  const presRels = await rels(zip, "ppt/presentation.xml");
  const slides: HTMLElement[] = [];
  let n = 0;
  for (const id of all(pres, "sldId")) {
    const rid = id.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "id") ?? id.getAttribute("r:id") ?? "";
    const path = presRels.get(rid);
    const doc = path ? await xml(zip, path) : null;
    if (!path || !doc) continue;
    n++;
    const slideRels = await rels(zip, path);
    const section = el("section");
    section.className = "office-slide";
    section.append(el("small", t("第 {n} 張", { n })));
    const tree = first(doc, "spTree");
    if (tree) await shapes(tree, section, zip, slideRels);
    slides.push(section);
  }
  return slides;
}

/** 依投影片上的順序取出文字框、表格、圖片（群組裡的也一樣）。 */
async function shapes(tree: Element, out: HTMLElement, zip: JSZip, slideRels: Map<string, string>): Promise<void> {
  for (const node of [...tree.children]) {
    const name = node.localName;
    if (name === "grpSp") await shapes(node, out, zip, slideRels);
    else if (name === "sp") textShape(node, out);
    else if (name === "graphicFrame") {
      const tbl = first(node, "tbl");
      if (tbl) out.append(slideTable(tbl));
    } else if (name === "pic") {
      const blip = first(node, "blip");
      const rid = blip?.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "embed") ?? blip?.getAttribute("r:embed");
      const target = rid ? slideRels.get(rid) : undefined;
      const ext = target?.split(".").pop()?.toLowerCase() ?? "";
      const file = target && IMAGE_TYPES[ext] ? zip.file(target) : null;
      if (file) {
        const img = el("img");
        img.src = `data:${IMAGE_TYPES[ext]};base64,${await file.async("base64")}`;
        img.alt = first(node, "cNvPr")?.getAttribute("descr") ?? "";
        out.append(img);
      }
    }
  }
}

function paragraphText(p: Element): string {
  return [...p.children]
    .map((c) => (c.localName === "r" || c.localName === "fld" ? (first(c, "t")?.textContent ?? "") : c.localName === "br" ? "\n" : ""))
    .join("");
}

function textShape(sp: Element, out: HTMLElement): void {
  const body = first(sp, "txBody");
  if (!body) return;
  const ph = first(sp, "ph")?.getAttribute("type") ?? "";
  const paras = kids(body, "p")
    .map((p) => ({ text: paragraphText(p), level: Number(first(p, "pPr")?.getAttribute("lvl") ?? 0) }))
    .filter((p) => p.text.trim());
  if (!paras.length) return;
  if (ph === "title" || ph === "ctrTitle") {
    out.append(el("h2", paras.map((p) => p.text).join(" ")));
    return;
  }
  if (ph === "subTitle") {
    for (const p of paras) out.append(el("p", p.text));
    return;
  }
  const list = el("ul");
  for (const p of paras) {
    const li = el("li", p.text);
    if (p.level) li.className = `office-level-${Math.min(p.level, 4)}`;
    list.append(li);
  }
  out.append(paras.length === 1 ? el("p", paras[0].text) : list);
}

function slideTable(tbl: Element): HTMLTableElement {
  const table = el("table");
  const body = el("tbody");
  for (const tr of kids(tbl, "tr")) {
    const row = el("tr");
    for (const tc of kids(tr, "tc")) {
      if (tc.getAttribute("hMerge") === "1" || tc.getAttribute("vMerge") === "1") continue;
      const td = el("td", all(tc, "p").map(paragraphText).join("\n"));
      const cols = Number(tc.getAttribute("gridSpan") ?? 1);
      const rows = Number(tc.getAttribute("rowSpan") ?? 1);
      if (cols > 1) td.setAttribute("colspan", String(cols));
      if (rows > 1) td.setAttribute("rowspan", String(rows));
      row.append(td);
    }
    body.append(row);
  }
  table.append(body);
  return table;
}
