/**
 * 助理的回答放進工作項目的某個欄位時，只取對應的那一段：
 * 回答裡同時有「工作項目說明」「驗收條件」這類標題時，放進「驗收條件」只放驗收條件底下的內容（不含標題），
 * 放進「工作項目說明」放其他欄位以外的部分；找不到對應的標題時放整份。
 */

type Field = "description" | "acceptanceCriteria" | "reproSteps";

const NAMES: Record<Field, RegExp> = {
  description: /^(工作項目)?(說明|描述)$|^description$/i,
  acceptanceCriteria: /^驗收(條件|標準)$|^acceptance criteria$/i,
  reproSteps: /^重現步驟$|^(steps to reproduce|repro steps)$/i,
};

interface Heading {
  line: number;
  level: number;
  field: Field | null;
}

/** 一行是不是標題：`### 驗收條件`，或整行是粗體的 `**驗收條件**`（後面可以有冒號）。粗體當成第 6 級。 */
function heading(line: string): { level: number; text: string } | null {
  const md = /^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
  if (md) return { level: md[1].length, text: md[2] };
  const bold = /^\s*(?:\*\*|__)(.+?)(?:\*\*|__)\s*[:：]?\s*$/.exec(line);
  return bold ? { level: 6, text: bold[1] } : null;
}

const clean = (s: string) => s.replace(/[*_`]/g, "").replace(/[:：]\s*$/, "").trim();

function fieldOf(text: string): Field | null {
  const name = clean(text);
  for (const f of Object.keys(NAMES) as Field[]) if (NAMES[f].test(name)) return f;
  return null;
}

function headings(lines: string[]): Heading[] {
  const out: Heading[] = [];
  let fence = false;
  lines.forEach((line, i) => {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    if (fence) return;
    const h = heading(line);
    if (h) out.push({ line: i, level: h.level, field: fieldOf(h.text) });
  });
  return out;
}

/** 從第 `at` 個標題開始的那一段（到下一個同級或更上層的標題為止）：[標題那一行, 結束的下一行)。 */
function range(lines: string[], hs: Heading[], at: number): [number, number] {
  const h = hs[at];
  const next = hs.slice(at + 1).find((o) => o.level <= h.level);
  return [h.line, next ? next.line : lines.length];
}

const tidy = (lines: string[]) =>
  lines
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

/** `part`：只取了其中一段（選單上寫出來）。 */
export function answerSection(text: string, field: string | undefined): { text: string; part: boolean } {
  const whole = { text: text.trim(), part: false };
  if (!field || !(field in NAMES)) return whole;
  const lines = text.split("\n");
  const hs = headings(lines);
  if (!hs.some((h) => h.field)) return whole;
  const own = hs.findIndex((h) => h.field === field);
  if (own >= 0) {
    const [from, to] = range(lines, hs, own);
    const body = tidy(lines.slice(from + 1, to));
    return body ? { text: body, part: true } : whole;
  }
  // 沒有這個欄位的標題：工作項目說明放其他欄位以外的部分；其他欄位放整份。
  if (field !== "description") return whole;
  const drop = new Set<number>();
  hs.forEach((h, i) => {
    if (!h.field) return;
    const [from, to] = range(lines, hs, i);
    for (let n = from; n < to; n++) drop.add(n);
  });
  const body = tidy(lines.filter((_, i) => !drop.has(i)));
  return body ? { text: body, part: true } : whole;
}
