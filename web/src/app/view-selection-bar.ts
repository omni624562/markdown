/**
 * 檢視分頁（工作項目、Wiki 頁面、Office 文件）裡選取文字時，選取範圍上方浮出「✦ 助理」按鈕：
 * 點了列出和編輯區一樣的動作（app/assistant-selection.ts），回答放在助理面板（檢視分頁不能改原文）。
 *
 * - 只在助理讀得到這個分頁時出現（Azure DevOps 的內容要地端模型、設定允許；Office 文件要在專案裡）。
 * - 拖曳選取的過程中不出現，放開滑鼠（或用鍵盤選完）才出現；取消選取、換分頁、捲動時跟著收起或移動。
 * - 只有這一顆按鈕：格式按鈕在檢視分頁裡用不到。
 */
import { setupMenu } from "../ui/menu.ts";
import { assistantViewReady } from "./assistant.ts";
import { assistantButton, selectionEntries } from "./assistant-selection.ts";

const BODY = ".issue-pane:not(.history-pane) .issue-body";

let bar: HTMLElement | null = null;
let button: HTMLButtonElement | null = null;
/** 選單開著：選取範圍可能被選單拿走焦點，這時不收起按鈕。 */
let menuOpen = false;

/** 檢視分頁裡選取的範圍（沒選、不在檢視分頁裡時是 null）。 */
function selectedRange(): Range | null {
  const s = document.getSelection();
  const body = document.querySelector(BODY);
  if (!s || s.isCollapsed || !s.rangeCount || !body || !s.anchorNode || !body.contains(s.anchorNode)) return null;
  if (!s.toString().trim()) return null;
  return s.getRangeAt(0);
}

function ensureBar(): HTMLElement {
  if (bar) return bar;
  bar = document.createElement("div");
  bar.className = "view-selection-bar";
  bar.setAttribute("role", "toolbar");
  button = assistantButton();
  button.id = "view-selection-assistant";
  // 按下去時不要取消選取。
  button.addEventListener("mousedown", (e) => e.preventDefault());
  const menu = setupMenu(button, null, () => selectionEntries(() => true));
  menu.addEventListener("toggle", (e) => {
    menuOpen = (e as ToggleEvent).newState === "open";
    if (!menuOpen) update();
  });
  bar.append(button);
  document.body.append(bar);
  return bar;
}

function hide(): void {
  if (bar && !menuOpen) bar.hidden = true;
}

/** 依目前的選取顯示、收起或移動按鈕。 */
function update(): void {
  const range = selectedRange();
  if (!range || !assistantViewReady()) return hide();
  const rect = range.getBoundingClientRect();
  const pane = document.querySelector(BODY)!.getBoundingClientRect();
  // 選取範圍整個捲出畫面：收起來。
  if (rect.bottom < pane.top || rect.top > pane.bottom) return hide();
  const el = ensureBar();
  el.hidden = false;
  const { width, height } = el.getBoundingClientRect();
  const gap = 8;
  // 放在選取範圍上方；上面放不下就放下面。都留在視窗內。
  let top = rect.top - height - gap;
  if (top < Math.max(pane.top, 4)) top = rect.bottom + gap;
  top = Math.min(Math.max(top, 4), window.innerHeight - height - 4);
  const left = Math.min(Math.max(rect.left, 4), window.innerWidth - width - 4);
  Object.assign(el.style, { top: `${top}px`, left: `${left}px` });
}

export function initViewSelectionBar(): void {
  let dragging = false;
  let timer = 0;
  const later = () => {
    clearTimeout(timer);
    timer = window.setTimeout(update, 60);
  };
  document.addEventListener("mousedown", (e) => {
    if (bar?.contains(e.target as Node)) return;
    dragging = !!(e.target as Element | null)?.closest?.(BODY);
    hide();
  });
  document.addEventListener("mouseup", () => {
    if (!dragging) return;
    dragging = false;
    later();
  });
  // 鍵盤選取（Shift+方向鍵、Ctrl+A）與取消選取。
  document.addEventListener("selectionchange", () => {
    if (dragging) return;
    if (!selectedRange()) hide();
    else if (bar && !bar.hidden) later();
  });
  document.addEventListener("keyup", (e) => {
    if (e.shiftKey || e.key === "a" || e.key === "A") later();
  });
  // 捲動時跟著選取範圍移動。
  document.addEventListener("scroll", () => bar && !bar.hidden && update(), { capture: true, passive: true });
  window.addEventListener("resize", () => bar && !bar.hidden && update());
}
