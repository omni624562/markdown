/**
 * 工作項目的草稿分頁（app/work-item-draft.ts）：用選取的文字建立工作項目時，草稿開成一個分頁，
 * 樣子和建好的工作項目一樣（類型、大標題、欄位，下面是排版好的內容）；按「建立」之前不會建立任何東西。
 * 內容可以切換成 Markdown 修改；還沒建立就關分頁先問；建立之後在文件那一行後面補上連結，分頁換成建好的工作項目。
 * 用假的原生端（見 helpers.mjs）。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { calls, open, setText } from "./helpers.mjs";

const desktop = () => ({
  ado_account: { url: "https://ado.test/c", name: "王小明" },
  ado_work_items: [[]],
  ado_work_item_filters: { projects: ["產品"], kinds: ["Task", "Bug"] },
  ado_work_item_create: { id: 4321, kind: "Task", title: "首頁圖片改用延遲載入", state: "New", webUrl: "https://ado.test/c/產品/_workitems/edit/4321" },
  ado_work_item: null,
});
const creates = async (page) => (await calls(page)).filter((c) => c.cmd === "ado_work_item_create").map((c) => c.args.item);
const DOC = "- 首頁圖片改用延遲載入\n  首頁的圖片太大，**捲到才載入**。\n\n其他筆記";

/** 選取前兩行，用指令面板「用選取的文字建立工作項目」。 */
async function openDraft(page) {
  await setText(page, DOC);
  await page.keyboard.press("Control+Home");
  await page.keyboard.press("Shift+ArrowDown");
  await page.keyboard.press("Shift+End");
  await page.keyboard.press("Control+Shift+P");
  await page.locator("dialog[open] input").first().fill("用選取的文字建立工作項目");
  await page.keyboard.press("Enter");
  const draft = page.locator(".issue-body .wi-draft");
  await draft.waitFor();
  await page.waitForFunction(() => document.querySelector(".wi-draft select")?.value === "產品");
  return draft;
}

test("選取的文字開成草稿分頁：標題、排版好的內容；按「建立」才建立，文件補上連結，分頁換成工作項目", async () => {
  const { page, context, errors } = await open({ desktop: desktop() });
  const draft = await openDraft(page);
  assert.equal(await draft.locator(".wi-draft-title").inputValue(), "首頁圖片改用延遲載入");
  // 類型與「還沒建立」在標頭；內容排版好（粗體），不是原始的 Markdown。
  assert.equal(await page.locator(".issue-head select.wi-draft-kind").inputValue(), "Task");
  assert.equal(await page.locator(".issue-head .wi-draft-state").textContent(), "還沒建立");
  assert.equal(await page.locator(".issue-body > p strong").textContent(), "捲到才載入");
  assert.equal(await draft.locator(".md-field").isVisible(), false);
  assert.equal(await page.locator(".tab.tab-item[aria-selected=true]").textContent(), "首頁圖片改用延遲載入");
  assert.deepEqual(await creates(page), []);

  // 改內容：切成 Markdown，改完按「完成」換回排版好的樣子。
  await draft.getByRole("button", { name: "編輯內容" }).click();
  const body = draft.locator(".md-field .cm-content");
  assert.equal(await body.isVisible(), true);
  assert.equal(await page.locator(".issue-body > p strong").isVisible(), false, "編輯時藏起排版好的內容");
  await body.evaluate((el) => (el.closest(".md-field").value = "首頁的圖片太大，**捲到才載入**。\n\n- 先改輪播"));
  await draft.getByRole("button", { name: "完成" }).click();
  await page.locator(".issue-body > ul li", { hasText: "先改輪播" }).waitFor();
  assert.equal(await body.isVisible(), false);

  // 換類型：標頭的標籤跟著換。
  await page.locator(".issue-head select.wi-draft-kind").selectOption("Bug");
  assert.equal(await page.locator(".issue-head select.wi-draft-kind").getAttribute("data-wi-kind"), "bug");

  await draft.locator(".wi-draft-title").focus();
  await page.keyboard.press("Control+Enter");
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "ado_work_item_create"));
  const [made] = await creates(page);
  assert.equal(made.title, "首頁圖片改用延遲載入");
  assert.equal(made.kind, "Bug");
  assert.match(made.description, /先改輪播/);
  await page.waitForFunction(() => !document.querySelector(".wi-draft"));
  // 文件那一行後面補上連結。
  await page.waitForFunction(() => document.querySelector(".cm-content").textContent.includes("4321"));
  assert.deepEqual(await page.locator(".tab.tab-item").evaluateAll((l) => l.map((x) => x.title)), ["Task 4321：首頁圖片改用延遲載入"], "草稿分頁關掉，只留建好的工作項目");
  assert.deepEqual(errors, []);
  await context.close();
});

test("還沒建立就關分頁、按「捨棄」：先問；取消就留著，捨棄就關掉，不建立", async () => {
  const { page, context, errors } = await open({ desktop: desktop() });
  const draft = await openDraft(page);
  const tab = page.locator(".tab.tab-item[aria-selected=true]");
  await tab.locator(".tab-close").click();
  const ask = page.locator("dialog.choice[open]");
  await ask.waitFor();
  assert.equal(await ask.locator("h2").textContent(), "捨棄這個工作項目草稿？");
  await ask.getByRole("button", { name: "取消" }).click();
  assert.equal(await draft.isVisible(), true, "取消就留著");

  await page.locator(".wi-draft-actions").getByRole("button", { name: "捨棄" }).click();
  await ask.waitFor();
  await ask.getByRole("button", { name: "捨棄" }).click();
  await page.waitForFunction(() => !document.querySelector(".wi-draft"));
  assert.equal(await page.locator(".tab.tab-item").count(), 0);
  assert.deepEqual(await creates(page), []);
  assert.deepEqual(errors, []);
  await context.close();
});

test("草稿：正在填標題時按 Esc 不會離開這個分頁", async () => {
  const { page, context, errors } = await open({ desktop: desktop() });
  const draft = await openDraft(page);
  await draft.locator(".wi-draft-title").focus();
  await page.keyboard.type("改一下");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
  assert.equal(await draft.isVisible(), true, "草稿還在畫面上");
  assert.match(await draft.locator(".wi-draft-title").inputValue(), /改一下/);
  assert.deepEqual(errors, []);
  await context.close();
});
