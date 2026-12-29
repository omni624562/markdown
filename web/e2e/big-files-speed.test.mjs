/**
 * 很大的資料檔開啟的速度（Wiki 頁面；附件、儲存庫與壓縮檔裡的檔案走同一套顯示）：
 * 沒有換行的檔案也要分段處理，不能一次上色、排版整份。
 * 時間在不同機器上差很多，所以主要看「畫面上的元素數」（一次處理整份會有幾十萬個），時間只設很寬的上限。
 * 資料都是虛構的。用假的原生端（見 helpers.mjs）。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { open } from "./helpers.mjs";

const WIKI = { id: "w1", name: "Contoso.wiki", project: "Contoso", projectId: "p1", code: false, repositoryId: "r1", mappedPath: "/", version: "wikiMaster", webUrl: "https://ado.test/c/Contoso/_wiki/wikis/Contoso.wiki" };
const MB = 1_000_000;
/** 大約 `bytes` 大的虛構清單。 */
function items(bytes) {
  const out = [];
  for (let n = 0; n < bytes; ) {
    const it = { id: `a-${out.length}`, file: `src/app/module${out.length % 97}.ts`, line: out.length, severity: ["low", "medium", "high"][out.length % 3], message: `欄位沒有檢查長度 ${out.length}`, tags: ["input", "length"] };
    out.push(it);
    n += JSON.stringify(it).length + 1;
  }
  return out;
}

/** 開一個 Wiki 頁面，回傳花的時間、畫面上的元素數、顯示的文字。 */
async function show(name, text) {
  const path = `/${name}`;
  const { page, context, errors } = await open({
    desktop: { ado_account: { url: "https://ado.test/c", name: "王小明" }, ado_wikis: [[WIKI]], ado_wiki_pages: [[{ path, id: 2, children: [] }]], ado_wiki_page: { content: text, webUrl: null, etag: '"2"' } },
  });
  await page.click("#side-tab-wiki");
  const row = page.locator(`#wiki-host .wiki-page[data-path="${path}"]`);
  await row.waitFor();
  const start = Date.now();
  await row.click();
  await page.locator(".issue-body pre code").waitFor({ timeout: 60_000 });
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 0)))));
  const ms = Date.now() - start;
  await page.locator(".issue-body .code-chunk").first().waitFor();
  const info = await page.evaluate(() => {
    const code = document.querySelector(".issue-body pre code");
    return { nodes: document.querySelectorAll(".issue-body *").length, text: code.textContent, chunks: code.querySelectorAll(".code-chunk").length, wide: code.scrollWidth > code.clientWidth + 50 };
  });
  return { page, context, errors, ms, ...info };
}

/** 一次處理整份時是 6～15 秒；分段之後在這裡不到 1 秒，CI 的機器慢，上限放寬。 */
const BUDGET_MS = 5000;

test("壞掉的 JSON 擠成一行（5 MB）：照括號重新縮排、分段顯示", async () => {
  const src = `${JSON.stringify({ items: items(5 * MB) })},,`;
  const r = await show("findings.json", src);
  assert.ok(r.text.split("\n").length > 100_000, "重新縮排成一行一個欄位");
  assert.equal(r.text.replace(/\s+/g, "").length, src.replace(/\s+/g, "").length, "內容沒有少");
  assert.ok(r.nodes < 20_000, `只處理畫面附近（${r.nodes} 個元素）`);
  assert.ok(r.ms < BUDGET_MS, `${r.ms} ms`);
  assert.deepEqual(r.errors, []);
  await r.context.close();
});

test("擠成一行的 XML（2 MB）：照長度切段、自動換行，只上色畫面附近", async () => {
  const src = `<r>${items(5 * MB).map((i) => `<i id="${i.id}" line="${i.line}">${i.message}</i>`).join("")}</r>`;
  const r = await show("report.xml", src);
  assert.equal(r.text.trimEnd(), src, "內容一模一樣");
  assert.ok(r.chunks > 50, `切成很多段（${r.chunks}）`);
  assert.ok(!r.wide, "自動換行，不用左右捲幾百萬個字");
  assert.ok(r.nodes < 20_000, `只處理畫面附近（${r.nodes} 個元素）`);
  assert.ok(r.ms < BUDGET_MS, `${r.ms} ms`);
  await r.page.locator(".issue-body .code-chunk .hljs-tag, .issue-body .code-chunk .hljs-name").first().waitFor();
  assert.deepEqual(r.errors, []);
  await r.context.close();
});

test("只有幾個超長字串的 JSON（5 MB）：長字串也切段", async () => {
  const src = JSON.stringify({ a: "x".repeat(2.5 * MB), b: "字".repeat(2.5 * MB) });
  const r = await show("blob.json", src);
  assert.deepEqual(JSON.parse(r.text), JSON.parse(src), "內容一模一樣");
  assert.ok(r.chunks > 100, `切成很多段（${r.chunks}）`);
  assert.ok(r.ms < BUDGET_MS, `${r.ms} ms`);
  assert.deepEqual(r.errors, []);
  await r.context.close();
});
