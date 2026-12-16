/**
 * 設定一頁連續捲動（ui/settings-dialog.ts 的 #buildNav）：所有分類接在一起，捲到一個分類的底就接著下一個；
 * 左邊的分類跟著捲到的地方；點分類就捲過去；搜尋時只留有結果的分類。
 * 用假的原生端（見 helpers.mjs）。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { open } from "./helpers.mjs";

const selected = (page) => page.locator("dialog[open] [role=tab][aria-selected=true]").innerText();

test("設定：分類接成一頁，往下捲就到下一個分類，左邊跟著換；點分類捲過去", async () => {
  const { page, context, errors } = await open({ desktop: {} });
  await page.setViewportSize({ width: 1100, height: 700 });
  await page.locator(".cm-content").focus();
  await page.keyboard.press("Control+,");
  const dialog = page.locator("dialog.settings[open]");
  const body = dialog.locator(".settings-body");
  await body.waitFor();
  assert.equal(await selected(page), "一般");
  // 每個分類都在同一頁（不是藏起來的分頁）。
  const total = await dialog.locator("[role=tab]").count();
  assert.equal(await dialog.locator(".settings-body > section:not([hidden])").count(), total);

  // 用滾輪往下捲：過了「一般」的底就是「外觀」，左邊跟著換。
  await body.hover();
  const lookTop = await page.evaluate(() => {
    const b = document.querySelector("dialog[open] .settings-body");
    const s = [...b.querySelectorAll(":scope > section")].find((x) => x.querySelector("h3").textContent === "外觀");
    return s.getBoundingClientRect().top - b.getBoundingClientRect().top + b.scrollTop;
  });
  for (let i = 0; i < 40 && (await body.evaluate((b) => b.scrollTop)) < lookTop; i++) await page.mouse.wheel(0, 200);
  await page.waitForFunction(() => document.querySelector("dialog[open] [role=tab][aria-selected=true]").textContent === "外觀");

  // 捲到最底：最後一個分類（關於）。
  await body.evaluate((b) => b.scrollTo(0, b.scrollHeight));
  await page.mouse.wheel(0, 100);
  await page.waitForFunction(() => document.querySelector("dialog[open] [role=tab][aria-selected=true]").textContent === "關於");

  // 點分類：捲到那個分類的標題。
  await dialog.locator("[role=tab]", { hasText: "編輯" }).click();
  assert.equal(await selected(page), "編輯");
  const offset = await page.evaluate(() => {
    const b = document.querySelector("dialog[open] .settings-body");
    const s = [...b.querySelectorAll(":scope > section")].find((x) => x.querySelector("h3").textContent === "編輯");
    return s.getBoundingClientRect().top - b.getBoundingClientRect().top;
  });
  assert.ok(offset >= 0 && offset < 60, `「編輯」的標題捲到上方（${offset}）`);

  // 搜尋：只留有結果的分類；清掉後回到連續的一頁。
  await dialog.locator("input[type=search], header input").first().fill("系統匣");
  await page.waitForFunction(() => document.querySelectorAll("dialog[open] .settings-body > section:not([hidden])").length < 4);
  await dialog.locator("input[type=search], header input").first().fill("");
  await page.waitForFunction((n) => document.querySelectorAll("dialog[open] .settings-body > section:not([hidden])").length === n, total);
  assert.deepEqual(errors, []);
  await context.close();
});
