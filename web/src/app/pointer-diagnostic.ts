/**
 * 「說明：診斷游標閃爍…」：Windows 版滑鼠停在選取文字時浮出的格式列按鈕上，手指游標會很快地閃，
 * 在其他環境重現不出來，桌面版又沒有開發者工具。這個指令在使用者的電腦上記錄幾秒鐘內畫面上發生的事，
 * 整理成文字放到剪貼簿，貼給開發者找原因。
 *
 * 執行後先等幾秒（讓使用者選取文字、把滑鼠停到按鈕上），接著記錄：
 * - 畫面的變動（MutationObserver，依元素與屬性合計次數，附幾個值），通知本身的變動不算；
 * - 滑鼠、焦點、捲動等事件的次數（pointerover／out 附上是哪個元素）；
 * - 編輯器的交易、更新、要求量測的次數；
 * - 浮動格式列的位置與大小變了幾次、IntersectionObserver／ResizeObserver 觸發幾次；
 * - 每個畫格滑鼠下面是哪個元素、它的游標樣式（有變才記）。
 * 只記錄元素的標籤、id、class 與屬性的值（截短），不記文件內容。
 */
import { t } from "../i18n.ts";
import { toast } from "../ui/toast.ts";
import { app } from "./context.ts";

/** 開始記錄前等多久（毫秒）：讓使用者選取文字、把滑鼠移到按鈕上。 */
const WAIT = 4000;
/** 記錄多久（毫秒）。 */
const RECORD = 8000;

const EVENTS = [
  "pointerover",
  "pointerout",
  "pointermove",
  "mousemove",
  "mouseover",
  "mouseout",
  "scroll",
  "focusin",
  "focusout",
  "selectionchange",
  "resize",
  "wheel",
  "blur",
  "focus",
];

/** 元素的簡短描述：標籤#id.class（最多三個 class）。 */
export function describe(node: Node | null): string {
  if (!node) return "(none)";
  if (!(node instanceof Element)) return node.nodeName;
  const id = node.id ? `#${node.id}` : "";
  const classes = [...node.classList].slice(0, 3).map((c) => `.${c}`).join("");
  return `${node.tagName.toLowerCase()}${id}${classes}`;
}

class Tally {
  counts = new Map<string, number>();
  samples = new Map<string, string[]>();
  add(key: string, sample?: string): void {
    this.counts.set(key, (this.counts.get(key) ?? 0) + 1);
    if (sample === undefined) return;
    const list = this.samples.get(key) ?? [];
    if (list.length < 3 && !list.includes(sample)) list.push(sample);
    this.samples.set(key, list);
  }
  lines(): string[] {
    return [...this.counts]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 40)
      .map(([key, n]) => {
        const s = this.samples.get(key);
        return `  ${n}× ${key}${s?.length ? `  [${s.join(" | ")}]` : ""}`;
      });
  }
}

/** 記錄一段時間，回傳整理好的文字。`at`：開始時滑鼠的位置（停著不動時不會有事件告訴我們在哪裡）。 */
export async function recordPointer(ms: number, at: { x: number; y: number } | null = null): Promise<string> {
  const start = performance.now();
  const mutations = new Tally();
  const events = new Tally();
  const editor = { dispatch: 0, update: 0, measure: 0 };
  const bubbleInfo = { io: 0, ro: 0, rects: new Set<string>(), seen: 0 };
  const under: string[] = [];
  let pointer = at;

  const skip = (n: Node) => n instanceof Element && !!n.closest(".toast, #toasts, .toasts");
  const observer = new MutationObserver((records) => {
    for (const r of records) {
      if (skip(r.target)) continue;
      const attr = r.attributeName;
      const value = attr && r.target instanceof Element ? (r.target.getAttribute(attr) ?? "(removed)").slice(0, 60) : undefined;
      mutations.add(`${describe(r.target)} ${r.type}${attr ? ` ${attr}` : ""}`, value);
    }
  });
  observer.observe(document.documentElement, { subtree: true, attributes: true, childList: true, characterData: true });

  const onEvent = (e: Event) => {
    if (e instanceof PointerEvent || e instanceof MouseEvent) pointer = { x: e.clientX, y: e.clientY };
    const withTarget = e.type === "pointerover" || e.type === "pointerout" || e.type === "mouseover" || e.type === "mouseout";
    events.add(withTarget ? `${e.type} ${describe(e.target as Node)}` : e.type);
  };
  for (const type of EVENTS) window.addEventListener(type, onEvent, { capture: true, passive: true });
  document.addEventListener("selectionchange", onEvent);

  // 編輯器：包住 dispatch／update／requestMeasure 計數，結束時還原。
  const view = app.editor.view as unknown as Record<"dispatch" | "update" | "requestMeasure", (...a: unknown[]) => unknown>;
  const originals = { dispatch: view.dispatch, update: view.update, requestMeasure: view.requestMeasure };
  view.dispatch = (...a) => (editor.dispatch++, originals.dispatch.apply(view, a));
  view.update = (...a) => (editor.update++, originals.update.apply(view, a));
  view.requestMeasure = (...a) => (editor.measure++, originals.requestMeasure.apply(view, a));

  let watched: Element | null = null;
  const io = new IntersectionObserver(() => bubbleInfo.io++, { threshold: [0, 0.25, 0.5, 0.75, 0.99, 1] });
  const ro = new ResizeObserver(() => bubbleInfo.ro++);

  let frame = 0;
  const tick = () => {
    const bubble = document.querySelector(".cm-format-bubble");
    if (bubble !== watched) {
      if (watched) (io.unobserve(watched), ro.unobserve(watched));
      if (bubble) (io.observe(bubble), ro.observe(bubble), bubbleInfo.seen++);
      watched = bubble;
    }
    if (bubble) {
      const r = bubble.getBoundingClientRect();
      bubbleInfo.rects.add(`${r.left.toFixed(2)},${r.top.toFixed(2)} ${r.width.toFixed(2)}x${r.height.toFixed(2)}`);
    }
    if (pointer) {
      const el = document.elementFromPoint(pointer.x, pointer.y);
      const button = el?.closest("button");
      const inside = button && button !== el ? ` < ${describe(button)}` : "";
      const entry = `${describe(el)}${inside} cursor=${el ? getComputedStyle(el).cursor : "-"}`;
      if (under.at(-1)?.replace(/ ×\d+$/, "") === entry) {
        const last = under.pop()!;
        const n = Number(/ ×(\d+)$/.exec(last)?.[1] ?? 1) + 1;
        under.push(`${entry} ×${n}`);
      } else if (under.length < 60) under.push(entry);
    }
    frame = requestAnimationFrame(tick);
  };
  frame = requestAnimationFrame(tick);

  await new Promise((r) => setTimeout(r, ms));

  cancelAnimationFrame(frame);
  observer.disconnect();
  io.disconnect();
  ro.disconnect();
  for (const type of EVENTS) window.removeEventListener(type, onEvent, { capture: true });
  document.removeEventListener("selectionchange", onEvent);
  Object.assign(view, originals);

  const seconds = ((performance.now() - start) / 1000).toFixed(1);
  return [
    `oMarker ${__APP_VERSION__}`,
    navigator.userAgent,
    `devicePixelRatio=${devicePixelRatio} window=${innerWidth}x${innerHeight} kind=${app.cur.kind} view=${app.view} focus=${document.hasFocus()}`,
    `recorded ${seconds}s`,
    "",
    `[editor] dispatch=${editor.dispatch} update=${editor.update} requestMeasure=${editor.measure}`,
    `[bubble] seen=${bubbleInfo.seen} rects=${bubbleInfo.rects.size} io=${bubbleInfo.io} ro=${bubbleInfo.ro}  ${[...bubbleInfo.rects].slice(0, 5).join(" | ")}`,
    "",
    "[under pointer]",
    ...under.map((u) => `  ${u}`),
    "",
    "[events]",
    ...events.lines(),
    "",
    "[mutations]",
    ...mutations.lines(),
  ].join("\n");
}

export async function diagnosePointer(): Promise<void> {
  toast(t("請在 {n} 秒內選取一段文字，把滑鼠移到浮動格式列的「助理」上不要動，記錄 {m} 秒後會複製到剪貼簿。", { n: WAIT / 1000, m: RECORD / 1000 }), {
    duration: WAIT,
  });
  // 等待的時候就開始記滑鼠在哪裡：記錄時滑鼠停著不動，不會有移動的事件。
  let at: { x: number; y: number } | null = null;
  const move = (e: PointerEvent) => (at = { x: e.clientX, y: e.clientY });
  window.addEventListener("pointermove", move, { capture: true, passive: true });
  await new Promise((r) => setTimeout(r, WAIT));
  window.removeEventListener("pointermove", move, { capture: true });
  const text = await recordPointer(RECORD, at);
  try {
    await navigator.clipboard.writeText(text);
    toast(t("已複製診斷紀錄，請貼給開發者"), { tone: "success" });
  } catch {
    // 複製不了（視窗沒有焦點等）：開成一份文件，使用者自己複製。
    app.openDocument(t("游標診斷紀錄.txt"), text, null, { kind: "text", fromFile: false });
  }
}
