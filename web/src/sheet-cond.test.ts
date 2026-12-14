import { test } from "node:test";
import assert from "node:assert/strict";
import { type CellValue, type CondRule, conditionalStyles, listAt, parseArea, parseSqref } from "./sheet-cond.ts";

const cells = (grid: (string | number)[][]) => (r: number, c: number): CellValue => {
  const v = grid[r]?.[c];
  return typeof v === "number" ? { text: String(v), number: v } : { text: v ?? "" };
};
const rule = (r: Partial<CondRule>): CondRule => ({ type: "cellIs", priority: 1, formulas: [], ...r });
const red = { fill: "#FFC7CE", color: "#9C0006" };

test("parseArea、parseSqref：一般範圍、整欄、整列、好幾個範圍", () => {
  assert.deepEqual(parseArea("$B$2:$C$5", 100, 20), { top: 1, left: 1, bottom: 4, right: 2 });
  assert.deepEqual(parseArea("A1", 100, 20), { top: 0, left: 0, bottom: 0, right: 0 });
  assert.deepEqual(parseArea("C:C", 100, 20), { top: 0, left: 2, bottom: 99, right: 2 });
  assert.deepEqual(parseArea("2:3", 100, 20), { top: 1, left: 0, bottom: 2, right: 19 });
  assert.equal(parseArea("名稱", 100, 20), null);
  assert.equal(parseSqref("A1:A3 C1", 100, 20).length, 2);
});

test("儲存格的值：大於、介於、等於文字；空白的格子不算", () => {
  const value = cells([[5], [50], [""], ["完成"]]);
  const areas = [{ top: 0, left: 0, bottom: 3, right: 0 }];
  const big = conditionalStyles([{ areas, rules: [rule({ operator: "greaterThan", formulas: ["10"], format: red })] }], value, 4, 1);
  assert.deepEqual([...big.keys()], ["1,0", "3,0"]); // 文字比數字大（和 Excel 一樣）
  const between = conditionalStyles([{ areas, rules: [rule({ operator: "between", formulas: ["1", "10"], format: red })] }], value, 4, 1);
  assert.deepEqual([...between.keys()], ["0,0"]);
  const done = conditionalStyles([{ areas, rules: [rule({ operator: "equal", formulas: ['"完成"'], format: red })] }], value, 4, 1);
  assert.deepEqual([...done.keys()], ["3,0"]);
});

test("條件參照其他格子：絕對參照固定、相對參照跟著位移", () => {
  const value = cells([[3, 1], [1, 2], [9]]);
  const areas = [{ top: 0, left: 0, bottom: 1, right: 0 }];
  const abs = conditionalStyles([{ areas, rules: [rule({ operator: "greaterThan", formulas: ["$A$3"], format: red })] }], value, 3, 2);
  assert.equal(abs.size, 0);
  const rel = conditionalStyles([{ areas, rules: [rule({ operator: "greaterThan", formulas: ["B1"], format: red })] }], value, 3, 2);
  assert.deepEqual([...rel.keys()], ["0,0"]);
});

test("包含文字、重複的值、前幾名、高於平均", () => {
  const value = cells([["王小明"], ["李大同"], ["王小明"], ["陳美玲"]]);
  const areas = [{ top: 0, left: 0, bottom: 3, right: 0 }];
  const has = conditionalStyles([{ areas, rules: [rule({ type: "containsText", text: "王", format: red })] }], value, 4, 1);
  assert.deepEqual([...has.keys()], ["0,0", "2,0"]);
  const dup = conditionalStyles([{ areas, rules: [rule({ type: "duplicateValues", format: red })] }], value, 4, 1);
  assert.deepEqual([...dup.keys()], ["0,0", "2,0"]);
  const nums = cells([[10], [40], [20], [30]]);
  const top = conditionalStyles([{ areas, rules: [rule({ type: "top10", rank: 2, format: red })] }], nums, 4, 1);
  assert.deepEqual([...top.keys()], ["1,0", "3,0"]);
  const bottom = conditionalStyles([{ areas, rules: [rule({ type: "top10", rank: 25, percent: true, bottom: true, format: red })] }], nums, 4, 1);
  assert.deepEqual([...bottom.keys()], ["0,0"]);
  const above = conditionalStyles([{ areas, rules: [rule({ type: "aboveAverage", format: red })] }], nums, 4, 1);
  assert.deepEqual([...above.keys()], ["1,0", "3,0"]);
});

test("色階與資料橫條：照最小值、最大值內插", () => {
  const value = cells([[0], [50], [100]]);
  const areas = [{ top: 0, left: 0, bottom: 2, right: 0 }];
  const scale = conditionalStyles([{ areas, rules: [rule({ type: "colorScale", scale: { points: [{ type: "min" }, { type: "max" }], colors: ["#FFFFFF", "#000000"] } })] }], value, 3, 1);
  assert.equal(scale.get("0,0")?.fill, "#FFFFFF");
  assert.equal(scale.get("1,0")?.fill, "#808080");
  assert.equal(scale.get("2,0")?.fill, "#000000");
  const bar = conditionalStyles([{ areas, rules: [rule({ type: "dataBar", bar: { points: [{ type: "min" }, { type: "max" }], color: "#638EC6" } })] }], value, 3, 1);
  assert.deepEqual([0, 1, 2].map((r) => bar.get(`${r},0`)?.bar?.width), [10, 50, 90]);
});

test("優先順序：先套優先的規則，stopIfTrue 之後的規則不再套", () => {
  const value = cells([[5]]);
  const areas = [{ top: 0, left: 0, bottom: 0, right: 0 }];
  const out = conditionalStyles(
    [
      { areas, rules: [rule({ priority: 2, operator: "greaterThan", formulas: ["0"], format: { fill: "#00FF00", bold: true } })] },
      { areas, rules: [rule({ priority: 1, operator: "greaterThan", formulas: ["1"], format: { fill: "#FF0000" } })] },
    ],
    value,
    1,
    1,
  );
  assert.deepEqual(out.get("0,0"), { fill: "#FF0000", bold: true });
  const stop = conditionalStyles(
    [{ areas, rules: [rule({ priority: 1, stopIfTrue: true, operator: "greaterThan", formulas: ["1"], format: { fill: "#FF0000" } }), rule({ priority: 2, operator: "greaterThan", formulas: ["0"], format: { bold: true } })] }],
    value,
    1,
    1,
  );
  assert.deepEqual(stop.get("0,0"), { fill: "#FF0000" });
});

test("listAt：找出格子所在的下拉清單", () => {
  const lists = [{ areas: [{ top: 1, left: 2, bottom: 9, right: 2 }], values: ["甲", "乙"], strict: true }];
  assert.equal(listAt(lists, 3, 2)?.values[1], "乙");
  assert.equal(listAt(lists, 0, 2), undefined);
  assert.equal(listAt(undefined, 3, 2), undefined);
});
