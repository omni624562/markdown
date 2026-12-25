/**
 * 滑鼠提示：用自己畫的提示取代瀏覽器內建的 `title`（WebView2 的要停一秒多才出現，多行時也很難看）。
 *
 * - 滑鼠停在有 `title` 的元素上 0.3 秒就出現；剛看過一個提示（0.8 秒內）再移到別的按鈕上馬上出現，
 *   沿著工具列一個一個看不用每次等。
 * - 指著的時候把 `title` 暫時搬到 `data-tip`（不然內建的提示還是會跳出來），離開時放回去，
 *   所以其他程式（和測試）讀到的 `title` 不變；指著時程式改了 `title`，提示跟著換。
 * - 多行的提示：第一行粗體當標題，其餘是說明。放在元素下方，下面放不下就放上方，左右不超出視窗。
 *   一行的短提示對齊元素的中間；多行的提示和卡片比元素寬很多，對齊元素的左邊（從指著的地方往右展開，不會蓋到左邊）。
 * - 按鈕的選單開著時不顯示：提示會蓋住選單（例如篩選選單最上面的搜尋框）。
 * - 按下滑鼠、按鍵、捲動、滾輪、視窗失去焦點時收起來。觸控（Android）不顯示，照舊。
 * - 元素有 `data-tip-badge`（捷徑圖示上的字）時改成卡片：標題列帶著捷徑的顏色（`data-tip-hue`）與圖示，
 *   下面每一行「欄位：值」左右兩欄對齊（標題列的篩選捷徑）。
 * - 提示大半是畫面上已經看得到的字時不顯示（工作項目的卡片、通知與歷史的清單、「專案：產品」這種下拉選單），
 *   被截掉的標題也一樣；內建的提示也不會跳出來。圖示按鈕、多行的說明照常顯示。
 * - 例外是 `CLIPPED` 列的幾種名稱（分頁、大綱、Wiki 的頁面樹、清單上方的件數、勾選選單的選項）：真的被截掉時才顯示完整的，
 *   沒有 `title` 的就用它自己的文字；沒被截掉就不顯示。
 */

/** 名稱被截掉時，滑鼠移上去看得到完整內容的元素。 */
const CLIPPED = "#outline-list a, .tab, .workitems-statusrow .workitems-status, .wiki-page, .multi-select-item";

/** 這個元素（或裡面的文字）是不是真的被截掉了。 */
function clipped(el: HTMLElement): boolean {
  for (const e of [el, ...el.querySelectorAll<HTMLElement>("*")]) {
    if (e.scrollWidth <= e.clientWidth + 1 && e.scrollHeight <= e.clientHeight + 1) continue;
    const s = getComputedStyle(e);
    if (e.scrollWidth > e.clientWidth + 1 ? s.overflowX !== "visible" : s.overflowY === "hidden") return true;
  }
  return false;
}

/** 停多久才出現（毫秒）。 */
const DELAY = 300;
/** 剛收起一個提示後，多久之內指到別的元素馬上出現。 */
const WARM = 800;
/** 和元素之間的距離、離視窗邊緣至少多遠。 */
const GAP = 6;
const EDGE = 8;

let tip: HTMLElement | null = null;
let target: HTMLElement | null = null;
let timer = 0;
let lastHidden = 0;
let observer: MutationObserver | null = null;
/** 提示的內容是元素自己的文字（它本來沒有 `title`）：離開時不用放回去。 */
let fromText = false;

function box(): HTMLElement {
  if (tip) return tip;
  tip = document.createElement("div");
  tip.className = "app-tip";
  tip.setAttribute("role", "tooltip");
  tip.setAttribute("popover", "manual");
  document.body.append(tip);
  return tip;
}

/** 「專案：產品」→ ["專案", "產品"]；沒有冒號時欄位是空的。 */
export function splitField(line: string): [string, string] {
  const m = /^(.+?)(?:：|: )(.*)$/.exec(line);
  return m ? [m[1], m[2]] : ["", line];
}

const squash = (s: string): string => s.replace(/\s+/g, "");

/** 兩段字最長的共同片段有幾個字。 */
function overlap(a: string, b: string): number {
  let best = 0;
  let prev = new Array<number>(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i++) {
    const row = new Array<number>(b.length + 1).fill(0);
    for (let j = 1; j <= b.length; j++) if (a[i - 1] === b[j - 1]) best = Math.max(best, (row[j] = prev[j - 1] + 1));
    prev = row;
  }
  return best;
}

/**
 * 一行的提示大半是畫面上已經看得到的字：值（「欄位：值」的值，或整行）整段看得到，
 * 或和看得到的字有一大段（8 個字以上）一樣（被截掉的標題、「和 11月19日 上午9:28 的版本比較」）。
 */
export function repeatsVisible(text: string, visible: string): boolean {
  if (text.includes("\n")) return false;
  const value = squash(splitField(text.trim())[1]);
  const shown = squash(visible);
  if (!value || !shown) return false;
  return overlap(value, shown) >= Math.min(8, value.length);
}

/** 元素上看得到的字（下拉選單是選到的那一項）。 */
function visibleText(el: HTMLElement): string {
  return el instanceof HTMLSelectElement ? (el.selectedOptions[0]?.text ?? "") : (el.textContent ?? "");
}

/** 卡片：彩色標題列（圖示＋名稱），下面欄位與值兩欄對齊。 */
function renderCard(el: HTMLElement, text: string, badge: string, hue: string): void {
  const [first, ...rest] = text.split("\n");
  el.classList.add("app-tip-card");
  el.style.setProperty("--hue", hue || "210");
  const head = document.createElement("div");
  head.className = "app-tip-head";
  const mark = document.createElement("span");
  mark.className = "wiki-badge";
  mark.textContent = badge;
  const name = document.createElement("span");
  name.textContent = first;
  head.append(mark, name);
  el.replaceChildren(head);
  if (!rest.length) return;
  const grid = document.createElement("div");
  grid.className = "app-tip-fields";
  for (const line of rest) {
    const [key, value] = splitField(line);
    const k = document.createElement("span");
    k.textContent = key;
    const v = document.createElement("span");
    v.textContent = value;
    grid.append(k, v);
  }
  el.append(grid);
}

function render(text: string, anchor: HTMLElement): void {
  const el = box();
  const badge = anchor.dataset.tipBadge;
  el.classList.remove("app-tip-card");
  if (badge) return renderCard(el, text, badge, anchor.dataset.tipHue ?? "");
  const [first, ...rest] = text.split("\n");
  const head = document.createElement("div");
  head.className = rest.length ? "app-tip-title" : "";
  head.textContent = first;
  el.replaceChildren(head);
  if (rest.length) {
    const body = document.createElement("div");
    body.className = "app-tip-body";
    body.textContent = rest.join("\n");
    el.append(body);
  }
}

/** 放在元素下方（放不下就上方），左右留在視窗內；`start` 時左邊和元素對齊，不然對齊中間。 */
export function place(
  anchor: DOMRect,
  size: { width: number; height: number },
  view: { width: number; height: number },
  align: "center" | "start" = "center",
): { left: number; top: number } {
  const below = anchor.bottom + GAP;
  const top = below + size.height <= view.height - EDGE ? below : Math.max(EDGE, anchor.top - GAP - size.height);
  const wanted = align === "start" ? anchor.left : anchor.left + anchor.width / 2 - size.width / 2;
  const left = Math.min(Math.max(EDGE, wanted), Math.max(EDGE, view.width - EDGE - size.width));
  return { left, top };
}

function show(): void {
  if (!target?.isConnected) return leave();
  const text = target.dataset.tip ?? "";
  if (!text.trim()) return;
  if (target.hasAttribute("aria-haspopup") && target.getAttribute("aria-expanded") === "true") return hide();
  const cut = target.matches(CLIPPED) && clipped(target);
  if (fromText && !cut) return hide();
  if (!cut && !target.dataset.tipBadge && repeatsVisible(text, visibleText(target))) return hide();
  render(text, target);
  const el = box();
  if (!el.matches(":popover-open")) el.showPopover();
  const align = target.dataset.tipBadge || text.includes("\n") ? "start" : "center";
  const { left, top } = place(target.getBoundingClientRect(), el.getBoundingClientRect(), { width: innerWidth, height: innerHeight }, align);
  el.style.left = `${left}px`;
  el.style.top = `${top}px`;
}

function hide(): void {
  if (tip?.matches(":popover-open")) {
    tip.hidePopover();
    lastHidden = Date.now();
  }
}

/** 放回 `title`、收起提示。 */
function leave(): void {
  clearTimeout(timer);
  observer?.disconnect();
  if (target && target.dataset.tip !== undefined) {
    if (!fromText) target.setAttribute("title", target.dataset.tip);
    delete target.dataset.tip;
  }
  target = null;
  fromText = false;
  hide();
}

function enter(el: HTMLElement): void {
  const own = el.getAttribute("title");
  const text = own?.trim() ? own : el.matches(CLIPPED) ? (el.textContent ?? "").trim() : "";
  if (!text.trim()) return;
  target = el;
  fromText = !own?.trim();
  el.dataset.tip = text;
  el.removeAttribute("title");
  // 指著的時候程式改了 title（例如「讀取中…」變成結果）：換成新的內容。
  observer ??= new MutationObserver(() => {
    if (!target) return;
    const next = target.getAttribute("title");
    if (next === null) return;
    target.dataset.tip = next;
    target.removeAttribute("title");
    if (tip?.matches(":popover-open")) show();
  });
  observer.observe(el, { attributes: true, attributeFilter: ["title"] });
  timer = window.setTimeout(show, Date.now() - lastHidden < WARM ? 0 : DELAY);
}

export function initTooltips(): void {
  document.addEventListener(
    "pointerover",
    (e) => {
      if (e.pointerType !== "mouse") return;
      const el = e.target instanceof Element ? e.target.closest<HTMLElement>(`[title], ${CLIPPED}`) : null;
      if (el === target || (el === null && target?.contains(e.target as Node))) return;
      leave();
      if (el) enter(el);
    },
    true,
  );
  document.addEventListener(
    "pointerout",
    (e) => {
      if (target && !(e.relatedTarget instanceof Node && target.contains(e.relatedTarget))) leave();
    },
    true,
  );
  for (const type of ["pointerdown", "keydown", "wheel", "scroll"]) document.addEventListener(type, leave, true);
  window.addEventListener("blur", leave);
}
