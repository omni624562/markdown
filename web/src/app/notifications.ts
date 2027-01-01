/**
 * 標題列的「通知」鈴鐺與目標日期的提醒（桌面版、連上 Azure DevOps 之後才有；沒連線時和助理按鈕一樣藏起來）。
 *
 * - 鈴鐺：有沒看過的通知時顯示數字。點一下開清單（Popover，一律留在視窗內、太高時捲動），分組列出今天到期、已過期的
 *   工作項目，以及新指派或有更新的工作項目（原本只有 Windows 通知的也收進來）。
 *   點一列就打開它並算已讀；每一列有圖釘（放到左側圖示列，再按一次移除），到期的另有「不再提醒」；最下面是「通知設定…」。
 * - 新指派、有更新的：同一張只列一列，寫出之後又有幾次，最新的在上面；已讀而且超過 7 天的清掉，
 *   最多留 50 筆（規則在 notice-list.ts）。每一組先列 5 項，其餘收在「再顯示 n 項」，清單關掉就恢復收合。
 * - 目標日期（Target Date）的提醒：照背景檢查的頻率（app/background-checks.ts）一次查出「指派給我、還沒結束、
 *   今天到期或已過期」的工作項目；每天過了設定的時刻發一則 Windows 通知（好幾個合成一則，同一張同一天只發一次，
 *   重開也不重發）。不提前提醒、也不在到期前再提醒一次（通知太多，使用者決定只留每天這一次）。
 *   到那個時刻的計時器用查到的清單在本機排，不多問伺服器。
 * - 沒看過的數字變了就告訴原生端（工作列圖示上的數字、系統匣的紅點與提示文字）：縮小、縮到系統匣時也看得到。
 * - 查詢失敗時清單最上面寫出原因與「重試」（仍顯示上次查到的），不會無聲無息。
 * - 判斷的規則（哪一天、工作天、什麼時候發）都在 due-reminders.ts。
 * - 在 oMarker 裡改了、打開時讀到最新的內容（`workItemSettled`）：已經不是你的、已經結束的馬上從到期的幾組拿掉；
 *   「新指派或有更新」那一筆：不是你的就拿掉，已經結束的算已讀並寫出原因；存檔成功後也重新查一次到期的清單（`dueChanged`）。在網頁上改的等下一次背景檢查。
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
import { addNotices, collapse, dropNotices, NOTICE_SHOWN, noticeCount, type NoticeEntry, noticeKeys, noticeUnread, parseNotices, settleNotices, tidyNotices } from "../notice-list.ts";
import { timeAgo } from "../history-label.ts";
import { stateTone } from "../work-item-state.ts";
import { t } from "../i18n.ts";
import * as storage from "../storage.ts";
import { containWheel } from "../ui/contain-wheel.ts";
import { icon } from "../ui/icons.ts";
import { shortDate } from "../ui/issues-panel.ts";
import { placeMenu } from "../ui/menu-place.ts";
import { commands } from "./commands.ts";
import { app } from "./context.ts";
import { initPatReminder, openPatRenew, patEntry, patReadKey, remindPat } from "./pat-reminder.ts";
import { openWorkItemById } from "./quick-open.ts";
import { patLabel } from "../pat-expiry.ts";
import { settingsDialog } from "./settings-ui.ts";
import { barShortcuts, toggleWorkItemShortcut } from "./work-items-panel.ts";
import { checkSprintReminder, openSprintReview, sprintReminder } from "./sprint-review.ts";
import { sameShortcut } from "../wiki-shortcuts.ts";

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
/** 上次向伺服器檢查的時間（排定的、切回視窗的、按「立刻檢查」的都算），顯示在清單標題旁。 */
let lastChecked = 0;
/** 按了「立刻檢查」還沒查完。 */
let checking = false;
/** 最後一次查詢失敗的原因；查成功就清掉。 */
let dueError: string | null = null;
/** 查詢中又有人要查。 */
let refetch = false;
/** 按了「不再提醒」的：編號 → 當時的目標日期。 */
let dismissed = loadJson<Record<string, string>>("due-dismissed", {}, isObject);
let sentDaily = loadJson<DailySent | null>("due-sent", null, (v) => isObject(v) && Array.isArray((v as DailySent).ids));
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

/** 列在鈴鐺裡的：今天到期與已過期的（不提前、不另外在到期前再提醒）。 */
function entries(now = new Date()): Due[] {
  if (!dueOn()) return [];
  return classifyDue(dueItems, now, { lead: 0, dismissed });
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
  const pat = patEntry(now);
  const groups: [string, number][] = [
    [t("權杖快到期"), pat && !read.has(patReadKey(pat, now)) ? 1 : 0],
    [t("Sprint 快結束了"), sprintUnread() ? 1 : 0],
    [t("今天到期"), due.filter((e) => e.when === "today").length],
    [t("已過期"), due.filter((e) => e.when === "overdue").length],
    [t("新指派或有更新"), fresh.length],
  ];
  return groups.filter(([, n]) => n > 0);
}

function sprintUnread(): boolean {
  const s = sprintReminder();
  return !!s && !read.has(s.key);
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

/** 鈴鐺上的數字與提示。 */
function renderBell(): void {
  bell.hidden = !available();
  const now = new Date();
  const groups = bell.hidden ? [] : unreadGroups(now);
  const n = groups.reduce((sum, [, c]) => sum + c, 0);
  syncBadge(groups);
  syncJumpList(now, n);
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

/** 通知上的標題：設定成不顯示時是空白（原生端只寫類型、編號與有幾則）。 */
export const noticeTitle = (title: string): string => (app.settings.value.jumpListTitles ? title : "");

/** 發 Windows 通知（好幾個合成一則）。 */
function send(list: Due[]): void {
  // 專注的時候先收起來（鈴鐺照樣列出），結束專注時告訴你有幾則。
  if (holdNotice(list.length)) return;
  const items = list.map((e) => ({ id: e.item.id, title: noticeTitle(e.item.title), kind: e.item.kind, days: e.days, time: e.time }));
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
  if (fetch) lastChecked = Date.now();
  remindPat();
  // Sprint 快結束：半小時內看過就不再問伺服器（和目標日期的提醒分開，關掉目標日期提醒也照樣提醒）。
  void checkSprintReminder().then((changed) => changed && render());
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
  const pat = patEntry(now);
  if (pat) read.add(patReadKey(pat, now));
  const sprint = sprintReminder();
  if (sprint) read.add(sprint.key);
  for (const n of notices) for (const k of noticeKeys(n)) read.add(k);
  saveRead();
  render();
}

/**
 * 讀到一張工作項目最新的內容（打開、在 oMarker 裡改了之後重新讀取）：跟查到的時候比，指派給別人（或取消指派）、
 * 已經結束的，馬上從到期的幾組拿掉；「新指派或有更新」那一筆，不是你的就拿掉，結束的算已讀並寫出原因；還是你的就換上最新的狀態、目標日期與標題。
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
    // 改派給別人、取消指派：已經不是你的，不留在通知清單；結束的寫出原因。
    const settled = reassigned ? dropNotices(notices, item.id) : settleNotices(notices, item.id, note);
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
  if (n.id) void openWorkItemById(n.id);
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

/**
 * 圖釘：把這張工作項目放到左側圖示列（和工作項目「放到左側圖示列」同一份捷徑），再按一次從圖示列移除。
 * 清單不關，已經放了的圖釘用強調色。
 */
function pinButton(w: { id: number; kind?: string; title: string }): HTMLElement {
  const item = { workItem: w.id, kind: w.kind ?? "", title: w.title };
  const pinned = barShortcuts.some((s) => sameShortcut(s, item));
  const b = el("button", "notif-pin");
  b.type = "button";
  b.setAttribute("aria-pressed", String(pinned));
  const label = pinned ? t("從左側圖示列移除") : t("放到左側圖示列");
  b.title = label;
  b.setAttribute("aria-label", t("{label}：{title}", { label, title: w.title }));
  b.append(icon("pin"));
  b.addEventListener("click", () => {
    toggleWorkItemShortcut({ id: w.id, kind: w.kind ?? "", title: w.title });
    fill();
    box.querySelector<HTMLElement>(`.notif-item[data-id="${w.id}"] .notif-pin`)?.focus();
  });
  return b;
}

/** 清單的一列：標題（太長截掉）、下面的小字；沒看過的前面有圓點。`extras` 是右邊的小按鈕（釘選、不再提醒）。 */
function row(title: string, meta: string, unread: boolean, open: () => void, ...extras: HTMLElement[]): HTMLElement {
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
  item.append(b, ...extras);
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
  }, pinButton(w), mute);
  item.dataset.id = String(w.id);
  item.dataset.due = e.when;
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

/** 「今天」總覽用（app/today.ts）：鈴鐺裡「新指派或有更新」的那幾則，點了和在鈴鐺裡點一樣（算已讀、打開）。 */
export function todayNotices(): { title: string; meta: string; unread: boolean; open(): void }[] {
  return current().map((n) => ({ title: n.title, meta: noticeMeta(n), unread: noticeUnread(n, read), open: () => openNotice(n) }));
}

function noticeRow(n: NoticeEntry): HTMLElement {
  const item = row(n.title, noticeMeta(n), noticeUnread(n, read), () => openNotice(n), ...(n.id ? [pinButton({ id: n.id, kind: n.kind, title: n.title })] : []));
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

/** 「12 分鐘前檢查」：上次檢查是多久以前。 */
function checkedLabel(now: number): string {
  if (checking) return t("檢查中…");
  if (!lastChecked) return "";
  const minutes = Math.floor((now - lastChecked) / 60_000);
  if (minutes < 1) return t("剛剛檢查過");
  if (minutes < 60) return t("{n} 分鐘前檢查", { n: minutes });
  return t("{n} 小時前檢查", { n: Math.floor(minutes / 60) });
}

/** 「立刻檢查」：不等下一次排定的時間，馬上向伺服器查指派給你的工作項目和到期的項目。 */
function checkNow(): void {
  if (checking) return;
  checking = true;
  fill();
  void import("./background-checks.ts")
    .then(({ checkWorkNow }) => checkWorkNow())
    .catch(() => undefined)
    .then(() => {
      checking = false;
      fill();
    });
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
  const again = el("button", "notif-all notif-check");
  again.type = "button";
  again.id = "notif-check";
  again.disabled = checking;
  again.append(icon("refresh-cw"), el("span", "", t("立刻檢查")));
  again.addEventListener("click", checkNow);
  head.append(el("strong", "", t("通知")), el("span", "notif-checked", checkedLabel(now.getTime())), again, all);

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
  // 權杖快到期：最上面，點一下打開設定更新權杖。
  const pat = patEntry(now);
  if (pat) {
    const key = patReadKey(pat, now);
    const title = t("Azure DevOps 的權杖：{label}", { label: patLabel(pat.days) });
    const meta = t("到期日 {date}・按一下更新權杖", { date: pat.date.replaceAll("-", "/") });
    const item = row(title, meta, !read.has(key), () => {
      markRead(key);
      openPatRenew();
    });
    item.id = "notif-pat";
    group("pat", t("權杖快到期"), [item]);
  }
  // Sprint 快結束：還剩幾個工作天、我的與團隊還沒完成的，點了打開 Sprint 進度。
  const sprint = sprintReminder();
  if (sprint) {
    const title = t("{sprint} 還剩 {n} 個工作天", { sprint: sprint.sprint, n: sprint.left });
    const meta = sprint.team ? t("你還有 {mine} 件沒完成・團隊共 {team} 件", { mine: sprint.mine, team: sprint.team }) : t("都完成了・按一下看 Sprint 進度");
    const item = row(title, meta, !read.has(sprint.key), () => {
      markRead(sprint.key);
      void openSprintReview();
    });
    item.id = "notif-sprint";
    group("sprint", t("Sprint 快結束了"), [item]);
  }
  const list = entries(now);
  const of = (when: Due["when"]) => list.filter((e) => e.when === when).map((e) => dueRow(e, now));
  group("today", t("今天到期"), of("today"));
  group("overdue", t("已過期"), of("overdue"));
  const log = current(now);
  group("assigned", t("新指派或有更新"), log.map(noticeRow));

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
    const off = !dueOn() && !app.settings.value.adoNotify;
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
      const head = row?.getClientRects().length ? row.closest(".settings-group")?.previousElementSibling : null;
      if (head instanceof HTMLElement) settingsDialog.reveal(head);
      else if (tries++ < 60) requestAnimationFrame(scroll);
    };
    requestAnimationFrame(scroll);
  });
  // 「今天」總覽：這些通知加上提到我、進行中的工作、Wiki 最近的修改，開在分頁裡。
  const today = el("button", "notif-settings notif-today");
  today.type = "button";
  today.id = "notif-today";
  today.append(icon("sun"), el("span", "", t("今天總覽")));
  today.addEventListener("click", () => {
    box.hidePopover();
    void import("./today.ts").then(({ openToday }) => openToday());
  });
  foot.append(today, settings);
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

/** 設定裡改了權杖的到期日：鈴鐺與清單跟著更新，今天該提醒的馬上提醒。 */
function patExpiryChanged(): void {
  if (!available()) return;
  remindPat();
  render();
}
