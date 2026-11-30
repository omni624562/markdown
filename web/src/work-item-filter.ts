/**
 * 工作項目清單的篩選條件：預設值、讀回存起來的條件，與狀態篩選的選項（不碰畫面，方便測試）。
 *
 * 狀態篩選列出伺服器上實際的狀態（New、Active、Resolved、Closed…），只列選的專案、類型用得到的。
 * 勾的剛好是所有「還沒結束」的狀態時
 * 存成 `state: "open"`（和以前的「進行中」一樣，新的狀態也算進去），剛好是「已結束」的是 `closed`，
 * 其他組合才存成指定的 `states`。讀不到狀態清單時，選單只有「進行中」「已結束」兩項（和以前一樣）。
 */
import type { AdoWorkItemFilter } from "./desktop.ts";
import { t } from "./i18n.ts";
import { choiceList } from "./multi-choice.ts";

/** 狀態篩選的一個選項。 */
export interface StateOption {
  name: string;
  /** 「已結束」的狀態（Closed、Done、Removed…）。 */
  closed: boolean;
  /** 流程裡的階段（提議 0 → 進行中 1 → 已解決 2 → 已完成 3 → 已移除 4），幾個類型合併時依這個排。 */
  stage?: number;
}

/** 一個專案裡一個工作項目類型的狀態（後端 `ado_work_item_filters`、`ado_work_item_scope` 的 `stateSets`）。 */
export interface KindStates {
  project: string;
  kind: string;
  states: StateOption[];
}

/**
 * 狀態選單要列的狀態：選的專案（沒選是全部）裡、選的類型（沒選是全部）用得到的狀態，
 * 同名的只列一次，依流程的階段排。選的類型在這些專案裡都沒有時，列這些專案的全部狀態。
 */
export function statesFor(sets: readonly KindStates[], projects: readonly string[], kinds: readonly string[]): StateOption[] {
  const inProjects = projects.length ? sets.filter((s) => projects.includes(s.project)) : sets;
  const inKinds = kinds.length ? inProjects.filter((s) => kinds.includes(s.kind)) : inProjects;
  const out: StateOption[] = [];
  for (const set of inKinds.length ? inKinds : inProjects) {
    for (const s of set.states) if (!out.some((o) => o.name.toLowerCase() === s.name.toLowerCase())) out.push(s);
  }
  return out
    .map((s, i) => ({ s, i }))
    .sort((a, b) => (a.s.stage ?? 1) - (b.s.stage ?? 1) || a.i - b.i)
    .map(({ s }) => s);
}

export const DEFAULT_WORK_ITEM_FILTER: AdoWorkItemFilter = {
  role: "assigned",
  person: "@me",
  people: [],
  state: "open",
  states: [],
  kinds: [],
  projects: [],
  areas: [],
  iterations: [],
};

/** 讀回存起來的篩選條件；舊版存的是單一的 kind、project、area，沒有 states。 */
export function parseWorkItemFilter(raw: string | null): AdoWorkItemFilter {
  try {
    const v = JSON.parse(raw ?? "{}") as Partial<AdoWorkItemFilter> & Record<"kind" | "project" | "area", unknown>;
    const projects = choiceList(v.projects ?? v.project);
    return {
      role: v.role === "created" ? "created" : "assigned",
      person: typeof v.person === "string" ? v.person : "@me",
      people: choiceList(v.people).map((n) => n.trim()),
      state: v.state === "closed" || v.state === "all" ? v.state : "open",
      states: choiceList(v.states),
      kinds: choiceList(v.kinds ?? v.kind),
      projects,
      areas: projects.length ? choiceList(v.areas ?? v.area) : [],
      // Sprint 不讀回來：每次打開都從本週的 Sprint 開始（見 sprintOptions）。
      iterations: [],
    };
  } catch {
    return { ...DEFAULT_WORK_ITEM_FILTER };
  }
}

/** 和預設的條件一樣（指派給我、進行中、不限類型與專案）。 */
export function isDefaultWorkItemFilter(f: AdoWorkItemFilter): boolean {
  return (
    f.role === "assigned" &&
    f.person === "@me" &&
    !f.people.length &&
    f.state === "open" &&
    !f.states.length &&
    !f.kinds.length &&
    !f.projects.length &&
    !f.areas.length &&
    !f.iterations.length
  );
}

/** 離線副本的鍵：沒有指定狀態時和以前一樣（不含 `states`），升級後還找得到以前存的副本。 */
export function workItemFilterKey(f: AdoWorkItemFilter): string {
  const { states, iterations, people, ...rest } = f;
  return JSON.stringify({ ...rest, ...(states.length ? { states } : {}), ...(iterations.length ? { iterations } : {}), ...(people.length ? { people } : {}) });
}

/** 存起來的篩選條件（Sprint 不存）。 */
export function storedWorkItemFilter(f: AdoWorkItemFilter): string {
  const { iterations: _, ...rest } = f;
  return JSON.stringify(rest);
}

/** 團隊的一個 Sprint（後端 `ado_team_iterations`）。 */
export interface SprintInfo {
  path: string;
  name: string;
  start: string | null;
  finish: string | null;
  current: boolean;
}

/** `2026-11-10T00:00:00Z` → `11/10`（只看日期，不換時區：Azure DevOps 存的是那一天的 0 點）。 */
const day = (iso: string) => {
  const m = /^\d{4}-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${Number(m[1])}/${Number(m[2])}` : "";
};

/**
 * Sprint 選單的選項：新的在上面，標出本週（伺服器判斷的「目前」）、下一個、已結束與起訖日期；
 * 最後一項是「沒有排進 Sprint」（值是專案本身的路徑）。`current` 是本週的 Sprint 路徑（沒有時是 null）。
 * `items`：選單裡的樣子（按鈕上還是寫成一行的 `options`）：分「目前與之後」「已結束」兩組（沒有本週時不分組），
 * 名稱旁邊標本週、下一個，日期靠右。
 */
export function sprintOptions(
  list: readonly SprintInfo[],
  project: string,
): { options: [string, string][]; current: string | null; items: Map<string, SprintItem> } {
  const sorted = [...list];
  const at = sorted.findIndex((s) => s.current);
  const items = new Map<string, SprintItem>();
  const options = sorted
    .map((s, i): [string, string] => {
      const dates = s.start && s.finish ? `${day(s.start)}–${day(s.finish)}` : "";
      const when = at < 0 ? null : i === at ? t("本週") : i === at + 1 ? t("下一個") : i < at ? t("已結束") : null;
      items.set(s.path, {
        name: s.name,
        ...(i === at || i === at + 1 ? { note: when! } : {}),
        ...(i === at ? { current: true } : {}),
        ...(dates ? { aside: dates.replace("–", " – ") } : {}),
        ...(at < 0 ? {} : { group: i < at ? SPRINT_PAST() : SPRINT_NOW() }),
      });
      const note = [when, dates].filter(Boolean).join(t("，"));
      return [s.path, note ? t("{name}（{note}）", { name: s.name, note }) : s.name];
    })
    .reverse();
  options.push([project, t("沒有排進 Sprint（Backlog）")]);
  return { options, current: at < 0 ? null : sorted[at].path, items };
}

/** Sprint 選單裡的一項（和 ui/multi-select.ts 的 RichItem 一樣）。 */
export interface SprintItem {
  name: string;
  note?: string;
  current?: boolean;
  aside?: string;
  group?: string;
}

/** Sprint 選單的兩組。 */
export const SPRINT_NOW = () => t("目前與之後");
export const SPRINT_PAST = () => t("已結束");

/**
 * Sprint 篩選依哪個團隊的 Sprint（每個團隊選用的 Sprint 不同，例如預設團隊是 Sprint 25、自己的團隊是 Sprint 103）：
 * 設定裡這個專案指定的預設團隊 → 自己所屬的團隊（屬於好幾個時先挑專案的預設團隊）→ 專案的預設團隊。
 */
export function sprintTeam<T extends { name: string; default: boolean; mine: boolean }>(
  teams: readonly T[],
  project: string,
  settings: { adoDefaultProject: string; adoDefaultTeam: string },
): T | null {
  const named = settings.adoDefaultTeam && settings.adoDefaultProject === project ? teams.find((x) => x.name === settings.adoDefaultTeam) : undefined;
  const mine = teams.filter((x) => x.mine);
  return named ?? mine.find((x) => x.default) ?? mine[0] ?? teams.find((x) => x.default) ?? teams[0] ?? null;
}

/** 讀不到狀態清單時的兩個選項（值不會和狀態名稱撞在一起）。 */
const OPEN = ":open";
const CLOSED = ":closed";

/** 狀態選單的選項（值、顯示的文字）。 */
export function stateOptions(states: readonly StateOption[]): [string, string][] {
  if (!states.length) {
    return [
      [OPEN, t("進行中")],
      [CLOSED, t("已結束")],
    ];
  }
  return states.map((s) => [s.name, s.name]);
}

/** 篩選條件在狀態選單上要勾哪些（空的是不限）。 */
export function stateChoice(f: AdoWorkItemFilter, states: readonly StateOption[]): string[] {
  if (f.states.length) return [...f.states];
  if (f.state === "all") return [];
  if (!states.length) return [f.state === "open" ? OPEN : CLOSED];
  return states.filter((s) => s.closed === (f.state === "closed")).map((s) => s.name);
}

const sameSet = (a: readonly string[], b: readonly string[]) => {
  const set = new Set(a.map((v) => v.toLowerCase()));
  return set.size === b.length && b.every((v) => set.has(v.toLowerCase()));
};

/** 狀態選單勾的 → 篩選條件的 `state` 與 `states`。 */
export function fromStateChoice(picked: readonly string[], states: readonly StateOption[]): Pick<AdoWorkItemFilter, "state" | "states"> {
  if (!picked.length) return { state: "all", states: [] };
  if (picked.includes(OPEN) || picked.includes(CLOSED)) {
    if (picked.length !== 1) return { state: "all", states: [] };
    return { state: picked[0] === OPEN ? "open" : "closed", states: [] };
  }
  const open = states.filter((s) => !s.closed).map((s) => s.name);
  const closed = states.filter((s) => s.closed).map((s) => s.name);
  if (open.length && sameSet(picked, open)) return { state: "open", states: [] };
  if (closed.length && sameSet(picked, closed)) return { state: "closed", states: [] };
  return { state: "all", states: [...picked] };
}

/** 按鈕上的文字：「進行中」「已結束」照舊；指定狀態時是 null（列出狀態名稱）。 */
export function stateLabel(f: AdoWorkItemFilter): string | null {
  if (f.states.length) return null;
  if (f.state === "open") return t("進行中");
  if (f.state === "closed") return t("已結束");
  return null;
}
