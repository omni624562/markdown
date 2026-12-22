/**
 * 標頭上的位置（Wiki › 上層 › 上層）放不下時收起中間的幾層，換成「…」；按「…」列出收起來的每一層，點了就過去。
 * 用假的原生端（見 helpers.mjs）。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { open } from "./helpers.mjs";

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
const A = "/產品";
const B = `${A}/客服整合平台系統的說明文件`;
const E = `${B}/客服服務安全檢查紀錄-20261222`;
const F = `${E}/安全`;
const C = `${F}/情境說明`;
const long = Array.from({ length: 60 }, (_, i) => `第 ${i + 1} 段：轉接條件與排隊規則。`).join("\n\n");
const page = (content) => ({ content, webUrl: null, etag: null });
const desktop = {
  ado_account: { url: "https://ado.test/c", name: "王小明" },
  ado_wikis: [[WIKI]],
  ado_wiki_pages: [[{ path: A, id: 1, children: [{ path: B, id: 2, children: [{ path: E, id: 3, children: [{ path: F, id: 4, children: [{ path: C, id: 5, children: [] }] }] }] }] }]],
  ado_wiki_page: { $by: "path", values: { [C]: page(`# 情境說明\n\n${long}`), [B]: page("# 客服整合平台系統的說明文件\n\n總覽") } },
};

async function openPage(p, path) {
  // 再按一次圖示會收起側邊欄：沒開著才按。
  if (!(await p.locator("#panel-wiki").isVisible())) await p.click("#side-tab-wiki");
  for (const parent of [A, B, E, F]) {
    const row = p.locator("#wiki-host li", { has: p.locator(`.wiki-page[data-path="${parent}"]`) }).first();
    if ((await row.getAttribute("aria-expanded")) !== "true") await row.locator(".wiki-toggle").first().click();
  }
  await p.click(`#wiki-host .wiki-page[data-path="${path}"]`);
  await p.locator(".issue-body > h1.page-hero").waitFor();
}

const shown = (p) =>
  p.evaluate(() => [...document.querySelectorAll(".issue-pane .issue-label > *")].filter((el) => el.getClientRects().length).map((el) => el.textContent).join(" "));
const until = (p, text) =>
  p.waitForFunction((want) => [...document.querySelectorAll(".issue-pane .issue-label > *")].filter((el) => el.getClientRects().length).map((el) => el.textContent).join(" ") === want, text, { timeout: 5000 }).catch(async () => assert.equal(await shown(p), text));

test("位置放不下時收起中間的幾層；「…」列出收起來的，點了過去；放寬了又全部顯示", async () => {
  const { page: p, context, errors } = await open({ desktop, viewport: { width: 1920, height: 700 } });
  await openPage(p, C);
  await until(p, "Contoso.wiki › 產品 › 客服整合平台系統的說明文件 › 客服服務安全檢查紀錄-20261222 › 安全");

  await p.setViewportSize({ width: 1280, height: 700 });
  await until(p, "Contoso.wiki › … › 安全");
  const gap = await p.evaluate(() => {
    const box = (s) => document.querySelector(`.issue-pane ${s}`).getBoundingClientRect();
    return box(".issue-actions").left - box(".issue-meta").right;
  });
  assert.ok(gap >= 0, `位置和按鈕沒有重疊（間隔 ${gap}）`);
  if (process.env.SHOT) await p.screenshot({ path: `${process.env.SHOT}/k1.png` });

  // 捲過大標題：只留上一層，「…」裡也有 Wiki 的名稱。
  await p.locator(".issue-scroll").evaluate((el) => (el.scrollTop = 600));
  await until(p, "… › 安全");
  const more = p.locator(".issue-crumb-more");
  await more.click();
  const menu = p.locator("#issue-crumb-more-popover");
  await menu.getByRole("menuitem").first().waitFor();
  assert.match(await menu.textContent(), /^Contoso\.wiki/);
  if (process.env.SHOT) await p.screenshot({ path: `${process.env.SHOT}/k2.png` });
  await p.keyboard.press("Escape");
  await p.locator(".issue-scroll").evaluate((el) => (el.scrollTop = 0));
  await until(p, "Contoso.wiki › … › 安全");

  await more.click();
  await menu.getByRole("menuitem").first().waitFor();
  assert.deepEqual(await menu.getByRole("menuitem").allTextContents(), ["產品", "客服整合平台系統的說明文件", "客服服務安全檢查紀錄-20261222"]);
  if (process.env.SHOT) await p.screenshot({ path: `${process.env.SHOT}/k3.png` });
  await menu.getByRole("menuitem", { name: "客服整合平台系統的說明文件" }).click();
  await p.locator(".issue-body h1.page-hero", { hasText: "客服整合平台系統的說明文件" }).waitFor();
  await until(p, "Contoso.wiki › 產品");
  assert.deepEqual(errors, []);
  await context.close();
});
