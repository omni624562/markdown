/**
 * 篩選的多選選單：全部勾著時按「全部」就全部取消，接著勾要看的幾項；一個都沒勾就關上時當作全部，
 * 下次打開又是全部勾著。用假的原生端（見 helpers.mjs）。
 * 先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { open } from "./helpers.mjs";

const item = (id, kind) => ({
  id,
  title: `工作 ${id}`,
  state: "Active",
  kind,
  project: "產品",
  assignedTo: "王小明",
  changed: "2026-11-01T00:00:00Z",
  priority: 2,
  webUrl: `https://ado.test/c/產品/_workitems/edit/${id}`,
});
const desktop = {
  ado_account: { url: "https://ado.test/c", name: "王小明" },
  ado_work_items: [[item(1, "Task"), item(2, "Bug")]],
  ado_work_item_filters: { projects: ["產品"], kinds: ["Bug", "Task", "User Story"], stateSets: [] },
  ado_work_item_scope: { areas: [], people: [] },
};

const checked = (pop) => pop.locator(".multi-select-list input").evaluateAll((ls) => ls.map((l) => l.checked));

test("多選篩選：按「全部」全部取消，勾要看的那幾項；都沒勾就關上時看全部", async () => {
  const { page, context, errors } = await open({ desktop });
  await page.click("#side-tab-workitems");
  await page.locator("#workitems-host .workitem-title", { hasText: "工作 1" }).waitFor();
  const button = page.locator('#workitems-host .multi-select[aria-label^="類型："]');
  await button.click();
  const pop = page.locator(".multi-select-pop:popover-open");
  const foot = pop.locator(".multi-select-foot");
  const all = pop.locator(".multi-select-all input");
  assert.deepEqual(await checked(pop), [true, true, true]);

  // 按「全部」：全部取消，底下寫出關上時看全部。
  await all.click();
  assert.deepEqual(await checked(pop), [false, false, false]);
  assert.equal(await all.isChecked(), false);
  assert.match(await foot.textContent(), /都沒勾：關上時看全部/);

  // 勾 Bug 再關上：只看 Bug。
  await pop.locator(".multi-select-list .multi-select-item", { hasText: "Bug" }).locator("input").click();
  assert.deepEqual(await checked(pop), [true, false, false]);
  assert.equal(await all.evaluate((el) => el.indeterminate), true);
  await page.keyboard.press("Escape");
  const lastKinds = () => page.evaluate(() => JSON.stringify(window.__fake.calls.filter((c) => c.cmd === "ado_work_items").at(-1)?.args.filter?.kinds ?? []));
  await page.waitForFunction(() => window.__fake.calls.filter((c) => c.cmd === "ado_work_items").at(-1)?.args.filter?.kinds?.join() === "Bug");
  assert.match(await button.textContent(), /Bug/);

  // 再打開取消 Bug（最後一個也可以取消），關上：回到全部。
  await button.click();
  await pop.locator(".multi-select-list .multi-select-item", { hasText: "Bug" }).locator("input").click();
  assert.deepEqual(await checked(pop), [false, false, false]);
  assert.match(await foot.textContent(), /都沒勾：關上時看全部/);
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !window.__fake.calls.filter((c) => c.cmd === "ado_work_items").at(-1)?.args.filter?.kinds?.length);
  assert.equal(await lastKinds(), "[]");
  assert.match(await button.textContent(), /所有類型/);

  // 下次打開又是全部勾著；再按「全部」一樣是全部取消、再按一次全部勾回來。
  await button.click();
  assert.deepEqual(await checked(pop), [true, true, true]);
  await all.click();
  assert.deepEqual(await checked(pop), [false, false, false]);
  await all.click();
  assert.deepEqual(await checked(pop), [true, true, true]);
  assert.match(await foot.textContent(), /全部/);
  assert.deepEqual(errors, []);
  await context.close();
});
