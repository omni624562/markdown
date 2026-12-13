/**
 * PowerPoint 簡報（.pptx）的文字修改：讀出每張投影片的文字方塊與表格的段落，存回時只改有編輯的段落，
 * 其他內容（版面配置、圖片、動畫、備忘稿……）原樣保留，做法和 Word 一樣（見 `docx-edit.ts`）。
 *
 * - 一段（`a:p`）的文字：每個 `a:r`、`a:fld` 的 `a:t`；`a:br` 是換行（Shift+Enter）。Tab 直接寫在文字裡。
 * - 改一段：只換掉前後不變以外的部分，其他文字的格式照舊；換行要把 run 拆開（`a:br` 在 run 之間）。
 * - 新的段落照分出來的那一段的格式；刪掉的段落整段拿掉，文字方塊、儲存格至少留一段（清空）。
 *
 * 段落的編號是「第幾張投影片:投影片裡第幾段」，文字方塊、儲存格（`a:txBody`）的編號是「第幾張:第幾個」。
 */
import JSZip from "jszip";
import { relList } from "./office-read.ts";
import type { DocBlock } from "./docx-edit.ts";

const A = "http://schemas.openxmlformats.org/drawingml/2006/main";
const P = "http://schemas.openxmlformats.org/presentationml/2006/main";
const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

const local = (el: Element) => el.localName;
const childNamed = (el: Element, name: string) => [...el.children].find((c) => local(c) === name);

/** 不在相容用的備份內容（`mc:Fallback`）裡。 */
function live(el: Element, root: Element): boolean {
  for (let x = el.parentElement; x && x !== root; x = x.parentElement) if (local(x) === "Fallback") return false;
  return true;
}

/** 投影片裡可以編輯的段落與文字方塊（照順序）。 */
export function slideParagraphs(doc: Document): Element[] {
  const root = doc.documentElement;
  return [...doc.getElementsByTagNameNS(A, "p")].filter((p) => local(p.parentElement!) === "txBody" && live(p, root));
}

export function slideBodies(doc: Document): Element[] {
  const root = doc.documentElement;
  return [...doc.getElementsByTagNameNS("*", "txBody")].filter((b) => live(b, root));
}

interface Segment {
  node: Element;
  text: string;
  /** `a:r`、`a:fld` 是文字（可以改），`a:br` 是換行。 */
  run: boolean;
}

function segments(p: Element): Segment[] {
  const out: Segment[] = [];
  for (const c of [...p.children]) {
    if (local(c) === "r" || local(c) === "fld") out.push({ node: c, text: childNamed(c, "t")?.textContent ?? "", run: true });
    else if (local(c) === "br") out.push({ node: c, text: "\n", run: false });
  }
  return out;
}

export function paragraphText(p: Element): string {
  return segments(p)
    .map((s) => s.text)
    .join("");
}

function setRunText(doc: Document, r: Element, text: string): void {
  let t = childNamed(r, "t");
  if (!t) {
    t = doc.createElementNS(A, "a:t");
    r.append(t);
  }
  t.textContent = text;
}

/** 照 `like`（run 或換行）的文字格式做一個 `a:rPr`；`like` 是 null 時用段落結束的格式（`a:endParaRPr`）。 */
function runProps(doc: Document, p: Element, like: Element | null): Element | null {
  const props = like ? childNamed(like, "rPr") : childNamed(p, "endParaRPr");
  if (!props) return null;
  const rPr = doc.createElementNS(A, "a:rPr");
  for (const a of [...props.attributes]) rPr.setAttribute(a.name, a.value);
  for (const c of [...props.children]) rPr.append(c.cloneNode(true));
  return rPr;
}

function newRun(doc: Document, p: Element, like: Element | null, text: string): Element {
  const r = doc.createElementNS(A, "a:r");
  const rPr = runProps(doc, p, like);
  if (rPr) r.append(rPr);
  setRunText(doc, r, text);
  return r;
}

function newBreak(doc: Document, p: Element, like: Element | null): Element {
  const br = doc.createElementNS(A, "a:br");
  const rPr = runProps(doc, p, like);
  if (rPr) br.append(rPr);
  return br;
}

/** 在 `p` 裡 `before` 元素前面（null 是段落最後、`a:endParaRPr` 前面）放進元素。 */
function place(p: Element, nodes: Element[], before: Element | null): void {
  const end = before ?? childNamed(p, "endParaRPr") ?? null;
  for (const n of nodes) p.insertBefore(n, end);
}

/** 一段的文字換成 `text`：只動前後相同以外的部分。 */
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
  // 刪除 [start, delTo)：run 的文字截掉，換行拿掉。
  let pos = 0;
  for (const s of segs) {
    const a = pos;
    pos += s.text.length;
    if (pos <= start || a >= delTo) continue;
    if (s.run) setRunText(doc, s.node, s.text.slice(0, Math.max(0, start - a)) + s.text.slice(Math.min(s.text.length, delTo - a)));
    else s.node.remove();
  }
  if (insert) {
    const lines = insert.split("\n");
    // 找插入的位置：優先接在前面那段文字後面（用它的格式）。
    const now = segments(p);
    pos = 0;
    let host: Segment | undefined;
    let offset = 0;
    let after: Element | null = null;
    for (const s of now) {
      const a = pos;
      const b = pos + s.text.length;
      pos = b;
      if (start < a || start > b) continue;
      if (s.run) {
        host = s;
        offset = start - a;
        break;
      }
      // 換行：start 在它後面就放在它後面，否則放在它前面。
      after = start === b ? (s.node.nextElementSibling ?? null) : s.node;
      break;
    }
    if (host) {
      const value = host.text;
      const head = value.slice(0, offset);
      const tail = value.slice(offset);
      if (lines.length === 1) setRunText(doc, host.node, head + lines[0] + tail);
      else {
        // 有換行：原本的 run 留前半，接著換行與新的 run（同樣的格式），最後一個 run 接上原本的後半。
        setRunText(doc, host.node, head + lines[0]);
        const added: Element[] = [];
        lines.slice(1).forEach((line, i) => {
          added.push(newBreak(doc, p, host!.node));
          added.push(newRun(doc, p, host!.node, line + (i === lines.length - 2 ? tail : "")));
        });
        host.node.after(...added);
      }
    } else {
      const like = [...p.children].filter((c) => local(c) === "r").at(-1) ?? null;
      const nodes: Element[] = [];
      lines.forEach((line, i) => {
        if (i) nodes.push(newBreak(doc, p, like));
        if (line) nodes.push(newRun(doc, p, like, line));
      });
      place(p, nodes, after);
    }
  }
  // 清掉變成空的 run（欄位 `a:fld` 留著）。
  for (const r of [...p.children]) if (local(r) === "r" && !(childNamed(r, "t")?.textContent ?? "")) r.remove();
}

/** 新的段落：照 `like` 的段落格式，文字用 `like` 最後一個 run 的格式。 */
function newParagraph(doc: Document, like: Element, text: string): Element {
  const p = doc.createElementNS(A, "a:p");
  const pPr = childNamed(like, "pPr");
  if (pPr) p.append(pPr.cloneNode(true));
  const endPr = childNamed(like, "endParaRPr");
  if (endPr) p.append(endPr.cloneNode(true));
  const lastRun = [...like.children].filter((c) => local(c) === "r").at(-1) ?? null;
  if (text) {
    // 先放一個照最後那段文字格式的 run，再用一般的修改加上換行。
    place(p, [newRun(doc, p, lastRun, "")], null);
    setParagraphText(doc, p, text);
    if (!segments(p).length) place(p, [newRun(doc, p, lastRun, text)], null);
  }
  return p;
}

/** 一張投影片照編輯後的段落改寫；`blocks` 只含這一張的，編號是這一張裡的第幾段、第幾個文字方塊。 */
export function applySlideBlocks(doc: Document, blocks: DocBlock[]): void {
  const paras = slideParagraphs(doc);
  const bodies = slideBodies(doc);
  const kept = new Set(blocks.map((b) => b.index).filter((i): i is number => i !== null));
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
    const body = block.cell !== undefined ? bodies[block.cell] : undefined;
    // 格式照分出來的那一段；不在同一個文字方塊裡時照方塊裡的段落。
    let like: Element | null | undefined = paras[block.from];
    if (body && like?.parentElement !== body) like = previous?.parentElement === body ? previous : [...body.children].find((c) => local(c) === "p");
    like ??= previous;
    if (!like) continue;
    const p = newParagraph(doc, like, block.text);
    if (previous && previousCell === block.cell && (!body || previous.parentElement === body)) previous.after(p);
    else if (body) body.insertBefore(p, [...body.children].find((c) => local(c) === "p") ?? null);
    else like.after(p);
    previous = p;
    previousCell = block.cell;
  }
  // 刪掉的段落：文字方塊、儲存格裡的最後一段只清空。
  paras.forEach((p, i) => {
    if (kept.has(i)) return;
    const body = p.parentElement!;
    if ([...body.children].filter((c) => local(c) === "p").length <= 1) setParagraphText(doc, p, "");
    else p.remove();
  });
}

export interface Slide {
  path: string;
  doc: Document;
  text: string;
  /** 這一張之前有幾段、幾個文字方塊（整份簡報的編號從這裡接著算）。 */
  first: number;
  firstBody: number;
  paragraphs: Element[];
  bodies: Element[];
}

/** 簡報的每一張投影片（照順序）。段落與文字方塊的編號整份簡報連續算。 */
export async function readSlides(data: ArrayBuffer | Uint8Array): Promise<{ zip: JSZip; slides: Slide[] }> {
  const zip = await JSZip.loadAsync(data);
  const presFile = zip.file("ppt/presentation.xml");
  if (!presFile) throw new Error("missing ppt/presentation.xml");
  const pres = new DOMParser().parseFromString(await presFile.async("string"), "application/xml");
  const rels = new Map((await relList(zip, "ppt/presentation.xml")).map((r) => [r.id, r.target]));
  const slides: Slide[] = [];
  let first = 0;
  let firstBody = 0;
  for (const sld of pres.getElementsByTagNameNS(P, "sldId")) {
    const path = rels.get(sld.getAttributeNS(R, "id") ?? "");
    const file = path ? zip.file(path) : null;
    if (!path || !file) continue;
    const text = await file.async("string");
    const doc = new DOMParser().parseFromString(text, "application/xml");
    if (doc.getElementsByTagName("parsererror").length) throw new Error(`invalid ${path}`);
    const paragraphs = slideParagraphs(doc);
    const bodies = slideBodies(doc);
    slides.push({ path, doc, text, first, firstBody, paragraphs, bodies });
    first += paragraphs.length;
    firstBody += bodies.length;
  }
  return { zip, slides };
}

function serialize(doc: Document, original: string): string {
  const declaration = /^\s*(<\?xml[^?]*\?>)/.exec(original)?.[1];
  const body = new XMLSerializer().serializeToString(doc).replace(/^<\?xml[^?]*\?>\s*/, "");
  return declaration ? `${declaration}\r\n${body}` : body;
}

/** 把編輯後的段落（整份簡報連續的編號）寫回簡報，回傳新的檔案內容。只改有變的投影片。 */
export async function writeSlideBlocks(data: ArrayBuffer, blocks: DocBlock[]): Promise<Uint8Array> {
  const { zip, slides } = await readSlides(data);
  const slideOf = (b: DocBlock): number => {
    let at = -1;
    slides.forEach((s, i) => {
      if (b.cell !== undefined ? s.firstBody <= b.cell : s.first <= (b.index ?? b.from)) at = i;
    });
    return at;
  };
  slides.forEach((s, i) => {
    const mine = blocks
      .filter((b) => slideOf(b) === i)
      .map((b) => ({
        index: b.index === null ? null : b.index - s.first,
        from: b.from - s.first,
        text: b.text,
        cell: b.cell === undefined ? undefined : b.cell - s.firstBody,
      }));
    const before = s.paragraphs.map(paragraphText);
    if (mine.length === before.length && mine.every((b, j) => b.index === j && b.text === before[j])) return;
    applySlideBlocks(s.doc, mine);
    zip.file(s.path, serialize(s.doc, s.text));
  });
  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE", compressionOptions: { level: 6 } });
}
