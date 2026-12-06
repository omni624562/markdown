/**
 * 標題列的「通知」鈴鐺與目標日期的提醒（桌面版、連上 Azure DevOps 之後才有；沒連線時和助理按鈕一樣藏起來）。
 *
 * - 鈴鐺：有沒看過的通知時顯示數字。點一下開清單（Popover，一律留在視窗內、太高時捲動），分組列出今天到期、已過期、
 *   即將到期的工作項目，以及新指派或有更新的工作項目、被改了的 Wiki 頁面（原本只有 Windows 通知的也收進來）。
 *   點一列就打開它並算已讀；到期的各有「不再提醒」；最下面是「通知設定…」。
 * - 新指派、有更新、Wiki 被改了的：同一張（同一頁）只列一列，寫出之後又有幾次，最新的在上面；已讀而且超過 7 天的清掉，
 *   最多留 50 筆（規則在 notice-list.ts）。每一組先列 5 項，其餘收在「再顯示 n 項」，清單關掉就恢復收合。
 * - 目標日期（Target Date）的提醒：照背景檢查的頻率（app/background-checks.ts）一次查出「指派給我、還沒結束、
 *   目標日期快到或已過」的工作項目；從到期前幾個工作天（設定）起，每天過了設定的時刻發一則 Windows 通知（好幾個合成一則，
 *   同一張同一天只發一次，重開也不重發）；有時刻的在到期前多久（設定）再發一次，視窗不在最前面時讓工作列的圖示閃。
 *   到那個時刻的計時器用查到的清單在本機排，不多問伺服器。
 * - 沒看過的數字變了就告訴原生端（工作列圖示上的數字、系統匣的紅點與提示文字）：縮小、縮到系統匣時也看得到。
 * - 查詢失敗時清單最上面寫出原因與「重試」（仍顯示上次查到的），不會無聲無息。
 * - 判斷的規則（哪一天、工作天、什麼時候發）都在 due-reminders.ts。
 * - 在 oMarker 裡改了、打開時讀到最新的內容（`workItemSettled`）：已經不是你的、已經結束的馬上從到期的幾組拿掉，
 *   「新指派或有更新」那一筆算已讀並寫出原因；存檔成功後也重新查一次到期的清單（`dueChanged`）。在網頁上改的等下一次背景檢查。
 * - 這些工作項目只留在這台電腦（清單與通知），不會送給助理。
 */
import {
  addDailySent,
  badgeText,
  classifyDue,
  dailyDelay,
  dailyFresh,
  type DailySent,
  type DueEntry,
  dueLabel,
  dueReadKey,
  minutesLeft,
  nextSoonDelay,
  queryBefore,
  soonFresh,
  soonKey,
  withinLead,
} from "../due-reminders.ts";
import { type AdoWorkItem, desktop } from "../desktop.ts";
import { errorMessage } from "../error-log.ts";
import { addNotices, collapse, NOTICE_SHOWN, noticeCount, type NoticeEntry, noticeKeys, noticeUnread, parseNotices, settleNotices, tidyNotices } from "../notice-list.ts";
import { timeAgo } from "../history-label.ts";
import { stateTone } from "../work-item-state.ts";
import { t } from "../i18n.ts";
import * as storage from "../storage.ts";
import { containWheel } from "../ui/contain-wheel.ts";
import { icon } from "../ui/icons.ts";
import { shortDate } from "../ui/issues-panel.ts";
import { placeMenu } from "../ui/menu-place.ts";
import type { ItemShortcut } from "../wiki-shortcuts.ts";
import { commands } from "./commands.ts";
import { app } from "./context.ts";
import { itemTabs, selectItem } from "./item-tabs.ts";
import { openWorkItemById } from "./quick-open.ts";
import { settingsDialog } from "./settings-ui.ts";
import { openBarShortcut } from "./work-items-panel.ts";

type Due = DueEntry<AdoWorkItem>;

function loadJson<T>(key: string, fallback: T, ok: (v: unknown) => boolean): T {
  try {
    const v = JSON.parse(storage.load(key) ?? "null") as unknown;
    return ok(v) ? (v as T) : fallback;
  } catch {
    return fallback;
  }
}
const isObject = (v: unknown) => !!v && typeof v === "object" && !Array.isArray(v);

/** 上次查到的到期項目（重開之後先顯示，再重新查）。 */
let dueItems: AdoWorkItem[] = loadJson<AdoWorkItem[]>("due-items", [], Array.isArray);
/** 這次執行有沒有向伺服器查到過。 */
let dueLoaded = false;
let dueLoading = false;
let lastFetch = 0;
/** 最後一次查詢失敗的原因；查成功就清掉。 */
let dueError: string | null = null;
/** 查詢中又有人要查。 */
let refetch = false;
/** 按了「不再提醒」的：編號 → 當時的目標日期。 */
let dismissed = loadJson<Record<string, string>>("due-dismissed", {}, isObject);
let sentDaily = loadJson<DailySent | null>("due-sent", null, (v) => isObject(v) && Array.isArray((v as DailySent).ids));
let sentSoon = loadJson<string[]>("due-sent-soon", [], Array.isArray);
const read = new Set<string>(loadJson<string[]>("notices-read", [], Array.isArray));
/** 新指派、有更新、Wiki 被改了：同一張只留一筆（舊版存的每一次各一筆在讀進來時合併），舊的已讀的清掉。 */
let notices: NoticeEntry[] = tidyNotices(parseNotices(storage.load("notices")), read, new Date());
if ((storage.load("notices") ?? "[]") !== JSON.stringify(notices)) storage.save("notices", JSON.stringify(notices));
/** 清單裡展開了的組（「再顯示 n 項」）；清單關掉就恢復成收合。 */
const expanded = new Set<string>();

const bell = document.createElement("button");
const badge = document.createElement("span");
const box = document.createElement("div");
let timer = 0;

const available = () => !!desktop && !!app.ado?.account;
const dueOn = () => app.settings.value.dueNotify;

/** 提前幾個工作天開始提醒。 */
const lead = () => Number(app.settings.value.dueNotifyLead);
/** 有時刻的在到期前多久再提醒一次（毫秒）；0 是不提醒。 */
const soonMs = () => Number(app.settings.value.dueNotifySoon) * 60_000;

/** 列在鈴鐺裡的：提前幾個工作天以內的，加上已經進到「到期前多久」的。 */
function entries(now = new Date()): Due[] {
  if (!dueOn()) return [];
  return classifyDue(dueItems, now, { lead: lead(), soonMs: soonMs(), dismissed });
}

/** 還沒到期的全部（排「到期前多久」的計時器用）。 */
function upcoming(now: Date): Due[] {
  return classifyDue(dueItems, now, { lead: 0, all: true, dismissed });
}

/** 列出來的通知（開著程式好幾天時，已讀而且超過 7 天的也不再列）。 */
function current(now = new Date()): NoticeEntry[] {
  return tidyNotices(notices, read, now);
}

/** 收進新的紀錄（同一張的併進原本那一筆）並存起來。 */
function record(fresh: NoticeEntry[]): void {
  notices = tidyNotices(addNotices(notices, fresh), read, new Date());
  storage.save("notices", JSON.stringify(notices));
  render();
}

function saveRead(): void {
  storage.save("notices-read", JSON.stringify([...read].slice(-500)));
}

/** 沒看過的各有幾則（照清單的分組）。 */
function unreadGroups(now: Date): [string, number][] {
  const due = entries(now).filter((e) => !read.has(dueReadKey(e, now)));
  // 同一張合成一筆：有一次沒讀就算 1。
  const fresh = current(now).filter((n) => noticeUnread(n, read));
  const groups: [string, number][] = [
    [t("今天到期"), due.filter((e) => e.when === "today").length],
    [t("已過期"), due.filter((e) => e.when === "overdue").length],
    [t("即將到期"), due.filter((e) => e.when === "next").length],
    [t("新指派或有更新"), fresh.filter((n) => n.type !== "wiki").length],
    [t("Wiki 頁面被改了"), fresh.filter((n) => n.type === "wiki").length],
  ];
  return groups.filter(([, n]) => n > 0);
}

function unreadCount(now = new Date()): number {
  return unreadGroups(now).reduce((sum, [, n]) => sum + n, 0);
}

/** 上次告訴原生端的（數字與摘要都沒變就不再呼叫）；原生端一開始是 0。 */
let badgeSent = "0|";

/** 工作列圖示上的數字、系統匣的紅點與提示文字（「今天到期 2、已過期 1」）：縮小或縮到系統匣時也看得到。 */
function syncBadge(groups: [string, number][]): void {
  const count = groups.reduce((sum, [, n]) => sum + n, 0);
  const summary = groups.map(([label, n]) => `${label} ${n}`).join(t("、"));
  const key = `${count}|${summary}`;
  if (key === badgeSent) return;
  badgeSent = key;
  void desktop?.setNoticeBadge(count, summary).catch(() => {});
}

/** 鈴鐺上的數字與提示。 */
function renderBell(): void {
  bell.hidden = !available();
  const groups = bell.hidden ? [] : unreadGroups(new Date());
  const n = groups.reduce((sum, [, c]) => sum + c, 0);
  syncBadge(groups);
  badge.textContent = badgeText(n);
  badge.hidden = !n;
  const label = t("通知");
  // 寫出是哪幾種（和圖示列「工作項目」上的數字算法不同：這裡是鈴鐺裡沒看過的通知，包括到期提醒與 Wiki 頁面）。
  const summary = groups.map(([g, c]) => `${g} ${c}`).join(t("、"));
  bell.setAttribute("aria-label", n ? t("{label}：{n} 則沒看過（{summary}）", { label, n, summary }) : label);
  bell.title = bell.getAttribute("aria-label")!;
}

function render(): void {
  renderBell();
  if (box.matches(":popover-open")) fill();
}

/** 發 Windows 通知（好幾個合成一則）。`soon` 是「到期前多久」那一次：寫出還有多久，設定要閃時讓工作列的圖示閃。 */
function send(list: Due[], soon: boolean, now: Date): void {
  const items = list.map((e) => ({ id: e.item.id, title: e.item.title, kind: e.item.kind, days: e.days, time: e.time, ...(soon ? { minutes: minutesLeft(e, now) } : {}) }));
  void desktop?.notifyDueItems(items, soon, soon && app.settings.value.dueNotifyFlash).catch(() => {});
}

/** 該發的提醒：每天那一次（過了設定的時刻）與「到期前多久」那一次。用手上的清單，不問伺服器。 */
function remind(): void {
  if (!available() || !dueOn()) return;
  const now = new Date();
  const list = entries(now);
  // 每天那一次只發「提前幾個工作天」以內的（因為快到期才列進來的，由下面那一次提醒）。
  const daily = dailyFresh(list.filter((e) => withinLead(e, now, lead())), now, app.settings.value.dueNotifyAt, sentDaily);
  if (daily.length) {
    sentDaily = addDailySent(sentDaily, now, daily.map((e) => e.item.id));
    storage.save("due-sent", JSON.stringify(sentDaily));
    send(daily, false, now);
  }
  // 設定改長了、那個時刻已經過了但還沒到期的，這裡補發一次（同一個目標日期只發一次）。
  const soon = soonFresh(list, now, sentSoon, soonMs());
  if (soon.length) {
    sentSoon = [...sentSoon, ...soon.map(soonKey)].slice(-200);
    storage.save("due-sent-soon", JSON.stringify(sentSoon));
    // 每天那一次剛好也在這段時間內（例如 9:30 到期、9:00 提醒）：已經寫在那一則裡，不再多發一則。
    const fresh = soon.filter((e) => !daily.includes(e));
    if (fresh.length) send(fresh, true, now);
  }
  schedule(now);
}

/** 排到下一個該提醒的時刻（今天設定的時刻、下一個「到期前多久」）：到了用手上的清單提醒。 */
function schedule(now: Date): void {
  clearTimeout(timer);
  const waits = [dailyDelay(now, app.settings.value.dueNotifyAt), nextSoonDelay(upcoming(now), now, sentSoon, soonMs())].filter((w): w is number => w !== null);
  if (!waits.length) return;
  timer = window.setTimeout(() => {
    remind();
    render();
  }, Math.min(...waits) + 500);
}

/**
 * 檢查目標日期：`fetch` 時向伺服器查一次（背景檢查、啟動、打開清單時），否則只用手上的清單重新算
 * （設定改了、時間到了）。
 */
export async function checkDue(fetch = true): Promise<void> {
  if (!available()) return renderBell();
  if (!dueOn()) {
    clearTimeout(timer);
    return render();
  }
  // 正在查：查完會一起算；這時又要查的（例如提前的天數剛改了），查完再查一次。
  if (dueLoading) {
    refetch ||= fetch;
    return;
  }
  if (fetch) {
    lastFetch = Date.now();
    dueLoading = true;
    render();
    try {
      const got = await desktop!.adoWorkItemsDue(queryBefore(new Date(), lead()));
      dueItems = Array.isArray(got) ? got : [];
      dueLoaded = true;
      dueError = null;
      storage.save("due-items", JSON.stringify(dueItems));
    } catch (e) {
      // 連不上：先用上次查到的，下次再查；原因寫在清單最上面（不跳 Windows 通知）。
      dueError = errorMessage(e) || t("連不上伺服器");
    } finally {
      dueLoading = false;
    }
    if (refetch) {
      refetch = false;
      return checkDue();
    }
  }
  remind();
  render();
}

/** 新指派或有更新的工作項目（原本只跳 Windows 通知的）收進通知清單。 */
export function recordWorkItemNotices(list: { w: AdoWorkItem; mark: "new" | "updated"; key: string }[]): void {
  const at = new Date().toISOString();
  record(list.map(({ w, mark, key }) => ({ key: `wi:${key}`, type: mark === "new" ? "assigned" : "updated", title: w.title, at: w.changed ?? at, id: w.id, kind: w.kind })));
}

/** 開著的 Wiki 頁面被別人改了：收進通知清單。 */
export function recordWikiNotices(list: { key: string; name: string; version: string; ref: ItemShortcut | null }[]): void {
  const at = new Date().toISOString();
  record(list.map((p) => ({ key: `wiki:${p.key}@${p.version}`, type: "wiki", title: p.name, at, tab: p.key, ref: p.ref })));
}

function markRead(...keys: string[]): void {
  const fresh = keys.filter((k) => !read.has(k));
  if (!fresh.length) return;
  for (const k of fresh) read.add(k);
  saveRead();
  render();
}

function markAllRead(): void {
  const now = new Date();
  for (const e of entries(now)) read.add(dueReadKey(e, now));
  for (const n of notices) for (const k of noticeKeys(n)) read.add(k);
  saveRead();
  render();
}

/**
 * 讀到一張工作項目最新的內容（打開、在 oMarker 裡改了之後重新讀取）：跟查到的時候比，指派給別人（或取消指派）、
 * 已經結束的，馬上從到期的幾組拿掉，「新指派或有更新」那一筆算已讀並寫出原因；還是你的就換上最新的狀態、目標日期與標題。
 * 只看到期清單或背景檢查查到的（指派給你的）那幾張，別人的工作項目打開了也不動。
 */
export function workItemSettled(item: AdoWorkItem): void {
  const was = dueItems.find((w) => w.id === item.id) ?? app.pollItems.find((w) => w.id === item.id);
  if (!was) return;
  const tone = stateTone(item.state);
  const reassigned = (was.assignedTo ?? "") !== (item.assignedTo ?? "");
  const note = reassigned
    ? item.assignedTo
      ? t("已改派給 {name}", { name: item.assignedTo })
      : t("已取消指派")
    : tone === "closed"
      ? t("已完成")
      : tone === "removed"
        ? t("已移除")
        : null;
  if (dueItems.some((w) => w.id === item.id)) {
    dueItems = note
      ? dueItems.filter((w) => w.id !== item.id)
      : dueItems.map((w) => (w.id === item.id ? { ...w, state: item.state, title: item.title, targetDate: item.targetDate !== undefined ? item.targetDate : w.targetDate } : w));
    storage.save("due-items", JSON.stringify(dueItems));
  }
  if (note) {
    const settled = settleNotices(notices, item.id, note);
    if (settled.keys.length) {
      notices = settled.list;
      storage.save("notices", JSON.stringify(notices));
      for (const k of settled.keys) read.add(k);
      saveRead();
    }
  }
  render();
}

/** 在 oMarker 裡改了工作項目（一張或好幾張）：重新查一次到期的清單，不等下一次背景檢查。 */
export function dueChanged(): void {
  if (available() && dueOn()) void checkDue();
}

/** 這一張不再提醒（不列在清單、不發通知）；目標日期之後被改了才重新算。 */
function dismiss(e: Due): void {
  dismissed = { ...dismissed, [String(e.item.id)]: e.item.targetDate ?? "" };
  // 只留還查得到的項目（結束、改期的不必一直記著）。
  const known = new Set(dueItems.map((w) => String(w.id)));
  dismissed = Object.fromEntries(Object.entries(dismissed).filter(([id]) => known.has(id)));
  storage.save("due-dismissed", JSON.stringify(dismissed));
  render();
}

/** 打開一則通知：這一張的每一次都算已讀。 */
function openNotice(n: NoticeEntry): void {
  markRead(...noticeKeys(n));
  if (n.type !== "wiki") {
    if (n.id) void openWorkItemById(n.id);
    return;
  }
  const tab = itemTabs.find((x) => x.key === n.tab);
  if (tab) selectItem(tab.id);
  else if (n.ref) void openBarShortcut(n.ref as ItemShortcut);
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

/** 清單的一列：標題（太長截掉）、下面的小字；沒看過的前面有圓點。`extra` 是右邊的小按鈕（不再提醒）。 */
function row(title: string, meta: string, unread: boolean, open: () => void, extra?: HTMLElement): HTMLElement {
  const item = el("div", "notif-item");
  item.classList.toggle("unread", unread);
  const b = el("button", "notif-open");
  b.type = "button";
  b.title = title;
  const dot = el("span", "notif-dot");
  dot.setAttribute("aria-hidden", "true");
  const text = el("span", "notif-text");
  text.append(el("span", "notif-title", title), el("span", "notif-meta", meta));
  b.append(dot, text);
  if (unread) b.setAttribute("aria-label", t("{title}（沒看過）", { title }));
  b.addEventListener("click", () => {
    box.hidePopover();
    open();
  });
  item.append(b);
  if (extra) item.append(extra);
  return item;
}

function dueRow(e: Due, now: Date): HTMLElement {
  const w = e.item;
  const date = e.time ? t("{date} {time}", { date: shortDate(w.targetDate), time: e.time }) : shortDate(w.targetDate);
  const meta = [t("{kind} {id}", { kind: w.kind, id: w.id }), dueLabel(e), e.when === "today" ? "" : t("目標日期 {date}", { date })].filter(Boolean).join("・");
  const mute = el("button", "notif-mute");
  mute.type = "button";
  const label = t("不再提醒");
  mute.title = t("不再提醒這一張（目標日期改了才會再提醒）");
  mute.setAttribute("aria-label", t("{label}：{title}", { label, title: w.title }));
  mute.append(icon("bell-off"), el("span", "", label));
  mute.addEventListener("click", () => dismiss(e));
  const key = dueReadKey(e, now);
  const item = row(w.title, meta, !read.has(key), () => {
    markRead(key);
    void openWorkItemById(w.id);
  }, mute);
  item.dataset.id = String(w.id);
  item.dataset.due = e.when;
  return item;
}

/** 「新指派給你」「新指派給你，之後有更新（2 次）」「有更新（3 次）」「被別人改了」。 */
function noticeMark(n: NoticeEntry): string {
  const count = noticeCount(n);
  if (n.type === "assigned") return count > 1 ? t("新指派給你，之後有更新（{n} 次）", { n: count - 1 }) : t("新指派給你");
  if (n.type === "updated") return count > 1 ? t("有更新（{n} 次）", { n: count }) : t("有更新");
  return count > 1 ? t("被別人改了（{n} 次）", { n: count }) : t("被別人改了");
}

function noticeRow(n: NoticeEntry): HTMLElement {
  const ago = timeAgo(new Date(n.at).getTime() || Date.now());
  const what = n.type === "wiki" ? t("Wiki 頁面") : t("{kind} {id}", { kind: n.kind ?? "", id: n.id ?? "" });
  const item = row(n.title, [what, n.note ?? noticeMark(n), ago].join("・"), noticeUnread(n, read), () => openNotice(n));
  if (n.id) item.dataset.id = String(n.id);
  return item;
}

/**
 * 一組最下面的「再顯示 n 項」（`more`）或「收起」：按了重畫清單。展開後焦點移到第一個新出現的項目，
 * 收起後留在「再顯示」上（用鍵盤也接得下去）。
 */
function moreButton(group: string, label: string, glyph: "chevron-down" | "chevron-up", more: boolean): HTMLElement {
  const b = el("button", "notif-more");
  b.type = "button";
  b.id = `notif-more-${group}`;
  b.setAttribute("aria-expanded", String(!more));
  b.append(el("span", "", label), icon(glyph));
  b.addEventListener("click", () => {
    if (more) expanded.add(group);
    else expanded.delete(group);
    fill();
    const target = more ? box.querySelectorAll<HTMLElement>(`[data-group="${group}"] .notif-open`)[NOTICE_SHOWN] : box.querySelector<HTMLElement>(`#notif-more-${group}`);
    target?.focus();
  });
  return b;
}

/** 重畫清單的內容。 */
function fill(): void {
  const now = new Date();
  const keep = box.scrollTop;
  // 重畫之後焦點留在原來的按鈕上（按了「重試」、「全部標示為已讀」）。
  const focused = box.contains(document.activeElement) ? document.activeElement?.id : "";
  const head = el("div", "notif-head");
  const all = el("button", "notif-all", t("全部標示為已讀"));
  all.type = "button";
  all.id = "notif-read-all";
  all.disabled = !unreadCount(now);
  all.addEventListener("click", markAllRead);
  head.append(el("strong", "", t("通知")), all);

  const body = el("div", "notif-body");
  // 每一組先列 5 項，其餘收在「再顯示 n 項」；組名的數字是全部的數量。
  const group = (id: string, title: string, rows: HTMLElement[]) => {
    if (!rows.length) return;
    const section = el("section", "notif-group");
    section.dataset.group = id;
    const h = el("div", "menu-head", t("{title}（{n}）", { title, n: rows.length }));
    h.setAttribute("role", "heading");
    h.setAttribute("aria-level", "3");
    const { shown, hidden } = collapse(rows, expanded.has(id));
    section.append(h, ...shown);
    if (hidden) section.append(moreButton(id, t("再顯示 {n} 項", { n: hidden }), "chevron-down", true));
    else if (rows.length > NOTICE_SHOWN) section.append(moreButton(id, t("收起"), "chevron-up", false));
    body.append(section);
  };
  const list = entries(now);
  const of = (when: Due["when"]) => list.filter((e) => e.when === when).map((e) => dueRow(e, now));
  group("today", t("今天到期"), of("today"));
  group("overdue", t("已過期"), of("overdue"));
  group("next", t("即將到期"), of("next"));
  const log = current(now);
  group("assigned", t("新指派或有更新"), log.filter((n) => n.type !== "wiki").map(noticeRow));
  group("wiki", t("開著的 Wiki 頁面被改了"), log.filter((n) => n.type === "wiki").map(noticeRow));

  const status: HTMLElement[] = [];
  // 查詢失敗：寫出原因與「重試」；下面仍然是上次查到的內容。
  if (dueError && dueOn()) {
    const row = el("div", "notif-error");
    row.id = "notif-error";
    row.setAttribute("role", "status");
    const message = t("查不到到期的工作項目：{error}", { error: dueError });
    const text = el("span", "notif-error-text", message);
    text.title = message;
    const retry = el("button", "btn notif-retry", dueLoading ? t("讀取中…") : t("重試"));
    retry.type = "button";
    retry.id = "notif-retry";
    retry.disabled = dueLoading;
    retry.addEventListener("click", () => void checkDue());
    row.append(icon("circle-alert"), text, retry);
    status.push(row);
  }
  // 讀取中：先顯示上次查到的，上面說明還在讀。
  const failed = status.length > 0;
  if (dueLoading && !dueLoaded && !failed) status.push(el("div", "notif-status", t("讀取中…")));
  // 查不到時不寫「目前沒有通知」：不知道有沒有。
  if (!body.childElementCount && !(dueLoading && !dueLoaded) && !failed) {
    const off = !dueOn() && !app.settings.value.adoNotify && !app.settings.value.wikiNotify;
    status.push(el("div", "notif-empty", off ? t("通知都關掉了；可以在下面的「通知設定…」打開") : t("目前沒有通知")));
  }

  const foot = el("div", "notif-foot");
  const settings = el("button", "notif-settings");
  settings.type = "button";
  settings.id = "notif-settings";
  settings.append(icon("settings"), el("span", "", t("通知設定…")));
  settings.addEventListener("click", () => {
    box.hidePopover();
    settingsDialog.open("Azure DevOps");
    // 設定是用到才載入的：等那一頁出現再捲到「通知」那一組。
    let tries = 0;
    const scroll = () => {
      const row = document.querySelector<HTMLElement>("dialog[open] #setting-adoNotify");
      if (row?.getClientRects().length) row.closest(".settings-group")?.previousElementSibling?.scrollIntoView({ block: "start" });
      else if (tries++ < 60) requestAnimationFrame(scroll);
    };
    requestAnimationFrame(scroll);
  });
  foot.append(settings);
  box.replaceChildren(head, ...status, body, foot);
  box.scrollTop = keep;
  if (focused) (box.querySelector<HTMLElement>(`#${focused}:not(:disabled)`) ?? box.querySelector<HTMLElement>(".notif-open, #notif-settings"))?.focus();
}

/** 放在鈴鐺下面，一律留在視窗內；太高時限制高度、裡面捲動。 */
function place(): void {
  box.style.maxHeight = "";
  const { width, height } = box.getBoundingClientRect();
  const p = placeMenu(bell.getBoundingClientRect(), { width, height }, { width: window.innerWidth, height: window.innerHeight });
  Object.assign(box.style, { left: `${p.left}px`, top: `${p.top}px`, right: "auto", bottom: "auto", maxHeight: `${p.maxHeight}px` });
}

/** 打開通知清單（鈴鐺、指令面板、點了合成一則的通知都走這裡）。 */
export function openNotifications(): void {
  if (!available() || box.matches(":popover-open")) return;
  box.showPopover();
}

/** 連線或中斷 Azure DevOps 之後：鈴鐺跟著出現或藏起來。 */
export function notificationsAccountChanged(): void {
  renderBell();
  if (available()) void checkDue();
  else clearTimeout(timer);
}

export function initNotifications(): void {
  const actions = document.querySelector<HTMLElement>(".top-actions");
  if (!actions || !desktop) return;
  bell.type = "button";
  bell.className = "btn icon-only top-bell";
  bell.id = "top-notifications";
  bell.hidden = true;
  badge.className = "top-bell-badge";
  badge.hidden = true;
  bell.append(icon("bell"), badge);
  bell.setAttribute("aria-haspopup", "dialog");
  bell.setAttribute("aria-expanded", "false");
  // 排在最前面：助理按鈕與側邊欄開關（◧ ◨）的左邊。
  actions.prepend(bell);

  box.className = "menu notif-popover";
  box.id = "notifications-popover";
  box.popover = "auto";
  box.setAttribute("role", "dialog");
  box.setAttribute("aria-label", t("通知"));
  containWheel(box);
  document.body.append(box);
  bell.popoverTargetElement = box;
  box.addEventListener("beforetoggle", (e) => {
    const opening = (e as ToggleEvent).newState === "open";
    bell.setAttribute("aria-expanded", String(opening));
    // 關掉之後再打開：每一組都恢復成收合。
    if (!opening) {
      expanded.clear();
      return;
    }
    fill();
    // 開啟後才量得到大小，定位好之前先不顯示。
    box.style.visibility = "hidden";
  });
  box.addEventListener("toggle", (e) => {
    if ((e as ToggleEvent).newState !== "open") return;
    place();
    box.style.visibility = "";
    box.querySelector<HTMLElement>(".notif-open, #notif-settings")?.focus();
    // 打開時順便查一次（手上的清單可能是十幾分鐘前的；剛查過就不再問伺服器）。
    void checkDue(Date.now() - lastFetch > 60_000).then(() => {
      if (box.matches(":popover-open")) place();
    });
  });
  window.addEventListener("resize", () => {
    if (box.matches(":popover-open")) place();
  });

  commands.register({
    id: "notifications-open",
    title: t("通知：打開通知清單"),
    group: "Azure DevOps",
    icon: "bell",
    when: available,
    run: openNotifications,
  });
  app.settings.subscribe((_s, changed) => {
    // 設定改了馬上生效：打開提醒時查一次，其餘用手上的清單重新算。
    // 提前的天數改了要重新查（查到哪一天跟著變）。
    if (changed.includes("dueNotify")) void checkDue(dueOn());
    else if (changed.includes("dueNotifyLead")) void checkDue();
    else if (changed.includes("dueNotifyAt") || changed.includes("dueNotifySoon")) void checkDue(false);
    else if (changed.includes("adoNotify") || changed.includes("wikiNotify")) render();
  });
  void desktop.onNotificationDue((id) => {
    if (id) {
      const now = new Date();
      const e = entries(now).find((x) => x.item.id === id);
      if (e) markRead(dueReadKey(e, now));
      void openWorkItemById(id);
    } else openNotifications();
  });
  // 切回視窗：時間可能過了設定的時刻（電腦睡眠醒來），用手上的清單看一次。
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) void checkDue(false);
  });
  renderBell();
  if (available()) void checkDue();
}
