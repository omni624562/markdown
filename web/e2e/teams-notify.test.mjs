/**
 * 在 Teams 通知對方（app/teams-notify.ts）：工作項目上方的「Teams」列出建立者與指派的人（自己不列），
 * 選了就用 Teams 的連結打開對話、訊息已經寫好；狀態改成完成時通知上也有「在 Teams 通知…」；
 * 找不到對方的信箱時把訊息複製起來，提示自己在 Teams 找人貼上。都是自己的工作項目不放「Teams」。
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
const teamsUrl = async (page) => {
  await page.waitForFunction(() =>
    window.__fake.calls.some((c) => c.cmd === "open_external"),
  );
  return new URL(
    (await calls(page)).find((c) => c.cmd === "open_external").args.url,
  );
};

test("「Teams」列出建立者（自己不列），選了打開 Teams 跟對方的對話，訊息已經寫好", async () => {
  const { page, context, errors } = await openItem();
  await page.locator("button#wi-teams").click();
  const menu = page.locator("#wi-teams-popover:popover-open");
  await menu.waitFor();
  assert.deepEqual(await menu.locator("button").allTextContents(), [
    "李大同（建立者）",
  ]);
  await menu.locator("button", { hasText: "李大同" }).click();
  const url = await teamsUrl(page);
  assert.equal(
    (await calls(page)).find((c) => c.cmd === "ado_person_mail").args.name,
    "李大同",
  );
  assert.equal(
    url.origin + url.pathname,
    "https://teams.microsoft.com/l/chat/0/0",
  );
  assert.equal(url.searchParams.get("users"), "datong@contoso.test");
  assert.equal(
    url.searchParams.get("message"),
    "User Story 4218「產品首頁效能調整」目前的狀態是 Active。\nhttps://ado.test/c/產品/_workitems/edit/4218",
  );
  assert.deepEqual(errors, []);
  await context.close();
});

test("狀態改成完成：通知上有「在 Teams 通知李大同」，訊息寫「已完成」", async () => {
  const { page, context, errors } = await openItem({
    ado_work_item: [detail(), detail(), detail({ state: "Closed", rev: 4 })],
  });
  await page.locator("button#wi-edit-state").click();
  await page
    .locator("#wi-edit-state-popover:popover-open button", {
      hasText: "Closed",
    })
    .click();
  const action = page.locator(".toast button", {
    hasText: "在 Teams 通知李大同",
  });
  await action.waitFor();
  await action.click();
  const url = await teamsUrl(page);
  assert.match(
    url.searchParams.get("message"),
    /^User Story 4218「產品首頁效能調整」已完成。\n/,
  );
  assert.deepEqual(errors, []);
  await context.close();
});

test("找不到對方的信箱：提示在 Teams 自己找人，可以打開 Teams；指派給別人時兩個人都列出", async () => {
  const { page, context, errors } = await openItem({
    ado_person_mail: null,
    ado_work_item: detail({ assignedTo: "陳美玲" }),
  });
  await page.locator("button#wi-teams").click();
  const menu = page.locator("#wi-teams-popover:popover-open");
  await menu.waitFor();
  assert.deepEqual(await menu.locator("button").allTextContents(), [
    "李大同（建立者）",
    "陳美玲（指派給）",
  ]);
  await menu.locator("button", { hasText: "陳美玲" }).click();
  const hint = page.locator(".toast", { hasText: "找不到陳美玲的信箱" });
  await hint.waitFor();
  await hint.locator("button", { hasText: "打開 Teams" }).click();
  assert.equal((await teamsUrl(page)).href, "https://teams.microsoft.com/");
  assert.deepEqual(errors, []);
  await context.close();
});

test("建立者、指派的人都是自己：不放「Teams」", async () => {
  const { page, context, errors } = await openItem({
    ado_work_item: detail({ createdBy: "王小明" }),
  });
  await page.locator("button#wi-edit-state").waitFor();
  assert.equal(await page.locator("button#wi-teams").count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
});
