import assert from "node:assert/strict";
import { test } from "node:test";
import { nextZoom } from "./sheet-zoom.ts";

test("nextZoom：一級一級放大、縮小，到頭了不變，0 回到 100%", () => {
  assert.equal(nextZoom(100, 1), 110);
  assert.equal(nextZoom(100, -1), 90);
  assert.equal(nextZoom(200, 1), 200);
  assert.equal(nextZoom(50, -1), 50);
  assert.equal(nextZoom(150, 0), 100);
});
