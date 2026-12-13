/**
 * PowerPoint 簡報在內建檢視裡修改文字時「可以打字的內容」（修改、存檔的流程和 Word 共用，見 `doc-edit.ts`）：
 * 每張投影片一塊，裡面照投影片上的順序放文字方塊（`div.doc-shape[data-cell]`，各自可以打字，Enter 只在同一個方塊裡分段）
 * 與表格（`td[data-cell]`）；段落是 `p[data-i]`，編號和 `pptx-edit.ts` 一樣整份簡報連續算。圖片是不能編輯的記號（存檔時原樣保留）。
 */
import { t } from "../i18n.ts";
import { icon } from "../ui/icons.ts";

const A = "http://schemas.openxmlformats.org/drawingml/2006/main";
const childNamed = (el: Element, name: string) => [...el.children].find((c) => c.localName === name);

/** 一段 run 的格式畫成 span（粗體、斜體、底線、刪除線、顏色）。 */
function runStyle(span: HTMLElement, r: Element): void {
  const rPr = childNamed(r, "rPr");
  if (!rPr) return;
  if (/^(1|true)$/.test(rPr.getAttribute("b") ?? "")) span.style.fontWeight = "bold";
  if (/^(1|true)$/.test(rPr.getAttribute("i") ?? "")) span.style.fontStyle = "italic";
  const u = rPr.getAttribute("u");
  if (u && u !== "none") span.style.textDecoration = "underline";
  const strike = rPr.getAttribute("strike");
  if (strike && strike !== "noStrike") span.style.textDecoration = `${span.style.textDecoration} line-through`.trim();
  const fill = childNamed(rPr, "solidFill");
  const color = fill ? childNamed(fill, "srgbClr")?.getAttribute("val") : undefined;
  if (color && /^[0-9a-f]{6}$/i.test(color)) span.style.color = `#${color}`;
}

/** 一段的內容，文字和 `pptx-edit.ts` 讀到的一樣（run、欄位的文字，`a:br` 是換行）。 */
function paragraph(p: Element, i: number, heading: boolean): HTMLElement {
  const out = document.createElement("p");
  out.dataset.i = String(i);
  const pPr = childNamed(p, "pPr");
  const level = Number(pPr?.getAttribute("lvl") ?? 0);
  if (heading) out.className = "doc-h2";
  else if (level) out.className = `office-level-${Math.min(level, 4)}`;
  const align = pPr?.getAttribute("algn");
  if (align === "ctr" || align === "r") out.style.textAlign = align === "ctr" ? "center" : "right";
  for (const c of [...p.children]) {
    if (c.localName === "r" || c.localName === "fld") {
      const text = childNamed(c, "t")?.textContent ?? "";
      if (!text) continue;
      const span = document.createElement("span");
      runStyle(span, c);
      span.textContent = text;
      out.append(span);
    } else if (c.localName === "br") out.append(document.createTextNode("\n"));
  }
  // 空的段落也要點得到。
  if (!out.childNodes.length) out.append(document.createElement("br"));
  return out;
}

function imageMark(): HTMLElement {
  const mark = document.createElement("div");
  mark.className = "doc-edit-image";
  mark.contentEditable = "false";
  mark.title = t("圖片（存檔時原樣保留）");
  mark.append(icon("image"));
  return mark;
}

/** 照投影片的順序畫出可以打字的內容。 */
export async function buildSlideEditor(data: ArrayBuffer): Promise<HTMLElement> {
  const { readSlides } = await import("../pptx-edit.ts");
  const { slides } = await readSlides(data);
  const editor = document.createElement("div");
  editor.className = "doc-editor slide-editor markdown-body";
  editor.dataset.editable = "true";
  editor.setAttribute("role", "group");
  editor.setAttribute("aria-label", t("修改投影片的文字"));
  slides.forEach((slide, n) => {
    const section = document.createElement("section");
    section.className = "office-slide";
    const label = document.createElement("small");
    label.contentEditable = "false";
    label.textContent = t("第 {n} 張", { n: n + 1 });
    section.append(label);
    const paraIndex = new Map(slide.paragraphs.map((p, i) => [p, slide.first + i]));
    const bodyIndex = new Map(slide.bodies.map((b, i) => [b, slide.firstBody + i]));
    const drawn = new Set<Element>();
    /** 一個文字方塊（或儲存格）裡的段落。 */
    const fill = (body: Element, out: HTMLElement, heading: boolean) => {
      drawn.add(body);
      out.dataset.cell = String(bodyIndex.get(body));
      for (const p of [...body.children]) {
        const i = paraIndex.get(p);
        if (i !== undefined) out.append(paragraph(p, i, heading));
      }
    };
    const box = (body: Element, heading: boolean): HTMLElement => {
      const div = document.createElement("div");
      div.className = "doc-shape";
      div.contentEditable = "true";
      div.spellcheck = false;
      div.setAttribute("role", "textbox");
      div.setAttribute("aria-multiline", "true");
      fill(body, div, heading);
      return div;
    };
    const walk = (tree: Element) => {
      for (const node of [...tree.children]) {
        const name = node.localName;
        if (name === "grpSp") walk(node);
        else if (name === "sp") {
          const body = childNamed(node, "txBody");
          if (!body || !bodyIndex.has(body)) continue;
          const ph = node.getElementsByTagNameNS("*", "ph")[0]?.getAttribute("type") ?? "";
          section.append(box(body, ph === "title" || ph === "ctrTitle"));
        } else if (name === "graphicFrame") {
          const tbl = node.getElementsByTagNameNS(A, "tbl")[0];
          if (!tbl) continue;
          const table = document.createElement("table");
          for (const tr of [...tbl.children].filter((c) => c.localName === "tr")) {
            const row = document.createElement("tr");
            for (const tc of [...tr.children].filter((c) => c.localName === "tc")) {
              const body = childNamed(tc, "txBody");
              if (!body || !bodyIndex.has(body)) continue;
              const td = document.createElement("td");
              td.contentEditable = "true";
              td.spellcheck = false;
              // 合併掉的儲存格不顯示（內容照舊）。
              if (tc.getAttribute("hMerge") === "1" || tc.getAttribute("vMerge") === "1") td.hidden = true;
              const cols = Number(tc.getAttribute("gridSpan") ?? 1);
              const rows = Number(tc.getAttribute("rowSpan") ?? 1);
              if (cols > 1) td.colSpan = cols;
              if (rows > 1) td.rowSpan = rows;
              fill(body, td, false);
              row.append(td);
            }
            table.append(row);
          }
          section.append(table);
        } else if (name === "pic") section.append(imageMark());
      }
    };
    const tree = slide.doc.getElementsByTagNameNS("*", "spTree")[0];
    if (tree) walk(tree);
    // 其他地方的文字（畫不出來的）：留著不顯示，存檔時照舊。
    for (const body of slide.bodies) {
      if (drawn.has(body)) continue;
      const hidden = box(body, false);
      hidden.hidden = true;
      section.append(hidden);
    }
    editor.append(section);
  });
  return editor;
}
