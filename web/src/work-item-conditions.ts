/**
 * 工作項目的篩選條件寫成文字（「專案：產品」「Sprint：Sprint 12」…），與清單查不到東西時可以放寬哪些條件
 * （不碰畫面，方便測試）。篩選捷徑的滑鼠提示（app/work-item-views.ts）與清單是空的時候的說明
 * （app/work-item-empty-hint.ts）共用。
 */
import type { AdoWorkItemFilter } from "./desktop.ts";
import { t } from "./i18n.ts";
import type { ViewSettings } from "./wiki-shortcuts.ts";
import { stateLabel } from "./work-item-filter.ts";

/** 一項條件：`text` 是整行文字（「類型：Bug」），`set` 是有沒有限制（「所有專案」「所有人」「全部狀態」這種不限的是 false）。 */
export interface FilterCondition {
  key: "projects" | "sprint" | "person" | "areas" | "kinds" | "state" | "search";
  text: string;
  set: boolean;
}

/** 路徑的最後一段（`產品\\Sprint 47` → `Sprint 47`）。 */
const leaf = (path: string) => path.slice(path.lastIndexOf("\\") + 1);

/**
 * 一組篩選的每一項條件，照篩選列的順序：專案、Sprint（只選一個專案時才有）、人、區域與類型（有選才列）、狀態。
 * `sprint` 是 `"current"`（跟著本週）或選的 Sprint 路徑（空的是所有 Sprint；專案本身的路徑是沒有排進 Sprint）。
 */
export function filterConditions(v: Pick<ViewSettings, "filter" | "sprint">): FilterCondition[] {
  const f = v.filter;
  const sep = t("、");
  const out: FilterCondition[] = [];
  out.push({ key: "projects", text: t("專案：{value}", { value: f.projects.join(sep) || t("所有專案") }), set: f.projects.length > 0 });
  if (f.projects.length === 1) {
    const only = f.projects[0];
    const sprint =
      v.sprint === "current"
        ? t("目前的 Sprint（自動換到新的）")
        : v.sprint.length
          ? v.sprint.map((p) => (p === only ? t("沒有排進 Sprint（Backlog）") : leaf(p))).join(sep)
          : t("所有 Sprint");
    out.push({ key: "sprint", text: t("Sprint：{value}", { value: sprint }), set: v.sprint === "current" || v.sprint.length > 0 });
  }
  const created = f.role === "created";
  const who = f.people.length
    ? t("我的成員（{names}）", { names: f.people.join(sep) })
    : f.person === "@me"
      ? created
        ? t("我建立的")
        : t("指派給我")
      : f.person
        ? created
          ? t("建立者是 {name}", { name: f.person })
          : t("指派給 {name}", { name: f.person })
        : t("所有人");
  out.push({ key: "person", text: t("人：{value}", { value: who }), set: anyoneSet(f) });
  if (f.areas.length) out.push({ key: "areas", text: t("區域：{value}", { value: f.areas.map(leaf).join(sep) }), set: true });
  if (f.kinds.length) out.push({ key: "kinds", text: t("類型：{value}", { value: f.kinds.join(sep) }), set: true });
  const state = stateLabel({ ...f, iterations: [] }) ?? (f.states.join(sep) || t("全部狀態"));
  out.push({ key: "state", text: t("狀態：{value}", { value: state }), set: stateSet(f) });
  return out;
}

/** 人有限制（不是所有人）。 */
const anyoneSet = (f: Pick<AdoWorkItemFilter, "people" | "person">) => f.people.length > 0 || !!f.person;
/** 狀態有限制（不是全部狀態）。 */
const stateSet = (f: Pick<AdoWorkItemFilter, "state" | "states">) => f.state !== "all" || f.states.length > 0;

/**
 * 只輸入編號（`123`、`#123`）是直接找那一個工作項目，不套用篩選（和後端 `id_search` 一樣）。
 */
export function isIdSearch(search: string): boolean {
  return /^#*\d+$/.test(search.trim());
}

/**
 * 清單查不到東西時，實際擋著的條件（不限的不列），最後是搜尋文字。
 * 只輸入編號時篩選沒有套用，只列搜尋文字。
 */
export function activeConditions(f: AdoWorkItemFilter, search: string): FilterCondition[] {
  const q = search.trim();
  const conditions = isIdSearch(q) ? [] : filterConditions({ filter: f, sprint: f.projects.length === 1 ? f.iterations : [] }).filter((c) => c.set);
  if (q) conditions.push({ key: "search", text: t("搜尋：{value}", { value: q }), set: true });
  return conditions;
}

/** 放寬的動作：拿掉其中一項條件，或全部清掉（回到預設）。 */
export type RelaxAction = "sprint" | "state" | "kinds" | "areas" | "person" | "search" | "all";

/** 一次最多列幾個「拿掉一項」的動作（另外加「清除全部」）。 */
export const RELAX_MAX = 3;

/**
 * 清單查不到東西時給哪些放寬的動作：有設定的條件各一個，照最可能有幫助的順序（Sprint、狀態、類型、區域、人、搜尋文字）
 * 取前 `max` 個，最後是「清除全部」。`isDefault`：篩選條件和預設一樣（指派給我、進行中）——這時「清除全部」
 * 只會清掉搜尋文字，和「清掉搜尋文字」是同一件事，不重複列。沒有任何可以放寬的就是空的。
 */
export function relaxActions(f: AdoWorkItemFilter, search: string, isDefault: boolean, max = RELAX_MAX): RelaxAction[] {
  const q = search.trim();
  // 只輸入編號：篩選沒有套用，放寬也沒用。
  if (isIdSearch(q)) return ["search"];
  const all: RelaxAction[] = [];
  if (f.projects.length === 1 && f.iterations.length) all.push("sprint");
  if (stateSet(f)) all.push("state");
  if (f.kinds.length) all.push("kinds");
  if (f.areas.length) all.push("areas");
  if (anyoneSet(f)) all.push("person");
  if (q) all.push("search");
  if (isDefault) {
    // 預設條件、沒有搜尋：指派給你的本來就沒有，不用說明。
    if (!q) return [];
    // 搜尋文字最可能是原因，一定列出來。
    const rest = all.filter((a) => a !== "search").slice(0, max - 1);
    return [...rest, "search"];
  }
  return [...all.slice(0, max), "all"];
}
