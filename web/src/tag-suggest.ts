/**
 * 標籤輸入框的建議清單：游標所在的那一段（逗號、分號、頓號隔開）是正在打的標籤，
 * 從專案已經有的標籤找符合的；選了就換掉那一段，後面接「, 」方便接著打下一個。
 */

const SEPARATOR = /[,;，；、]/;

/** 游標所在的那一段：`start`～`end` 是要換掉的範圍，`query` 是去掉空白的文字。 */
export function tagToken(
  text: string,
  caret: number,
): { start: number; end: number; query: string } {
  let start = caret;
  while (start > 0 && !SEPARATOR.test(text[start - 1])) start--;
  let end = caret;
  while (end < text.length && !SEPARATOR.test(text[end])) end++;
  return { start, end, query: text.slice(start, end).trim() };
}

/** 已經填了的標籤（不算正在打的那一段），不分大小寫。 */
export function typedTags(
  text: string,
  token: { start: number; end: number },
): Set<string> {
  const rest = text.slice(0, token.start) + text.slice(token.end);
  return new Set(
    rest
      .split(SEPARATOR)
      .map((x) => x.trim().toLowerCase())
      .filter(Boolean),
  );
}

/**
 * 符合的標籤：開頭符合的排前面，其次是中間含有的；已經填了的（輸入框裡、工作項目上的）不列。
 * 打的字和某個標籤一模一樣時也不列（已經打完了）。
 */
export function suggestTags(
  all: string[],
  query: string,
  taken: Set<string>,
  max = 50,
): string[] {
  const q = query.toLowerCase();
  const free = all.filter((x) => !taken.has(x.toLowerCase()));
  if (q && free.some((x) => x.toLowerCase() === q)) return [];
  const starts = free.filter((x) => x.toLowerCase().startsWith(q));
  const contains = q
    ? free.filter(
        (x) => !x.toLowerCase().startsWith(q) && x.toLowerCase().includes(q),
      )
    : [];
  return [...starts, ...contains].slice(0, max);
}

/** 把那一段換成選的標籤，後面接「, 」；游標放在最後。 */
export function insertTag(
  text: string,
  token: { start: number; end: number },
  tag: string,
): { text: string; caret: number } {
  const before = text.slice(0, token.start).replace(/\s*$/, "");
  const after = text.slice(token.end).replace(/^\s*[,;，；、]?\s*/, "");
  const head = before ? `${before} ` : "";
  const value = `${head}${tag}, `;
  return { text: value + after, caret: value.length };
}

/** 合併兩份標籤清單（不分大小寫去掉重複，依名稱排序）。 */
export function mergeTags(...lists: string[][]): string[] {
  const seen = new Map<string, string>();
  for (const list of lists)
    for (const x of list)
      if (x.trim() && !seen.has(x.trim().toLowerCase()))
        seen.set(x.trim().toLowerCase(), x.trim());
  // 和伺服器端（Rust）一樣：不分大小寫，依字碼排序。
  const key = (x: string) => x.toLowerCase();
  return [...seen.values()].sort((a, b) =>
    key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0,
  );
}
