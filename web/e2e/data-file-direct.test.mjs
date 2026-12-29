/**
 * 很大的資料檔（整份內容是一個程式碼區塊）直接顯示，不走 Markdown 轉 HTML 的流程（preview.ts 的 `updateCode`）：
 * 顯示的內容一樣、語言標籤一樣；換到一般頁面、再換回來都正常；離線副本等畫面畫好才存。
 * 資料都是虛構的。用假的原生端（見 helpers.mjs）。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { calls, open } from "./helpers.mjs";

const WIKI = { id: "w1", name: "Contoso.wiki", project: "Contoso", projectId: "p1", code: false, repositoryId: "r1", mappedPath: "/", version: "wikiMaster", webUrl: "https://ado.test/c/Contoso/_wiki/wikis/Contoso.wiki" };
const ITEMS = Array.from({ length: 6000 }, (_, i) => ({ id: `a-${i}`, file: `src/app/module${i % 97}.ts`, message: `欄位沒有檢查長度 ${i}，見 #${100 + (i % 5)}` }));
const BIG = JSON.stringify({ count: ITEMS.length, items: ITEMS });
const YAML = ITEMS.map((i) => `- id: ${i.id}\n  file: ${i.file}\n  note: "有 \`\`\` 的內容 ${i.id}"`).join("\n");
const desktop = {
  ado_account: { url: "https://ado.test/c", name: "王小明" },
  ado_wikis: [[WIKI]],
  ado_wiki_pages: [[
    { path: "/findings.json", id: 2, children: [] },
    { path: "/清單.yaml", id: 3, children: [] },
    { path: "/說明", id: 4, children: [] },
  ]],
  ado_wiki_page: {
    $by: "path",
    values: {
      "/findings.json": { content: BIG, webUrl: null, etag: '"2"' },
      "/清單.yaml": { content: YAML, webUrl: null, etag: '"3"' },
      "/說明": { content: "## 小標\n\n一般的 **Markdown** 頁面\n\n```js\nconst a = 1;\n```\n", webUrl: null, etag: '"4"' },
    },
  },
};
const openPage = (page, path) => page.locator(`#wiki-host .wiki-page[data-path="${path}"]`).click();

test("很大的 JSON、YAML 頁面直接顯示：內容完整、不產生連結；換到一般頁面再換回來都正常", async () => {
  const { page, context, errors } = await open({ desktop });
  await page.click("#side-tab-wiki");
  await openPage(page, "/findings.json");
  const code = page.locator(".issue-body pre > code.language-json");
  await code.waitFor();
  assert.deepEqual(JSON.parse(await code.evaluate((c) => c.textContent)), JSON.parse(BIG), "內容完整");
  assert.equal(await page.locator(".issue-body pre").count(), 1);
  assert.equal(await page.locator(".issue-body pre a").count(), 0, "資料裡的 #編號 不會變成連結");
  // 頁名還是最上面的大標題。
  assert.match(await page.locator(".issue-body h1").first().innerText(), /findings\.json/);
  // 離線副本照樣會存（晚一點）。
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "offline_put" && String(c.args.key ?? "").includes("findings.json")), null, { timeout: 15_000 });

  // 內容裡有 ``` 的 YAML：圍欄比較長，一樣直接顯示、內容一字不差。
  await openPage(page, "/清單.yaml");
  const yaml = page.locator(".issue-body pre > code.language-yaml");
  await yaml.waitFor();
  assert.equal((await yaml.evaluate((c) => c.textContent)).trimEnd(), YAML);

  // 換到一般的頁面：照 Markdown 顯示，前一頁的大區塊不會留著。
  await openPage(page, "/說明");
  await page.locator(".issue-body h2", { hasText: "小標" }).waitFor();
  assert.equal(await page.locator(".issue-body strong").innerText(), "Markdown");
  assert.equal(await page.locator(".issue-body pre").count(), 1);
  assert.equal(await page.locator(".issue-body .code-chunk").count(), 0);

  // 再換回來：一樣完整。
  await openPage(page, "/findings.json");
  await code.waitFor();
  assert.equal(await code.evaluate((c) => c.textContent.length), JSON.stringify(JSON.parse(BIG), null, 2).length + 1);
  assert.equal(await page.locator(".issue-body h2").count(), 0);
  assert.ok((await calls(page)).some((c) => c.cmd === "ado_wiki_page"));
  assert.deepEqual(errors, []);
  await context.close();
});
