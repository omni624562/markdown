/**
 * Wiki 裡名稱是資料檔的頁面（`findings.json`、`設定.yaml`）：內容不是 Markdown，照 JSON／YAML 的格式顯示
 * （程式碼區塊、重新縮排、跳脫碼還原成字），不要當成一般文字擠成一段。一般的頁面照舊。
 * 用假的原生端（見 helpers.mjs）。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { open } from "./helpers.mjs";

const WIKI = { id: "w1", name: "Contoso.wiki", project: "Contoso", projectId: "p1", code: false, repositoryId: "r1", mappedPath: "/", version: "wikiMaster", webUrl: "https://ado.test/c/Contoso/_wiki/wikis/Contoso.wiki" };
const PAGES = [
  { path: "/首頁", id: 1, children: [] },
  { path: "/掃描/findings.json", id: 2, children: [] },
  { path: "/Node.js", id: 3, children: [] },
];
// 擠成一行、中文寫成跳脫碼的 JSON（工具產生的檔案常見的樣子）。
const JSON_TEXT = '{"summary":"\\u767b\\u5165\\u9801\\u6539\\u7248","items":[{"id":"a-1","code":"if (x) { *y* = _z_; }"}],"count":2}';
const desktop = {
  ado_account: { url: "https://ado.test/c", name: "王小明" },
  ado_wikis: [[WIKI]],
  ado_wiki_pages: [PAGES],
  ado_wiki_page: {
    $by: "path",
    values: {
      "/首頁": { content: "# 內容", webUrl: null, etag: '"1"' },
      "/掃描/findings.json": { content: JSON_TEXT, webUrl: null, etag: '"2"' },
      "/Node.js": { content: "安裝 **Node.js** 的步驟", webUrl: null, etag: '"3"' },
    },
  },
};

test("頁名是 .json：放進程式碼區塊、一行一個欄位、跳脫碼還原；一般頁名（Node.js）照 Markdown 顯示", async () => {
  const { page, context, errors } = await open({ desktop });
  await page.click("#side-tab-wiki");
  await page.locator('#wiki-host .wiki-page[data-path="/掃描/findings.json"]').click();
  const code = page.locator(".issue-body pre code");
  await code.waitFor();
  const text = await code.innerText();
  assert.deepEqual(JSON.parse(text), JSON.parse(JSON_TEXT), "內容沒有變");
  assert.match(text, /^\{\n  "summary": "登入頁改版",\n  "items": \[\n/, "重新縮排、跳脫碼還原");
  assert.match(text, /\*y\* = _z_/, "內容裡的 * 和 _ 不會被當成 Markdown");
  assert.equal(await page.locator(".issue-body em, .issue-body strong").count(), 0);

  await page.locator('#wiki-host .wiki-page[data-path="/Node.js"]').click();
  await page.locator(".issue-body strong", { hasText: "Node.js" }).waitFor();
  assert.equal(await page.locator(".issue-body pre").count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test("很大的 JSON：切成一段一段，只有畫面附近的上色；內容完整、捲到後面才上色那一段", async () => {
  // 約 1.5 MB、擠成一行的虛構資料。
  const items = Array.from({ length: 9000 }, (_, i) => ({ id: `a-${i}`, file: `src/app/module${i % 97}.ts`, line: i, severity: ["low", "medium", "high"][i % 3], message: `欄位沒有檢查長度 ${i}`, tags: ["input", "length"] }));
  const big = JSON.stringify({ count: items.length, items });
  const { page, context, errors } = await open({
    desktop: { ...desktop, ado_wiki_page: { content: big, webUrl: null, etag: '"9"' } },
  });
  await page.click("#side-tab-wiki");
  await page.locator('#wiki-host .wiki-page[data-path="/掃描/findings.json"]').click();
  const code = page.locator(".issue-body pre code.code-big");
  await code.waitFor();
  await page.locator(".issue-body .code-chunk .hljs-attr").first().waitFor();
  const info = await code.evaluate((c) => {
    const chunks = [...c.querySelectorAll(".code-chunk")];
    return { text: c.textContent, chunks: chunks.length, painted: chunks.filter((x) => x.querySelector("span")).length, lastPainted: !!chunks.at(-1).querySelector("span"), height: c.getBoundingClientRect().height, lines: c.textContent.split("\n").length };
  });
  assert.deepEqual(JSON.parse(info.text), JSON.parse(big), "內容完整");
  assert.ok(info.chunks > 100, `切成很多段（${info.chunks}）`);
  assert.ok(info.painted < 40, `只有畫面附近的段落上色（${info.painted}）`);
  assert.equal(info.lastPainted, false);
  assert.ok(info.height > info.lines * 10, `還沒排版的段落也佔高度，捲軸長度才對（${info.height} / ${info.lines} 行）`);
  // 捲到最後：最後一段上色。
  await page.locator(".issue-body .code-chunk").last().scrollIntoViewIfNeeded();
  await page.locator(".issue-body .code-chunk:last-child .hljs-punctuation, .issue-body .code-chunk:last-child span").first().waitFor();
  // 「複製」拿到的是整份內容。
  assert.equal(await code.evaluate((c) => c.textContent.length), info.text.length);
  assert.deepEqual(errors, []);
  await context.close();
});
