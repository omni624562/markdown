/**
 * 標題列的「通知」鈴鐺與目標日期的提醒（桌面版、連上 Azure DevOps 之後才有；沒連線時和助理按鈕一樣藏起來）。
 *
 * - 鈴鐺：有沒看過的通知時顯示數字。點一下開清單（Popover，一律留在視窗內、太高時捲動），分組列出今天到期、已過期、
 *   下一個工作天到期的工作項目，以及新指派或有更新的工作項目、被改了的 Wiki 頁面（原本只有 Windows 通知的也收進來，
 *   保留最近 50 筆）。點一列就打開它並算已讀；到期的各有「不再提醒」；最下面是「通知設定…」。
 * - 目標日期（Target Date）的提醒：照背景檢查的頻率（app/background-checks.ts）一次查出「指派給我、還沒結束、
 *   目標日期快到或已過」的工作項目；每天過了設定的時刻發一則 Windows 通知（好幾個合成一則，同一張同一天只發一次，
 *   重開也不重發）；有時刻的在到期前 1 小時再發一次。到那個時刻的計時器用查到的清單在本機排，不多問伺服器。
 * - 判斷的規則（哪一天、工作天、什麼時候發）都在 due-reminders.ts。
 * - 這些工作項目只留在這台電腦（清單與通知），不會送給助理。
 */
import {
  addDailySent,
  addNotices,
  badgeText,
  classifyDue,
  dailyDelay,
  dailyFresh,
  type DailySent,
  type DueEntry,
  dueLabel,
  dueReadKey,
  localDay,
  nextSoonDelay,
  nextWorkday,
  addDays,
  type NoticeEntry,
  parseNotices,
  queryBefore,
  soonFresh,
  soonKey,
} from "../due-reminders.ts";
import { type AdoWorkItem, desktop } from "../desktop.ts";
import { timeAgo } from "../history-label.ts";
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
/** 按了「不再提醒」的：編號 → 當時的目標日期。 */
let dismissed = loadJson<Record<string, string>>("due-dismissed", {}, isObject);
let sentDaily = loadJson<DailySent | null>("due-sent", null, (v) => isObject(v) && Array.isArray((v as DailySent).ids));
let sentSoon = loadJson<string[]>("due-sent-soon", [], Array.isArray);
let notices: NoticeEntry[] = parseNotices(storage.load("notices"));
const read = new Set<string>(loadJson<string[]>("notices-read", [], Array.isArray));

const bell = document.createElement("button");
const badge = document.createElement("span");
const box = document.createElement("div");
let timer = 0;

const available = () => !!desktop && !!app.ado?.account;
const dueOn = () => app.settings.value.dueNotify;

function entries(now = new Date()): Due[] {
  if (!dueOn()) return [];
  return classifyDue(dueItems, now, { before: app.settings.value.dueNotifyBefore, dismissed });
}

function saveRead(): void {
  storage.save("notices-read", JSON.stringify([...read].slice(-500)));
}

function unreadCount(now = new Date()): number {
  return entries(now).filter((e) => !read.has(dueReadKey(e, now))).length + notices.filter((n) => !read.has(n.key)).length;
}

/** 鈴鐺上的數字與提示。 */
function renderBell(): void {
  bell.hidden = !available();
  const n = bell.hidden ? 0 : unreadCount();
  badge.textContent = badgeText(n);
  badge.hidden = !n;
  const label = t("通知");
  bell.setAttribute("aria-label", n ? t("{label}：{n} 則沒看過", { label, n }) : label);
  bell.title = bell.getAttribute("aria-label")!;
}

function render(): void {
  renderBell();
  if (box.matches(":popover-open")) fill();
}

/** 發 Windows 通知（好幾個合成一則）。 */
function send(list: Due[], soon: boolean): void {
  const items = list.map((e) => ({ id: e.item.id, title: e.item.title, kind: e.item.kind, days: e.days, time: e.time }));
  void desktop?.notifyDueItems(items, soon).catch(() => {});
}

/** 該發的提醒：每天那一次（過了設定的時刻）與到期前 1 小時那一次。用手上的清單，不問伺服器。 */
function remind(): void {
  if (!available() || !dueOn()) return;
  const now = new Date();
  const list = entries(now);
  const daily = dailyFresh(list, now, app.settings.value.dueNotifyAt, sentDaily);
  if (daily.length) {
    sentDaily = addDailySent(sentDaily, now, daily.map((e) => e.item.id));
    storage.save("due-sent", JSON.stringify(sentDaily));
    send(daily, false);
  }
  if (app.settings.value.dueNotifyHourBefore) {
    // 每天那一次剛好也在這 1 小時內（例如 9:30 到期、9:00 提醒）：已經寫在那一則裡，不再多發一則。
    const soon = soonFresh(list, now, sentSoon);
    if (soon.length) {
      sentSoon = [...sentSoon, ...soon.map(soonKey)].slice(-200);
      storage.save("due-sent-soon", JSON.stringify(sentSoon));
      const fresh = soon.filter((e) => !daily.includes(e));
      if (fresh.length) send(fresh, true);
    }
  }
  schedule(now, list);
}

/** 排到下一個該提醒的時刻（今天設定的時刻、下一個到期前 1 小時）：到了用手上的清單提醒。 */
function schedule(now: Date, list: Due[]): void {
  clearTimeout(timer);
  const waits = [dailyDelay(now, app.settings.value.dueNotifyAt), app.settings.value.dueNotifyHourBefore ? nextSoonDelay(list, now, sentSoon) : null].filter((w): w is number => w !== null);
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
  // 正在查：查完會一起算。
  if (dueLoading) return;
  if (fetch) {
    lastFetch = Date.now();
    dueLoading = true;
    render();
    try {
      const got = await desktop!.adoWorkItemsDue(queryBefore(new Date()));
      dueItems = Array.isArray(got) ? got : [];
      dueLoaded = true;
      storage.save("due-items", JSON.stringify(dueItems));
    } catch {
      // 連不上：先用上次查到的，下次再查。
    } finally {
      dueLoading = false;
    }
  }
  remind();
  render();
}

/** 新指派或有更新的工作項目（原本只跳 Windows 通知的）收進通知清單。 */
export function recordWorkItemNotices(list: { w: AdoWorkItem; mark: "new" | "updated"; key: string }[]): void {
  const at = new Date().toISOString();
  notices = addNotices(
    notices,
    list.map(({ w, mark, key }) => ({ key: `wi:${key}`, type: mark === "new" ? "assigned" : "updated", title: w.title, at: w.changed ?? at, id: w.id, kind: w.kind })),
  );
  storage.save("notices", JSON.stringify(notices));
  render();
}

/** 開著的 Wiki 頁面被別人改了：收進通知清單。 */
export function recordWikiNotices(list: { key: string; name: string; version: string; ref: ItemShortcut | null }[]): void {
  const at = new Date().toISOString();
  notices = addNotices(
    notices,
    list.map((p) => ({ key: `wiki:${p.key}@${p.version}`, type: "wiki", title: p.name, at, tab: p.key, ref: p.ref })),
  );
  storage.save("notices", JSON.stringify(notices));
  render();
}

function markRead(key: string): void {
  if (read.has(key)) return;
  read.add(key);
  saveRead();
  render();
}

function markAllRead(): void {
  const now = new Date();
  for (const e of entries(now)) read.add(dueReadKey(e, now));
  for (const n of notices) read.add(n.key);
  saveRead();
  render();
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

function openNotice(n: NoticeEntry): void {
  markRead(n.key);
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

function noticeRow(n: NoticeEntry): HTMLElement {
  const ago = timeAgo(new Date(n.at).getTime() || Date.now());
  const what = n.type === "wiki" ? t("Wiki 頁面") : t("{kind} {id}", { kind: n.kind ?? "", id: n.id ?? "" });
  const mark = n.type === "assigned" ? t("新指派給你") : n.type === "updated" ? t("有更新") : t("被別人改了");
  const item = row(n.title, [what, mark, ago].join("・"), !read.has(n.key), () => openNotice(n));
  if (n.id) item.dataset.id = String(n.id);
  return item;
}

/** 重畫清單的內容。 */
function fill(): void {
  const now = new Date();
  const keep = box.scrollTop;
  const head = el("div", "notif-head");
  const all = el("button", "notif-all", t("全部標示為已讀"));
  all.type = "button";
  all.id = "notif-read-all";
  all.disabled = !unreadCount(now);
  all.addEventListener("click", markAllRead);
  head.append(el("strong", "", t("通知")), all);

  const body = el("div", "notif-body");
  const list = entries(now);
  const group = (id: string, title: string, rows: HTMLElement[]) => {
    if (!rows.length) return;
    const section = el("section", "notif-group");
    section.dataset.group = id;
    const h = el("div", "menu-head", t("{title}（{n}）", { title, n: rows.length }));
    h.setAttribute("role", "heading");
    h.setAttribute("aria-level", "3");
    section.append(h, ...rows);
    body.append(section);
  };
  const of = (when: Due["when"]) => list.filter((e) => e.when === when).map((e) => dueRow(e, now));
  const today = localDay(now);
  group("today", t("今天到期"), of("today"));
  group("overdue", t("已過期"), of("overdue"));
  group("next", nextWorkday(today) === addDays(today, 1) ? t("明天到期") : t("下一個工作天以前到期"), of("next"));
  group("assigned", t("新指派或有更新"), notices.filter((n) => n.type !== "wiki").map(noticeRow));
  group("wiki", t("開著的 Wiki 頁面被改了"), notices.filter((n) => n.type === "wiki").map(noticeRow));

  const status: HTMLElement[] = [];
  // 讀取中：先顯示上次查到的，上面說明還在讀。
  if (dueLoading && !dueLoaded) status.push(el("div", "notif-status", t("讀取中…")));
  if (!body.childElementCount && !(dueLoading && !dueLoaded)) {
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
      if (row?.getClientRects().length) row.closest(".settings-group")?.previousElementSibling?.scrollIntoView({ block: "start" });
      else if (tries++ < 60) requestAnimationFrame(scroll);
    };
    requestAnimationFrame(scroll);
  });
  foot.append(settings);
  box.replaceChildren(head, ...status, body, foot);
  box.scrollTop = keep;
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
    if (!opening) return;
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
    else if (changed.some((k) => k === "dueNotifyAt" || k === "dueNotifyBefore" || k === "dueNotifyHourBefore")) void checkDue(false);
    else if (changed.includes("adoNotify")) render();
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
