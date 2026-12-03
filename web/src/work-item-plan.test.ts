import assert from "node:assert/strict";
import { test } from "node:test";
import { estimateUsed, hoursFull, hoursShort, planEntries } from "./work-item-plan.ts";

test("工時最多兩位小數，去掉多餘的 0", () => {
  assert.equal(hoursShort(1.560278), "1.56");
  assert.equal(hoursShort(4), "4");
  assert.equal(hoursShort(4.0), "4");
  assert.equal(hoursShort(2.5), "2.5");
  assert.equal(hoursShort(2.25), "2.25");
  assert.equal(hoursShort(0.005), "0.01");
  assert.equal(hoursShort(0.004), "0");
  assert.equal(hoursShort(-0.001), "0");
  assert.equal(hoursShort(0), "0");
  assert.equal(hoursShort(1.999), "2");
  assert.equal(hoursShort(12345.678), "12345.68");
  assert.equal(hoursShort(0.1 + 0.2), "0.3");
});

test("完整的數字：伺服器給幾位就幾位，不用科學記號", () => {
  assert.equal(hoursFull(1.560278), "1.560278");
  assert.equal(hoursFull(4), "4");
  assert.equal(hoursFull(98765.4321987), "98765.4321987");
  assert.equal(hoursFull(-0), "0");
  assert.equal(hoursFull(0.0000001), "0");
  assert.equal(hoursFull(1e21), "1000000000000000000000");
});

test("只列出有值的欄位，順序固定；0 小時也算有填", () => {
  assert.deepEqual(
    planEntries({ activity: "Development", originalEstimate: 4, completed: 1.560278, remaining: 0, integrationBuild: "20261203.4" }),
    [
      { key: "activity", text: "Development" },
      { key: "originalEstimate", hours: 4 },
      { key: "completed", hours: 1.560278 },
      { key: "remaining", hours: 0 },
      { key: "integrationBuild", text: "20261203.4" },
    ],
  );
  assert.deepEqual(planEntries({ completed: 2 }), [{ key: "completed", hours: 2 }]);
  assert.deepEqual(planEntries({ activity: "  Design \n Review " }), [{ key: "activity", text: "Design Review" }]);
});

test("沒有填、空白、不是數字的都不列出", () => {
  assert.deepEqual(planEntries({}), []);
  assert.deepEqual(planEntries({ activity: null, originalEstimate: null, completed: null, remaining: null, integrationBuild: null }), []);
  assert.deepEqual(planEntries({ activity: "  ", integrationBuild: "", originalEstimate: Number.NaN, completed: Number.POSITIVE_INFINITY }), []);
  // 舊的離線副本可能存了別的型別。
  assert.deepEqual(planEntries({ activity: 3, remaining: "4" } as never), []);
});

test("已完成佔原始估計的百分比", () => {
  assert.equal(estimateUsed({ originalEstimate: 4, completed: 1.560278 }), 39);
  assert.equal(estimateUsed({ originalEstimate: 4, completed: 6 }), 150);
  assert.equal(estimateUsed({ originalEstimate: 4, completed: 0 }), 0);
  assert.equal(estimateUsed({ originalEstimate: 0, completed: 1 }), null);
  assert.equal(estimateUsed({ originalEstimate: 4 }), null);
  assert.equal(estimateUsed({ completed: 4 }), null);
});
