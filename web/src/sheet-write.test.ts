import { test } from "node:test";
import assert from "node:assert/strict";
import { cellValue, displayText, parseClipboardTable } from "./sheet-write.ts";

test("輸入的文字照 Excel 的規則換成數字、百分比、TRUE／FALSE，其他是文字", () => {
  assert.deepEqual(cellValue(""), { kind: "empty" });
  assert.deepEqual(cellValue("   "), { kind: "empty" });
  assert.deepEqual(cellValue("42"), { kind: "number", v: "42" });
  assert.deepEqual(cellValue("-3.5"), { kind: "number", v: "-3.5" });
  assert.deepEqual(cellValue("1,234.5"), { kind: "number", v: "1234.5" });
  assert.deepEqual(cellValue("12%"), { kind: "number", v: "0.12" });
  assert.deepEqual(cellValue("true"), { kind: "bool", v: true });
  assert.deepEqual(cellValue("FALSE"), { kind: "bool", v: false });
  assert.deepEqual(cellValue("產品 A"), { kind: "text", v: "產品 A" });
  assert.deepEqual(cellValue("1,2"), { kind: "text", v: "1,2" });
  assert.deepEqual(cellValue("."), { kind: "text", v: "." });
  // 文字格式（@）的格子：數字也存成文字。
  assert.deepEqual(cellValue("007", { date: false, code: "@" }), { kind: "text", v: "007" });
});

test("日期格式的格子：日期換成 Excel 的序號；不是日期格式的格子日期是文字", () => {
  assert.deepEqual(cellValue("2026/12/13", { date: true, code: "yyyy/m/d" }), { kind: "number", v: "46369" });
  assert.deepEqual(cellValue("2026-12-13 12:00", { date: true, code: "yyyy-mm-dd hh:mm" }), { kind: "number", v: "46369.5" });
  assert.deepEqual(cellValue("2026/2/30", { date: true, code: "yyyy/m/d" }), { kind: "text", v: "2026/2/30" });
  assert.deepEqual(cellValue("2026/12/13"), { kind: "text", v: "2026/12/13" });
});

test("顯示照格子的數字格式", () => {
  assert.deepEqual(displayText("1234.5", { date: false, code: "#,##0.00" }), { text: "1,234.50", number: true });
  assert.deepEqual(displayText("2026/12/13", { date: true, code: "yyyy/m/d" }), { text: "2026/12/13", number: true });
  assert.deepEqual(displayText("說明"), { text: "說明", number: false });
  assert.deepEqual(displayText(""), { text: "", number: false });
});

test("從 Excel 複製的表格：Tab 分隔欄、換行分隔列；引號括起來的格子可以有換行、Tab 與引號", () => {
  assert.deepEqual(parseClipboardTable("王小明\t通過\r\n李大同\t失敗\r\n"), [
    ["王小明", "通過"],
    ["李大同", "失敗"],
  ]);
  assert.deepEqual(parseClipboardTable("一格"), [["一格"]]);
  assert.deepEqual(parseClipboardTable(""), []);
  assert.deepEqual(parseClipboardTable("a\t\tc\n\tb\t"), [
    ["a", "", "c"],
    ["", "b", ""],
  ]);
  assert.deepEqual(parseClipboardTable('"第一行\n第二行"\t"有""引號"""\t"a\tb"\r\n'), [["第一行\n第二行", '有"引號"', "a\tb"]]);
  // 開頭是引號但沒有成對：照原樣。
  assert.deepEqual(parseClipboardTable('"沒關\t好'), [['"沒關', "好"]]);
  assert.deepEqual(parseClipboardTable('5" 螢幕\t2'), [['5" 螢幕', "2"]]);
});
