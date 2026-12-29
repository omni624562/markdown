/**
 * 很長的 Wiki 頁面（上千個段落）：畫面外的段落先不排版（`.big-page`，見 ui/issue-view.ts 與 styles.css），
 * 不然光排版就要好幾秒。排出來的樣子要和一般頁面一模一樣（高度、間距），跳到後面的標題也到得了。
 * 資料都是虛構的。用假的原生端（見 helpers.mjs）。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { open } from "./helpers.mjs";

const WIKI = { id: "w1", name: "Contoso.wiki", project: "Contoso", projectId: "p1", code: false, repositoryId: "r1", mappedPath: "/", version: "wikiMaster", webUrl: "https://ado.test/c/Contoso/_wiki/wikis/Contoso.wiki" };
/** 各種段落輪流出現的長頁面。 */
const LONG = Array.from({ length: 220 }, (_, i) =>
  [
    `## 第 ${i} 節`,
    `這一節說明模組 ${i} 的設定方式，內容夠長的時候會換行，${"所以多寫幾個字。".repeat(i % 7)}`,
    // 緊密的清單（最後一項有子清單）和鬆散的清單（項目裡是段落）輪流。
    i % 2 ? `- 第一項 **重點** ${i}\n- 第二項 \`src/app/module${i}.ts\`\n- 第三項\n  - 子項目 ${i}\n    - 再下一層` : `- 第一項 ${i}\n\n  項目裡的第二段\n\n- 第二項\n\n  > 項目裡的引言`,
    i % 3 ? `> 注意：這是引用的文字 ${i}\n>\n> 第二段\n>\n> - 引言裡的清單\n> - 第二項` : `| 欄位 | 值 |\n| --- | --- |\n| 名稱 | 模組 ${i} |\n| 狀態 | 啟用 |`,
    i % 4 ? `1. 步驟一\n2. 步驟二\n3. 步驟三` : "```js\nconst value = " + i + ";\nconsole.log(value);\n```",
  ].join("\n\n"),
).join("\n\n");
const desktop = {
  ado_account: { url: "https://ado.test/c", name: "王小明" },
  ado_wikis: [[WIKI]],
  ado_wiki_pages: [[{ path: "/長頁面", id: 2, children: [] }, { path: "/短頁面", id: 3, children: [] }]],
  ado_wiki_page: { $by: "path", values: { "/長頁面": { content: LONG, webUrl: null, etag: '"2"' }, "/短頁面": { content: "## 小標\n\n內容\n", webUrl: null, etag: '"3"' } } },
};
const frame = (page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 0)))));

test("很長的頁面標成 big-page；畫面上的段落排出來和沒有這個處理時一模一樣；跳到後面的標題到得了", async () => {
  const { page, context, errors } = await open({ desktop });
  await page.click("#side-tab-wiki");
  await page.locator('#wiki-host .wiki-page[data-path="/長頁面"]').click();
  const body = page.locator(".issue-body");
  await body.locator("h2", { hasText: "第 219 節" }).waitFor({ state: "attached" });
  assert.ok(await body.evaluate((b) => b.classList.contains("big-page")));

  // 跳到後面的標題：到得了，而且停在畫面裡。
  await body.locator("h2", { hasText: /^第 150 節$/ }).evaluate((h) => h.scrollIntoView({ block: "start" }));
  await frame(page);
  await frame(page);
  // 畫面上看得到的段落：每一個的高度、彼此的距離，和拿掉 big-page 之後一樣。
  const measure = () =>
    page.evaluate(() => {
      const view = document.querySelector(".issue-body").getBoundingClientRect();
      const h = [...document.querySelectorAll(".issue-body > h2")].find((x) => x.textContent === "第 150 節");
      const blocks = [];
      for (let el = h; el && blocks.length < 14; el = el.nextElementSibling) blocks.push(el);
      const top = blocks[0].getBoundingClientRect().top;
      return { inView: top >= view.top - 5 && top < innerHeight, rows: blocks.map((el) => { const r = el.getBoundingClientRect(); return [el.tagName, Math.round(r.top - top), Math.round(r.height)]; }) };
    });
  const withSkip = await measure();
  assert.ok(withSkip.inView, "標題在畫面裡");
  await body.evaluate((b) => b.classList.remove("big-page"));
  await frame(page);
  const plain = await measure();
  assert.deepEqual(withSkip.rows, plain.rows, "排出來的位置與高度一樣");
  assert.ok(new Set(plain.rows.map((r) => r[0])).size >= 4, `比到了好幾種段落（${plain.rows.map((r) => r[0]).join(" ")}）`);

  // 短的頁面不用。
  await page.locator('#wiki-host .wiki-page[data-path="/短頁面"]').click();
  await body.locator("h2", { hasText: "小標" }).waitFor();
  assert.equal(await body.evaluate((b) => b.classList.contains("big-page")), false);
  assert.deepEqual(errors, []);
  await context.close();
});
