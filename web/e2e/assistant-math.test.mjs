/**
 * 助理的回答裡的公式（app/assistant.ts 的 showAnswer、plugins/math.ts 的 renderMathIn）：
 * 模型常把箭頭寫成 `$\rightarrow$`，要和預覽一樣顯示成符號，不能只看到「\rightarrow」。
 * 用假的原生端（見 helpers.mjs）。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { open } from "./helpers.mjs";

const ROOT = "C:\\Users\\me\\Documents\\產品";
const desktop = (settings) => ({
  startup_target: { kind: "folder", path: ROOT, name: "產品" },
  list_dir: { $by: "path", values: { [ROOT]: [] } },
  load_settings: JSON.stringify({ claudeApiEnabled: true, assistantProjects: [ROOT], assistantConfirmed: [ROOT], ...settings }),
  assistant_key_status: true,
  assistant_usage: { month: "2026-12", usd: 0, limit: 10 },
});
const answer = async (page, text) => {
  await page.locator(".cm-content").focus();
  await page.keyboard.press("Control+Shift+L");
  await page.locator("#assistant-panel textarea").fill("流程是什麼？");
  await page.locator("#assistant-panel textarea").press("Enter");
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "assistant_send"));
  await page.evaluate((text) => {
    const id = window.__fake.calls.find((c) => c.cmd === "assistant_send").args.id;
    window.__fake.emit("assistant-run", { kind: "delta", id, text });
    window.__fake.emit("assistant-run", { kind: "done", id, usd: 0.01, monthUsd: 0.01, stop: null });
  }, text);
  const body = page.locator("#assistant-panel .assistant-answer").last();
  await body.waitFor();
  return body;
};

test("回答裡的 $\\rightarrow$ 顯示成箭頭，不是文字", async () => {
  const { page, context, errors } = await open({ desktop: desktop({}) });
  const body = await answer(page, "- **需求 $\\rightarrow$ 規格 $\\rightarrow$ 計畫**。");
  await body.locator(".katex").first().waitFor();
  assert.equal(await body.locator(".katex").count(), 2);
  assert.doesNotMatch(await body.innerText(), /\\rightarrow/);
  assert.match(await body.innerText(), /→/);
  assert.deepEqual(errors, []);
  await context.close();
});

test("設定關掉公式時照原樣顯示", async () => {
  const { page, context, errors } = await open({ desktop: desktop({ math: false }) });
  const body = await answer(page, "需求 $\\rightarrow$ 規格");
  await page.locator("#assistant-panel .assistant-answer", { hasText: "規格" }).waitFor();
  assert.equal(await body.locator(".katex").count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
});
