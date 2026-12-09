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
