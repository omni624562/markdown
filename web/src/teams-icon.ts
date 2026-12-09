/** Teams 通知訊息第一行的圖示（app/teams-notify.ts）。 */
import { type StateTone, stateTone } from "./work-item-state.ts";

/**
 * 第一行的圖示（Teams 用 Fluent 表情符號顯示）：先看原因，再看狀態名稱，都認不得時看狀態分類。
 * 名稱比對不分大小寫、只要包含這個字（「Approving」算等待中、「Deploying」算部署）。
 */
const NAME_ICONS: [string[], string][] = [
  [["reject", "denied", "decline", "退回", "駁回"], "🫷"], // i18n-ignore
  [["approved", "核准", "同意"], "👌"], // i18n-ignore
  [["approving", "submit", "pending", "waiting", "review", "審核", "覆核", "等待"], "⏳"], // i18n-ignore
  [["deploy", "release", "上線", "部署"], "🚀"], // i18n-ignore
  [["test", "verify", "驗證", "測試"], "🧪"], // i18n-ignore
  [["block", "hold", "卡住", "暫停"], "⛔"], // i18n-ignore
];
const TONE_ICONS: Record<StateTone, string> = { new: "🆕", active: "▶️", resolved: "☑️", closed: "✅", removed: "🗑️" };

/** 圖示：原因（例如 Approved）優先，其次狀態名稱（例如 Deploying），最後是狀態分類；自訂狀態都認不得時 🔄。 */
export function teamsIcon(state: string, reason?: string | null): string {
  const tone = stateTone(state);
  const match = (name?: string | null) => {
    const s = name?.trim().toLowerCase();
    return s ? NAME_ICONS.find(([words]) => words.some((w) => s.includes(w)))?.[1] : undefined;
  };
  const byReason = match(reason);
  // 退回的一律 🫷；其他的完成、移除就用完成、移除的圖示。
  if (byReason === "🫷") return byReason;
  if (tone === "closed" || tone === "removed") return TONE_ICONS[tone];
  const hit = byReason ?? match(state);
  if (hit) return hit;
  const known = ["new", "to do", "active", "in progress", "resolved", "新增", "進行中", "已解決"]; // i18n-ignore
  return known.includes(state.trim().toLowerCase()) ? TONE_ICONS[tone] : "🔄";
}
