import assert from "node:assert/strict";
import { test } from "node:test";
import { appendLine, focusDuration, focusLogLine, parseFocus } from "./focus-text.ts";

test("經過的時間", () => {
  assert.equal(focusDuration(20_000), "不到 1 分");
  assert.equal(focusDuration(25 * 60000 + 5000), "25 分");
  assert.equal(focusDuration(60 * 60000), "1 小時");
  assert.equal(focusDuration(75 * 60000), "1 小時 15 分");
});

test("寫進每日筆記的一行：時間、連結、經過多久", () => {
  const start = new Date(2026, 11, 14, 9, 5).getTime();
  const end = new Date(2026, 11, 14, 10, 20).getTime();
  const f = { id: 123, kind: "Task", title: "整理 [產品] 文件", webUrl: "https://ado.test/tfs/_workitems/edit/123", start };
  assert.equal(focusLogLine(f, end), "- 09:05–10:20 專注 [Task 123 整理 \\[產品\\] 文件](https://ado.test/tfs/_workitems/edit/123)（1 小時 15 分）");
  assert.equal(focusLogLine({ ...f, webUrl: "", kind: "" }, end), "- 09:05–10:20 專注 123 整理 \\[產品\\] 文件（1 小時 15 分）");
});

test("讀回存起來的狀態", () => {
  assert.equal(parseFocus(null), null);
  assert.equal(parseFocus("壞掉"), null);
  assert.equal(parseFocus('{"id":"1"}'), null);
  assert.deepEqual(parseFocus('{"id":1,"title":"甲","start":5}'), { id: 1, kind: "", title: "甲", webUrl: "", start: 5 });
});

test("加到文件最後面", () => {
  assert.deepEqual(appendLine("", "- 甲"), { at: 0, insert: "- 甲\n" });
  assert.deepEqual(appendLine("# 標題\n", "- 甲"), { at: 5, insert: "- 甲\n" });
  assert.deepEqual(appendLine("# 標題", "- 甲"), { at: 4, insert: "\n- 甲\n" });
});
