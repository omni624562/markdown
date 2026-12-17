/**
 * 通知（桌面版、連上 Azure DevOps 之後才有；沒連線時圖示和鈴鐺都藏起來）：左側的「通知」面板是一個暫存區，
 * 看完、處理完就移除。
 *
 * - 面板：分組列出權杖快到期、今天到期、已過期的工作項目，以及新指派或有更新的工作項目（原本只有 Windows 通知的也收進來）。
 *   點一列在主要區域打開它並算已讀（清單留著，目前開著的那一列標出來）；每一列右邊的「✓」是處理完、從清單移除；
 *   標題列的「移除已看過的」一次移除打開過的。圖示與標題列鈴鐺上的數字是還留著幾則（都看過了用淡色）。
 * - 移除之後：到期的同一張不再列（目標日期改了才會再出現）；新指派或有更新的，之後又有更新才再列；權杖的提醒隔天再列。
 *   工作項目結束了（Closed、Removed）或不再指派給你，自動從清單拿掉。
 * - 新指派、有更新的：同一張只列一列，寫出之後又有幾次，最新的在上面；已讀而且超過 7 天的清掉，
 *   最多留 50 筆（規則在 notice-list.ts）。每一組先列 5 項，其餘收在「再顯示 n 項」。
 * - 目標日期（Target Date）的提醒：照背景檢查的頻率（app/background-checks.ts）一次查出「指派給我、還沒結束、
 *   今天到期或已過期」的工作項目；每天過了設定的時刻發一則 Windows 通知（好幾個合成一則，同一張同一天只發一次，
 *   重開也不重發）。不提前提醒、也不在到期前再提醒一次（通知太多，使用者決定只留每天這一次）。
 *   到那個時刻的計時器用查到的清單在本機排，不多問伺服器。
 * - 沒看過的數字變了就告訴原生端（工作列圖示上的數字、系統匣的紅點與提示文字）：縮小、縮到系統匣時也看得到。
 * - 查詢失敗時清單最上面寫出原因與「重試」（仍顯示上次查到的），不會無聲無息。
 * - 判斷的規則（哪一天、工作天、什麼時候發）都在 due-reminders.ts。
 * - 在 oMarker 裡改了、打開時讀到最新的內容（`workItemSettled`）：已經不是你的、已經結束的馬上從清單拿掉；
 *   存檔成功後也重新查一次到期的清單（`dueChanged`）。在網頁上改的等下一次背景檢查。
 * - Azure DevOps 的權杖快到期（設定裡填了到期日，前 7 天起）列在最上面，規則與 Windows 通知在 app/pat-reminder.ts。
 * - 這些工作項目只留在這台電腦（清單與通知），不會送給助理。
 */
import { holdNotice } from "./focus.ts";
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
  queryBefore,
} from "../due-reminders.ts";
import { type AdoWorkItem, desktop } from "../desktop.ts";
import { errorMessage } from "../error-log.ts";
import { addNotices, collapse, dropNotices, NOTICE_SHOWN, noticeCount, type NoticeEntry, noticeKeys, noticeUnread, parseNotices, tidyNotices } from "../notice-list.ts";
import { timeAgo } from "../history-label.ts";
import { stateTone } from "../work-item-state.ts";
import { t } from "../i18n.ts";
import * as storage from "../storage.ts";
import { icon } from "../ui/icons.ts";
import { shortDate } from "../ui/issues-panel.ts";
import { commands } from "./commands.ts";
import { app } from "./context.ts";
import { initPatReminder, openPatRenew, patEntry, patReadKey, remindPat } from "./pat-reminder.ts";
import { openWorkItemById } from "./quick-open.ts";
import { patLabel } from "../pat-expiry.ts";
import { kindKey } from "../work-item-colors.ts";
import { settingsDialog } from "./settings-ui.ts";
import { panelAvailable, panelUnavailable, showPanel } from "./workspace-ui.ts";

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
const read = new Set<string>(loadJson<string[]>("notices-read", [], Array.isArray));
/** 新指派、有更新、Wiki 被改了：同一張只留一筆（舊版存的每一次各一筆在讀進來時合併），舊的已讀的清掉。 */
// 以前的版本把已經結束的留在清單上、寫著原因：現在結束了就從清單拿掉。
let notices: NoticeEntry[] = tidyNotices(parseNotices(storage.load("notices")), read, new Date()).filter((n) => !n.note);
if ((storage.load("notices") ?? "[]") !== JSON.stringify(notices)) storage.save("notices", JSON.stringify(notices));
/** 清單裡展開了的組（「再顯示 n 項」）。 */
const expanded = new Set<string>();
/** 權杖的提醒按了「處理完」的那一天（`patReadKey`）：當天不再列，隔天再列。 */
const PAT_DONE = "notices-pat-done";

const bell = document.createElement("button");
const badge = document.createElement("span");
/** 左側「通知」面板（index.html）：圖示、圖示上的數字、清單、標題列的「還有 n 則」與按鈕。 */
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T | null;
let timer = 0;

const available = () => !!desktop && !!app.ado?.account;
const dueOn = () => app.settings.value.dueNotify;

/** 列在鈴鐺裡的：今天到期與已過期的（不提前、不另外在到期前再提醒）。 */
function entries(now = new Date()): Due[] {
  if (!dueOn()) return [];
  return classifyDue(dueItems, now, { lead: 0, dismissed });
}

/** 權杖快到期、而且今天還沒按「處理完」的話：列在最上面。 */
function patShown(now = new Date()): { date: string; days: number } | null {
  const pat = patEntry(now);
  return pat && storage.load(PAT_DONE) !== patReadKey(pat, now) ? pat : null;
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
  const pat = patShown(now);
  const groups: [string, number][] = [
    [t("權杖快到期"), pat && !read.has(patReadKey(pat, now)) ? 1 : 0],
    [t("今天到期"), due.filter((e) => e.when === "today").length],
    [t("已過期"), due.filter((e) => e.when === "overdue").length],
    [t("新指派或有更新"), fresh.length],
  ];
  return groups.filter(([, n]) => n > 0);
}

function unreadCount(now = new Date()): number {
  return unreadGroups(now).reduce((sum, [, n]) => sum + n, 0);
}

/** 清單上還留著幾則（看過了但還沒移除的也算）。 */
function remainingCount(now = new Date()): number {
  return (patShown(now) ? 1 : 0) + entries(now).length + current(now).length;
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

/** 上次送給工作列跳躍清單的（沒變就不再送）。 */
let jumpSent = "";

/**
 * 工作列跳躍清單的「通知」（Windows，desktop/src/jump_list.rs）：和鈴鐺一樣的順序，前 5 則沒看過的標題與總數。
 * 設定成只顯示數字時不送標題。
 */
function syncJumpList(now: Date, total: number): void {
  let items: { id: number; title: string }[] = [];
  if (total && app.settings.value.jumpListTitles) {
    const due = entries(now)
      .filter((e) => !read.has(dueReadKey(e, now)))
      .map((e) => ({ id: e.item.id, title: e.item.title }));
    const fresh = current(now)
      .filter((n) => noticeUnread(n, read) && n.id)
      .map((n) => ({ id: n.id!, title: n.title }));
    const seen = new Set<number>();
    items = [...due, ...fresh].filter((x) => !seen.has(x.id) && !!seen.add(x.id)).slice(0, 5);
  }
  const key = JSON.stringify([items, total]);
  if (key === jumpSent) return;
  jumpSent = key;
  void desktop?.setJumpNotices(items, total).catch(() => {});
}

/** 從工作列的跳躍清單點了一則：這一張的到期提醒與通知都算已讀，打開它。 */
export function openNoticeFromJumpList(id: number): void {
  const now = new Date();
  const keys = [
    ...entries(now)
      .filter((e) => e.item.id === id)
      .map((e) => dueReadKey(e, now)),
    ...notices.filter((n) => n.id === id).flatMap(noticeKeys),
  ];
  markRead(...keys);
  void openWorkItemById(id);
}

/**
 * 數字與提示：標題列的鈴鐺和工作列、系統匣一樣是沒看過的（有新的通知）；左側「通知」圖示是清單上還留著幾則
 * （看過了但還沒處理完的也算，都看過了數字用淡色）。
 */
function renderBell(): void {
  const on = available();
  bell.hidden = !on;
  const tab = $("side-tab-notifications");
  if (tab && tab.hidden === on) {
    tab.hidden = !on;
    if (on) panelAvailable("notifications");
    else panelUnavailable("notifications");
  }
  const now = new Date();
  const groups = on ? unreadGroups(now) : [];
  const unread = groups.reduce((sum, [, c]) => sum + c, 0);
  syncBadge(groups);
  syncJumpList(now, unread);
  badge.textContent = badgeText(unread);
  badge.hidden = !unread;
  const label = t("通知");
  // 寫出是哪幾種（和圖示列「工作項目」上的數字算法不同：這裡是沒看過的通知，包括到期提醒與權杖）。
  const summary = groups.map(([g, c]) => `${g} ${c}`).join(t("、"));
  bell.setAttribute("aria-label", unread ? t("{label}：{n} 則沒看過（{summary}）", { label, n: unread, summary }) : label);
  bell.title = bell.getAttribute("aria-label")!;
  const n = on ? remainingCount(now) : 0;
  const tabBadge = $("notifications-badge");
  if (tab && tabBadge) {
    tabBadge.textContent = badgeText(n);
    tabBadge.hidden = !n;
    tabBadge.classList.toggle("is-read", !unread);
    tab.setAttribute("aria-label", !n ? label : unread ? t("{label}：還有 {n} 則，{m} 則沒看過（{summary}）", { label, n, m: unread, summary }) : t("{label}：還有 {n} 則", { label, n }));
  }
  const count = $("notif-remaining");
  if (count) count.textContent = n ? t("還有 {n} 則", { n }) : "";
}

/** 面板開著才重畫清單（切過去時再畫）。 */
const panelOpen = () => $("panel-notifications")?.hidden === false;

function render(): void {
  renderBell();
  if (panelOpen()) fill();
}

/** 發 Windows 通知（好幾個合成一則）。 */
function send(list: Due[]): void {
  // 專注的時候先收起來（鈴鐺照樣列出），結束專注時告訴你有幾則。
  if (holdNotice(list.length)) return;
  const items = list.map((e) => ({ id: e.item.id, title: e.item.title, kind: e.item.kind, days: e.days, time: e.time }));
  void desktop?.notifyDueItems(items).catch(() => {});
}

/** 該發的提醒：每天一次（過了設定的時刻）。用手上的清單，不問伺服器。 */
function remind(): void {
  if (!available() || !dueOn()) return;
  const now = new Date();
  const daily = dailyFresh(entries(now), now, app.settings.value.dueNotifyAt, sentDaily);
  if (daily.length) {
    sentDaily = addDailySent(sentDaily, now, daily.map((e) => e.item.id));
    storage.save("due-sent", JSON.stringify(sentDaily));
    send(daily);
  }
  schedule(now);
}

/** 排到今天設定的時刻：到了用手上的清單提醒。 */
function schedule(now: Date): void {
  clearTimeout(timer);
  const wait = dailyDelay(now, app.settings.value.dueNotifyAt);
  if (wait === null) return;
  timer = window.setTimeout(() => {
    remind();
    render();
  }, wait + 500);
}

/**
 * 檢查目標日期：`fetch` 時向伺服器查一次（背景檢查、啟動、打開清單時），否則只用手上的清單重新算
 * （設定改了、時間到了）。
 */
export async function checkDue(fetch = true): Promise<void> {
  if (!available()) return renderBell();
  remindPat();
  if (!dueOn()) {
    clearTimeout(timer);
    return render();
  }
  // 正在查：查完會一起算；這時又要查的，查完再查一次。
  if (dueLoading) {
    refetch ||= fetch;
    return;
  }
  if (fetch) {
    lastFetch = Date.now();
    dueLoading = true;
    render();
    try {
      const got = await desktop!.adoWorkItemsDue(queryBefore(new Date(), 0));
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
  const pat = patShown(now);
  if (pat) read.add(patReadKey(pat, now));
  for (const n of notices) for (const k of noticeKeys(n)) read.add(k);
  saveRead();
  render();
}

/**
 * 讀到一張工作項目最新的內容（打開、在 oMarker 裡改了之後重新讀取）：跟查到的時候比，指派給別人（或取消指派）、
 * 已經結束的（Closed、Removed），馬上從清單拿掉（到期的幾組與「新指派或有更新」）；還是你的就換上最新的狀態、目標日期與標題。
 * 只看到期清單或背景檢查查到的（指派給你的）那幾張，別人的工作項目打開了也不動。
 */
export function workItemSettled(item: AdoWorkItem): void {
  const was = dueItems.find((w) => w.id === item.id) ?? app.pollItems.find((w) => w.id === item.id);
  if (!was) return;
  const tone = stateTone(item.state);
  const reassigned = (was.assignedTo ?? "") !== (item.assignedTo ?? "");
  const gone = reassigned || tone === "closed" || tone === "removed";
  if (dueItems.some((w) => w.id === item.id)) {
    dueItems = gone
      ? dueItems.filter((w) => w.id !== item.id)
      : dueItems.map((w) => (w.id === item.id ? { ...w, state: item.state, title: item.title, targetDate: item.targetDate !== undefined ? item.targetDate : w.targetDate } : w));
    storage.save("due-items", JSON.stringify(dueItems));
  }
  if (gone) {
    // 改派給別人、取消指派、已經結束：不用再處理，從通知清單拿掉。
    const settled = dropNotices(notices, item.id);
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

/** 這幾張處理完了：不再提醒（不列在清單、不發通知）；目標日期之後被改了才重新算。 */
function dismiss(...list: Due[]): void {
  dismissed = { ...dismissed, ...Object.fromEntries(list.map((e) => [String(e.item.id), e.item.targetDate ?? ""])) };
  // 只留還查得到的項目（結束、改期的不必一直記著）。
  const known = new Set(dueItems.map((w) => String(w.id)));
  dismissed = Object.fromEntries(Object.entries(dismissed).filter(([id]) => known.has(id)));
  storage.save("due-dismissed", JSON.stringify(dismissed));
}

/** 這幾則處理完了：從清單拿掉（每一次都算已讀）；之後又有更新才會再列。 */
function removeNotices(list: NoticeEntry[]): void {
  const gone = new Set(list);
  for (const n of list) for (const k of noticeKeys(n)) read.add(k);
  notices = notices.filter((n) => !gone.has(n));
  storage.save("notices", JSON.stringify(notices));
  saveRead();
}

/** 權杖的提醒處理完了：今天不再列（隔天還沒更新權杖就再列）。 */
function patDone(pat: { date: string }, now: Date): void {
  read.add(patReadKey(pat, now));
  saveRead();
  storage.save(PAT_DONE, patReadKey(pat, now));
}

/** 「移除已看過的」：打開過的都從清單移除（沒看過的留著）。 */
function removeRead(): void {
  const now = new Date();
  const pat = patShown(now);
  if (pat && read.has(patReadKey(pat, now))) patDone(pat, now);
  const due = entries(now).filter((e) => read.has(dueReadKey(e, now)));
  if (due.length) dismiss(...due);
  removeNotices(current(now).filter((n) => !noticeUnread(n, read)));
  render();
  // 按鈕變灰了：焦點移到清單上（還有的話）。
  if (document.activeElement === document.body) $("notifications-host")?.querySelector<HTMLElement>(".notif-open")?.focus();
}

/** 打開一則通知：這一張的每一次都算已讀。 */
function openNotice(n: NoticeEntry): void {
  markRead(...noticeKeys(n));
  if (n.id) void openWorkItemById(n.id);
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

/**
 * 按了一列的「處理完」：從清單移除，焦點移到原本下一列的「處理完」（用鍵盤可以一列一列處理下去），沒有了就移到上一列。
 */
function doneClicked(b: HTMLElement, remove: () => void): void {
  const host = $("notifications-host");
  const all = host ? [...host.querySelectorAll<HTMLElement>(".notif-done")] : [];
  const at = all.indexOf(b);
  remove();
  render();
  const now = host ? [...host.querySelectorAll<HTMLElement>(".notif-done")] : [];
  (now[Math.min(at, now.length - 1)] ?? host?.querySelector<HTMLElement>("#notif-today"))?.focus();
}

interface RowSpec {
  title: string;
  meta: string;
  unread: boolean;
  open(): void;
  /** 處理完：從清單移除。 */
  done(): void;
  /** 工作項目的編號與類型（圖示的顏色、標出目前開著的那一列）。 */
  id?: number;
  kind?: string;
  icon?: string;
}

/**
 * 清單的一列：沒看過的前面有圓點，類型的圖示，標題（太長截掉）與下面的小字；右邊是「處理完」。
 * 點了在主要區域打開，清單留著（目前開著的那一列標出來）。
 */
function row(r: RowSpec): HTMLElement {
  const item = el("div", "notif-item");
  item.classList.toggle("unread", r.unread);
  const b = el("button", "notif-open");
  b.type = "button";
  b.title = r.title;
  const dot = el("span", "notif-dot");
  dot.setAttribute("aria-hidden", "true");
  const glyph = icon(r.icon ?? "square-kanban");
  glyph.classList.add("notif-kind");
  if (r.kind) glyph.dataset.wiKind = kindKey(r.kind);
  const text = el("span", "notif-text");
  text.append(el("span", "notif-title", r.title), el("span", "notif-meta", r.meta));
  b.append(dot, glyph, text);
  if (r.unread) b.setAttribute("aria-label", t("{title}（沒看過）", { title: r.title }));
  b.addEventListener("click", () => {
    r.open();
    // 打開工作項目要等伺服器；先標出來，讀到之後分頁列會再對一次。
    if (r.id) markCurrent(r.id);
  });
  const done = el("button", "notif-done");
  done.type = "button";
  const label = t("處理完");
  done.title = t("處理完，從清單移除");
  done.setAttribute("aria-label", t("{label}：{title}", { label, title: r.title }));
  done.append(icon("check"));
  done.addEventListener("click", () => doneClicked(done, r.done));
  item.append(b, done);
  if (r.id) item.dataset.id = String(r.id);
  return item;
}

function dueRow(e: Due, now: Date): HTMLElement {
  const w = e.item;
  const date = e.time ? t("{date} {time}", { date: shortDate(w.targetDate), time: e.time }) : shortDate(w.targetDate);
  const meta = [t("{kind} {id}", { kind: w.kind, id: w.id }), dueLabel(e), e.when === "today" ? "" : t("目標日期 {date}", { date })].filter(Boolean).join("・");
  const key = dueReadKey(e, now);
  const item = row({
    title: w.title,
    meta,
    unread: !read.has(key),
    id: w.id,
    kind: w.kind,
    open: () => {
      markRead(key);
      void openWorkItemById(w.id);
    },
    done: () => dismiss(e),
  });
  item.dataset.due = e.when;
  item.querySelector(".notif-done")!.setAttribute("title", t("處理完，從清單移除（目標日期改了會再列出來）"));
  return item;
}

/** 「新指派給你」「新指派給你，之後有更新（2 次）」「有更新（3 次）」「被別人改了」。 */
function noticeMark(n: NoticeEntry): string {
  const count = noticeCount(n);
  if (n.type === "assigned") return count > 1 ? t("新指派給你，之後有更新（{n} 次）", { n: count - 1 }) : t("新指派給你");
  return count > 1 ? t("有更新（{n} 次）", { n: count }) : t("有更新");
}

/** 一則通知的小字：「Bug 123・有更新（2 次）・3 小時前」。 */
function noticeMeta(n: NoticeEntry): string {
  const ago = timeAgo(new Date(n.at).getTime() || Date.now());
  const what = t("{kind} {id}", { kind: n.kind ?? "", id: n.id ?? "" });
  return [what, n.note ?? noticeMark(n), ago].join("・");
}

/** 「今天」總覽用（app/today.ts）：通知裡「新指派或有更新」的那幾則，點了和在通知裡點一樣（算已讀、打開）。 */
export function todayNotices(): { title: string; meta: string; unread: boolean; open(): void }[] {
  return current().map((n) => ({ title: n.title, meta: noticeMeta(n), unread: noticeUnread(n, read), open: () => openNotice(n) }));
}

function noticeRow(n: NoticeEntry): HTMLElement {
  return row({ title: n.title, meta: noticeMeta(n), unread: noticeUnread(n, read), id: n.id, kind: n.kind, open: () => openNotice(n), done: () => removeNotices([n]) });
}

/** 主要區域開著的那一張工作項目在清單上標出來（`id` 是剛點的、還在讀的那一張）。 */
function markCurrent(id?: number): void {
  const m = /^ado:(\d+)$/.exec(app.issueKey ?? "");
  const open = id ?? (m ? Number(m[1]) : null);
  for (const b of $("notifications-host")?.querySelectorAll<HTMLElement>(".notif-item") ?? []) {
    const on = !!open && b.dataset.id === String(open);
    b.classList.toggle("current", on);
    const button = b.querySelector(".notif-open")!;
    if (on) button.setAttribute("aria-current", "true");
    else button.removeAttribute("aria-current");
  }
}

/** 切換分頁之後（work-items-panel.ts 的 markBarShortcuts）：清單上標出開著的那一張。 */
export function markNoticeCurrent(): void {
  if (panelOpen()) markCurrent();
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
    const host = $("notifications-host")!;
    const target = more ? host.querySelectorAll<HTMLElement>(`[data-group="${group}"] .notif-open`)[NOTICE_SHOWN] : host.querySelector<HTMLElement>(`#notif-more-${group}`);
    target?.focus();
  });
  return b;
}

/** 重畫清單的內容（面板開著的時候）。 */
function fill(): void {
  const host = $("notifications-host");
  if (!host) return;
  const now = new Date();
  const keep = host.scrollTop;
  // 重畫之後焦點留在原來的按鈕上（按了「重試」、「再顯示」）。
  const focused = host.contains(document.activeElement) ? document.activeElement?.id : "";
  const clear = $<HTMLButtonElement>("notif-clear-read");
  const readAll = $<HTMLButtonElement>("notif-read-all");
  const unread = unreadCount(now);
  if (readAll) readAll.disabled = !unread;
  if (clear) clear.disabled = remainingCount(now) === unread;

  const body = el("div", "notif-body");
  // 每一組先列 5 項，其餘收在「再顯示 n 項」；組名的數字是全部的數量。
  const group = (id: string, title: string, rows: HTMLElement[]) => {
    if (!rows.length) return;
    const section = el("section", "notif-group");
    section.dataset.group = id;
    const h = el("div", "notif-group-head");
    h.append(el("span", "", title), el("span", "notif-group-count", String(rows.length)));
    h.setAttribute("role", "heading");
    h.setAttribute("aria-level", "3");
    h.setAttribute("aria-label", t("{title}（{n}）", { title, n: rows.length }));
    const { shown, hidden } = collapse(rows, expanded.has(id));
    section.append(h, ...shown);
    if (hidden) section.append(moreButton(id, t("再顯示 {n} 項", { n: hidden }), "chevron-down", true));
    else if (rows.length > NOTICE_SHOWN) section.append(moreButton(id, t("收起"), "chevron-up", false));
    body.append(section);
  };
  // 權杖快到期：最上面，點一下打開設定更新權杖。
  const pat = patShown(now);
  if (pat) {
    const key = patReadKey(pat, now);
    const item = row({
      title: t("Azure DevOps 的權杖：{label}", { label: patLabel(pat.days) }),
      meta: t("到期日 {date}・按一下更新權杖", { date: pat.date.replaceAll("-", "/") }),
      unread: !read.has(key),
      icon: "lock",
      open: () => {
        markRead(key);
        openPatRenew();
      },
      done: () => patDone(pat, now),
    });
    item.id = "notif-pat";
    item.querySelector(".notif-done")!.setAttribute("title", t("處理完，今天不再列出（還沒更新權杖的話，明天再列出來）"));
    group("pat", t("權杖快到期"), [item]);
  }
  const list = entries(now);
  const of = (when: Due["when"]) => list.filter((e) => e.when === when).map((e) => dueRow(e, now));
  group("today", t("今天到期"), of("today"));
  group("overdue", t("已過期"), of("overdue"));
  group("assigned", t("新指派或有更新"), current(now).map(noticeRow));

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
  // 查不到時不寫「都處理完了」：不知道有沒有。
  if (!body.childElementCount && !(dueLoading && !dueLoaded) && !failed) {
    const off = !dueOn() && !app.settings.value.adoNotify;
    const empty = el("div", "notif-empty");
    empty.append(icon(off ? "bell-off" : "check"), el("span", "", off ? t("通知都關掉了；可以在下面的「通知設定…」打開") : t("都處理完了，目前沒有通知")));
    status.push(empty);
  }
  host.replaceChildren(...status, body);
  markCurrent();
  host.scrollTop = keep;
  if (focused) host.querySelector<HTMLElement>(`#${focused}:not(:disabled)`)?.focus();
}

/** 打開通知（左側的「通知」面板；標題列的鈴鐺、指令面板、點了合成一則的通知都走這裡）。 */
export function openNotifications(): void {
  if (!available()) return;
  showPanel("notifications");
  $("notifications-host")?.querySelector<HTMLElement>(".notif-open")?.focus();
}

/** 切到「通知」面板：畫出清單，順便查一次（手上的清單可能是十幾分鐘前的；剛查過就不再問伺服器）。 */
export function notificationsShown(): void {
  fill();
  if (available()) void checkDue(Date.now() - lastFetch > 60_000);
}

/** 連線或中斷 Azure DevOps 之後：圖示和鈴鐺跟著出現或藏起來。 */
export function notificationsAccountChanged(): void {
  renderBell();
  if (available()) void checkDue();
  else clearTimeout(timer);
}

/** 面板標題列的按鈕與最下面的「今天總覽」「通知設定…」（index.html 裡的位置，這裡接上動作）。 */
function initPanel(): void {
  $("notif-read-all")?.addEventListener("click", markAllRead);
  $("notif-clear-read")?.addEventListener("click", removeRead);
  $("notif-settings")?.addEventListener("click", () => {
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
  // 「今天」總覽：這些通知加上提到我、進行中的工作、Wiki 最近的修改，開在分頁裡。
  $("notif-today")?.addEventListener("click", () => void import("./today.ts").then(({ openToday }) => openToday()));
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
  // 排在最前面：助理按鈕與側邊欄開關（◧ ◨）的左邊。
  actions.prepend(bell);
  bell.addEventListener("click", openNotifications);
  initPanel();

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
    if (changed.includes("dueNotify")) void checkDue(dueOn());
    else if (changed.includes("dueNotifyAt")) void checkDue(false);
    else if (changed.includes("adoNotify") || changed.includes("jumpListTitles")) render();
  });
  void desktop.onNotificationDue((id) => {
    if (id) {
      const now = new Date();
      const e = entries(now).find((x) => x.item.id === id);
      if (e) markRead(dueReadKey(e, now));
      void openWorkItemById(id);
    } else openNotifications();
  });
  // 切回視窗：時間可能過了設定的時刻（電腦睡眠醒來），用手上的清單看一次（權杖的提醒在 checkDue 裡一起看）。
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) void checkDue(false);
  });
  initPatReminder();
  window.addEventListener("ado-pat-expiry", patExpiryChanged);
  renderBell();
  if (available()) void checkDue();
}

/** 設定裡改了權杖的到期日：圖示與清單跟著更新，今天該提醒的馬上提醒。 */
function patExpiryChanged(): void {
  if (!available()) return;
  remindPat();
  render();
}
