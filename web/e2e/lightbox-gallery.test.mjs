/**
 * 圖片放大檢視裡換上一張、下一張：郵件有好幾個圖片附件、文件裡有好幾張圖時是一組，
 * 左右的按鈕或鍵盤 ←／→ 切換（頭尾相接），下面寫第幾張與檔名，縮圖點了直接跳過去。只有一張時這些都不出現。
 * 用假的原生端（見 helpers.mjs）。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { open } from "./helpers.mjs";

const ROOT = "C:\\Users\\me\\Documents\\產品筆記";
const entry = (name) => ({ name, path: `${ROOT}\\${name}`, isDir: false });
// 1×1 的 PNG，四種顏色（內容不同，才分得出是哪一張）。
const PNGS = [
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==",
];
const url = (i) => `data:image/png;base64,${PNGS[i]}`;

const box = (page) => page.locator(".lightbox[open]");
const shown = async (page) => ({
  count: await box(page).locator(".lightbox-count").textContent(),
  name: await box(page).locator(".lightbox-name").textContent(),
  src: await box(page).locator(":scope > img").getAttribute("src"),
  current: await box(page).locator('.lightbox-thumb[aria-current="true"]').evaluateAll((els) => els.map((e) => e.textContent || e.getAttribute("aria-label"))),
});
const inViewport = (page, locator) =>
  locator.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight;
  });

async function openMail(page) {
  await page.locator("#file-tree .tree-row", { hasText: "上線截圖.msg" }).click();
  await page.locator(".office-view .office-mail-attachments").waitFor();
}

async function mail(opts = {}) {
  const { mailFile } = await import("./msg-fixture.mjs");
  const images = PNGS.slice(0, opts.images ?? 4).map((b, i) => ({ name: `畫面截圖 ${i + 1}.png`, data: Buffer.from(b, "base64") }));
  return open({
    viewport: opts.viewport,
    desktop: {
      startup_target: { kind: "folder", path: ROOT, name: "產品筆記" },
      list_dir: { $by: "path", values: { [ROOT]: [entry("上線截圖.msg")] } },
      read_office: { $base64: mailFile({ png: Buffer.from(PNGS[0], "base64"), images }) },
    },
  });
}

test("郵件有好幾個圖片附件：點其中一個，用左右的按鈕換上一張、下一張，頭尾相接；PDF 不算在裡面", async () => {
  const { page, context, errors } = await mail();
  await openMail(page);
  // 從第 2 張點進去。
  await page.locator(".office-mail-open", { hasText: "畫面截圖 2.png" }).click();
  await box(page).waitFor();
  assert.deepEqual(await shown(page), { count: "2 / 4", name: "畫面截圖 2.png", src: url(1), current: ["第 2 張：畫面截圖 2.png"] });
  assert.equal(await box(page).locator(".lightbox-thumb").count(), 4, "只有圖片（規格書.pdf 不算）");
  assert.equal(await box(page).locator(".lightbox-thumb img").count(), 4, "縮圖都看得到");

  await box(page).getByRole("button", { name: "下一張（→）" }).click();
  assert.deepEqual(await shown(page), { count: "3 / 4", name: "畫面截圖 3.png", src: url(2), current: ["第 3 張：畫面截圖 3.png"] });
  await box(page).getByRole("button", { name: "下一張（→）" }).click();
  await box(page).getByRole("button", { name: "下一張（→）" }).click();
  assert.equal((await shown(page)).count, "1 / 4", "最後一張再往後回到第一張");
  await box(page).getByRole("button", { name: "上一張（←）" }).click();
  assert.deepEqual(await shown(page), { count: "4 / 4", name: "畫面截圖 4.png", src: url(3), current: ["第 4 張：畫面截圖 4.png"] });
  // 按鈕不會把檢視關掉。
  assert.equal(await box(page).count(), 1);
  assert.deepEqual(errors, []);
  await context.close();
});

test("鍵盤 ←／→ 切換，縮圖點了直接跳過去；切換時回到縮放到畫面的大小；Esc 關閉", async () => {
  const { page, context, errors } = await mail();
  await openMail(page);
  await page.locator(".office-mail-open", { hasText: "畫面截圖 1.png" }).click();
  await box(page).waitFor();
  await page.keyboard.press("ArrowRight");
  assert.equal((await shown(page)).count, "2 / 4");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  assert.equal((await shown(page)).count, "4 / 4");
  // 原本「按一下圖片切換原始大小」照舊；換到別張時回到縮放的大小。
  await box(page).locator(":scope > img").click();
  assert.equal(await box(page).evaluate((el) => el.classList.contains("actual-size")), true);
  await box(page).locator(".lightbox-thumb").nth(1).click();
  assert.deepEqual(await shown(page), { count: "2 / 4", name: "畫面截圖 2.png", src: url(1), current: ["第 2 張：畫面截圖 2.png"] });
  assert.equal(await box(page).evaluate((el) => el.classList.contains("actual-size")), false);
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.querySelector(".lightbox[open]"));
  assert.deepEqual(errors, []);
  await context.close();
});

test("只有一個圖片附件：和原本一樣，沒有左右按鈕、計數與縮圖", async () => {
  const { page, context, errors } = await mail({ images: 1 });
  await openMail(page);
  await page.locator(".office-mail-open", { hasText: "畫面截圖 1.png" }).click();
  await box(page).waitFor();
  assert.equal(await box(page).locator(".lightbox-nav, .lightbox-count, .lightbox-thumb").count(), 0);
  assert.equal(await box(page).locator(".lightbox-name").textContent(), "畫面截圖 1.png");
  assert.equal(await box(page).locator(":scope > img").getAttribute("src"), url(0));
  // ←／→ 沒有作用，也不出錯。
  await page.keyboard.press("ArrowRight");
  assert.equal(await box(page).locator(":scope > img").getAttribute("src"), url(0));
  assert.deepEqual(errors, []);
  await context.close();
});

test("很矮的視窗：左右按鈕、計數、關閉與縮圖都在視窗內", async () => {
  const { page, context, errors } = await mail({ viewport: { width: 760, height: 380 } });
  await openMail(page);
  await page.locator(".office-mail-open", { hasText: "畫面截圖 3.png" }).click();
  await box(page).waitFor();
  for (const sel of [".lightbox-prev", ".lightbox-next", ".lightbox-count", ".lightbox-thumb[aria-current=true]"]) {
    assert.equal(await inViewport(page, box(page).locator(sel)), true, sel);
  }
  assert.equal(await inViewport(page, box(page).getByRole("button", { name: "關閉" })), true);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  assert.deepEqual(errors, []);
  await context.close();
});

test("文件裡有好幾張圖：預覽裡點一張，同一份文件的圖是一組", async () => {
  const { page, context, errors } = await open({});
  await page.locator(".cm-content").click();
  await page.keyboard.insertText(`# 截圖\n\n![登入頁](${url(0)})\n\n說明\n\n![首頁](${url(1)})\n\n![設定](${url(2)})\n`);
  await page.locator('button[data-view="preview"]').click();
  const img = page.locator("#preview img").nth(1);
  await img.waitFor();
  await img.click();
  await box(page).waitFor();
  assert.deepEqual(await shown(page), { count: "2 / 3", name: "首頁", src: url(1), current: ["第 2 張：首頁"] });
  await page.keyboard.press("ArrowRight");
  assert.equal((await shown(page)).name, "設定");
  assert.deepEqual(errors, []);
  await context.close();
});
