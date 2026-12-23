/**
 * Wiki 頁面的「載入最新版」「比較差異」還在讀取時切到別的分頁：別的分頁的內容不能被換掉。
 * 先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { calls, open } from "./helpers.mjs";

const WIKI = { id: "w1", name: "Contoso.wiki", project: "Contoso", projectId: "p1", code: false, repositoryId: "r1", mappedPath: "/", version: "wikiMaster", webUrl: "https://ado.test/c/Contoso/_wiki/wikis/Contoso.wiki" };
const LOCAL = "C:\\Users\\me\\筆記.md";
const page1 = (content, etag) => ({ content, webUrl: null, etag });
const tab = (page, name) => page.locator("#tab-bar .tab-name", { hasText: name }).first().click();

/** 開一份本機文件和一頁編輯中的 Wiki；伺服器上已經有別人存的新版本，讀取要等一下。 */
async function start({ edit = false } = {}) {
  const s = await open({
    desktop: {
      ado_account: { url: "https://ado.test/c", name: "王小明" },
      load_settings: JSON.stringify({ autoSave: false }),
      ado_wikis: [[WIKI]],
      ado_wiki_pages: [[{ path: "/產品", id: 2, children: [] }]],
      ado_wiki_page: page1("舊的內容", '"1"'),
      ado_wiki_page_info: null,
      open_file: { path: LOCAL, name: "筆記.md", text: "本機的內容\n", encoding: "utf-8" },
    },
  });
  const { page } = s;
  await page.keyboard.press("Control+O");
  await page.locator("#tab-bar .tab-name", { hasText: "筆記.md" }).waitFor();
  await page.click("#side-tab-wiki");
  await page.locator('#wiki-host .wiki-page[data-path="/產品"]').click();
  await page.locator(".issue-actions .btn-primary", { hasText: "編輯" }).click();
  await page.locator("#tab-bar .tab-name", { hasText: "產品.md" }).waitFor();
  if (edit) {
    await page.locator(".cm-content").first().click();
    await page.keyboard.type("我改的");
  }
  await page.evaluate((latest) => {
    __fake.respond("ado_wiki_page_info", { etag: '"9"', author: "李大同", date: "2026-10-30T00:00:00Z" });
    __fake.respond("ado_wiki_page", { $delay: 800, value: latest });
    const now = Date.now;
    Date.now = () => now() + 60_000;
    window.dispatchEvent(new Event("focus"));
  }, page1("Wiki 的最新版", '"9"'));
  return s;
}

for (const [label, edit] of [["載入最新版", false], ["比較差異", true]]) {
  test(`「${label}」讀取時切到本機文件：本機文件不變，切回來還可以再按`, async () => {
    const { page, context, errors } = await start({ edit });
    const button = page.locator("#wiki-bar button", { hasText: label });
    await button.click();
    await tab(page, "筆記.md");
    await page.waitForTimeout(1200);
    assert.equal((await page.locator(".cm-content").first().innerText()).trim(), "本機的內容");
    assert.equal((await calls(page)).filter((c) => c.cmd === "save_file" || c.cmd === "ado_wiki_save").length, 0);
    await tab(page, "產品.md");
    await button.waitFor();
    if (!edit) {
      await button.click();
      await page.waitForFunction(() => /Wiki 的最新版/.test(document.querySelector(".cm-content").textContent));
    }
    assert.deepEqual(errors, []);
    await context.close();
  });
}
