/**
 * 「開始使用」清單：第一次使用時在起始頁上方；做完的項目自動打勾變灰；可以隱藏，從「說明：開始使用」再打開。
 * 先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { open } from "./helpers.mjs";

/** 用指令面板執行（起始頁蓋著編輯區，不先點編輯區）。 */
async function runCommand(page, query) {
  await page.keyboard.press("Control+Shift+P");
  const input = page.locator("dialog[open] input").first();
  await input.waitFor();
  await input.fill(query);
  await page.keyboard.press("Enter");
}

const list = (page) => page.locator(".start-page .start-checklist");
const steps = (page) =>
  list(page)
    .locator(".start-checklist-item")
    .evaluateAll((items) => items.map((li) => `${li.dataset.step}:${li.classList.contains("done") ? "done" : "todo"}`));

test("第一次使用：起始頁上方有「開始使用」；看過快速鍵就打勾；「連線」不再重複列出 Azure DevOps", async () => {
  const { page, context, errors } = await open({ desktop: {} });
  await list(page).waitFor();
  await page.waitForFunction(() => !document.querySelector(".start-checklist-wait"));
  assert.deepEqual(await steps(page), ["folder:todo", "ado:todo", "tour:todo", "shortcuts:todo", "welcome:todo"]);
  assert.equal(await list(page).locator(".start-checklist-count").textContent(), "0／5");
  assert.equal(await page.locator(".start-main .start-action", { hasText: "連線 Azure DevOps" }).count(), 0, "清單上已經有，不重複");
  await list(page).locator('[data-step="shortcuts"] button').click();
  await page.locator("dialog.shortcuts-dialog").waitFor();
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => document.querySelector('.start-checklist [data-step="shortcuts"]')?.classList.contains("done"));
  assert.equal(await list(page).locator('[data-step="shortcuts"] button').count(), 0, "做完的不再有按鈕");
  assert.equal(await list(page).locator(".start-checklist-count").textContent(), "1／5");
  assert.deepEqual(errors, []);
  await context.close();
});

test("已經連上 Azure DevOps：那一項打勾；按 F1 看快速鍵也算", async () => {
  const { page, context, errors } = await open({ desktop: { ado_account: { url: "https://ado.test/c", name: "王小明" } } });
  await list(page).waitFor();
  await page.waitForFunction(() => document.querySelector('.start-checklist [data-step="ado"]')?.classList.contains("done"));
  assert.equal(await list(page).locator('[data-step="ado"] small').textContent(), "已經連上");
  await page.keyboard.press("F1");
  await page.locator("dialog.shortcuts-dialog").waitFor();
  await page.keyboard.press("Escape");
  await page.reload();
  await list(page).waitFor();
  await page.waitForFunction(() => document.querySelector('.start-checklist [data-step="ado"]')?.classList.contains("done"));
  assert.deepEqual(await steps(page), ["folder:todo", "ado:done", "tour:todo", "shortcuts:done", "welcome:todo"]);
  assert.deepEqual(errors, []);
  await context.close();
});

test("隱藏之後重新開啟也不出現；從「說明：開始使用」再打開", async () => {
  const { page, context, errors } = await open({ desktop: {} });
  await list(page).waitFor();
  await list(page).locator(".start-checklist-hide").click();
  await page.waitForFunction(() => !document.querySelector(".start-checklist"));
  // 清單收起來後，「連線」照常列出 Azure DevOps。
  await page.locator(".start-main .start-action", { hasText: "連線 Azure DevOps" }).waitFor();
  await page.reload();
  await page.locator(".start-page").waitFor();
  assert.equal(await list(page).count(), 0);
  await runCommand(page, "說明：開始使用");
  await list(page).waitFor();
  assert.deepEqual(errors, []);
  await context.close();
});

test("寫了字的分頁上按「說明：開始使用」：開一個新的空白分頁顯示清單", async () => {
  const { page, context, errors } = await open({ desktop: {} });
  await list(page).waitFor();
  await list(page).locator(".start-checklist-hide").click();
  await page.locator(".cm-content").focus();
  await page.keyboard.type("寫一點");
  await page.waitForFunction(() => document.querySelector(".empty-state")?.hidden);
  await runCommand(page, "說明：開始使用");
  await list(page).waitFor();
  assert.equal(await page.locator(".tab-bar .tab").count(), 2);
  assert.deepEqual(errors, []);
  await context.close();
});

test("清單上的「開始導覽」：略過也算看過，那一項打勾", async () => {
  const { page, context, errors } = await open({ desktop: {} });
  await list(page).waitFor();
  await list(page).locator('[data-step="tour"] button').click();
  await page.locator(".tour-card").waitFor();
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => document.querySelector('.start-checklist [data-step="tour"]')?.classList.contains("done"));
  assert.deepEqual(errors, []);
  await context.close();
});

test("認識 oMarker 的入口收進「開始使用」：☰ → 說明只有「開始使用」，清單上有「3 分鐘認識 oMarker」，讀過就打勾", async () => {
  const { page, context, errors } = await open({ desktop: {} });
  await page.locator("#main-menu").click();
  await page.locator("#main-menu-popover [role=menuitem]", { hasText: "說明" }).hover();
  const help = page.locator(".submenu:popover-open");
  await help.waitFor();
  const items = await help.locator("[role=menuitem]").allInnerTexts();
  assert.ok(items.some((x) => x.startsWith("開始使用")), JSON.stringify(items));
  for (const gone of ["認識畫面", "3 分鐘認識 oMarker"]) assert.ok(!items.some((x) => x.includes(gone)), `${gone}：${JSON.stringify(items)}`);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await list(page).locator('[data-step="welcome"] button').click();
  await page.locator(".tab", { hasText: "3 分鐘認識 oMarker" }).waitFor();
  await page.keyboard.press("Control+Shift+P");
  await page.locator("dialog.palette[open] input").fill("開始使用");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => document.querySelector('.start-checklist [data-step="welcome"]')?.classList.contains("done"));
  assert.deepEqual(errors, []);
  await context.close();
});

test("網頁版：從「說明：開始使用」打開清單，有導覽、快速鍵、說明文件三項", async () => {
  const { page, context, errors } = await open();
  assert.equal(await list(page).count(), 0, "網頁版不主動顯示");
  await page.keyboard.press("Control+Shift+P");
  await page.locator("dialog.palette[open] input").fill("開始使用");
  await page.keyboard.press("Enter");
  await list(page).waitFor();
  assert.deepEqual(await steps(page), ["tour:todo", "shortcuts:todo", "welcome:todo"]);
  assert.deepEqual(errors, []);
  await context.close();
});
