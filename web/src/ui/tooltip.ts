/**
 * 滑鼠提示：用自己畫的提示取代瀏覽器內建的 `title`（WebView2 的要停一秒多才出現，多行時也很難看）。
 *
 * - 滑鼠停在有 `title` 的元素上 0.3 秒就出現；剛看過一個提示（0.8 秒內）再移到別的按鈕上馬上出現，
 *   沿著工具列一個一個看不用每次等。
 * - 指著的時候把 `title` 暫時搬到 `data-tip`（不然內建的提示還是會跳出來），離開時放回去，
 *   所以其他程式（和測試）讀到的 `title` 不變；指著時程式改了 `title`，提示跟著換。
 * - 多行的提示：第一行粗體當標題，其餘是說明。放在元素下方，下面放不下就放上方，左右不超出視窗。
 * - 按下滑鼠、按鍵、捲動、滾輪、視窗失去焦點時收起來。觸控（Android）不顯示，照舊。
 */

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

function box(): HTMLElement {
  if (tip) return tip;
  tip = document.createElement("div");
  tip.className = "app-tip";
  tip.setAttribute("role", "tooltip");
  tip.setAttribute("popover", "manual");
  document.body.append(tip);
  return tip;
}

function render(text: string): void {
  const el = box();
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

/** 放在元素下方（放不下就上方），左右留在視窗內。 */
export function place(anchor: DOMRect, size: { width: number; height: number }, view: { width: number; height: number }): { left: number; top: number } {
  const below = anchor.bottom + GAP;
  const top = below + size.height <= view.height - EDGE ? below : Math.max(EDGE, anchor.top - GAP - size.height);
  const centered = anchor.left + anchor.width / 2 - size.width / 2;
  const left = Math.min(Math.max(EDGE, centered), Math.max(EDGE, view.width - EDGE - size.width));
  return { left, top };
}

function show(): void {
  if (!target?.isConnected) return leave();
  const text = target.dataset.tip ?? "";
  if (!text.trim()) return;
  render(text);
  const el = box();
  if (!el.matches(":popover-open")) el.showPopover();
  const { left, top } = place(target.getBoundingClientRect(), el.getBoundingClientRect(), { width: innerWidth, height: innerHeight });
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
    target.setAttribute("title", target.dataset.tip);
    delete target.dataset.tip;
  }
  target = null;
  hide();
}

function enter(el: HTMLElement): void {
  const text = el.getAttribute("title") ?? "";
  if (!text.trim()) return;
  target = el;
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
      const el = e.target instanceof Element ? e.target.closest<HTMLElement>("[title]") : null;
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
