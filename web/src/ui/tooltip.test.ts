import assert from "node:assert/strict";
import { test } from "node:test";
import { place, repeatsVisible, splitField } from "./tooltip.ts";

const rect = (left: number, top: number, width: number, height: number) => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON() {} }) as DOMRect;
const view = { width: 800, height: 600 };

test("放在元素下方、置中", () => {
  assert.deepEqual(place(rect(380, 100, 40, 20), { width: 100, height: 30 }, view), { left: 350, top: 126 });
});

test("下面放不下就放上方；左右不超出視窗", () => {
  assert.deepEqual(place(rect(380, 570, 40, 20), { width: 100, height: 30 }, view), { left: 350, top: 534 });
  assert.equal(place(rect(0, 100, 20, 20), { width: 200, height: 30 }, view).left, 8);
  assert.equal(place(rect(790, 100, 10, 20), { width: 200, height: 30 }, view).left, 592);
  // 卡片和多行的提示：左邊和元素對齊，右邊放不下時往左移。
  assert.equal(place(rect(380, 100, 40, 20), { width: 300, height: 30 }, view, "start").left, 380);
  assert.equal(place(rect(700, 100, 40, 20), { width: 300, height: 30 }, view, "start").left, 492);
});

test("卡片的欄位：第一個冒號前是欄位", () => {
  assert.deepEqual(splitField("專案：產品"), ["專案", "產品"]);
  assert.deepEqual(splitField("Sprint：本週的 Sprint（每週自動換）"), ["Sprint", "本週的 Sprint（每週自動換）"]);
  assert.deepEqual(splitField("People: Assigned to me"), ["People", "Assigned to me"]);
  assert.deepEqual(splitField("沒有冒號"), ["", "沒有冒號"]);
});

test("提示大半是看得到的字時不顯示", () => {
  assert.equal(repeatsVisible("#7：修好登入頁", "Bug 7 ・ 王小明 修好 登入頁 Closed"), true);
  assert.equal(repeatsVisible("專案：產品", "產品"), true);
  assert.equal(repeatsVisible("類型", "所有類型"), true);
  assert.equal(repeatsVisible("全部標示為看過", "全部標示為看過"), true);
  assert.equal(repeatsVisible("改名（F2）", "改名"), false);
  assert.equal(repeatsVisible("新增工作項目", ""), false);
  assert.equal(repeatsVisible("同步\n拉下來再推上去", "同步"), false);
  // 通知清單裡被截掉的標題、歷史清單「和…的版本比較」。
  assert.equal(repeatsVisible("修好登入頁、註冊頁與忘記密碼頁的版面", "修好登入頁、註冊頁與…Task 8・新指派給你"), true);
  assert.equal(repeatsVisible("和 2026年11月19日 上午9:28 的版本比較", "2026年11月19日 上午9:28（19 天前）存檔"), true);
});
