import assert from "node:assert/strict";
import { test } from "node:test";
import { answerSection } from "./answer-section.ts";

const BOTH = `## 工作項目說明

### 背景
- 登入頁在窄螢幕跑版。

### 要做的事
- 調整版面
  - 按鈕換行

## 驗收條件
- 寬 360px 時按鈕不重疊。
- 王小明在手機上看過。`;

test("回答裡有說明和驗收條件：各取各的，不含欄位標題", () => {
  assert.deepEqual(answerSection(BOTH, "acceptanceCriteria"), { text: "- 寬 360px 時按鈕不重疊。\n- 王小明在手機上看過。", part: true });
  const desc = answerSection(BOTH, "description");
  assert.equal(desc.part, true);
  assert.equal(desc.text, "### 背景\n- 登入頁在窄螢幕跑版。\n\n### 要做的事\n- 調整版面\n  - 按鈕換行");
});

test("沒有「說明」標題：說明放驗收條件以外的部分", () => {
  const text = "### 要做的事\n- 調整版面\n\n**驗收條件：**\n- 按鈕不重疊";
  assert.deepEqual(answerSection(text, "description"), { text: "### 要做的事\n- 調整版面", part: true });
  assert.deepEqual(answerSection(text, "acceptanceCriteria"), { text: "- 按鈕不重疊", part: true });
});

test("找不到對應的標題、留言、程式碼區塊裡的 #：放整份", () => {
  const plain = "### 要做的事\n- 調整版面";
  assert.deepEqual(answerSection(plain, "acceptanceCriteria"), { text: plain, part: false });
  assert.deepEqual(answerSection(plain, "description"), { text: plain, part: false });
  assert.deepEqual(answerSection(BOTH, undefined), { text: BOTH, part: false });
  const code = "```\n# 驗收條件\n```\n- 一般內容";
  assert.deepEqual(answerSection(code, "acceptanceCriteria"), { text: code, part: false });
  assert.deepEqual(answerSection("### 重現步驟\n1. 打開\n\n### 驗收條件\n- 不再跑版", "reproSteps"), { text: "1. 打開", part: true });
});
