/**
 * 在「Sprint 進度」那一頁問助理（app/assistant.ts、app/sprint-review.ts）：地端模型、允許讀 Azure DevOps 的內容時，
 * 把畫面上的進度整理成文字當成目前的文件送出；沒允許時說明要到設定打開，內容不送。
 * 用假的原生端（見 helpers.mjs）。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { calls, open } from "./helpers.mjs";

const ROOT = "C:\\Users\\me\\Documents\\產品";
const NOW = new Date("2026-12-03T09:30:00+08:00");
const item = (id, title, more = {}) => ({
  id,
  title,
  state: "Active",
  kind: "Task",
  project: "產品",
  assignedTo: "王小明",
  changed: "2026-12-02T08:00:00Z",
  priority: 2,
  area: "產品",
  webUrl: `https://ado.test/c/產品/_workitems/edit/${id}`,
  ...more,
});
const sprint = (n, start, finish, current = false) => ({ id: `it-${n}`, name: `Sprint ${n}`, path: `產品\\Sprint ${n}`, start, finish, current });
const DATA = {
  items: [
    item(500, "結帳流程改版", { kind: "User Story", assignedTo: "李大同" }),
    item(501, "畫結帳頁的設計稿", { state: "Closed" }),
    item(502, "串接付款服務", { changed: "2026-11-25T08:00:00Z" }),
    item(503, "補結帳流程的測試", { state: "New", assignedTo: null }),
  ],
  links: [
    [501, 500],
    [502, 500],
    [503, 500],
  ],
  parents: [],
  truncated: false,
};

async function setup(localModelAdo) {
  const opened = await open({
    viewport: { width: 1400, height: 900 },
    timezoneId: "Asia/Taipei",
    now: NOW,
    desktop: {
      startup_target: { kind: "folder", path: ROOT, name: "產品" },
      list_dir: { $by: "path", values: { [ROOT]: [] } },
      list_files: [[]],
      scan_docs: [[]],
      load_settings: JSON.stringify({
        assistantProjects: [ROOT],
        assistantConfirmed: [ROOT],
        localModelEnabled: true,
        localModelUrl: "http://llm.test:8000/v1",
        localModelName: "gemma",
        localModelAdo,
      }),
      assistant_key_status: true,
      assistant_usage: { month: "2026-12", usd: 0, limit: 10 },
      local_model_key_status: false,
      ado_account: { url: "https://ado.test/c", name: "王小明" },
      ado_work_items: [[]],
      ado_work_item_filters: { projects: ["產品"], kinds: ["Task", "User Story"] },
      ado_work_item_scope: { areas: ["產品"], people: ["王小明", "李大同"] },
      ado_teams: [[{ id: "team-1", name: "產品團隊", default: true, mine: true }]],
      ado_team_iterations: [[sprint(48, "2026-11-23T00:00:00Z", "2026-12-04T00:00:00Z", true), sprint(49, "2026-12-07T00:00:00Z", "2026-12-18T00:00:00Z")]],
      ado_sprint_items: [DATA],
      ado_work_item_states: { $by: "kind", values: { "User Story": ["New", "Active", "Closed"], Task: ["New", "Active", "Closed"] } },
    },
  });
  const { page } = opened;
  await page.keyboard.press("Control+Shift+P");
  await page.locator("dialog[open] input").first().fill("Sprint 進度");
  await page.keyboard.press("Enter");
  await page.locator(".sr-page .sr-summary, .sr-page [class*=summary]").first().waitFor();
  await page.waitForFunction(() => /結帳流程改版/.test(document.querySelector(".sr-page")?.textContent ?? ""));
  await page.keyboard.press("Control+Shift+L");
  await page.locator("#assistant-panel textarea").waitFor();
  return opened;
}

test("Sprint 進度那一頁：允許地端模型讀 Azure DevOps 時，問助理會把進度整理成文字送出", async () => {
  const { page, context, errors } = await setup(true);
  const input = page.locator("#assistant-panel textarea");
  await input.fill("這個 Sprint 哪些要注意？");
  await input.press("Enter");
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "local_model_send"));
  const sent = JSON.stringify((await calls(page)).find((c) => c.cmd === "local_model_send").args);
  for (const part of ["Sprint 48", "Done: 1 / 3", "#500 [User Story] 結帳流程改版", "#502 [Task] 串接付款服務", "not updated for 8 days", "#503 [Task] 補結帳流程的測試 (New; unassigned"]) {
    assert.ok(sent.includes(part), `送出的內容有「${part}」：${sent.slice(0, 1500)}`);
  }
  assert.equal((await calls(page)).some((c) => c.cmd === "assistant_send"), false, "不會送到 Claude API");
  assert.deepEqual(errors, []);
  await context.close();
});

test("Sprint 進度那一頁：還沒允許時不送，說明要到設定打開", async () => {
  const { page, context, errors } = await setup(false);
  await page.locator("#assistant-panel", { hasText: "地端模型還沒允許讀 Azure DevOps 的內容。" }).waitFor();
  const input = page.locator("#assistant-panel textarea");
  if (await input.isEnabled()) {
    await input.fill("這個 Sprint 哪些要注意？");
    await input.press("Enter");
    await page.waitForTimeout(400);
  }
  assert.equal((await calls(page)).some((c) => c.cmd === "local_model_send" || c.cmd === "assistant_send"), false);
  assert.deepEqual(errors, []);
  await context.close();
});
