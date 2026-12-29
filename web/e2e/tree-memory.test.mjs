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

test("記得的內容壞了（不是 JSON、格式不對、缺欄位）：當成沒記過，照實際列出的畫，檔案面板照常能用", async () => {
  const by = { $by: "path", values: { "/notes": BEFORE, "/notes/旅行": [entry("/notes/旅行/日本.md")], "/notes/每日筆記": [entry("/notes/每日筆記/週一.md")] } };
  const { page, context, errors } = await open({ desktop: { startup_target: ROOT, list_dir: by, list_files: [[]], scan_docs: [[]] } });
  await page.locator(row("/notes/旅行")).click();
  await page.locator(row("/notes/旅行/日本.md")).waitFor();
  await page.waitForFunction(() => (localStorage.getItem("md-editor:tree-memory") ?? "").includes("日本.md"));
  await page.waitForTimeout(1000);
  const broken = [
    "{不是 JSON",
    JSON.stringify("字串"),
    JSON.stringify({ root: "/notes" }),
    JSON.stringify([null, 3, { root: 5 }, { root: "/notes", dirs: "x" }]),
    JSON.stringify([{ root: "/notes", dirs: { "/notes": "x", "/notes/旅行": 7 } }]),
    JSON.stringify([{ root: "/notes", dirs: { "/notes": [null, {}, { name: 1, path: 2 }], "/notes/旅行": [{ name: "少了欄位" }] } }]),
    JSON.stringify([{ root: "/notes", dirs: { "/notes": [{ name: "已經不在的.md", path: "/notes/已經不在的.md", isDir: false }], "/notes/旅行": null } }]),
  ];
  for (const value of broken) {
    await page.evaluate((value) => localStorage.setItem("md-editor:tree-memory", value), value);
    await page.reload();
    await page.waitForSelector(".cm-editor .cm-content");
    await page.locator(row("/notes/旅行/日本.md")).waitFor({ timeout: 8000 }).catch(() => assert.fail(`檔案樹沒出來：${value}`));
    await page.locator(row("/notes/筆記.md")).waitFor();
    await page.locator(row("/notes/已經不在的.md")).waitFor({ state: "detached" });
    // 還能展開別的資料夾。
    await page.locator(row("/notes/每日筆記")).click();
    await page.locator(row("/notes/每日筆記/週一.md")).waitFor();
    await page.locator(row("/notes/每日筆記")).click();
    assert.deepEqual(errors, [], value);
  }
  await context.close();
});
