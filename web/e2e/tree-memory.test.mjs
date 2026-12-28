/**
 * 檔案樹記得上次列出的內容（app/tree-memory.ts）：重開之後不用等磁碟、遠端主機回應就先畫出來，實際列出的到了再換上；
 * 展開的資料夾同時列出，不一個等一個。用假的原生端（見 helpers.mjs）。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { open } from "./helpers.mjs";

const SLOW = 1200;
const ROOT = { kind: "folder", path: "/notes", name: "notes" };
const entry = (path, isDir = false) => ({ name: path.slice(path.lastIndexOf("/") + 1), path, isDir });
const BEFORE = [entry("/notes/旅行", true), entry("/notes/每日筆記", true), entry("/notes/筆記.md")];
const row = (path) => `#file-tree .tree-row[data-path="${path}"]`;

test("重開專案：先照上次記得的畫出來，實際列出的到了再換上；展開的資料夾同時列出", async () => {
  const slow = (value) => ({ $delay: SLOW, value });
  const by = (root) => ({ $by: "path", values: { "/notes": slow(root), "/notes/旅行": slow([entry("/notes/旅行/日本.md")]), "/notes/每日筆記": slow([entry("/notes/每日筆記/週一.md")]) } });
  const { page, context, errors } = await open({ desktop: { startup_target: ROOT, list_dir: by([...BEFORE, entry("/notes/新的.md")]), list_files: [[]], scan_docs: [[]] } });
  await page.locator(row("/notes/旅行")).waitFor();
  await page.locator(row("/notes/旅行")).click();
  await page.locator(row("/notes/旅行/日本.md")).waitFor();
  await page.locator(row("/notes/每日筆記")).click();
  await page.locator(row("/notes/每日筆記/週一.md")).waitFor();
  // 記下來要一點時間（延後寫入）。
  await page.waitForFunction(() => (localStorage.getItem("md-editor:tree-memory") ?? "").includes("週一.md"));

  // 上次記得的沒有「新的.md」（之後才加的）。
  await page.waitForTimeout(1000);
  await page.evaluate(() => {
    const saved = JSON.parse(localStorage.getItem("md-editor:tree-memory"));
    saved[0].dirs["/notes"] = saved[0].dirs["/notes"].filter((e) => e.name !== "新的.md");
    localStorage.setItem("md-editor:tree-memory", JSON.stringify(saved));
  });
  // 重開：磁碟一樣慢。
  await page.reload();
  const started = Date.now();
  await page.locator(row("/notes/旅行/日本.md")).waitFor({ timeout: SLOW - 200 });
  assert.equal(await page.locator(row("/notes/新的.md")).count(), 0);
  assert.equal(await page.locator(row("/notes/每日筆記/週一.md")).isVisible(), true);
  // 實際列出的到了：換上（多了新的檔案）。最上層一趟、兩個展開的資料夾同時一趟，不是三趟。
  await page.locator(row("/notes/新的.md")).waitFor();
  const took = Date.now() - started;
  assert.ok(took < SLOW * 3 - 200, `展開的資料夾同時列出：${took} ms`);
  assert.equal(await page.locator(row("/notes/旅行/日本.md")).isVisible(), true);
  assert.deepEqual(errors, []);
  await context.close();
});
