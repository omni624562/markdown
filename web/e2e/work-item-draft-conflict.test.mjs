/**
 * 工作項目的說明改到一半、切到別的分頁，這時別人也改了說明：切回來接著改時要說清楚，
 * 儲存前再問一次，不能默默蓋掉別人的內容。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { calls, open } from "./helpers.mjs";

const ITEM = {
  project: "產品", assignedTo: "王小明", changed: "2026-10-30T00:00:00Z", priority: 2, kind: "Task",
  id: 42, title: "修正登入", state: "Active", webUrl: "https://ado.test/c/產品/_workitems/edit/42", createdBy: "王小明",
  area: "產品", iteration: "產品", tags: [], description: "<p>原本</p>", details: null, rev: 3, relations: [], attachments: [], comments: [],
};
const OTHER = { ...ITEM, id: 43, title: "另一個", webUrl: ITEM.webUrl.replace("42", "43") };

async function openItem(page, id, title) {
  await page.keyboard.press("Control+P");
  await page.locator("dialog[open] input").first().fill(`#${id}`);
  await page.locator("dialog[open] [role=option]").first().waitFor();
  await page.keyboard.press("Enter");
  await page.waitForFunction((x) => document.querySelector(".ado-hero h1")?.textContent.includes(x), title);
}

/** 改說明改到一半、去看另一個工作項目，再回來；`next` 是回來時伺服器上的版本。 */
async function editAndReturn(next) {
  const s = await open({
    desktop: { ado_account: { url: "https://ado.test/c", name: "王小明" }, ado_work_item_rev: 3, ado_work_item: { $by: "id", values: { 42: ITEM, 43: OTHER } } },
  });
  const { page } = s;
  await openItem(page, 42, "修正登入");
  await page.locator('.ado-sec[data-kind="desc"] .ado-sec-edit').click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("，我加的");
  await openItem(page, 43, "另一個");
  await page.evaluate((v) => {
    __fake.respond("ado_work_item", v);
    __fake.respond("ado_work_item_rev", v.rev);
  }, next);
  await page.locator("#tab-bar .tab-name", { hasText: "修正登入" }).first().click();
  const sec = page.locator('.ado-sec[data-kind="desc"]');
  await sec.locator(".ado-edit .cm-content").waitFor();
  await page.waitForTimeout(600);
  return { ...s, sec };
}
const updates = async (page) => (await calls(page)).filter((c) => c.cmd === "ado_work_item_update").map((c) => c.args.change);

test("別人也改了說明：看得到最新的內容，儲存前先問", async () => {
  const { page, context, errors, sec } = await editAndReturn({ ...ITEM, rev: 4, description: "<p>原本</p><p>同事剛加的內容</p>" });
  assert.match(await sec.innerText(), /別人也改了這一段/);
  assert.match(await sec.locator(".ado-edit .cm-content").innerText(), /原本，我加的/);
  await sec.locator(".ado-edit-latest summary").click();
  assert.match(await sec.locator(".ado-edit-latest").innerText(), /同事剛加的內容/);
  const save = sec.locator("button", { hasText: "儲存" });
  // 取消：不送出，草稿還在。
  await save.click();
  await page.locator("dialog[open] button", { hasText: "取消" }).click();
  assert.deepEqual(await updates(page), []);
  assert.match(await sec.locator(".ado-edit .cm-content").innerText(), /我加的/);
  // 確定要蓋掉才送出。
  await save.click();
  await page.locator("dialog[open] button", { hasText: "用我的版本蓋掉" }).click();
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "ado_work_item_update"));
  assert.match((await updates(page))[0].description, /我加的/);
  assert.deepEqual(errors, []);
  await context.close();
});

test("只有別的欄位改了：照常接著改，儲存不多問", async () => {
  const { page, context, errors, sec } = await editAndReturn({ ...ITEM, rev: 4, priority: 1 });
  assert.doesNotMatch(await sec.innerText(), /別人也改了/);
  await sec.locator("button", { hasText: "儲存" }).click();
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "ado_work_item_update"));
  assert.equal(await page.locator("dialog[open]").count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
});
