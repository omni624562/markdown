/** 預覽裡選的文字對回原文（app/preview-selection.ts 的 sourceRange）。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { sourceRange } from "./preview-selection.ts";

const DOC = "# 會議紀錄\n\n王小明負責準備資料。\n李大同**明天**交報告。\n\n- 第一項\n- 第二項";
const slice = (r: { from: number; to: number }) => DOC.slice(r.from, r.to);

test("段落裡找得到選取的文字：只選那幾個字", () => {
  assert.equal(slice(sourceRange(DOC, 3, 4, "準備資料")), "準備資料");
  // 前後的空白不算。
  assert.equal(slice(sourceRange(DOC, 3, 4, "  王小明\n")), "王小明");
});

test("中間有 Markdown 語法（粗體）找不到：選那幾行整段", () => {
  assert.equal(slice(sourceRange(DOC, 3, 4, "李大同明天交報告")), "王小明負責準備資料。\n李大同**明天**交報告。");
});

test("跨好幾個區塊、行號超出範圍時不會出錯", () => {
  assert.equal(slice(sourceRange(DOC, 6, 7, "第一項\n第二項")), "- 第一項\n- 第二項");
  assert.equal(slice(sourceRange(DOC, 7, 99, "不存在")), "- 第二項");
});
