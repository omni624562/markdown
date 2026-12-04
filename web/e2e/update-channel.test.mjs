/**
 * 設定 → 關於 →「更新管道」：說明跟著選的管道換，寫出那個管道目前是哪一版；
 * 選了穩定版但還沒有穩定版時，說明寫出「暫時跟著搶先版更新」。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { calls, open } from "./helpers.mjs";

const current = { version: "1.0.0", build: 1, commit: null, updatable: true };
const app_version = { ...current, date: "2026-11-18" };

async function openAbout(page) {
  await page.keyboard.press("Control+,");
  const dialog = page.locator("dialog[open].settings");
  await dialog.waitFor();
  await dialog.locator("[role=tab]", { hasText: "關於" }).click();
  return { dialog, hint: dialog.locator(".settings-row", { has: page.locator("#setting-updateChannel") }).locator("small") };
}

test("穩定版：說明寫出目前的穩定版；換成搶先版時說明跟著換，並查一下搶先版是哪一版", async () => {
  const { page, context, errors } = await open({
    desktop: {
      app_version,
      update_check: [
        { current, latest: null, channel: "stable", channelVersion: "1.0.0" },
        { current, latest: null, channel: "early", channelVersion: "1.2.0" },
      ],
    },
  });
  const { dialog, hint } = await openAbout(page);
  await hint.filter({ hasText: "穩定版：確認沒問題後才更新" }).waitFor();
  await dialog.locator("#setting-check-update").click();
  await hint.filter({ hasText: "目前的穩定版是 1.0.0" }).waitFor();
  await dialog.locator("#setting-updateChannel").selectOption("early");
  await hint.filter({ hasText: "目前的搶先版是 1.2.0" }).waitFor();
  assert.match(await hint.textContent(), /^搶先版：每次修改後就更新/);
  assert.equal((await calls(page)).filter((c) => c.cmd === "update_check").length, 2);
  assert.deepEqual(errors, []);
  await context.close();
});

test("選了穩定版但還沒有穩定版：說明寫出暫時跟著搶先版更新", async () => {
  const { page, context, errors } = await open({
    desktop: { app_version, update_check: { current, latest: null, channel: "early", channelVersion: "1.0.0" } },
  });
  const { dialog, hint } = await openAbout(page);
  await dialog.locator("#setting-check-update").click();
  await hint.filter({ hasText: "目前還沒有穩定版，暫時跟著搶先版更新" }).waitFor();
  assert.deepEqual(errors, []);
  await context.close();
});
