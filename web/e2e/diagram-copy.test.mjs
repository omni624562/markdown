/**
 * 流程圖「複製成圖片」：複製出來的是白底、淺色的圖（介面是深色時也一樣），貼到文件、簡報裡不會是一塊深色。
 * 先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { open, setText } from "./helpers.mjs";

const DOC = "# 流程\n\n```mermaid\ngraph TD\n  A[填寫資料] --> B[寄出驗證信]\n```\n\n結尾\n";

/** 剪貼簿裡的圖片：左上角的顏色，和深色的點佔多少。 */
const clipboardImage = (page) =>
  page.evaluate(async () => {
    const img = new Image();
    img.src = URL.createObjectURL(window.__copied);
    await img.decode();
    const canvas = document.createElement("canvas");
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(img, 0, 0);
    const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    let dark = 0;
    for (let i = 0; i < data.length; i += 4) if (data[i] + data[i + 1] + data[i + 2] < 384) dark++;
    return { corner: [...data.slice(0, 4)], dark: dark / (data.length / 4) };
  });

for (const theme of ["light", "dark"]) {
  test(`${theme}：複製成圖片是白底的，畫面上的圖不變`, async () => {
    const { page, context, errors } = await open({ desktop: {} });
    // 測試的網址不是安全來源，沒有剪貼簿：換成假的，記下寫進去的圖片。
    await page.evaluate(() => {
      window.ClipboardItem = class {
        constructor(data) {
          this.data = data;
        }
      };
      const write = async ([item]) => void (window.__copied = await item.data["image/png"]);
      Object.defineProperty(navigator, "clipboard", { value: { write }, configurable: true });
    });
    await page.emulateMedia({ colorScheme: theme });
    await setText(page, DOC);
    const copy = page.locator('button[aria-label="複製成圖片"]').first();
    await copy.waitFor({ state: "attached" });
    const shown = () => page.locator(".cm-content svg, #preview svg").first().evaluate((svg) => svg.outerHTML);
    const before = await shown();
    // 工具列滑鼠移到圖上才出現；真的按下去（寫入剪貼簿要是使用者的操作）。
    await page.locator(".cm-content svg, #preview svg").first().hover();
    await copy.click();
    await page.locator(".toast", { hasText: "已把流程圖複製成圖片" }).waitFor();
    const image = await clipboardImage(page);
    assert.deepEqual(image.corner, [255, 255, 255, 255]);
    assert.ok(image.dark < 0.2, `深色的點佔 ${image.dark}`);
    // 重畫成白底只是為了複製：畫面上的圖還是原本的樣子。
    await page.waitForTimeout(300);
    assert.equal(await shown(), before);
    assert.deepEqual(errors, []);
    await context.close();
  });
}
