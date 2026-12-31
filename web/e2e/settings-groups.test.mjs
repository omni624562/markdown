/**
 * 設定的分群（ui/settings-dialog.ts、ui/settings-services.ts）：左邊分成「文件、介面、服務、系統」四組；
 * Git、Azure DevOps、遠端資料夾與 AI 各自的頁從「連線與 AI」的卡片進去（開關、狀態、「設定…」），左邊不再一個服務佔一格。
 * 用假的原生端（見 helpers.mjs），時間固定在台灣時間 2026-12-03。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { open } from "./helpers.mjs";

const TZ = "Asia/Taipei";
const NOW = new Date("2026-12-03T10:00:00+08:00");
const ACCOUNT = { url: "https://ado.test/tfs", name: "王小明" };

async function settings(page) {
  await page.keyboard.press("Control+Shift+P");
  await page.locator("dialog[open] input").first().fill("設定");
  await page.keyboard.press("Enter");
  const dialog = page.locator("dialog.settings[open]");
  await dialog.locator(".settings-body").waitFor();
  return dialog;
}
const card = (dialog, name) => dialog.locator(".service-card", { hasText: name });
const current = (dialog) => dialog.locator("section[data-current] h3").textContent();

test("設定：左邊分成四組，同一件事在同一頁；舊的分類名稱還找得到", async () => {
  const { page, context, errors } = await open({ desktop: {} });
  const dialog = await settings(page);
  // 小標題與它下面的分類（服務各自的頁不列在左邊）。
  const nav = await dialog.locator(".settings-nav").evaluate((el) =>
    [...el.children].filter((c) => c.getClientRects().length).map((c) => (c.classList.contains("settings-nav-heading") ? `# ${c.textContent}` : c.textContent)),
  );
  assert.deepEqual(nav, ["# 文件", "編輯與輸入", "預覽與圖表", "每日筆記", "# 介面", "外觀", "版面", "語言與啟動", "# 服務", "Git", "連線與 AI", "# 系統", "隱私與安全", "更新與關於"]);

  const groups = () => dialog.locator("section[data-current] .settings-group-title:visible").allTextContents();
  // 自動存檔和打字、貼上放一起；版面的選項分成幾組，不再是一長串。
  assert.deepEqual(await groups(), ["新文件", "輸入輔助", "貼上", "存檔"]);
  await dialog.locator("[role=tab]", { hasText: "版面" }).click();
  assert.deepEqual(await groups(), ["大小與間距", "工作項目與 Wiki", "視窗與工具列", "左側圖示列"]);
  await dialog.locator("[role=tab]", { hasText: "語言與啟動" }).click();
  assert.deepEqual(await groups(), ["語言", "背景執行"]);
  // 重設所有設定在「更新與關於」；清除這台電腦上的資料在「隱私與安全」。
  await dialog.locator("[role=tab]", { hasText: "隱私與安全" }).click();
  assert.deepEqual(await groups(), ["從外面進來的內容", "這台電腦上的資料"]);
  await dialog.locator("[role=tab]", { hasText: "更新與關於" }).click();
  assert.ok((await groups()).includes("重設"));

  // 方向鍵只在左邊看得到的分類之間移動：「語言與啟動」往下是「Git」、「連線與 AI」，再往下是「隱私與安全」。
  await dialog.locator("[role=tab]", { hasText: "語言與啟動" }).click();
  await page.keyboard.press("ArrowDown");
  assert.equal(await current(dialog), "Git");
  await page.keyboard.press("ArrowDown");
  assert.equal(await current(dialog), "連線與 AI");
  await page.keyboard.press("ArrowDown");
  assert.equal(await current(dialog), "隱私與安全");

  // 搜尋：服務頁裡的選項也找得到；清掉後回到原本那一頁。
  await dialog.locator(".settings-search").fill("同步頻率");
  assert.deepEqual(await dialog.locator("section:not([hidden]) h3").allTextContents(), ["Git"]);
  assert.equal(await dialog.locator(".settings-up:visible").count(), 0, "搜尋結果裡不放「‹ 連線與 AI」");
  await dialog.locator(".settings-search").fill("");
  assert.equal(await current(dialog), "隱私與安全");
  assert.deepEqual(errors, []);
  await context.close();
});

test("設定 → 連線與 AI：每個服務一張卡片，看得到狀態；「設定…」進到那一頁，「‹ 連線與 AI」回來", async () => {
  const { page, context, errors } = await open({
    desktop: { ado_account: ACCOUNT, ado_connect: ACCOUNT, ado_work_items: [[]], ado_work_items_due: [[]], github_account: { login: "wang", id: 1, name: null } },
    timezoneId: TZ,
    now: NOW,
  });
  const dialog = await settings(page);
  await dialog.locator("[role=tab]", { hasText: "連線與 AI" }).click();
  assert.deepEqual(await dialog.locator("section[data-current] .settings-group-title").allTextContents(), ["連線", "AI"]);
  assert.deepEqual(await dialog.locator(".service-card strong").allTextContents(), ["GitHub", "Azure DevOps", "遠端資料夾", "AI 協作", "Claude API 助理", "地端模型"]);
  const status = (name) => card(dialog, name).locator(".service-status").textContent();
  assert.equal(await status("GitHub"), "wang");
  assert.equal(await status("Azure DevOps"), "已連線 ado.test");
  // 開著或關著看開關就知道：卡片上不再寫「已啟用」「關閉」，只留開關說不了的事（帳號、伺服器）。
  assert.equal(await card(dialog, "遠端資料夾").locator(".service-status").isVisible(), false);
  assert.equal(await card(dialog, "AI 協作").locator(".service-status").isVisible(), false);
  assert.ok(await card(dialog, "AI 協作").evaluate((el) => el.classList.contains("is-off")));
  // 卡片排在視窗裡，不會被切掉。
  const body = await dialog.locator(".settings-body").boundingBox();
  for (const box of await dialog.locator(".service-card").evaluateAll((els) => els.map((el) => el.getBoundingClientRect().toJSON()))) {
    assert.ok(box.left >= body.x && box.right <= body.x + body.width + 1, JSON.stringify(box));
  }

  // 「設定…」進到那一頁；左邊標在「連線與 AI」上，頁面上方可以回來。
  await card(dialog, "Azure DevOps").getByRole("button", { name: "設定" }).click();
  assert.equal(await current(dialog), "Azure DevOps");
  assert.match(await dialog.locator("[role=tab].has-current").textContent(), /連線與 AI/);
  assert.equal(await dialog.locator("[role=tab].has-current").evaluate((el) => el === document.activeElement), true, "焦點在左邊的「連線與 AI」");
  // 這一頁最上面是開關，和卡片上的是同一個設定。
  assert.equal(await dialog.locator("section[data-current] .settings-row label").first().textContent(), "使用 Azure DevOps");
  assert.equal(await dialog.locator("#setting-adoEnabled").isChecked(), true);

  // 權杖快到期：回到總覽，卡片直接顯示。
  await dialog.locator("#setting-ado-pat-expiry").fill("2026-12-08");
  await dialog.locator("#setting-ado-pat-expiry").dispatchEvent("change");
  await dialog.locator("section[data-current] .settings-up").click();
  assert.equal(await current(dialog), "連線與 AI");
  const pat = card(dialog, "Azure DevOps").locator(".service-status");
  assert.match(await pat.textContent(), /5 天後到期/);
  assert.equal(await pat.getAttribute("data-tone"), "warn");

  // 遠端資料夾有自己的頁：連線的按鈕和指令面板的指令做同一件事。
  await card(dialog, "遠端資料夾").getByRole("button", { name: "設定" }).click();
  assert.deepEqual(await dialog.locator("section[data-current] .settings-row label").allTextContents(), ["使用遠端資料夾", "WebDAV", "SSH"]);
  await dialog.locator("#setting-remote-webdav").click();
  await page.locator("dialog[open]:not(.settings)").waitFor();
  assert.equal(await page.locator("dialog.settings[open]").count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test("設定 → 連線與 AI：卡片上的開關和那一頁的開關是同一個", async () => {
  const { page, context, errors } = await open({ desktop: { confirm_setting: true } });
  const dialog = await settings(page);
  await dialog.locator("[role=tab]", { hasText: "連線與 AI" }).click();
  const sw = card(dialog, "AI 協作").getByRole("switch");
  assert.equal(await sw.isChecked(), false);
  await sw.click();
  await page.waitForFunction(() => [...document.querySelectorAll(".service-card")].some((c) => c.textContent.includes("AI 協作") && !c.classList.contains("is-off")));
  await card(dialog, "AI 協作").getByRole("button", { name: "設定" }).click();
  assert.equal(await dialog.locator("#setting-aiEnabled").isChecked(), true);
  // 在那一頁關掉，卡片跟著變。
  await dialog.locator("#setting-aiEnabled").click();
  await dialog.locator("section[data-current] .settings-up").click();
  assert.equal(await sw.isChecked(), false);
  assert.ok(await card(dialog, "AI 協作").evaluate((el) => el.classList.contains("is-off")));
  assert.deepEqual(errors, []);
  await context.close();
});

test("設定 → 連線與 AI：在卡片上開關整合功能不會重新載入（畫面不閃），關閉設定時才套用；切回原本的就不用", async () => {
  const { page, context, errors } = await open({ desktop: {} });
  const dialog = await settings(page);
  await dialog.locator("[role=tab]", { hasText: "連線與 AI" }).click();
  await page.evaluate(() => (window.__before = true));
  const sw = card(dialog, "遠端資料夾").getByRole("switch");
  const was = await sw.isChecked();
  await sw.click();
  await page.waitForTimeout(600);
  // 沒有重新載入：頁面上的記號還在，設定還開著，卡片的狀態跟著變。
  assert.equal(await page.evaluate(() => window.__before), true);
  assert.equal(await current(dialog), "連線與 AI");
  assert.equal(await card(dialog, "遠端資料夾").evaluate((el) => el.classList.contains("is-off")), was);
  // 切回原本的：關閉設定也不用重新載入。
  await sw.click();
  await page.keyboard.press("Escape");
  await page.waitForTimeout(600);
  assert.equal(await page.evaluate(() => window.__before), true);
  // 改了之後關閉設定：這時才重新載入，載入後不會自己再打開設定。
  const again = await settings(page);
  await again.locator("[role=tab]", { hasText: "連線與 AI" }).click();
  await card(again, "遠端資料夾").getByRole("switch").click();
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !window.__before);
  await page.locator(".cm-content").first().waitFor();
  await page.waitForTimeout(500);
  assert.equal(await page.locator("dialog.settings[open]").count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test("設定：在功能自己那一頁開關、或剛打開就按「設定…」，都不會重新載入；按「現在套用」才載入並回到那一頁", async () => {
  const { page, context, errors } = await open({ desktop: { load_settings: JSON.stringify({ adoEnabled: false }) } });
  const dialog = await settings(page);
  await dialog.locator("[role=tab]", { hasText: "連線與 AI" }).click();
  await page.evaluate(() => (window.__before = true));
  // GitHub 開著：進它那一頁，在那一頁關掉再打開。畫面不重新載入，關掉時下面的設定收起來。
  await card(dialog, "GitHub").getByRole("button", { name: "設定" }).click();
  const section = dialog.locator("section[data-current]");
  const below = () => section.locator(":scope > .feature-switch ~ *:not(.feature-note)").evaluateAll((list) => list.filter((e) => e.offsetParent).length);
  assert.ok((await below()) > 0, "開著時看得到這一頁的設定");
  await dialog.locator("#setting-githubEnabled").click();
  await page.waitForTimeout(500);
  assert.equal(await page.evaluate(() => window.__before), true);
  assert.equal(await below(), 0);
  await dialog.locator("#setting-githubEnabled").click();
  assert.ok((await below()) > 0);
  assert.equal(await section.locator(".feature-note").isVisible(), false);
  // Azure DevOps 原本關著：在卡片上打開再按「設定…」，也不重新載入；那一頁說明一句。
  await section.locator(".settings-up").click();
  await card(dialog, "Azure DevOps").getByRole("switch").click();
  await card(dialog, "Azure DevOps").getByRole("button", { name: "設定" }).click();
  await page.waitForTimeout(500);
  assert.equal(await page.evaluate(() => window.__before), true);
  assert.equal(await current(dialog), "Azure DevOps");
  const note = dialog.locator("section[data-current] .feature-note");
  assert.match(await note.innerText(), /關閉設定後就能使用/);
  // 「現在套用」：重新載入，回到這一頁，說明不見了。
  await note.getByRole("button", { name: "現在套用" }).click();
  await page.waitForFunction(() => !window.__before);
  await page.locator("dialog.settings[open] section[data-current]").waitFor();
  assert.equal(await current(page.locator("dialog.settings[open]")), "Azure DevOps");
  assert.equal(await page.locator("dialog.settings[open] section[data-current] .feature-note").isVisible(), false);
  assert.deepEqual(errors, []);
  await context.close();
});

test("設定（網頁版）：只有一個服務時不放總覽，「AI 協作」直接列在左邊", async () => {
  const { page, context, errors } = await open();
  await page.locator(".cm-content").focus();
  await page.keyboard.press("Control+,");
  const dialog = page.locator("dialog.settings[open]");
  await dialog.locator(".settings-body").waitFor();
  const tabs = await dialog.locator("[role=tab]:visible").allTextContents();
  assert.deepEqual(tabs, ["編輯與輸入", "預覽與圖表", "外觀", "版面", "語言", "AI 協作", "隱私與安全", "更新與關於"]);
  await dialog.locator("[role=tab]", { hasText: "AI 協作" }).click();
  assert.equal(await dialog.locator(".settings-up").count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
});
