/**
 * 標題列左邊釘選的指令：緊接在「☰」右邊的一排圖示按鈕（設定的 `activityCommands`；鍵名沿用舊版釘在左側圖示列時的，
 * 已經釘選的不用重設）。用「☰」選單項目右邊的圖釘、「☰」→「釘選常用指令…」管理（app/pin-commands.ts）。
 *
 * - 可以用的寬度是「☰」右緣到搜尋框左緣（搜尋框在視窗正中間）；放不下的收進最右邊的「⋯」，點了列出其餘的指令。
 *   視窗寬度改變、釘選變動、指令能不能用改變時重新計算。
 * - 窄視窗時整排藏起來（樣式表），搜尋框優先；指令仍然可以從「☰」、指令面板執行。
 * - 指令用不到時（`when()` 回傳 false，例如沒有 Git 儲存庫時的 Git 歷史）不顯示；一個都沒有時這一排不佔空間。
 * - 拖曳按鈕調整順序；按右鍵可以取消釘選。按鈕之間與右邊的空白仍然可以拖曳視窗（桌面版，見 ui/window-controls.ts）。
 */
import { t } from "../i18n.ts";
import { icon } from "../ui/icons.ts";
import { type MenuEntry, setupMenu } from "../ui/menu.ts";
import { floatingMenu } from "./activity-bar.ts";
import { reportError } from "./git-actions.ts";
import { HISTORY_COMMANDS, historyView, markHistoryButtons } from "./git-history.ts";
import { pinEntries } from "./pin-commands.ts";
import { app } from "./context.ts";
import { commands } from "./commands.ts";

/** 這一排和搜尋框之間至少留的空白。 */
const SEARCH_GAP = 8;
/** 收進「⋯」的按鈕。 */
const OVER = "title-pin-over";

let more: HTMLButtonElement | null = null;

const box = () => app.$("#title-pins");
const pins = () => [...box().querySelectorAll<HTMLButtonElement>(".title-pin")];
const usable = (id: string) => {
  const cmd = commands.get(id);
  return !!cmd && (cmd.when?.() ?? true);
};

/** 執行釘選的指令；Git 歷史開著時再按一次是關閉。按鈕和「⋯」裡的項目結果一樣。 */
function run(id: string): void {
  if (HISTORY_COMMANDS.includes(id) && historyView?.isOpen) historyView.close();
  else void commands.run(id).catch(reportError);
}

/** 「⋯」裡列出的指令：放不下的那幾個。 */
function overflowEntries(): MenuEntry[] {
  return pins()
    .filter((b) => b.classList.contains(OVER) && !b.hidden)
    .flatMap((b) => {
      const id = b.dataset.command!;
      const cmd = commands.get(id);
      return cmd ? [{ label: cmd.title, icon: cmd.icon ?? "command", run: () => run(id) }] : [];
    });
}

/** 第一次用到時建立「⋯」，並接上重新計算、拖曳排序、右鍵選單、方向鍵。 */
function setup(): HTMLButtonElement {
  if (more) return more;
  const el = box();
  const b = document.createElement("button");
  b.type = "button";
  b.id = "title-pins-more";
  b.className = "btn icon-only title-pins-more";
  b.title = t("其他釘選的指令");
  b.setAttribute("aria-label", t("其他釘選的指令"));
  b.hidden = true;
  b.append(icon("ellipsis"));
  more = b;
  setupMenu(b, commands, overflowEntries);

  // 視窗寬度（搜尋框的位置跟著變）改變時重新計算放得下幾個。
  new ResizeObserver(() => layout()).observe(app.$(".topbar"));

  el.addEventListener("contextmenu", (e) => {
    const target = (e.target as HTMLElement).closest<HTMLElement>("button");
    if (!target) return;
    e.preventDefault();
    e.stopPropagation();
    const id = target.classList.contains("title-pin") ? target.dataset.command : undefined;
    const at = new DOMRect(e.clientX, e.clientY, 0, 0);
    const open = () => {
      for (const x of ["title-pin-anchor", "title-pin-anchor-popover"]) document.getElementById(x)?.remove();
      floatingMenu("title-pin-anchor", [...(id ? [...pinEntries(id), "-" as const] : []), "activity-add", "pin-manage"]).open(at);
    };
    // Linux 在按下右鍵時就觸發 contextmenu：等放開再開，免得放開時被當成點在選單外。
    if (e.buttons & 2) window.addEventListener("pointerup", () => setTimeout(open), { once: true });
    else open();
  });

  // 拖曳按鈕調整順序（水平方向：游標在另一個按鈕的左半就插在它前面）。
  let dragging: HTMLElement | null = null;
  el.addEventListener("dragstart", (e) => {
    const pin = (e.target as HTMLElement).closest<HTMLElement>(".title-pin");
    if (!pin || !e.dataTransfer) return;
    dragging = pin;
    e.dataTransfer.effectAllowed = "move";
    // 不帶文字，放到編輯區時才不會插入指令名稱。
    e.dataTransfer.setData("application/x-omarker-title-pin", "");
    pin.classList.add("activity-dragging");
  });
  el.addEventListener("dragover", (e) => {
    if (!dragging) return;
    e.preventDefault();
    const over = (e.target as HTMLElement).closest<HTMLElement>(".title-pin");
    if (!over || over === dragging) return;
    const r = over.getBoundingClientRect();
    el.insertBefore(dragging, e.clientX < r.left + r.width / 2 ? over : over.nextSibling);
  });
  el.addEventListener("dragend", () => {
    if (!dragging) return;
    dragging.classList.remove("activity-dragging");
    dragging = null;
    app.settings.update({ activityCommands: pins().map((p) => p.dataset.command!) });
  });

  // 工具列：← → 在按鈕之間移動，Home、End 到第一個、最後一個。
  el.addEventListener("keydown", (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    const shown = [...el.querySelectorAll<HTMLButtonElement>("button")].filter((x) => x.getClientRects().length > 0);
    const i = shown.indexOf(document.activeElement as HTMLButtonElement);
    if (i < 0) return;
    const to = e.key === "ArrowRight" ? i + 1 : e.key === "ArrowLeft" ? i - 1 : e.key === "Home" ? 0 : e.key === "End" ? shown.length - 1 : -1;
    if (to < 0 || to >= shown.length || to === i) return;
    e.preventDefault();
    shown[to].focus();
  });
  return b;
}

/** 依設定重畫釘選的按鈕。 */
export function renderTitlePins(): void {
  const last = setup();
  box().replaceChildren(
    ...app.settings.value.activityCommands.flatMap((id) => {
      const cmd = commands.get(id);
      if (!cmd) return [];
      const b = document.createElement("button");
      b.type = "button";
      b.className = "btn icon-only title-pin";
      b.dataset.command = id;
      b.dataset.keysFor = id;
      b.title = app.withKeys(cmd.title, cmd.keys);
      b.setAttribute("aria-label", cmd.title);
      b.draggable = true;
      b.append(icon(cmd.icon ?? "command"));
      b.addEventListener("click", () => run(id));
      return [b];
    }),
    last,
  );
  markHistoryButtons();
  refreshTitlePins();
}

/** 指令能不能用會隨著開啟的資料夾、Git 狀態改變（例如沒有 Git 儲存庫時不顯示 Git 歷史）。 */
export function refreshTitlePins(): void {
  for (const b of pins()) b.hidden = !usable(b.dataset.command!);
  layout();
}

/** 算出放得下幾個，其餘的收進「⋯」。 */
function layout(): void {
  if (!more) return;
  const el = box();
  const list = pins();
  const shown = list.filter((b) => !b.hidden);
  for (const b of list) b.classList.remove(OVER);
  more.hidden = true;
  el.hidden = shown.length === 0;
  // 沒有釘選；或窄視窗（樣式表把整排藏起來）。
  if (!shown.length || !el.getClientRects().length) return;
  const left = el.getBoundingClientRect().left;
  // 右邊的界線：搜尋框的左緣（看不到搜尋框時是右上角的按鈕）。
  const edges = [app.$("#title-search"), app.$(".top-actions")].filter((x) => x.getClientRects().length > 0).map((x) => x.getBoundingClientRect().left);
  const avail = Math.min(...edges, window.innerWidth) - SEARCH_GAP - left;
  const gap = parseFloat(getComputedStyle(el).columnGap) || 0;
  const step = shown[0].offsetWidth + gap;
  if (shown.length * step - gap <= avail) return;
  more.hidden = false;
  const keep = Math.max(0, Math.floor((avail - more.offsetWidth) / step));
  for (const b of shown.slice(keep)) b.classList.add(OVER);
}
