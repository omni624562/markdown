/**
 * 工作項目編輯框：和改文件一樣的即時預覽（沒有游標的行藏起 ** 等符號），上方的格式工具列（粗體、清單、連結…）、
 * Ctrl+B / Ctrl+K 快捷鍵；打 # 跳出工作項目清單，選了顯示成看得到標題的標籤，存回去是工作項目連結。
 * 留言框展開時也有同一條工具列。用假的原生端（見 helpers.mjs）。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { calls, open } from "./helpers.mjs";

const base = { project: "產品", assignedTo: "王小明", changed: "2026-12-01T00:00:00Z", priority: 2 };
const ITEM = { ...base, id: 4310, title: "首頁圖片改用延遲載入", state: "Active", kind: "Task", webUrl: "https://ado.test/c/產品/_workitems/edit/4310" };
const BUG = { ...base, id: 4302, title: "首頁輪播圖在手機上跑版", state: "Active", kind: "Bug", webUrl: "https://ado.test/c/產品/_workitems/edit/4302" };
const STORY = { ...base, id: 4218, title: "首頁效能調整", state: "Active", kind: "User Story", webUrl: "https://ado.test/c/產品/_workitems/edit/4218" };
const DETAIL = {
  ...ITEM,
  createdBy: "王小明",
  area: "產品",
  iteration: "產品",
  tags: [],
  description: "<p>首頁圖片太大</p>",
  details: null,
  rev: 3,
  relations: [],
  attachments: [],
  comments: [],
};
const desktop = {
  ado_account: { url: "https://ado.test/c", name: "王小明" },
  ado_work_items: { $by: "search", values: { "": [ITEM, BUG], "4310": [ITEM], 首頁: [BUG, STORY] } },
  ado_work_item: DETAIL,
  ado_project_members: [[]],
};

async function openItem(page) {
  await page.keyboard.press("Control+P");
  await page.locator("dialog[open] input").first().fill("#4310");
  await page.locator("dialog[open] [role=option]").first().waitFor();
  await page.keyboard.press("Enter");
  await page.locator('.ado-sec[data-kind="desc"] .ado-sec-edit').waitFor();
}

test("說明的編輯框：即時預覽、工具列、快捷鍵；打 # 選工作項目變成標籤，存回去是工作項目連結", async () => {
  const { page, context, errors } = await open({ desktop });
  await openItem(page);
  await page.locator('.ado-sec[data-kind="desc"] .ado-sec-edit').click();
  const box = page.locator('.ado-sec[data-kind="desc"] .md-edit');
  const field = box.locator(".md-field");
  const text = field.locator(".cm-content");
  const value = () => field.evaluate((el) => el.value);
  await text.waitFor();
  // 工具列：四組按鈕，名稱與快捷鍵在滑鼠提示。
  const labels = await box.locator(".md-tool").evaluateAll((bs) => bs.map((b) => b.getAttribute("aria-label")));
  assert.deepEqual(labels, [
    "粗體（Ctrl+B）",
    "斜體（Ctrl+I）",
    "刪除線",
    "項目清單",
    "編號清單",
    "減少縮排",
    "增加縮排",
    "程式碼",
    "連結（Ctrl+K）",
    "插入圖片…",
    "表格",
    "提及同事（@）",
    "連結工作項目（#）",
  ]);
  assert.equal(await value(), "首頁圖片太大");

  // 選「圖片」按粗體；再按 Ctrl+B 拿掉，Ctrl+Z 復原回粗體。
  await field.evaluate((el) => el.setSelectionRange(2, 4));
  await box.locator('[data-tool="bold"]').click();
  assert.equal(await value(), "首頁**圖片**太大");
  await text.press("Control+b");
  assert.equal(await value(), "首頁圖片太大");
  await text.press("Control+z");
  assert.equal(await value(), "首頁**圖片**太大");

  // 下一行：項目清單，按 # 找工作項目（打標題的一部分），Enter 選。
  await text.press("End");
  await text.press("Enter");
  await text.pressSequentially("和");
  await box.locator('[data-tool="ul"]').click();
  await text.press("End");
  await box.locator('[data-tool="hash"]').click();
  await text.pressSequentially("首頁");
  const list = page.locator(".wi-hash-list:not([hidden])");
  await list.locator("li .mention-name", { hasText: "首頁效能調整" }).waitFor();
  assert.deepEqual(await list.locator("li .mention-name").allTextContents(), ["首頁輪播圖在手機上跑版", "首頁效能調整"]);
  await text.press("Enter");
  assert.equal(await value(), "首頁**圖片**太大\n- 和#4302 ");

  // Ctrl+K：選文字變成連結，選取「網址」。
  await text.pressSequentially("一起看");
  const len = (await value()).length;
  await field.evaluate((el, n) => el.setSelectionRange(n - 3, n), len);
  await text.press("Control+k");
  assert.equal(await value(), "首頁**圖片**太大\n- 和#4302 [一起看](網址)");
  assert.equal(await field.evaluate((el) => el.value.slice(el.selectionStart, el.selectionEnd)), "網址");
  await text.press("Control+z");

  // 即時預覽：沒有游標的那一行看起來是排好的樣子（** 藏起來、粗體）；#4302 是看得到標題的標籤。
  // 沒有另外的「預覽」切換。
  await field.evaluate((el) => el.setSelectionRange(el.value.length, el.value.length));
  assert.equal(await box.locator(".cm-line").first().textContent(), "首頁圖片太大");
  await box.locator(".cm-line").first().locator(".cm-lp-strong", { hasText: "圖片" }).waitFor();
  const chip = box.locator(".md-field-wi");
  assert.equal(await chip.locator(".md-field-wi-title").textContent(), "首頁輪播圖在手機上跑版");
  assert.equal(await chip.locator("b").textContent(), "4302");
  assert.equal(await box.getByRole("button", { name: "預覽" }).count(), 0);
  // 標籤是一整塊：退格一次整個刪掉，復原回來。
  await field.evaluate((el) => {
    const n = el.value.indexOf("#4302") + 5;
    el.setSelectionRange(n, n);
  });
  await text.press("Backspace");
  assert.equal(await value(), "首頁**圖片**太大\n- 和 一起看");
  await text.press("Control+z");
  assert.equal(await value(), "首頁**圖片**太大\n- 和#4302 一起看");

  // 儲存：#4302 存成工作項目連結（和網頁版打 # 選的一樣）。
  await text.press("Control+Enter");
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "ado_work_item_update"));
  const change = (await calls(page)).find((c) => c.cmd === "ado_work_item_update").args.change;
  assert.match(change.description, /<strong>圖片<\/strong>/);
  assert.match(change.description, /<li>和<a href="https:\/\/ado\.test\/c\/產品\/_workitems\/edit\/4302" data-vss-mention="version:1\.0">#4302<\/a>/);
  assert.deepEqual(errors, []);
  await context.close();
});

test("留言框：收成一行時沒有工具列，展開後有；行首打 # 不會跳出清單（可能是標題）", async () => {
  const { page, context, errors } = await open({ desktop });
  await openItem(page);
  const compose = page.locator(".ado-compose:not(.ado-comment-edit)");
  assert.equal(await compose.locator(".md-toolbar").isVisible(), false);
  const text = compose.locator(".md-field .cm-content");
  await text.click();
  await compose.locator(".md-toolbar").waitFor();
  await text.pressSequentially("#");
  await page.waitForTimeout(300);
  assert.equal(await page.locator(".wi-hash-list:not([hidden])").count(), 0);
  // 沒打字時：列出指派給我的（不含正在看的這一個）。
  await text.pressSequentially(" 標題\n請看 #");
  await page.locator(".wi-hash-list:not([hidden]) li").first().waitFor();
  assert.deepEqual(errors, []);
  await context.close();
});

test("標題旁的錨點不會變成 [](#…)；前面幾行有 (#… 時打 @ 不會跳出 # 的清單", async () => {
  const junk = '<h2>要做的事<a href="#%e8%a6%81" class="anchor"></a><a href="#%e8%a6%81"></a></h2><ul><li>先改輪播</li></ul>';
  const { page, context, errors } = await open({ desktop: { ...desktop, ado_search_people: [[]], ado_work_item: { ...DETAIL, description: junk } } });
  await openItem(page);
  await page.locator('.ado-sec[data-kind="desc"] .ado-sec-edit').click();
  const field = page.locator('.ado-sec[data-kind="desc"] .md-field');
  await field.waitFor();
  assert.equal(await field.evaluate((el) => el.value), "## 要做的事\n\n- 先改輪播");
  // 就算內容裡留著舊的 `[](#…)`，在後面打 @ 也只跳出同事的清單。
  await field.evaluate((el) => {
    el.value = "## 背景[](#%e8%83%8c)\n\n";
    el.setSelectionRange(el.value.length, el.value.length);
  });
  await field.locator(".cm-content").pressSequentially("@王");
  await page.waitForTimeout(400);
  assert.equal(await page.locator(".wi-hash-list:not([hidden])").count(), 0);
  // 存回去：標題旁沒有錨點。
  await field.evaluate((el) => (el.value = "## 要做的事\n\n- 先改輪播圖"));
  await field.locator(".cm-content").press("Control+Enter");
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "ado_work_item_update"));
  const change = (await calls(page)).find((c) => c.cmd === "ado_work_item_update").args.change;
  assert.doesNotMatch(change.description, /class="anchor"/);
  assert.deepEqual(errors, []);
  await context.close();
});

test("編輯框裡別的網站上的圖片：照「封鎖遠端圖片」的設定，封鎖時不下載", async () => {
  for (const blockRemoteImages of [true, false]) {
    const DESC = '<p>現況</p><p><img src="https://tracker.test/a.png" alt="圖"></p><p>結尾</p>';
    const { page, context, errors, external } = await open({
      desktop: { ...desktop, ado_work_item: { ...DETAIL, description: DESC }, load_settings: JSON.stringify({ blockRemoteImages }) },
    });
    await openItem(page);
    external.length = 0;
    await page.locator('.ado-sec[data-kind="desc"] .ado-sec-edit').click();
    const field = page.locator('.ado-sec[data-kind="desc"] .md-edit .md-field');
    await field.locator(".cm-content").waitFor();
    assert.match(await field.evaluate((el) => el.value), /tracker\.test\/a\.png/);
    await page.waitForTimeout(300);
    assert.equal(external.some((url) => url.includes("tracker.test")), !blockRemoteImages);
    assert.deepEqual(errors.filter((e) => !/tracker\.test|ERR_/.test(String(e))), []);
    await context.close();
  }
});
