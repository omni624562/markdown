/**
 * 通知清單（標題列的鈴鐺，app/notifications.ts）裡「新指派或有更新」的紀錄：合併、排序、清理、
 * 每一組先列幾項。都是純函式（「現在」與已讀的識別由呼叫端給）。
 *
 * - 同一張工作項目只留一筆：種類用最早的那一次，再記之後又有幾次；時間、標題用最近一次。
 * - 每一次各有自己的識別（`keys`）：有一次還沒讀就算沒讀（鈴鐺上一張只算 1），點了把全部算已讀。
 * - 已讀、而且最近一次超過 7 天的不再保留；最多留 50 筆，超過時先丟最舊的已讀，沒讀的盡量留著。
 * - 舊版存的是每一次各一筆（沒有 `keys`）：讀進來時一樣合併。
 */

/** 通知清單裡保留的一筆（新指派、有更新的工作項目）。 */
export interface NoticeEntry {
  /** 最近一次的識別。 */
  key: string;
  /** 最早那一次的種類。 */
  type: "assigned" | "updated";
  title: string;
  /** 最近一次的時間（ISO）。 */
  at: string;
  /** 最早那一次的時間（ISO）；只有一次時省略（就是 `at`）。 */
  since?: string;
  /** 合併進來的每一次的識別（舊的紀錄沒有，就是 `[key]`）。 */
  keys?: string[];
  /** 工作項目的編號與類型。 */
  id?: number;
  kind?: string;
  /** 工作項目已經結束了（「已完成」「已移除」）：清單上寫出來，不再算沒讀。之後又有新的一次就拿掉。 */
  note?: string;
}

/** 最多保留幾筆（合併之後）。 */
export const NOTICE_MAX = 50;
/** 已讀的過了幾天就不再保留。 */
export const NOTICE_KEEP_DAYS = 7;
/** 每一組先列幾項，其餘收在「再顯示 n 項」。 */
export const NOTICE_SHOWN = 5;
/** 一筆最多記幾次的識別（一張被改了上百次也不會無限長）。 */
const KEYS_MAX = 99;

export const noticeKeys = (n: NoticeEntry): string[] => (n.keys?.length ? n.keys : [n.key]);

/** 合併了幾次。 */
export const noticeCount = (n: NoticeEntry): number => noticeKeys(n).length;

/** 有任何一次還沒讀就算沒讀。 */
export const noticeUnread = (n: NoticeEntry, read: ReadonlySet<string>): boolean => noticeKeys(n).some((k) => !read.has(k));

const time = (iso: string | undefined): number => (iso ? Date.parse(iso) || 0 : 0);
const latest = (n: NoticeEntry) => time(n.at);
const earliest = (n: NoticeEntry) => time(n.since ?? n.at);

/** 合併用的識別：工作項目的編號。 */
function subject(n: NoticeEntry): string {
  return n.id ? `wi:${n.id}` : n.key;
}

/** 兩筆合成一筆：種類用最早的，標題、時間、識別用最近的；每一次的識別都留著。 */
function combine(a: NoticeEntry, b: NoticeEntry): NoticeEntry {
  const [older, newer] = latest(a) <= latest(b) ? [a, b] : [b, a];
  const first = earliest(a) <= earliest(b) ? a : b;
  const keys = [...new Set([...noticeKeys(older), ...noticeKeys(newer)])].slice(-KEYS_MAX);
  const since = first.since ?? first.at;
  const out: NoticeEntry = { ...newer, type: first.type, keys };
  if (since !== newer.at) out.since = since;
  else delete out.since;
  return out;
}

/** 同一張合成一筆；最近的在上面。 */
export function mergeNotices(list: readonly NoticeEntry[]): NoticeEntry[] {
  const by = new Map<string, NoticeEntry>();
  for (const n of list) {
    const s = subject(n);
    const had = by.get(s);
    by.set(s, had ? combine(had, n) : n);
  }
  return [...by.values()].sort((a, b) => latest(b) - latest(a));
}

/** 收進新的紀錄（同一張的併進原本那一筆）；最近的在上面。 */
export function addNotices(log: readonly NoticeEntry[], fresh: readonly NoticeEntry[]): NoticeEntry[] {
  return mergeNotices([...log, ...fresh]);
}

/**
 * 合併、清理：已讀而且最近一次超過 `NOTICE_KEEP_DAYS` 天的丟掉；超過 `max` 筆時先丟最舊的已讀，
 * 再不夠才丟最舊的沒讀。最近的在上面。
 */
export function tidyNotices(list: readonly NoticeEntry[], read: ReadonlySet<string>, now: Date, max = NOTICE_MAX): NoticeEntry[] {
  const cutoff = now.getTime() - NOTICE_KEEP_DAYS * 86_400_000;
  const out = mergeNotices(list).filter((n) => noticeUnread(n, read) || latest(n) >= cutoff);
  if (out.length <= max) return out;
  const drop = new Set(
    [...out]
      .sort((a, b) => Number(noticeUnread(a, read)) - Number(noticeUnread(b, read)) || latest(a) - latest(b))
      .slice(0, out.length - max),
  );
  return out.filter((n) => !drop.has(n));
}

/** 這張工作項目已經不是你的、已經結束了：清單上那一筆寫出原因（`note`）。回傳新的清單與那一筆每一次的識別（要算已讀）。 */
export function settleNotices(list: readonly NoticeEntry[], id: number, note: string): { list: NoticeEntry[]; keys: string[] } {
  const keys: string[] = [];
  const out = list.map((n) => {
    if (n.id !== id) return n;
    keys.push(...noticeKeys(n));
    return { ...n, note };
  });
  return { list: keys.length ? out : [...list], keys };
}

/** 工作項目已經不是你的（改派給別人、取消指派）：同一張的那一筆從清單拿掉，回傳拿掉的識別（要算已讀）。 */
export function dropNotices(list: readonly NoticeEntry[], id: number): { list: NoticeEntry[]; keys: string[] } {
  const gone = list.filter((n) => n.id === id);
  return { list: list.filter((n) => n.id !== id), keys: gone.flatMap(noticeKeys) };
}

/** 以前的版本把改派給別人的留在清單上、寫著原因：讀進來時拿掉。 */
const REASSIGNED = /^(已改派給 |Reassigned to )|^(已取消指派|Unassigned)$/;

/** 一組要先列哪幾項：收合時最多 `limit` 項，其餘幾項收起來（`hidden`）；展開時全部。 */
export function collapse<T>(rows: readonly T[], expanded: boolean, limit = NOTICE_SHOWN): { shown: T[]; hidden: number } {
  if (expanded || rows.length <= limit) return { shown: [...rows], hidden: 0 };
  return { shown: rows.slice(0, limit), hidden: rows.length - limit };
}

const isStrings = (v: unknown): v is string[] => Array.isArray(v) && v.every((k) => typeof k === "string");

/** 存下來的通知清單（格式不對的略過；舊版每一次各一筆的在這裡合併；以前的「Wiki 頁面被改了」不再保留）。 */
export function parseNotices(raw: string | null): NoticeEntry[] {
  try {
    const v = JSON.parse(raw ?? "[]") as unknown;
    if (!Array.isArray(v)) return [];
    const ok = v.filter(
      (e): e is NoticeEntry =>
        !!e && typeof e === "object" && typeof (e as NoticeEntry).key === "string" && typeof (e as NoticeEntry).title === "string" && ["assigned", "updated"].includes((e as NoticeEntry).type),
    );
    return mergeNotices(
      ok.filter((e) => !(typeof e.note === "string" && REASSIGNED.test(e.note))).map((e) => {
        const n = { ...e };
        if (!isStrings(n.keys)) delete n.keys;
        if (typeof n.since !== "string") delete n.since;
        if (typeof n.note !== "string") delete n.note;
        return n;
      }),
    );
  } catch {
    return [];
  }
}
