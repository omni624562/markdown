/**
 * 依編號開啟工作項目（Ctrl+P 的 `#42`、連結）：看過的不等伺服器，馬上開分頁、顯示存下來的那一份，背景讀到再換上新的；
 * 沒看過的只讀一次（以前先讀一次問標題，開起來又讀一次）。用假的原生端（見 helpers.mjs）。
 * 先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { calls, open } from "./helpers.mjs";

const SUMMARY = {
  id: 42,
  title: "修正登入",
  state: "Active",
  kind: "Task",
  project: "產品",
  assignedTo: "王小明",
  changed: "2026-10-30T00:00:00Z",
  priority: 2,
  area: "產品",
  webUrl: "https://ado.test/c/產品/_workitems/edit/42",
};
const DETAIL = { ...SUMMARY, createdBy: "王小明", iteration: "產品", tags: [], description: "<p>伺服器上最新的說明</p>", details: null, rev: 3, relations: [], attachments: [], comments: [] };
const ACCOUNT = { url: "https://ado.test/c", name: "王小明" };
const COPY = JSON.stringify({ markdown: "# 修正登入\n\n上次存下來的說明\n", savedAt: Date.now() - 3600_000 });

async function openById(page, id) {
  await page.keyboard.press("Control+P");
  await page.locator("dialog[open] input").first().fill(`#${id}`);
  await page.locator("dialog[open] [role=option]").first().waitFor();
  await page.keyboard.press("Enter");
}
const reads = async (page) => (await calls(page)).filter((c) => c.cmd === "ado_work_item").length;

test("沒看過的工作項目：只向伺服器讀一次", async () => {
  const { page, context, errors } = await open({ desktop: { ado_account: ACCOUNT, ado_work_item: DETAIL } });
  await openById(page, 42);
  await page.locator(".issue-pane").locator("p", { hasText: "伺服器上最新的說明" }).waitFor();
  await page.waitForTimeout(300);
  assert.equal(await reads(page), 1);
  assert.deepEqual(errors, []);
  await context.close();
});

test("看過的工作項目：伺服器還沒回應就看得到存下來的那一份，讀到再換上新的", async () => {
  const { page, context, errors } = await open({
    desktop: {
      ado_account: ACCOUNT,
      offline_get: { $by: "key", values: { "page:ado:42": COPY } },
      ado_work_item: { $delay: 2500, value: DETAIL },
    },
  });
  // 上一次執行看過這個項目。
  await page.evaluate((item) => localStorage.setItem("md-editor:work-items-known", JSON.stringify({ server: "https://ado.test/c", items: [item] })), SUMMARY);
  await page.reload();
  await page.waitForSelector(".cm-editor .cm-content");
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "ado_account"));
  const started = Date.now();
  await openById(page, 42);
  const pane = page.locator(".issue-pane");
  await pane.getByText("上次存下來的說明").waitFor({ timeout: 1500 });
  assert.ok(Date.now() - started < 2000, "不用等伺服器");
  await pane.getByText("正在更新").waitFor();
  assert.equal(await page.locator(".toast", { hasText: "正在開啟工作項目" }).count(), 0);
  // 伺服器回應了：換上新的，提示收起來；一共只讀一次。
  await pane.locator("p", { hasText: "伺服器上最新的說明" }).waitFor();
  await pane.getByText("正在更新").waitFor({ state: "hidden" });
  assert.equal(await reads(page), 1);
  assert.deepEqual(errors, []);
  await context.close();
});

test("換了伺服器：別台記下的摘要不算數，照舊先問伺服器", async () => {
  const { page, context, errors } = await open({ desktop: { ado_account: { url: "https://tfs.test/c", name: "王小明" }, ado_work_item: { $delay: 800, value: { ...DETAIL, title: "另一台的項目" } } } });
  await page.evaluate((item) => localStorage.setItem("md-editor:work-items-known", JSON.stringify({ server: "https://ado.test/c", items: [item] })), SUMMARY);
  await page.reload();
  await page.waitForSelector(".cm-editor .cm-content");
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "ado_account"));
  await openById(page, 42);
  await page.locator("#tab-bar .tab", { hasText: "另一台的項目" }).waitFor();
  assert.equal(await page.locator("#tab-bar .tab", { hasText: "修正登入" }).count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test("記下的摘要壞了（不是 JSON、格式不對、欄位型別不對）：當成沒看過，照伺服器的開", async () => {
  const { page, context, errors } = await open({ desktop: { ado_account: ACCOUNT, ado_work_item: DETAIL } });
  const server = ACCOUNT.url;
  const broken = [
    "{不是 JSON",
    JSON.stringify("字串"),
    JSON.stringify({ server, items: "x" }),
    JSON.stringify({ server, items: [null, 3, {}, { id: 42 }] }),
    JSON.stringify({ server, items: [{ ...SUMMARY, state: null, project: 5, assignedTo: {}, changed: [], priority: "高", area: 7 }] }),
    JSON.stringify({ server, items: [{ ...SUMMARY, state: undefined, project: undefined }] }),
  ];
  for (const value of broken) {
    await page.evaluate((value) => localStorage.setItem("md-editor:work-items-known", value), value);
    await page.reload();
    await page.waitForSelector(".cm-editor .cm-content");
    await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "ado_account"));
    await openById(page, 42);
    await page.locator(".issue-pane").locator("p", { hasText: "伺服器上最新的說明" }).waitFor({ timeout: 8000 }).catch(() => assert.fail(`打不開：${value}`));
    assert.deepEqual(errors, [], value);
  }
  await context.close();
});

test("記得的工作項目在伺服器上已經刪掉（或沒有權限了）：分頁寫出原因，不會卡住", async () => {
  const { page, context, errors } = await open({ desktop: { ado_account: ACCOUNT, ado_work_item: { $error: "找不到工作項目 #42" } } });
  await page.evaluate((item) => localStorage.setItem("md-editor:work-items-known", JSON.stringify({ server: "https://ado.test/c", items: [item] })), SUMMARY);
  await page.reload();
  await page.waitForSelector(".cm-editor .cm-content");
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "ado_account"));
  await openById(page, 42);
  await page.locator(".issue-pane").getByText("找不到工作項目 #42").first().waitFor();
  assert.equal(await page.locator(".issue-pane").getByText("正在更新").isVisible(), false);
  assert.deepEqual(errors, []);
  await context.close();
});
