import assert from "node:assert/strict";
import { test } from "node:test";
import { KEEP_LIMIT, splitTitle } from "./title-wrap.ts";

const kept = (title: string, limit?: number) =>
  splitTitle(title, limit)
    .filter((p) => p.keep)
    .map((p) => p.text);
const joined = (title: string) =>
  splitTitle(title)
    .map((p) => p.text)
    .join("");

test("沒有括號：整個標題是一個一般的片段", () => {
  assert.deepEqual(splitTitle("修正登入頁的錯誤訊息"), [{ text: "修正登入頁的錯誤訊息", keep: false }]);
  assert.deepEqual(splitTitle(""), [{ text: "", keep: false }]);
});

test("短的括號內容連同括號是一個不換行的片段", () => {
  assert.deepEqual(splitTitle("部署單 MID-LX-01 【小明 Agent】 Gen AI Chatbot"), [
    { text: "部署單 MID-LX-01 ", keep: false },
    { text: "【小明 Agent】", keep: true },
    { text: " Gen AI Chatbot", keep: false },
  ]);
});

test("各種括號都算，一個標題可以有好幾個", () => {
  const title = "【甲】［乙］[丙]（丁）(戊)《己》「庚」『辛』";
  assert.deepEqual(kept(title), ["【甲】", "［乙］", "[丙]", "（丁）", "(戊)", "《己》", "「庚」", "『辛』"]);
  assert.deepEqual(kept("12/04 部署單 【小明 Agent】 Chatbot agent(業務平台) Phase2"), ["【小明 Agent】", "(業務平台)"]);
});

test("開頭、結尾的括號", () => {
  assert.deepEqual(splitTitle("[草稿] 登入流程（第二版）"), [
    { text: "[草稿]", keep: true },
    { text: " 登入流程", keep: false },
    { text: "（第二版）", keep: true },
  ]);
  assert.deepEqual(splitTitle("【公告】"), [{ text: "【公告】", keep: true }]);
});

test("超過上限的括號照舊可以換行；剛好在上限的還算", () => {
  const at = "字".repeat(KEEP_LIMIT);
  assert.deepEqual(kept(`前（${at}）後`), [`（${at}）`]);
  assert.deepEqual(splitTitle(`前（${at}字）後`), [{ text: `前（${at}字）後`, keep: false }]);
  assert.deepEqual(kept("前(一二三)後", 2), []);
  assert.deepEqual(kept("前(一二)後", 2), ["(一二)"]);
});

test("長度照字數算，不是 UTF-16 的單位", () => {
  const emoji = "😀".repeat(KEEP_LIMIT);
  assert.deepEqual(kept(`（${emoji}）`), [`（${emoji}）`]);
});

test("不成對的括號照原樣", () => {
  for (const title of ["價格 (未稅", "未稅) 價格", "【小明 Agent) 測試", "a ] b [ c", "（）空的"]) {
    assert.deepEqual(splitTitle(title), [{ text: title, keep: false }], title);
  }
});

test("巢狀：外層不處理，只有最裡面那一對不切開", () => {
  assert.deepEqual(splitTitle("（外層【內層】外層）"), [
    { text: "（外層", keep: false },
    { text: "【內層】", keep: true },
    { text: "外層）", keep: false },
  ]);
  assert.deepEqual(kept("((甲))"), ["(甲)"]);
});

test("緊接在右括號後面的標點跟著括號，不會自己掉到下一行", () => {
  assert.deepEqual(splitTitle("登入（第二版）：錯誤訊息"), [
    { text: "登入", keep: false },
    { text: "（第二版）：", keep: true },
    { text: "錯誤訊息", keep: false },
  ]);
});

test("片段接起來等於原字串", () => {
  for (const title of ["", "【甲】", "a(b)c[d", "（外【內】外）", "x】【y】【", "😀(😀)😀", "  [a]  (b)  "]) assert.equal(joined(title), title);
});
