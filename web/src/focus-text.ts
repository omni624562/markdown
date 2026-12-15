/**
 * 專注在一個工作項目：經過的時間、寫進每日筆記的那一行（純文字處理，介面在 app/focus.ts）。
 */
import { t } from "./i18n.ts";

/** 正在專注的工作項目。 */
export interface Focus {
  id: number;
  kind: string;
  title: string;
  webUrl: string;
  /** 開始的時間（毫秒）。 */
  start: number;
}

/** 經過的時間：「不到 1 分」、「25 分」、「1 小時 5 分」。 */
export function focusDuration(ms: number): string {
  const minutes = Math.floor(Math.max(0, ms) / 60000);
  if (minutes < 1) return t("不到 1 分");
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (!h) return t("{m} 分", { m });
  return m ? t("{h} 小時 {m} 分", { h, m }) : t("{h} 小時", { h });
}

const hm = (d: Date) => `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;

/** 讀回存起來的專注狀態；格式不對時回傳 null。 */
export function parseFocus(raw: string | null): Focus | null {
  if (!raw) return null;
  try {
    const f = JSON.parse(raw) as Partial<Focus>;
    if (typeof f.id !== "number" || typeof f.start !== "number" || typeof f.title !== "string") return null;
    return { id: f.id, kind: String(f.kind ?? ""), title: f.title, webUrl: String(f.webUrl ?? ""), start: f.start };
  } catch {
    return null;
  }
}

/** Markdown 連結文字裡的 `[`、`]` 要跳脫。 */
const linkText = (s: string) => s.replace(/[[\]\\]/g, (c) => `\\${c}`);

/** 寫進每日筆記的一行：`- 09:05–10:20 專注 [Task 123 標題](網址)（1 小時 15 分）`。 */
export function focusLogLine(f: Focus, end: number): string {
  const label = linkText(`${f.kind ? `${f.kind} ` : ""}${f.id} ${f.title}`.trim());
  const name = f.webUrl ? `[${label}](${f.webUrl})` : label;
  return t("- {from}–{to} 專注 {name}（{time}）", { from: hm(new Date(f.start)), to: hm(new Date(end)), name, time: focusDuration(end - f.start) });
}

/** 把一行加到文件最後面（前面補換行，最後保留一個換行）。 */
export function appendLine(text: string, line: string): { at: number; insert: string } {
  const at = text.length;
  const prefix = !text.length || text.endsWith("\n") ? "" : "\n";
  return { at, insert: `${prefix}${line}\n` };
}
