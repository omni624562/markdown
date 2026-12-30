/**
 * 在 Teams 通知對方（app/teams-notify.ts）：分頁右上角的「Teams」列出建立者與指派的人（自己不列），
 * 選了就用 Teams 的連結打開對話、訊息已經寫好；完成時標題下面出現「要在 Teams 告訴對方嗎？」，處理過就不再出現；
 * 入口只有右上角這一個（人名上不另外放）；找不到對方的信箱時把訊息複製起來，提示自己在 Teams 找人貼上。
 * 選單裡還有留言與修改紀錄裡的人（修改紀錄打開時才讀），最後是「其他人…」：用名字或帳號找任何人。
 * 都是自己的工作項目：「Teams」照樣在同一個位置，還是可以找其他人；不出現完成時的提示列。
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
  ado_work_item_history: [[]],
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
  assert.deepEqual(await menu.locator("button").allTextContents(), ["李大同（建立者）", "其他人…"]);
  assert.equal(await button.getAttribute("title"), null, "不放滑鼠提示");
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
  const hint = page.locator(".toast", { hasText: "已貼上訊息，看過後在 Teams 按送出" });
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
    ado_work_item: [detail(), detail({ state: "Closed", reason: "Fixed", rev: 4 })],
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
  await page.waitForFunction(() => window.__fake.calls.filter((c) => c.cmd === "ado_work_item").length >= 3);
  await page.locator("button#wi-edit-state").waitFor();
  assert.equal(await banner(page).count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test("打開已經完成的：有提示列，按「不用」收起來；重新打開（不是完成）後再完成又會出現", async () => {
  const { page, context, errors } = await openItem({
    ado_work_item: [detail({ state: "Closed" }), detail({ state: "Active", rev: 4 }), detail({ state: "Closed", rev: 5 })],
  });
  await banner(page).waitFor();
  await banner(page).locator("button", { hasText: "不用" }).click();
  assert.equal(await banner(page).count(), 0);
  const refresh = page.locator('.issue-actions button[aria-label="重新整理"]');
  const loads = (n) => page.waitForFunction((n) => window.__fake.calls.filter((c) => c.cmd === "ado_work_item").length >= n, n);
  await refresh.click();
  await loads(2);
  await page.waitForFunction(() => document.querySelector('.ado-fact[data-field="state"], button#wi-edit-state')?.textContent?.includes("Active"));
  assert.equal(await banner(page).count(), 0);
  await refresh.click();
  await loads(3);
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
  assert.deepEqual(await list.locator("button").allTextContents(), ["李大同（建立者）", "陳美玲（指派給）", "其他人…"]);
  await list.locator("button", { hasText: "陳美玲" }).click();
  const hint = page.locator(".toast", { hasText: "找不到陳美玲的信箱" });
  await hint.waitFor();
  await hint.locator("button", { hasText: "打開 Teams" }).click();
  assert.equal((await teamsUrl(page)).href, "https://teams.microsoft.com/");
  assert.deepEqual(errors, []);
  await context.close();
});

const rev = (n, author) => ({ rev: n, author, date: "2026-12-01T02:00:00Z", fields: [], comment: null, added: [], removed: [] });

test("留言與修改紀錄裡的人也可以通知：先列已經知道的、標「讀取中…」，讀到修改紀錄後補上；自己和已經列過的不重複", async () => {
  const { page, context, errors } = await openItem({
    ado_work_item: detail({
      assignedTo: "陳美玲",
      comments: [
        { id: 1, author: "張志豪", created: "2026-12-02T02:00:00Z", text: "<p>看過了</p>" },
        { id: 2, author: "王小明", created: "2026-12-02T03:00:00Z", text: "<p>好</p>" },
        { id: 3, author: "李大同", created: "2026-12-02T04:00:00Z", text: "<p>收到</p>" },
      ],
    }),
    ado_person_mail: "zhihao@contoso.test",
    // 修改紀錄讀得慢：選單先列留言的人，小標題標「讀取中…」。
    ado_work_item_history: [{ $delay: 1500, value: [rev(5, "林雅婷"), rev(4, "張志豪"), rev(3, "王小明"), rev(1, "李大同")] }],
  });
  const button = page.locator("button#issue-teams");
  await button.waitFor();
  assert.equal((await calls(page)).filter((c) => c.cmd === "ado_work_item_history").length, 0, "還沒打開選單：不讀修改紀錄");
  await button.click();
  const menu = page.locator("#issue-teams-popover:popover-open");
  await menu.waitFor();
  assert.deepEqual(await menu.locator("button").allTextContents(), ["李大同（建立者）", "陳美玲（指派給）", "張志豪（留言）", "其他人…"]);
  assert.match(await menu.textContent(), /留言與修改紀錄裡的人（讀取中…）/);
  // 讀到了：開著的選單補上修改紀錄裡的人，「讀取中…」拿掉。
  await page.waitForFunction(() => document.querySelector("#issue-teams-popover:popover-open")?.textContent.includes("林雅婷"));
  assert.deepEqual(await menu.locator("button").allTextContents(), [
    "李大同（建立者）",
    "陳美玲（指派給）",
    "張志豪（留言、改過）",
    "林雅婷（改過）",
    "其他人…",
  ]);
  assert.doesNotMatch(await menu.textContent(), /讀取中/);
  await menu.locator("button", { hasText: "張志豪" }).click();
  const url = await chatUrl(page);
  assert.equal(url.web.searchParams.get("users"), "zhihao@contoso.test");
  assert.equal(url.name, "張志豪");
  // 再打開：同一個修訂版本不重讀。
  await button.click();
  await menu.waitFor();
  assert.equal((await calls(page)).filter((c) => c.cmd === "ado_work_item_history").length, 1);
  assert.deepEqual(errors, []);
  await context.close();
});

test("「其他人…」：用名字或帳號找任何人；帳號就是信箱時不用再查；建立者、指派的人都是自己時也能找；完成了沒有提示列", async () => {
  const { page, context, errors } = await openItem({
    ado_work_item: detail({ createdBy: "王小明", state: "Closed" }),
    ado_search_people: [[{ name: "外部顧問", unique: "consultant@fabrikam.test", id: "" }], [{ name: "張志明", unique: "contoso\\zhiming", id: "" }]],
    ado_person_mail: "zhiming@contoso.test",
  });
  await page.locator("button#wi-edit-state").waitFor();
  const button = page.locator("button#issue-teams");
  await button.waitFor();
  assert.equal(await banner(page).count(), 0);
  await button.click();
  const menu = page.locator("#issue-teams-popover:popover-open");
  await menu.waitFor();
  assert.deepEqual(await menu.locator("button").allTextContents(), ["其他人…"]);
  await menu.locator("button", { hasText: "其他人…" }).click();
  const ask = page.locator("dialog[open]");
  assert.match(await ask.textContent(), /在 Teams 通知/);
  await ask.locator("input").fill("顧問");
  await page.keyboard.press("Enter");
  const first = await chatUrl(page);
  assert.equal(first.web.searchParams.get("users"), "consultant@fabrikam.test");
  assert.equal(first.name, "外部顧問");
  assert.equal((await calls(page)).find((c) => c.cmd === "ado_search_people").args.query, "顧問");
  assert.equal((await calls(page)).filter((c) => c.cmd === "ado_person_mail").length, 0, "帳號就是信箱：不用再查");

  // 帳號是「網域\\帳號」：照名字查信箱。
  await button.click();
  await menu.locator("button", { hasText: "其他人…" }).click();
  await page.locator("dialog[open] input").fill("志明");
  await page.keyboard.press("Enter");
  const second = await chatUrl(page, 2);
  assert.equal(second.web.searchParams.get("users"), "zhiming@contoso.test");
  assert.equal((await calls(page)).find((c) => c.cmd === "ado_person_mail").args.name, "張志明");
  assert.deepEqual(errors, []);
  await context.close();
});

test("查過的信箱記起來：打開選單就先查好，再通知同一個人不用再查", async () => {
  const { page, context, errors } = await openItem({ ado_open_teams_chat: { how: "pasted", pasted: { ms: 900, by: "focus" } } });
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async () => {} } });
  });
  // 很久以前查過、已經過期的另一個人。
  await page.evaluate(() => localStorage.setItem("md-editor:teams-mail", JSON.stringify({ ...JSON.parse(localStorage.getItem("md-editor:teams-mail") ?? "{}"), 陳美玲: { mail: "meiling@contoso.test", at: Date.now() - 40 * 86_400_000 } })));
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
  // 過期的順便拿掉，不會一直留在電腦上。
  assert.deepEqual(Object.keys(JSON.parse(await page.evaluate(() => localStorage.getItem("md-editor:teams-mail")))), ["李大同"]);
  assert.deepEqual(errors, []);
  await context.close();
});
