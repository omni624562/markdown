import assert from "node:assert/strict";
import { test } from "node:test";
import { cellRef, columnName, columnPixels, excelDate, isDateFormat, linkLocation, plainNumber } from "./office-read.ts";

test("cellRef：儲存格位置換成列、欄（從 0 開始）", () => {
  assert.deepEqual(cellRef("A1"), { row: 0, col: 0 });
  assert.deepEqual(cellRef("B12"), { row: 11, col: 1 });
  assert.deepEqual(cellRef("AA3"), { row: 2, col: 26 });
  assert.equal(cellRef("1A"), null);
});

test("isDateFormat：日期、時間格式；數字、百分比、引號裡的字不算", () => {
  assert.ok(isDateFormat("yyyy/mm/dd"));
  assert.ok(isDateFormat("[$-404]e/m/d"));
  assert.ok(isDateFormat("hh:mm"));
  assert.ok(!isDateFormat("#,##0.00"));
  assert.ok(!isDateFormat("0%"));
  assert.ok(!isDateFormat('0.0"days"'));
});

test("excelDate：日期序號換成日期（有時間時加上時分）", () => {
  assert.equal(excelDate(46224), "2026/07/21");
  assert.equal(excelDate(46224.5), "2026/07/21 12:00");
  assert.equal(excelDate(0.75), "18:00");
});

test("plainNumber：去掉浮點數尾巴，其他照原樣", () => {
  assert.equal(plainNumber("0.30000000000000004"), "0.3");
  assert.equal(plainNumber("1234.5"), "1234.5");
  assert.equal(plainNumber("abc"), "abc");
});

test("欄的字母和 Excel 一樣", () => {
  assert.deepEqual([0, 1, 25, 26, 27, 51, 52, 701, 702].map(columnName), ["A", "B", "Z", "AA", "AB", "AZ", "BA", "ZZ", "AAA"]);
});

test("欄寬換成像素：和 Excel 用預設字型時一樣", () => {
  assert.equal(columnPixels(8.43), 64);
  assert.equal(columnPixels(0), 5);
  assert.equal(columnPixels(30), 215);
});

test("linkLocation：超連結指到活頁簿裡的位置", () => {
  assert.deepEqual(linkLocation("摘要!B3"), { sheet: "摘要", cell: { row: 2, col: 1 } });
  assert.deepEqual(linkLocation("'王小明的 清單'!$A$1"), { sheet: "王小明的 清單", cell: { row: 0, col: 0 } });
  assert.deepEqual(linkLocation("'李大同''s'!C2:D4"), { sheet: "李大同's", cell: { row: 1, col: 2 } });
  assert.deepEqual(linkLocation("C3"), { sheet: undefined, cell: { row: 2, col: 2 } });
  assert.equal(linkLocation("名稱定義"), null);
});
