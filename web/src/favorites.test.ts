import assert from "node:assert/strict";
import { test } from "node:test";
import { parseFavorites } from "./favorites.ts";

test("存下來的清單壞掉就當沒有", () => {
  assert.deepEqual(parseFavorites('["a",1,"b"]'), ["a", "b"]);
  assert.deepEqual(parseFavorites("{壞掉"), []);
  assert.deepEqual(parseFavorites(null), []);
});
