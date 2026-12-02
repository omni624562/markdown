import assert from "node:assert/strict";
import { test } from "node:test";
import { parseWorkItemDraft, WORK_ITEM_TITLE_MAX } from "./workitem-draft.ts";

test("照格式的回答：第一行 # 是標題，其餘是描述", () => {
  const d = parseWorkItemDraft("# 備份排程改到凌晨\n\n## 背景\n\n- 白天備份會拖慢 NAS\n\n## 驗收條件\n\n- 凌晨兩點開始\n");
  assert.equal(d.title, "備份排程改到凌晨");
  assert.equal(d.description, "## 背景\n\n- 白天備份會拖慢 NAS\n\n## 驗收條件\n\n- 凌晨兩點開始");
});

test("標題前後的空白行、CRLF、結尾的 #、粗體、「標題：」都處理掉", () => {
  assert.deepEqual(parseWorkItemDraft("\n\n# 標題：**調整備份排程**\r\n\r\n內容\r\n"), { title: "調整備份排程", description: "內容" });
  assert.equal(parseWorkItemDraft("# **調整備份排程** #\n\n內容").title, "調整備份排程");
  assert.equal(parseWorkItemDraft("# Title: Move the backup\n\nBody").title, "Move the backup");
  assert.equal(parseWorkItemDraft("#   前面多幾個空白\n內容").title, "前面多幾個空白");
});

test("整份包在程式碼框裡：拿掉外框再拆", () => {
  assert.deepEqual(parseWorkItemDraft("```markdown\n# 調整備份排程\n\n- 改到凌晨\n```"), { title: "調整備份排程", description: "- 改到凌晨" });
  assert.deepEqual(parseWorkItemDraft("```\n# 調整備份排程\n\n- 改到凌晨\n```\n"), { title: "調整備份排程", description: "- 改到凌晨" });
});

test("只有標題：描述是空的", () => {
  assert.deepEqual(parseWorkItemDraft("# 調整備份排程"), { title: "調整備份排程", description: "" });
});

test("沒照格式：整段當描述，標題留空", () => {
  // 前面有一句說明。
  const chatty = "好的，以下是草稿：\n\n# 調整備份排程\n\n- 改到凌晨";
  assert.deepEqual(parseWorkItemDraft(chatty), { title: "", description: chatty });
  // 用了第二層標題、純文字、清單。
  assert.deepEqual(parseWorkItemDraft("## 調整備份排程\n\n內容"), { title: "", description: "## 調整備份排程\n\n內容" });
  assert.deepEqual(parseWorkItemDraft("把備份改到凌晨。"), { title: "", description: "把備份改到凌晨。" });
  assert.deepEqual(parseWorkItemDraft("- 第一件\n- 第二件"), { title: "", description: "- 第一件\n- 第二件" });
  // 「#標籤」不是標題；只有 # 沒有字也不是。
  assert.equal(parseWorkItemDraft("#備份 要改到凌晨").title, "");
  assert.deepEqual(parseWorkItemDraft("# \n內容"), { title: "", description: "# \n內容" });
  assert.deepEqual(parseWorkItemDraft("  \n"), { title: "", description: "" });
});

test("好幾個 # 標題：第一個是標題，後面的留在描述裡（這一版只整理成一個工作項目）", () => {
  const d = parseWorkItemDraft("# 第一件事\n\n內容一\n\n# 第二件事\n\n內容二");
  assert.equal(d.title, "第一件事");
  assert.equal(d.description, "內容一\n\n# 第二件事\n\n內容二");
});

test("標題太長：截到表單的上限", () => {
  assert.equal(parseWorkItemDraft(`# ${"長".repeat(300)}\n\n內容`).title.length, WORK_ITEM_TITLE_MAX);
});
