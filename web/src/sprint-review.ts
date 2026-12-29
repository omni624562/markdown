/**
 * Sprint 進度的資料（畫面在 app/sprint-review.ts）：都是純函式，「現在」由呼叫端給。
 *
 * - 算件數、不看工時：算的是 Sprint 裡「沒有子項目在這個 Sprint 的」工作項目（通常是 Task、Bug）；
 *   Story 這種上層項目本身不算，它底下的才算。移除的（Removed）不算。
 * - 分組：每個上層一組。Story 那一層、自己沒有子項目在這個 Sprint 的，自己一組（`solo`），
 *   排在它在 Backlog 的位置，不和同一個 Feature 的其他 Story 擠成一組。
 * - 完成：狀態是完成那一類（Closed、Done…，`stateTone`）。
 * - 要注意：還沒完成、沒有指派（還沒完成的）、好幾天沒更新（還沒完成的）、可以關閉的上層（底下都完成了、自己還沒關）、
 *   沒有說明（Feature、Story、Task、Bug 都算，已經完成的也算；原生端判斷，見 `emptyDescription`）。
 * - 工作天只看週一到週五（不知道各地的假日），和到期提醒一樣。
 */
import type { AdoTeamIteration, AdoWorkItem } from "./desktop.ts";
import { addDays, localDay } from "./due-reminders.ts";
import { stateTone } from "./work-item-state.ts";

/** 幾天沒更新算「要注意」。 */
export const STALE_DAYS = 3;
/** Sprint 結束前幾個工作天在鈴鐺提醒。 */
export const REMIND_WORKDAYS = 2;

export interface SprintData {
  items: AdoWorkItem[];
  /** (項目, 上層)。 */
  links: [number, number][];
  /** 不在這個 Sprint 裡的上層項目。 */
  parents: AdoWorkItem[];
  truncated?: boolean;
  /** 說明是空的工作項目（Sprint 裡的、上層與再上一層）；讀不到時是 null 或沒有，畫面上不顯示這一項。 */
  emptyDescription?: number[] | null;
  /** Backlog 的順序（工作項目, 順序；小的在前）；讀不到、或更新前存下的副本是 null 或沒有，照完成多少排。 */
  ranks?: [number, number][] | null;
}

export type Warning = "open" | "unassigned" | "nodesc" | "stale" | "closable";

export interface SprintGroup {
  /** 上層項目；沒有上層的放在一組（null）。 */
  parent: AdoWorkItem | null;
  /** 上層的上層（例如 Story 所屬的 Feature）；沒有或讀不到時是 null。 */
  grand: AdoWorkItem | null;
  items: AdoWorkItem[];
  done: number;
  /** 這一組的位置看哪個工作項目的順序（通常是上層自己）；沒有上層的是 null。 */
  anchor: number | null;
  /**
   * Story 那一層、沒有子項目在這個 Sprint 的：自己一組。`parent` 是它自己、`items` 只有它（照它自己的狀態算一件），
   * `grand` 是它的上層（例如 Feature）。
   */
  solo: boolean;
}

export interface SprintPerson {
  /** 指派給誰；沒有指派是 null。 */
  name: string | null;
  items: AdoWorkItem[];
  done: number;
}

export interface SprintSummary {
  /** 算進來的工作項目。 */
  counted: AdoWorkItem[];
  done: number;
  /** 各狀態的件數（照第一次出現的順序）。 */
  states: [string, number][];
  groups: SprintGroup[];
  /** 照 Azure DevOps 的 Backlog 順序排（都完成的上層也留在原本的位置）。 */
  ranked: boolean;
  /** 可以關閉的上層：底下在這個 Sprint 的都完成了，自己還沒關。 */
  closable: AdoWorkItem[];
  warnings: Record<Warning, AdoWorkItem[]>;
  /** 說明是空的（畫面上每一列標出來）；不知道時是 null（不顯示「沒有說明」）。 */
  emptyDescription: Set<number> | null;
}

/** Story 上面的層級。 */
const PORTFOLIO = new Set(["Epic", "Feature"]);
/** Story 那一層的類型（Agile、Scrum、CMMI 流程）。 */
const STORY_KINDS = new Set(["User Story", "Product Backlog Item", "Requirement"]);

/**
 * 沒有子項目在這個 Sprint 的項目，是不是 Story 那一層的（自己一組）：直接在 Feature、Epic 底下的（Task 除外），
 * 或沒有上層、類型是 Story 的。Task、Bug 沒有上層時照舊放在「沒有上層的項目」。
 */
const standsAlone = (w: AdoWorkItem, parent: AdoWorkItem | null): boolean => (parent ? PORTFOLIO.has(parent.kind) && w.kind !== "Task" : STORY_KINDS.has(w.kind));

export const isDone = (w: { state: string }): boolean => stateTone(w.state) === "closed";
const isRemoved = (w: { state: string }): boolean => stateTone(w.state) === "removed";

/** 幾天沒更新（不足一天是 0）；沒有更新時間時是 null。 */
export function staleDays(w: AdoWorkItem, now: Date): number | null {
  const at = w.changed ? Date.parse(w.changed) : NaN;
  if (Number.isNaN(at)) return null;
  // 照日曆天算（和旁邊的「8 天前」一致）：昨天晚上改的算 1 天。
  const days = (day: string) => Date.parse(`${day}T00:00:00Z`) / 86_400_000;
  return Math.max(0, days(localDay(now)) - days(localDay(new Date(at))));
}

/** 區域在選的其中一個底下（含子區域）；沒有選是不限。 */
export function inAreas(area: string | null | undefined, areas: readonly string[]): boolean {
  if (!areas.length) return true;
  return !!area && areas.some((a) => area === a || area.startsWith(`${a}\\`));
}

/**
 * 整理一個 Sprint。`keep` 只看其中一部分（只看我、選的區域）：上下層照全部的資料判斷
 * （上層不會因為子項目沒列出來就被當成 Task 算進去），「可以關閉的上層」也看它底下全部的項目。
 */
export function summarize(data: SprintData, now: Date, keep: (w: AdoWorkItem) => boolean = () => true): SprintSummary {
  const live = data.items.filter((w) => !isRemoved(w));
  const inSprint = new Map(live.map((w) => [w.id, w]));
  const parentOf = new Map(data.links.map(([child, parent]) => [child, parent]));
  // 有子項目在這個 Sprint 的：上層，本身不算。
  const hasChildren = new Set(live.map((w) => parentOf.get(w.id)).filter((p): p is number => p !== undefined && inSprint.has(p)));
  const leaves = live.filter((w) => !hasChildren.has(w.id));
  // 底下還有沒完成的上層（包括沒列出來的那些）：不算可以關閉。
  const unfinished = new Set(leaves.filter((w) => !isDone(w)).map((w) => parentOf.get(w.id)));
  const counted = leaves.filter(keep);
  const states = new Map<string, number>();
  for (const w of counted) states.set(w.state, (states.get(w.state) ?? 0) + 1);

  const outside = new Map(data.parents.map((w) => [w.id, w]));
  const lookup = (id: number | undefined) => (id !== undefined && (inSprint.get(id) ?? outside.get(id))) || null;
  const groups = new Map<number | null, SprintGroup>();
  for (const w of counted) {
    const pid = parentOf.get(w.id);
    const parent = lookup(pid);
    if (standsAlone(w, parent)) {
      // 沒有子項目在這個 Sprint，不會有別的項目把它當上層：用它的編號當這一組的 key 不會撞到。
      groups.set(w.id, { parent: w, grand: parent, items: [w], done: isDone(w) ? 1 : 0, anchor: w.id, solo: true });
      continue;
    }
    const key = parent?.id ?? null;
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { parent, grand: parent ? lookup(parentOf.get(parent.id)) : null, items: [], done: 0, anchor: null, solo: false }));
    g.items.push(w);
    if (isDone(w)) g.done++;
  }
  // 和 Azure DevOps 網頁的 Sprint「Backlog」頁面同樣的順序：上層、每個上層底下的項目都照順序，沒有排過順序的在後面。
  const ranks = new Map(data.ranks ?? []);
  const ranked = ranks.size > 0;
  const rank = (w: AdoWorkItem) => ranks.get(w.id) ?? Infinity;
  const inOrder = (a: number, b: number) => (a === b ? 0 : a < b ? -1 : 1);
  if (ranked) for (const g of groups.values()) g.items.sort((a, b) => inOrder(rank(a), rank(b)) || a.id - b.id);
  // Feature、Epic 自己的順序是另一份 Backlog 的，不能和 Story 比：底下直接掛著項目（例如 Task）時用第一個的順序。
  for (const g of groups.values()) if (g.parent && !g.solo) g.anchor = PORTFOLIO.has(g.parent.kind) ? g.items[0].id : g.parent.id;
  const groupRank = (g: SprintGroup) => ranks.get(g.anchor ?? 0) ?? Infinity;
  // 讀不到順序時的排法：還沒完成的在前（完成比例低的在前），同樣時依編號；沒有上層的放最後。
  const list = [...groups.values()].sort((a, b) => {
    if (!a.parent !== !b.parent) return a.parent ? -1 : 1;
    if (ranked) return inOrder(groupRank(a), groupRank(b)) || (a.parent?.id ?? 0) - (b.parent?.id ?? 0);
    const ra = a.done / a.items.length;
    const rb = b.done / b.items.length;
    if ((ra === 1) !== (rb === 1)) return ra === 1 ? 1 : -1;
    return (a.parent?.id ?? 0) - (b.parent?.id ?? 0);
  });
  // 自己一組的 Story 底下沒有東西，不是「底下都完成了」。
  const closable = list.filter((g) => g.parent && !g.solo && !unfinished.has(g.parent.id) && !isDone(g.parent) && !isRemoved(g.parent)).map((g) => g.parent!);
  const open = counted.filter((w) => !isDone(w));
  // 沒有說明：清單上看得到的（算進來的、它們的上層與再上一層），上層的放前面。
  const empty = data.emptyDescription ? new Set(data.emptyDescription) : null;
  const shown = new Map<number, AdoWorkItem>();
  for (const g of list) if (g.grand) shown.set(g.grand.id, g.grand);
  for (const g of list) if (g.parent) shown.set(g.parent.id, g.parent);
  for (const w of counted) shown.set(w.id, w);
  const nodesc = empty ? [...shown.values()].filter((w) => empty.has(w.id) && !isRemoved(w)) : [];
  return {
    counted,
    done: counted.length - open.length,
    states: [...states.entries()],
    groups: list,
    ranked,
    closable,
    warnings: {
      open,
      unassigned: open.filter((w) => !w.assignedTo),
      nodesc,
      stale: open.filter((w) => (staleDays(w, now) ?? 0) >= STALE_DAYS),
      closable,
    },
    emptyDescription: empty,
  };
}

/** 把第 `from` 個移到第 `to` 個。 */
export function moveTo<T>(list: readonly T[], from: number, to: number): T[] {
  const out = [...list];
  out.splice(to, 0, ...out.splice(from, 1));
  return out;
}

/** 還沒存好之前先照新的先後顯示：`order` 的項目依序給暫時的順序，從原本最前面的那個開始。 */
export function previewRanks(ranks: readonly [number, number][], order: readonly number[]): [number, number][] {
  const map = new Map(ranks);
  const known = order.map((id) => map.get(id)).filter((r): r is number => r !== undefined);
  const start = known.length ? Math.min(...known) : 0;
  order.forEach((id, i) => map.set(id, start + i / 1000));
  return [...map];
}

/** 依人分：有指派的依名字排，沒有指派的放最後；每個人的項目還沒完成的在前。 */
export function byPerson(counted: readonly AdoWorkItem[]): SprintPerson[] {
  const map = new Map<string | null, SprintPerson>();
  for (const w of counted) {
    const name = w.assignedTo || null;
    let p = map.get(name);
    if (!p) map.set(name, (p = { name, items: [], done: 0 }));
    p.items.push(w);
    if (isDone(w)) p.done++;
  }
  return [...map.values()].sort((a, b) => (!a.name !== !b.name ? (a.name ? -1 : 1) : (a.name ?? "").localeCompare(b.name ?? "")));
}

const weekday = (day: string) => new Date(`${day}T12:00:00Z`).getUTCDay();

/** Sprint 的日期（伺服器給的是 UTC 午夜）取日期的部分。 */
export const sprintDay = (iso: string | null): string | null => (iso ? iso.slice(0, 10) : null);

/** 還沒開始的 Sprint（開始日在今天之後）；不知道開始日時當成已經開始。 */
export function notStarted(sprint: { start: string | null }, now: Date): boolean {
  const start = sprintDay(sprint.start);
  return !!start && start > localDay(now);
}

/**
 * 還剩幾個工作天：今天（是工作天的話）到結束那天（含）的週一到週五。結束日已經過了是 0；不知道結束日是 null。
 */
export function workdaysLeft(finish: string | null, now: Date): number | null {
  const end = sprintDay(finish);
  if (!end) return null;
  let day = localDay(now);
  let n = 0;
  for (let guard = 0; day <= end && guard < 400; guard++) {
    const wd = weekday(day);
    if (wd !== 0 && wd !== 6) n++;
    day = addDays(day, 1);
  }
  return n;
}

/** 目前的 Sprint（沒有標目前的時候，挑今天在日期之間的）。 */
export function currentSprint(list: readonly AdoTeamIteration[], now: Date): AdoTeamIteration | null {
  const today = localDay(now);
  return list.find((s) => s.current) ?? list.find((s) => (sprintDay(s.start) ?? "") <= today && today <= (sprintDay(s.finish) ?? "")) ?? null;
}

/** 下一個 Sprint：開始日在這個 Sprint 結束之後、最早的一個；沒有日期時取清單上的下一個。 */
export function nextSprint(list: readonly AdoTeamIteration[], current: AdoTeamIteration): AdoTeamIteration | null {
  const end = sprintDay(current.finish);
  if (end) {
    const later = list.filter((s) => (sprintDay(s.start) ?? "") > end).sort((a, b) => (sprintDay(a.start) ?? "").localeCompare(sprintDay(b.start) ?? ""));
    if (later.length) return later[0];
  }
  const i = list.findIndex((s) => s.path === current.path);
  return i >= 0 && i + 1 < list.length ? list[i + 1] : null;
}

/**
 * 給助理讀的 Sprint 進度（Markdown）：完成幾件、各狀態幾件、要注意的幾種各幾件，接著照上層分組列出每個工作項目
 * （編號、類型、標題、狀態、指派給誰、幾天沒更新）。畫面上看得到的才列（只看我、選的區域已經算在 `summary` 裡）。
 */
export function sprintMarkdown(sprint: { name: string; start: string | null; finish: string | null }, summary: SprintSummary, now: Date): string {
  const total = summary.counted.length;
  const out = [`# Sprint: ${sprint.name}`, ""];
  const [start, finish] = [sprintDay(sprint.start), sprintDay(sprint.finish)];
  if (start && finish) out.push(`- Dates: ${start} ~ ${finish}`);
  const left = workdaysLeft(sprint.finish, now);
  if (left !== null) out.push(`- Workdays left: ${left}`);
  out.push(`- Done: ${summary.done} / ${total}${total ? ` (${Math.round((summary.done / total) * 100)}%)` : ""}`);
  if (summary.states.length) out.push(`- By state: ${summary.states.map(([state, n]) => `${state} ${n}`).join(", ")}`);
  const w = summary.warnings;
  const notes: [string, number][] = [
    ["not done", w.open.length],
    ["unassigned", w.unassigned.length],
    ["no description", w.nodesc.length],
    [`not updated for ${STALE_DAYS}+ days`, w.stale.length],
    ["parents that can be closed", w.closable.length],
  ];
  out.push(`- Needs attention: ${notes.map(([label, n]) => `${label} ${n}`).join(", ")}`, "");
  const line = (item: AdoWorkItem, indent: string): string => {
    const stale = isDone(item) ? null : staleDays(item, now);
    const parts = [item.state, item.assignedTo ?? "unassigned"];
    if (stale !== null && stale >= STALE_DAYS) parts.push(`not updated for ${stale} days`);
    if (summary.emptyDescription?.has(item.id)) parts.push("no description");
    return `${indent}- #${item.id} [${item.kind}] ${item.title} (${parts.join("; ")})`;
  };
  for (const g of summary.groups) {
    if (g.solo && g.parent) {
      out.push(line(g.parent, ""));
      continue;
    }
    out.push(g.parent ? `${line(g.parent, "")} — done ${g.done}/${g.items.length}` : `- (no parent) — done ${g.done}/${g.items.length}`);
    for (const item of g.items) out.push(line(item, "  "));
  }
  return out.join("\n");
}
