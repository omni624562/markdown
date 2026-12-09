/**
 * 在 Teams 通知對方（app/teams-notify.ts）：分頁右上角的「Teams」列出建立者與指派的人（自己不列），
 * 選了就用 Teams 的連結打開對話、訊息已經寫好；完成時標題下面出現「要在 Teams 告訴對方嗎？」，處理過就不再出現；
 * 入口只有右上角這一個（人名上不另外放）；找不到對方的信箱時把訊息複製起來，提示自己在 Teams 找人貼上。
 * 都是自己的工作項目：「Teams」照樣在同一個位置但變灰，點開說明沒有其他人可以通知；不出現完成時的提示列。
 * 用假的原生端（見 helpers.mjs）。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { calls, open } from "./helpers.mjs";

const ITEM = {
  id: 4218,
  title: "產品首頁效能調整",
  state: "Active",
  kind: "User Story",
  project: "產品",
  assignedTo: "王小明",
  changed: "2026-12-03T02:00:00Z",
  priority: 2,
  webUrl: "https://ado.test/c/產品/_workitems/edit/4218",
};
const detail = (more = {}) => ({
  ...ITEM,
  createdBy: "李大同",
  area: "產品",
  iteration: "產品",
  tags: [],
  description: null,
  details: null,
  rev: 3,
  relations: [],
  attachments: [],
  comments: [],
  ...more,
});
const desktop = (more = {}) => ({
  ado_account: { url: "https://ado.test/c", name: "王小明" },
  ado_work_items: [[ITEM]],
  ado_work_item: detail(),
  ado_work_item_states: [["New", "Active", "Closed"]],
  ado_work_item_update: null,
  ado_person_mail: "datong@contoso.test",
  open_external: null,
  ado_open_teams_chat: { how: "app", pasted: null },
  ...more,
});

async function openItem(more) {
  const opened = await open({ desktop: desktop(more) });
  const { page } = opened;
  await page.keyboard.press("Control+P");
  await page.locator("dialog[open] input").first().fill("#4218");
  await page.locator("dialog[open] [role=option]").first().waitFor();
  await page.keyboard.press("Enter");
  await page.waitForSelector(".ado-hero");
  return opened;
}
/** 打開對話的網址（網頁版；msteams: 的參數一樣，第一個測試另外檢查）。 */
const chatUrl = async (page, n = 1) => {
  await page.waitForFunction((n) => window.__fake.calls.filter((c) => c.cmd === "ado_open_teams_chat").length >= n, n);
  const args = (await calls(page)).filter((c) => c.cmd === "ado_open_teams_chat")[n - 1].args;
  return { web: new URL(args.webUrl), app: args.appUrl, paste: args.paste, name: args.name };
};
const teamsUrl = async (page) => {
  await page.waitForFunction(() =>
    window.__fake.calls.some((c) => c.cmd === "open_external"),
  );
  return new URL(
    (await calls(page)).find((c) => c.cmd === "open_external").args.url,
  );
};

const banner = (page) => page.locator(".ado-hero .wi-teams-banner");

test("右上角的「Teams」列出建立者（自己不列），選了打開 Teams 跟對方的對話，訊息自動貼上；屬性那一排沒有 Teams", async () => {
  const { page, context, errors } = await openItem({ ado_open_teams_chat: { how: "pasted", pasted: { ms: 900, by: "focus" } } });
  const button = page.locator("button#issue-teams");
  await button.waitFor();
  assert.equal(await page.locator('.ado-facts [data-field="teams"]').count(), 0);
  assert.equal(await banner(page).count(), 0, "還沒完成：沒有提示列");
  // 假的剪貼簿：記下複製的內容。
  await page.evaluate(() => {
    // 帶格式的剪貼簿：文字記在 __copied，HTML 記在 __html（測試的網址不是 https，沒有 ClipboardItem，自己補一個）。
    window.ClipboardItem ??= class {
      constructor(data) { this.data = data; }
      async getType(type) { return this.data[type]; }
    };
    const write = async ([item]) => {
      const [text, html] = await Promise.all(["text/plain", "text/html"].map(async (type) => (await item.getType(type)).text()));
      window.__copied = text;
      window.__html = html;
    };
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { write, writeText: async (v) => void (window.__copied = v) } });
  });
  await button.click();
  const menu = page.locator("#issue-teams-popover:popover-open");
  await menu.waitFor();
  assert.deepEqual(await menu.locator("button").allTextContents(), ["李大同（建立者）"]);
  await menu.locator("button", { hasText: "李大同" }).click();
  const { web: url, app, paste, name } = await chatUrl(page);
  // 對方的名字一起給原生端：Teams 本來就停在跟對方的對話時（標題是這個名字）不用等。
  assert.equal(name, "李大同");
  assert.equal((await calls(page)).find((c) => c.cmd === "ado_person_mail").args.name, "李大同");
  assert.equal(url.origin + url.pathname, "https://teams.microsoft.com/l/chat/0/0");
  // 裝了 Teams 時直接開 App：msteams: 網址不帶訊息，由 oMarker 等 Teams 出現後自動貼上（免得重複）。
  assert.equal(paste, true);
  const appUrl = new URL(app.replace("msteams:", "https://x.test"));
  assert.equal(app.startsWith("msteams:/l/chat/0/0?"), true);
  assert.equal(appUrl.searchParams.get("users"), "datong@contoso.test");
  assert.equal(appUrl.searchParams.has("message"), false);
  assert.equal(url.searchParams.get("users"), "datong@contoso.test");
  assert.equal(
    url.searchParams.get("message"),
    "▶️ 【狀態改為 Active】 User Story 4218「產品首頁效能調整」 https://ado.test/c/產品/_workitems/edit/4218",
  );
  // 貼進 Teams 時：第一行粗體的狀態，第二行類型、編號與標題，第三行連結。
  assert.equal(
    await page.evaluate(() => window.__html),
    '<p><b>▶️ 【狀態改為 Active】</b><br>📋 User Story 4218「產品首頁效能調整」<br>🔗 <a href="https://ado.test/c/產品/_workitems/edit/4218">打開工作項目</a></p>',
  );
  // 先複製起來再自動貼上；貼上後提醒看過再按送出，提示上可以再複製一次。
  const hint = page.locator(".toast", { hasText: "已打開跟李大同的對話並貼上訊息（Teams 出現後 0.9 秒，看到游標）：看過後在 Teams 按送出" });
  await hint.waitFor();
  assert.equal(await page.evaluate(() => window.__copied), url.searchParams.get("message"));
  await page.evaluate(() => (window.__copied = ""));
  await hint.locator("button", { hasText: "再複製一次" }).click();
  await page.locator(".toast", { hasText: "訊息已經複製，在 Teams 的輸入框按 Ctrl+V 貼上" }).waitFor();
  assert.equal(await page.evaluate(() => window.__copied), url.searchParams.get("message"));
  // 按第二次：連結不一樣（Teams 才會再把訊息帶進輸入框），訊息一樣。
  await button.click();
  await menu.waitFor();
  await menu.locator("button", { hasText: "李大同" }).click();
  const second = await chatUrl(page, 2);
  assert.notEqual(second.web.href, url.href);
  assert.equal(second.web.searchParams.get("message"), url.searchParams.get("message"));
  assert.deepEqual(errors, []);
  await context.close();
});

test("改成完成：標題下面出現「要在 Teams 告訴對方嗎？」，通知之後不再出現", async () => {
  const { page, context, errors } = await openItem({
    ado_work_item: [detail(), detail(), detail({ state: "Closed", reason: "Fixed", rev: 4 })],
  });
  await page.locator("button#wi-edit-state").click();
  await page.locator("#wi-edit-state-popover:popover-open button", { hasText: "Closed" }).click();
  await banner(page).waitFor();
  assert.match(await banner(page).textContent(), /^已完成。要在 Teams 告訴對方嗎？/);
  assert.deepEqual(await banner(page).locator("button").allTextContents(), ["通知 李大同（建立者）", "不用"]);
  await banner(page).locator("button", { hasText: "通知 李大同" }).click();
  const { web: url } = await chatUrl(page);
  assert.match(url.searchParams.get("message"), /^✅ 【Fixed】狀態改為 Closed User Story 4218「產品首頁效能調整」 https:\/\/ado\.test\//);
  assert.equal(await banner(page).count(), 0);
  // 重新整理之後也不再出現。
  await page.locator('.issue-actions button[aria-label="重新整理"]').click();
  await page.waitForFunction(() => window.__fake.calls.filter((c) => c.cmd === "ado_work_item").length >= 4);
  await page.locator("button#wi-edit-state").waitFor();
  assert.equal(await banner(page).count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test("打開已經完成的：有提示列，按「不用」收起來；重新打開（不是完成）後再完成又會出現", async () => {
  const { page, context, errors } = await openItem({
    ado_work_item: [detail({ state: "Closed" }), detail({ state: "Closed" }), detail({ state: "Active", rev: 4 }), detail({ state: "Closed", rev: 5 })],
  });
  await banner(page).waitFor();
  await banner(page).locator("button", { hasText: "不用" }).click();
  assert.equal(await banner(page).count(), 0);
  const refresh = page.locator('.issue-actions button[aria-label="重新整理"]');
  const loads = (n) => page.waitForFunction((n) => window.__fake.calls.filter((c) => c.cmd === "ado_work_item").length >= n, n);
  await refresh.click();
  await loads(3);
  await page.waitForFunction(() => document.querySelector('.ado-fact[data-field="state"], button#wi-edit-state')?.textContent?.includes("Active"));
  assert.equal(await banner(page).count(), 0);
  await refresh.click();
  await loads(4);
  await banner(page).waitFor();
  assert.equal(await page.locator("#issue-teams").isVisible(), true);
  assert.deepEqual(errors, []);
  await context.close();
});

test("Teams 只有右上角一個入口：人名上（「指派給」的選單、建立者）沒有；找不到信箱時提示在 Teams 自己找人", async () => {
  const { page, context, errors } = await openItem({
    ado_person_mail: null,
    ado_work_item: detail({ assignedTo: "陳美玲" }),
  });
  await page.locator("button#wi-edit-assignee").click();
  const menu = page.locator("#wi-edit-assignee-popover:popover-open");
  await menu.waitFor();
  const labels = await menu.locator("button").allTextContents();
  assert.equal(labels[0], "指派給我");
  assert.ok(!labels.some((l) => l.includes("Teams")), labels.join("、"));
  await page.keyboard.press("Escape");
  const creator = page.locator('.ado-hero-meta [data-field="creator"]');
  assert.match(await creator.textContent(), /建立者 李大同/);
  assert.equal(await creator.locator("button").count(), 0);

  // 右上角：兩個人都列出；找不到信箱時提示自己找人。
  await page.locator("button#issue-teams").click();
  const list = page.locator("#issue-teams-popover:popover-open");
  assert.deepEqual(await list.locator("button").allTextContents(), ["李大同（建立者）", "陳美玲（指派給）"]);
  await list.locator("button", { hasText: "陳美玲" }).click();
  const hint = page.locator(".toast", { hasText: "找不到陳美玲的信箱" });
  await hint.waitFor();
  await hint.locator("button", { hasText: "打開 Teams" }).click();
  assert.equal((await teamsUrl(page)).href, "https://teams.microsoft.com/");
  assert.deepEqual(errors, []);
  await context.close();
});

test("建立者、指派的人都是自己：「Teams」照樣在、變灰，點開說明沒有其他人可以通知；完成了也沒有提示列", async () => {
  const { page, context, errors } = await openItem({
    ado_work_item: detail({ createdBy: "王小明", state: "Closed" }),
  });
  await page.locator("button#wi-edit-state").waitFor();
  const button = page.locator("button#issue-teams");
  await button.waitFor();
  assert.equal(await button.evaluate((b) => b.classList.contains("is-empty")), true);
  assert.equal(await button.getAttribute("title"), "沒有其他人可以通知：建立者和被指派的人只有你自己");
  await button.click();
  const menu = page.locator("#issue-teams-popover:popover-open");
  await menu.waitFor();
  assert.equal(await menu.locator("button").count(), 0, "沒有可以選的人");
  assert.match(await menu.textContent(), /沒有其他人可以通知/);
  assert.equal(await banner(page).count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test("查過的信箱記起來：打開選單就先查好，再通知同一個人不用再查", async () => {
  const { page, context, errors } = await openItem({ ado_open_teams_chat: { how: "pasted", pasted: { ms: 900, by: "focus" } } });
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async () => {} } });
  });
  const button = page.locator("button#issue-teams");
  await button.click();
  const menu = page.locator("#issue-teams-popover:popover-open");
  await menu.waitFor();
  // 選單一打開就先查。
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "ado_person_mail"));
  await menu.locator("button", { hasText: "李大同" }).click();
  await chatUrl(page, 1);
  await button.click();
  await menu.waitFor();
  await menu.locator("button", { hasText: "李大同" }).click();
  const second = await chatUrl(page, 2);
  assert.equal(second.web.searchParams.get("users"), "datong@contoso.test");
  assert.equal((await calls(page)).filter((c) => c.cmd === "ado_person_mail").length, 1, "同一個人只查一次");
  assert.deepEqual(errors, []);
  await context.close();
});

test("等到上限才貼時，提示說是哪裡沒對上", async () => {
  const { page, context, errors } = await openItem({
    ado_open_teams_chat: { how: "pasted", pasted: { ms: 1500, by: "wait", focus: "same" } },
  });
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async () => {} } });
  });
  await page.locator("button#issue-teams").click();
  const menu = page.locator("#issue-teams-popover:popover-open");
  await menu.waitFor();
  await menu.locator("button", { hasText: "李大同" }).click();
  await page.locator(".toast", { hasText: "（Teams 出現後 1.5 秒，等到上限：游標還在原本的輸入框）" }).waitFor();
  assert.deepEqual(errors, []);
  await context.close();
});
