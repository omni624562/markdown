/**
 * 在 oMarker 的分頁裡唯讀檢視 Office 文件（Word .docx、Excel .xlsx、PowerPoint .pptx）與 Outlook 郵件（.msg）：原生端只讀出檔案內容（`read_office`，
 * 只限工作區、開過的檔案與下載的附件），在這裡轉成 HTML，經過白名單（office-html.ts）再顯示。
 * 標頭上有「用預設的程式開啟」；Word 另外可以「轉成 Markdown 編輯」（開成新分頁，存檔時再選位置），
 * Excel 每個工作表一個頁籤，可以複製表格或轉成 Markdown 表格。
 */
import { desktop } from "../desktop.ts";
import { t } from "../i18n.ts";
import { type OfficeKind, isImageName, isPdfName, isViewerDoc, officeKind } from "../kinds.ts";
import type { MailAttachment } from "../mail-read.ts";
import { cleanOfficeHtml } from "../office-html.ts";
import type { Sheet } from "../office-read.ts";
import { basename, folderLabel } from "../paths.ts";
import { fileLink } from "../file-link.ts";
import { fileSize } from "../attachments.ts";
import { bytesToBase64 } from "../files.ts";
import { icon } from "../ui/icons.ts";
import { setupMenu } from "../ui/menu.ts";
import { announce, copied } from "../ui/toast.ts";
import { app } from "./context.ts";
import { SHEET_ZOOM_EVENT, nextZoom } from "./sheet-zoom.ts";
import type { DocEditState } from "./doc-edit.ts";
import { type SheetEditState, type SheetSaver, cellAtPoint, fileSaver, newEditState, setupSheetEdit } from "./sheet-edit.ts";
import { SHEET_ZOOMS } from "../settings.ts";
import { setupSheetFilter } from "./sheet-filter.ts";
import { setupSheetHScroll } from "./sheet-hscroll.ts";
import { setupSheetFind } from "./sheet-find.ts";
import { reportError } from "./git-actions.ts";
import { insertAtCursor } from "./image-paste.ts";
import { viewedFile } from "../item-tabs.ts";
import { isZipName } from "../zip-list.ts";
import { openItem } from "./item-tabs.ts";
import { issueView } from "./wiki-edit.ts";

export interface OfficeOptions {
  /** 標頭上的位置（預設是檔案在專案裡的資料夾）。 */
  label?: string;
  /** 「用預設的程式開啟」（預設交給原生端開啟這個路徑；附件改成重新下載後開啟）。 */
  openExternally?(): Promise<void>;
  /** 可以插入相對路徑的連結（本機檔案）；附件沒有可以連的路徑。 */
  linkable?: boolean;
  /**
   * 實際讀取的本機路徑：大檔案先複製到暫存資料夾的那一份（見 app/big-file.ts）。
   * 分頁的 key、標頭上的位置、連結、「用預設的程式開啟」仍然用原本的路徑。
   */
  local?: string;
  /**
   * 壓縮檔裡的檔案（app/zip-view.ts）：只在 oMarker 裡看，不交給預設的程式。「用預設的程式開啟」換成
   * 「另存到電腦…」（`saveAs`；沒給時不顯示按鈕）。
   */
  contained?: { saveAs?(): Promise<void> };
  /** Azure DevOps 的附件（工作項目、儲存庫裡的）：內容只有允許讀 Azure DevOps 的地端模型可以問，不送給 Claude。 */
  ado?: boolean;
  /** 可以在內建檢視裡修改並存回（目前開啟的資料夾裡的 Excel、Word 檔，見 app/sheet-edit.ts、app/doc-edit.ts）。 */
  editable?: boolean;
  /** 改好的 Excel、Word 存到別的地方（例如工作項目的附件：上傳後換掉原本的附件）；有給時一樣可以修改。 */
  saveSheet?: SheetSaver;
}

const NAMES: Record<OfficeKind, string> = { word: "Word", excel: "Excel", powerpoint: "PowerPoint", mail: "Outlook" };
const ICONS: Record<OfficeKind, string> = { word: "file-text", excel: "file-spreadsheet", powerpoint: "presentation", mail: "mail" };


/** 讀好的內容：Word 是 mammoth 轉出的 HTML，Excel 是工作表，PowerPoint 是投影片的 HTML（都還沒經過白名單）。 */
type Content =
  | { kind: "word"; html: string; data: ArrayBuffer; edit?: DocEditState }
  | {
      kind: "excel";
      sheets: Sheet[];
      table(sheet: Sheet, fill?: { width: number; height: number }): HTMLTableElement;
      limit: { rows: number; cols: number };
      /** 讀到的檔案內容（存回時從這一份改）與編輯的狀態。 */
      data: ArrayBuffer;
      edit?: SheetEditState;
    }
  | { kind: "powerpoint"; html: string }
  | { kind: "mail"; subject: string; text: string; html: string; attachments: MailAttachment[] };

/** 讀好的內容（同一個分頁切換回來時不必重讀、重轉）；從檔案面板重新開啟時重讀。 */
const rendered = new Map<string, Promise<Content>>();

function whereLabel(path: string): string {
  return folderLabel(path, app.workspaceRoot);
}

/** 讀檔並轉成要顯示的內容。 */
async function render(kind: OfficeKind, data: ArrayBuffer): Promise<Content> {
  if (kind === "word") {
    const { docxToHtml } = await import("../docx-import.ts");
    const out = await docxToHtml(data, async (bytes, type) => `data:${type};base64,${bytesToBase64(bytes)}`);
    if (out.html) return { kind, html: out.html, data };
    const empty = document.createElement("p");
    empty.textContent = t("這份文件沒有內容。");
    return { kind, html: empty.outerHTML, data };
  }
  if (kind === "mail") {
    // 郵件的讀取（msgreader）用到才載入。
    const { readMsg } = await import("../mail-read.ts");
    return { kind, ...readMsg(data) };
  }
  // Excel、PowerPoint 的讀取（含 JSZip）用到才載入。
  const { readXlsx, readPptx, sheetTable, MAX_ROWS, MAX_COLS } = await import("../office-read.ts");
  if (kind === "excel") return { kind, sheets: await readXlsx(data), table: sheetTable, limit: { rows: MAX_ROWS, cols: MAX_COLS }, data };
  const slides = await readPptx(data);
  return { kind, html: slides.map((s) => s.outerHTML).join("") };
}

const IMAGE_TYPES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", bmp: "image/bmp" };

const extOf = (name: string) => name.slice(name.lastIndexOf(".") + 1).toLowerCase();
/** 這麼大以內的圖片附件一開始就準備好（縮圖馬上看得到）；更大的換到那一張才讀。 */
const EAGER_IMAGE_BYTES = 2 * 1024 * 1024;

/**
 * 點郵件裡的附件：圖片放大檢視（同一封郵件的圖片附件是一組，可以換上一張、下一張）；
 * PDF、Office 文件、郵件存到暫存資料夾後開成檢視分頁。
 */
async function openMailAttachment(a: MailAttachment, mail: string, all: readonly MailAttachment[] = [a], contained = false, from = mail): Promise<void> {
  const d = desktop;
  if (!d) return;
  // ZIP：開一個分頁列出裡面的檔案。
  if (isZipName(a.name)) {
    const { showDataZip } = await import("./zip-view.ts");
    // `from` 是這封郵件的分頁（含路徑）：不同郵件裡同名的附件不會混在一起。
    showDataZip(`${from}:${a.name}:${a.size ?? 0}`, a.name, mail, () => bytesToBase64(a.content()));
    return;
  }
  if (IMAGE_TYPES[extOf(a.name)]) {
    const { openGallery } = await import("../ui/lightbox.ts");
    const images = all.filter((x) => IMAGE_TYPES[extOf(x.name)]);
    const url = (x: MailAttachment) => `data:${IMAGE_TYPES[extOf(x.name)]};base64,${bytesToBase64(x.content())}`;
    openGallery(
      images.map((x) => ({ name: x.name, src: x === a || (x.size || 0) <= EAGER_IMAGE_BYTES ? url(x) : () => Promise.resolve(url(x)) })),
      Math.max(0, images.indexOf(a)),
    );
    return;
  }
  const data = bytesToBase64(a.content());
  // 這封郵件是從壓縮檔裡開的：它的附件一樣只在 oMarker 裡看（放在壓縮檔的暫存資料夾，原生端不會交給預設的程式）。
  const path = await d.viewTempFile(a.name, data, contained);
  const opts = { label: t("「{name}」的附件", { name: mail }), linkable: false, openExternally: () => d.openWithDefault(path), contained: contained ? {} : undefined, ado: isAdoOffice(from) };
  await (isPdfName(a.name) ? (await import("./pdf-view.ts")).showPdf(path, opts) : showOffice(path, opts));
}

/**
 * 檢視分頁裡的文字（key 是分頁的 key）：助理讀正在看的 Office 文件、郵件時用。
 * 只記本機專案裡的檔案；Azure DevOps 的附件另外記在 `adoText`，不會混在一起。
 */
const viewedText = new Map<string, Viewed>();
/** Azure DevOps 附件的分頁：讀好的內容，還沒讀好時是 null。 */
const adoText = new Map<string, Viewed | null>();

/** 分頁的內容；`text` 是換好的文字，在檢視裡改過內容就清掉（`textChanged`），下次要用時照現在的內容重算。 */
interface Viewed {
  name: string;
  content: Content;
  text?: string;
}

function readViewed(v: Viewed | null | undefined): { name: string; text: string } | null {
  return v ? { name: v.name, text: (v.text ??= plainText(v.content)) } : null;
}

/** 在檢視裡改了內容（Excel 的格子、Word 的文字，還沒存的也算）：助理下次讀到的是新的內容。 */
function textChanged(key: string): void {
  for (const v of [viewedText.get(key), adoText.get(key)]) if (v) v.text = undefined;
}

/** 分頁 `key` 是 Azure DevOps 的 Office 附件、郵件（包括郵件裡再打開的附件）嗎。 */
export function isAdoOffice(key: string): boolean {
  return adoText.has(key);
}

/** Azure DevOps 附件的文字；還沒讀好時是 null。呼叫的人要先確認目前的模型可以讀 Azure DevOps 的內容。 */
export function adoOfficeText(key: string): { name: string; text: string } | null {
  return readViewed(adoText.get(key));
}

/** 分頁 `key` 顯示的 Office 文件、郵件的文字；不是這種分頁、還沒讀好或不是本機專案的檔案時回傳 null。 */
export function officeText(key: string | null): { name: string; text: string } | null {
  return key ? readViewed(viewedText.get(key)) : null;
}

/**
 * 專案裡 Word 文件的文字，不開分頁（助理比較兩份文件時用）：已經開著的分頁直接用讀好的，否則讀檔、照檢視時的方式轉成文字。
 * 呼叫的人要先確認檔案在允許 AI 的專案資料夾裡。
 */
export async function wordText(path: string): Promise<string> {
  const shown = officeText(`office:${path}`);
  if (shown) return shown.text;
  if (!desktop || officeKind(path) !== "word") throw new Error(t("無法讀取「{name}」", { name: basename(path) }));
  return plainText(await render("word", await desktop.readOffice(path)));
}

/** 讀好的內容換成純文字（Excel 每個工作表一段，儲存格用 Tab 分開）。 */
function plainText(content: Content): string {
  if (content.kind === "excel") return content.sheets.map((s) => `[${s.name}]\n${sheetTsv(s)}`).join("\n\n");
  const box = document.createElement("div");
  // 正在修改的 Word 文件：用編輯區裡現在的文字。
  const editor = content.kind === "word" ? content.edit?.editor : undefined;
  box.append(...(editor ? editor.cloneNode(true).childNodes : [cleanOfficeHtml(content.html)]));
  // 表格：一列一行、儲存格用 Tab 分開（格子裡的段落接成一行）。
  for (const el of box.querySelectorAll("td, th")) el.textContent = `${(el.textContent ?? "").trim().replace(/\s*\n\s*/g, " ")}\t`;
  for (const el of box.querySelectorAll("p, h1, h2, h3, h4, h5, h6, li, tr, dt, dd, br, section")) el.append("\n");
  const text = (box.textContent ?? "").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  return content.kind === "mail" && content.attachments.length ? `${text}\n\n${content.attachments.map((a) => a.name).join("\n")}` : text;
}

/**
 * 畫出讀好的內容。`preview`：Excel 檔的實際路徑，可以用 Office 預覽時表格換成預覽（見 office-preview.ts）。
 */
function show(content: Content, box: HTMLElement, name: string, contained = false, key = name, preview?: string, saveTo?: SheetSaver): void {
  if (content.kind === "mail") {
    box.replaceChildren(cleanOfficeHtml(content.html));
    if (content.attachments.length) {
      const list = document.createElement("ul");
      list.className = "office-mail-attachments";
      for (const a of content.attachments) {
        const li = document.createElement("li");
        const text = a.size ? t("{name}（{size}）", { name: a.name, size: fileSize(a.size) }) : a.name;
        // 圖片、PDF、Office 文件、郵件、ZIP 可以直接點開；其他類型要用預設的程式開啟郵件才能取出。
        if (isImageName(a.name) || isViewerDoc(a.name) || isZipName(a.name)) {
          const b = document.createElement("button");
          b.type = "button";
          b.className = "office-mail-open";
          b.title = t("開啟「{name}」", { name: a.name });
          b.append(icon("paperclip"), document.createTextNode(text));
          b.addEventListener("click", () => void openMailAttachment(a, name, content.attachments, contained, key).catch(reportError));
          li.append(b);
        } else {
          li.title = t("這種附件要用預設的程式開啟郵件才能取出");
          li.append(icon("paperclip"), document.createTextNode(text));
        }
        list.append(li);
      }
      const title = Object.assign(document.createElement("h3"), { textContent: t("附件（{n}）", { n: content.attachments.length }) });
      box.append(title, list);
    }
    return;
  }
  if (content.kind !== "excel") {
    box.replaceChildren(cleanOfficeHtml(content.html));
    if (preview) {
      // Word、PowerPoint：轉出來的內容放進一層，可以用 Office 預覽時整層換成預覽；切換按鈕放在上面的工具列。
      const doc = document.createElement("div");
      doc.className = "office-doc";
      doc.append(...box.childNodes);
      const tools = document.createElement("div");
      tools.className = "office-sheet-tools office-preview-tools";
      tools.hidden = true;
      box.replaceChildren(tools, doc);
      void offerPreview(preview, tools, [doc], doc).catch(reportError);
    }
    // Word：可以修改文字並存回（目前開啟的資料夾裡的檔案、工作項目的附件）。
    if (content.kind === "word" && saveTo) {
      let doc = box.querySelector<HTMLElement>(".office-doc");
      let tools = box.querySelector<HTMLElement>(".office-sheet-tools");
      if (!doc || !tools) {
        doc = document.createElement("div");
        doc.className = "office-doc";
        doc.append(...box.childNodes);
        tools = document.createElement("div");
        tools.className = "office-sheet-tools office-preview-tools";
        box.replaceChildren(tools, doc);
      }
      content.edit ??= { base: content.data };
      const view = doc;
      void import("./doc-edit.ts")
        .then(({ setupDocEdit }) =>
          setupDocEdit({
            view,
            tools: tools!,
            state: content.edit!,
            saver: saveTo,
            key,
            name,
            changed: () => textChanged(key),
            rerender: async (data) => {
              const fresh = await render("word", data);
              if (fresh.kind !== "word") return;
              content.html = fresh.html;
              content.data = data;
              view.replaceChildren(cleanOfficeHtml(fresh.html));
            },
          }),
        )
        .catch(reportError);
    }
    return;
  }
  const sheets = content.sheets;
  if (!sheets.length) {
    box.replaceChildren(Object.assign(document.createElement("p"), { textContent: t("這份活頁簿沒有可以顯示的工作表。") }));
    return;
  }
  const tabs = document.createElement("div");
  tabs.className = "office-sheet-tabs";
  tabs.setAttribute("role", "tablist");
  const view = document.createElement("div");
  view.className = "office-sheet";
  // 工作表太大、沒有全部畫出來時的提示：放在最下面那一列的右邊（和 Excel 的狀態列一樣），不擋在表格上面；滑過看怎麼看完整內容。
  const limitNote = document.createElement("span");
  limitNote.className = "office-sheet-limit";
  limitNote.hidden = true;
  /** 調整過的凍結窗格（工作表的索引 → 凍結幾列、幾欄）。 */
  const frozenBy = new Map<number, { rows: number; cols: number }>();
  /** 調整過的欄寬、列高（工作表的索引 → 像素；只影響畫面，不改檔案）。 */
  const sizesBy = new Map<number, { cols: (number | undefined)[]; rows: (number | undefined)[] }>();
  /** 點選的儲存格（「凍結窗格」從這一格的上方與左邊凍結）。 */
  let picked: { row: number; col: number } | null = null;
  /** 每次畫好工作表之後要做的（篩選、尋找的標示）。 */
  const drawn: (() => void)[] = [];
  const select = (i: number) => {
    for (const [j, b] of [...tabs.children].entries()) b.setAttribute("aria-selected", String(i === j));
    // 選到的頁籤捲到看得到的地方（工作表很多、名稱很長時）。
    (tabs.children[i] as HTMLElement | undefined)?.scrollIntoView({ block: "nearest", inline: "nearest" });
    const sheet = sheets[i];
    const cut = contained ? t("只顯示前 {rows} 列、{cols} 欄；完整內容請另存到電腦再開啟。", content.limit) : t("只顯示前 {rows} 列、{cols} 欄；完整內容請用預設的程式開啟。", content.limit);
    limitNote.hidden = !sheet.truncated;
    limitNote.textContent = t("只顯示前 {rows} 列、{cols} 欄", content.limit);
    limitNote.title = cut;
    // 和 Excel 一樣：內容不夠填滿時，後面畫空白的格子補滿看得到的範圍。
    // 縮放時補滿的範圍也跟著變（縮小時要多畫幾欄、幾列）。
    const scale = app.settings.value.sheetZoom / 100;
    const fill = { width: view.clientWidth / scale, height: view.clientHeight / scale };
    // 使用者在這裡調整過凍結窗格時照調整的畫（只影響畫面，不改檔案）。
    const frozen = frozenBy.get(i);
    const sizes = sizesBy.get(i);
    const shown = { ...sheet, frozen: frozen ?? sheet.frozen, colPixels: sizes?.cols, rowPixels: sizes?.rows };
    view.replaceChildren(sheet.rows.length ? content.table(shown, fill) : Object.assign(document.createElement("p"), { textContent: t("這個工作表是空的。") }));
    picked = null;
    addResizeHandles(view);
    resetSizes.hidden = !sizes;
    applyZoom();
    // 篩選、尋找的標示（畫好表格後再套上）。
    for (const fn of drawn) fn();
    view.scrollTo(0, 0);
    requestAnimationFrame(() => {
      markClipped(view);
      freezePanes(view);
    });
  };
  sheets.forEach((sheet, i) => {
    const b = document.createElement("button");
    b.type = "button";
    b.setAttribute("role", "tab");
    b.textContent = sheet.name;
    b.title = sheet.name;
    // 頁籤的顏色（和 Excel 一樣：下緣一條顏色，沒選到的頁籤整個淡淡的底色）。
    if (sheet.tabColor) {
      b.classList.add("tab-colored");
      b.style.setProperty("--tab-color", sheet.tabColor);
    }
    b.addEventListener("click", () => select(i));
    tabs.append(b);
  });
  // 頁籤列（和 Excel 一樣）：左邊是捲動頁籤的 ◀ ▶、列出所有工作表的按鈕；頁籤太多時用按鈕或滾輪捲動，不顯示捲軸。
  const bar = document.createElement("div");
  bar.className = "office-sheet-bar";
  const nav = document.createElement("div");
  nav.className = "office-sheet-nav";
  const scrollTabs = (direction: -1 | 1) => tabs.scrollBy({ left: direction * Math.max(120, tabs.clientWidth * 0.6), behavior: "smooth" });
  const prev = barButton("chevron-left", "", "office-sheet-prev", async () => scrollTabs(-1));
  const next = barButton("chevron-right", "", "office-sheet-next", async () => scrollTabs(1));
  prev.setAttribute("aria-label", t("上一個工作表頁籤"));
  next.setAttribute("aria-label", t("下一個工作表頁籤"));
  prev.title = t("上一個工作表頁籤");
  next.title = t("下一個工作表頁籤");
  const list = barButton("list-ordered", "", "office-sheet-list", async () => {});
  list.id = `sheet-list-${Math.random().toString(36).slice(2)}`;
  list.setAttribute("aria-label", t("所有工作表…"));
  list.title = t("所有工作表…");
  setupMenu(list, null, () => sheets.map((sheet, i) => ({ label: sheet.name, checked: () => sheet === current(), run: () => select(i) })));
  nav.append(prev, next, list);
  bar.append(nav, tabs);
  setupSheetHScroll(view, bar);
  bar.append(limitNote);
  const updateNav = () => {
    const overflow = tabs.scrollWidth > tabs.clientWidth + 1;
    bar.classList.toggle("overflow", overflow);
    prev.disabled = tabs.scrollLeft <= 0;
    next.disabled = tabs.scrollLeft + tabs.clientWidth >= tabs.scrollWidth - 1;
  };
  tabs.addEventListener("scroll", updateNav, { passive: true });
  new ResizeObserver(updateNav).observe(tabs);
  tabs.addEventListener(
    "wheel",
    (e) => {
      if (tabs.scrollWidth <= tabs.clientWidth || e.ctrlKey) return;
      e.preventDefault();
      tabs.scrollLeft += Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    },
    { passive: false },
  );
  const current = () => sheets[Math.max(0, [...tabs.children].findIndex((b) => b.getAttribute("aria-selected") === "true"))];
  const tools = document.createElement("div");
  tools.className = "office-sheet-tools";
  tools.append(
    barButton("copy", t("複製表格"), "office-sheet-copy", async () => {
      await navigator.clipboard.writeText(sheetTsv(current()));
      copied();
    }),
    barButton("table", t("轉成 Markdown 表格"), "office-sheet-markdown", async () => {
      const sheet = current();
      app.openDocument(`${name.replace(/\.xlsx$/i, "")}-${sheet.name}.md`, sheetMarkdown(sheet), null, { kind: "markdown", fromFile: false });
    }),
  );
  // 凍結窗格（和 Excel「檢視 → 凍結窗格」一樣）：點一下儲存格，再選「凍結窗格」，那一格上方的列、左邊的欄捲動時固定。
  const freezeButton = barButton("snowflake", t("凍結窗格"), "sheet-freeze", async () => {});
  freezeButton.id = `sheet-freeze-${Math.random().toString(36).slice(2)}`;
  const index = () => Math.max(0, sheets.indexOf(current()));
  const frozenNow = () => frozenBy.get(index()) ?? current().frozen;
  /** 重畫目前的工作表，捲動位置與點選的儲存格不變。 */
  const redraw = () => {
    const at = { x: view.scrollLeft, y: view.scrollTop };
    const keep = picked;
    select(index());
    view.scrollTo(at.x, at.y);
    if (keep) pick(keep.row, keep.col);
  };
  const refreeze = (frozen: { rows: number; cols: number }) => {
    const i = index();
    const same = current().frozen;
    if (frozen.rows === same.rows && frozen.cols === same.cols) frozenBy.delete(i);
    else frozenBy.set(i, frozen);
    redraw();
  };
  setupMenu(freezeButton, null, () => [
    {
      label: picked ? t("凍結窗格（{cell} 的上方與左邊）", { cell: `${columnLetters(picked.col)}${picked.row + 1}` }) : t("凍結窗格（先點一下儲存格）"),
      icon: "snowflake",
      run: () => {
        if (!picked) return announce(t("先點一下儲存格：那一格上方的列、左邊的欄會固定"));
        refreeze({ rows: picked.row, cols: picked.col });
      },
    },
    { label: t("凍結首列"), icon: "panel-top", run: () => refreeze({ rows: 1, cols: 0 }) },
    { label: t("凍結首欄"), icon: "panel-left", run: () => refreeze({ rows: 0, cols: 1 }) },
    { label: t("取消凍結窗格"), icon: "x", when: () => frozenNow().rows + frozenNow().cols > 0, run: () => refreeze({ rows: 0, cols: 0 }) },
  ]);
  tools.append(freezeButton);
  // 調整欄寬、列高（和 Excel 一樣）：拖曳欄的字母右邊、列號下面的邊界；按兩下自動調整。只影響畫面，不改檔案。
  const resize = (kind: "cols" | "rows", n: number, size: number | undefined) => {
    const i = index();
    const sizes = sizesBy.get(i) ?? { cols: [], rows: [] };
    const table = view.querySelector<HTMLTableElement>("table.sheet-grid");
    if (kind === "cols" && table && !table.classList.contains("sized")) {
      // 檔案沒記欄寬（照內容自動排）：先記下每一欄現在的寬度，其他欄才不會跟著變。
      const z = Number(table.style.zoom) || 1;
      [...(table.tHead?.rows[0]?.cells ?? [])].slice(1).forEach((th, c) => (sizes.cols[c] ??= Math.round(th.getBoundingClientRect().width / z)));
    }
    sizes[kind][n] = size;
    sizesBy.set(i, sizes);
    redraw();
  };
  const resetSizes = barButton("rotate-ccw", t("還原欄寬與列高"), "sheet-resize-reset", async () => {
    sizesBy.delete(index());
    redraw();
  });
  resetSizes.hidden = true;
  tools.append(resetSizes);
  /** 上一次按下邊界（判斷按兩下：真的滑鼠兩下之間常會移動一點，不能靠 dblclick 事件）。 */
  let lastPress = { key: "", at: 0, x: 0, y: 0 };
  view.addEventListener("pointerdown", (e) => {
    const handle = (e.target as Element).closest?.<HTMLElement>(".sheet-resize-col, .sheet-resize-row");
    if (!handle || e.button !== 0) return;
    e.preventDefault();
    const table = view.querySelector<HTMLTableElement>("table.sheet-grid");
    if (!table) return;
    const z = Number(table.style.zoom) || 1;
    const col = handle.classList.contains("sheet-resize-col");
    const cell = handle.parentElement!;
    const n = col ? [...cell.parentElement!.children].indexOf(cell) - 1 : [...cell.parentElement!.parentElement!.children].indexOf(cell.parentElement!);
    // 按兩下：自動調整（欄寬配合最寬的內容；列高照內容，不照檔案記的列高）。
    const key = `${col ? "c" : "r"}${n}`;
    const again = lastPress.key === key && e.timeStamp - lastPress.at < 500 && Math.abs(e.clientX - lastPress.x) <= 6 && Math.abs(e.clientY - lastPress.y) <= 6;
    lastPress = again ? { key: "", at: 0, x: 0, y: 0 } : { key, at: e.timeStamp, x: e.clientX, y: e.clientY };
    if (again) {
      if (col) resize("cols", n, fitWidth(view, n) ?? current().defaultWidth);
      else resize("rows", n, 0);
      return;
    }
    const rect = cell.getBoundingClientRect();
    const area = view.getBoundingClientRect();
    const edge = col ? rect.left : rect.top;
    const start = Math.round((col ? rect.width : rect.height) / z);
    // 照按下時的位置算移動了多少（按在邊界的哪一點都一樣）。
    const from = col ? e.clientX : e.clientY;
    let size = start;
    // 拖曳時畫一條虛線、顯示大小，放開才重畫（和 Excel 一樣）。
    const guide = document.createElement("div");
    guide.className = `sheet-resize-guide ${col ? "col" : "row"}`;
    const tip = document.createElement("div");
    tip.className = "sheet-resize-tip";
    view.append(guide, tip);
    const place = (x: number, y: number) => {
      size = Math.round(Math.min(col ? 1000 : 600, Math.max(col ? 8 : 12, start + ((col ? x : y) - from) / z)));
      const at = edge + size * z;
      Object.assign(guide.style, col ? { left: `${at}px`, top: `${area.top}px`, height: `${area.height}px` } : { top: `${at}px`, left: `${area.left}px`, width: `${area.width}px` });
      tip.textContent = col ? t("寬度：{n} 像素", { n: size }) : t("高度：{n} 像素", { n: size });
      tip.style.left = `${Math.min(x + 12, window.innerWidth - tip.offsetWidth - 4)}px`;
      tip.style.top = `${Math.min(y + 16, window.innerHeight - tip.offsetHeight - 4)}px`;
    };
    place(e.clientX, e.clientY);
    handle.setPointerCapture(e.pointerId);
    const move = (m: PointerEvent) => place(m.clientX, m.clientY);
    const end = (u: PointerEvent) => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", end);
      handle.removeEventListener("pointercancel", end);
      guide.remove();
      tip.remove();
      // 移動不到 3 像素不算拖曳（按一下、按兩下時手會動一點）。
      if (u.type === "pointerup" && size !== start && Math.abs((col ? u.clientX : u.clientY) - from) >= 3) resize(col ? "cols" : "rows", n, size);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", end);
    handle.addEventListener("pointercancel", end);
  });
  // 點一下儲存格：標出來（凍結窗格的位置）。
  function pick(row: number, col: number): void {
    for (const old of view.querySelectorAll(".sheet-selected")) old.classList.remove("sheet-selected");
    const tr = view.querySelectorAll<HTMLTableRowElement>("table.sheet-grid tbody tr")[row];
    const td = tr?.querySelector<HTMLElement>(`td[data-c="${col}"]`);
    if (!td) return;
    td.classList.add("sheet-selected");
    picked = { row, col };
    afterPick?.();
  }
  /** 選到的格子換了之後（可以編輯時，輸入框跟著移過去）。 */
  let afterPick: (() => void) | null = null;
  view.addEventListener("click", (e) => {
    const td = cellAtPoint(e);
    if (!td || (td.contains(e.target as Node) && (e.target as Element).closest("a.sheet-link, .sheet-comment, .sheet-editor, .sheet-list-btn"))) return;
    const tr = td.parentElement as HTMLTableRowElement;
    pick([...tr.parentElement!.children].indexOf(tr), Number(td.dataset.c));
  });
  // 縮放（和 Excel 右下角一樣）：−、目前的百分比（按一下回到 100%）、＋；Ctrl+滾輪、Ctrl+=、Ctrl+-、Ctrl+0 也可以。
  const zoom = document.createElement("div");
  zoom.className = "sheet-zoom";
  const zoomOut = barButton("zoom-out", "", "sheet-zoom-out", async () => setZoom(-1));
  const zoomLevel = document.createElement("button");
  zoomLevel.type = "button";
  zoomLevel.className = "btn btn-small sheet-zoom-level";
  zoomLevel.addEventListener("click", () => setZoom(0));
  const zoomIn = barButton("zoom-in", "", "sheet-zoom-in", async () => setZoom(1));
  zoomOut.setAttribute("aria-label", t("縮小表格"));
  zoomIn.setAttribute("aria-label", t("放大表格"));
  zoomOut.title = t("縮小表格（Ctrl+-）");
  zoomIn.title = t("放大表格（Ctrl+=）");
  zoomLevel.title = t("恢復 100%（Ctrl+0）");
  zoom.append(zoomOut, zoomLevel, zoomIn);
  tools.append(zoom);
  function applyZoom(): void {
    const z = app.settings.value.sheetZoom;
    const table = view.querySelector<HTMLElement>("table.sheet-grid");
    if (table) table.style.zoom = String(z / 100);
    zoomLevel.replaceChildren(document.createTextNode(`${z}%`));
    zoomOut.disabled = z <= SHEET_ZOOMS[0];
    zoomIn.disabled = z >= SHEET_ZOOMS[SHEET_ZOOMS.length - 1];
  }
  function setZoom(step: -1 | 0 | 1): void {
    const z = nextZoom(app.settings.value.sheetZoom, step);
    if (z === app.settings.value.sheetZoom) return;
    // 保持畫面中央看的那一格不動。
    const before = app.settings.value.sheetZoom;
    const cx = view.scrollLeft + view.clientWidth / 2;
    const cy = view.scrollTop + view.clientHeight / 2;
    app.settings.update({ sheetZoom: z });
    // 縮小時要補更多空白格子：重畫目前的工作表（捲動位置照比例換算）。
    const i = Math.max(0, sheets.indexOf(current()));
    select(i);
    view.scrollTo((cx * z) / before - view.clientWidth / 2, (cy * z) / before - view.clientHeight / 2);
  }
  view.addEventListener(SHEET_ZOOM_EVENT, (e) => setZoom((e as CustomEvent<-1 | 0 | 1>).detail));
  view.addEventListener(
    "wheel",
    (e) => {
      if (!e.ctrlKey || e.deltaY === 0) return;
      e.preventDefault();
      setZoom(e.deltaY < 0 ? 1 : -1);
    },
    { passive: false },
  );
  // 篩選（和 Excel 一樣在標題列每一欄選要顯示的值）與尋找（Ctrl+F 找所有工作表）。
  const filter = setupSheetFilter({ view, tools, sheets, index, frozen: frozenNow, redraw });
  const find = setupSheetFind({ view, sheets, index, select, pick, hidden: filter.hidden });
  drawn.push(filter.apply, find.repaint);
  // 頁籤在表格下面（和 Excel 一樣）。
  box.replaceChildren(tools, view, bar);
  select(0);
  // Excel 預設用內建檢視（切分頁比較順，也可以直接修改）；要看 Office 的預覽按「改用 Office 預覽」。
  if (preview) void offerPreview(preview, tools, [view, bar], view, false).catch(reportError);
  // 超連結：網址照一般連結的規則開（連到 Azure DevOps 的在 oMarker 裡開）；活頁簿裡的位置切到那個工作表、捲到那一格。
  view.addEventListener("click", (e) => {
    const a = (e.target as Element).closest?.<HTMLAnchorElement>("a.sheet-link");
    // 點到延伸到右邊空格子上的部分：選那一格，不開連結。
    if (!a || !cellAtPoint(e)?.contains(a)) return;
    e.preventDefault();
    if (a.dataset.sheet === undefined && !a.dataset.cell) {
      void import("./follow-link.ts").then(({ followLink }) => followLink(a.getAttribute("href") ?? "")).catch(reportError);
      return;
    }
    const target = a.dataset.sheet === undefined ? -1 : sheets.findIndex((s) => s.name === a.dataset.sheet);
    if (target >= 0 && sheets[target] !== current()) select(target);
    const [row, col] = (a.dataset.cell ?? "0,0").split(",").map(Number);
    requestAnimationFrame(() => showCell(view, row, col));
  });
  commentPopup(view);
  // 可以修改並存回（目前開啟的資料夾裡的檔案）。
  if (saveTo) {
    content.edit ??= newEditState(content.data);
    setupSheetEdit({ view, tools, sheets, index, picked: () => picked, pick, onPick: (fn) => (afterPick = fn), redraw, state: content.edit, saver: saveTo, key, name, changed: () => textChanged(key) });
  }
  // 點被截掉的格子展開、再點收回；鍵盤用 Enter、空白鍵。
  const toggle = (e: Event) => {
    if ((e.target as Element).closest?.("a.sheet-link, .sheet-comment, .sheet-editor, .sheet-list-btn")) return;
    const td = (e instanceof MouseEvent ? cellAtPoint(e) : (e.target as Element))?.closest?.("td.clipped");
    if (!td || (e instanceof MouseEvent && window.getSelection()?.toString())) return;
    td.classList.toggle("open");
    td.setAttribute("aria-expanded", String(td.classList.contains("open")));
  };
  view.addEventListener("click", toggle);
  view.addEventListener("keydown", (e) => {
    // 可以編輯時空白鍵是打字（取代格子的內容），不展開。
    if (e.key === "Enter" || (e.key === " " && !saveTo)) {
      if (!(e.target as Element).matches("td.clipped")) return;
      e.preventDefault();
      toggle(e);
    }
  });
}

/**
 * Windows 有安裝 Office 時：內建的檢視（`hide`：Excel 是表格與頁籤，Word、PowerPoint 是轉出來的內容）換成 Office 的預覽
 * （設定裡可以關掉），工具列多一個按鈕在兩種檢視之間切換。開不了時退回內建的檢視，並說明原因。
 * `start` 是 false 時（Excel）先顯示內建的檢視，按了按鈕才換成 Office 的預覽。
 */
async function offerPreview(path: string, tools: HTMLElement, hide: HTMLElement[], after: HTMLElement, start = app.settings.value.officePreview): Promise<void> {
  const { attachPreview, detachPreview, previewAvailable, previewBlocked, previewing, unblockPreview } = await import("./office-preview.ts");
  const [available, blocked] = await Promise.all([previewAvailable(path), previewBlocked(path)]);
  if (!available || !after.isConnected) return;
  const article = after.closest<HTMLElement>(".office-view");
  const host = document.createElement("div");
  host.className = "office-preview-host";
  host.textContent = t("正在用 Office 預覽開啟…");
  const note = document.createElement("span");
  note.className = "office-preview-note";
  let using = false;
  /** 還沒解除封鎖、也還沒說明過（先顯示內建檢視時）：按「改用 Office 預覽」才問要不要解除封鎖。 */
  let askUnblock: (() => Promise<void>) | null = null;
  const toggle = barButton("table", "", "office-preview-toggle", () => (askUnblock && !using ? askUnblock() : setMode(!using)));
  const setMode = async (on: boolean): Promise<void> => {
    using = on;
    for (const el of hide) el.hidden = on;
    host.hidden = !on;
    // 預覽撐滿分頁（和 Excel 的表格一樣），不照文件的寬度排。
    article?.classList.toggle("office-previewing", on);
    toggle.replaceChildren(icon(on ? "table" : "file-spreadsheet"), document.createTextNode(on ? t("改用內建檢視") : t("改用 Office 預覽")));
    if (!on) {
      if (previewing(host)) detachPreview();
      return;
    }
    note.textContent = "";
    try {
      await attachPreview(host, path);
    } catch (e) {
      note.textContent = t("Office 預覽無法使用：{error}", { error: e instanceof Error ? e.message : String(e) });
      await setMode(false);
    }
  };
  tools.append(toggle, note);
  tools.hidden = false;
  after.after(host);
  // 切到別的分頁再切回來（預覽已經給了別的檔案、或閒置太久關掉了）：看得到時重新開。
  new IntersectionObserver((entries) => {
    if (using && entries.some((e) => e.isIntersecting) && !previewing(host)) void setMode(true);
  }).observe(host);
  if (blocked) {
    // 從網路下載的檔案（例如附件）：Windows 不讓預覽（和檔案總管一樣），不去試；使用者確認後才解除封鎖。
    // 設定了「自動解除封鎖」時直接解除（只有使用者自己開啟這個設定）。
    if (app.settings.value.officePreviewUnblock && app.settings.value.officePreview && start && (await unblockPreview(path))) {
      await setMode(true);
      return;
    }
    await setMode(false);
    if (!start) {
      // 先顯示內建檢視：不用一開始就說明封鎖，按「改用 Office 預覽」時才問（設定了自動解除封鎖就直接解除）。
      askUnblock = async () => {
        askUnblock = null;
        if (app.settings.value.officePreviewUnblock && (await unblockPreview(path))) {
          await setMode(true);
          return;
        }
        await explainBlocked();
      };
      return;
    }
    await explainBlocked();
    return;
  }
  await setMode(start);

  /** 說明檔案被封鎖，給一個「解除封鎖並預覽…」按鈕。 */
  async function explainBlocked(): Promise<void> {
    toggle.disabled = true;
    note.textContent = t("這個檔案是從網路下載的，Windows 不允許預覽。");
    const button = barButton("lock-open", t("解除封鎖並預覽…"), "office-preview-unblock", async () => {
      // 原生端用系統的對話框確認（可以勾「以後一律自動解除」）。
      if (!(await unblockPreview(path))) return;
      button.remove();
      note.textContent = "";
      toggle.disabled = false;
      await setMode(true);
    });
    note.after(button);
  }
}

/** 內容超過六行、或只排一行卻放不下（被截掉）的格子：標成可以展開，滑鼠提示說明怎麼看全文。 */
function markClipped(view: HTMLElement): void {
  // 先全部量完再標記：邊量邊改會讓瀏覽器每量一格就重新排版一次（格子多時切工作表要好幾秒）。
  const clipped = [...view.querySelectorAll<HTMLElement>(".sheet-cell")].filter((cell) => cell.scrollHeight > cell.clientHeight + 1 || cell.scrollWidth > cell.clientWidth + 1);
  for (const cell of clipped) {
    const td = cell.parentElement!;
    td.classList.add("clipped");
    td.tabIndex = 0;
    td.setAttribute("aria-expanded", "false");
    td.title = t("點一下看全文，再點一下收回");
  }
}

/** 欄的字母右邊、列號下面加上拖曳調整大小的邊界。 */
function addResizeHandles(view: HTMLElement): void {
  const table = view.querySelector<HTMLTableElement>("table.sheet-grid");
  if (!table) return;
  const handle = (className: string, title: string) => Object.assign(document.createElement("span"), { className, title, ariaHidden: "true" });
  const colTip = t("拖曳調整欄寬，按兩下自動調整");
  const rowTip = t("拖曳調整列高，按兩下自動調整");
  for (const th of [...(table.tHead?.rows[0]?.cells ?? [])].slice(1)) th.append(handle("sheet-resize-col", colTip));
  for (const th of table.querySelectorAll<HTMLElement>("tbody th")) th.append(handle("sheet-resize-row", rowTip));
}

/** 欄寬自動調整：量這一欄每一格的文字（每一行）最寬的寬度（像素，縮放前）；沒有內容時是 undefined。 */
function fitWidth(view: HTMLElement, col: number): number | undefined {
  const context = document.createElement("canvas").getContext("2d");
  if (!context) return undefined;
  let widest = 0;
  for (const td of view.querySelectorAll<HTMLElement>(`table.sheet-grid tbody td[data-c="${col}"]:not([colspan])`)) {
    const text = td.querySelector(".sheet-cell")?.textContent ?? "";
    if (!text.trim()) continue;
    // `font` 簡寫在有 font-variant-numeric 等設定時是空的，所以自己組。
    const style = getComputedStyle(td.querySelector(".sheet-cell") ?? td);
    context.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    for (const line of text.split("\n")) widest = Math.max(widest, context.measureText(line).width);
  }
  // 左右的留白（各 8px）、框線與一點餘裕。
  return widest ? Math.min(1000, Math.max(24, Math.ceil(widest + 20))) : undefined;
}

/** 欄的字母（0 → A、26 → AA），和 office-read 的 columnName 一樣（這裡不載入 office-read）。 */
function columnLetters(index: number): string {
  let name = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
}

/** 捲到某一格並標出來（合併儲存格蓋住的格子用左邊的那一格）。 */
function showCell(view: HTMLElement, row: number, col: number): void {
  const tr = view.querySelectorAll<HTMLTableRowElement>("table.sheet-grid tbody tr")[row];
  if (!tr) return;
  const cells = [...tr.querySelectorAll<HTMLElement>("td[data-c]")];
  const td = cells.filter((c) => Number(c.dataset.c) <= col).pop() ?? cells[0];
  if (!td) return;
  td.scrollIntoView({ block: "center", inline: "center" });
  for (const old of view.querySelectorAll(".sheet-target")) old.classList.remove("sheet-target");
  td.classList.add("sheet-target");
}

/** 凍結窗格：凍結的列固定在欄的字母下面、凍結的欄固定在列號右邊；位置照實際排出來的大小算，大小變了（展開格子）再算一次。 */
const freezeObservers = new WeakMap<HTMLElement, ResizeObserver>();
function freezePanes(view: HTMLElement): void {
  freezeObservers.get(view)?.disconnect();
  const table = view.querySelector<HTMLTableElement>("table.sheet-grid");
  const rows = !!table?.querySelector(".frozen-row");
  const cols = !!table?.querySelector(".frozen-col");
  // 凍結時和 Excel 一樣一次捲一整欄、一整列：不會有半欄、半列藏在凍結的格子後面（見 styles.css 的 freeze-snap）。
  view.classList.toggle("freeze-snap-x", cols);
  view.classList.toggle("freeze-snap-y", rows);
  view.style.scrollPadding = "";
  if (!table || (!rows && !cols)) return;
  // 位置用前面的格子實際的寬、高加起來（sticky 的格子量到的位置會跟著捲動變，不能直接用）。
  const place = () => {
    // 量到的大小是縮放後的，sticky 的位置要用縮放前的。
    const z = Number(table.style.zoom) || 1;
    const lefts: number[] = [];
    let x = 0;
    for (const th of table.tHead?.rows[0]?.cells ?? []) {
      lefts.push(x);
      x += th.getBoundingClientRect().width / z;
    }
    for (const cell of table.querySelectorAll<HTMLElement>(".frozen-col")) cell.style.left = `${lefts[Number(cell.dataset.c) + 1] ?? 0}px`;
    let y = (table.tHead?.getBoundingClientRect().height ?? 0) / z;
    for (const tr of table.querySelectorAll<HTMLTableRowElement>("tbody tr.frozen-row")) {
      for (const cell of tr.cells) cell.style.top = `${y}px`;
      y += tr.getBoundingClientRect().height / z;
    }
    // 捲動對齊的位置從凍結線開始算（縮放後的像素）。
    const frozenCols = table.querySelectorAll("thead th.frozen-col").length;
    view.style.scrollPadding = `${Math.floor(y * z)}px 0 0 ${Math.floor((lefts[frozenCols + 1] ?? 0) * z)}px`;
  };
  place();
  const observer = new ResizeObserver(place);
  observer.observe(table);
  freezeObservers.set(view, observer);
}

/** 註解：滑過、取得焦點時顯示，點一下固定顯示（再點一下、按 Esc 或點別的地方收起）。框留在視窗裡。 */
function commentPopup(view: HTMLElement): void {
  const box = document.createElement("div");
  box.className = "sheet-comment-box";
  box.setAttribute("role", "tooltip");
  box.hidden = true;
  view.after(box);
  let pinned: HTMLElement | null = null;
  let shown: HTMLElement | null = null;
  const show = (mark: HTMLElement) => {
    shown = mark;
    box.textContent = mark.dataset.comment ?? "";
    box.hidden = false;
    const r = mark.getBoundingClientRect();
    const w = box.offsetWidth;
    const h = box.offsetHeight;
    box.style.left = `${Math.max(8, Math.min(r.right + 4, innerWidth - w - 8))}px`;
    box.style.top = `${Math.max(8, Math.min(r.top, innerHeight - h - 8))}px`;
  };
  const hide = () => {
    pinned = null;
    box.hidden = true;
  };
  const markOf = (e: Event) => (e.target as Element).closest?.<HTMLElement>(".sheet-comment") ?? null;
  view.addEventListener("pointerover", (e) => {
    const m = markOf(e);
    if (m && !pinned) show(m);
  });
  view.addEventListener("pointerout", (e) => {
    if (markOf(e) && !pinned) box.hidden = true;
  });
  view.addEventListener("focusin", (e) => {
    const m = markOf(e);
    if (m) show(m);
  });
  view.addEventListener("focusout", (e) => {
    if (markOf(e) && !pinned) box.hidden = true;
  });
  view.addEventListener("click", (e) => {
    const m = markOf(e);
    if (!m) return;
    e.stopPropagation();
    if (pinned === m) return hide();
    pinned = m;
    show(m);
  });
  // 捲動時跟著三角形移動；三角形捲出看得到的範圍就收起。
  view.addEventListener(
    "scroll",
    () => {
      if (box.hidden || !shown) return;
      const r = shown.getBoundingClientRect();
      const v = view.getBoundingClientRect();
      if (!shown.isConnected || r.bottom < v.top || r.top > v.bottom || r.right < v.left || r.left > v.right) hide();
      else show(shown);
    },
    { passive: true },
  );
  document.addEventListener("pointerdown", (e) => {
    if (pinned && !markOf(e) && !box.contains(e.target as Node)) hide();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !box.hidden) hide();
  });
}

/** 工作表的文字（Tab 分隔，貼到 Excel、Word 會分成欄）。 */
function sheetTsv(sheet: Sheet): string {
  return sheet.rows.map((r) => (r ?? []).map((c) => (c ?? "").replace(/[\t\r\n]+/g, " ")).join("\t")).join("\n");
}

/** 工作表轉成 Markdown 表格（第一列當標題）。 */
function sheetMarkdown(sheet: Sheet): string {
  const width = Math.max(1, ...sheet.rows.map((r) => (r ?? []).length));
  const cell = (v: string | undefined) => (v ?? "").replace(/\|/g, "\\|").replace(/\r?\n/g, "<br>");
  const line = (r: string[] | undefined) => `| ${Array.from({ length: width }, (_, i) => cell(r?.[i])).join(" | ")} |`;
  const [head, ...rest] = sheet.rows.length ? sheet.rows : [[]];
  return [line(head), `|${" --- |".repeat(width)}`, ...rest.map(line)].join("\n") + "\n";
}

/** 在分頁裡顯示 Office 文件（已經開著就切過去）。 */
export function showOffice(path: string, opts: OfficeOptions = {}): Promise<void> {
  const d = desktop;
  const kind = officeKind(path);
  if (!d || !kind) return Promise.resolve();
  const name = basename(path);
  const key = `office:${path}`;
  if (opts.ado) adoText.set(key, null);
  // 從檔案面板重新開啟：重新讀檔、重畫（切換分頁回來才用留著的畫面）。
  rendered.delete(key);
  issueView.forget(key);
  const openExternally = opts.openExternally ?? (() => d.openWithDefault(path));
  // 可以修改並存回：Excel、Word（目前開啟的資料夾裡的檔案、工作項目的附件；壓縮檔裡的不行）。
  const saver = (kind === "excel" || kind === "word") && !opts.contained ? (opts.saveSheet ?? (opts.editable ? fileSaver(path, name) : undefined)) : undefined;
  const load = () => {
    let hit = rendered.get(key);
    if (!hit) {
      hit = d.readOffice(opts.local ?? path).then((data) => render(kind, data));
      rendered.set(key, hit);
      hit.catch(() => rendered.delete(key));
    }
    return hit;
  };
  return openItem({
    key,
    origin: { kind: "office", icon: ICONS[kind], text: NAMES[kind], editable: !!saver },
    label: opts.label ?? whereLabel(path),
    title: name,
    webUrl: "",
    fileName: `${name}.md`,
    load: () => Promise.resolve(""),
    insertLink: () => {
      if (opts.linkable === false) return;
      insertAtCursor(fileLink(path, app.cur.fileHandle?.path));
      announce(t("已插入「{name}」的連結", { name }));
    },
    // 「用預設的程式開啟」（壓縮檔裡的是「另存到電腦…」）放在標頭，和其他按鈕在一起。
    external: opts.contained
      ? opts.contained.saveAs
        ? { label: t("另存到電腦…"), icon: "download", run: () => void opts.contained!.saveAs!().catch(reportError) }
        : undefined
      : { label: t("用預設的程式開啟"), icon: "external-link", run: () => void openExternally().catch(reportError) },
    decorate: (body) => {
      body.classList.add("office-view", `office-${kind}`);
      const bar = document.createElement("div");
      bar.className = "office-view-bar";
      if (kind === "word") {
        bar.append(
          barButton("file-pen-line", t("轉成 Markdown 編輯"), "office-view-convert", async () => {
            const data = await d.readOffice(opts.local ?? path);
            const { importDocxData } = await import("./activity-bar.ts");
            await importDocxData(name, data, null);
          }),
        );
      }
      const content = document.createElement("div");
      content.className = "office-view-content markdown-body";
      content.textContent = t("讀取中…");
      // 只有 Word（轉成 Markdown）、郵件（建立工作項目）有按鈕。
      bar.hidden = !bar.childElementCount;
      body.replaceChildren(bar, content);
      load().then(
        (data) => {
          // Office 預覽：Excel、Word、PowerPoint（郵件不用）；壓縮檔裡的只用內建的檢視。
          const preview = kind !== "mail" && !opts.contained ? (opts.local ?? path) : undefined;
          show(data, content, name, !!opts.contained, key, preview, saver);
          // 郵件：連上 Azure DevOps 時可以用主旨和內文建立工作項目。
          if (data.kind === "mail" && app.ado?.account && !bar.querySelector(".office-view-workitem")) {
            bar.hidden = false;
            bar.append(
              barButton("square-plus", t("建立工作項目"), "office-view-workitem", async () => {
                const { openWorkItemDraft } = await import("./work-item-draft.ts");
                openWorkItemDraft({ title: data.subject, description: data.text });
              }),
            );
          }
          if (opts.ado) adoText.set(key, { name, content: data });
          else if (viewedFile(key)) viewedText.set(key, { name, content: data });
        },
        (e) => {
          const error = Object.assign(document.createElement("p"), {
            className: "office-view-error",
            textContent: opts.contained
              ? t("沒辦法在 oMarker 裡顯示「{name}」：{error}。可以另存到電腦再開啟。", { name, error: e instanceof Error ? e.message : String(e) })
              : t("沒辦法在 oMarker 裡顯示「{name}」：{error}。可以用預設的程式開啟。", { name, error: e instanceof Error ? e.message : String(e) }),
          });
          content.replaceChildren(error);
          // 內建的檢視讀不到（例如舊版格式），Office 自己的預覽可能還看得到：照樣提供。
          if (kind !== "mail" && !opts.contained) {
            const tools = document.createElement("div");
            tools.className = "office-sheet-tools office-preview-tools";
            tools.hidden = true;
            content.prepend(tools);
            void offerPreview(opts.local ?? path, tools, [error], error).catch(reportError);
          }
        },
      );
    },
  });
}

function barButton(iconName: string, label: string, className: string, run: () => Promise<void>): HTMLButtonElement {
  const b = document.createElement("button");
  b.type = "button";
  b.className = `btn btn-small ${className}`;
  b.append(icon(iconName), document.createTextNode(label));
  b.addEventListener("click", () => void run().catch(reportError));
  return b;
}
