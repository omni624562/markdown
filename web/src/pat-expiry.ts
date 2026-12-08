/**
 * Azure DevOps 個人存取權杖（PAT）的到期日：伺服器不讓權杖查自己的到期日，所以由使用者在設定裡填
 * （建立權杖時網頁上有寫）。到期前 `PAT_LEAD` 天起每天提醒一次（通知清單與 Windows 通知，見 app/pat-reminder.ts）。
 * 依連線的網址分開記，換伺服器時不會拿別台的日期來提醒。
 */
import { localDay } from "./due-reminders.ts";
import { t } from "./i18n.ts";
import * as storage from "./storage.ts";

/** 到期前幾天開始提醒。 */
export const PAT_LEAD = 7;

const KEY = "ado-pat-expiry";
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** 這個網址的權杖到期日（`2027-01-05`）；沒填是空字串。 */
export function loadPatExpiry(url: string | undefined): string {
  if (!url) return "";
  try {
    const v = JSON.parse(storage.load(KEY) ?? "null") as { url?: unknown; date?: unknown } | null;
    return v && v.url === url && typeof v.date === "string" && DAY.test(v.date) ? v.date : "";
  } catch {
    return "";
  }
}

/** 記下到期日；空字串是清掉。 */
export function savePatExpiry(url: string, date: string): void {
  if (DAY.test(date)) storage.save(KEY, JSON.stringify({ url, date }));
  else storage.remove(KEY);
}

/** 還有幾天到期：今天到期是 0，已過期是負的。 */
export function patDaysLeft(date: string, now: Date): number | null {
  if (!DAY.test(date)) return null;
  // 兩個日期都當成 UTC 的午夜來減，跨夏令時間也不會差一天。
  const days = Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${localDay(now)}T00:00:00Z`)) / 86_400_000);
  return Number.isFinite(days) ? days : null;
}

/** 該提醒的話回傳還有幾天（`PAT_LEAD` 天以內或已過期），否則 null。 */
export function patReminderDays(date: string, now: Date): number | null {
  const days = patDaysLeft(date, now);
  return days !== null && days <= PAT_LEAD ? days : null;
}

/** 「今天到期」「明天到期」「3 天後到期」「過期 2 天」。 */
export function patLabel(days: number): string {
  if (days < 0) return t("過期 {n} 天", { n: -days });
  if (days === 0) return t("今天到期");
  if (days === 1) return t("明天到期");
  return t("{n} 天後到期", { n: days });
}
