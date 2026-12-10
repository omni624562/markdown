/** Teams 通知訊息第一行的圖示（app/teams-notify.ts）。 */
import { type StateTone, stateTone } from "./work-item-state.ts";

type Icon = "reject" | "approved" | "waiting" | "deploy" | "test" | "block";

const ICON: Record<Icon, string> = { reject: "🫷", approved: "👌", waiting: "⏳", deploy: "🚀", test: "🧪", block: "⛔" };

/**
 * 英文比對整個單字（「Latest」不算 test、「Threshold」不算 hold），只認列出來的字形：
 * 做完了的過去式（Reviewed、Tested、Verified）不算等待、測試。
 */
const WORDS: [Icon, string[]][] = [
  ["reject", ["reject", "rejected", "deny", "denied", "decline", "declined"]],
  ["approved", ["approve", "approved"]],
  ["waiting", ["approving", "submit", "submitted", "pending", "waiting", "awaiting", "review", "reviewing"]],
  ["deploy", ["deploy", "deploying", "deployment", "release", "releasing"]],
  ["test", ["test", "testing", "qa", "verify", "verifying"]],
  ["block", ["block", "blocked", "hold"]],
];

/** 中文比對包含這幾個字；前面有「不」的核准、同意算退回，「未」算等待。 */
const CHINESE: [Icon, string[]][] = [
  ["reject", ["退回", "駁回", "不核准", "不同意"]], // i18n-ignore
  ["waiting", ["未核准", "審核", "覆核", "等待"]], // i18n-ignore
  ["approved", ["核准", "同意"]], // i18n-ignore
  ["deploy", ["上線", "部署"]], // i18n-ignore
  ["test", ["驗證", "測試"]], // i18n-ignore
  ["block", ["卡住", "暫停"]], // i18n-ignore
];

/** 否定的字：「Not Approved」「No Go」。 */
const NEGATE = new Set(["not", "no", "non"]);
/** 加在核准前面是否定的字首：Unapproved、Disapproved、Nonapproved。 */
const NEGATE_PREFIX = /^(un|dis|non)-?(approve|approved)$/;

/** 名稱（原因或狀態）代表的意思；認不得時 undefined。 */
function meaning(name: string | null | undefined): Icon | undefined {
  const s = name?.trim().toLowerCase();
  if (!s) return undefined;
  const words = s.match(/[a-z]+(?:-[a-z]+)*/g) ?? [];
  if (words.some((w) => NEGATE_PREFIX.test(w))) return "reject";
  const found = WORDS.find(([, forms]) => words.some((w) => forms.includes(w)))?.[0];
  if (found === "approved" && words.some((w) => NEGATE.has(w))) return "reject";
  return found ?? CHINESE.find(([, forms]) => forms.some((f) => s.includes(f)))?.[0];
}

const TONE_ICONS: Record<StateTone, string> = { new: "🆕", active: "▶️", resolved: "☑️", closed: "✅", removed: "🗑️" };

/** 圖示：原因（例如 Approved）優先，其次狀態名稱（例如 Deploying），最後是狀態分類；自訂狀態都認不得時 🔄。 */
export function teamsIcon(state: string, reason?: string | null): string {
  const tone = stateTone(state);
  const byReason = meaning(reason);
  // 退回的一律 🫷；其他的完成、移除就用完成、移除的圖示。
  if (byReason === "reject") return ICON.reject;
  if (tone === "closed" || tone === "removed") return TONE_ICONS[tone];
  const hit = byReason ?? meaning(state);
  if (hit) return ICON[hit];
  const known = ["new", "to do", "active", "in progress", "resolved", "新增", "進行中", "已解決"]; // i18n-ignore
  return known.includes(state.trim().toLowerCase()) ? TONE_ICONS[tone] : "🔄";
}
