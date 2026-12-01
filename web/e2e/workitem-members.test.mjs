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
/** 「我的成員」組名右邊的按鈕。 */
const manage = async (page) => {
  await personButton(page).click();
  await page.locator(".multi-select-pop:popover-open").getByRole("button", { name: "新增、修改、移除成員…" }).click();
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
  const input = dialog.locator(".members-add input");
  for (const name of ["李大同", "陳大文", "李大同"]) {
    await input.fill(name);
    await input.press("Enter");
  }
  assert.deepEqual(await dialog.locator(".members-list li input").evaluateAll((els) => els.map((e) => e.value)), ["李大同", "陳大文"]);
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
  await manage(page);
  const dialog = page.locator("dialog.members-dialog[open]");
  await dialog.getByRole("button", { name: "移除「李大同」" }).click();
  await dialog.locator(".members-add input").fill("林小美");
  await dialog.locator(".members-add input").press("Enter");
  assert.deepEqual(await dialog.locator("#members-suggestions option").evaluateAll((os) => os.map((o) => o.value)), ["王小明", "李大同"]);
  await dialog.getByRole("button", { name: "完成" }).click();
  await page.waitForFunction(() => window.__fake.calls.filter((c) => c.cmd === "ado_work_items").at(-1)?.args.filter?.people?.join() === "陳大文,林小美");
  f = await lastFilter(page);
  assert.deepEqual(f.people, ["陳大文", "林小美"]);
  assert.equal(await personButton(page).textContent(), "我的成員（2 人）");
  assert.deepEqual(errors, []);
  await context.close();
});

test("增修刪的入口在「我的成員」組名的右邊，人再多也在同一個地方；多的成員收起來，選單不會越來越長", async () => {
  const many = ["李大同", "陳大文", ...Array.from({ length: 28 }, (_, i) => `成員${String(i + 1).padStart(2, "0")}`)];
  const { page, context, errors } = await open({ desktop: desktop({ adoMembers: many }), viewport: { width: 900, height: 520 } });
  await ready(page);
  await personButton(page).click();
  const pop = page.locator(".multi-select-pop:popover-open");
  // 按鈕和組名同一行；選單裡沒有另一個意思一樣的選項。
  const head = pop.locator(".multi-select-group", { hasText: "我的成員" });
  assert.equal(await head.getByRole("button", { name: "新增、修改、移除成員…" }).count(), 1);
  assert.equal(await pop.getByText("新增、修改、移除成員…").count(), 0);
  // 只列「全部成員」和前 6 位，其餘收起來。
  const shown = await pop.locator(".multi-select-item:visible").allInnerTexts();
  assert.equal(shown.filter((x) => /^成員\d/.test(x.trim())).length, 4);
  assert.equal(await pop.locator(".multi-select-more").textContent(), "顯示其他 24 位");
  // 矮的視窗：整個選單在視窗內，最後一項選得到。
  const box = await pop.boundingBox();
  assert.ok(box && box.y >= 0 && box.y + box.height <= 520, JSON.stringify(box));
  await pop.getByText("建立者是…", { exact: true }).scrollIntoViewIfNeeded();
  assert.equal(await pop.getByText("建立者是…", { exact: true }).isVisible(), true);
  // 打字找：收起來的也找得到。
  await pop.locator(".multi-select-search").fill("成員20");
  assert.equal(await pop.locator(".multi-select-item:visible", { hasText: "成員20" }).count(), 1);
  await pop.locator(".multi-select-search").fill("");
  // 展開後全部列出；選了收起來的那一位，下次打開它還是列著。
  await pop.locator(".multi-select-more").click();
  await pop.getByText("成員28", { exact: true }).click();
  await page.waitForFunction(() => window.__fake.calls.filter((c) => c.cmd === "ado_work_items").at(-1)?.args.filter?.person === "成員28");
  await page.locator("#workitems-host .workitems-filters .multi-select").filter({ hasText: "成員28" }).first().click();
  assert.equal(await pop.locator(".multi-select-item:visible", { hasText: "成員28" }).count(), 1);
  await pop.getByRole("button", { name: "新增、修改、移除成員…" }).click();
  assert.equal(await page.locator("dialog.members-dialog[open]").isVisible(), true);
  assert.equal(await pop.count(), 0, "按了選單關上");
  assert.deepEqual(errors, []);
  await context.close();
});

test("名單裡的名字可以直接改，正在看的那一位跟著改", async () => {
  const { page, context, errors } = await open({ desktop: desktop({ adoMembers: ["李大同", "陳大文"] }) });
  await ready(page);
  await pick(page, "陳大文");
  await page.waitForFunction(() => window.__fake.calls.filter((c) => c.cmd === "ado_work_items").at(-1)?.args.filter?.person === "陳大文");
  await manage(page);
  const dialog = page.locator("dialog.members-dialog[open]");
  const row = () => dialog.getByRole("textbox", { name: "修改「陳大文」的名字" });
  const names = () => dialog.locator(".members-list li input").evaluateAll((els) => els.map((e) => e.value));
  // 改成已經有的名字：不接受，還原。
  await row().fill("李大同");
  await row().press("Enter");
  assert.equal(await dialog.locator(".members-note").textContent(), "「李大同」已經在名單裡。");
  assert.deepEqual(await names(), ["李大同", "陳大文"]);
  // Esc：不改，對話框還開著。
  await row().fill("打錯了");
  await row().press("Escape");
  assert.equal(await dialog.isVisible(), true);
  assert.deepEqual(await names(), ["李大同", "陳大文"]);
  // 真的改名：名單、正在用的條件、按鈕上的字都跟著改，並重新查。
  await row().fill("陳小文");
  await row().press("Enter");
  assert.equal(await dialog.locator(".members-note").textContent(), "已經把「陳大文」改成「陳小文」。");
  await dialog.getByRole("button", { name: "完成" }).click();
  await page.waitForFunction(() => window.__fake.calls.filter((c) => c.cmd === "ado_work_items").at(-1)?.args.filter?.person === "陳小文");
  assert.equal(await page.locator("#workitems-host .workitems-filters .multi-select").filter({ hasText: "陳小文" }).count(), 1);
  assert.equal(await page.locator("#workitems-host .workitems-person").isVisible(), false);
  assert.deepEqual(errors, []);
  await context.close();
});
