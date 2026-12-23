/**
 * 工作項目、Wiki 內容裡寫成「#編號」的文字（例如「Story #1895964 / Task #1895969」）：找出位置，之後換成工作項目連結。
 * 只認三位數以上：「#1」「#2」常是條列的編號，不是工作項目。前面接著字母、數字、`&`（HTML 字元參照）、`#`、`/`、`\`
 * （網址、路徑）的不算；後面接著字母、數字的也不算（例如 `#123abc`）。
 */

export interface WorkItemRef {
  /** 「#」在文字裡的位置。 */
  index: number;
  /** 「#」加上編號的長度。 */
  length: number;
  id: number;
}

const REF = /(?<![\p{L}\p{N}_&#/\\])#(\d{3,9})(?![\p{L}\p{N}_])/gu;

export function findWorkItemRefs(text: string): WorkItemRef[] {
  return [...text.matchAll(REF)].map((m) => ({ index: m.index, length: m[0].length, id: Number(m[1]) }));
}

/** `before` 結尾是工作項目的類型（「Task 」；User Story 也認「Story 」）時，回傳那一段的長度；不是時是 0。 */
export function kindBefore(before: string, kind: string): number {
  const words = kind.split(" ");
  for (let i = 0; i < words.length; i++) {
    const name = words.slice(i).join(" ").toLowerCase();
    const at = before.trimEnd().length - name.length;
    if (name && at >= 0 && before.slice(at).trimEnd().toLowerCase() === name && !/[\p{L}\p{N}_-]/u.test(before[at - 1] ?? "")) return before.length - at;
  }
  return 0;
}

/** 連結的文字是「#123」「Task 123」「Task 123: 標題」這類（不是自己取的名字）。 */
export function isRefLabel(text: string, id: number): boolean {
  // \uff1a 是全形冒號。
  return new RegExp(`^(?:[\\p{L}][\\p{L} ]{0,40} )?#?${id}(?:\\s*[:\\uff1a].*)?$`, "su").test(text.trim());
}
