import assert from "node:assert/strict";
import { test } from "node:test";
import { needsProject, pickWikis, pickerOrder } from "./wiki-groups.ts";

const all = [
  { id: "a", name: "產品.wiki", project: "產品" },
  { id: "b", name: "Contoso.wiki", project: "Contoso" },
  { id: "c", name: "客服手冊", project: "Contoso" },
  { id: "d", name: "平台.wiki", project: "平台" },
];

test("照存下來的順序顯示；已經不在的拿掉、重複的只留一個", () => {
  assert.deepEqual(pickWikis(all, ["c", "已刪除", "a", "c"]), ["c", "a"]);
});

test("一個都沒有（第一次、勾的都被刪了）：顯示第一個", () => {
  assert.deepEqual(pickWikis(all, []), ["a"]);
  assert.deepEqual(pickWikis(all, ["已刪除"]), ["a"]);
  assert.deepEqual(pickWikis([], ["a"]), []);
});

test("要標出的頁面在沒勾的 Wiki：加在最後面；已經勾了就不重複", () => {
  assert.deepEqual(pickWikis(all, ["b"], "d"), ["b", "d"]);
  assert.deepEqual(pickWikis(all, ["b", "d"], "b"), ["b", "d"]);
  assert.deepEqual(pickWikis(all, [], "c"), ["c"], "沒勾任何 Wiki 時只顯示那一個");
  assert.deepEqual(pickWikis(all, ["b"], "已刪除"), ["b"]);
});

test("選單：勾著的排最上面（照顯示的順序），其他照原本的順序", () => {
  assert.deepEqual(
    pickerOrder(all, ["d", "b"]).map((w) => w.id),
    ["d", "b", "a", "c"],
  );
  assert.deepEqual(
    pickerOrder(all, []).map((w) => w.id),
    ["a", "b", "c", "d"],
  );
});

test("專案 Wiki 的名稱已經有專案，不用再寫", () => {
  assert.equal(needsProject(all[0]), false);
  assert.equal(needsProject({ name: "contoso.wiki", project: "Contoso" }), false, "不分大小寫");
  assert.equal(needsProject(all[2]), true);
});
