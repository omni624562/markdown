// i18n-ignore-file（比對用的詞）
import assert from "node:assert/strict";
import { test } from "node:test";
import { searchWords } from "./search-words.ts";

test("同義詞：查詢裡的詞換成同一組的其他說法", () => {
  assert.deepEqual(searchWords(""), []);
  assert.deepEqual(searchWords("行號"), ["行號"]);
  assert.ok(searchWords("自動儲存").includes("自動存檔"));
  assert.ok(searchWords("主題").includes("配色"));
  assert.ok(searchWords("Dark").includes("深色"));
  assert.ok(searchWords("font").includes("字型"));
});
