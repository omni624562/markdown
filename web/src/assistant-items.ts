/**
 * 問助理時提到的 Azure DevOps 工作項目編號（`#1234`、`Task 1234`、「單號 1234」、工作項目的網址，
 * 或單獨一串 5 位數以上的數字）。地端模型允許讀 Azure DevOps 時，助理會先讀這些工作項目再一起送出。
 */

const KEYWORD = /(?:task|bug|story|user story|feature|epic|issue|item|工作項目|工作|單子|單號|任務|需求|項目)\s*[#:：]?\s*(\d{2,9})(?!\d)/giu;
const HASH = /(?:^|[^\w&])#(\d{1,9})(?!\d)/gu;
const URL = /_workitems\/edit\/(\d{1,9})(?!\d)/gu;
const BARE = /(?<![\w./:#,-])(\d{5,9})(?![\w.:/,-])/gu;

/** 問題裡提到的工作項目編號，照出現的順序、不重複，最多 `limit` 個。 */
export function mentionedItemIds(text: string, limit = 5): number[] {
  const found: { at: number; id: number }[] = [];
  for (const re of [URL, HASH, KEYWORD, BARE]) {
    for (const m of text.matchAll(re)) found.push({ at: m.index ?? 0, id: Number(m[1]) });
  }
  const ids: number[] = [];
  for (const { id } of found.sort((a, b) => a.at - b.at)) {
    if (id > 0 && !ids.includes(id)) ids.push(id);
  }
  return ids.slice(0, limit);
}
