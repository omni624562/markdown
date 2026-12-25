/**
 * 搜尋設定、指令時的同義詞：介面上寫「存檔」「配色」「深色」，使用者常打「儲存」「主題」「dark」。
 * 把查詢裡的詞換成同一組的其他說法，任何一種說法找得到就算符合。
 */
// i18n-ignore-file（比對用的詞，不是介面文字）

const GROUPS: string[][] = [
  ["儲存", "存檔", "save"],
  ["主題", "佈景", "配色", "theme"],
  ["深色", "暗色", "dark"],
  ["淺色", "亮色", "light"],
  ["字型", "字體", "font"],
  ["語言", "language"],
  ["快速鍵", "熱鍵", "shortcut", "hotkey"],
];

/** 查詢本身（小寫）加上換成同義詞的版本；沒有同義詞時只有查詢本身。 */
export function searchWords(query: string): string[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const out = new Set([q]);
  for (const group of GROUPS) {
    const hit = group.find((w) => q.includes(w));
    if (!hit) continue;
    for (const other of group) out.add(q.replace(hit, other));
  }
  return [...out];
}
