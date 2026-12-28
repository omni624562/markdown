/**
 * 會用瀏覽器開的連結後面有一個小箭頭；oMarker 自己會開的（附件、工作項目）沒有（用假的原生端，見 helpers.mjs）。
 * 先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { calls, open, setText } from "./helpers.mjs";

const ITEM = {
  id: 42,
  title: "修正登入",
  state: "Active",
  kind: "Task",
  project: "產品",
  assignedTo: "王小明",
  changed: "2026-10-30T00:00:00Z",
  priority: 2,
  webUrl: "https://ado.test/c/產品/_workitems/edit/42",
};
const OUTSIDE = "https://contoso.sharepoint.com/sites/team/Shared%20Documents/Contoso_report_20261227.xlsx";
const ATTACHED = "https://ado.test/c/0a1b2c3d/_apis/wit/attachments/9f8e7d6c?fileName=test-result.xlsx";
const DETAIL = {
  ...ITEM,
  createdBy: "王小明",
  area: "產品",
  iteration: "產品",
  tags: [],
  description: `<p>說明：<a href="https://example.com/spec">規格</a>、<a href="https://ado.test/c/產品/_workitems/edit/7">相關的工作項目</a></p>`,
  details: null,
  rev: 3,
  relations: [],
  attachments: [],
  comments: [
    {
      id: 7,
      author: "王小明",
      created: "2026-10-28T01:00:00Z",
      text: `<p><a href="${OUTSIDE}">Contoso_季報與改善建議_20261227.xlsx</a></p><p><a href="${ATTACHED}">產品_測試結果.xlsx</a></p>`,
    },
  ],
};

/** 連結後面有沒有箭頭：有記號的類別，而且 ::after 真的畫得出來（有大小、有圖）。 */
const marked = (link) =>
  link.evaluate((a) => {
    const after = getComputedStyle(a, "::after");
    const mask = after.maskImage || after.webkitMaskImage || "";
    return a.classList.contains("ext-link") && after.content !== "none" && parseFloat(after.width) > 4 && mask.includes("svg");
  });

test("工作項目的留言與說明：連到外面的有箭頭，附件和工作項目沒有；點了還是用瀏覽器開", async () => {
  const { page, context, errors } = await open({ desktop: { ado_account: { url: "https://ado.test/c", name: "王小明" }, ado_work_item: DETAIL } });
  await page.keyboard.press("Control+P");
  await page.locator("dialog[open] input").first().fill("#42");
  await page.locator("dialog[open] [role=option]").first().waitFor();
  await page.keyboard.press("Enter");
  await page.waitForSelector(".ado-comment[data-index]");

  const outside = page.locator(".ado-comment a", { hasText: "季報" });
  const attached = page.locator(".ado-comment a", { hasText: "測試結果" });
  await page.waitForFunction(() => document.querySelector(".ado-comment a.ext-link"));
  assert.equal(await marked(outside), true);
  assert.equal(await marked(attached), false);
  assert.equal(await marked(page.locator(".issue-pane a", { hasText: "規格" }).first()), true);
  assert.equal(await marked(page.locator(".issue-pane a", { hasText: "相關的工作項目" }).first()), false);
  // 箭頭是畫上去的，不是文字：複製、選取時不會多出字。
  assert.equal(await outside.textContent(), "Contoso_季報與改善建議_20261227.xlsx");
  if (process.env.DUMP) await page.locator(".ado-comment[data-index]").first().screenshot({ path: `${process.env.DUMP}/comment.png` });

  await outside.click();
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "open_external"));
  assert.equal((await calls(page)).find((c) => c.cmd === "open_external").args.url, OUTSIDE);
  assert.deepEqual(errors, []);
  await context.close();
});

test("文件的預覽：外部網址有箭頭；文件內的錨點、相對路徑、圖片連結沒有", async () => {
  const { page, context, errors } = await open();
  await setText(page, ["# 標題", "", "[外面](https://example.com/a)、[錨點](#標題)、[別的文件](other.md)", "", "[![圖](data:image/gif;base64,R0lGODlhAQABAAAAACw=)](https://example.com/img)"].join("\n"));
  await page.click('button[data-view="split"]');
  const preview = page.locator("#preview");
  await preview.locator("a", { hasText: "外面" }).waitFor();
  await page.waitForFunction(() => document.querySelector("#preview a.ext-link"));
  assert.equal(await marked(preview.locator("a", { hasText: "外面" })), true);
  assert.equal(await marked(preview.locator("a", { hasText: "錨點" })), false);
  assert.equal(await marked(preview.locator("a", { hasText: "別的文件" })), false);
  assert.equal(await preview.locator("a:has(img)").evaluate((a) => a.classList.contains("ext-link")), false);

  // 改了網址，記號跟著變。
  await setText(page, "[外面](#標題)\n\n# 標題");
  await page.waitForFunction(() => !document.querySelector("#preview a.ext-link"));
  assert.deepEqual(errors, []);
  await context.close();
});
