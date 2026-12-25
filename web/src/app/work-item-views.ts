/**
 * 工作項目面板的「一組篩選」放到標題列當捷徑：記住專案、Sprint、人、區域、類型、狀態與排列方式，
 * 點一下就打開工作項目面板並套用那一組（例如一個看申請單、一個看本週的 Sprint）。
 *
 * - 畫在標題列釘選的指令後面（那一排的版面、放不下時收進「⋯」、拖曳排序在 title-pins.ts）：名稱第一個字的彩色方塊，
 *   面板現在就是這一組時加上外框；設定 `viewShortcutNames` 開著時，正在看的那一組換成寫著名稱的標籤。
 * - 建立：把面板標題「工作項目」拖到標題列，或按面板標題列的圖釘。右鍵可以改名、更新成目前的篩選、移除。
 * - 面板標題列的圖釘：有存好的篩選時是一個選單（選一組套用、把目前的篩選存成捷徑、整理），
 *   窄視窗（標題列那一排藏起來）與手機版面也用得到；還沒有任何一組時按了直接存。
 * - 資料格式在 wiki-shortcuts.ts（ViewShortcut），和左側圖示列的其他捷徑存在同一份清單（work-items-panel.ts 的 `barShortcuts`）。
 */
import { t } from "../i18n.ts";
import { askText } from "../ui/choice.ts";
import { type MenuEntry, setupMenu } from "../ui/menu.ts";
import { announce, toast } from "../ui/toast.ts";
import { SHORTCUT_DRAG_TYPE, VIEW_NAME_LIMIT, type ViewSettings, type ViewShortcut, isViewShortcut, sameShortcut, sameViewSettings, shortcutHue, shortcutInitial } from "../wiki-shortcuts.ts";
import { filterConditions } from "../work-item-conditions.ts";
import { app } from "./context.ts";
import { reportError } from "./git-actions.ts";
import { commands } from "./commands.ts";
import { refreshTitlePins } from "./title-pins.ts";
import { addBarShortcut, barShortcuts, markBarShortcuts, removeBarShortcut, setBarShortcuts, workItemFilterView, workItemsPanel } from "./work-items-panel.ts";
import { showPanel } from "./workspace-ui.ts";

/** 面板現在的那一組設定（篩選列還沒建立時 null）。 */
function currentSettings(): ViewSettings | null {
  const now = workItemFilterView?.capture();
  if (!now) return null;
  const a = workItemsPanel?.arrangement;
  return { ...now, ...(a?.id ? { arrange: a.id } : {}), ...(a?.desc ? { desc: true } : {}) };
}

/** 預設的名稱：選的專案（好幾個用頓號接起來）；沒選專案時是「工作項目」。 */
function defaultName(v: ViewSettings): string {
  return (v.filter.projects.join(t("、")) || t("工作項目")).slice(0, VIEW_NAME_LIMIT);
}

/**
 * 新捷徑的名稱：預設的名稱已經有別的捷徑在用時（同一個專案存了好幾組），前面加上和它們不一樣的那個條件
 * （「進行中・產品」「李大同・產品」），圖示上的第一個字、選單裡的名稱才分得出來；找不到就加編號。
 */
function freshName(v: ViewSettings): string {
  const base = defaultName(v);
  const taken = savedViews();
  if (!taken.some((s) => s.name === base)) return base;
  const others = taken.filter((s) => s.name === base).map((s) => new Map(filterConditions(s).map((c) => [c.key, c.text])));
  const names = new Set(taken.map((s) => s.name));
  for (const c of filterConditions(v)) {
    if (c.key === "projects" || others.every((o) => o.get(c.key) === c.text)) continue;
    // 條件的文字是「狀態：進行中」：只取冒號後面的值。
    const value = c.text.replace(/^[^：:]*[：:]\s*/, ""); // i18n-ignore（切掉標籤，中英文的冒號都認）
    const name = t("{value}・{name}", { value, name: base }).slice(0, VIEW_NAME_LIMIT);
    if (value && !names.has(name)) return name;
  }
  for (let n = 2; ; n++) {
    const name = `${base.slice(0, VIEW_NAME_LIMIT - 3)} ${n}`;
    if (!names.has(name)) return name;
  }
}

/** 這組設定的摘要（滑鼠提示，一行一項；區域、類型沒選的不列）。文字和清單是空的時候列的條件共用。 */
export function viewSummary(v: ViewSettings): string[] {
  return filterConditions(v).map((c) => c.text);
}

/** 存好的篩選捷徑，照標題列上的順序。 */
export function savedViews(): ViewShortcut[] {
  return barShortcuts.filter(isViewShortcut);
}

/** 已經有設定一樣的那一個（沒有時 undefined）。 */
export function existingView(v: ViewSettings): ViewShortcut | undefined {
  return savedViews().find((s) => sameViewSettings(s, v));
}

/** 面板現在的設定做成一個新的捷徑（還沒放上去）；篩選列還沒建立時 null。 */
function newView(): ViewShortcut | null {
  const now = currentSettings();
  if (!now) return null;
  return { view: `v${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`, name: freshName(now), ...now };
}

/** 把一組篩選放到標題列（排在最後面）；已經有一樣的就說一聲，不多放一個。 */
export function pinView(item: ViewShortcut): void {
  const same = existingView(item);
  if (same) {
    toast(t("標題列上已經有這組篩選（「{name}」）。", { name: same.name }));
    return;
  }
  addBarShortcut(item);
  // 放上去的只是標題列上一個小方塊：說一聲放到哪裡、叫什麼名字（改名在它的右鍵選單、圖釘的「整理」裡）。
  toast(t("已把這組篩選放到標題列，名稱是「{name}」。", { name: item.name }));
}

/** 把目前的篩選放到標題列。 */
export function pinCurrentView(): void {
  const item = newView();
  if (item) pinView(item);
}

/** 面板現在就是這一組設定（標題列上加外框，選單裡打勾）。 */
export function viewShortcutShown(item: ViewShortcut): boolean {
  const now = currentSettings();
  return !!now && sameViewSettings(item, now);
}

/** 點了捷徑：打開工作項目面板（側邊欄收著就打開），套用這組篩選與排列方式。 */
export function openViewShortcut(item: ViewShortcut): boolean {
  if (!app.ado?.account || !workItemFilterView || !workItemsPanel) {
    toast(t("還沒連線到 Azure DevOps，沒辦法開啟這組工作項目的篩選。"), { tone: "error" });
    return false;
  }
  showPanel("workitems");
  workItemsPanel.clearSearch();
  workItemsPanel.setArrangement(item.arrange, !!item.desc);
  workItemFilterView.apply(item);
  markBarShortcuts();
  announce(t("已套用「{name}」的篩選", { name: item.name }));
  return true;
}

/**
 * 標題列上的樣子：名稱第一個字的彩色方塊，後面跟著完整的名稱（平常藏著；設定開了「正在看的那一組顯示完整名稱」、
 * 而且面板現在就是這一組時才顯示，見樣式表）。滑鼠提示是名稱與這組設定的摘要。`index` 是在整份捷徑清單裡的位置。
 */
export function titleViewButton(item: ViewShortcut, index: number): HTMLButtonElement {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "title-view";
  b.dataset.index = String(index);
  b.draggable = true;
  b.title = [item.name, ...viewSummary(item)].join("\n");
  b.setAttribute("aria-label", t("工作項目的篩選：{name}", { name: item.name }));
  if (viewShortcutShown(item)) b.setAttribute("aria-current", "page");
  const hue = String(shortcutHue(`view:${item.name}`));
  const initial = shortcutInitial(item.name);
  // 滑鼠提示做成卡片：標題列帶著這個捷徑的顏色與圖示（見 ui/tooltip.ts）。
  b.dataset.tipBadge = initial;
  b.dataset.tipHue = hue;
  const badge = document.createElement("span");
  badge.className = "wiki-badge";
  badge.style.setProperty("--hue", hue);
  badge.textContent = initial;
  const name = document.createElement("span");
  name.className = "title-view-name";
  name.textContent = item.name;
  b.append(badge, name);
  b.addEventListener("click", () => openViewShortcut(item));
  return b;
}

async function renameView(item: ViewShortcut): Promise<void> {
  const raw = await askText(t("捷徑的名稱"), t("圖示上顯示名稱的第一個字，滑鼠移上去看得到完整的名稱。"), item.name, t("改名"));
  const name = raw?.trim().slice(0, VIEW_NAME_LIMIT);
  if (!name || name === item.name) return;
  setBarShortcuts(barShortcuts.map((s) => (sameShortcut(s, item) ? { ...item, name } : s)));
}

/** 把捷徑換成面板現在的設定（名稱不變）。 */
function updateView(item: ViewShortcut): void {
  const now = currentSettings();
  if (!now) return;
  setBarShortcuts(barShortcuts.map((s) => (sameShortcut(s, item) ? { view: item.view, name: item.name, ...now } : s)));
  announce(t("已把「{name}」更新成目前的篩選", { name: item.name }));
}

/** 更新成目前的篩選、改名、移除（右鍵選單與面板圖釘選單的「整理」共用）。 */
function manageEntries(item: ViewShortcut): MenuEntry[] {
  return [
    // 面板現在就是這一組時不用更新。
    { label: t("更新成目前的篩選"), icon: "refresh-cw", run: () => updateView(item), when: () => !!currentSettings() && !viewShortcutShown(item) },
    { label: t("改名…"), icon: "pencil", run: () => void renameView(item).catch(reportError) },
    { label: t("從標題列移除"), icon: "pin-off", run: () => removeBarShortcut(item) },
  ];
}

/** 捷徑的右鍵選單。 */
export function viewShortcutMenu(item: ViewShortcut): MenuEntry[] {
  return [{ label: t("套用這組篩選"), icon: "list-filter", run: () => openViewShortcut(item) }, ...manageEntries(item)];
}

/** 選單裡的一組篩選：完整的名稱，正在看的那一組打勾，點了套用（「⋯」與面板圖釘的選單共用）。 */
export function viewEntry(item: ViewShortcut): MenuEntry {
  return { label: item.name, icon: "list-filter", checked: () => viewShortcutShown(item), run: () => openViewShortcut(item) };
}

/**
 * 面板標題列圖釘的選單：存好的每一組（點了套用）、把目前的篩選存成捷徑（已經存過就不列）、整理（更新、改名、移除）。
 * 標題列那一排在窄視窗時藏起來，這裡是隨時都在的入口。
 */
function panelEntries(): MenuEntry[] {
  const views = savedViews();
  const now = currentSettings();
  // 只有一組時不用再多一層選名稱。
  const manage: MenuEntry = views.length === 1 ? { label: t("整理「{name}」", { name: views[0].name }), icon: "sliders-horizontal", items: manageEntries(views[0]) } : { label: t("整理捷徑"), icon: "sliders-horizontal", items: views.map((v) => ({ label: v.name, items: manageEntries(v) })) };
  return [
    { heading: t("存好的篩選") },
    ...views.map(viewEntry),
    "-",
    { label: t("把目前的篩選存成捷徑"), icon: "pin", run: () => pinCurrentView(), when: () => !!now && !existingView(now) },
    manage,
  ];
}

/** 正在拖面板標題「工作項目」（標題列出現放置區；左側圖示列不收）。 */
let dragging = false;
export const viewDragging = () => dragging;
/** 放下了（標題列收下之後）：放置區收起來。 */
export function endViewDrag(): void {
  dragging = false;
}

/** 面板標題列的圖釘跟著存好的篩選變：有存好的時候是選單，正在看的是其中一組時用強調色。 */
export function syncViewsButton(): void {
  const b = app.$("#workitems-pin-view");
  const views = savedViews();
  const label = views.length ? t("工作項目的篩選捷徑") : t("把目前的篩選放到標題列");
  b.title = views.length ? t("工作項目的篩選捷徑：選一組套用，或把目前的篩選存成捷徑") : t("把目前的篩選放到標題列（之後點一下就回到這一組）");
  b.setAttribute("aria-label", label);
  if (views.length) b.setAttribute("aria-haspopup", "menu");
  else b.removeAttribute("aria-haspopup");
  b.classList.toggle("has-current", views.some(viewShortcutShown));
}

/** 面板標題可以拖到標題列、面板標題列的圖釘。 */
export function initWorkItemViews(): void {
  const head = app.$("#panel-workitems .side-head h2");
  head.draggable = true;
  head.classList.add("workitems-drag-title");
  head.title = t("拖到標題列，把目前的篩選變成捷徑");
  head.addEventListener("dragstart", (e) => {
    const item = newView();
    if (!item || !e.dataTransfer) {
      e.preventDefault();
      return;
    }
    e.dataTransfer.setData(SHORTCUT_DRAG_TYPE, JSON.stringify(item));
    e.dataTransfer.setData("text/plain", item.name);
    e.dataTransfer.effectAllowed = "copy";
    dragging = true;
    // 等瀏覽器取完拖曳的畫面再改版面（標題列出現放置區）。
    requestAnimationFrame(() => refreshTitlePins());
  });
  head.addEventListener("dragend", () => {
    dragging = false;
    refreshTitlePins();
  });
  const pin = app.$<HTMLButtonElement>("#workitems-pin-view");
  setupMenu(pin, commands, panelEntries);
  // 還沒有存好的篩選：不用開只有一項的選單，按了直接存。
  pin.addEventListener("click", (e) => {
    if (savedViews().length) return;
    e.preventDefault();
    pinCurrentView();
  });
  markBarShortcuts();
  syncViewsButton();
}
