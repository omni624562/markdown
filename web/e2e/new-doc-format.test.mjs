/**
 * 新文件一開始的格式：預設是純文字（設定 → 編輯 →「新文件的格式」可以改成 Markdown）；
 * 開啟已經存在的檔案一律照副檔名。用假的原生端（見 helpers.mjs）。先執行 `npm run build`，再 `npm run test:e2e`。
 * 其他測試的新文件都是 Markdown（helpers 先設好）；這裡用 `newDocDefault: true` 測正式的預設值。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { open, runCommand } from "./helpers.mjs";

const kind = (page) => page.locator("#doc-kind span").first().innerText();
const tabs = (page) => page.locator("#tab-bar .tab-name").allTextContents();

test("預設：一開始的空白文件、Ctrl+N 的新文件都是純文字；打 # 不會變成標題", async () => {
  const { page, context, errors } = await open({ desktop: {}, newDocDefault: true });
  assert.equal(await kind(page), "純文字");
  // 起始頁照常顯示，按「新增文件」開始寫。
  await page.locator(".start-page button, .start-actions button", { hasText: "新增文件" }).first().click();
  await page.locator(".cm-content").click();
  await page.keyboard.type("# 會議記錄");
  assert.equal(await kind(page), "純文字");
  assert.equal(await page.locator(".cm-content .cm-line").first().innerText(), "# 會議記錄", "原樣顯示，不當成 Markdown 標題");
  assert.equal(await page.locator(".workspace.live").count(), 0, "沒有 Markdown 的即時預覽");

  // 再新增一份：還是純文字（不跟著目前的文件）。
  await runCommand(page, "新增文件");
  await page.waitForFunction(() => document.querySelectorAll("#tab-bar .tab").length === 2);
  assert.equal(await kind(page), "純文字");
  assert.deepEqual(errors, []);
  await context.close();
});

test("已經存在的檔案照副檔名：.md 是 Markdown、.json 是 JSON、.txt 是純文字", async () => {
  for (const [name, text, expected] of [
    ["週報.md", "# 週報\n", "Markdown"],
    ["設定.json", '{"a":1}\n', "JSON"],
    ["筆記.txt", "筆記\n", "純文字"],
    ["設定.yaml", "a: 1\n", "YAML"],
  ]) {
    const { page, context, errors } = await open({ desktop: { startup_target: { kind: "file", path: `/notes/${name}`, name, text, encoding: "utf-8" } }, newDocDefault: true });
    await page.waitForFunction((n) => [...document.querySelectorAll("#tab-bar .tab-name")].some((x) => x.textContent === n), name);
    assert.equal(await kind(page), expected, name);
    assert.deepEqual(errors, []);
    await context.close();
  }
});

test("新文件從格式選單改成 Markdown：變成 Markdown 文件；設定改成 Markdown 之後新文件就是 Markdown", async () => {
  const { page, context, errors } = await open({ desktop: {}, newDocDefault: true });
  await page.locator(".start-page button, .start-actions button", { hasText: "新增文件" }).first().click();
  await page.click("#doc-kind");
  await page.locator("#doc-kind-popover button", { hasText: "Markdown" }).click();
  await page.waitForFunction(() => document.querySelector("#doc-kind span")?.textContent === "Markdown");

  // 設定 → 編輯 → 新文件的格式。
  await page.locator(".cm-content").click();
  await page.keyboard.press("Control+,");
  const dialog = page.locator("dialog.settings[open]");
  await dialog.locator("[role=tab]", { hasText: "編輯" }).click();
  const row = dialog.locator(".settings-row", { hasText: "新文件的格式" });
  assert.match(await row.innerText(), /純文字（預設）/);
  await row.locator("select").selectOption("markdown");
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  await runCommand(page, "新增文件");
  await page.waitForFunction(() => document.querySelectorAll("#tab-bar .tab").length === 2);
  assert.equal(await kind(page), "Markdown");
  assert.deepEqual(errors, []);
  await context.close();
});
