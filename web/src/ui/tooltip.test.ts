import assert from "node:assert/strict";
import { test } from "node:test";
import { place } from "./tooltip.ts";

const rect = (left: number, top: number, width: number, height: number) => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON() {} }) as DOMRect;
const view = { width: 800, height: 600 };

test("放在元素下方、置中", () => {
  assert.deepEqual(place(rect(380, 100, 40, 20), { width: 100, height: 30 }, view), { left: 350, top: 126 });
});

test("下面放不下就放上方；左右不超出視窗", () => {
  assert.deepEqual(place(rect(380, 570, 40, 20), { width: 100, height: 30 }, view), { left: 350, top: 534 });
  assert.equal(place(rect(0, 100, 20, 20), { width: 200, height: 30 }, view).left, 8);
  assert.equal(place(rect(790, 100, 10, 20), { width: 200, height: 30 }, view).left, 592);
});
