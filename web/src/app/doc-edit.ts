/**
 * Word 文件（.docx）在內建檢視裡修改文字（目前開啟的資料夾裡的檔案、工作項目的附件），和 Excel 的內建檢視一樣：
 * 按「修改文字」後內容變成可以直接打字的樣子（段落、標題、清單、表格照原本的順序）；Enter 分段、Shift+Enter 換行，
 * Ctrl+Z 復原，Ctrl+S 或「儲存」存回（附件是換掉原本的附件），「完成」回到一般的檢視。還沒存就關分頁、結束 oMarker 時先問。
 *
 * 只改文字：字型、顏色、圖片、版面不能在這裡改（存檔時原樣保留，見 `docx-edit.ts`）；貼上的內容一律當成純文字。
 * PowerPoint 簡報（.pptx）也一樣，只是可以打字的內容是一張張投影片（見 `slide-edit.ts`、`pptx-edit.ts`）。
 */
import { t } from "../i18n.ts";
import { choose } from "../ui/choice.ts";
import { icon } from "../ui/icons.ts";
import { announce } from "../ui/toast.ts";
import { reportError } from "./git-actions.ts";
import { guardItemClose, unsavedChanged } from "./item-tabs.ts";
import type { SheetSaver } from "./sheet-edit.ts";
import { SHEET_SAVE_EVENT } from "./sheet-zoom.ts";
import type { DocBlock } from "../docx-edit.ts";

const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";

/** 編輯的狀態（放在讀好的內容上：切到別的分頁再回來還在）。 */
export interface DocEditState {
  /** 最後一次讀到或存好的檔案內容與它的 SHA-256（存檔時比對磁碟上的檔案有沒有被改過）。 */
  base: ArrayBuffer;
  hash?: string;
  /** 正在修改：可以打字的內容（切回來時接回去，打的字還在）。 */
  editor?: HTMLElement;
  dirty?: boolean;
  /** 存過之後一般的檢視要重新轉一次。 */
  saved?: boolean;
}

export interface DocEditHost {
  /** 一般的檢視（mammoth 轉出來的內容）與它上面的工具列。 */
  view: HTMLElement;
  tools: HTMLElement;
  state: DocEditState;
  saver: SheetSaver;
  key: string;
  name: string;
  /** Word 文件或 PowerPoint 簡報（預設是 Word）。 */
  format?: "word" | "powerpoint";
  /** 存好之後重畫一般的檢視（`data` 是新的檔案內容）。 */
  rerender(data: ArrayBuffer): Promise<void>;
}

/** 段落樣式的編號 → 標題的層級（styles.xml 的名稱是 `heading 1`～`heading 6`，或有大綱階層）。 */
function headingLevels(styles: Document | null): Map<string, number> {
  const out = new Map<string, number>();
  if (!styles) return out;
  for (const s of styles.getElementsByTagNameNS(W, "style")) {
    const id = s.getAttributeNS(W, "styleId") ?? "";
    const name = s.getElementsByTagNameNS(W, "name")[0]?.getAttributeNS(W, "val") ?? "";
    const m = /^heading\s*([1-6])$/i.exec(name) ?? /^title$/i.exec(name);
    if (m) out.set(id, m[1] ? Number(m[1]) : 1);
  }
  return out;
}

const childNamed = (el: Element, name: string) => [...el.children].find((c) => c.localName === name);

/** 一段 run 的格式畫成 span（粗體、斜體、底線、刪除線、顏色）。 */
function runStyle(span: HTMLElement, r: Element): void {
  const rPr = childNamed(r, "rPr");
  if (!rPr) return;
  const on = (name: string) => {
    const el = childNamed(rPr, name);
    if (!el) return false;
    const v = el.getAttributeNS(W, "val");
    return v === null || !/^(0|false|none)$/i.test(v);
  };
  if (on("b")) span.style.fontWeight = "bold";
  if (on("i")) span.style.fontStyle = "italic";
  if (on("u")) span.style.textDecoration = "underline";
  if (on("strike")) span.style.textDecoration = `${span.style.textDecoration} line-through`.trim();
  const color = childNamed(rPr, "color")?.getAttributeNS(W, "val");
  if (color && /^[0-9a-f]{6}$/i.test(color)) span.style.color = `#${color}`;
}

/** 一段的內容（照 run 的格式），文字和 `docx-edit.ts` 讀到的一樣。 */
function paragraphContent(p: Element, out: HTMLElement): void {
  const walk = (node: Element, span: HTMLElement) => {
    for (const child of [...node.children]) {
      const name = child.localName;
      if (["Fallback", "txbxContent", "p", "delText", "instrText", "rPr", "pPr"].includes(name)) continue;
      if (name === "r") {
        const s = document.createElement("span");
        runStyle(s, child);
        walk(child, s);
        if (s.childNodes.length) span.append(s);
      } else if (name === "t") span.append(document.createTextNode(child.textContent ?? ""));
      else if (name === "tab" && child.parentElement?.localName === "r") span.append(document.createTextNode("\t"));
      else if ((name === "br" || name === "cr") && !/^(page|column)$/.test(child.getAttributeNS(W, "type") ?? "")) span.append(document.createTextNode("\n"));
      else if (name === "noBreakHyphen") span.append(document.createTextNode("-"));
      else if (name === "drawing" || name === "pict" || name === "object") {
        // 圖片不能在這裡改：留一個看得到、不能編輯的記號（存檔時原樣保留）。
        const mark = document.createElement("span");
        mark.className = "doc-edit-image";
        mark.contentEditable = "false";
        mark.title = t("圖片（存檔時原樣保留）");
        mark.append(icon("image"));
        span.append(mark);
      } else walk(child, span);
    }
  };
  walk(p, out);
}

/** 照文件的順序畫出可以打字的內容：段落是 `p[data-i]`，表格的儲存格是 `td[data-cell]`。 */
async function buildEditor(data: ArrayBuffer): Promise<HTMLElement> {
  const { readDocBody, docParagraphs, docCells } = await import("../docx-edit.ts");
  const { zip, doc } = await readDocBody(data);
  const stylesText = await zip.file("word/styles.xml")?.async("string");
  const levels = headingLevels(stylesText ? new DOMParser().parseFromString(stylesText, "application/xml") : null);
  const paras = docParagraphs(doc);
  const index = new Map(paras.map((p, i) => [p, i]));
  const cells = new Map(docCells(doc).map((c, i) => [c, i]));
  const editor = document.createElement("div");
  editor.className = "doc-editor markdown-body";
  editor.contentEditable = "true";
  editor.spellcheck = false;
  editor.dataset.editable = "true";
  editor.setAttribute("role", "textbox");
  editor.setAttribute("aria-multiline", "true");
  editor.setAttribute("aria-label", t("修改文件的文字"));
  const block = (p: Element): HTMLElement => {
    const el = document.createElement("p");
    el.dataset.i = String(index.get(p));
    const pPr = childNamed(p, "pPr");
    const style = pPr ? childNamed(pPr, "pStyle")?.getAttributeNS(W, "val") : undefined;
    const level = style ? levels.get(style) : undefined;
    if (level) el.className = `doc-h${level}`;
    else if (pPr && childNamed(pPr, "numPr")) el.className = "doc-li";
    const align = pPr ? childNamed(pPr, "jc")?.getAttributeNS(W, "val") : undefined;
    if (align === "center" || align === "right") el.style.textAlign = align;
    paragraphContent(p, el);
    return el;
  };
  const fill = (node: Element, out: HTMLElement) => {
    for (const child of [...node.children]) {
      const name = child.localName;
      if (name === "p" && index.has(child)) out.append(block(child));
      else if (name === "tbl") {
        const table = document.createElement("table");
        for (const tr of [...child.children].filter((c) => c.localName === "tr")) {
          const row = document.createElement("tr");
          for (const tc of [...tr.children].filter((c) => c.localName === "tc")) {
            const td = document.createElement("td");
            td.dataset.cell = String(cells.get(tc));
            const span = childNamed(childNamed(tc, "tcPr") ?? tc, "gridSpan")?.getAttributeNS(W, "val");
            if (span && Number(span) > 1) td.colSpan = Number(span);
            fill(tc, td);
            row.append(td);
          }
          table.append(row);
        }
        out.append(table);
      } else if (name !== "sectPr" && name !== "tblPr" && name !== "tblGrid") fill(child, out);
    }
  };
  fill(doc.getElementsByTagNameNS(W, "body")[0], editor);
  return editor;
}

/** 一段畫面上的文字（圖片的記號不算；Chromium 在段落最後補的 <br> 不算）。 */
function blockText(el: Node): string {
  let out = "";
  const walk = (node: Node) => {
    for (const child of [...node.childNodes]) {
      if (child.nodeType === Node.TEXT_NODE) out += child.textContent ?? "";
      else if (child instanceof HTMLElement) {
        if (child.contentEditable === "false") continue;
        if (child.tagName === "BR") {
          if (child !== lastLeaf(el)) out += "\n";
        } else walk(child);
      }
    }
  };
  walk(el);
  return out;
}

function lastLeaf(node: Node): Node | null {
  let n: Node | null = node.lastChild;
  while (n && n.lastChild && !(n instanceof HTMLElement && n.contentEditable === "false")) n = n.lastChild;
  return n;
}

/** 畫面上的段落整理成要寫回的樣子：原本的段落照編號，複製出來（Enter）或新加的是新段落。 */
export function editorBlocks(editor: HTMLElement): DocBlock[] {
  const out: DocBlock[] = [];
  const seen = new Set<number>();
  let last = 0;
  const push = (el: Node, cell: number | undefined) => {
    const i = el instanceof HTMLElement && el.dataset.i !== undefined ? Number(el.dataset.i) : null;
    const text = blockText(el);
    if (i !== null && !seen.has(i)) {
      seen.add(i);
      last = i;
      out.push({ index: i, from: i, text, cell });
    } else out.push({ index: null, from: i ?? last, text, cell });
  };
  const walk = (node: HTMLElement, cell: number | undefined) => {
    let loose = "";
    const flush = () => {
      if (!loose) return;
      const span = document.createElement("span");
      span.textContent = loose;
      push(span, cell);
      loose = "";
    };
    for (const child of [...node.childNodes]) {
      if (child.nodeType === Node.TEXT_NODE) {
        loose += child.textContent ?? "";
        continue;
      }
      if (!(child instanceof HTMLElement)) continue;
      if (child.contentEditable === "false") continue;
      if (child.tagName === "TABLE") {
        flush();
        for (const td of child.querySelectorAll<HTMLElement>("td")) walk(td, td.dataset.cell !== undefined ? Number(td.dataset.cell) : cell);
      } else if (child.dataset.cell !== undefined || child.tagName === "SECTION") {
        // 簡報：每張投影片、每個文字方塊。
        flush();
        walk(child, child.dataset.cell !== undefined ? Number(child.dataset.cell) : cell);
      } else if (child.tagName === "P" || child.tagName === "DIV") {
        flush();
        push(child, cell);
      } else loose += blockText(child);
    }
    flush();
  };
  walk(editor, undefined);
  return out;
}

/** 寫回檔案、讀讀看寫出來的檔案（讀不到就丟出錯誤）。 */
interface Writer {
  write(data: ArrayBuffer, blocks: DocBlock[]): Promise<Uint8Array>;
  check(data: Uint8Array): Promise<unknown>;
}

const writer = async (format: DocEditHost["format"]): Promise<Writer> => {
  if (format === "powerpoint") {
    const m = await import("../pptx-edit.ts");
    return { write: m.writeSlideBlocks, check: m.readSlides };
  }
  const m = await import("../docx-edit.ts");
  return { write: m.writeDocBlocks, check: m.readDocBody };
};

export function setupDocEdit(host: DocEditHost): void {
  const { view, tools, state } = host;
  const slides = host.format === "powerpoint";
  const loading = writer(host.format);
  const build = async (data: ArrayBuffer) => (slides ? (await import("./slide-edit.ts")).buildSlideEditor(data) : buildEditor(data));
  loading.catch(reportError);
  const editButton = document.createElement("button");
  editButton.type = "button";
  editButton.className = "btn btn-small doc-edit-start";
  editButton.append(icon("pencil"), document.createTextNode(t("修改文字")));
  editButton.title = slides ? t("在這裡直接修改投影片的文字（格式、圖片原樣保留）") : t("在這裡直接修改文件的文字（格式、圖片原樣保留）");
  const save = document.createElement("button");
  save.type = "button";
  save.className = "btn btn-small sheet-save doc-save";
  save.title = t("把修改存回檔案（Ctrl+S）");
  const done = document.createElement("button");
  done.type = "button";
  done.className = "btn btn-small doc-edit-done";
  done.append(icon("check"), document.createTextNode(t("完成")));
  done.title = t("回到一般的檢視");
  tools.append(editButton, save, done);
  tools.hidden = false;

  const update = () => {
    const editing = !!state.editor;
    editButton.hidden = editing;
    save.hidden = done.hidden = !editing;
    save.disabled = !state.dirty;
    save.classList.toggle("sheet-dirty", !!state.dirty);
    save.replaceChildren(icon("save"), document.createTextNode(t("儲存")));
    unsavedChanged();
  };

  const attach = (editor: HTMLElement) => {
    view.hidden = true;
    view.after(editor);
    update();
  };

  /** 開始修改：切到內建檢視（正在用 Office 預覽時）、畫出可以打字的內容。 */
  editButton.addEventListener("click", () =>
    void (async () => {
      const article = view.closest(".office-view");
      if (article?.classList.contains("office-previewing")) tools.querySelector<HTMLButtonElement>(".office-preview-toggle")?.click();
      const editor = await build(state.base);
      wire(editor);
      state.editor = editor;
      state.dirty = false;
      attach(editor);
      // 簡報是一個個文字方塊各自打字：游標放在第一個方塊。
      (editor.isContentEditable ? editor : editor.querySelector<HTMLElement>('[contenteditable="true"]:not([hidden])'))?.focus();
    })().catch(reportError),
  );

  /** 打字、貼上、快速鍵。 */
  function wire(editor: HTMLElement): void {
    editor.addEventListener("input", () => {
      if (!state.dirty) {
        state.dirty = true;
        update();
      }
    });
    // 貼上一律是純文字（不帶網頁、Word 的格式）。
    editor.addEventListener("paste", (e) => {
      e.preventDefault();
      const text = (e.clipboardData?.getData("text/plain") ?? "").replace(/\r\n?/g, "\n");
      if (text) document.execCommand("insertText", false, text);
    });
    editor.addEventListener("drop", (e) => e.preventDefault());
    editor.addEventListener("keydown", (e) => {
      const mod = e.ctrlKey || e.metaKey;
      // 格式（粗體、斜體、底線）不能在這裡改。
      if (mod && !e.altKey && /^[biu]$/i.test(e.key)) e.preventDefault();
      if (mod && !e.altKey && e.key.toLowerCase() === "s") {
        e.preventDefault();
        e.stopPropagation();
        void saveNow().catch(reportError);
      }
    });
    editor.addEventListener(SHEET_SAVE_EVENT, () => void saveNow().catch(reportError));
  }

  save.addEventListener("click", () => void saveNow().catch(reportError));
  done.addEventListener("click", () => void finish().catch(reportError));

  /** 回到一般的檢視；還沒存時先問。 */
  async function finish(): Promise<void> {
    if (state.dirty && !(await confirmLeave())) return;
    state.editor?.remove();
    state.editor = undefined;
    state.dirty = false;
    view.hidden = false;
    if (state.saved) {
      state.saved = false;
      await host.rerender(state.base);
    }
    update();
  }

  async function confirmLeave(): Promise<boolean> {
    const choice = await choose(t("儲存「{name}」的變更？", { name: host.name }), t("有還沒存的修改，不存的話這些修改會不見。"), [
      { id: "save", label: t("儲存"), primary: true },
      { id: "discard", label: t("不儲存"), danger: true },
      { id: "cancel", label: t("取消") },
    ]);
    if (choice === "save") return saveNow();
    if (choice === "discard") {
      state.dirty = false;
      return true;
    }
    return false;
  }

  /** 存回檔案；存好（或沒有要存的）時回傳 true。 */
  async function saveNow(): Promise<boolean> {
    const editor = state.editor;
    if (!editor || !state.dirty) return true;
    const { write, check } = await loading;
    const bytes = await write(state.base, editorBlocks(editor));
    // 寫出來的檔案先讀讀看，讀不到就不存（不要弄壞使用者的檔案）。
    await check(bytes);
    if (!(await host.saver.save(bytes, state))) return false;
    state.base = bytes.slice().buffer;
    state.saved = true;
    // 段落的編號跟著新的檔案：重畫可以打字的內容（捲動位置不變）。
    const scroll = editor.parentElement?.scrollTop ?? 0;
    const next = await build(state.base);
    wire(next);
    editor.replaceWith(next);
    state.editor = next;
    state.dirty = false;
    if (next.parentElement) next.parentElement.scrollTop = scroll;
    update();
    announce(t("已存檔：{name}", { name: host.name }));
    return true;
  }

  guardItemClose(host.key, {
    dirty: () => !!state.dirty,
    confirm: confirmLeave,
  });

  // 切到別的分頁再回來：接回正在修改的內容。
  if (state.editor) attach(state.editor);
  else update();
}
