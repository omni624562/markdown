import assert from "node:assert/strict";
import { test } from "node:test";
import { mentionedItemIds } from "./assistant-items.ts";

test("問題裡的工作項目編號", () => {
  assert.deepEqual(mentionedItemIds("1234567 這張單子要做什麼？"), [1234567]);
  assert.deepEqual(mentionedItemIds("比較 #42 和 Task 108"), [42, 108]);
  assert.deepEqual(mentionedItemIds("單號：3456 跟 bug 77 有關嗎"), [3456, 77]);
  assert.deepEqual(mentionedItemIds("看 https://ado.test/c/產品/_workitems/edit/9001 這張"), [9001]);
  assert.deepEqual(mentionedItemIds("#5 #5 #5"), [5]);
});

test("不是工作項目編號的數字不算", () => {
  assert.deepEqual(mentionedItemIds("2026 年 12 月 16 日要交 3 份"), []);
  assert.deepEqual(mentionedItemIds("版本 1.218.3、電話 02-12345678、金額 12,345"), []);
  assert.deepEqual(mentionedItemIds("顏色 &#12345; 和 v12345"), []);
});

test("最多讀幾張", () => {
  assert.deepEqual(mentionedItemIds("#1 #2 #3 #4 #5 #6 #7"), [1, 2, 3, 4, 5]);
});
