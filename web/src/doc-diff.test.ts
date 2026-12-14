import assert from "node:assert/strict";
import { test } from "node:test";
import { changedSpan, diffParagraphs } from "./doc-diff.ts";

test("Word 比較：改了、新增、刪除的段落（空的段落不算），位置是第幾段", () => {
  const before = ["系統設計書", "", "第一章 說明", "交易成功時回傳 0000。", "舊的備註", "結尾"];
  const after = ["系統設計書", "第一章 說明", "新的一段", "交易完成時回傳 0000。", "結尾", ""];
  assert.deepEqual(diffParagraphs(before, after), [
    { kind: "added", at: 3, before: "", after: "新的一段" },
    { kind: "changed", at: 4, before: "交易成功時回傳 0000。", after: "交易完成時回傳 0000。" },
    { kind: "removed", at: 4, before: "舊的備註", after: "" },
  ]);
  assert.deepEqual(diffParagraphs(["一樣"], ["一樣", ""]), []);
});

test("Word 比較：改過的段落標出中間改掉的那一段", () => {
  assert.deepEqual(changedSpan("交易成功時回傳 0000。", "交易完成時回傳 0000。"), { head: "交易", before: "成功", after: "完成", tail: "時回傳 0000。" });
  assert.deepEqual(changedSpan("abc", "abXc"), { head: "ab", before: "", after: "X", tail: "c" });
});
