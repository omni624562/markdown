/**
 * 大綱：拖曳重排章節（E10）、目前的標題與存檔狀態（字數在 doc-stats.ts）。
 */
import { desktop } from "../desktop.ts";
import { t } from "../i18n.ts";
import { subtreeEnd, moveSection, sectionRange, swapSection } from "../sections.ts";
import { app } from "./context.ts";
import { refreshDocName, windowName } from "./doc-names.ts";
import { renderDocLanguage } from "./doc-language.ts";
import { renderFileFormat } from "./file-format.ts";
import { commands } from "./commands.ts";
import { outlineHeadings, renderOutline, toggleOutline } from "./outline-list.ts";
import { movedToast } from "./preview-drag.ts";
import { labelStep } from "./undo-keys.ts";


let draggingSection: number | null = null;

/** 搬移章節（一次可復原的編輯），再把大綱焦點放回被搬移的標題。 */
function applySectionMove(text: string | null, movedIndex: number, focusLink: boolean): void {
  if (text === null) return;
  if (app.review.active) app.review.finish();
  labelStep(t("調整順序"), () => app.editor.replaceAll(text, { userEvent: "move.section", isolate: true }));
  app.renderNow();
  const link = app.outlineList.querySelectorAll<HTMLAnchorElement>("a")[movedIndex];
  if (!link) return;
  if (app.view !== "preview") app.editor.reveal(Number(link.dataset.line));
  if (focusLink) link.focus();
}

function clearDropMarks(): void {
  for (const el of app.outlineList.querySelectorAll(".drop-before, .drop-after, .dragging")) {
    el.classList.remove("drop-before", "drop-after", "dragging");
  }
}

/** 放開的位置：滑鼠在標題上半部是「搬到這個標題前面」，下半部是「搬到下一個標題前面」。 */
function dropTarget(e: DragEvent): { li: HTMLElement; before: number; after: boolean } | null {
  const link = (e.target as HTMLElement).closest?.<HTMLAnchorElement>("a[data-index]");
  if (!link) return null;
  const li = link.parentElement!;
  const rect = link.getBoundingClientRect();
  const after = e.clientY > rect.top + rect.height / 2;
  const index = Number(link.dataset.index);
  // 收合的標題底下的子標題看不到，放在它下面就是放在整個章節後面。
  const collapsed = li.querySelector(".outline-toggle[aria-expanded='false']");
  const next = collapsed ? subtreeEnd(outlineHeadings.map((h) => h.level), index) : index + 1;
  return { li, before: after ? next : index, after };
}

/** Wiki、工作項目內容裡的標題（和本機預覽的標題 id 可能一樣，所以只在內容裡找）。 */
function viewHeading(id: string): HTMLElement | null {
  return app.outlineView?.body?.querySelector<HTMLElement>(`#${CSS.escape(id)}`) ?? null;
}

/**
 * 大綱照畫面上的順序排：工作項目的留言在 Markdown 裡是舊到新，畫面上可以排成最新的在上面，
 * 大綱跟著畫面（不然大綱的第一則留言在頁面最下面）。順序和畫面一樣時什麼都不做。
 */
function orderViewOutline(): void {
  const view = app.outlineView;
  if (!view?.body || view.headings.length < 2) return;
  const els = view.headings.map((h) => viewHeading(h.id));
  // 找不到的標題跟著前一個標題走。
  for (let i = 1; i < els.length; i++) els[i] ??= els[i - 1];
  const before = (a: HTMLElement | null, b: HTMLElement | null) => !!a && !!b && a !== b && !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
  if (!els.some((el, i) => i > 0 && before(el, els[i - 1]))) return;
  const order = view.headings.map((_, i) => i).sort((a, b) => (before(els[a], els[b]) ? -1 : before(els[b], els[a]) ? 1 : a - b));
  const headings = order.map((i) => view.headings[i]);
  app.outlineView = { ...view, headings };
  renderOutline(headings);
}

let activeFrame = 0;

/**
 * 大綱標示目前閱讀到的段落。等到下一個畫面才量（同一個畫面裡呼叫幾次都只量一次）：
 * 剛換上內容就量標題的位置，會逼瀏覽器把整份長文件排版一次（切換分頁、打開長的 Wiki 時多花好幾百毫秒）。
 */
/**
 * 剛在大綱點的標題。最後幾段常常捲不到最上面（已經到底了），照位置算會標成上一段；
 * 點了哪一個就標哪一個，直到自己捲動畫面（滾輪、鍵盤、拖曳捲軸、觸控）為止。
 */
let picked: string | null = null;
const forgetPicked = (e: Event): void => {
  if (picked !== null && !(e.target instanceof Node && app.outlineList.contains(e.target))) picked = null;
};

export function updateActiveHeading(): void {
  if (!activeFrame) activeFrame = requestAnimationFrame(() => ((activeFrame = 0), markActiveHeading()));
}

function markActiveHeading(): void {
  let links = [...app.outlineList.querySelectorAll<HTMLAnchorElement>("a")];
  if (!links.length) return;
  // 大綱沒有顯示（預設是收著的）：不必量位置，也不必捲動大綱。打開大綱時會再標示一次。
  if (!app.outlineList.getClientRects().length) return;
  let active: HTMLAnchorElement | undefined;
  if (app.outlineView) {
    orderViewOutline();
    links = [...app.outlineList.querySelectorAll<HTMLAnchorElement>("a")];
    const top = (app.outlineView.body?.parentElement?.getBoundingClientRect().top ?? 0) + 48;
    for (const a of links) {
      const el = viewHeading(a.dataset.id!);
      // 看不到的標題（收合的段落裡）量到的位置是 0，不算讀到了。
      if (el?.getClientRects().length && el.getBoundingClientRect().top <= top) active = a;
    }
  } else if (app.view === "preview") {
    const top = app.previewScroller.getBoundingClientRect().top + 48;
    for (const a of links) {
      const el = document.getElementById(a.dataset.id!);
      if (el && el.getBoundingClientRect().top <= top) active = a;
    }
  } else {
    for (const a of links) if (Number(a.dataset.line) <= app.editorTopLine + 1) active = a;
  }
  active ??= links[0];
  // 剛點的標題排在算出來的後面、而且還在大綱裡：標它（畫面已經捲到底，它到不了最上面）。
  const chosen = picked === null ? undefined : links.find((a) => a.dataset.id === picked);
  if (chosen && links.indexOf(chosen) > links.indexOf(active)) active = chosen;
  // 目前的段落在收合的標題底下時，標示那個收合的標題。
  for (let i = links.indexOf(active); i > 0 && active.parentElement!.hidden; i--) active = links[i - 1];
  for (const a of links) {
    if (a === active) {
      if (a.getAttribute("aria-current") !== "location") {
        a.setAttribute("aria-current", "location");
        a.scrollIntoView({ block: "nearest" });
      }
    } else {
      a.removeAttribute("aria-current");
    }
  }
}

/** 雜湊（`hash()`）開頭記著內容的長度：長度不同就一定改過，不必算整份文件的雜湊。 */
function sameLength(h: string | null, length: number): boolean {
  if (h === null) return true;
  const i = h.indexOf(":");
  return i < 0 || h.slice(0, i) === String(length);
}

/**
 * 只剩一份空白文件、旁邊還有工作項目等分頁時，空白文件的分頁不顯示：
 * 關掉最後一份文件後會補上一份空白的（編輯區一定要有文件），不能讓它看起來像「關不掉」。
 * 切回這份文件（新增文件、開始打字）時就出現。
 */
/**
 * 只有一份還沒存過的空白文件（剛開啟、或關掉所有文件後補上的）。
 * 按「新增文件」開的不算：使用者要開始寫了，分頁與標題照常顯示。
 */
export function onlyBlankDoc(): boolean {
  return (
    app.docs.length === 1 &&
    !app.cur.fileBacked &&
    !app.cur.fileHandle &&
    app.editor.view.state.doc.length === 0 &&
    !app.startSkipped(app.active.id) &&
    // 編輯中的 Wiki 頁面（空白的也一樣）是使用者開的分頁，不是補上的空白文件。
    !app.active.wiki
  );
}

export function markBlankTab(): void {
  const bar = app.$("#tab-bar");
  // 空白文件自己被選取（例如按了新增文件）時照常顯示；看著工作項目等分頁時才藏。
  const blank = bar.classList.contains("blank") && !!bar.querySelector(".tab-item[aria-selected='true']");
  for (const tab of bar.querySelectorAll<HTMLElement>(".tab")) tab.classList.toggle("tab-blank", blank && tab.dataset.id === app.active.id);
}

export function renderSaveState(): void {
  const dirty = !sameLength(app.cur.baseline, app.editor.view.state.doc.length) || app.cur.baseline !== app.editorHash();
  if (app.active.dirty !== dirty) {
    app.active.dirty = dirty;
    app.renderTabs();
  } else refreshDocName();
  // 只有一份還沒存過的空白文件時，不需要「未命名」分頁與標題；開始打字才出現。
  const blank = onlyBlankDoc();
  app.$("#tab-bar").classList.toggle("blank", blank);
  markBlankTab();
  app.editor.setFileName(app.cur.fileName);
  renderDocLanguage();
  const title = blank ? "oMarker" : `${dirty ? "● " : ""}${windowName(app.active)} - oMarker`;
  if (document.title !== title) {
    document.title = title;
    desktop?.setTitle(title).catch(console.error);
  }
  app.status.save.dataset.state = dirty ? "dirty" : "saved";
  const state = !dirty
    ? app.cur.fileBacked
      ? t("已存檔")
      : ""
    : (app.active.wiki ? t("尚未存回 Wiki") : app.active.attachment ? t("尚未存回附件") : app.cur.fileBacked ? t("尚未存檔") : t("尚未存成檔案")) + (app.cur.draftSaved ? t(" · 草稿已自動保存") : "");
  // 視窗窄時只顯示存檔的圖示（文字藏起來，見 styles.css）：名稱一律用完整的狀態。
  app.status.save.querySelector(".save-state-label")!.textContent = state;
  app.status.save.setAttribute("aria-label", state);
  // 已存檔時不佔位置；只有需要注意時才顯示。
  app.status.save.hidden = !dirty;
  app.status.save.title = dirty ? app.withKeys(t("按一下存檔"), commands.get("save")?.keys) : "";
  (app.status.save as HTMLButtonElement).disabled = !dirty;
  renderFileFormat();
}

export function initOutline(): void {
  for (const type of ["wheel", "touchmove", "keydown", "pointerdown"]) document.addEventListener(type, forgetPicked, { capture: true, passive: true });
  // 點大綱的標題：跳到那一段。整個清單共用一個處理（大文件可能有上千個標題）。
  app.outlineList.addEventListener("click", (e) => {
    const toggle = (e.target as Element).closest<HTMLButtonElement>(".outline-toggle");
    if (toggle) {
      toggleOutline(Number(toggle.dataset.index));
      return;
    }
    const a = (e.target as Element).closest<HTMLAnchorElement>("a[data-index]");
    const h = a && outlineHeadings[Number(a.dataset.index)];
    if (!h) return;
    e.preventDefault();
    picked = h.id;
    updateActiveHeading();
    if (app.outlineView) {
      const el = viewHeading(h.id);
      // 標題在收合的卡片裡（例如工作項目的留言）：先展開。
      for (let p = el?.parentElement; p && p !== app.outlineView.body; p = p.parentElement) {
        if (p instanceof HTMLDetailsElement && !p.open) p.open = true;
      }
      el?.scrollIntoView({ block: "start" });
      if (app.narrowQuery.matches) app.setOutline(false);
      return;
    }
    if (app.view !== "preview") app.editor.reveal(h.line);
    if (app.previewVisible()) document.getElementById(h.id)?.scrollIntoView({ block: "start" });
    if (app.narrowQuery.matches) app.setOutline(false);
  });
  app.outlineList.addEventListener("dragstart", (e) => {
    const link = (e.target as HTMLElement).closest?.<HTMLAnchorElement>("a[data-index]");
    if (!link || app.cur.kind !== "markdown" || app.outlineView) return;
    draggingSection = Number(link.dataset.index);
    link.parentElement!.classList.add("dragging");
    e.dataTransfer!.effectAllowed = "move";
    e.dataTransfer!.setData("text/plain", link.textContent ?? "");
  });
  app.outlineList.addEventListener("dragover", (e) => {
    if (draggingSection === null) return;
    const t = dropTarget(e);
    if (!t) return;
    e.preventDefault();
    e.dataTransfer!.dropEffect = "move";
    for (const el of app.outlineList.querySelectorAll(".drop-before, .drop-after")) el.classList.remove("drop-before", "drop-after");
    t.li.classList.add(t.after ? "drop-after" : "drop-before");
  });
  app.outlineList.addEventListener("dragleave", (e) => {
    if (!app.outlineList.contains(e.relatedTarget as Node)) {
      for (const el of app.outlineList.querySelectorAll(".drop-before, .drop-after")) el.classList.remove("drop-before", "drop-after");
    }
  });
  app.outlineList.addEventListener("drop", (e) => {
    const from = draggingSection;
    const t = dropTarget(e);
    clearDropMarks();
    draggingSection = null;
    if (from === null || !t) return;
    e.preventDefault();
    const out = moveSection(app.editor.text, outlineHeadings, from, t.before);
    if (out === null) return;
    // 搬移後，被搬移的標題在大綱中的新位置。
    const count = sectionRange(outlineHeadings, from, app.editor.view.state.doc.lines);
    const size = outlineHeadings.filter((h) => h.line >= count.first && h.line < count.end).length;
    applySectionMove(out, t.before > from ? t.before - size : t.before, false);
    // 和在預覽拖動段落一樣：跳出通知，可以按「復原」。
    movedToast();
  });
  app.outlineList.addEventListener("dragend", () => {
    clearDropMarks();
    draggingSection = null;
  });
  app.outlineList.addEventListener("keydown", (e) => {
    // ←／→：收合、展開（已收合或沒有子標題時，← 跳到上一層標題）。
    if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
      const link = (e.target as HTMLElement).closest?.<HTMLAnchorElement>("a[data-index]");
      if (!link) return;
      e.preventDefault();
      const index = Number(link.dataset.index);
      if (toggleOutline(index, e.key === "ArrowLeft") || e.key === "ArrowRight") return;
      const level = outlineHeadings[index].level;
      for (let i = index - 1; i >= 0; i--) {
        if (outlineHeadings[i].level < level) {
          app.outlineList.querySelectorAll<HTMLElement>("a")[i]?.focus();
          break;
        }
      }
      return;
    }
    if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
    const link = (e.target as HTMLElement).closest?.<HTMLAnchorElement>("a[data-index]");
    if (!link || app.cur.kind !== "markdown" || app.outlineView) return;
    e.preventDefault();
    const moved = swapSection(app.editor.text, outlineHeadings, Number(link.dataset.index), e.key === "ArrowUp" ? -1 : 1);
    if (moved) applySectionMove(moved.text, moved.index, true);
  });
}
