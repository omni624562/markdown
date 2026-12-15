/**
 * 專注在一個工作項目：選定現在在做的工作項目，狀態列顯示它和經過的時間；專注的時候 Windows 通知先收起來
 * （鈴鐺照樣記下來），結束時說有幾則，並把今天專注過的整理成每日筆記裡的「專注紀錄」段落
 * （樣式在設定 → 編輯 → 每日筆記選，狀態列的選單也能換）。
 * 入口：工作項目標頭的「專注」、指令面板的「Azure DevOps：專注在這個工作項目」；狀態列按一下可以結束。
 */
import { desktop } from "../desktop.ts";
import { FOCUS_LOG_STYLES, type Focus, type FocusSession, focusDuration, focusLogStyleName, focusSection, parseFocus, placeSection } from "../focus-text.ts";
import { t } from "../i18n.ts";
import * as storage from "../storage.ts";
import { icon } from "../ui/icons.ts";
import { setupMenu } from "../ui/menu.ts";
import { announce, toast } from "../ui/toast.ts";
import { app } from "./context.ts";
import { commands } from "./commands.ts";
import { reportError } from "./git-actions.ts";
import { viewedWorkItem } from "./viewed-work-item.ts";

const KEY = "focus";
/** 今天專注過的（每次結束時依樣式重排「專注紀錄」整段）。 */
const LOG_KEY = "focus-log";
/** 不到一分鐘就結束的不寫進筆記（多半是按錯）。 */
const MIN_LOG = 60_000;

let current: Focus | null = parseFocus(storage.load(KEY));
/** 專注的時候收起來的通知。 */
let muted = 0;
let timer = 0;
const button = document.createElement("button");
const label = document.createElement("span");
const listeners = new Set<() => void>();

/** 正在專注的工作項目。 */
export function focused(): Focus | null {
  return current;
}

/** 專注狀態改了（工作項目標頭的「專注」按鈕跟著換）。 */
export function onFocusChange(fn: () => void): void {
  listeners.add(fn);
}

/**
 * 要發 Windows 通知之前問一下：專注的時候先收起來（記下幾則，結束時告訴你），回傳 true 表示不要發。
 */
export function holdNotice(n: number): boolean {
  if (!current) return false;
  muted += n;
  return true;
}

function changed(): void {
  if (current) storage.save(KEY, JSON.stringify(current));
  else storage.remove(KEY);
  render();
  for (const fn of listeners) fn();
}

/** 開始專注在這個工作項目；正在專注別的就先結束那一個（照樣寫進筆記）。 */
export async function focusOn(item: { id: number; kind: string; title: string; webUrl?: string }): Promise<void> {
  if (current?.id === item.id) return;
  if (current) await stopFocus();
  current = { id: item.id, kind: item.kind, title: item.title, webUrl: item.webUrl ?? "", start: Date.now() };
  muted = 0;
  changed();
  announce(t("開始專注：{name}", { name: `${item.kind} ${item.id}` }));
}

/** 結束專注：寫進今天的每日筆記，說專注時收起來幾則通知。 */
export async function stopFocus(): Promise<void> {
  const f = current;
  if (!f) return;
  current = null;
  const held = muted;
  muted = 0;
  changed();
  const end = Date.now();
  const time = focusDuration(end - f.start);
  const logged = end - f.start >= MIN_LOG && (await logToDailyNote(f, end));
  toast(
    logged ? t("已結束專注（{time}），寫進今天的筆記了。", { time }) : t("已結束專注（{time}）。", { time }),
    held
      ? {
          action: {
            label: t("看 {n} 則通知", { n: held }),
            run: () => void import("./notifications.ts").then((m) => m.openNotifications(), reportError),
          },
        }
      : {},
  );
}

/** 本機日期（`2026-12-15`）：專注紀錄只留同一天的。 */
const dayKey = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/** 加上這一段，回傳今天全部專注過的。 */
function addSession(session: FocusSession): FocusSession[] {
  const day = dayKey(session.end);
  let saved: { day?: string; sessions?: FocusSession[] } = {};
  try {
    saved = JSON.parse(storage.load(LOG_KEY) ?? "{}");
  } catch {
    saved = {};
  }
  const sessions = [...(saved.day === day && Array.isArray(saved.sessions) ? saved.sessions : []), session];
  storage.save(LOG_KEY, JSON.stringify({ day, sessions }));
  return sessions;
}

/** 把今天的「專注紀錄」依樣式重排，放進今天的每日筆記；沒有開資料夾時不寫，回傳 false。 */
async function logToDailyNote(f: Focus, end: number): Promise<boolean> {
  if (!desktop || !app.workspaceRoot) return false;
  try {
    const sessions = addSession({ ...f, end });
    const { openDailyNote } = await import("./daily-notes.ts");
    await openDailyNote(new Date(end));
    if (!app.cur.fileHandle) return false;
    const { from, to, insert } = placeSection(app.editor.text, focusSection(sessions, app.settings.value.focusLogStyle));
    app.editor.view.dispatch({ changes: { from, to, insert }, selection: { anchor: from }, userEvent: "input.focus", scrollIntoView: true });
    await app.save(false);
    return true;
  } catch (e) {
    reportError(e);
    return false;
  }
}

/** 狀態列上的「專注」：工作項目、經過的時間。 */
function render(): void {
  clearInterval(timer);
  button.hidden = !current;
  if (!current) return;
  const f = current;
  const tick = () => {
    const time = focusDuration(Date.now() - f.start);
    label.textContent = `${f.id} · ${time}`;
    button.title = t("專注中：{name}（{time}）；按一下可以打開工作項目或結束專注", { name: `${f.kind} ${f.id} ${f.title}`, time });
    button.setAttribute("aria-label", button.title);
  };
  tick();
  timer = window.setInterval(tick, 30_000);
}
/** 正在看的工作項目（讀到內容的）。 */
function viewing() {
  return viewedWorkItem();
}

export function initFocus(): void {
  button.type = "button";
  button.id = "status-focus";
  button.className = "status-btn status-focus";
  button.append(icon("target"), label);
  button.hidden = true;
  setupMenu(button, null, () => [
    { heading: current ? `${current.kind} ${current.id} ${current.title}` : "" },
    { label: t("打開工作項目"), icon: "square-kanban", run: () => current && void import("./quick-open.ts").then((m) => m.openWorkItemById(current!.id), reportError) },
    { label: t("結束專注"), icon: "circle-stop", run: () => void stopFocus().catch(reportError) },
    "-",
    {
      label: t("專注紀錄的樣式"),
      icon: "list",
      items: FOCUS_LOG_STYLES.map((style) => ({
        label: focusLogStyleName(style),
        checked: () => app.settings.value.focusLogStyle === style,
        run: () => app.settings.update({ focusLogStyle: style }),
      })),
    },
  ]);
  app.$("#status-save").before(button);
  render();
  commands.register({
    id: "ado-focus",
    title: t("Azure DevOps：專注在這個工作項目"),
    group: "Azure DevOps",
    icon: "target",
    when: () => {
      const w = viewing();
      return !!w && w.id !== current?.id;
    },
    run: () => {
      const w = viewing();
      if (w) void focusOn(w).catch(reportError);
    },
  });
  commands.register({
    id: "ado-focus-stop",
    title: t("Azure DevOps：結束專注"),
    group: "Azure DevOps",
    icon: "target",
    when: () => !!current,
    run: () => void stopFocus().catch(reportError),
  });
}
