/**
 * 複製為格式文字時的本機圖片：把圖片內容嵌進剪貼簿（data:），不放 file:/// 的本機路徑
 * （路徑裡有使用者名稱與資料夾名稱，貼到信件、聊天裡會跟著出去）。讀不到的圖片維持原本的相對路徑。
 * 用假的原生端（見 helpers.mjs）。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { open, runCommand } from "./helpers.mjs";

const PATH = "C:\\Users\\me\\Documents\\產品\\週報.md";
const TEXT = "# 週報\n\n![流程](images/flow.png)\n\n![不見了](images/gone.png)\n";
// 1×1 的 PNG。
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

test("複製為格式文字：本機圖片嵌成 data:，剪貼簿裡沒有本機路徑", async () => {
  const { page, context, errors } = await open({
    desktop: { startup_target: { kind: "file", path: PATH, name: "週報.md", text: TEXT, encoding: "utf-8" } },
  });
  await page.route("http://mdimg.localhost/**", (route) => {
    const url = decodeURIComponent(route.request().url());
    return url.includes("flow.png") ? route.fulfill({ status: 200, contentType: "image/png", body: PNG }) : route.fulfill({ status: 404, body: "" });
  });
  await page.locator(".cm-content").waitFor();
  await page.evaluate(() => {
    window.ClipboardItem = class {
      constructor(items) {
        this.items = items;
      }
    };
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        write: async (list) => {
          const out = {};
          for (const item of list) for (const [type, blob] of Object.entries(item.items)) out[type] = await blob.text();
          window.__clip = out;
        },
      },
    });
  });
  await runCommand(page, "複製為格式文字");
  await page.waitForFunction(() => window.__clip);
  const html = await page.evaluate(() => window.__clip["text/html"]);
  assert.match(html, /<img[^>]+src="data:image\/png;base64,/, "讀得到的圖片嵌進去");
  assert.match(html, /src="images\/gone\.png"/, "讀不到的維持相對路徑");
  for (const leak of ["file:", "Users", "Documents", "mdimg.localhost"]) assert.ok(!html.includes(leak), `剪貼簿裡沒有「${leak}」`);
  assert.deepEqual(errors.filter((e) => !/404|Failed to load resource/.test(e)), []);
  await context.close();
});
