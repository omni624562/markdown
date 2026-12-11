/**
 * 工作項目的狀態變化（右側欄「歷史」，見 app/state-graph-panel.ts）：從修改紀錄挑出狀態有變的那幾次，
 * 算出每個狀態停了多久。
 */
import type { AdoWorkItemRevision } from "./desktop.ts";

export interface StateStep {
  state: string;
  /** 那次改狀態時的原因（例如 Implementation started）。 */
  reason: string | null;
  who: string;
  /** 改成這個狀態的時間（毫秒）。 */
  at: number;
  /** 在這個狀態停了多久（毫秒）；目前的狀態算到現在。 */
  stayed: number;
  current: boolean;
}

const DAY = 86_400_000;

/** `revisions` 是修改紀錄（新的在前，和 `adoWorkItemHistory` 一樣）；回傳的步驟舊的在前。 */
export function stateSteps(
  revisions: readonly AdoWorkItemRevision[],
  now: number,
): StateStep[] {
  const steps: StateStep[] = [];
  for (const rev of [...revisions].reverse()) {
    const change = rev.fields.find((f) => f.field === "System.State");
    const state = change?.new?.trim();
    const at = rev.date ? Date.parse(rev.date) : NaN;
    if (!state || !Number.isFinite(at)) continue;
    const reason =
      rev.fields.find((f) => f.field === "System.Reason")?.new?.trim() || null;
    steps.push({
      state,
      reason,
      who: rev.author,
      at,
      stayed: 0,
      current: false,
    });
  }
  steps.forEach((s, i) => {
    const end = i + 1 < steps.length ? steps[i + 1].at : now;
    s.stayed = Math.max(0, end - s.at);
  });
  if (steps.length) steps[steps.length - 1].current = true;
  return steps;
}

/** 停了幾天（不到一天是 0）。 */
export const stayedDays = (ms: number): number => Math.floor(ms / DAY);

/** 從 `from` 到 `to` 隔了幾個日曆天（照這台電腦的時區；同一天是 0、昨天是 1），不管差了幾小時。 */
export function calendarDays(from: number, to: number): number {
  const day = (ms: number) => {
    const d = new Date(ms);
    return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY;
  };
  return Math.max(0, day(to) - day(from));
}

/** 下一個午夜（這台電腦的時區）還有多久（毫秒）。 */
export function untilMidnight(now: number): number {
  const d = new Date(now);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime() - now;
}
