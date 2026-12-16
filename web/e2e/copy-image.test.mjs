/**
 * 複製圖片：預覽、工作項目裡的圖片，滑鼠移上去右上角有「複製圖片」「放大檢視」，右鍵也有同樣的項目；
 * 放大檢視下方也有「複製圖片」。複製到剪貼簿的是 PNG。很小的圖（行內圖示）不出現。
 * 先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { deflateSync } from "node:zlib";
import { open, setText } from "./helpers.mjs";

/** 單色的 w×h PNG（工作項目的內容在開頁面之前就要準備好）。 */
function solidPng(w, h) {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf) => {
    let c = 0xffffffff;
    for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc(body));
    return Buffer.concat([len, body, sum]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr.set([8, 2, 0, 0, 0], 8);
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(w * 3, 0x60)]);
  const raw = Buffer.concat(Array.from({ length: h }, () => row));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

/** 在頁面裡畫一張 w×h 的 PNG（data URL）。 */
const makePng = (page, w, h, color) =>
  page.evaluate(
    ([w, h, color]) => {
      const c = document.createElement("canvas");
      c.width = w;
      c.height = h;
      const g = c.getContext("2d");
      g.fillStyle = color;
      g.fillRect(0, 0, w, h);
      return c.toDataURL("image/png");
    },
    [w, h, color],
  );

/** 攔下剪貼簿：記下寫入的類型與 PNG 的大小。 */
const fakeClipboard = (page) =>
  page.evaluate(() => {
    window.__copied = [];
    // 測試的頁面不是安全來源，沒有剪貼簿與 ClipboardItem：換成記錄用的。
    window.ClipboardItem ??= class {
      constructor(data) {
        this.data = data;
        this.types = Object.keys(data);
      }
      getType(type) {
        return Promise.resolve(this.data[type]);
      }
    };
    const write = async (items) => {
      for (const item of items) {
        for (const type of item.types) {
          const blob = await item.getType(type);
          const bitmap = await createImageBitmap(blob);
          window.__copied.push({ type, blobType: blob.type, width: bitmap.width, height: bitmap.height });
        }
      }
    };
    Object.defineProperty(navigator, "clipboard", { value: { write }, configurable: true });
  });
const copied = (page) => page.waitForFunction(() => window.__copied.length > 0).then(() => page.evaluate(() => window.__copied));

async function previewWithImages(page) {
  const big = await makePng(page, 240, 160, "#2f6bff");
  const tiny = await makePng(page, 16, 16, "#e33");
  await setText(page, ["# 截圖", "", `![登入畫面](${big})`, "", `小圖示 ![點](${tiny}) 在一行裡`, ""].join("\n"));
  await page.click('button[data-view="split"]');
  await page.waitForFunction(() => [...document.querySelectorAll("#preview img")].every((i) => i.naturalWidth > 0) && document.querySelectorAll("#preview img").length === 2);
  await fakeClipboard(page);
}

test("預覽的圖片：滑鼠移上去出現「複製圖片」，複製成 PNG；很小的圖不出現", async () => {
  const { page, context, errors } = await open();
  await previewWithImages(page);
  const tools = page.locator(".image-tools");
  await page.locator('#preview img[alt="點"]').hover();
  assert.equal(await tools.isVisible(), false, "行內的小圖示不出現");
  const img = page.locator('#preview img[alt="登入畫面"]');
  await img.hover();
  await tools.waitFor();
  // 在圖片的右上角。
  const [r, t] = await Promise.all([img.boundingBox(), tools.boundingBox()]);
  assert.ok(t.x + t.width <= r.x + r.width && t.x > r.x + r.width / 2 && t.y >= r.y && t.y < r.y + 20, JSON.stringify({ r, t }));
  await tools.getByRole("button", { name: "複製圖片" }).click();
  assert.deepEqual(await copied(page), [{ type: "image/png", blobType: "image/png", width: 240, height: 160 }]);
  await page.locator(".toast", { hasText: "已複製圖片" }).waitFor();
  // 「放大檢視」：開在 oMarker 裡，下方也有「複製圖片」。
  await img.hover();
  await tools.getByRole("button", { name: "放大檢視" }).click();
  const box = page.locator(".lightbox[open]");
  await box.waitFor();
  assert.equal(await tools.isVisible(), false, "開了放大檢視，圖片上的工具收起來");
  await page.evaluate(() => (window.__copied = []));
  await box.getByRole("button", { name: "複製圖片" }).click();
  assert.equal((await copied(page))[0].width, 240);
  await page.keyboard.press("Escape");
  // 移開：工具收起來。
  await page.locator("#preview h1").hover();
  assert.equal(await tools.isVisible(), false);
  assert.deepEqual(errors, []);
  await context.close();
});

test("預覽的圖片按右鍵：有「複製圖片」「放大檢視」", async () => {
  const { page, context, errors } = await open();
  await previewWithImages(page);
  await page.locator('#preview img[alt="登入畫面"]').click({ button: "right" });
  const menu = page.locator("[role=menu]:popover-open");
  await menu.waitFor();
  assert.deepEqual(await menu.locator("[role=menuitem]").allTextContents(), ["複製圖片", "放大檢視"]);
  await menu.getByRole("menuitem", { name: "複製圖片" }).click();
  assert.equal((await copied(page))[0].type, "image/png");
  assert.deepEqual(errors, []);
  await context.close();
});

test("工作項目裡的圖片：點一下放大檢視，滑鼠移上去也能複製", async () => {
  const png = solidPng(300, 200);
  const item = {
    id: 42,
    title: "登入畫面的按鈕位置",
    state: "Active",
    kind: "Bug",
    project: "產品",
    assignedTo: "王小明",
    changed: "2026-10-30T00:00:00Z",
    priority: 2,
    webUrl: "https://ado.test/c/產品/_workitems/edit/42",
    createdBy: "李大同",
    area: "產品",
    iteration: "產品\\Sprint 12",
    tags: [],
    description: `<p>按鈕跑到畫面外面：</p><p><img src="data:image/png;base64,${png.toString("base64")}" alt="截圖"></p>`,
    details: null,
    rev: 1,
    relations: [],
    attachments: [],
    comments: [],
  };
  const { page, context, errors } = await open({
    viewport: { width: 1400, height: 900 },
    desktop: { ado_account: { url: "https://ado.test/c", name: "王小明" }, ado_work_item: { $by: "id", values: { 42: item } } },
  });
  await page.keyboard.press("Control+P");
  await page.locator("dialog[open] input").first().fill("#42");
  await page.locator("dialog[open] [role=option]").first().waitFor();
  await page.keyboard.press("Enter");
  const img = page.locator('.issue-pane:not([hidden]) .issue-body img[alt="截圖"]');
  await img.waitFor();
  await page.waitForFunction(() => document.querySelector('.issue-body img[alt="截圖"]')?.naturalWidth > 0);
  await fakeClipboard(page);
  await img.hover();
  await page.locator(".image-tools").getByRole("button", { name: "複製圖片" }).click();
  assert.deepEqual(await copied(page), [{ type: "image/png", blobType: "image/png", width: 300, height: 200 }]);
  await img.click();
  await page.locator(".lightbox[open]").waitFor();
  assert.deepEqual(errors, []);
  await context.close();
});
