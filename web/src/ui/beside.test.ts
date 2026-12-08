import assert from "node:assert/strict";
import { test } from "node:test";
import { placeBeside } from "./beside.ts";

const view = { width: 1000, height: 600 };
const size = { width: 340, height: 220 };

test("放在按鈕右邊，箭頭對著按鈕的中間", () => {
  assert.deepEqual(placeBeside({ top: 200, right: 50, height: 40 }, size, view), { left: 60, top: 192, arrow: 28 });
});

test("下面放不下就往上移，箭頭還是對著按鈕；右邊放不下就往左移", () => {
  const at = placeBeside({ top: 540, right: 50, height: 40 }, size, view);
  assert.equal(at.top, 372);
  assert.equal(at.arrow, 188);
  assert.equal(placeBeside({ top: 100, right: 900, height: 40 }, size, view).left, 652);
});
