/**
 * 「3 分鐘認識 oMarker」：開啟導覽文件、依目前的狀態挑段落，預覽時把結尾的 `#do:` 連結畫成按鈕、
 * 上方加上各段的目錄。導覽本身是一般的 Markdown 文件（可以編輯、存檔），按鈕只在這份文件裡有作用。
 */
import { desktop } from "../desktop.ts";
import { currentLang, t } from "../i18n.ts";
import type { PreviewPlugin } from "../preview.ts";
import { saveDraft } from "../session.ts";
import sampleEn from "../sample.en.md?raw";
import sampleZh from "../sample.md?raw";
import type { ViewMode } from "../view-modes.ts";
import { commands } from "./commands.ts";
import { app } from "./context.ts";
import { markStep, stepDone } from "./getting-started.ts";
import { reportError } from "./git-actions.ts";
import { guideText } from "./guide-text.ts";
import { settingsDialog } from "./settings-ui.ts";
import { showPanel } from "./workspace-ui.ts";

const guideName = () => t("3 分鐘認識 oMarker.md");

/** 這份文件是導覽（還沒存成檔案的那一份）。 */
export function isGuide(doc: { path?: string | null; name: string } | undefined): boolean {
  return !!doc && !doc.path && doc.name === guideName();
}

/** 打開導覽時原本的檢視：導覽用「預覽」開，換到別的文件時換回來。 */
let restoreView: ViewMode | null = null;

/** 說明：在新分頁開啟「3 分鐘認識 oMarker」，用預覽顯示（按鈕按得到）。 */
export function openGuide(): void {
  markStep("welcome");
  const existing = app.docs.find((d) => isGuide(d));
  if (existing) app.activate(existing);
  else {
    const text = guideText(currentLang() === "en" ? sampleEn : sampleZh, { desktop: !!desktop, ado: !!app.ado?.account });
    const doc = app.makeDoc({ name: guideName(), kind: "markdown", baseline: app.hash(text) });
    saveDraft(doc.id, text);
    app.addTab(doc);
  }
  if (app.view !== "preview") {
    restoreView = app.view;
    app.setView("preview");
  }
}

/** 換到別的文件（main.ts 的 activate）：導覽改成預覽的，換回原本的檢視。 */
export function leftGuide(doc: { path?: string | null; name: string }): void {
  if (!restoreView || isGuide(doc)) return;
  const back = restoreView;
  restoreView = null;
  if (app.view === "preview") app.setView(back);
}

/** 導覽的按鈕：`[▶ 打開指令面板](#do:palette)`。只有這些動作，其他的 `#do:` 不做事。 */
const ACTIONS: Record<string, () => unknown> = {
  edit: () => {
    restoreView = null;
    app.setView("live");
  },
  "view-split": () => {
    restoreView = null;
    return commands.run("view-split");
  },
  new: () => commands.run("new"),
  palette: () => commands.run("palette"),
  "show-shortcuts": () => commands.run("show-shortcuts"),
  "open-folder": () => commands.run("open-folder"),
  "export-pdf": () => commands.run("export-pdf"),
  "daily-note": () => commands.run("daily-note"),
  "ai-settings": () => commands.run("ai-settings"),
  ado: () => settingsDialog.open("Azure DevOps"),
  workitems: () => showPanel("workitems"),
  wiki: () => showPanel("wiki"),
};

/** 點了導覽裡的 `#do:` 連結：目前的文件是導覽才執行，回傳有沒有處理。 */
export function runGuideAction(href: string): boolean {
  if (!href.startsWith("#do:") || !isGuide(app.active)) return false;
  const run = ACTIONS[href.slice(4)];
  if (!run) return true;
  void Promise.resolve(run())
    .then(() => refreshGuide())
    .catch(reportError);
  return true;
}

/** 按鈕的狀態：做過了（打勾、變灰，還是可以再按）或現在不能用（變灰，滑鼠移上去說明原因）。 */
function actionState(action: string): { done?: string; unavailable?: string } {
  switch (action) {
    case "open-folder":
      return app.workspaceRoot ? { done: t("✓ 已開啟資料夾") } : {};
    case "show-shortcuts":
      return stepDone("shortcuts") ? { done: t("✓ 看過快速鍵一覽") } : {};
    case "ado":
      return app.ado?.account ? { done: t("✓ 已連上 Azure DevOps") } : {};
    default:
      return { unavailable: commands.get(action)?.unavailable?.() };
  }
}

function decorateActions(root: HTMLElement): void {
  for (const link of root.querySelectorAll<HTMLAnchorElement>('a[href^="#do:"]')) {
    const action = link.getAttribute("href")!.slice(4);
    link.dataset.label ??= (link.textContent ?? "").replace(/^▶\s*/, "");
    const { done, unavailable } = actionState(action);
    link.textContent = done ?? link.dataset.label;
    link.classList.add("guide-button");
    link.classList.toggle("guide-done", !!done);
    link.classList.toggle("guide-muted", !!unavailable);
    if (unavailable) link.title = unavailable;
    else link.removeAttribute("title");
    const para = link.parentElement;
    if (para?.tagName === "P") para.classList.add(action === "edit" ? "guide-edit" : action === "ado" ? "guide-slim" : "guide-actions");
  }
}

/** 標題上方的「約 3 分鐘」和說明下面的目錄（各段的標題，捲動時標出看到哪一段）。 */
function decorateTop(root: HTMLElement): void {
  const title = root.querySelector("h1");
  if (title && !title.querySelector(".guide-pill")) {
    const pill = document.createElement("span");
    pill.className = "guide-pill";
    pill.textContent = t("約 3 分鐘");
    title.prepend(pill);
  }
  const intro = title?.nextElementSibling;
  if (!(intro instanceof HTMLParagraphElement)) return;
  intro.classList.add("guide-intro");
  intro.querySelector(".guide-toc")?.remove();
  const toc = document.createElement("span");
  toc.className = "guide-toc";
  toc.setAttribute("role", "navigation");
  toc.setAttribute("aria-label", t("目錄"));
  for (const heading of root.querySelectorAll<HTMLElement>("h2[id]")) {
    numberHeading(heading);
    if (!heading.dataset.num) continue;
    const chip = document.createElement("a");
    chip.href = `#${heading.id}`;
    chip.className = "guide-chip";
    chip.dataset.target = heading.id;
    const num = document.createElement("b");
    num.textContent = heading.dataset.num;
    chip.append(num, heading.dataset.title ?? "");
    toc.append(chip);
  }
  intro.append(toc);
  markCurrent();
}

/** 段落標題的「1. 」換成號碼方塊。 */
function numberHeading(heading: HTMLElement): void {
  if (heading.dataset.num) return;
  const first = heading.firstChild;
  const m = first?.nodeType === Node.TEXT_NODE ? /^(\d+)\.\s*/.exec(first.textContent ?? "") : null;
  if (!m) return;
  heading.dataset.num = m[1];
  first!.textContent = first!.textContent!.slice(m[0].length);
  heading.dataset.title = heading.textContent ?? "";
  const num = document.createElement("span");
  num.className = "guide-num";
  num.textContent = m[1];
  heading.prepend(num);
}

/** 目錄上標出捲到哪一段。 */
function markCurrent(): void {
  const root = app.previewEl;
  if (!root.classList.contains("guide")) return;
  const top = app.previewScroller.getBoundingClientRect().top + 96;
  let current = "";
  for (const heading of root.querySelectorAll<HTMLElement>("h2[id]")) {
    if (heading.getBoundingClientRect().top <= top) current = heading.id;
  }
  for (const chip of root.querySelectorAll<HTMLElement>(".guide-chip")) chip.classList.toggle("current", chip.dataset.target === current);
}

let scrollHooked = false;

function decorate(root: HTMLElement): void {
  const on = isGuide(app.active);
  root.classList.toggle("guide", on);
  if (!on) {
    // 沒動過的導覽分頁被拿來開檔案（同一個分頁）：也換回原本的檢視。
    if (restoreView) setTimeout(() => leftGuide(app.active));
    return;
  }
  decorateActions(root);
  decorateTop(root);
  if (!scrollHooked) {
    scrollHooked = true;
    app.previewScroller.addEventListener("scroll", () => requestAnimationFrame(markCurrent), { passive: true });
  }
}

/** 狀態改了（開了資料夾、看過快速鍵）：重新畫一次按鈕。 */
export function refreshGuide(): void {
  if (isGuide(app.active)) decorate(app.previewEl);
}

/** 預覽外掛：導覽的預覽加上按鈕與目錄。 */
export const guidePlugin: PreviewPlugin = {
  name: "guide",
  apply(root) {
    decorate(root);
  },
};
