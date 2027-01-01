import assert from "node:assert/strict";
import { test } from "node:test";
import { projectLabel, recentLabel } from "./start-page.ts";

test("最近開啟：名稱加上所在位置的最後兩層", () => {
  assert.deepEqual(recentLabel("C:\\Users\\me\\Documents\\omarker\\Billing\\docs\\BILLING.md"), { name: "BILLING.md", where: "Billing › docs" });
  assert.deepEqual(recentLabel("C:\\Users\\me\\Documents\\omarker\\Billing"), { name: "Billing", where: "Documents › omarker" });
  assert.deepEqual(recentLabel("/home/me/notes/a.md"), { name: "a.md", where: "me › notes" });
  assert.deepEqual(recentLabel("C:\\a.md"), { name: "a.md", where: "C:" });
  assert.deepEqual(recentLabel("\\\\server\\share\\報告.md"), { name: "報告.md", where: "server › share" });
  assert.deepEqual(recentLabel("C:\\Users\\me\\Desktop\\"), { name: "Desktop", where: "Users › me" });
});

test("起始頁的專案：自訂名稱時，位置改成資料夾本身與上一層", () => {
  assert.deepEqual(projectLabel("C:\\Users\\me\\Documents\\omarker\\Billing", "Billing"), { name: "Billing", where: "Documents › omarker" });
  assert.deepEqual(projectLabel("C:\\Users\\me\\Documents\\omarker\\Billing", "公司文件"), { name: "公司文件", where: "omarker › Billing" });
  assert.deepEqual(projectLabel("/notes", "筆記"), { name: "筆記", where: "notes" });
});
