/**
 * 留言寫到一半時工作項目重畫（改了狀態）或切到別的分頁再回來：寫到一半的留言要還在。
 * 先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { calls, open } from "./helpers.mjs";

const COMMENT = { id: 7, author: "王小明", date: "2026-10-29T00:00:00Z", text: "<p>第一版</p>" };
const ITEM = {
  project: "產品", assignedTo: "王小明", changed: "2026-10-30T00:00:00Z", priority: 2, kind: "Task",
  id: 42, title: "修正登入", state: "Active", webUrl: "https://ado.test/c/產品/_workitems/edit/42", createdBy: "王小明",
  area: "產品", iteration: "產品", tags: [], description: "<p>原本</p>", details: null, rev: 3, relations: [], attachments: [], comments: [COMMENT],
};
const OTHER = { ...ITEM, id: 43, title: "另一個", webUrl: ITEM.webUrl.replace("42", "43"), comments: [] };
const DONE = { ...ITEM, state: "Resolved", rev: 4 };

async function openItem(page, id, title) {
  await page.keyboard.press("Control+P");
  await page.locator("dialog[open] input").first().fill(`#${id}`);
  await page.locator("dialog[open] [role=option]").first().waitFor();
  await page.keyboard.press("Enter");
  await page.waitForFunction((x) => document.querySelector(".ado-hero h1")?.textContent.includes(x), title);
}
const start = () =>
  open({
    desktop: {
      ado_account: { url: "https://ado.test/c", name: "王小明" },
      ado_work_item_states: [["Active", "Resolved"]],
      ado_work_item_rev: 3,
      ado_work_item: { $by: "id", values: { 42: ITEM, 43: OTHER } },
    },
  });
const respond = (page, item) =>
  page.evaluate((v) => {
    __fake.respond("ado_work_item", v);
    __fake.respond("ado_work_item_rev", v.rev);
  }, item);
/** 改狀態，等重畫完。 */
async function resolve(page) {
  await respond(page, DONE);
  await page.locator("button#wi-edit-state").click();
  await page.locator("#wi-edit-state-popover button", { hasText: "Resolved" }).click();
  await page.waitForFunction(() => /Resolved/.test(document.querySelector('.ado-fact[data-field="state"]')?.textContent ?? ""));
  await page.waitForTimeout(300);
}
const box = (page) => page.locator(".ado-compose:not(.ado-comment-edit) .cm-content");
const updates = async (page) => (await calls(page)).filter((c) => c.cmd === "ado_work_item_update").map((c) => c.args.change);

test("寫到一半改狀態、切換分頁：留言還在；送出後清空", async () => {
  const { page, context, errors } = await start();
  await openItem(page, 42, "修正登入");
  await box(page).click();
  await page.keyboard.type("寫到一半的留言");
  await page.waitForTimeout(100);
  await resolve(page);
  assert.equal((await box(page).innerText()).trim(), "寫到一半的留言");
  await respond(page, OTHER);
  await openItem(page, 43, "另一個");
  assert.doesNotMatch(await box(page).innerText(), /寫到一半/, "不會跑到別的工作項目");
  await respond(page, { ...DONE, rev: 5, priority: 1 });
  await page.locator("#tab-bar .tab-name", { hasText: "修正登入" }).first().click();
  await page.waitForFunction(() => /寫到一半的留言/.test(document.querySelector(".ado-compose .cm-content")?.textContent ?? ""));
  await page.locator(".ado-compose button", { hasText: "送出留言" }).click();
  await page.waitForFunction(() => window.__fake.calls.filter((c) => c.cmd === "ado_work_item_update").length === 2);
  assert.match((await updates(page))[1].comment, /寫到一半的留言/);
  await page.waitForTimeout(500);
  assert.doesNotMatch(await box(page).innerText(), /寫到一半的留言/);
  assert.deepEqual(errors, []);
  await context.close();
});

test("按取消：打了字的先問；選「繼續編輯」字都在，選「放棄留言」之後重畫不會又出現", async () => {
  const { page, context, errors } = await start();
  await openItem(page, 42, "修正登入");
  await box(page).click();
  await page.keyboard.type("不要了");
  await page.waitForTimeout(100);
  const ask = page.locator("dialog[open].choice");
  await page.locator(".ado-compose button", { hasText: "取消" }).click();
  assert.equal(await ask.locator("h2").textContent(), "要放棄這則還沒送出的留言嗎？");
  await ask.getByRole("button", { name: "繼續編輯" }).click();
  assert.match(await box(page).innerText(), /不要了/);
  await page.locator(".ado-compose button", { hasText: "取消" }).click();
  await ask.getByRole("button", { name: "放棄留言" }).click();
  await resolve(page);
  assert.doesNotMatch(await box(page).innerText(), /不要了/);
  assert.deepEqual(errors, []);
  await context.close();
});

test("修改自己的留言改到一半：重畫後接著改", async () => {
  const { page, context, errors } = await start();
  await openItem(page, 42, "修正登入");
  await page.locator(".ado-comment-tools button[title='編輯留言']").click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("，第二版");
  await page.waitForTimeout(100);
  await resolve(page);
  assert.equal((await page.locator(".ado-comment-edit .cm-content").innerText()).trim(), "第一版，第二版");
  assert.deepEqual(errors, []);
  await context.close();
});
