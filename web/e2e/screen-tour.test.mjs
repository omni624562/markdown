/**
 * 「認識畫面」導覽：一步一步框出主要的地方；卡片一律在視窗裡；看不到的目標跳過；Esc 略過。
 * 先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { open } from "./helpers.mjs";

async function runCommand(page, query) {
  await page.keyboard.press("Control+Shift+P");
  const input = page.locator("dialog[open] input").first();
  await input.waitFor();
  await input.fill(query);
  await page.keyboard.press("Enter");
}

/** 目前這一步：標題、卡片與框的位置。 */
const look = (page) =>
  page.evaluate(() => {
    const card = document.querySelector(".tour-card").getBoundingClientRect();
    return {
      title: document.querySelector(".tour-card h3").textContent,
      count: document.querySelector(".tour-count").textContent,
      inside: card.left >= 0 && card.top >= 0 && card.right <= innerWidth && card.bottom <= innerHeight,
    };
  });

for (const viewport of [
  { width: 1280, height: 800 },
  { width: 640, height: 420 },
]) {
  test(`一步一步走完，卡片都在視窗裡（${viewport.width}×${viewport.height}）`, async () => {
    const { page, context, errors } = await open({ desktop: {}, viewport });
    await page.locator(".start-page").waitFor();
    await runCommand(page, "說明：認識畫面");
    await page.locator(".tour-card").waitFor();
    const seen = [];
    for (;;) {
      const now = await look(page);
      assert.ok(now.inside, `「${now.title}」的卡片在視窗裡`);
      seen.push(now.title);
      const next = page.locator(".tour-next");
      const label = await next.textContent();
      await next.click();
      if (label === "完成") break;
    }
    assert.equal(await page.locator(".tour").count(), 0, "完成後拿掉");
    // 窄視窗時圖示列收起來了：跳過。
    if (viewport.width > 900) assert.equal(seen[0], "圖示列");
    assert.equal(seen.at(-1), "所有功能");
    assert.ok(seen.includes("搜尋框"));
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test("Esc 略過；← → 換步驟；「上一步」第一步時藏起來", async () => {
  const { page, context, errors } = await open({ desktop: {} });
  await page.locator(".start-page").waitFor();
  await runCommand(page, "說明：認識畫面");
  await page.locator(".tour-card").waitFor();
  assert.equal(await page.locator(".tour-prev").isHidden(), true);
  await page.keyboard.press("ArrowRight");
  assert.equal((await look(page)).count.startsWith("2／"), true);
  assert.equal(await page.locator(".tour-prev").isVisible(), true);
  await page.keyboard.press("ArrowLeft");
  assert.equal((await look(page)).title, "圖示列");
  await page.keyboard.press("Escape");
  assert.equal(await page.locator(".tour").count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test("看不到的目標跳過（例如收起來的按鈕）", async () => {
  const { page, context, errors } = await open({ desktop: {} });
  await page.locator(".start-page").waitFor();
  await page.evaluate(() => (document.querySelector(".top-actions").hidden = true));
  await runCommand(page, "說明：認識畫面");
  await page.locator(".tour-card").waitFor();
  const titles = [];
  for (;;) {
    titles.push((await look(page)).title);
    const label = await page.locator(".tour-next").textContent();
    await page.locator(".tour-next").click();
    if (label === "完成") break;
  }
  assert.ok(!titles.includes("左右兩邊的側邊欄"), titles.join("、"));
  assert.deepEqual(errors, []);
  await context.close();
});
