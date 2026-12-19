/**
 * 「3 分鐘認識 oMarker」：用預覽打開，每一段結尾的按鈕按了就做、做過的打勾變灰；上方有各段的目錄；
 * 依狀態挑段落（網頁版沒有桌面版的段落、還沒連上 Azure DevOps 時只給連線按鈕）。
 * 先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { open } from "./helpers.mjs";

/** 用指令面板打開導覽（起始頁蓋著編輯區，不先點編輯區）。 */
async function openGuide(page) {
  await page.keyboard.press("Control+Shift+P");
  await page.locator("dialog.palette[open] input").fill("3 分鐘認識");
  await page.keyboard.press("Enter");
}

const guide = (page) => page.locator("#preview-scroller .markdown-body.guide:visible");
const chips = (page) => guide(page).locator(".guide-chip").allInnerTexts();
const viewIs = (page, mode) => page.locator(`[role="radio"][data-view="${mode}"][aria-checked="true"]`).first().waitFor();

test("桌面版、還沒連上：用預覽打開，有 7 段的目錄；看過快速鍵就打勾；開新文件時換回原本的檢視", async () => {
  const { page, context, errors } = await open({ desktop: {} });
  await openGuide(page);
  await guide(page).waitFor();
  await viewIs(page, "preview");
  assert.equal(await guide(page).locator(".guide-pill").textContent(), "約 3 分鐘");
  const toc = await chips(page);
  assert.equal(toc.length, 7, JSON.stringify(toc));
  assert.match(toc[5], /團隊協作/);
  // 還沒連上：團隊協作只有一行說明與連線按鈕，沒有工作項目、Wiki 的按鈕。
  assert.equal(await guide(page).locator(".guide-slim a", { hasText: "連上 Azure DevOps…" }).count(), 1);
  assert.equal(await guide(page).locator('a[href="#do:workitems"]').count(), 0);
  // 還沒開資料夾：今天的筆記用不了，按鈕變灰，滑鼠移上去說明原因。
  const daily = guide(page).locator('a[href="#do:daily-note"]');
  assert.ok((await daily.getAttribute("class")).includes("guide-muted"));
  assert.match(await daily.getAttribute("title"), /先開啟一個資料夾/);

  const shortcuts = guide(page).locator('a[href="#do:show-shortcuts"]');
  assert.equal(await shortcuts.textContent(), "看快速鍵一覽");
  await shortcuts.click();
  await page.locator("dialog[open]", { hasText: "快速鍵" }).first().waitFor();
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => document.querySelector('a[href="#do:show-shortcuts"]')?.classList.contains("guide-done"));
  assert.equal(await shortcuts.textContent(), "✓ 看過快速鍵一覽");

  // 點目錄捲到那一段，並標出目前的段落。
  await guide(page).locator(".guide-chip", { hasText: "存檔與匯出" }).click();
  await page.waitForFunction(() => document.querySelector(".guide-chip.current")?.textContent?.includes("存檔與匯出"));

  await guide(page).locator('a[href="#do:new"]').click();
  await viewIs(page, "live");
  assert.deepEqual(errors, []);
  await context.close();
});

test("已經連上：團隊協作列出工作項目與 Wiki 的按鈕；開了資料夾的按鈕顯示「✓ 已開啟資料夾」", async () => {
  const { page, context, errors } = await open({
    desktop: {
      ado_account: { url: "https://ado.test/c", name: "王小明" },
      startup_target: { kind: "folder", path: "/notes", name: "notes" },
      list_dir: { $by: "path", values: { "/notes": [] } },
    },
  });
  await openGuide(page);
  await guide(page).waitFor();
  assert.equal(await guide(page).locator('a[href="#do:workitems"]').textContent(), "打開指派給我的工作項目");
  assert.equal(await guide(page).locator('a[href="#do:ado"]').count(), 0);
  assert.equal(await guide(page).locator(".guide-num").count(), 7);
  assert.equal(await guide(page).locator('a[href="#do:open-folder"]').textContent(), "✓ 已開啟資料夾");
  assert.ok(!(await guide(page).locator('a[href="#do:daily-note"]').getAttribute("class")).includes("guide-muted"));
  assert.deepEqual(errors, []);
  await context.close();
});

test("「編輯這份」換成即時預覽；網頁版沒有桌面版才有的段落", async () => {
  const { page, context, errors } = await open();
  await openGuide(page);
  await guide(page).waitFor();
  const toc = await chips(page);
  assert.equal(toc.length, 3, JSON.stringify(toc));
  await guide(page).locator('a[href="#do:edit"]').click();
  await viewIs(page, "live");
  assert.deepEqual(errors, []);
  await context.close();
});
