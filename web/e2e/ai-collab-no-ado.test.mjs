/**
 * AI 協作（終端機裡的 Claude Code／Codex 透過 MCP 讀目前的文件）讀不到編輯中的 Wiki 頁面：
 * 不同步內容、分頁清單裡也沒有它；切到本機檔案才同步。用假的原生端（見 helpers.mjs）。
 * 先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { calls, open } from "./helpers.mjs";

const WIKI = {
  id: "w1",
  name: "Contoso.wiki",
  project: "Contoso",
  projectId: "p1",
  code: false,
  repositoryId: "r1",
  mappedPath: "/",
  version: "wikiMaster",
  webUrl: "https://ado.test/c/Contoso/_wiki/wikis/Contoso.wiki",
};
const LOCAL = "C:\\Users\\me\\Documents\\筆記.md";
const SECRET = "只給公司內部看的內容";
const desktop = {
  load_settings: JSON.stringify({ aiEnabled: true, mcpServer: true }),
  mcp_start: { url: "http://127.0.0.1:47321/mcp", portMoved: false },
  ado_account: { url: "https://ado.test/c", name: "王小明" },
  ado_wikis: [[WIKI]],
  ado_wiki_pages: [[{ path: "/產品", id: 2, children: [] }]],
  ado_wiki_page: { content: `# 產品\n\n${SECRET}\n`, webUrl: null, etag: '"1"' },
  ado_wiki_page_info: null,
  open_file: { path: LOCAL, name: "筆記.md", text: "# 本機筆記\n", encoding: "utf-8" },
};
const synced = async (page) => (await calls(page)).filter((c) => c.cmd === "mcp_sync");

test("編輯中的 Wiki 頁面不同步給 AI 協作：內容、名稱都不送；切到本機檔案才同步", async () => {
  const { page, context, errors } = await open({ desktop });
  await page.click("#side-tab-wiki");
  await page.locator('#wiki-host .wiki-page[data-path="/產品"]').click();
  await page.locator(".issue-actions .btn-primary", { hasText: "編輯" }).click();
  await page.waitForFunction(() => [...document.querySelectorAll("#tab-bar .tab-name")].some((n) => n.textContent === "產品.md"));
  // 在 Wiki 頁面裡打字、選取：會觸發同步。
  await page.locator(".cm-content").click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("補充");
  await page.keyboard.press("Control+A");
  await page.waitForTimeout(800);
  const before = await synced(page);
  assert.ok(before.length > 0, "有同步（確認這個測試真的檢查到東西）");
  assert.doesNotMatch(JSON.stringify(before), new RegExp(`${SECRET}|補充|產品\\.md`));
  assert.equal(before.at(-1).args.snapshot.active, null);
  // 開啟本機檔案：這一份可以同步。
  await page.keyboard.press("Control+O");
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "mcp_sync" && c.args.snapshot.active?.name === "筆記.md"));
  const after = await synced(page);
  const last = after.at(-1).args.snapshot;
  assert.equal(last.active.text, "# 本機筆記\n");
  assert.deepEqual(last.open.map((d) => d.name), ["筆記.md"]);
  assert.doesNotMatch(JSON.stringify(after), new RegExp(SECRET));
  assert.deepEqual(errors, []);
  await context.close();
});
