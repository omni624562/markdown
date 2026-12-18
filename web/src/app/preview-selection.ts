/**
 * 只看預覽時選取文字，也能用助理：預覽裡選了文字，選取範圍上方浮出「✦ 助理」（app/view-selection-bar.ts），
 * 動作和編輯區的一樣。執行時把預覽裡選的那一段對回原文（`data-sourcepos`），切回即時預覽並選好原文，
 * 再交給助理；建議一樣標在文件裡，按「套用」才取代。
 *
 * 對回原文：先在選取範圍所在的段落（原文的那幾行）裡找選取的文字，找得到就只選那幾個字；
 * 找不到（中間有粗體、連結這類 Markdown 語法）就選那幾個段落整段。
 */
import { app } from "./context.ts";
import { parseSourcepos } from "../scroll-sync.ts";

/** 預覽裡可以用助理：只看預覽、Markdown 文件、不是 HTML 預覽。 */
export function previewSelectable(): boolean {
  return app.view === "preview" && app.cur.kind === "markdown" && !app.previewScroller.classList.contains("html-mode");
}

/** 節點所在、最裡層帶 `data-sourcepos` 的元素的行號範圍（1 起算）。 */
function linesOf(node: Node | null): { start: number; end: number } | null {
  const el = node instanceof Element ? node : node?.parentElement;
  const block = el?.closest<HTMLElement>("[data-sourcepos]");
  return block && app.previewEl.contains(block) ? parseSourcepos(block.getAttribute("data-sourcepos")) : null;
}

/**
 * 原文第 `start`～`end` 行（1 起算）裡，選取的文字 `text` 在哪裡。找得到（前後空白不算）就是那幾個字，
 * 找不到就是那幾行整段（不含最後的換行）。
 */
export function sourceRange(doc: string, start: number, end: number, text: string): { from: number; to: number } {
  const lines = doc.split("\n");
  const first = Math.max(1, Math.min(start, lines.length));
  const last = Math.max(first, Math.min(end, lines.length));
  let from = 0;
  for (let i = 0; i < first - 1; i++) from += lines[i].length + 1;
  let to = from;
  for (let i = first - 1; i < last; i++) to += lines[i].length + 1;
  to -= 1;
  const want = text.trim();
  const at = want ? doc.slice(from, to).indexOf(want) : -1;
  return at >= 0 ? { from: from + at, to: from + at + want.length } : { from, to };
}

/** 預覽裡選取的範圍對到的原文位置（沒有選取、不在預覽裡時是 null）。 */
function selectedSource(): { from: number; to: number } | null {
  if (!previewSelectable()) return null;
  const s = document.getSelection();
  if (!s || s.isCollapsed || !s.rangeCount || !s.toString().trim()) return null;
  const a = linesOf(s.anchorNode);
  const b = linesOf(s.focusNode);
  if (!a || !b) return null;
  const doc = app.editor.view.state.doc.toString();
  return sourceRange(doc, Math.min(a.start, b.start), Math.max(a.end, b.end), s.toString());
}

/** 浮出按鈕時記下的原文位置：打開選單時預覽的選取範圍可能被取消，執行時用這個。 */
let remembered: { from: number; to: number; tab: unknown } | null = null;

/** 記下預覽裡目前選取的範圍對到的原文位置；對不回去時回傳 false（不浮出按鈕）。 */
export function trackPreviewSelection(): boolean {
  const range = selectedSource();
  remembered = range && { ...range, tab: app.active };
  return !!range;
}

/**
 * 執行助理的動作之前：把預覽裡選的文字對回原文，切到即時預覽並選好。對不回去時回傳 false（不執行）。
 */
export function selectPreviewInEditor(): boolean {
  const range = remembered?.tab === app.active ? remembered : null;
  remembered = null;
  if (!range || !previewSelectable()) return false;
  app.setView("live");
  const view = app.editor.view;
  view.dispatch({ selection: { anchor: range.from, head: range.to }, scrollIntoView: true });
  view.focus();
  return true;
}
