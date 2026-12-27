/**
 * 匯出 HTML（PDF 用同一份內容）裡的圖表畫成白紙上的樣子：介面是深色時，匯出的圖也是淺色、深色字，
 * 圖自己墊白底（讀的人用深色主題也看得到）。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { test } from "node:test";
import { calls, open, runCommand, setText } from "./helpers.mjs";

const DOC = "# 流程\n\n```mermaid\ngraph TD\n  A[填寫資料] --> B[寄出驗證信]\n```\n";

/** 匯出的 HTML 裡，方塊的底色和文字的顏色。 */
const colors = (page, html) =>
  page.evaluate((source) => {
    const doc = new DOMParser().parseFromString(source, "text/html");
    const figure = doc.querySelector("figure.mermaid-diagram");
    const host = document.createElement("div");
    host.innerHTML = figure.outerHTML;
    document.body.append(host);
    // 顏色可能寫成 rgb(…) 或 color(srgb …)：畫一個點再讀回來，得到 0–255 的紅綠藍加總。
    const ctx = document.createElement("canvas").getContext("2d");
    const sum = (color) => {
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 1, 1);
      const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
      return r + g + b;
    };
    const result = {
      background: host.firstElementChild.style.backgroundColor,
      node: sum(getComputedStyle(host.querySelector(".node rect")).fill),
      text: sum(getComputedStyle(host.querySelector(".node text")).fill),
    };
    host.remove();
    return result;
  }, html);

const exported = {};
for (const theme of ["light", "dark"]) {
  test(`${theme}：匯出的圖是淺色方塊、深色字、白底`, async () => {
    const { page, context, errors } = await open({ desktop: { save_file: { status: "cancelled" } } });
    await page.emulateMedia({ colorScheme: theme });
    await setText(page, DOC);
    await runCommand(page, "匯出成 HTML");
    await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "save_file"));
    const { args } = (await calls(page)).find((c) => c.cmd === "save_file");
    const html = Object.values(args).find((v) => typeof v === "string" && v.includes("<!doctype html>"));
    if (process.env.DUMP) await writeFile(`${process.env.DUMP}/export-${theme}.html`, html);
    const c = await colors(page, html);
    assert.equal(c.background, "rgb(255, 255, 255)");
    assert.ok(c.node > 600, `方塊的底色要是淺的：${c.node}`);
    assert.ok(c.text < 300, `字要是深的：${c.text}`);
    exported[theme] = c;
    if (exported.light && exported.dark) assert.deepEqual(exported.dark, exported.light, "兩種主題匯出的圖一樣");
    assert.deepEqual(errors, []);
    await context.close();
  });
}
