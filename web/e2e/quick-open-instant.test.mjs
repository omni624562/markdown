/**
 * 快速開啟（Ctrl+P）不等專案的檔案清單：先列出已開啟的分頁，檔案清單讀到後補上；
 * 「插入工作項目連結」還沒輸入時，列過的先顯示。用假的原生端（見 helpers.mjs）。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { open } from "./helpers.mjs";

const ROOT = { kind: "folder", path: "/notes", name: "notes" };
const SLOW = 1500;

test("快速開啟：專案的檔案清單還在讀，已開啟的分頁馬上列出；讀到後補上檔案，輸入時也一樣", async () => {
  const { page, context, errors } = await open({
    desktop: {
      startup_target: ROOT,
      list_dir: [[{ name: "會議紀錄.md", path: "/notes/會議紀錄.md", isDir: false }]],
      list_files: { $delay: SLOW, value: [{ path: "/notes/會議紀錄.md", rel: "會議紀錄.md" }, { path: "/notes/旅行/日本.md", rel: "旅行/日本.md" }] },
      scan_docs: [[]],
      reopen_file: { path: "/notes/會議紀錄.md", name: "會議紀錄.md", text: "# 會議紀錄\n", encoding: "utf-8" },
      recent: { files: [], folders: [] },
    },
  });
  await page.locator('#file-tree .tree-row[data-path="/notes/會議紀錄.md"]').click();
  await page.locator("#tab-bar .tab", { hasText: "會議紀錄.md" }).first().waitFor();
  await page.keyboard.press("Control+P");
  const dialog = page.locator("dialog[open]");
  const option = (text) => dialog.locator("[role=option]", { hasText: text });
  await option("會議紀錄.md").waitFor({ timeout: 600 });
  assert.equal(await dialog.getByText("讀取中…").count(), 0);
  assert.equal(await option("日本.md").count(), 0, "檔案清單還沒到");
  // 讀到之後補上，不用重打。
  await option("日本.md").waitFor();
  assert.equal(await option("會議紀錄.md").count(), 1, "已開啟的不重複列");
  // 之後輸入：直接用讀到的清單。
  await dialog.locator("input").first().fill("日本");
  await option("日本.md").waitFor();
  assert.equal(await page.evaluate(() => window.__fake.calls.filter((c) => c.cmd === "list_files").length), 1);
  assert.deepEqual(errors, []);
  await context.close();
});
