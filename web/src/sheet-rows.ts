/**
 * Excel 內建檢視的插入、刪除列：直接改活頁簿（.xlsx）的內容，和在 Excel 裡插入、刪除列一樣，其他內容跟著移動：
 *
 * - 這個工作表的列、儲存格；公式（所有工作表、名稱定義、圖表裡指到這個工作表的參照，見 `sheet-refs.ts`）。
 *   共用公式先展開成每一格自己的公式（移動之後相對位置會變）。
 * - 合併儲存格、超連結、條件式格式設定、資料驗證、自動篩選、表格的範圍；註解（含舊版註解的方塊位置）、圖片與圖表的位置。
 *
 * 用不到的部分（樞紐分析表的資料來源等）只改範圍，其他原樣保留。
 */
import JSZip from "jszip";
import { relList } from "./office-read.ts";
import { type RowShift, moveFormula, shiftFormula, shiftRef, shiftRow, shiftSqref } from "./sheet-refs.ts";

const REL_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

function all(node: Element | Document, local: string): Element[] {
  return [...node.getElementsByTagNameNS("*", local)];
}

async function load(zip: JSZip, path: string): Promise<{ doc: Document; text: string } | null> {
  const file = zip.file(path);
  if (!file) return null;
  const text = await file.async("string");
  const doc = new DOMParser().parseFromString(text, "application/xml");
  return doc.getElementsByTagName("parsererror").length ? null : { doc, text };
}

function store(zip: JSZip, path: string, doc: Document, original: string): void {
  const declaration = /^\s*(<\?xml[^?]*\?>)/.exec(original)?.[1];
  const body = new XMLSerializer().serializeToString(doc).replace(/^<\?xml[^?]*\?>\s*/, "");
  zip.file(path, declaration ? `${declaration}\r\n${body}` : body);
}

/** `B12` → [列 12, 欄 2]（都從 1 開始）。 */
function cellPos(ref: string): [number, number] {
  const m = /^\$?([A-Z]+)\$?(\d+)$/.exec(ref);
  if (!m) return [0, 0];
  let col = 0;
  for (const ch of m[1]) col = col * 26 + ch.charCodeAt(0) - 64;
  return [Number(m[2]), col];
}

/** 共用公式展開成每一格自己的公式。`only` 給的時候只展開內容符合的（別的工作表裡指到這個工作表的）。 */
function unshare(doc: Document, only?: (formula: string) => boolean): void {
  const masters = new Map<string, { text: string; row: number; col: number }>();
  const fs = all(doc, "f").filter((f) => f.getAttribute("t") === "shared");
  for (const f of fs) {
    if (!f.textContent || !f.hasAttribute("ref")) continue;
    const [row, col] = cellPos(f.parentElement?.getAttribute("r") ?? "");
    masters.set(f.getAttribute("si") ?? "", { text: f.textContent, row, col });
  }
  for (const f of fs) {
    const master = masters.get(f.getAttribute("si") ?? "");
    if (!master || (only && !only(master.text))) continue;
    const [row, col] = cellPos(f.parentElement?.getAttribute("r") ?? "");
    f.textContent = moveFormula(master.text, row - master.row, col - master.col);
    for (const a of ["t", "si", "ref"]) f.removeAttribute(a);
  }
}

/** 指到 `name` 這個工作表的公式（字串裡寫了工作表名稱）。 */
const mentions = (name: string) => (formula: string) => formula.toLowerCase().includes(name.toLowerCase());

/** 這個工作表的內容：列、儲存格、公式與各種範圍。 */
function shiftSheet(doc: Document, name: string, shift: RowShift): void {
  unshare(doc);
  const data = all(doc, "sheetData")[0];
  let last = 0;
  for (const row of data ? [...data.children].filter((c) => c.localName === "row") : []) {
    // 沒寫 `r` 的列是上一列的下一列。
    last = Number(row.getAttribute("r")) || last + 1;
    const r = shiftRow(last, shift);
    if (r === null) {
      row.remove();
      continue;
    }
    row.setAttribute("r", String(r));
    for (const c of [...row.children].filter((x) => x.localName === "c")) {
      const ref = c.getAttribute("r");
      if (ref) c.setAttribute("r", ref.replace(/\d+$/, String(r)));
    }
  }
  // 公式（儲存格、條件式格式設定、資料驗證，新版功能 extLst 裡的也一樣）。
  for (const local of ["f", "formula", "formula1", "formula2"]) {
    for (const f of all(doc, local)) if (f.textContent) f.textContent = shiftFormula(f.textContent, name, true, shift);
  }
  // 範圍清單：整個被刪掉的拿掉。
  for (const el of [...all(doc, "*")]) {
    if (el.hasAttribute("sqref")) {
      const sqref = shiftSqref(el.getAttribute("sqref")!, shift);
      if (sqref) el.setAttribute("sqref", sqref);
      else if (["conditionalFormatting", "dataValidation", "protectedRange", "selection"].includes(el.localName)) el.remove();
    }
    if (el.localName === "sqref" && el.textContent) {
      const sqref = shiftSqref(el.textContent, shift);
      if (sqref) el.textContent = sqref;
      else el.parentElement?.remove();
    }
    const ref = el.getAttribute("ref");
    if (!ref) continue;
    const moved = shiftRef(ref, shift);
    if (el.localName === "f") {
      if (moved) el.setAttribute("ref", moved);
      continue;
    }
    // 合併儲存格縮成一格、範圍整個被刪掉時拿掉。
    const [a, b] = (moved ?? "").split(":");
    if (moved !== null && !(el.localName === "mergeCell" && (!b || a === b))) el.setAttribute("ref", moved);
    else if (["mergeCell", "hyperlink", "autoFilter"].includes(el.localName)) el.remove();
  }
  for (const merges of all(doc, "mergeCells")) {
    const n = all(merges, "mergeCell").length;
    if (n) merges.setAttribute("count", String(n));
    else merges.remove();
  }
  for (const list of all(doc, "dataValidations")) {
    const n = all(list, "dataValidation").length;
    if (n) list.setAttribute("count", String(n));
    else list.remove();
  }
  for (const list of [...all(doc, "hyperlinks"), ...all(doc, "conditionalFormatting")]) {
    if (!list.children.length) list.remove();
  }
  // 分頁符號（`id` 是在哪一列之後）。
  for (const brk of all(doc, "rowBreaks").flatMap((b) => all(b, "brk"))) {
    const r = shiftRow(Number(brk.getAttribute("id")), shift);
    if (r === null) brk.remove();
    else brk.setAttribute("id", String(r));
  }
}

/** 圖片、圖表的位置（從 0 開始的列）：插入的列在上面時往下移，刪掉的列裡的移到刪除的位置。 */
function shiftAnchors(doc: Document, shift: RowShift): void {
  for (const pos of [...all(doc, "from"), ...all(doc, "to")]) {
    const row = all(pos, "row")[0];
    if (!row?.textContent) continue;
    const r = shiftRow(Number(row.textContent) + 1, shift);
    row.textContent = String((r ?? shift.at) - 1);
  }
}

/** 舊版註解的方塊（VML）：`x:Row` 與 `x:Anchor` 裡的列跟著移動，註解被刪掉的整個拿掉。 */
function shiftVml(text: string, shift: RowShift): string {
  return text.replace(/<v:shape\b[\s\S]*?<\/v:shape>/g, (shape) => {
    if (!/<x:ClientData[^>]*ObjectType="Note"/.test(shape)) return shape;
    const row = /<x:Row>(\d+)<\/x:Row>/.exec(shape);
    if (!row) return shape;
    const r = shiftRow(Number(row[1]) + 1, shift);
    if (r === null) return "";
    const delta = r - 1 - Number(row[1]);
    return shape
      .replace(/<x:Row>\d+<\/x:Row>/, `<x:Row>${r - 1}</x:Row>`)
      .replace(/<x:Anchor>([^<]*)<\/x:Anchor>/, (_, anchor: string) => {
        const n = anchor.split(",").map((x) => x.trim());
        for (const i of [2, 6]) if (n[i] !== undefined) n[i] = String(Math.max(0, Number(n[i]) + delta));
        return `<x:Anchor>${n.join(", ")}</x:Anchor>`;
      });
  });
}

/**
 * 在 `sheetPath` 這個工作表插入（`shift.count` 正）或刪除（負）列，回傳新的檔案內容。
 * `shift.at` 是從第幾列開始（從 1 開始）。
 */
export async function shiftSheetRows(data: ArrayBuffer | Uint8Array, sheetPath: string, shift: RowShift): Promise<Uint8Array> {
  const zip = await JSZip.loadAsync(data);
  const book = await load(zip, "xl/workbook.xml");
  if (!book) throw new Error("invalid xl/workbook.xml");
  const bookRels = await relList(zip, "xl/workbook.xml");
  const pathOf = new Map(bookRels.map((r) => [r.id, r.target]));
  const sheetList = all(book.doc, "sheet").map((s) => ({ name: s.getAttribute("name") ?? "", path: pathOf.get(s.getAttributeNS(REL_NS, "id") ?? s.getAttribute("r:id") ?? "") ?? "" }));
  const name = sheetList.find((s) => s.path === sheetPath)?.name;
  if (name === undefined) throw new Error(`missing ${sheetPath}`);
  const touches = mentions(name);

  for (const s of sheetList) {
    const sheet = await load(zip, s.path);
    if (!sheet) continue;
    if (s.path === sheetPath) shiftSheet(sheet.doc, name, shift);
    else {
      if (!touches(sheet.text)) continue;
      unshare(sheet.doc, touches);
      for (const local of ["f", "formula", "formula1", "formula2"]) {
        for (const f of all(sheet.doc, local)) if (f.textContent) f.textContent = shiftFormula(f.textContent, name, false, shift);
      }
    }
    store(zip, s.path, sheet.doc, sheet.text);
  }

  // 名稱定義（列印範圍、自訂名稱）：只限這個工作表的名稱裡沒寫工作表的參照也指這個工作表。
  const index = all(book.doc, "sheet").findIndex((s) => (pathOf.get(s.getAttributeNS(REL_NS, "id") ?? "") ?? "") === sheetPath);
  for (const dn of all(book.doc, "definedName")) {
    if (!dn.textContent) continue;
    dn.textContent = shiftFormula(dn.textContent, name, dn.getAttribute("localSheetId") === String(index), shift);
  }
  store(zip, "xl/workbook.xml", book.doc, book.text);

  // 圖表的資料範圍、樞紐分析表的資料來源。
  for (const path of Object.keys(zip.files).filter((p) => /^xl\/(charts\/chart|pivotCache\/pivotCacheDefinition)[^/]*\.xml$/.test(p))) {
    const part = await load(zip, path);
    if (!part || !touches(part.text)) continue;
    for (const f of all(part.doc, "f")) if (f.textContent) f.textContent = shiftFormula(f.textContent, name, false, shift);
    for (const src of all(part.doc, "worksheetSource")) {
      const ref = src.getAttribute("ref");
      if (ref && src.getAttribute("sheet")?.toLowerCase() === name.toLowerCase()) src.setAttribute("ref", shiftRef(ref, shift) ?? ref);
    }
    store(zip, path, part.doc, part.text);
  }

  // 這個工作表用到的註解、表格、圖片。
  for (const rel of await relList(zip, sheetPath)) {
    if (rel.type === "comments" || rel.type === "threadedComment") {
      const part = await load(zip, rel.target);
      if (!part) continue;
      for (const c of [...all(part.doc, "comment"), ...all(part.doc, "threadedComment")]) {
        const moved = shiftRef(c.getAttribute("ref") ?? "", shift);
        if (moved === null) c.remove();
        else c.setAttribute("ref", moved);
      }
      store(zip, rel.target, part.doc, part.text);
    } else if (rel.type === "table") {
      const part = await load(zip, rel.target);
      if (!part) continue;
      for (const el of [part.doc.documentElement, ...all(part.doc, "autoFilter")]) {
        const ref = el.getAttribute("ref");
        if (ref) el.setAttribute("ref", shiftRef(ref, shift) ?? ref);
      }
      store(zip, rel.target, part.doc, part.text);
    } else if (rel.type === "drawing") {
      const part = await load(zip, rel.target);
      if (!part) continue;
      shiftAnchors(part.doc, shift);
      store(zip, rel.target, part.doc, part.text);
    } else if (rel.type === "vmlDrawing") {
      const file = zip.file(rel.target);
      if (file) zip.file(rel.target, shiftVml(await file.async("string"), shift));
    }
  }
  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE", compressionOptions: { level: 6 } });
}
