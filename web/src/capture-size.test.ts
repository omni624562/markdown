import assert from "node:assert/strict";
import { test } from "node:test";
import { screenScale } from "./ui/capture-size.ts";

test("螢幕的縮放比例：扣掉介面大小；不到 100% 時不放大", () => {
  assert.equal(screenScale(1.5, 1), 1.5);
  assert.equal(screenScale(1.5 * 1.1, 1.1), 1.5);
  assert.equal(screenScale(1, 1), 1);
  assert.equal(screenScale(0.9, 0.9), 1);
  assert.equal(screenScale(0.8, 1), 1);
  assert.equal(screenScale(2, 0), 2);
});
