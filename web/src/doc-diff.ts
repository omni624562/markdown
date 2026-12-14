/**
 * 比較兩個版本的 Word 文件（工作項目附件的「比較新舊版本」）：逐段比對（空的段落不算），
 * 列出改了、新增、刪除哪幾段；改過的段落另外標出前後不變以外的那一段文字。
 */

export interface ParagraphChange {
  kind: "changed" | "added" | "removed";
  /** 第幾段（從 1 開始）：改了、新增的是新版本裡的位置，刪除的是舊版本裡的位置。 */
  at: number;
  before: string;
  after: string;
}

/** 太長時不逐段比對（O(n×m)），改成只比前後相同以外的整段。 */
const MAX_CELLS = 4_000_000;

/** 兩串段落的最長共同部分：回傳每一步是相同、刪除或新增。 */
function align(a: string[], b: string[]): ("same" | "del" | "add")[] {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  const x = a.slice(start, a.length - end);
  const y = b.slice(start, b.length - end);
  const middle: ("same" | "del" | "add")[] = [];
  if (x.length * y.length > MAX_CELLS) {
    middle.push(...x.map(() => "del" as const), ...y.map(() => "add" as const));
  } else {
    // lcs[i][j]：x[i..]、y[j..] 的最長共同部分長度。
    const w = y.length + 1;
    const lcs = new Uint32Array((x.length + 1) * w);
    for (let i = x.length - 1; i >= 0; i--)
      for (let j = y.length - 1; j >= 0; j--) lcs[i * w + j] = x[i] === y[j] ? lcs[(i + 1) * w + j + 1] + 1 : Math.max(lcs[(i + 1) * w + j], lcs[i * w + j + 1]);
    let i = 0;
    let j = 0;
    while (i < x.length && j < y.length) {
      if (x[i] === y[j]) {
        middle.push("same");
        i++;
        j++;
      } else if (lcs[(i + 1) * w + j] >= lcs[i * w + j + 1]) {
        middle.push("del");
        i++;
      } else {
        middle.push("add");
        j++;
      }
    }
    while (i++ < x.length) middle.push("del");
    while (j++ < y.length) middle.push("add");
  }
  return [...Array<"same">(start).fill("same"), ...middle, ...Array<"same">(end).fill("same")];
}

/** 兩個版本的段落（空的段落先拿掉）改了哪些。一段刪除接著一段新增算成「改了」。 */
export function diffParagraphs(beforeAll: string[], afterAll: string[]): ParagraphChange[] {
  const a = beforeAll.filter((p) => p.trim());
  const b = afterAll.filter((p) => p.trim());
  const out: ParagraphChange[] = [];
  let i = 0;
  let j = 0;
  let dels: number[] = [];
  let adds: number[] = [];
  // 同一處刪了幾段、加了幾段：內容相近的配成「改了」（照順序），其他的是刪除、新增。
  const flush = () => {
    const pairs: [number, number][] = [];
    let from = 0;
    for (const d of dels) {
      const k = adds.findIndex((n, idx) => idx >= from && similar(a[d], b[n]));
      if (k < 0) continue;
      pairs.push([d, adds[k]]);
      from = k + 1;
    }
    const paired = new Set(pairs.map(([d]) => d));
    const pairedAdds = new Set(pairs.map(([, n]) => n));
    const group: ParagraphChange[] = [
      ...pairs.map(([d, n]): ParagraphChange => ({ kind: "changed", at: n + 1, before: a[d], after: b[n] })),
      ...dels.filter((d) => !paired.has(d)).map((d): ParagraphChange => ({ kind: "removed", at: d + 1, before: a[d], after: "" })),
      ...adds.filter((n) => !pairedAdds.has(n)).map((n): ParagraphChange => ({ kind: "added", at: n + 1, before: "", after: b[n] })),
    ];
    // 照文件裡的順序（刪除的排在同一個位置的新增、修改後面）。
    out.push(...group.sort((x, y) => x.at - y.at || (x.kind === "removed" ? 1 : 0) - (y.kind === "removed" ? 1 : 0)));
    dels = [];
    adds = [];
  };
  for (const step of align(a, b)) {
    if (step === "same") {
      flush();
      i++;
      j++;
    } else if (step === "del") dels.push(i++);
    else adds.push(j++);
  }
  flush();
  return out;
}

/** 兩段夠像（前後相同的字占較長那段的一半以上）：算成同一段改過。 */
function similar(x: string, y: string): boolean {
  const span = changedSpan(x, y);
  const same = [...span.head].length + [...span.tail].length;
  return same * 2 >= Math.max([...x].length, [...y].length);
}

/** 改過的段落：前後相同的部分與中間改掉的部分（`before`、`after` 是中間那一段）。 */
export function changedSpan(before: string, after: string): { head: string; before: string; after: string; tail: string } {
  const chars = (s: string) => [...s];
  const x = chars(before);
  const y = chars(after);
  let start = 0;
  while (start < x.length && start < y.length && x[start] === y[start]) start++;
  let end = 0;
  while (end < x.length - start && end < y.length - start && x[x.length - 1 - end] === y[y.length - 1 - end]) end++;
  return {
    head: x.slice(0, start).join(""),
    before: x.slice(start, x.length - end).join(""),
    after: y.slice(start, y.length - end).join(""),
    tail: x.slice(x.length - end).join(""),
  };
}
