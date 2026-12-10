import assert from "node:assert/strict";
import { test } from "node:test";
import { teamsIcon } from "./teams-icon.ts";

test("先看原因：核准 👌、退回 🫷（關閉了也是 🫷）", () => {
  assert.equal(teamsIcon("Deploying", "Approved"), "👌");
  assert.equal(teamsIcon("New", "Rejected"), "🫷");
  assert.equal(teamsIcon("Closed", "Rejected"), "🫷");
});

test("再看狀態名稱：等待、部署、測試、卡住", () => {
  assert.equal(teamsIcon("Approving", "Submitted"), "⏳");
  assert.equal(teamsIcon("Deploying"), "🚀");
  assert.equal(teamsIcon("Testing"), "🧪");
  assert.equal(teamsIcon("Blocked"), "⛔");
});

test("都認不得時看狀態分類；自訂狀態 🔄", () => {
  assert.equal(teamsIcon("Closed", "Fixed"), "✅");
  assert.equal(teamsIcon("Done"), "✅");
  assert.equal(teamsIcon("Resolved", "Fixed"), "☑️");
  assert.equal(teamsIcon("New"), "🆕");
  assert.equal(teamsIcon("Active"), "▶️");
  assert.equal(teamsIcon("Removed"), "🗑️");
  assert.equal(teamsIcon("Packaging"), "🔄");
});

test("否定的核准算退回：Not Approved、Unapproved、不核准；未核准算等待", () => {
  assert.equal(teamsIcon("New", "Not Approved"), "🫷");
  assert.equal(teamsIcon("New", "Unapproved"), "🫷");
  assert.equal(teamsIcon("New", "Disapproved"), "🫷");
  assert.equal(teamsIcon("新增", "不核准"), "🫷");
  assert.equal(teamsIcon("審核中", "未核准"), "⏳");
  assert.equal(teamsIcon("Deploying", "核准"), "👌");
});

test("英文比對整個單字：Latest 不算測試、Threshold 不算卡住；做完的過去式不算等待、測試", () => {
  assert.equal(teamsIcon("Active", "Latest build"), "▶️");
  assert.equal(teamsIcon("Active", "Threshold"), "▶️");
  assert.equal(teamsIcon("Deploying", "Reviewed"), "🚀");
  assert.equal(teamsIcon("Active", "Tested"), "▶️");
  assert.equal(teamsIcon("Active", "Verified"), "▶️");
  assert.equal(teamsIcon("On Hold"), "⛔");
  assert.equal(teamsIcon("In Review"), "⏳");
  assert.equal(teamsIcon("Ready for QA"), "🧪");
});
