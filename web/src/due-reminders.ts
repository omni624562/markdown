/**
 * 目標日期（Target Date，`Microsoft.VSTS.Scheduling.TargetDate`）的提醒：哪些工作項目今天到期、已過期、
 * 下一個工作天到期，什麼時候該跳通知。都是純函式（「現在」由呼叫端給），畫面與通知在 app/notifications.ts。
 *
 * - 分到哪一天一律用電腦的當地日期：伺服器上是 UTC 的時間，台灣時間 12/04 00:00 存成 12/03 16:00Z，不能算成 12/03。
 * - 換成當地時間後不是 00:00 的當成有時刻（例如 22:00 的部署），顯示時刻；時刻過了、當天還沒結束仍算「今天到期」，隔天才算過期。
 * - 「還沒結束」和清單一樣看狀態的分類（work-item-state.ts）：完成、關閉、移除的不提醒。
 * - 工作天只看週一到週五（不知道各地的假日）。
 */
import { t } from "./i18n.ts";
import { stateTone } from "./work-item-state.ts";

export type DueWhen = "today" | "overdue" | "next";

export interface DueSource {
  id: number;
  state: string;
  targetDate?: string | null;
}

export interface DueEntry<T extends DueSource = DueSource> {
  item: T;
  when: DueWhen;
  /** 離目標日期幾天（當地日期）：0 是今天，負的是過期幾天。 */
  days: number;
  /** 目標日期的當地日期（`2026-12-04`）。 */
  day: string;
  /** 有時刻時是當地的時刻（`22:00`）；只有日期（當地 00:00）時是 null。 */
  time: string | null;
  /** 目標日期的時間（毫秒）。 */
  at: number;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** 當地日期 `2026-12-04`。 */
export function localDay(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** 日期是第幾天（只拿來算兩個日期差幾天、星期幾）。 */
function dayNumber(day: string): number {
  const [y, m, d] = day.split("-").map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / 86_400_000);
}

export function addDays(day: string, n: number): string {
  return new Date((dayNumber(day) + n) * 86_400_000).toISOString().slice(0, 10);
}

/** 下一個工作天（週一到週五）：週五、週六、週日的下一個工作天都是週一。 */
export function nextWorkday(day: string): string {
  let next = addDays(day, 1);
  // 1970-01-01 是週四：(天數 + 4) % 7 是星期幾（0 是週日）。
  while ([0, 6].includes((((dayNumber(next) + 4) % 7) + 7) % 7)) next = addDays(next, 1);
  return next;
}

/** 當地的時刻 `22:00`；剛好是 00:00（只有日期）時是 null。 */
export function localTime(d: Date): string | null {
  return d.getHours() || d.getMinutes() ? `${pad(d.getHours())}:${pad(d.getMinutes())}` : null;
}

/**
 * 查詢到哪一天為止（`YYYY-MM-DD`）：下一個工作天再多留兩天。伺服器比日期只比到「天」、用的是它自己的時區，
 * 多查一點回來再用當地日期精確地分（`classifyDue`）。
 */
export function queryBefore(now: Date): string {
  return addDays(nextWorkday(localDay(now)), 2);
}

export interface DueOptions {
  /** 前一個工作天也提醒（列出下一個工作天以前到期的）。 */
  before: boolean;
  /** 按了「不再提醒」的項目：編號 → 當時的目標日期。目標日期之後被改了就重新算。 */
  dismissed?: Record<string, string>;
}

/** 該提醒的工作項目：今天到期的在前，再來是已過期的（過期久的在前）、下一個工作天以前到期的；同一組裡照到期時間。 */
export function classifyDue<T extends DueSource>(items: readonly T[], now: Date, options: DueOptions): DueEntry<T>[] {
  const today = localDay(now);
  const last = nextWorkday(today);
  const out: DueEntry<T>[] = [];
  const seen = new Set<number>();
  for (const item of items) {
    if (!item.targetDate || seen.has(item.id)) continue;
    const tone = stateTone(item.state);
    if (tone === "closed" || tone === "removed") continue;
    const date = new Date(item.targetDate);
    if (Number.isNaN(date.getTime())) continue;
    if (options.dismissed?.[String(item.id)] === item.targetDate) continue;
    const day = localDay(date);
    const days = dayNumber(day) - dayNumber(today);
    const when: DueWhen = days < 0 ? "overdue" : days === 0 ? "today" : "next";
    if (when === "next" && (!options.before || day > last)) continue;
    seen.add(item.id);
    out.push({ item, when, days, day, time: localTime(date), at: date.getTime() });
  }
  const order: Record<DueWhen, number> = { today: 0, overdue: 1, next: 2 };
  return out.sort((a, b) => order[a.when] - order[b.when] || a.at - b.at || a.item.id - b.item.id);
}

/** 一個工作項目的到期狀況（工作項目清單上的標記用；不管「不再提醒」）。今天、過期以外的回傳 null。 */
export function dueMark(item: DueSource, now: Date): DueEntry | null {
  const [entry] = classifyDue([item], now, { before: false });
  return entry ?? null;
}

/** 「今天到期」「今天 22:00 到期」「過期 2 天」「明天到期」「3 天後到期」。 */
export function dueLabel(e: Pick<DueEntry, "when" | "days" | "time">): string {
  if (e.when === "overdue") return t("過期 {n} 天", { n: -e.days });
  if (e.when === "today") return e.time ? t("今天 {time} 到期", { time: e.time }) : t("今天到期");
  if (e.days === 1) return e.time ? t("明天 {time} 到期", { time: e.time }) : t("明天到期");
  return t("{n} 天後到期", { n: e.days });
}

/** `09:00` → 從午夜起的分鐘數；格式不對時是 9:00。 */
export function minutesOf(at: string): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(at);
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return 9 * 60;
  return Number(m[1]) * 60 + Number(m[2]);
}

/** 每天那一次通知過的：哪一天、哪幾張。 */
export interface DailySent {
  day: string;
  ids: number[];
}

/**
 * 每天那一次提醒這次要發哪幾張：過了設定的時刻（`at`，例如 `09:00`）才發；今天已經通知過的不再發
 * （程式晚開就在開啟後的第一次檢查發，重開也不重發）。
 */
export function dailyFresh<T extends DueSource>(entries: readonly DueEntry<T>[], now: Date, at: string, sent: DailySent | null): DueEntry<T>[] {
  if (now.getHours() * 60 + now.getMinutes() < minutesOf(at)) return [];
  const done = sent?.day === localDay(now) ? new Set(sent.ids) : new Set<number>();
  return entries.filter((e) => !done.has(e.item.id));
}

export function addDailySent(sent: DailySent | null, now: Date, ids: readonly number[]): DailySent {
  const day = localDay(now);
  return { day, ids: [...new Set([...(sent?.day === day ? sent.ids : []), ...ids])] };
}

export const SOON_MS = 60 * 60_000;

/** 「到期前 1 小時」那一次記的識別：目標日期改了就是另一次。 */
export const soonKey = (e: DueEntry): string => `${e.item.id}@${e.item.targetDate ?? ""}`;

/** 有時刻、再不到 1 小時就到期（還沒過）、這個目標日期還沒提醒過的。 */
export function soonFresh<T extends DueSource>(entries: readonly DueEntry<T>[], now: Date, sent: readonly string[]): DueEntry<T>[] {
  const ms = now.getTime();
  return entries.filter((e) => e.time !== null && e.at > ms && e.at - ms <= SOON_MS && !sent.includes(soonKey(e)));
}

/** 下一個「到期前 1 小時」還要等多久（毫秒）；沒有的話是 null。用查到的清單在本機排計時器，不必為此多問伺服器。 */
export function nextSoonDelay(entries: readonly DueEntry[], now: Date, sent: readonly string[]): number | null {
  const ms = now.getTime();
  const waits = entries.filter((e) => e.time !== null && e.at - SOON_MS > ms && !sent.includes(soonKey(e))).map((e) => e.at - SOON_MS - ms);
  return waits.length ? Math.min(...waits) : null;
}

/** 今天設定的時刻還要等多久（毫秒）；已經過了是 null。 */
export function dailyDelay(now: Date, at: string): number | null {
  const target = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, minutesOf(at)).getTime();
  return target > now.getTime() ? target - now.getTime() : null;
}

/** 鈴鐺上算「沒看過」的識別：過期的每天算一次新的。 */
export const dueReadKey = (e: DueEntry, now: Date): string => `due:${e.item.id}:${localDay(now)}`;

/** 通知清單裡保留的一筆（新指派、有更新的工作項目，或被改了的 Wiki 頁面）。 */
export interface NoticeEntry {
  /** 識別（同一件事只記一次）。 */
  key: string;
  type: "assigned" | "updated" | "wiki";
  title: string;
  /** 記下來的時間（ISO）。 */
  at: string;
  /** 工作項目的編號與類型。 */
  id?: number;
  kind?: string;
  /** Wiki 頁面：分頁的識別與重新開啟的方式。 */
  tab?: string;
  ref?: unknown;
}

export const NOTICE_MAX = 50;

/** 新的放最前面；同一件事（同一個識別）只留新的那一筆；最多留 `max` 筆。 */
export function addNotices(log: readonly NoticeEntry[], fresh: readonly NoticeEntry[], max = NOTICE_MAX): NoticeEntry[] {
  const keys = new Set(fresh.map((f) => f.key));
  return [...fresh, ...log.filter((e) => !keys.has(e.key))].slice(0, max);
}

/** 鈴鐺上的數字：沒有時是空字串，超過 99 是 `99+`。 */
export function badgeText(n: number): string {
  return n <= 0 ? "" : n > 99 ? "99+" : String(n);
}

/** 存下來的通知清單（格式不對的略過）。 */
export function parseNotices(raw: string | null): NoticeEntry[] {
  try {
    const v = JSON.parse(raw ?? "[]") as unknown;
    if (!Array.isArray(v)) return [];
    return v
      .filter(
        (e): e is NoticeEntry =>
          !!e && typeof e === "object" && typeof (e as NoticeEntry).key === "string" && typeof (e as NoticeEntry).title === "string" && ["assigned", "updated", "wiki"].includes((e as NoticeEntry).type),
      )
      .slice(0, NOTICE_MAX);
  } catch {
    return [];
  }
}
