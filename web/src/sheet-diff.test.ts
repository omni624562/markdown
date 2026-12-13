import { test } from "node:test";
import assert from "node:assert/strict";
import type { Sheet } from "./office-read.ts";
import { columnLetters, diffSheets } from "./sheet-diff.ts";

const sheet = (name: string, rows: string[][]) => ({ name, rows }) as unknown as Sheet;

test("欄的字母", () => {
  assert.deepEqual([0, 1, 25, 26, 27, 51, 52, 701, 702].map(columnLetters), ["A", "B", "Z", "AA", "AB", "AZ", "BA", "ZZ", "AAA"]);
});

test("比較兩個版本的活頁簿：改了的儲存格、新增與刪除的工作表", () => {
  const before = [
    sheet("測試案例", [
      ["案例", "結果"],
      ["登入", "未測"],
      ["登出", "未測"],
    ]),
    sheet("備註", [["王小明"]]),
    sheet("舊的", [["x"]]),
  ];
  const after = [
    sheet("測試案例", [
      ["案例", "結果"],
      ["登入", "通過"],
      ["登出"],
      ["", "", "新的"],
    ]),
    sheet("備註", [["王小明"]]),
    sheet("新的", []),
  ];
  assert.deepEqual(diffSheets(before, after), [
    {
      name: "測試案例",
      status: "changed",
      changes: [
        { cell: "B2", before: "未測", after: "通過" },
        { cell: "B3", before: "未測", after: "" },
        { cell: "C4", before: "", after: "新的" },
      ],
    },
    { name: "新的", status: "added", changes: [] },
    { name: "舊的", status: "removed", changes: [] },
  ]);
  assert.deepEqual(diffSheets(before, before), []);
});
