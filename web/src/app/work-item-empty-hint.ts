/**
 * 工作項目清單查不到東西時，在「沒有符合篩選條件的工作項目」下面說明是被哪些條件擋的，並給放寬的捷徑：
 * 列出目前套用的條件（「專案：產品」「Sprint：沒有排進 Sprint（Backlog）」「人：建立者是 王小明」…），
 * 下面幾個按鈕各拿掉一項（「改成所有 Sprint」「改成全部狀態」…，最多 3 個）與「清除全部篩選條件」。
 * 按了之後篩選列上的選單跟著換、照常存起來並重新查（見 work-items-panel.ts 的 `workItemFilterView`）。
 * 要列哪些條件、給哪些動作在 work-item-conditions.ts（不碰畫面）。
 */
import type { AdoWorkItemFilter } from "../desktop.ts";
import { t } from "../i18n.ts";
import { activeConditions, type RelaxAction, relaxActions } from "../work-item-conditions.ts";
import { app } from "./context.ts";
import { workItemFilterView, workItemsPanel } from "./work-items-panel.ts";

/** 按鈕上的文字。 */
function actionLabel(action: RelaxAction): string {
  switch (action) {
    case "sprint":
      return t("改成所有 Sprint");
    case "state":
      return t("改成全部狀態");
    case "kinds":
      return t("不限類型");
    case "areas":
      return t("不限區域");
    case "person":
      return t("改成所有人");
    case "search":
      return t("清掉搜尋文字");
    case "all":
      return t("清除全部篩選條件");
  }
}

/** 拿掉一項條件時，篩選條件要改成什麼（搜尋文字與「清除全部」另外處理）。 */
const RELAXED: Record<Exclude<RelaxAction, "search" | "all">, Partial<AdoWorkItemFilter>> = {
  sprint: { iterations: [] },
  state: { state: "all", states: [] },
  kinds: { kinds: [] },
  areas: { areas: [] },
  person: { role: "assigned", person: "", people: [] },
};

function run(action: RelaxAction): void {
  const view = workItemFilterView;
  const panel = workItemsPanel;
  if (!view || !panel) return;
  if (action === "search") {
    panel.clearSearch();
    void panel.refresh();
  } else if (action === "all") {
    // 搜尋文字也清掉：回到一打開的樣子（指派給我、進行中）。
    panel.clearSearch();
    view.reset();
  } else view.relax(RELAXED[action]);
}

/**
 * 清單是空的時候的說明與放寬的按鈕；沒有可以放寬的（預設條件、沒有搜尋）回傳 null，只顯示原本那一行字。
 */
export function workItemEmptyHint(search: string): HTMLElement | null {
  const filter = app.workItemFilter;
  const actions = relaxActions(filter, search, app.isDefaultFilter());
  if (!actions.length) return null;
  const box = document.createElement("div");
  box.className = "workitems-relax";
  // 條件：一排小標籤，窄的時候換行。
  const conditions = document.createElement("div");
  conditions.className = "workitems-relax-conditions";
  conditions.setAttribute("role", "status");
  const lead = document.createElement("p");
  lead.className = "workitems-relax-lead";
  lead.textContent = t("目前套用的條件：");
  const list = document.createElement("ul");
  list.className = "workitems-relax-list";
  for (const c of activeConditions(filter, search)) {
    const li = document.createElement("li");
    li.dataset.condition = c.key;
    li.textContent = c.text;
    list.append(li);
  }
  conditions.append(lead, list);
  const buttons = document.createElement("div");
  buttons.className = "workitems-relax-actions";
  buttons.setAttribute("role", "group");
  buttons.setAttribute("aria-label", t("放寬條件"));
  for (const action of actions) {
    const b = document.createElement("button");
    b.type = "button";
    // 「清除全部」是退路，樣子淡一點（像連結），和上面各拿掉一項的按鈕分開。
    b.className = action === "all" ? "workitems-relax-all" : "btn btn-small";
    b.dataset.relax = action;
    b.textContent = actionLabel(action);
    if (action === "all") b.title = t("清除全部篩選條件（回到「指派給我、進行中」）");
    b.addEventListener("click", () => run(action));
    buttons.append(b);
  }
  box.append(conditions, buttons);
  return box;
}
