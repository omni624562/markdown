/**
 * 工作項目的文字檔附件可以在分頁裡修改（app/attachment-edit.ts）：附件清單那一列的鉛筆，或閱讀附件時標頭的「編輯」。
 * 存檔時用同樣的檔名上傳成新的附件、拿掉原本的那一個；原本的換行（CRLF）照原樣存回。「完成編輯」換回閱讀。
 * 用假的原生端（見 helpers.mjs）。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { open } from "./helpers.mjs";

const OLD = "https://ado.test/c/_apis/wit/attachments/old1";
const NEW = "https://ado.test/c/_apis/wit/attachments/new1";
const attachment = (name, url) => ({ name, url, size: 120, created: "2026-10-29T03:00:00Z", comment: null });
const DETAIL = {
  id: 42,
  title: "整理交付文件",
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
  attachments: [
    attachment("交付報告.md", OLD),
    attachment("測試案例.xlsx", "https://ado.test/c/_apis/wit/attachments/x1"),
    attachment("會議紀錄.pdf", "https://ado.test/c/_apis/wit/attachments/x2"),
  ],
  comments: [],
};

async function openItem(page) {
  await page.keyboard.press("Control+P");
  await page.locator("dialog[open] input").first().fill("#42");
  await page.locator("dialog[open] [role=option]").first().waitFor();
  await page.keyboard.press("Enter");
  await page.locator(".ado-att", { hasText: "交付報告.md" }).waitFor();
}

test("文字檔附件：鉛筆開始修改，Ctrl+S 上傳成同名的新附件並拿掉原本的，CRLF 照原樣；Excel 附件也有鉛筆、PDF 沒有", async () => {
  const { page, context, errors } = await open({
    desktop: {
      ado_account: { url: "https://ado.test/c", name: "王小明" },
      ado_work_item: DETAIL,
      ado_attachment_text: "# 交付報告\r\n\r\n- 第一版\r\n",
      ado_attachment_upload: NEW,
    },
  });
  await openItem(page);
  // Excel、Word 也有鉛筆（在內建檢視裡修改）；PDF 不能改，沒有鉛筆。
  assert.equal(await page.locator(".ado-att", { hasText: "測試案例.xlsx" }).locator(".ado-att-edit").count(), 1);
  assert.equal(await page.locator(".ado-att", { hasText: "會議紀錄.pdf" }).locator(".ado-att-edit").count(), 0);
  // 清單：沒有鉛筆的那一列留空位，另存、刪除上下對齊。
  await page.locator(".issue-body button", { hasText: "清單" }).click();
  const saves = page.locator(".issue-body tr .ado-att-cell-save button[aria-label^='另存']");
  await saves.first().waitFor();
  const xs = await saves.evaluateAll((bs) => bs.map((b) => Math.round(b.getBoundingClientRect().left)));
  assert.equal(new Set(xs).size, 1, xs.join(","));
  await page.locator(".issue-body button", { hasText: "卡片" }).click();
  await page.locator(".ado-att", { hasText: "交付報告.md" }).locator(".ado-att-edit").click();
  const tab = page.locator(".tab.tab-attachment");
  await tab.waitFor();
  assert.match(await tab.getAttribute("title"), /工作項目 42 的附件/);
  assert.match(await tab.textContent(), /交付報告\.md/);
  await page.locator(".cm-content", { hasText: "第一版" }).waitFor();
  assert.ok(await page.locator(".wiki-done").isVisible(), "狀態列有「完成編輯」");

  await page.locator(".cm-content").click();
  await page.keyboard.press("Control+End");
  await page.keyboard.insertText("- 第二版\n");
  await page.keyboard.press("Control+s");
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "ado_work_item_update"));
  const [sent] = await page.evaluate(() =>
    window.__fake.calls.filter((c) => c.cmd === "ado_attachment_upload").map((c) => new TextDecoder().decode(c.args)),
  );
  assert.equal(sent, "# 交付報告\r\n\r\n- 第一版\r\n- 第二版\r\n");
  const [update] = await page.evaluate(() => window.__fake.calls.filter((c) => c.cmd === "ado_work_item_update").map((c) => c.args));
  assert.deepEqual([update.id, update.change.attachments, update.change.attachmentsRemove.map((u) => u.split("?")[0])], [42, [NEW], [OLD]]);
  // 存好了：分頁不再標成有未存檔的變更（完成編輯時不會再問）。
  await page.waitForFunction(() => !document.querySelector(".tab.tab-attachment .dirty"));

  // 完成編輯：換回閱讀（新的附件）。
  await page.locator(".wiki-done").click();
  await page.locator(".tab.tab-attachment").waitFor({ state: "detached" });
  await page.locator(".issue-pane .issue-body", { hasText: "第一版" }).waitFor();
  assert.deepEqual(errors, []);
  await context.close();
});

test("閱讀文字檔附件時，標頭的「編輯」也能開始修改", async () => {
  const { page, context, errors } = await open({
    desktop: {
      ado_account: { url: "https://ado.test/c", name: "王小明" },
      ado_work_item: DETAIL,
      ado_attachment_text: "# 交付報告\n",
    },
  });
  await openItem(page);
  await page.locator(".ado-att", { hasText: "交付報告.md" }).locator(".ado-att-name").click();
  await page.locator(".issue-pane .issue-body", { hasText: "交付報告" }).first().waitFor();
  await page.locator(".issue-pane").getByRole("button", { name: "編輯", exact: true }).click();
  await page.locator(".tab.tab-attachment").waitFor();
  assert.deepEqual(errors, []);
  await context.close();
});
