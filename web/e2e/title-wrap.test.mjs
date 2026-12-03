/**
 * 項目上方的大標題折行時，短的括號內容（「【小明 Agent】」）不從中間切開；很窄時也不撐破版面，
 * 標題的文字（選取複製、修改標題的輸入框）還是原本的字串。用假的原生端（見 helpers.mjs）。
 * 先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { open, setText } from "./helpers.mjs";

const TITLE = "12/04 22:00 部署單 #0001-04 MID-LX-01 【小明 Agent】 Gen AI Chatbot agent(業務平台) Phase2 功能上線作業";
const KEPT = ["【小明 Agent】", "(業務平台)"];
const ITEM = {
  id: 42,
  title: TITLE,
  state: "Active",
  kind: "Task",
  project: "產品",
  assignedTo: "王小明",
  changed: "2026-10-30T00:00:00Z",
  priority: 2,
  webUrl: "https://ado.test/c/產品/_workitems/edit/42",
  createdBy: "王小明",
  area: "產品",
  iteration: "產品",
  tags: [],
  description: "<p>說明</p>",
  details: null,
  rev: 3,
  relations: [],
  attachments: [],
  comments: [],
};
const desktop = { ado_account: { url: "https://ado.test/c", name: "王小明" }, ado_work_item: ITEM };

async function openItem(page) {
  await page.keyboard.press("Control+P");
  await page.locator("dialog[open] input").first().fill("#42");
  await page.locator("dialog[open] [role=option]").first().waitFor();
  await page.keyboard.press("Enter");
  await page.waitForSelector(".ado-hero h1 .title-keep");
}

/** 量大標題：文字、每個括號片段佔幾行、標題有沒有水平溢出。 */
const measure = (page, selector = ".ado-hero h1") =>
  page.evaluate((sel) => {
    const h1 = document.querySelector(sel);
    const box = h1.getBoundingClientRect();
    const scroll = h1.closest(".issue-scroll");
    const keeps = [...h1.querySelectorAll(".title-keep")].map((el) => {
      // 片段是 inline-block，自己永遠只有一個矩形：量裡面的文字實際排成幾行。
      const range = document.createRange();
      range.selectNodeContents(el);
      const tops = new Set([...range.getClientRects()].map((r) => Math.round(r.top)));
      const r = el.getBoundingClientRect();
      return { text: el.textContent, lines: tops.size, inside: r.left >= box.left - 0.5 && r.right <= box.right + 0.5, wider: r.width > box.width - 1 };
    });
    const whole = document.createRange();
    whole.selectNodeContents(h1);
    const sel2 = getSelection();
    sel2.removeAllRanges();
    sel2.addRange(whole);
    const selected = sel2.toString();
    sel2.removeAllRanges();
    return {
      text: h1.textContent,
      selected,
      keeps,
      lines: Math.round(box.height / parseFloat(getComputedStyle(h1).lineHeight)),
      width: Math.round(box.width),
      // 只看標題自己：很窄的並排時，下面各段的「編輯」按鈕本來就會超出去，和標題無關。
      overflow: h1.scrollWidth > h1.clientWidth || box.right > scroll.getBoundingClientRect().right + 0.5,
    };
  }, selector);

function check(m, where) {
  assert.equal(m.text, TITLE, `${where}：標題的文字和原本一樣`);
  assert.equal(m.selected, TITLE, `${where}：選取複製得到原本的字串`);
  assert.deepEqual(m.keeps.map((k) => k.text), KEPT, `${where}：短的括號各自一個片段`);
  assert.equal(m.overflow, false, `${where}：沒有水平溢出`);
  for (const k of m.keeps) {
    assert.ok(k.inside, `${where}：「${k.text}」沒有超出標題`);
    if (!k.wider) assert.equal(k.lines, 1, `${where}：「${k.text}」在同一行（標題寬 ${m.width}）`);
  }
}

test("工作項目的大標題：各種寬度下括號內容都不被切開、沒有溢出，文字不變", async () => {
  const { page, context, errors } = await open({ desktop });
  await openItem(page);
  let wrapped = 0;
  for (let width = 1280; width >= 600; width -= 40) {
    await page.setViewportSize({ width, height: 800 });
    const m = await measure(page);
    check(m, `視窗寬 ${width}`);
    if (m.lines > 1) wrapped++;
  }
  assert.ok(wrapped > 0, "有幾種寬度標題真的折成兩行以上");
  assert.deepEqual(errors, []);
  await context.close();
});

test("工作項目在文件右邊並排（比較窄）：括號內容不被切開；窄到放不下時在裡面換行，不撐破版面", async () => {
  const { page, context, errors } = await open({ desktop });
  await page.keyboard.press("Control+N");
  await setText(page, "# 週報\n\n本週完成登入頁。");
  await openItem(page);
  await page.locator("#tab-bar .tab", { hasText: "部署單" }).click({ button: "right" });
  await page.locator("#tab-menu-anchor-popover button", { hasText: "在文件右邊並排顯示" }).click();
  await page.waitForSelector(".workspace.issue-side");
  for (const width of [1280, 1000, 800, 600]) {
    await page.setViewportSize({ width, height: 800 });
    const m = await measure(page);
    check(m, `並排、視窗寬 ${width}`);
    assert.ok(m.lines > 1, "並排時標題折行");
  }
  // 比括號片段還窄：片段退回在裡面換行，不會超出標題。
  await page.locator(".ado-hero h1").evaluate((h1) => (h1.style.width = "90px"));
  const narrow = await measure(page);
  check(narrow, "標題只有 90px 寬");
  assert.ok(narrow.keeps[0].lines > 1, "放不下時片段在裡面換行");
  assert.deepEqual(errors, []);
  await context.close();
});

test("修改標題時輸入框裡是原本的標題；取消後括號片段還在", async () => {
  const { page, context, errors } = await open({ desktop });
  await openItem(page);
  await page.locator(".ado-hero h1").hover();
  await page.locator(".ado-hero h1 .ado-title-edit").click();
  const input = page.locator(".ado-hero h1 .ado-title-input");
  assert.equal(await input.inputValue(), TITLE);
  await input.press("Escape");
  check(await measure(page), "取消修改後");
  assert.deepEqual(errors, []);
  await context.close();
});

test("Wiki 頁面的大標題（補上的頁名、內容自己的大標題）也一樣", async () => {
  const WIKI = { id: "w1", name: "Contoso.wiki", project: "Contoso", projectId: "p1", code: false, repositoryId: "r1", mappedPath: "/", version: "wikiMaster", webUrl: "https://ado.test/c/Contoso/_wiki/wikis/Contoso.wiki" };
  const [A, B, C] = [`/${TITLE.replace("/", "／")}`, "/上線紀錄", "/登入流程（第二版）說明"];
  const name = A.slice(1);
  const wiki = {
    ado_account: { url: "https://ado.test/c", name: "王小明" },
    ado_wikis: [[WIKI]],
    ado_wiki_pages: [[{ path: A, id: 1, children: [] }, { path: B, id: 2, children: [] }, { path: C, id: 3, children: [] }]],
    ado_wiki_page: { $by: "path", values: { [A]: { content: "內容沒有大標題。", webUrl: null, etag: null }, [B]: { content: "# 上線紀錄（第二版）\n\n內容自己有大標題。", webUrl: null, etag: null }, [C]: { content: "# 登入流程（第二版）說明\n\n內文", webUrl: null, etag: null } } },
  };
  const { page, context, errors } = await open({ desktop: wiki, viewport: { width: 760, height: 800 } });
  await page.click("#side-tab-wiki");
  await page.click(`#wiki-host .wiki-page[data-path="${A}"]`);
  await page.locator(".issue-body > h1.page-hero .title-keep").first().waitFor();
  const m = await measure(page, ".issue-body > h1.page-hero");
  assert.equal(m.text, name);
  assert.equal(m.selected, name);
  assert.deepEqual(m.keeps.map((k) => k.text), KEPT);
  assert.equal(m.overflow, false);
  assert.ok(m.keeps.every((k) => k.lines === 1 && k.inside));
  // 頁名和內容的大標題不一樣：補上的頁名沒有括號，就只有文字。
  await page.click(`#wiki-host .wiki-page[data-path="${B}"]`);
  await page.waitForFunction(() => document.querySelector(".issue-body > h1.page-hero")?.textContent === "上線紀錄");
  assert.equal(await page.locator(".issue-body > h1.page-hero > *").count(), 0);
  assert.equal(await page.locator(".issue-body > h1:not(.page-hero)").textContent(), "上線紀錄（第二版）");
  // 內容的大標題就是頁名：直接用它（後面有標題的錨點），括號一樣包起來。
  await page.click(`#wiki-host .wiki-page[data-path="${C}"]`);
  await page.locator(".issue-body > h1.page-hero .title-keep").waitFor();
  assert.equal(await page.locator(".issue-body h1").count(), 1);
  assert.equal(await page.locator(".issue-body > h1.page-hero .title-keep").textContent(), "（第二版）");
  assert.equal(await page.locator(".issue-body > h1.page-hero").textContent(), "登入流程（第二版）說明");
  assert.deepEqual(errors, []);
  await context.close();
});

test("大標題折行時第一行寫滿才換行，不平均分成幾行", async () => {
  const title = "12月04日 22:00 部署單 #0001-04 " + "共用基礎平台的帳號查詢服務資料庫連線調整作業".repeat(2);
  const { page, context } = await open({ viewport: { width: 1100, height: 700 }, desktop: { ...desktop, ado_work_item: { ...ITEM, title } } });
  try {
    await page.keyboard.press("Control+P");
    await page.locator("dialog[open] input").first().fill("#42");
    await page.locator("dialog[open] [role=option]").first().waitFor();
    await page.keyboard.press("Enter");
    await page.waitForSelector(".ado-hero h1");
    const m = await page.evaluate(() => {
      const h1 = document.querySelector(".ado-hero h1");
      const range = document.createRange();
      range.selectNodeContents(h1);
      const rects = [...range.getClientRects()].filter((r) => r.width > 0);
      const top = Math.min(...rects.map((r) => Math.round(r.top)));
      const first = rects.filter((r) => Math.round(r.top) === top);
      const lines = new Set(rects.map((r) => Math.round(r.top))).size;
      const size = parseFloat(getComputedStyle(h1).fontSize);
      return { lines, gap: h1.getBoundingClientRect().right - Math.max(...first.map((r) => r.right)), size };
    });
    assert.ok(m.lines >= 2, JSON.stringify(m));
    // 第一行右邊剩下的空間放不下再兩個字。
    assert.ok(m.gap < m.size * 2, JSON.stringify(m));
  } finally {
    await context.close();
  }
});
