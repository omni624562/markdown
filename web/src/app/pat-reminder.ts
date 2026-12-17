/**
 * Azure DevOps 權杖快到期的提醒（到期日在設定裡填，規則在 pat-expiry.ts）：
 * - 到期前 7 天起（和已過期之後）列在左側「通知」的最上面，每天算一則新的沒看過（按了「處理完」當天不再列）；點一下打開設定、開始更新權杖。
 * - 每天第一次檢查時跳一則 Windows 通知（同一天只發一次，重開也不重發）；點一下一樣打開設定。
 * - 不受「目標日期到了提醒我」等工作項目通知的開關影響：權杖過期之後那些通知也都收不到了。
 */
import { localDay } from "../due-reminders.ts";
import { desktop } from "../desktop.ts";
import { loadPatExpiry, patReminderDays } from "../pat-expiry.ts";
import * as storage from "../storage.ts";
import { app } from "./context.ts";
import { settingsDialog } from "./settings-ui.ts";

const SENT = "ado-pat-sent";

/** 該提醒的話：到期日與還有幾天。 */
export function patEntry(now = new Date()): { date: string; days: number } | null {
  const date = loadPatExpiry(app.ado?.account?.url);
  const days = patReminderDays(date, now);
  return days === null ? null : { date, days };
}

/** 通知清單「已讀」的鍵：每天一則新的。 */
export function patReadKey(entry: { date: string }, now = new Date()): string {
  return `pat:${entry.date}:${localDay(now)}`;
}

/** 每天一次的 Windows 通知（今天發過就不再發）。 */
export function remindPat(now = new Date()): void {
  const entry = patEntry(now);
  if (!entry || !desktop) return;
  // 一天一則：當天改了到期日也不再發。
  const day = localDay(now);
  if (storage.load(SENT) === day) return;
  storage.save(SENT, day);
  void desktop.notifyPatExpiry(entry.days).catch(() => {});
}

/** 打開設定的 Azure DevOps 頁，開始輸入新的權杖。 */
export function openPatRenew(): void {
  settingsDialog.open("Azure DevOps");
  // 設定是用到才載入的：等那一頁出現再按「更新權杖」。
  let tries = 0;
  const start = () => {
    const renew = document.querySelector<HTMLButtonElement>("dialog[open] #setting-ado-renew");
    if (!renew?.getClientRects().length) {
      if (tries++ < 60) requestAnimationFrame(start);
      return;
    }
    if (renew.dataset.editing !== "true") renew.click();
    document.querySelector<HTMLElement>("dialog[open] #setting-ado-pat")?.focus();
  };
  requestAnimationFrame(start);
}

export function initPatReminder(): void {
  void desktop?.onNotificationPat(openPatRenew);
}
