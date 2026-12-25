/**
 * 工作項目的說明、留言改到一半按 Esc 或「取消」：改過的先問，不會順手一按就把打的字丟掉；
 * 沒改過的直接收起來。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { calls, open } from "./helpers.mjs";

const ME = "王小明";
const ITEM = {
  project: "產品", assignedTo: ME, changed: "2026-10-30T00:00:00Z", priority: 2, kind: "Task",
  id: 42, title: "修正登入", state: "Active", webUrl: "https://ado.test/c/產品/_workitems/edit/42", createdBy: ME,
  area: "產品", iteration: "產品", tags: [], description: "<p>原本</p>", details: null, rev: 3, relations: [], attachments: [],
  comments: [{ id: 7, author: ME, date: "2026-10-30T00:00:00Z", text: "<p>第一版</p>" }],
};

async function start() {
  const s = await open({ desktop: { ado_account: { url: "https://ado.test/c", name: ME }, ado_work_item_rev: 3, ado_work_item: ITEM } });
  const { page } = s;
  await page.keyboard.press("Control+P");
  await page.locator("dialog[open] input").first().fill("#42");
  await page.locator("dialog[open] [role=option]").first().waitFor();
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => document.querySelector(".ado-hero h1")?.textContent.includes("修正登入"));
  return s;
}
const updates = async (page) => (await calls(page)).filter((c) => c.cmd === "ado_work_item_update" || c.cmd === "ado_work_item_comment_update");
const ask = (page) => page.locator("dialog[open].choice");
const focused = (page) => page.evaluate(() => document.activeElement?.textContent);

test("說明：沒改過按 Esc 直接收起來；改過的先問，選「繼續編輯」內容都還在，選「放棄修改」才丟掉", async () => {
  const { page, context, errors } = await start();
  const sec = page.locator('.ado-sec[data-kind="desc"]');
  const editor = sec.locator(".ado-edit .cm-content");

  // 沒改過：不用問。
  await sec.locator(".ado-sec-edit").click();
  await editor.waitFor();
  await page.keyboard.press("Escape");
  await editor.waitFor({ state: "detached" });
  assert.equal(await ask(page).count(), 0);

  // 改過：按 Esc 先問，預設停在「繼續編輯」。
  await sec.locator(".ado-sec-edit").click();
  await editor.waitFor();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("，我花了十分鐘寫的補充");
  await page.keyboard.press("Escape");
  await ask(page).waitFor();
  assert.equal(await ask(page).locator("h2").textContent(), "要放棄還沒儲存的修改嗎？");
  assert.match(await ask(page).locator("p").textContent(), /改過的內容會不見/);
  assert.equal(await focused(page), "繼續編輯");
  // 在對話框裡再按一次 Esc：回到編輯框，打的字都在，可以接著打。
  await page.keyboard.press("Escape");
  await ask(page).waitFor({ state: "detached" });
  assert.equal((await editor.innerText()).trim(), "原本，我花了十分鐘寫的補充");
  await page.keyboard.type("！");
  assert.equal((await editor.innerText()).trim(), "原本，我花了十分鐘寫的補充！");

  // 「取消」按鈕也一樣；選「放棄修改」才丟掉。
  await sec.locator(".ado-edit button", { hasText: "取消" }).click();
  await ask(page).getByRole("button", { name: "放棄修改" }).click();
  await editor.waitFor({ state: "detached" });
  assert.match(await sec.innerText(), /原本/);
  assert.doesNotMatch(await sec.innerText(), /十分鐘/);
  // 丟掉之後再打開是原本的內容，不是剛才的草稿。
  await sec.locator(".ado-sec-edit").click();
  assert.equal((await editor.innerText()).trim(), "原本");
  assert.deepEqual(await updates(page), []);
  assert.deepEqual(errors, []);
  await context.close();
});

test("改留言：改過按 Esc 先問；沒改過直接收起來", async () => {
  const { page, context, errors } = await start();
  const editor = page.locator(".ado-comment-edit .cm-content");
  await page.locator(".ado-comment-tools button[title='編輯留言']").click();
  await editor.waitFor();
  await page.keyboard.press("Escape");
  await editor.waitFor({ state: "detached" });
  assert.equal(await ask(page).count(), 0);

  await page.locator(".ado-comment-tools button[title='編輯留言']").click();
  await editor.waitFor();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("，第二版");
  await page.keyboard.press("Escape");
  assert.equal(await ask(page).locator("p").textContent(), "這則留言改過的內容會不見。");
  await ask(page).getByRole("button", { name: "繼續編輯" }).click();
  assert.equal((await editor.innerText()).trim(), "第一版，第二版");
  await page.locator(".ado-comment-edit button", { hasText: "取消" }).click();
  await ask(page).getByRole("button", { name: "放棄修改" }).click();
  await editor.waitFor({ state: "detached" });
  assert.match(await page.locator('.ado-sec[data-kind="comments"]').innerText(), /第一版/);
  assert.deepEqual(await updates(page), []);
  assert.deepEqual(errors, []);
  await context.close();
});
