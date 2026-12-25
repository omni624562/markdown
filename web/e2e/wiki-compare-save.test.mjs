/**
 * 和另一個版本比較（Wiki 的舊版、伺服器上別人存的新版）時，還有沒決定的差異就按存檔：先問用哪一邊，
 * 不會默默把另一個版本存上去（以前會把舊版存回伺服器，或把自己剛寫的那一段丟掉）。
 * 用假的原生端（見 helpers.mjs）。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { calls, open } from "./helpers.mjs";

const WIKI = {
  id: "w1", name: "Contoso.wiki", project: "Contoso", projectId: "p1", code: false, repositoryId: "r1", mappedPath: "/", version: "wikiMaster",
  webUrl: "https://ado.test/c/Contoso/_wiki/wikis/Contoso.wiki",
};
const NOW = "# 規格\n\n這是目前的內容。\n\n第二段沒有變。\n";
const OLD = NOW.replace("這是目前的內容。", "這是舊的內容。");
const page1 = (content, etag) => ({ content, webUrl: null, etag });
const desktop = {
  ado_account: { url: "https://ado.test/c", name: "王小明" },
  load_settings: JSON.stringify({ autoSave: false }),
  ado_wikis: [[WIKI]],
  ado_wiki_pages: [[{ path: "/規格", id: 2, children: [] }]],
  ado_wiki_page: page1(NOW, '"1"'),
  ado_wiki_page_info: null,
  ado_wiki_save: { status: "saved", etag: '"2"' },
  ado_wiki_history: {
    gitPath: "/規格.md",
    revisions: [
      { id: "c5", author: "李大同", date: "2026-12-24T09:30:00Z", comment: "Updated 規格.md" },
      { id: "c4", author: "王小明", date: "2026-12-20T02:00:00Z", comment: "Updated 規格.md" },
    ],
  },
  ado_repo_text: { $by: "version", values: { c5: NOW, c4: OLD } },
};
const saved = async (page) => (await calls(page)).filter((c) => c.cmd === "ado_wiki_save").map((c) => c.args.content);
const ask = (page) => page.locator("dialog[open].choice");
const buttons = (page) => ask(page).locator("button").allTextContents();
const text = (page) => page.locator(".cm-content").first().innerText();

async function openPage(page) {
  await page.click("#side-tab-wiki");
  await page.locator('#wiki-host .wiki-page[data-path="/規格"]').click();
  await page.locator(".issue-body h1").first().waitFor();
}

/** 打開頁面，從修改紀錄選上一版，按「和目前的內容比較」。 */
async function compareWithOld() {
  const s = await open({ desktop });
  const { page } = s;
  await openPage(page);
  await page.locator('.issue-actions button[aria-label^="修改紀錄"]').click();
  await page.locator("dialog.palette[open] [role=option]").first().waitFor();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await page.locator("dialog.wiki-revision[open] button", { hasText: "和目前的內容比較" }).click();
  await page.waitForFunction(() => document.body.innerText.includes("還有 1 處差異"));
  return s;
}

test("和舊版比較時按 Ctrl+S：先問；取消不存，選「全部保留目前」不會把舊版存上去", async () => {
  const { page, context, errors } = await compareWithOld();

  // 什麼都沒選就存檔：先問，預設停在保留目前的內容。
  await page.keyboard.press("Control+S");
  await ask(page).waitFor();
  assert.equal(await ask(page).locator("h2").textContent(), "還有 1 處差異沒有決定");
  assert.deepEqual(await buttons(page), ["全部保留目前", "全部採用這一版", "取消"]);
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), "全部保留目前");
  // 取消：不存，比較還在。
  await page.keyboard.press("Escape");
  await ask(page).waitFor({ state: "detached" });
  assert.deepEqual(await saved(page), []);
  assert.match(await page.locator("body").innerText(), /還有 1 處差異/);

  // 保留目前的內容：舊版不會被存上去。
  await page.keyboard.press("Control+S");
  await ask(page).getByRole("button", { name: "全部保留目前" }).click();
  await page.waitForTimeout(800);
  for (const s of await saved(page)) assert.equal(s, NOW, "存上去的只會是目前的內容");
  assert.match(await text(page), /這是目前的內容。/);
  assert.doesNotMatch(await text(page), /這是舊的內容。/);
  assert.deepEqual(errors, []);
  await context.close();
});

test("和舊版比較時按 Ctrl+S：明確選了「全部採用這一版」，才把舊版存上去", async () => {
  const { page, context, errors } = await compareWithOld();
  await page.keyboard.press("Control+S");
  await ask(page).getByRole("button", { name: "全部採用這一版" }).click();
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "ado_wiki_save"));
  assert.deepEqual(await saved(page), [OLD]);
  assert.deepEqual(errors, []);
  await context.close();
});

test("別人也改了、按「比較差異」之後按 Ctrl+S：先問；選「全部保留我的版本」，自己新寫的那一段還在", async () => {
  const { page, context, errors } = await open({ desktop });
  await openPage(page);
  await page.locator(".issue-actions .btn-primary", { hasText: "編輯" }).click();
  await page.locator("#tab-bar .tab-name", { hasText: "規格.md" }).waitFor();
  await page.locator(".cm-content").first().click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("\n我花了半小時寫的新內容。");
  const theirs = NOW.replace("第二段沒有變。", "李大同改過的第二段。");
  await page.evaluate((latest) => {
    __fake.respond("ado_wiki_page_info", { etag: '"9"', author: "李大同", date: new Date(Date.now() - 3 * 60_000).toISOString() });
    __fake.respond("ado_wiki_page", latest);
    const now = Date.now;
    Date.now = () => now() + 60_000;
    window.dispatchEvent(new Event("focus"));
  }, page1(theirs, '"9"'));
  await page.locator("#wiki-bar button", { hasText: "比較差異" }).click();
  await page.waitForFunction(() => /還有 \d+ 處差異/.test(document.body.innerText));

  await page.keyboard.press("Control+S");
  await ask(page).waitFor();
  assert.match(await ask(page).locator("h2").textContent(), /^還有 \d+ 處差異沒有決定$/);
  assert.deepEqual(await buttons(page), ["全部保留我的版本", "全部採用伺服器版本", "取消"]);
  assert.deepEqual(await saved(page), [], "問的時候還沒存");
  await ask(page).getByRole("button", { name: "全部保留我的版本" }).click();
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "ado_wiki_save"));
  await page.waitForTimeout(500);
  for (const s of await saved(page)) {
    assert.match(s, /我花了半小時寫的新內容。/, "自己新寫的那一段有存上去");
    assert.doesNotMatch(s, /李大同改過的第二段/);
  }
  assert.match(await text(page), /我花了半小時寫的新內容。/);
  assert.deepEqual(errors, []);
  await context.close();
});
