/**
 * 標題列左邊釘選的指令：緊接在「☰」右邊的一排圖示按鈕（設定的 `activityCommands`；鍵名沿用舊版釘在左側圖示列時的，
 * 已經釘選的不用重設）。用「☰」選單項目右邊的圖釘、「☰」→「釘選常用指令…」管理（app/pin-commands.ts）。
 *
 * 釘選的指令後面是工作項目的篩選捷徑（app/work-item-views.ts；存在 work-items-panel.ts 的 `barShortcuts`），
 * 兩類之間一條細的分隔線（其中一類是空的就不畫）。
 *
 * - 可以用的寬度是「☰」右緣到搜尋框左緣（搜尋框在視窗正中間）；放不下的收進最右邊的「⋯」，點了列出其餘的指令。
 *   視窗寬度改變、釘選變動、指令能不能用改變時重新計算。
 * - 窄視窗時整排藏起來（樣式表），搜尋框優先；指令仍然可以從「☰」、指令面板執行。
 * - 指令用不到時（`when()` 回傳 false，例如沒有 Git 儲存庫時的 Git 歷史、沒開專案時的「在 Codex 開啟這個專案」）不顯示；
 *   一個都沒有時這一排不佔空間。跟著專案的指令，提示寫出是哪個專案（「在 Codex 開啟「產品筆記」」）。
 * - 放不下時照畫面由左到右的順序，放不下的（指令、篩選捷徑都一樣）收進同一個「⋯」；正在看的那一組篩選被收進去時，
 *   「⋯」用強調色。
 * - 拖曳按鈕調整順序（指令、篩選捷徑各排各的）；按右鍵可以取消釘選（篩選捷徑：改名、更新、移除）。
 *   拖到這一排外面放開不會移除。按鈕之間與右邊的空白仍然可以拖曳視窗（桌面版，見 ui/window-controls.ts）。
 * - 拖工作項目面板的標題「工作項目」時，這一排出現放置區（沒有任何按鈕、窄視窗藏起來時也出現），放下就存成篩選捷徑。
 */
import { t } from "../i18n.ts";
import { icon } from "../ui/icons.ts";
import { type MenuEntry, setupMenu } from "../ui/menu.ts";
import { floatingMenu } from "./activity-bar.ts";
import { reportError } from "./git-actions.ts";
import { HISTORY_COMMANDS, historyView, markHistoryButtons } from "./git-history.ts";
import { pinEntry } from "./pin-commands.ts";
import { app } from "./context.ts";
import { commands } from "./commands.ts";
import { SHORTCUT_DRAG_TYPE, type ViewShortcut, isViewShortcut, parseDraggedShortcut, reorderShortcuts } from "../wiki-shortcuts.ts";
import { endViewDrag, pinView, syncViewsButton, titleViewButton, viewDragging, viewEntry, viewShortcutMenu, viewShortcutShown } from "./work-item-views.ts";
import { barShortcuts, setBarShortcuts } from "./work-items-panel.ts";

/** 這一排和搜尋框之間至少留的空白。 */
const SEARCH_GAP = 8;
/** 收進「⋯」的按鈕。 */
const OVER = "title-pin-over";

let more: HTMLButtonElement | null = null;
/** 指令與篩選捷徑之間的分隔線。 */
const sep = document.createElement("span");
/** 拖面板標題「工作項目」時的放置區。 */
const drop = document.createElement("div");

const box = () => app.$("#title-pins");
const pins = () => [...box().querySelectorAll<HTMLButtonElement>(".title-pin")];
const views = () => [...box().querySelectorAll<HTMLButtonElement>(".title-view")];
/** 這一排的按鈕，照畫面由左到右：釘選的指令，然後是篩選捷徑。 */
const items = () => [...box().querySelectorAll<HTMLButtonElement>(".title-pin, .title-view")];
/** 按鈕對應的篩選捷徑（`data-index` 是在整份捷徑清單裡的位置）。 */
function viewOf(b: HTMLElement): ViewShortcut | undefined {
  const item = barShortcuts[Number(b.dataset.index)];
  return item && isViewShortcut(item) ? item : undefined;
}
const usable = (id: string) => {
  const cmd = commands.get(id);
  return !!cmd && (cmd.when?.() ?? true);
};
/** 按鈕的名稱與提示：跟著情境的說明（例如「在 Codex 開啟「產品筆記」」，換了專案跟著換），沒有就是指令的名稱。 */
function label(b: HTMLElement): void {
  const cmd = commands.get(b.dataset.command!);
  if (!cmd) return;
  const name = cmd.tip?.() ?? cmd.title;
  const reason = cmd.unavailable?.();
  b.setAttribute("aria-label", name);
  b.title = app.withKeys(name, cmd.keys) + (reason ? `\n${reason}` : "");
  b.classList.toggle("pin-muted", !!reason);
}

/** 執行釘選的指令；Git 歷史開著時再按一次是關閉。按鈕和「⋯」裡的項目結果一樣。 */
function run(id: string): void {
  if (HISTORY_COMMANDS.includes(id) && historyView?.isOpen) historyView.close();
  else void commands.run(id).catch(reportError);
}

/** 「⋯」裡列出放不下的那幾個：指令，然後是篩選捷徑（小標題隔開，完整的名稱，正在看的那一組打勾）。 */
function overflowEntries(): MenuEntry[] {
  const over = <T extends HTMLElement>(list: T[]) => list.filter((b) => b.classList.contains(OVER) && !b.hidden);
  const cmds = over(pins()).flatMap((b): MenuEntry[] => {
    const id = b.dataset.command!;
    const cmd = commands.get(id);
    return cmd ? [{ label: cmd.title, icon: cmd.icon ?? "command", run: () => run(id) }] : [];
  });
  const filters = over(views()).flatMap((b): MenuEntry[] => {
    const item = viewOf(b);
    return item ? [viewEntry(item)] : [];
  });
  return [...cmds, ...(filters.length ? [{ heading: t("工作項目的篩選") }, ...filters] : [])];
}

/** 第一次用到時建立「⋯」，並接上重新計算、拖曳排序、右鍵選單、方向鍵。 */
function setup(): HTMLButtonElement {
  if (more) return more;
  const el = box();
  const b = document.createElement("button");
  b.type = "button";
  b.id = "title-pins-more";
  b.className = "btn icon-only title-pins-more";
  b.title = t("放不下的指令與篩選捷徑");
  b.setAttribute("aria-label", t("放不下的指令與篩選捷徑"));
  b.hidden = true;
  b.append(icon("ellipsis"));
  more = b;
  setupMenu(b, commands, overflowEntries);
  sep.className = "title-pins-sep";
  sep.setAttribute("role", "separator");
  sep.setAttribute("aria-orientation", "vertical");
  sep.hidden = true;
  drop.className = "title-view-drop";
  drop.hidden = true;
  drop.title = t("放到這裡，存成篩選捷徑");
  drop.append(icon("plus"), Object.assign(document.createElement("span"), { textContent: t("存成篩選捷徑") }));
  // 「正在看的那一組顯示完整名稱」改了馬上換樣子（寬度變了，重新算放得下幾個）。
  app.settings.subscribe((_, changed) => {
    if (changed.length && !changed.includes("viewShortcutNames")) return;
    el.classList.toggle("view-names", app.settings.value.viewShortcutNames);
    layout();
  });

  // 視窗寬度（搜尋框的位置跟著變）改變時重新計算放得下幾個。
  new ResizeObserver(() => layout()).observe(app.$(".topbar"));

  el.addEventListener("contextmenu", (e) => {
    const target = (e.target as HTMLElement).closest<HTMLElement>("button");
    if (!target) return;
    e.preventDefault();
    e.stopPropagation();
    const id = target.classList.contains("title-pin") ? target.dataset.command : undefined;
    const view = target.classList.contains("title-view") ? viewOf(target) : undefined;
    const at = new DOMRect(e.clientX, e.clientY, 0, 0);
    const open = () => {
      for (const x of ["title-pin-anchor", "title-pin-anchor-popover"]) document.getElementById(x)?.remove();
      if (view) floatingMenu("title-pin-anchor", viewShortcutMenu(view)).open(at);
      else floatingMenu("title-pin-anchor", [...(id ? [pinEntry(id), "-" as const] : []), "pin-manage"]).open(at);
    };
    // Linux 在按下右鍵時就觸發 contextmenu：等放開再開，免得放開時被當成點在選單外。
    if (e.buttons & 2) window.addEventListener("pointerup", () => setTimeout(open), { once: true });
    else open();
  });

  // 拖曳按鈕調整順序（水平方向：游標在另一個按鈕的左半就插在它前面）。指令、篩選捷徑各排各的，不會排到另一類中間。
  // 拖到這一排外面放開：留在原位，不會移除（要移除用右鍵選單）。
  let dragging: HTMLElement | null = null;
  const kind = (b: HTMLElement) => (b.classList.contains("title-view") ? ".title-view" : ".title-pin");
  el.addEventListener("dragstart", (e) => {
    const pin = (e.target as HTMLElement).closest<HTMLElement>(".title-pin, .title-view");
    if (!pin || !e.dataTransfer) return;
    dragging = pin;
    e.dataTransfer.effectAllowed = "move";
    // 不帶文字，放到編輯區時才不會插入指令名稱。
    e.dataTransfer.setData("application/x-omarker-title-pin", "");
    pin.classList.add("activity-dragging");
  });
  el.addEventListener("dragover", (e) => {
    if (viewDragging()) {
      // 拖著面板標題「工作項目」：整排都可以放。
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
      drop.classList.add("over");
      return;
    }
    if (!dragging) return;
    e.preventDefault();
    const over = (e.target as HTMLElement).closest<HTMLElement>(kind(dragging));
    if (!over || over === dragging) return;
    const r = over.getBoundingClientRect();
    el.insertBefore(dragging, e.clientX < r.left + r.width / 2 ? over : over.nextSibling);
  });
  el.addEventListener("dragleave", (e) => {
    if (!el.contains(e.relatedTarget as Node)) drop.classList.remove("over");
  });
  el.addEventListener("drop", (e) => {
    if (!viewDragging()) return;
    const item = e.dataTransfer?.types.includes(SHORTCUT_DRAG_TYPE) ? parseDraggedShortcut(e.dataTransfer.getData(SHORTCUT_DRAG_TYPE)) : null;
    if (!item || !isViewShortcut(item)) return;
    e.preventDefault();
    endViewDrag();
    drop.classList.remove("over");
    pinView(item);
    refreshTitlePins();
  });
  el.addEventListener("dragend", () => {
    if (!dragging) return;
    const view = dragging.classList.contains("title-view");
    dragging.classList.remove("activity-dragging");
    dragging = null;
    if (!view) {
      app.settings.update({ activityCommands: pins().map((p) => p.dataset.command!) });
      return;
    }
    // 只改篩選捷徑之間的順序；左側圖示列的捷徑（存在同一份清單）位置不變。
    const ordered = views().flatMap((b) => viewOf(b) ?? []);
    const next = reorderShortcuts(barShortcuts, isViewShortcut, ordered);
    if (next.some((x, n) => x !== barShortcuts[n])) setBarShortcuts(next);
    else renderTitlePins();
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

/** 依設定重畫釘選的按鈕與篩選捷徑。 */
export function renderTitlePins(): void {
  const last = setup();
  const el = box();
  el.classList.toggle("view-names", app.settings.value.viewShortcutNames);
  el.replaceChildren(
    ...app.settings.value.activityCommands.flatMap((id) => {
      const cmd = commands.get(id);
      if (!cmd) return [];
      const b = document.createElement("button");
      b.type = "button";
      b.className = "btn icon-only title-pin";
      b.dataset.command = id;
      b.dataset.keysFor = id;
      // 提示用 aria-label 當名稱（見 main.ts 的 keyHint）。
      b.dataset.keysLabel = "aria";
      label(b);
      b.draggable = true;
      b.append(icon(cmd.icon ?? "command"));
      b.addEventListener("click", () => run(id));
      return [b];
    }),
    sep,
    // `data-index`：在整份捷徑清單裡的位置（清單裡還有左側圖示列的捷徑）。
    ...barShortcuts.flatMap((item, i) => (isViewShortcut(item) ? [titleViewButton(item, i)] : [])),
    drop,
    last,
  );
  markHistoryButtons();
  syncViewsButton();
  refreshTitlePins();
}

// 要先選取文字的指令（例如 AI 快速動作）：選取改變時跟著變淡或恢復。
let relabel = 0;
document.addEventListener("selectionchange", () => {
  cancelAnimationFrame(relabel);
  relabel = requestAnimationFrame(() => {
    for (const b of pins()) if (commands.get(b.dataset.command!)?.unavailable) label(b);
  });
});

/** 指令能不能用會隨著開啟的資料夾、Git 狀態改變（例如沒有 Git 儲存庫時不顯示 Git 歷史）。 */
export function refreshTitlePins(): void {
  for (const b of pins()) {
    b.hidden = !usable(b.dataset.command!);
    label(b);
  }
  layout();
}

/** 工作項目面板現在是哪一組篩選：標出來（外框，或寫著名稱的標籤）。寬度可能跟著變，重新算放得下幾個。 */
export function markTitleViews(): void {
  if (!more) return;
  let changed = false;
  for (const b of views()) {
    const item = viewOf(b);
    const on = !!item && viewShortcutShown(item);
    if (on === (b.getAttribute("aria-current") === "page")) continue;
    changed = true;
    if (on) b.setAttribute("aria-current", "page");
    else b.removeAttribute("aria-current");
  }
  syncViewsButton();
  if (changed) layout();
}

/** 算出放得下幾個（照畫面由左到右），其餘的收進「⋯」。 */
function layout(): void {
  if (!more) return;
  const el = box();
  const list = items();
  const shown = list.filter((b) => !b.hidden);
  for (const b of list) b.classList.remove(OVER);
  more.hidden = true;
  more.classList.remove("has-current");
  const dropping = viewDragging();
  drop.hidden = !dropping;
  if (!dropping) drop.classList.remove("over");
  el.classList.toggle("dropping", dropping);
  const isView = (b: HTMLElement) => b.classList.contains("title-view");
  // 分隔線：兩類都有看得到的按鈕時才畫。
  const divide = (rest: HTMLElement[]) => (sep.hidden = !(rest.some(isView) && rest.some((b) => !isView(b))));
  divide(shown);
  el.hidden = !shown.length && !dropping;
  // 沒有釘選；或窄視窗（樣式表把整排藏起來）。
  if (!shown.length || !el.getClientRects().length) return;
  const left = el.getBoundingClientRect().left;
  // 右邊的界線：搜尋框的左緣（看不到搜尋框時是右上角的按鈕）。
  const edges = [app.$("#title-search"), app.$(".top-actions")].filter((x) => x.getClientRects().length > 0).map((x) => x.getBoundingClientRect().left);
  const gap = parseFloat(getComputedStyle(el).columnGap) || 0;
  // 放置區出現時一定要看得到：先保留它的寬度。
  const avail = Math.min(...edges, window.innerWidth) - SEARCH_GAP - left - (dropping ? drop.offsetWidth + gap : 0);
  // 按鈕的寬度不一樣（寫著名稱的標籤比較寬）：看每一個的右緣。
  const right = (b: HTMLElement) => b.getBoundingClientRect().right - left;
  if (right(shown[shown.length - 1]) <= avail) return;
  more.hidden = false;
  const room = avail - more.offsetWidth - gap;
  const first = shown.findIndex((b) => right(b) > room);
  const keep = first < 0 ? shown.length : first;
  for (const b of shown.slice(keep)) b.classList.add(OVER);
  divide(shown.slice(0, keep));
  // 正在看的那一組被收進「⋯」：「⋯」用強調色，看得出目前套用著某一組。
  more.classList.toggle("has-current", shown.slice(keep).some((b) => b.getAttribute("aria-current") === "page"));
}
