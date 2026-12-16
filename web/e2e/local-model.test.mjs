/**
 * 地端模型（app/assistant-provider.ts、app/local-model-settings.ts）：和 Claude API 助理分開開關。
 * 只開地端模型時助理用它（送 `local_model_send`，不估算費用、不上網查）；兩個都開時在助理的模型選單選。
 * 設定的「地端模型」那一頁可以測試連線，並從伺服器的模型清單直接選。
 * 用假的原生端（見 helpers.mjs）。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { calls, open } from "./helpers.mjs";

const ROOT = "C:\\Users\\me\\Documents\\產品";
const LOCAL = { localModelEnabled: true, localModelUrl: "http://llm.test:8000/v1", localModelName: "gemma" };
const desktop = (settings) => ({
  startup_target: { kind: "folder", path: ROOT, name: "產品" },
  list_dir: { $by: "path", values: { [ROOT]: [] } },
  load_settings: JSON.stringify({ assistantProjects: [ROOT], assistantConfirmed: [ROOT], ...settings }),
  assistant_key_status: true,
  assistant_usage: { month: "2026-12", usd: 1.5, limit: 10 },
  local_model_key_status: false,
  local_model_test: [["gemma", "qwen"]],
});
const count = async (page, cmd) => (await calls(page)).filter((c) => c.cmd === cmd).length;
const ask = async (page, text, cmd, n) => {
  await page.locator("#assistant-panel textarea").fill(text);
  await page.locator("#assistant-panel textarea").press("Enter");
  await page.waitForFunction(([cmd, n]) => window.__fake.calls.filter((c) => c.cmd === cmd).length === n, [cmd, n]);
  return page.evaluate(([cmd, n]) => {
    const call = window.__fake.calls.filter((c) => c.cmd === cmd)[n - 1];
    window.__fake.emit("assistant-run", { kind: "delta", id: call.args.id, text: "好的。" });
    window.__fake.emit("assistant-run", { kind: "done", id: call.args.id, usd: 0, monthUsd: 0, stop: null, local: cmd === "local_model_send" });
    return call.args.request;
  }, [cmd, n]);
};

test("只開地端模型：助理用它回答；不估算費用、不列上網查；深入思考照樣能開", async () => {
  const { page, context, errors } = await open({ desktop: desktop(LOCAL) });
  await page.locator(".cm-content").focus();
  await page.keyboard.insertText("# 會議\n");
  await page.keyboard.press("Control+Shift+L");
  await page.locator("#assistant-panel textarea").waitFor();
  assert.match(await page.locator("#assistant-model").textContent(), /地端 gemma/);

  const req = await ask(page, "摘要這份文件", "local_model_send", 1);
  assert.equal(req.deep, false);
  assert.ok(req.system.length > 0);
  assert.equal(await count(page, "assistant_send"), 0, "不送到 Claude");
  await page.locator("#assistant-panel .assistant-answer", { hasText: "好的。" }).first().waitFor();

  await page.locator("#assistant-plus").click();
  const menu = page.locator("#assistant-plus-popover");
  await menu.waitFor();
  assert.equal(await menu.getByText("估算這一題的費用").count(), 0);
  assert.equal(await menu.getByText("上網查").count(), 0);
  await menu.getByRole("menuitemcheckbox", { name: "深入思考" }).click();
  await page.keyboard.press("Escape");
  assert.equal((await ask(page, "再仔細一點", "local_model_send", 2)).deep, true);
  assert.deepEqual(errors, []);
  await context.close();
});

test("兩個都開：模型選單分 Claude API 與地端模型兩區，選地端後改送到地端；記住選擇", async () => {
  const { page, context, errors } = await open({ desktop: desktop({ ...LOCAL, claudeApiEnabled: true }) });
  await page.locator(".cm-content").focus();
  await page.keyboard.press("Control+Shift+L");
  await page.locator("#assistant-panel textarea").waitFor();
  // 預設是 Claude。
  assert.doesNotMatch(await page.locator("#assistant-model").textContent(), /地端/);
  await ask(page, "你好", "assistant_send", 1);

  await page.locator("#assistant-model").click();
  const menu = page.locator("#assistant-model-popover");
  await menu.waitFor();
  assert.equal(await menu.getByText("Claude API", { exact: true }).count(), 1);
  assert.equal(await menu.getByText("地端模型", { exact: true }).count(), 1);
  await menu.getByRole("menuitemradio", { name: "地端 gemma" }).click();
  await page.waitForFunction(() => document.querySelector("#assistant-model").textContent.includes("地端 gemma"));
  const saved = (await calls(page)).filter((c) => c.cmd === "save_settings").map((c) => JSON.parse(c.args.json));
  assert.equal(saved.at(-1).assistantProvider, "local");

  await ask(page, "再說一次", "local_model_send", 1);
  assert.equal(await count(page, "assistant_send"), 1);
  assert.deepEqual(errors, []);
  await context.close();
});

test("設定：地端模型自成一頁；測試連線列出伺服器上的模型，按一下就填進模型名稱", async () => {
  const { page, context, errors } = await open({ desktop: desktop({ localModelUrl: "http://llm.test:8000/v1" }) });
  await page.locator(".cm-content").focus();
  await page.keyboard.press("Control+,");
  const dialog = page.locator("dialog.settings[open]");
  await dialog.locator("[role=tab]", { hasText: "地端模型" }).click();
  const card = dialog.locator("#local-model-settings");
  await card.waitFor();
  assert.equal(await card.locator('[data-key="localModelEnabled"]').isChecked(), false);
  assert.match(await card.textContent(), /沒有設定（不需要金鑰的伺服器不用設定）/);
  assert.match(await card.textContent(), /和 Claude API 助理共用/);

  await card.getByRole("button", { name: "測試連線" }).click();
  await page.waitForFunction(() => document.querySelector("#local-model-test-status")?.textContent.includes("連線成功"));
  assert.match(await card.locator("#local-model-test-status").textContent(), /gemma、qwen/);
  const test = (await calls(page)).find((c) => c.cmd === "local_model_test");
  assert.deepEqual(test.args, { url: "http://llm.test:8000/v1", noProxy: true });

  await card.getByRole("button", { name: "用 qwen" }).click();
  await page.waitForFunction(() => document.querySelector('[data-key="localModelName"]').value === "qwen");
  assert.equal(await card.getByRole("button", { name: "用 qwen" }).isVisible(), false, "選好的不再列出");

  await card.locator('[data-key="localModelEnabled"]').check();
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "save_settings" && JSON.parse(c.args.json).localModelEnabled));
  const saved = (await calls(page)).filter((c) => c.cmd === "save_settings").map((c) => JSON.parse(c.args.json));
  assert.equal(saved.at(-1).localModelName, "qwen");
  assert.deepEqual(errors, []);
  await context.close();
});

test("圖示：標題列的助理按鈕跟著現在用的模型（Claude 的標誌、地端依名稱自動選 Gemma）；模型選單每一項都有圖示", async () => {
  const { page, context, errors } = await open({ desktop: desktop({ ...LOCAL, claudeApiEnabled: true }) });
  const top = page.locator("#top-assistant");
  await top.waitFor();
  assert.equal(await top.locator("svg.model-icon").getAttribute("data-brand"), "claude");
  assert.match(await top.getAttribute("title"), /助理（Claude）/);

  await top.click();
  await page.locator("#assistant-model").click();
  const menu = page.locator("#assistant-model-popover");
  await menu.waitFor();
  assert.equal(await menu.locator('svg.model-icon[data-brand="claude"]').count(), 3);
  await menu.getByRole("menuitemradio", { name: "地端 gemma" }).locator('svg.model-icon[data-brand="gemma"]').waitFor();
  await menu.getByRole("menuitemradio", { name: "地端 gemma" }).click();
  await page.waitForFunction(() => document.querySelector("#top-assistant svg.model-icon")?.dataset.brand === "gemma");
  assert.match(await top.getAttribute("title"), /助理（地端 gemma）/);
  assert.equal(await page.locator('#assistant-model svg.model-icon[data-brand="gemma"]').count(), 1);
  assert.deepEqual(errors, []);
  await context.close();
});

test("圖示：設定可以改選 Gemma 的標誌或自己的圖片；移除圖片後回到自動", async () => {
  const { page, context, errors } = await open({ desktop: desktop({ ...LOCAL, localModelName: "my-model" }) });
  const top = page.locator("#top-assistant");
  await top.waitFor();
  // 認不出來的名稱：伺服器圖示。
  assert.equal(await top.locator("svg.model-icon").getAttribute("data-brand"), null);
  await page.locator(".cm-content").focus();
  await page.keyboard.press("Control+,");
  const dialog = page.locator("dialog.settings[open]");
  await dialog.locator("[role=tab]", { hasText: "地端模型" }).click();
  const icons = dialog.locator(".local-model-icons");
  await icons.waitFor();
  assert.equal(await icons.locator('[data-value="auto"]').getAttribute("aria-checked"), "true");
  assert.match(await icons.locator('[data-value="auto"]').getAttribute("title"), /伺服器/);

  assert.equal(await icons.locator("[role=radio]").count(), 3, "自動、Gemma、伺服器");
  await icons.locator('[data-value="gemma"]').click();
  await page.waitForFunction(() => document.querySelector("#top-assistant svg.model-icon")?.dataset.brand === "gemma");
  assert.equal(await icons.locator('[data-value="gemma"]').getAttribute("aria-checked"), "true");

  // 1×1 的 PNG。
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
  await icons.locator("input[type=file]").setInputFiles({ name: "logo.png", mimeType: "image/png", buffer: png });
  await top.locator("img.model-icon").waitFor();
  assert.match(await top.locator("img.model-icon").getAttribute("src"), /^data:image\/png;base64,/);
  assert.equal(await icons.locator('[data-value="custom"]').getAttribute("aria-checked"), "true");
  const saved = (await calls(page)).filter((c) => c.cmd === "save_settings").map((c) => JSON.parse(c.args.json));
  assert.equal(saved.at(-1).localModelIcon, "custom");

  await icons.getByRole("button", { name: "移除圖片" }).click();
  await top.locator("img.model-icon").waitFor({ state: "detached" });
  assert.equal(await icons.locator('[data-value="auto"]').getAttribute("aria-checked"), "true");
  assert.equal(await icons.locator('[data-value="custom"]').count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
});
