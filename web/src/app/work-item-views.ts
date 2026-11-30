/**
 * 工作項目面板的「一組篩選」放到左側圖示列當捷徑：記住專案、Sprint、人、區域、類型、狀態與排列方式，
 * 點一下就打開工作項目面板並套用那一組（例如一個看申請單、一個看本週的 Sprint）。
 * 把面板標題「工作項目」拖到圖示列，或按標題列的圖釘建立；右鍵可以改名、更新成目前的篩選、移除。
 * 資料格式在 wiki-shortcuts.ts（ViewShortcut），圖示列的其他捷徑在 work-items-panel.ts。
 */
import { t } from "../i18n.ts";
import { askText } from "../ui/choice.ts";
import { icon } from "../ui/icons.ts";
import type { MenuEntry } from "../ui/menu.ts";
import { announce, toast } from "../ui/toast.ts";
import { SHORTCUT_DRAG_TYPE, VIEW_NAME_LIMIT, type ViewSettings, type ViewShortcut, isViewShortcut, sameShortcut, sameViewSettings, shortcutHue, shortcutInitial } from "../wiki-shortcuts.ts";
import { stateLabel } from "../work-item-filter.ts";
import { app } from "./context.ts";
import { reportError } from "./git-actions.ts";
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

/** 路徑的最後一段（`產品\\Sprint 47` → `Sprint 47`）。 */
const leaf = (path: string) => path.slice(path.lastIndexOf("\\") + 1);

/** 這組設定的摘要（滑鼠提示，一行一項；和預設一樣的不列）。 */
export function viewSummary(v: ViewSettings): string[] {
  const f = v.filter;
  const lines: string[] = [];
  lines.push(t("專案：{value}", { value: f.projects.join(t("、")) || t("所有專案") }));
  if (f.projects.length === 1) {
    const only = f.projects[0];
    const sprint = v.sprint === "current" ? t("本週的 Sprint（每週自動換）") : v.sprint.length ? v.sprint.map((p) => (p === only ? t("沒有排進 Sprint") : leaf(p))).join(t("、")) : t("所有 Sprint");
    lines.push(t("Sprint：{value}", { value: sprint }));
  }
  const who = f.people.length ? t("我的成員（{names}）", { names: f.people.join(t("、")) }) : f.person === "@me" ? (f.role === "created" ? t("我建立的") : t("指派給我")) : f.person ? (f.role === "created" ? t("建立者是 {name}", { name: f.person }) : t("指派給 {name}", { name: f.person })) : t("所有人");
  lines.push(t("人：{value}", { value: who }));
  if (f.areas.length) lines.push(t("區域：{value}", { value: f.areas.map(leaf).join(t("、")) }));
  if (f.kinds.length) lines.push(t("類型：{value}", { value: f.kinds.join(t("、")) }));
  lines.push(t("狀態：{value}", { value: stateLabel({ ...f, iterations: [] }) ?? (f.states.join(t("、")) || t("全部狀態")) }));
  return lines;
}

/** 圖示列上已經有設定一樣的那一個（沒有時 undefined）。 */
export function existingView(v: ViewSettings): ViewShortcut | undefined {
  return barShortcuts.filter(isViewShortcut).find((s) => sameViewSettings(s, v));
}

/** 面板現在的設定做成一個新的捷徑（還沒放上去）；篩選列還沒建立時 null。 */
function newView(): ViewShortcut | null {
  const now = currentSettings();
  if (!now) return null;
  return { view: `v${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`, name: defaultName(now), ...now };
}

/** 把目前的篩選放到圖示列；已經有一樣的就說一聲，不多放一個。 */
export function pinCurrentView(): void {
  const item = newView();
  if (!item) return;
  const same = existingView(item);
  if (same) {
    toast(t("左側圖示列上已經有這組篩選（「{name}」）。", { name: same.name }));
    return;
  }
  addBarShortcut(item);
}

/** 面板現在就是這一組設定（圖示上標小圓點）。 */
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

/** 圖示列上的樣子：名稱第一個字的彩色方塊，右下角一個小小的篩選標記；滑鼠提示是名稱與這組設定的摘要。 */
export function drawViewShortcut(button: HTMLElement, badge: HTMLElement, item: ViewShortcut): void {
  button.title = [item.name, ...viewSummary(item)].join("\n");
  button.setAttribute("aria-label", t("工作項目的篩選：{name}", { name: item.name }));
  button.classList.add("activity-view");
  badge.style.setProperty("--hue", String(shortcutHue(`view:${item.name}`)));
  badge.textContent = shortcutInitial(item.name);
  const mark = document.createElement("span");
  mark.className = "view-mark";
  mark.setAttribute("aria-hidden", "true");
  mark.append(icon("list-filter"));
  button.append(mark);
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

/** 捷徑的右鍵選單。 */
export function viewShortcutMenu(item: ViewShortcut, open: () => void): MenuEntry[] {
  return [
    { label: t("套用這組篩選"), icon: "list-filter", run: open },
    // 面板現在就是這一組時不用更新。
    { label: t("更新成目前的篩選"), icon: "refresh-cw", run: () => updateView(item), when: () => !!currentSettings() && !viewShortcutShown(item) },
    { label: t("改名…"), icon: "pencil", run: () => void renameView(item).catch(reportError) },
    { label: t("從左側圖示列移除"), icon: "pin-off", run: () => removeBarShortcut(item) },
  ];
}

/** 面板標題可以拖到圖示列、標題列多一個圖釘按鈕。 */
export function initWorkItemViews(): void {
  const head = app.$("#panel-workitems .side-head h2");
  head.draggable = true;
  head.classList.add("workitems-drag-title");
  head.title = t("拖到左側圖示列，把目前的篩選變成捷徑");
  head.addEventListener("dragstart", (e) => {
    const item = newView();
    if (!item || !e.dataTransfer) {
      e.preventDefault();
      return;
    }
    e.dataTransfer.setData(SHORTCUT_DRAG_TYPE, JSON.stringify(item));
    e.dataTransfer.setData("text/plain", item.name);
    e.dataTransfer.effectAllowed = "copy";
  });
  app.$("#workitems-pin-view").addEventListener("click", () => pinCurrentView());
  markBarShortcuts();
}
