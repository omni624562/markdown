/**
 * 匯出 PDF：很寬的橫向流程圖縮到紙張寬度後字太小時，改成由上往下畫；不寬的照原本的方向。
 * 匯出 HTML 不受影響（螢幕夠寬）。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { calls, open, runCommand, setText } from "./helpers.mjs";

const chain = (direction, count) =>
  ["```mermaid", `graph ${direction}`, ...Array.from({ length: count - 1 }, (_, i) => `  N${i}[步驟 ${i + 1}] --> N${i + 1}[步驟 ${i + 2}]`), "```"].join("\n");
const DOC = [chain("LR", 10), chain("LR", 2)].join("\n\n");
/** 每張圖的寬、高（viewBox）。 */
const sizes = (svgs) => svgs.map((box) => box.split(/\s+/).map(Number)).map(([, , width, height]) => ({ width, height }));

test("PDF：十個步驟的橫向流程圖變成直的，兩個步驟的還是橫的", async () => {
  const { page, context, errors } = await open();
  await page.evaluate(() => (window.print = () => {}));
  await setText(page, DOC);
  await runCommand(page, "匯出成 PDF");
  await page.locator("dialog[open] button[value=ok]").click();
  await page.waitForFunction(() => document.getElementById("print-root")?.shadowRoot?.querySelectorAll(".mermaid-diagram svg").length === 2);
  const [wide, narrow] = sizes(
    await page.evaluate(() => [...document.getElementById("print-root").shadowRoot.querySelectorAll(".mermaid-diagram svg")].map((svg) => svg.getAttribute("viewBox"))),
  );
  assert.ok(wide.height > wide.width, `${wide.width}x${wide.height}`);
  assert.ok(narrow.width > narrow.height, `${narrow.width}x${narrow.height}`);
  assert.deepEqual(errors, []);
  await context.close();
});

test("HTML：照原本的方向", async () => {
  const { page, context, errors } = await open({ desktop: { save_file: { status: "cancelled" } } });
  await setText(page, DOC);
  await runCommand(page, "匯出成 HTML");
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "save_file"));
  const { args } = (await calls(page)).find((c) => c.cmd === "save_file");
  const html = Object.values(args).find((v) => typeof v === "string" && v.includes("<!doctype html>"));
  const [wide] = sizes([...html.matchAll(/<svg[^>]*viewBox="([^"]*)"/g)].map((m) => m[1]));
  assert.ok(wide.width > wide.height, `${wide.width}x${wide.height}`);
  assert.deepEqual(errors, []);
  await context.close();
});
