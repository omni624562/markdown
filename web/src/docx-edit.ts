/**
 * Word 文件（.docx）的文字修改：讀出每一段的文字給內建檢視編輯，存回時只改有編輯的段落，
 * 其他內容（樣式、圖片、表格、頁首頁尾、分節符號、註解……）原樣保留，和 Excel 的做法一樣（見 `sheet-write.ts`）。
 *
 * - 一段（`w:p`）的文字：`w:t` 的內容，`w:tab` 是 Tab、`w:br`／`w:cr` 是換行（Shift+Enter）。
 * - 改一段：只換掉前後不變以外的部分，其他文字的格式（粗體、顏色、超連結）照舊；新打的字用旁邊那段文字的格式。
 * - 新的段落（Enter）照著分出來的那一段的段落格式；刪掉的段落整段拿掉。有圖片、分節符號的段落，
 *   或表格儲存格裡唯一的一段不拿掉，只清空文字。
 */
import JSZip from "jszip";

const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
export const DOCX_BODY = "word/document.xml";

/** 一段文字裡的一小塊：可以改的文字（`w:t`）或固定的字元（Tab、換行）。 */
interface Segment {
  node: Element;
  text: string;
  editable: boolean;
}

function local(el: Element): string {
  return el.localName;
}

/** 這個元素是不是在相容用的備份內容（`mc:Fallback`，和 `mc:Choice` 重複）或另一段（文字方塊）裡。 */
function nestedIn(el: Element, p: Element): boolean {
  for (let x = el.parentElement; x && x !== p; x = x.parentElement) {
    if (local(x) === "p" || local(x) === "Fallback" || local(x) === "txbxContent") return true;
  }
  return false;
}

/** 一段的文字分成小塊（照順序）。 */
function segments(p: Element): Segment[] {
  const out: Segment[] = [];
  const walk = (node: Element) => {
    for (const child of [...node.children]) {
      const name = local(child);
      if (name === "Fallback" || name === "txbxContent" || name === "p" || name === "delText" || name === "instrText") continue;
      if (name === "t" && child.namespaceURI === W) out.push({ node: child, text: child.textContent ?? "", editable: true });
      else if (name === "tab" && child.namespaceURI === W && local(child.parentElement!) === "r") out.push({ node: child, text: "\t", editable: false });
      else if ((name === "br" || name === "cr") && child.namespaceURI === W) {
        // 分頁符號（`w:type="page"`）不算文字。
        if (child.getAttributeNS(W, "type") === "page" || child.getAttributeNS(W, "type") === "column") continue;
        out.push({ node: child, text: "\n", editable: false });
      } else if (name === "noBreakHyphen") out.push({ node: child, text: "-", editable: false });
      else walk(child);
    }
  };
  walk(p);
  return out;
}

export function paragraphText(p: Element): string {
  return segments(p)
    .map((s) => s.text)
    .join("");
}

/** 文件裡可以編輯的段落（照順序；不含相容用的備份內容）。 */
export function docParagraphs(doc: Document): Element[] {
  const body = doc.getElementsByTagNameNS(W, "body")[0];
  if (!body) return [];
  return [...body.getElementsByTagNameNS(W, "p")].filter((p) => {
    for (let x = p.parentElement; x && x !== body; x = x.parentElement) if (local(x) === "Fallback") return false;
    return true;
  });
}

/** 段落裡有沒有圖片、物件、分節符號（這種段落不整段拿掉）。 */
function keepParagraph(p: Element): boolean {
  if (p.getElementsByTagNameNS(W, "sectPr").length) return true;
  for (const name of ["drawing", "pict", "object"]) if (p.getElementsByTagNameNS(W, name).length) return true;
  // 表格儲存格至少要有一段。
  const parent = p.parentElement;
  if (parent && local(parent) === "tc" && [...parent.children].filter((c) => local(c) === "p").length <= 1) return true;
  return false;
}

/** 文字（可能有 Tab、換行）換成一串元素：`w:t`、`w:tab`、`w:br`。 */
function pieces(doc: Document, text: string): Element[] {
  const out: Element[] = [];
  for (const part of text.split(/(\t|\n)/)) {
    if (!part) continue;
    if (part === "\t") out.push(doc.createElementNS(W, "w:tab"));
    else if (part === "\n") out.push(doc.createElementNS(W, "w:br"));
    else {
      const t = doc.createElementNS(W, "w:t");
      t.setAttributeNS(XML, "xml:space", "preserve");
      t.textContent = part;
      out.push(t);
    }
  }
  return out;
}

const XML = "http://www.w3.org/XML/1998/namespace";

/** 新的一小段文字（照 `rPr` 的格式）。 */
function newRun(doc: Document, text: string, rPr: Element | null | undefined): Element {
  const r = doc.createElementNS(W, "w:r");
  if (rPr) {
    // 段落標記的格式（`w:pPr/w:rPr`）和文字的格式用同一個元素名稱。
    const copy = doc.createElementNS(W, "w:rPr");
    for (const c of [...rPr.children]) copy.append(c.cloneNode(true));
    r.append(copy);
  }
  r.append(...pieces(doc, text));
  return r;
}

const childNamed = (el: Element, name: string) => [...el.children].find((c) => local(c) === name);

/** 一段的文字換成 `text`：只動前後相同以外的部分，其他文字的格式不變。 */
export function setParagraphText(doc: Document, p: Element, text: string): void {
  const segs = segments(p);
  const old = segs.map((s) => s.text).join("");
  if (old === text) return;
  let start = 0;
  while (start < old.length && start < text.length && old[start] === text[start]) start++;
  let end = 0;
  while (end < old.length - start && end < text.length - start && old[old.length - 1 - end] === text[text.length - 1 - end]) end++;
  const delTo = old.length - end;
  const insert = text.slice(start, text.length - end);
  // 刪除 [start, delTo)。
  let pos = 0;
  for (const s of segs) {
    const a = pos;
    pos += s.text.length;
    if (pos <= start || a >= delTo) continue;
    if (s.editable) s.node.textContent = s.text.slice(0, Math.max(0, start - a)) + s.text.slice(Math.min(s.text.length, delTo - a));
    else s.node.remove();
  }
  if (insert) {
    // 插在 start 的位置：優先接在前面那段文字後面（用它的格式），其次放在後面那段文字前面。
    const now = segments(p);
    pos = 0;
    let done = false;
    for (const s of now) {
      const a = pos;
      const b = pos + s.text.length;
      pos = b;
      if (start < a || start > b) continue;
      if (s.editable) {
        const offset = start - a;
        const before = s.text.slice(0, offset);
        const after = s.text.slice(offset);
        s.node.replaceWith(...pieces(doc, before + insert + after));
        done = true;
        break;
      }
      // 固定的字元（Tab、換行）：放在它後面（start 在它後面）或前面。
      if (start === b) s.node.after(...pieces(doc, insert));
      else s.node.before(...pieces(doc, insert));
      done = true;
      break;
    }
    if (!done) {
      // 沒有文字的段落：新的 run 用段落標記的格式，放在最後一個 run 後面（或段落最後）。
      const run = newRun(doc, insert, childNamed(childNamed(p, "pPr") ?? p, "rPr"));
      const runs = [...p.children].filter((c) => local(c) === "r");
      if (runs.length) runs[runs.length - 1].after(run);
      else p.append(run);
    }
  }
  // 清掉變成空的文字元素。
  for (const t of [...p.getElementsByTagNameNS(W, "t")]) if (!t.textContent && !nestedIn(t, p)) t.remove();
}

/** 編輯後的一段：`index` 是原本第幾段（新的段落是 null，`from` 是照哪一段的格式）。 */
export interface DocBlock {
  index: number | null;
  from: number;
  text: string;
  /** 新的段落放在哪個表格儲存格裡（`cell` 是儲存格的編號，見 `docCells`）；不在表格裡是 undefined。 */
  cell?: number;
}

/** 文件裡的表格儲存格（照順序；新段落用編號找回儲存格）。 */
export function docCells(doc: Document): Element[] {
  const body = doc.getElementsByTagNameNS(W, "body")[0];
  return body ? [...body.getElementsByTagNameNS(W, "tc")] : [];
}

/** 新的段落：照 `like` 的段落格式（不帶分節符號），文字用 `like` 最後一個 run 的格式。 */
function newParagraph(doc: Document, like: Element, text: string): Element {
  const p = doc.createElementNS(W, "w:p");
  const pPr = [...like.children].find((c) => local(c) === "pPr");
  if (pPr) {
    const copy = pPr.cloneNode(true) as Element;
    for (const s of [...copy.children]) if (local(s) === "sectPr") s.remove();
    p.append(copy);
  }
  const lastRun = [...like.getElementsByTagNameNS(W, "r")].at(-1);
  if (text) p.append(newRun(doc, text, lastRun ? childNamed(lastRun, "rPr") : childNamed(childNamed(like, "pPr") ?? like, "rPr")));
  return p;
}

/** 照編輯後的段落改寫文件（`document.xml` 的 DOM）。 */
export function applyBlocks(doc: Document, blocks: DocBlock[]): void {
  const paras = docParagraphs(doc);
  const cells = docCells(doc);
  const kept = new Set(blocks.map((b) => b.index).filter((i): i is number => i !== null));
  // 段落元素：原本的照編號，新的建好後記下（後面的新段落接在它後面）。
  let previous: Element | null = null;
  let previousCell: number | undefined;
  for (const block of blocks) {
    if (block.index !== null) {
      const p = paras[block.index];
      if (!p) continue;
      setParagraphText(doc, p, block.text);
      previous = p;
      previousCell = block.cell;
      continue;
    }
    const like = paras[block.from] ?? previous;
    if (!like) continue;
    const p = newParagraph(doc, like, block.text);
    if (previous && previousCell === block.cell) previous.after(p);
    else if (block.cell !== undefined && cells[block.cell]) {
      // 儲存格裡的第一段：放在儲存格的屬性後面。
      const tc = cells[block.cell];
      const firstP = [...tc.children].find((c) => local(c) === "p");
      tc.insertBefore(p, firstP ?? null);
    } else like.after(p);
    previous = p;
    previousCell = block.cell;
  }
  // 刪掉的段落：有圖片、分節符號的只清空文字。
  paras.forEach((p, i) => {
    if (kept.has(i)) return;
    if (keepParagraph(p)) setParagraphText(doc, p, "");
    else p.remove();
  });
}

function serialize(doc: Document, original: string): string {
  const declaration = /^\s*(<\?xml[^?]*\?>)/.exec(original)?.[1];
  const body = new XMLSerializer().serializeToString(doc).replace(/^<\?xml[^?]*\?>\s*/, "");
  return declaration ? `${declaration}\r\n${body}` : body;
}

/** 讀出 `document.xml`（DOM 與原本的文字）。 */
export async function readDocBody(data: ArrayBuffer | Uint8Array): Promise<{ zip: JSZip; doc: Document; text: string }> {
  const zip = await JSZip.loadAsync(data);
  const file = zip.file(DOCX_BODY);
  if (!file) throw new Error(`missing ${DOCX_BODY}`);
  const text = await file.async("string");
  const doc = new DOMParser().parseFromString(text, "application/xml");
  if (doc.getElementsByTagName("parsererror").length) throw new Error(`invalid ${DOCX_BODY}`);
  return { zip, doc, text };
}

/** 把編輯後的段落寫回 Word 文件，回傳新的檔案內容。 */
export async function writeDocBlocks(data: ArrayBuffer, blocks: DocBlock[]): Promise<Uint8Array> {
  const { zip, doc, text } = await readDocBody(data);
  applyBlocks(doc, blocks);
  zip.file(DOCX_BODY, serialize(doc, text));
  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE", compressionOptions: { level: 6 } });
}
