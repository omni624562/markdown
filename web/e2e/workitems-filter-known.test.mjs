/**
 * 工作項目面板的篩選選項（專案、類型、區域、Sprint）記得上次讀到的：重開之後選單馬上有選項、目前的 Sprint 馬上套用，
 * 不用等伺服器；讀到新的、有變才換上。用假的原生端（見 helpers.mjs）。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { open } from "./helpers.mjs";

const SLOW = 1500;
const item = (id, title) => ({ id, title, state: "Active", kind: "Task", project: "產品", assignedTo: "王小明", changed: "2026-11-14T00:00:00Z", priority: 2, webUrl: `https://ado.test/c/產品/_workitems/edit/${id}` });
const sprint = (n, start, finish, current = false) => ({ id: `it-${n}`, name: `Sprint ${n}`, path: `產品\\Sprint ${n}`, start, finish, current });
const desktop = {
  ado_account: { url: "https://ado.test/c", name: "王小明" },
  ado_work_items: [[item(1201, "登入頁面在窄螢幕跑版")]],
  ado_work_item_filters: { $delay: SLOW, value: { projects: ["產品", "平台"], kinds: ["Task", "Bug"] } },
  ado_work_item_scope: { $delay: SLOW, value: { areas: ["產品", "產品\\前端"], people: ["王小明", "李大同"] } },
  ado_teams: [[{ id: "team-1", name: "產品團隊", default: true, mine: true }]],
  ado_team_iterations: { $delay: SLOW, value: [sprint(46, "2026-11-03T00:00:00Z", "2026-11-09T00:00:00Z"), sprint(47, "2026-11-10T00:00:00Z", "2026-11-23T00:00:00Z", true)] },
};
const button = (page, label) => page.locator(`#workitems-host .multi-select[aria-label^="${label}："]`);
const options = async (page, label) => {
  await button(page, label).click();
  const pop = page.locator(".multi-select-pop:popover-open");
  await pop.waitFor();
  const text = await pop.textContent();
  const rows = await pop.locator(".multi-select-item").allTextContents();
  await page.keyboard.press("Escape");
  return { text, rows };
};

async function openList(page) {
  await page.locator("#side-tab-workitems").waitFor();
  await page.waitForTimeout(300);
  if (!(await page.locator("#workitems-host .workitem-title").first().isVisible())) await page.locator("#side-tab-workitems").click();
  await page.locator("#workitems-host .workitem-title").first().waitFor();
}

test("重開之後：專案、類型、Sprint 的選單馬上有上次的選項，不寫「讀取中…」", async () => {
  const { page, context, errors } = await open({ desktop, now: "2026-11-16T09:00:00+08:00", timezoneId: "Asia/Taipei" });
  await openList(page);
  // 第一次：伺服器慢，選單裡先寫「讀取中…」。
  assert.match((await options(page, "專案")).text, /讀取中/);
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "ado_work_item_filters"));
  await page.waitForTimeout(SLOW + 300);
  // 只選「產品」：出現 Sprint，預設目前的。
  await button(page, "專案").click();
  const row = page.locator(".multi-select-pop:popover-open .multi-select-item", { hasText: /^產品/ });
  await row.hover();
  await row.locator(".multi-select-only").click();
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => /Sprint 47/.test(document.querySelector('#workitems-host .multi-select[aria-label^="Sprint："]')?.textContent ?? ""), null, { timeout: 10000 });

  await page.reload();
  await page.waitForSelector(".cm-editor .cm-content");
  await openList(page);
  // 伺服器一樣慢，但上次的選項已經在了。
  await page.waitForFunction(() => /Sprint 47/.test(document.querySelector('#workitems-host .multi-select[aria-label^="Sprint："]')?.textContent ?? ""), null, { timeout: 1000 });
  const projects = await options(page, "專案");
  assert.doesNotMatch(projects.text, /讀取中/);
  assert.ok(projects.rows.some((r) => r.startsWith("平台")), JSON.stringify(projects.rows));
  const kinds = await options(page, "類型");
  assert.ok(kinds.rows.some((r) => r.startsWith("Bug")), JSON.stringify(kinds.rows));
  const sprints = await options(page, "Sprint");
  assert.ok(sprints.rows.some((r) => r.includes("Sprint 46")), JSON.stringify(sprints.rows));
  assert.doesNotMatch(await button(page, "Sprint").textContent(), /讀取中/);
  assert.deepEqual(errors, []);
  await context.close();
});

test("存下來的選項壞了（不是 JSON、格式不對、缺欄位）：當成沒有，照伺服器的顯示，面板照常能用", async () => {
  const fast = { ...desktop, ado_work_item_filters: desktop.ado_work_item_filters.value, ado_work_item_scope: desktop.ado_work_item_scope.value, ado_team_iterations: [desktop.ado_team_iterations.value] };
  const { page, context, errors } = await open({ desktop: fast, now: "2026-11-16T09:00:00+08:00", timezoneId: "Asia/Taipei" });
  await openList(page);
  // 只選「產品」，記下 Sprint。
  await button(page, "專案").click();
  const row = page.locator(".multi-select-pop:popover-open .multi-select-item", { hasText: /^產品/ });
  await row.hover();
  await row.locator(".multi-select-only").click();
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => /Sprint 47/.test(document.querySelector('#workitems-host .multi-select[aria-label^="Sprint："]')?.textContent ?? ""));
  const broken = [
    "{不是 JSON",
    JSON.stringify("字串"),
    JSON.stringify(7),
    JSON.stringify([]),
    JSON.stringify({}),
    JSON.stringify({ projects: "x", kinds: 3, areas: {}, people: null, team: 5, list: "y" }),
    JSON.stringify({ projects: [null, 1], kinds: [{}], areas: [null], people: [3], team: null, list: [null, {}, { name: 1 }], stateSets: [null, { states: "x" }] }),
  ];
  for (const value of broken) {
    const keys = await page.evaluate((value) => {
      const keys = Object.keys(localStorage).filter((k) => k.startsWith("md-editor:known:"));
      for (const k of keys) localStorage.setItem(k, value);
      return keys.length;
    }, value);
    assert.ok(keys >= 3, `記了 ${keys} 項`);
    await page.reload();
    await page.waitForSelector(".cm-editor .cm-content");
    await openList(page);
    await page.waitForFunction(() => /Sprint 47/.test(document.querySelector('#workitems-host .multi-select[aria-label^="Sprint："]')?.textContent ?? ""), null, { timeout: 8000 }).catch(() => assert.fail(`Sprint 沒出現：${value}`));
    const projects = await options(page, "專案");
    assert.ok(projects.rows.some((r) => r.startsWith("平台")), `${value} ${JSON.stringify(projects.rows)}`);
    assert.ok((await options(page, "類型")).rows.some((r) => r.startsWith("Bug")), value);
    assert.ok((await options(page, "區域")).rows.some((r) => r.includes("前端")), value);
    assert.deepEqual(errors, [], value);
  }
  await context.close();
});
