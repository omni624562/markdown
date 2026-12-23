/**
 * 工作項目分頁的內容：左右一定有留白，寬的分頁裡不超過設定的寬度並置中；很窄的視窗留白小一點。
 * 標頭的「內容寬度」按鈕可以換成跟文字欄寬一樣，或填滿視窗，並且記住。
 * 就算共用的 `.markdown-body` 樣式沒有生效（模擬：把它的欄寬與留白蓋掉）也一樣。
 * 用假的原生端（見 helpers.mjs）。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { open } from "./helpers.mjs";

const item = {
  id: 42,
  title: "登入控制器的語系代碼正規化",
  state: "Closed",
  kind: "Task",
  project: "產品",
  assignedTo: "王小明",
  changed: "2026-10-30T00:00:00Z",
  priority: 2,
  webUrl: "https://ado.test/c/產品/_workitems/edit/42",
  createdBy: "王小明",
  area: "產品\\平台",
  iteration: "產品\\Sprint 12",
  tags: ["後端"],
  description: "<p>前端可能送出不同格式的語系代碼，需要先正規化再往後送。</p>",
  details: null,
  rev: 1,
  relations: [],
  attachments: [],
  comments: [],
};
const desktop = { ado_account: { url: "https://ado.test/c", name: "王小明" }, ado_work_item: { $by: "id", values: { 42: item } } };

async function openItem(page) {
  await page.keyboard.press("Control+P");
  await page.locator("dialog[open] input").first().fill("#42");
  await page.locator("dialog[open] [role=option]").first().waitFor();
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => document.querySelector(".ado-hero h1"));
}

const metrics = (page) =>
  page.evaluate(() => {
    const box = (sel) => document.querySelector(sel).getBoundingClientRect();
    const [pane, title, card] = [box(".issue-pane:not([hidden]) .issue-scroll"), box(".ado-hero h1"), box(".issue-body .ado-sec")];
    return { left: Math.round(title.left - pane.left), cardLeft: Math.round(card.left - pane.left), cardRight: Math.round(pane.right - card.right), cardWidth: Math.round(card.width) };
  });

for (const broken of [false, true]) {
  const name = broken ? "（共用的 .markdown-body 樣式沒有生效時也一樣）" : "";
  test(`工作項目的標題與內容離分頁左緣有留白，寬的分頁裡置中、不超過欄寬${name}`, async () => {
    const { page, context, errors } = await open({ viewport: { width: 1920, height: 900 }, desktop });
    if (broken) await page.addStyleTag({ content: ".markdown-body { max-width: none; margin: 0; padding: 0; }" });
    await openItem(page);
    const wide = await metrics(page);
    assert.ok(wide.left >= 32, `標題左邊至少 32px：${JSON.stringify(wide)}`);
    assert.equal(wide.cardLeft, wide.left, "標題和下面的區塊對齊");
    assert.ok(Math.abs(wide.cardLeft - wide.cardRight) <= 16, `置中：${JSON.stringify(wide)}`);
    assert.ok(wide.cardWidth <= 1440 - 64, `不超過預設的寬度：${JSON.stringify(wide)}`);
    assert.ok(wide.cardWidth > 1080, `比文字欄寬寬：${JSON.stringify(wide)}`);

    // 分頁比欄寬窄：佔滿分頁，左右各留 32px。
    await page.setViewportSize({ width: 1100, height: 800 });
    const mid = await metrics(page);
    assert.equal(mid.left, 32, JSON.stringify(mid));
    assert.ok(mid.cardRight >= 32, JSON.stringify(mid));

    // 很窄的視窗：留白小一點，但還是有。
    await page.setViewportSize({ width: 640, height: 800 });
    const narrow = await metrics(page);
    assert.equal(narrow.left, 16, JSON.stringify(narrow));
    assert.ok(narrow.cardRight >= 16, JSON.stringify(narrow));
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test("看過 PDF（滿版）之後回到工作項目：留白還在，不會一直滿版到重開程式", async () => {
  const pdf = "C:\\Users\\me\\Documents\\產品筆記\\規格書.pdf";
  const { page, context, errors } = await open({
    viewport: { width: 1400, height: 900 },
    desktop: {
      ...desktop,
      startup_target: { kind: "folder", path: "C:\\Users\\me\\Documents\\產品筆記", name: "產品筆記" },
      list_files: [[]],
      scan_docs: [[]],
      list_dir: { $by: "path", values: { "C:\\Users\\me\\Documents\\產品筆記": [{ name: "規格書.pdf", path: pdf, isDir: false }] } },
    },
  });
  await openItem(page);
  const before = await metrics(page);
  assert.ok(before.left >= 32, JSON.stringify(before));
  // 開 PDF：內容區滿版。
  await page.locator("#file-tree .tree-row", { hasText: "規格書.pdf" }).click();
  await page.locator(".pdf-view iframe.pdf-view-frame").waitFor({ state: "attached" });
  assert.equal(await page.locator(".issue-body.pdf-view").count(), 1);
  assert.equal(await page.locator("#issue-width").isVisible(), false, "PDF 一律填滿：沒有作用的「內容寬度」收起來");
  // 回到工作項目的分頁。
  await page.locator("#tab-bar .tab", { hasText: "42" }).click();
  await page.waitForFunction(() => document.querySelector(".ado-hero h1"));
  assert.equal(await page.locator(".issue-body.pdf-view").count(), 0, "PDF 的滿版樣式要拿掉");
  assert.equal(await page.locator("#issue-width").isVisible(), true);
  assert.deepEqual(await metrics(page), before, "和看 PDF 之前一樣");
  assert.deepEqual(errors, []);
  await context.close();
});

test("標頭的「內容寬度」：換成跟文字欄寬一樣或填滿視窗，記在設定裡", async () => {
  const { page, context, errors } = await open({ viewport: { width: 1920, height: 900 }, desktop });
  await openItem(page);
  const btn = page.locator(".issue-pane:not([hidden]) #issue-width");
  await btn.waitFor();
  const pick = async (label) => {
    await btn.click();
    const item = page.locator("[role=menu] [role=menuitemradio]").filter({ hasText: label }).first();
    await item.click();
    await page.waitForTimeout(50);
    return metrics(page);
  };
  const text = await pick("跟文字欄寬一樣");
  assert.ok(text.cardWidth <= 1080 - 64, JSON.stringify(text));
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "save_settings" && JSON.parse(c.args.json).itemWidth === "text"));
  const full = await pick("填滿視窗");
  assert.ok(full.cardWidth > 1440, JSON.stringify(full));
  assert.equal(full.cardLeft, 32, "填滿時左右還是留 32px");
  // 選單裡打勾的是目前的寬度。
  await btn.click();
  const checked = await page.evaluate(() =>
    [...document.querySelectorAll("[role=menu] [aria-checked=true]")].map((el) => el.textContent.trim()),
  );
  assert.deepEqual(checked, ["填滿視窗"]);
  await page.keyboard.press("Escape");
  // 很窄的視窗：沒有放寬的空間，按鈕收起來。
  await page.setViewportSize({ width: 640, height: 800 });
  assert.equal(await btn.isVisible(), false);
  assert.deepEqual(errors, []);
  await context.close();
});
