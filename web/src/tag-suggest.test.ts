import assert from "node:assert/strict";
import { test } from "node:test";
import {
  insertTag,
  mergeTags,
  suggestTags,
  tagToken,
  typedTags,
} from "./tag-suggest.ts";

test("游標所在的那一段是正在打的標籤", () => {
  assert.deepEqual(tagToken("效能, 前", 5), { start: 3, end: 5, query: "前" });
  assert.deepEqual(tagToken("", 0), { start: 0, end: 0, query: "" });
  assert.deepEqual(tagToken("效能，前端；UAT", 1), {
    start: 0,
    end: 2,
    query: "效能",
  });
  assert.deepEqual(tagToken("a、b", 3), { start: 2, end: 3, query: "b" });
});

test("已經填了的標籤不算正在打的那一段", () => {
  const text = "效能, UAT, 前";
  assert.deepEqual(
    [...typedTags(text, tagToken(text, text.length))],
    ["效能", "uat"],
  );
});

test("建議：開頭符合的排前面，已經填了的不列，打完的不列", () => {
  const all = ["Accessibility", "前端", "後端", "前端效能", "UAT", "登入"];
  assert.deepEqual(suggestTags(all, "前", new Set()), ["前端", "前端效能"]);
  assert.deepEqual(suggestTags(all, "端", new Set()), [
    "前端",
    "後端",
    "前端效能",
  ]);
  assert.deepEqual(suggestTags(all, "", new Set(["uat", "前端"])), [
    "Accessibility",
    "後端",
    "前端效能",
    "登入",
  ]);
  assert.deepEqual(suggestTags(all, "uat", new Set()), [], "已經打完了");
  assert.deepEqual(suggestTags(all, "x", new Set()), []);
  assert.equal(suggestTags(all, "", new Set(), 2).length, 2);
});

test("選了標籤：換掉那一段，後面接逗號", () => {
  assert.deepEqual(insertTag("效能, 前", tagToken("效能, 前", 5), "前端"), {
    text: "效能, 前端, ",
    caret: 8,
  });
  assert.deepEqual(insertTag("", tagToken("", 0), "UAT"), {
    text: "UAT, ",
    caret: 5,
  });
  // 在中間改：後面的標籤留著。
  const text = "前, 登入";
  assert.deepEqual(insertTag(text, tagToken(text, 1), "前端"), {
    text: "前端, 登入",
    caret: 4,
  });
});

test("合併清單：不分大小寫去掉重複", () => {
  assert.deepEqual(mergeTags(["UAT", "前端"], ["uat", "後端", " "]), [
    "UAT",
    "前端",
    "後端",
  ]);
  assert.deepEqual(mergeTags(["前端", "accessibility", "UAT"]), [
    "accessibility",
    "UAT",
    "前端",
  ]);
  assert.equal(mergeTags(["前端"], ["前端 "]).length, 1);
});
