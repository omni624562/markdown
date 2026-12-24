/**
 * 拖曳調整先後（Sprint 進度的上層與底下的項目）：按住把手拖，綠線是放下的位置，按 Esc 取消；
 * 把手選取時按 ↑ ↓ 一次移一格。這裡只管操作，存到伺服器由呼叫端做。
 */
import { t } from "../i18n.ts";
import { icon } from "../ui/icons.ts";

/** 移動超過幾像素才算拖曳（只是點一下不算）。 */
const START = 4;
/** 離捲動區上下緣多近時自動捲動、一次捲多少。 */
const EDGE = 56;
const SPEED = 12;

let active = false;
let waiting: (() => void) | null = null;

/** 拖曳中不要重畫（畫面換掉就拖不下去了）：先記著，放下之後再做。拖曳中回傳 true。 */
export function afterDrag(run: () => void): boolean {
  if (active) waiting = run;
  return active;
}

/**
 * 一個把手。`el` 是要移動的那一塊；`siblings()` 是同一層的所有塊（照目前的先後，含自己）；
 * `move(from, to)`：放下時呼叫，`to` 是移動之後的位置。
 */
export function dragHandle(opts: { id: number; el: HTMLElement; siblings: () => HTMLElement[]; move: (from: number, to: number) => void }): HTMLElement {
  const handle = document.createElement("button");
  handle.type = "button";
  handle.className = "sr-grip";
  handle.dataset.grip = String(opts.id);
  handle.dataset.keep = `grip:${opts.id}`;
  handle.title = t("拖曳調整順序（也可以按 ↑ ↓）");
  handle.setAttribute("aria-label", t("調整 {id} 的順序", { id: opts.id }));
  handle.append(icon("grip-vertical"));
  handle.addEventListener("keydown", (e) => {
    const step = e.key === "ArrowUp" ? -1 : e.key === "ArrowDown" ? 1 : 0;
    if (!step || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
    e.preventDefault();
    const list = opts.siblings();
    const from = list.indexOf(opts.el);
    const to = from + step;
    if (from >= 0 && to >= 0 && to < list.length) opts.move(from, to);
  });
  handle.addEventListener("pointerdown", (e) => {
    if (e.button === 0 && !active) drag(e, handle, opts);
  });
  return handle;
}

function drag(down: PointerEvent, handle: HTMLElement, opts: { el: HTMLElement; siblings: () => HTMLElement[]; move: (from: number, to: number) => void }): void {
  const { el } = opts;
  const scroller = el.closest<HTMLElement>(".issue-scroll");
  const list = opts.siblings();
  const from = list.indexOf(el);
  if (from < 0) return;
  let ghost: HTMLElement | null = null;
  const line = document.createElement("div");
  line.className = "sr-drop";
  let to = from;
  let y = down.clientY;
  let frame = 0;
  const grab = down.clientY - el.getBoundingClientRect().top;

  /** 放下的位置：游標在幾個（不含自己）的中線下面。綠線畫在那個縫隙上。 */
  const place = () => {
    to = list.filter((x) => {
      const r = x.getBoundingClientRect();
      return x !== el && y > r.top + r.height / 2;
    }).length;
    // 往上移：線在那一塊的上緣；往下移：在下緣；沒有移動：在自己的上緣。
    const r = list[to].getBoundingClientRect();
    const gap = el.classList.contains("sr-card") ? 6 : 0;
    line.style.top = `${to <= from ? r.top - gap : r.bottom + gap}px`;
    line.style.left = `${r.left}px`;
    line.style.width = `${r.width}px`;
    ghost!.style.top = `${y - Math.min(grab, 28)}px`;
  };
  const tick = () => {
    if (scroller) {
      const r = scroller.getBoundingClientRect();
      const dy = y < r.top + EDGE ? -SPEED : y > r.bottom - EDGE ? SPEED : 0;
      if (dy) {
        scroller.scrollTop += dy;
        place();
      }
    }
    frame = requestAnimationFrame(tick);
  };
  const move = (e: PointerEvent) => {
    if (e.pointerId !== down.pointerId) return;
    y = e.clientY;
    if (!ghost) {
      if (Math.hypot(e.clientX - down.clientX, y - down.clientY) < START) return;
      const r = el.getBoundingClientRect();
      ghost = el.cloneNode(true) as HTMLElement;
      // 只帶著上層那一行走，底下的項目不用跟著（太高會蓋住要放的地方）。
      for (const x of ghost.querySelectorAll(".sr-rows")) x.remove();
      ghost.classList.add("sr-ghost");
      ghost.inert = true;
      ghost.style.left = `${r.left + 12}px`;
      ghost.style.width = `${r.width - 24}px`;
      (el.closest(".sr-page") ?? document.body).append(line, ghost);
      el.classList.add("sr-dragging");
      document.documentElement.classList.add("sr-drag-on");
      active = true;
      frame = requestAnimationFrame(tick);
    }
    place();
  };
  const finish = (drop: boolean) => {
    cancelAnimationFrame(frame);
    removeEventListener("pointermove", move);
    removeEventListener("pointerup", up);
    removeEventListener("pointercancel", cancel);
    removeEventListener("blur", cancel);
    removeEventListener("keydown", key, true);
    const dragged = !!ghost;
    ghost?.remove();
    line.remove();
    el.classList.remove("sr-dragging");
    document.documentElement.classList.remove("sr-drag-on");
    active = false;
    const later = waiting;
    waiting = null;
    if (dragged && drop && to !== from) opts.move(from, to);
    else {
      later?.();
      if (!dragged) handle.focus();
    }
  };
  const up = (e: PointerEvent) => void (e.pointerId === down.pointerId && finish(true));
  const cancel = () => finish(false);
  const key = (e: KeyboardEvent) => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    finish(false);
  };
  down.preventDefault();
  addEventListener("pointermove", move);
  addEventListener("pointerup", up);
  addEventListener("pointercancel", cancel);
  addEventListener("blur", cancel);
  addEventListener("keydown", key, true);
}
