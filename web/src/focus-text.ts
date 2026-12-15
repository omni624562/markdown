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

/** 每日筆記裡專注紀錄的樣子（設定 → 編輯 → 每日筆記）。 */
export type FocusLogStyle = "table" | "timeline" | "checklist" | "grouped" | "callout" | "compact";
export const FOCUS_LOG_STYLES: readonly FocusLogStyle[] = ["table", "timeline", "checklist", "grouped", "callout", "compact"];

/** 每個樣式的名稱（設定與狀態列的選單用）。 */
export function focusLogStyleName(style: FocusLogStyle): string {
  const names: Record<FocusLogStyle, string> = {
    table: t("表格加總計"),
    timeline: t("時間軸"),
    checklist: t("勾選清單"),
    grouped: t("依工作項目彙總"),
    callout: t("提示框"),
    compact: t("精簡加總"),
  };
  return names[style];
}

/** 專注過的一段（開始到結束）。 */
export interface FocusSession extends Focus {
  end: number;
}

/** 工作項目的名稱（`User Story 4218 標題`）；有網址時是連結。 */
function itemLink(f: Focus, short = false): string {
  const text = linkText(short ? `#${f.id} ${f.title}` : `${f.kind ? `${f.kind} ` : ""}${f.id} ${f.title}`.trim());
  return f.webUrl ? `[${text}](${f.webUrl})` : text;
}

/** 很短的時間寫法（精簡樣式）：`1h15m`、`25m`。 */
function shortDuration(ms: number): string {
  const minutes = Math.floor(Math.max(0, ms) / 60000);
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h ? `${h}h${m ? `${m}m` : ""}` : `${m}m`;
}

const span = (f: FocusSession) => `${hm(new Date(f.start))}–${hm(new Date(f.end))}`;
const total = (list: FocusSession[]) => list.reduce((sum, f) => sum + (f.end - f.start), 0);
/** 表格儲存格裡的 `|` 要跳脫。 */
const cell = (s: string) => s.replace(/\|/g, "\\|");

/** 括號裡的補充（中文用全形括號）。 */
const paren = (text: string) => t("（{text}）", { text });

/** 「專注紀錄」段落的標題文字（找段落時比對開頭）。 */
export const focusHeading = () => t("專注紀錄");

/** 今天的專注紀錄整段（從 `## 專注紀錄` 開始），依選的樣式排。 */
export function focusSection(sessions: FocusSession[], style: FocusLogStyle): string {
  const list = [...sessions].sort((a, b) => a.start - b.start);
  const all = focusDuration(total(list));
  const heading = focusHeading();
  switch (style) {
    case "table":
      return [
        `## ${heading}`,
        "",
        "| " + t("時間") + " | " + t("工作項目") + " | " + t("時長") + " |",
        "|---|---|---|",
        ...list.map((f) => `| ${span(f)} | ${cell(itemLink(f))} | ${focusDuration(f.end - f.start)} |`),
        "| **" + t("合計") + "** | | **" + all + "** |",
      ].join("\n");
    case "timeline":
      return [`## ${heading}`, "", ...list.map((f) => "- **" + span(f) + "**" + paren(focusDuration(f.end - f.start)) + "\n  " + itemLink(f))].join("\n");
    case "checklist":
      return [`## ${heading}`, "", ...list.map((f) => `- [x] ${itemLink(f)} · ${span(f)} · ${focusDuration(f.end - f.start)}`)].join("\n");
    case "grouped": {
      const groups = new Map<number, FocusSession[]>();
      for (const f of list) groups.set(f.id, [...(groups.get(f.id) ?? []), f]);
      const parts = [...groups.values()].map((g) =>
        [`### ${itemLink(g[g.length - 1])} — ${focusDuration(total(g))}`, ...g.map((f) => "- " + span(f) + paren(focusDuration(f.end - f.start)))].join("\n"),
      );
      return ["## " + t("{heading}（共 {time}）", { heading, time: all }), "", parts.join("\n\n")].join("\n");
    }
    case "callout":
      return [`## ${heading}`, "", list.map((f) => `> [!NOTE] ${span(f)} · ${focusDuration(f.end - f.start)}\n> ${itemLink(f)}`).join("\n\n")].join("\n");
    case "compact":
      return [`## ${heading} · ${all}`, "", ...list.map((f) => `- \`${hm(new Date(f.start))}\` **${shortDuration(f.end - f.start)}** ${itemLink(f, true)}`)].join("\n");
  }
}

/**
 * 把專注紀錄放進筆記：已經有「## 專注紀錄」段落就整段換掉（到下一個一、二級標題為止），
 * 沒有就加在最後面。回傳要換掉的範圍與新的文字。
 */
export function placeSection(text: string, section: string): { from: number; to: number; insert: string } {
  const heading = focusHeading();
  const lines = text.split("\n");
  let offset = 0;
  let from = -1;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (from < 0 && line.startsWith(`## ${heading}`)) from = offset;
    else if (from >= 0 && /^#{1,2} /.test(line)) {
      return { from, to: offset, insert: `${section}\n\n` };
    }
    offset += line.length + 1;
  }
  if (from >= 0) return { from, to: text.length, insert: `${section}\n` };
  const trimmed = text.replace(/\s+$/, "");
  return { from: trimmed.length, to: text.length, insert: `${trimmed ? "\n\n" : ""}${section}\n` };
}
