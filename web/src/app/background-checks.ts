/**
 * 背景檢查（桌面版）：照設定的「背景檢查間隔」（最短 10 分鐘）檢查指派給你的工作項目，
 * oMarker 的新版本照另一個設定（預設每天）。視窗縮小或藏到系統匣（設定「關閉視窗時縮到系統匣」）時也繼續，
 * 有消息就跳出系統通知。
 *
 * - 每台電腦的時間錯開一點（間隔的 ±10%），很多人一起用時不會同一刻一起問伺服器。
 * - 切回視窗時另外馬上檢查工作項目（見 work-item-updates.ts），不必等下一次。
 * - 目標日期到了的工作項目也在這裡一起查（app/notifications.ts）：一次查詢，不另外輪詢。
 * - 系統匣選單的「立即檢查」：全部馬上檢查。
 */
import { nextDelay } from "../background-schedule.ts";
import { desktop } from "../desktop.ts";
import { app } from "./context.ts";
import { reportError } from "./git-actions.ts";
import { checkDue } from "./notifications.ts";
import { forgetListCopies } from "./offline-copies.ts";
import { pollWorkItems } from "./work-item-updates.ts";

let timer = 0;

function checkAll(now: boolean): void {
  // 「立即檢查」一定向伺服器讀（不用剛讀到的清單）。
  if (now) forgetListCopies("wi-");
  void pollWorkItems();
  // 目標日期的提醒（app/notifications.ts）：同一個頻率，一次查出來。
  void checkDue();
  void app.updater?.backgroundCheck(now);
}

/** 通知清單的「立刻檢查」：只查工作項目（指派給你的、到期的），查完才回來；不檢查 oMarker 的新版本。 */
export async function checkWorkNow(): Promise<void> {
  forgetListCopies("wi-");
  await Promise.all([pollWorkItems(), checkDue()]);
}

/** 系統匣與工作列跳躍清單的「立即檢查」。 */
export function checkNow(): void {
  checkAll(true);
}

function schedule(): void {
  clearTimeout(timer);
  timer = window.setTimeout(() => {
    checkAll(false);
    schedule();
  }, nextDelay(Number(app.settings.value.backgroundCheck)));
}

export function initBackgroundChecks(): void {
  if (!desktop) return;
  schedule();
  app.settings.subscribe((s, changed) => {
    if (changed.includes("backgroundCheck")) schedule();
    // 開機時自動啟動：寫進（或拿掉）Windows 的「啟動」清單。
    if (changed.includes("launchAtLogin")) void desktop!.setLaunchAtLogin(s.launchAtLogin).catch(reportError);
  });
  void desktop.onTrayCheck(checkNow);
  void desktop.onNotificationUpdate(() => app.updater?.fromNotification());
}
