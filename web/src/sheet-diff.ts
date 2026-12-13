/**
 * 比較兩個版本的活頁簿（例如工作項目的 Excel 附件換成新版本前後）：每個工作表改了哪些儲存格，
 * 比的是畫面上顯示的文字（和內建檢視看到的一樣）。工作表照名稱對應；新增、刪除的工作表另外列出。
 */
import type { Sheet } from "./office-read.ts";

export interface CellChange {
  /** 儲存格的位置，例如 `B12`。 */
  cell: string;
  before: string;
  after: string;
}

export interface SheetDiff {
  /** 新版本的工作表名稱（刪除的是舊的名稱）。 */
  name: string;
  status: "changed" | "added" | "removed";
  changes: CellChange[];
}

/** 欄的字母：0 → A、25 → Z、26 → AA。 */
export function columnLetters(index: number): string {
  let s = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

function cells(before: Sheet, after: Sheet): CellChange[] {
  const out: CellChange[] = [];
  const rows = Math.max(before.rows.length, after.rows.length);
  for (let r = 0; r < rows; r++) {
    const [a, b] = [before.rows[r] ?? [], after.rows[r] ?? []];
    for (let c = 0; c < Math.max(a.length, b.length); c++) {
      const [x, y] = [a[c] ?? "", b[c] ?? ""];
      if (x !== y) out.push({ cell: `${columnLetters(c)}${r + 1}`, before: x, after: y });
    }
  }
  return out;
}

/** 有改的工作表（順序照新版本，刪除的放最後）；完全一樣時是空的清單。 */
export function diffSheets(before: Sheet[], after: Sheet[]): SheetDiff[] {
  const old = new Map(before.map((s) => [s.name, s]));
  const out: SheetDiff[] = [];
  for (const sheet of after) {
    const was = old.get(sheet.name);
    if (!was) {
      out.push({ name: sheet.name, status: "added", changes: [] });
      continue;
    }
    const changes = cells(was, sheet);
    if (changes.length) out.push({ name: sheet.name, status: "changed", changes });
  }
  const names = new Set(after.map((s) => s.name));
  for (const sheet of before) if (!names.has(sheet.name)) out.push({ name: sheet.name, status: "removed", changes: [] });
  return out;
}
