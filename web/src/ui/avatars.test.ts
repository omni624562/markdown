import assert from "node:assert/strict";
import { test } from "node:test";
import { hashOf, noteImage } from "./avatars.ts";

test("一樣的圖雜湊一樣，不一樣的圖不一樣", () => {
  assert.equal(hashOf("data:image/png;base64,AAAA"), hashOf("data:image/png;base64,AAAA"));
  assert.notEqual(hashOf("data:image/png;base64,AAAA"), hashOf("data:image/png;base64,AAAB"));
});

test("兩個人用同一張圖：當作預設圖（沒有照片）", () => {
  const blank = "data:image/png;base64,ZGVmYXVsdA==";
  assert.equal(noteImage("https://ado.test/a", blank), false);
  // 同一個人再讀一次還不算。
  assert.equal(noteImage("https://ado.test/a", blank), false);
  assert.equal(noteImage("https://ado.test/b", blank), true);
  // 之後第三個人一看就知道。
  assert.equal(noteImage("https://ado.test/c", blank), true);
});

test("各自上傳的照片不是預設圖", () => {
  assert.equal(noteImage("https://ado.test/x", "data:image/jpeg;base64,eA=="), false);
  assert.equal(noteImage("https://ado.test/y", "data:image/jpeg;base64,eQ=="), false);
});
