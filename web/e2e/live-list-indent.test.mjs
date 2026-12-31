/**
 * 即時預覽（邊寫邊看）：清單項目換行寫的後續行、自動折行的部分，和項目的文字對齊（和預覽一樣），
 * 游標在不在這一行都一樣。用假的原生端（見 helpers.mjs）。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { open } from "./helpers.mjs";

const WIKI = { id: "w1", name: "Contoso.wiki", project: "Contoso", projectId: "p1", code: false, repositoryId: "r1", mappedPath: "/", version: "wikiMaster", webUrl: "https://ado.test/c/Contoso/_wiki/wikis/Contoso.wiki" };
const content = `- 甲一行
  甲二行
- 乙很長${"很長".repeat(60)}會折行
  - 丙一行
    丙二行
丁沒有縮排

1. 戊一行
   戊二行
10. 己一行
    己二行
- [ ] 庚一行
  庚二行

辛一般段落
`;
const desktop = {
  ado_account: { url: "https://ado.test/c", name: "王小明" },
  ado_wikis: [[WIKI]],
  ado_wiki_pages: [[{ path: "/產品", id: 2, children: [] }]],
  ado_wiki_page: { content, webUrl: null, etag: '"1"' },
  ado_wiki_page_info: null,
};

/** 某段文字在畫面上的左邊界（第一個字）。 */
const leftOf = (page, text) =>
  page.evaluate((text) => {
    const walker = document.createTreeWalker(document.querySelector(".cm-content"), NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const i = n.data.indexOf(text);
      if (i < 0) continue;
      const range = document.createRange();
      range.setStart(n, i);
      range.setEnd(n, i + 1);
      return Math.round(range.getClientRects()[0].left);
    }
    return null;
  }, text);

async function openEdit() {
  const ctx = await open({ desktop, viewport: { width: 1200, height: 900 } });
  await ctx.page.click("#side-tab-wiki");
  await ctx.page.locator('#wiki-host .wiki-page[data-path="/產品"]').click();
  await ctx.page.locator(".issue-actions .btn-primary", { hasText: "編輯" }).click();
  await ctx.page.waitForSelector(".cm-editor.cm-lp .cm-lp-li");
  return ctx;
}

test("清單項目的後續行、折行和項目的文字對齊；巢狀、編號、待辦也是，一般段落不受影響", async () => {
  const { page, context, errors } = await openEdit();
  const near = async (a, b) => {
    const [x, y] = [await leftOf(page, a), await leftOf(page, b)];
    assert.ok(x !== null && y !== null && Math.abs(x - y) <= 2, `${a}=${x} ${b}=${y}`);
  };
  await near("甲一行", "甲二行");
  await near("丙一行", "丙二行");
  await near("丙一行", "丁沒有縮排");
  await near("戊一行", "戊二行");
  await near("己一行", "己二行");
  await near("庚一行", "庚二行");
  // 巢狀的比外層更靠右；段落在最左邊。
  assert.ok((await leftOf(page, "丙一行")) > (await leftOf(page, "甲一行")) + 10);
  assert.ok((await leftOf(page, "辛一般段落")) < (await leftOf(page, "甲一行")) - 10);
  // 自動折行的第二行也從文字的位置開始。
  const wrap = await page.locator(".cm-line", { hasText: "乙很長" }).evaluate((line) => {
    const range = document.createRange();
    range.selectNodeContents(line);
    const rects = [...range.getClientRects()].filter((r) => r.width > 20);
    const top = Math.min(...rects.map((r) => r.top));
    return Math.round(Math.min(...rects.filter((r) => r.top > top + 5).map((r) => r.left)));
  });
  assert.ok(Math.abs(wrap - (await leftOf(page, "乙很長"))) <= 2, `折行 ${wrap}`);
  assert.deepEqual(errors, []);
  await context.close();
});

test("游標移進清單的那一行（顯示原始記號）：文字的位置不變", async () => {
  const { page, context, errors } = await openEdit();
  const before = { a: await leftOf(page, "甲一行"), c: await leftOf(page, "丙一行"), e: await leftOf(page, "戊一行") };
  for (const [key, text] of [["a", "甲一行"], ["c", "丙一行"], ["e", "戊一行"]]) {
    await page.locator(".cm-line", { hasText: text }).click();
    assert.ok(Math.abs((await leftOf(page, text)) - before[key]) <= 2, `${text} ${before[key]} → ${await leftOf(page, text)}`);
  }
  assert.deepEqual(errors, []);
  await context.close();
});
