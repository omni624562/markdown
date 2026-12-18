/**
 * Wiki 面板可以同時勾好幾個 Wiki：每個 Wiki 一組（組名列可以收合，上面有新增頁面、最近修改、篩選），
 * 搜尋所有勾選的 Wiki，方向鍵跨組移動；只勾一個時沒有組名列，看起來和以前一樣。
 * 用假的原生端（見 helpers.mjs）。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { open } from "./helpers.mjs";

const wiki = (id, name, project) => ({
  id,
  name,
  project,
  projectId: `p-${project}`,
  code: false,
  repositoryId: `r-${id}`,
  mappedPath: "/",
  version: "wikiMaster",
  webUrl: `https://ado.test/c/${project}/_wiki/wikis/${name}`,
});
const A = wiki("wa", "產品.wiki", "產品");
const B = wiki("wb", "Contoso.wiki", "Contoso");
const C = wiki("wc", "客服手冊", "Contoso");
const page = (path, children = []) => ({ path, id: path.length, children });
const desktop = {
  ado_account: { url: "https://ado.test/c", name: "王小明" },
  ado_wikis: [[A, B, C]],
  ado_wiki_pages: {
    $by: "wikiId",
    values: {
      wa: [page("/產品首頁"), page("/安裝說明", [page("/安裝說明/Windows")])],
      wb: [page("/首頁"), page("/安裝手冊")],
      wc: [page("/常見問題")],
    },
  },
  ado_wiki_page: { content: "# 內容", webUrl: null, etag: '"1"' },
  ado_wiki_page_info: null,
};

const groups = (p) => p.locator("#wiki-host .wiki-group").evaluateAll((gs) => gs.map((g) => g.dataset.wiki));
const visible = (p, sel) => p.locator(sel).evaluateAll((els) => els.filter((e) => e.checkVisibility()).length);

async function pick(p, name, only = false) {
  await p.click("#wiki-host .wiki-picker");
  const row = p.locator(".multi-select-pop:popover-open .multi-select-item", { hasText: name });
  if (only) {
    await row.hover();
    await row.locator(".multi-select-only").click();
  } else await row.locator("input").check();
  await p.keyboard.press("Escape");
}

test("勾好幾個 Wiki：各一組、一起搜尋、收合記得住；只勾一個時沒有組名列", async () => {
  const { page: p, context, errors } = await open({ desktop });
  // 以前只能選一個時選的是 Contoso.wiki：升級後照樣只顯示它，看起來和以前一樣。
  await p.evaluate(() => localStorage.setItem("md-editor:ado-wiki", "wb"));
  await p.reload();
  await p.click("#side-tab-wiki");
  await p.locator('#wiki-host .wiki-page[data-path="/首頁"]').waitFor();
  assert.deepEqual(await groups(p), ["wb"]);
  assert.equal(await visible(p, "#wiki-host .wiki-group-head"), 0, "只有一個 Wiki：沒有組名列");
  assert.equal(await visible(p, "#wiki-host .wiki-filters .wiki-new"), 2, "新增頁面、最近修改在上面");
  assert.equal(await p.locator("#wiki-host .wiki-picker").textContent(), "Contoso.wiki");

  // 再勾產品.wiki：兩組，勾的排在原本的後面；按鈕移到各組的組名列。
  await pick(p, "產品.wiki");
  await p.locator('#wiki-host .wiki-page[data-path="/產品首頁"]').waitFor();
  assert.deepEqual(await groups(p), ["wb", "wa"]);
  assert.equal(await visible(p, "#wiki-host .wiki-group-head"), 2);
  assert.equal(await visible(p, "#wiki-host .wiki-filters .wiki-new"), 0, "上面的按鈕藏起來");
  assert.equal(await visible(p, '#wiki-host .wiki-group[data-wiki="wa"] .wiki-group-btn[aria-label="新增頁面"]'), 1);
  assert.match(await p.locator("#wiki-host .wiki-picker").textContent(), /Contoso\.wiki、產品\.wiki/);
  assert.equal(await p.evaluate(() => localStorage.getItem("md-editor:ado-wikis")), '["wb","wa"]');
  // 客服手冊不是專案 Wiki：選單上寫專案。
  await p.click("#wiki-host .wiki-picker");
  const items = await p.locator(".multi-select-pop:popover-open .multi-select-item:not(.multi-select-all) span:first-of-type").allTextContents();
  assert.deepEqual(items, ["Contoso.wiki", "產品.wiki", "Contoso／客服手冊"], "勾著的排在最上面");
  await p.keyboard.press("Escape");

  // 搜尋：兩組都找；方向鍵從搜尋框往下，跨組移動。
  await p.fill("#wiki-host .workitems-search", "安裝");
  await p.locator('#wiki-host .wiki-group[data-wiki="wa"] .wiki-page[data-path="/安裝說明"]').waitFor();
  assert.match(await p.locator('#wiki-host .wiki-group[data-wiki="wb"] .wiki-group-status').textContent(), /找到 1 頁/);
  assert.match(await p.locator('#wiki-host .wiki-group[data-wiki="wa"] .wiki-group-status').textContent(), /找到 1 頁/);
  await p.press("#wiki-host .workitems-search", "ArrowDown");
  await p.keyboard.press("ArrowDown");
  assert.equal(await p.evaluate(() => document.activeElement?.closest(".wiki-group")?.dataset.wiki + document.activeElement?.dataset.path), "wa/安裝說明");
  await p.fill("#wiki-host .workitems-search", "");

  // 點產品.wiki 的頁面：開啟，只有這一頁標出來。
  await p.click('#wiki-host .wiki-group[data-wiki="wa"] .wiki-page[data-path="/產品首頁"]');
  assert.equal(await p.locator('#wiki-host .wiki-page[aria-current="true"]').count(), 1);

  // 收合 Contoso.wiki：重新開啟後還是收著。
  await p.click('#wiki-host .wiki-group[data-wiki="wb"] .wiki-group-toggle');
  assert.equal(await p.locator('#wiki-host .wiki-page[data-path="/首頁"]').isVisible(), false);
  await p.reload();
  // 重新開啟時還原上次的側邊欄（Wiki）。
  await p.locator('#wiki-host .wiki-page[data-path="/產品首頁"]').waitFor();
  assert.deepEqual(await groups(p), ["wb", "wa"]);
  assert.equal(await p.locator('#wiki-host .wiki-group[data-wiki="wb"] .wiki-group-toggle').getAttribute("aria-expanded"), "false");
  // 收著的組搜尋時照樣列出找到的頁面。
  await p.fill("#wiki-host .workitems-search", "首頁");
  await p.locator('#wiki-host .wiki-group[data-wiki="wb"] .wiki-page[data-path="/首頁"]').waitFor({ state: "visible" });
  await p.fill("#wiki-host .workitems-search", "");

  // 只選客服手冊：回到一組、沒有組名列。
  await pick(p, "客服手冊", true);
  await p.locator('#wiki-host .wiki-page[data-path="/常見問題"]').waitFor();
  assert.deepEqual(await groups(p), ["wc"]);
  assert.equal(await visible(p, "#wiki-host .wiki-group-head"), 0);
  assert.deepEqual(errors, []);
  await context.close();
});
