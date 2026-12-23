import assert from "node:assert/strict";
import { test } from "node:test";
import { findWorkItemRefs, isRefLabel, kindBefore } from "./work-item-refs.ts";

const ids = (text: string) => findWorkItemRefs(text).map((r) => r.id);

test("找出「#編號」：表格、留言裡的寫法", () => {
  assert.deepEqual(ids("#1940122"), [1940122]);
  assert.deepEqual(ids("Story #1895964 / Task #1895969（New）：update"), [1895964, 1895969]);
  assert.deepEqual(ids("見 #123、#4567。"), [123, 4567]);
  const [ref] = findWorkItemRefs("Task #1895969（New）");
  assert.deepEqual(ref, { index: 5, length: 8, id: 1895969 });
});

test("不是工作項目的「#」：條列編號、網址、字元參照、接在文字後面", () => {
  assert.deepEqual(ids("第 #1 點、#12 號"), [], "兩位數以下常是條列的編號");
  assert.deepEqual(ids("https://ado.test/page#1234"), [], "網址裡的錨點");
  assert.deepEqual(ids("&#1234;"), [], "HTML 字元參照");
  assert.deepEqual(ids("abc#1234 ##1234 C:\\#1234"), []);
  assert.deepEqual(ids("#123abc #1234_5"), [], "後面接著字母、數字");
  assert.deepEqual(ids("#1234567890"), [], "超過九位數");
});

test("前面已經寫了類型：算出要拿掉的長度", () => {
  assert.equal(kindBefore("請看 Task ", "Task"), 5);
  assert.equal(kindBefore("Story ", "User Story"), 6);
  assert.equal(kindBefore("User Story ", "User Story"), 11);
  assert.equal(kindBefore("subtask ", "Task"), 0);
  assert.equal(kindBefore("和 ", "Task"), 0);
});

test("連結文字是編號或「類型 編號: 標題」才算，自己取的名字不算", () => {
  for (const s of ["#4302", "4302", "Task 4302", "Task 4302: 設定白名單", "User Story 4302：標題"]) assert.equal(isRefLabel(s, 4302), true, s);
  for (const s of ["白名單的工作", "Task 43021: 標題", "看 #4302 這項"]) assert.equal(isRefLabel(s, 4302), false, s);
});
