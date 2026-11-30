/**
 * 工作項目篩選「人」的「我的成員」：常看的幾個人存成一份名單，選單裡直接選全部成員或其中一位，不用每次打名字。
 * 用假的原生端（見 helpers.mjs）。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { calls, open } from "./helpers.mjs";

const item = (id, title, who) => ({
  id,
  title,
  state: "Active",
  kind: "Task",
  project: "產品",
  assignedTo: who,
  changed: "2026-11-20T00:00:00Z",
  priority: 2,
  webUrl: `https://ado.test/c/產品/_workitems/edit/${id}`,
});
const desktop = (settings = {}) => ({
  ado_account: { url: "https://ado.test/c", name: "王小明" },
  ado_work_items: [[item(1, "登入頁面跑版", "李大同"), item(2, "匯出加上頁碼", "陳大文")]],
  ado_work_item_filters: { projects: ["產品"], kinds: ["Task", "Bug"], stateSets: [] },
  ado_work_item_scope: { areas: [], people: ["王小明", "李大同", "陳大文", "林小美"] },
  load_settings: JSON.stringify(settings),
  save_settings: null,
});
const personButton = (page) => page.locator("#workitems-host .workitems-filters .multi-select").filter({ hasText: /指派給我|所有人|我的成員|李大同|陳大文|指派給/ }).first();
const lastFilter = async (page) => (await calls(page)).filter((c) => c.cmd === "ado_work_items").at(-1)?.args.filter;
const ready = async (page) => {
  await page.click("#side-tab-workitems");
  await page.locator("#workitems-host .workitem", { hasText: "登入頁面跑版" }).first().waitFor();
};
const pick = async (page, name) => {
  await personButton(page).click();
  await page.locator(".multi-select-pop:not([hidden])").getByText(name, { exact: true }).click();
};

test("還沒有名單：選單最後是「建立我的成員…」，加了人之後多出「我的成員」一組；選全部成員就篩這幾個人", async () => {
  const { page, context, errors } = await open({ desktop: desktop() });
  await ready(page);
  await personButton(page).click();
  const pop = page.locator(".multi-select-pop:not([hidden])");
  assert.equal(await pop.getByText("全部成員", { exact: true }).count(), 0);
  await pop.getByText("建立我的成員…", { exact: true }).click();
  const dialog = page.locator("dialog.members-dialog[open]");
  await dialog.waitFor();
  // 輸入名字按 Enter 加入；重複的不加。
  const input = dialog.locator("input");
  for (const name of ["李大同", "陳大文", "李大同"]) {
    await input.fill(name);
    await input.press("Enter");
  }
  assert.deepEqual(await dialog.locator(".members-list li span").allTextContents(), ["李大同", "陳大文"]);
  assert.equal(await dialog.locator(".members-note").textContent(), "「李大同」已經在名單裡。");
  await dialog.getByRole("button", { name: "完成" }).click();
  await dialog.waitFor({ state: "hidden" });
  assert.equal(await personButton(page).textContent(), "指派給我", "只是管理名單：原本的條件不變");

  await pick(page, "全部成員");
  await page.waitForFunction(() => window.__fake.calls.filter((c) => c.cmd === "ado_work_items").at(-1)?.args.filter?.people?.length === 2);
  const f = await lastFilter(page);
  assert.deepEqual([f.role, f.person, f.people], ["assigned", "", ["李大同", "陳大文"]]);
  assert.equal(await personButton(page).textContent(), "我的成員（2 人）");
  assert.deepEqual(errors, []);
  await context.close();
});

test("已經有名單：直接選其中一位，不用打名字；名單改了，正在看的「全部成員」跟著重新篩選", async () => {
  const { page, context, errors } = await open({ desktop: desktop({ adoMembers: ["李大同", "陳大文"] }) });
  await ready(page);
  await pick(page, "陳大文");
  await page.waitForFunction(() => window.__fake.calls.filter((c) => c.cmd === "ado_work_items").at(-1)?.args.filter?.person === "陳大文");
  let f = await lastFilter(page);
  assert.deepEqual([f.role, f.person, f.people], ["assigned", "陳大文", []]);
  assert.equal(await personButton(page).textContent(), "陳大文");
  assert.equal(await page.locator("#workitems-host .workitems-person").isVisible(), false, "不用再打名字");

  await pick(page, "全部成員");
  await page.waitForFunction(() => window.__fake.calls.filter((c) => c.cmd === "ado_work_items").at(-1)?.args.filter?.people?.length === 2);
  // 管理名單：移除一位、加一位（建議名單裡有團隊成員）。
  await pick(page, "管理成員…");
  const dialog = page.locator("dialog.members-dialog[open]");
  await dialog.getByRole("button", { name: "移除「李大同」" }).click();
  await dialog.locator("input").fill("林小美");
  await dialog.locator("input").press("Enter");
  assert.deepEqual(await dialog.locator("#members-suggestions option").evaluateAll((os) => os.map((o) => o.value)), ["王小明", "李大同"]);
  await dialog.getByRole("button", { name: "完成" }).click();
  await page.waitForFunction(() => window.__fake.calls.filter((c) => c.cmd === "ado_work_items").at(-1)?.args.filter?.people?.join() === "陳大文,林小美");
  f = await lastFilter(page);
  assert.deepEqual(f.people, ["陳大文", "林小美"]);
  assert.equal(await personButton(page).textContent(), "我的成員（2 人）");
  assert.deepEqual(errors, []);
  await context.close();
});
