/**
 * 「指派給」的常用名單：自動記下指派過的人（最常用、最近的在前），按 ☆ 固定的排最前面、一直留著。
 * 依連線的伺服器分開記（換伺服器時不會列別台的人），存在這台電腦。
 */
import * as storage from "./storage.ts";

export interface FavoritePerson {
  /** 顯示名稱。 */
  name: string;
  /** 指派時用的帳號（伺服器的 uniqueName）。 */
  unique: string;
  /** 按 ☆ 固定。 */
  pinned?: boolean;
  /** 指派過幾次、最後一次是什麼時候（毫秒）。 */
  count: number;
  last: number;
}

/** 沒固定的最多列幾位。 */
export const RECENT_SHOWN = 5;
/** 沒固定的最多記幾位（列出來的是其中最常用的）。 */
const KEEP = 30;
const KEY = "assign-favorites";

function load(): Record<string, FavoritePerson[]> {
  try {
    const v = JSON.parse(storage.load(KEY) ?? "{}") as unknown;
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, FavoritePerson[]>) : {};
  } catch {
    return {};
  }
}

function people(server: string): FavoritePerson[] {
  const list = load()[server];
  return Array.isArray(list)
    ? list.filter((p) => p && typeof p.name === "string" && typeof p.unique === "string" && p.unique)
    : [];
}

/** 常用的在前：次數多的、再來是最近的。 */
const byUse = (a: FavoritePerson, b: FavoritePerson) => b.count - a.count || b.last - a.last;

function save(server: string, list: FavoritePerson[]): void {
  const pinned = list.filter((p) => p.pinned);
  const recent = list.filter((p) => !p.pinned).sort(byUse).slice(0, KEEP);
  storage.save(KEY, JSON.stringify({ ...load(), [server]: [...pinned, ...recent] }));
}

/** 列在選單裡的：固定的在前，再來是最常用的 `RECENT_SHOWN` 位。 */
export function favoritePeople(server: string): FavoritePerson[] {
  const list = people(server);
  return [...list.filter((p) => p.pinned).sort(byUse), ...list.filter((p) => !p.pinned).sort(byUse).slice(0, RECENT_SHOWN)];
}

/** 指派了這個人：次數加一（名稱換了就跟著換）。 */
export function recordAssigned(server: string, person: { name: string; unique: string }, now = Date.now()): void {
  if (!server || !person.unique) return;
  const list = people(server);
  const hit = list.find((p) => p.unique === person.unique);
  if (hit) Object.assign(hit, { name: person.name, count: hit.count + 1, last: now });
  else list.push({ name: person.name, unique: person.unique, count: 1, last: now });
  save(server, list);
}

/** 固定或取消固定（還沒記過的人也可以直接固定）。 */
export function setPinned(server: string, person: { name: string; unique: string }, pinned: boolean, now = Date.now()): void {
  if (!server || !person.unique) return;
  const list = people(server);
  const hit = list.find((p) => p.unique === person.unique);
  if (hit) hit.pinned = pinned || undefined;
  else if (pinned) list.push({ name: person.name, unique: person.unique, pinned: true, count: 0, last: now });
  save(server, list);
}

/** 從常用名單拿掉（之後再指派這個人時會重新記）。 */
export function forgetPerson(server: string, unique: string): void {
  save(server, people(server).filter((p) => p.unique !== unique));
}

export function isPinned(server: string, unique: string): boolean {
  return people(server).some((p) => p.unique === unique && p.pinned);
}

/** 打字篩選：名稱或帳號包含輸入的字（不分大小寫）。 */
export function matchPeople<T extends { name: string; unique: string }>(list: T[], query: string): T[] {
  const q = query.trim().toLowerCase();
  if (!q) return list;
  return list.filter((p) => p.name.toLowerCase().includes(q) || p.unique.toLowerCase().includes(q));
}
