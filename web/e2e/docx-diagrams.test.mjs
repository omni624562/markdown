/**
 * 匯出 Word 時流程圖畫成圖片（Word 看不懂 Mermaid 的原始碼）：桌面版把圖片交給後端，網頁版放進 .docx；
 * 畫不出來的留著原始碼；深色主題也畫成白底。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import JSZip from "jszip";
import { calls, open, runCommand, setText } from "./helpers.mjs";

const DOC = [
  "# 註冊流程",
  "",
  "```mermaid",
  "graph TD",
  "  A[填寫資料] --> B[寄出驗證信]",
  "```",
  "",
  "```js",
  "let a = 1;",
  "```",
  "",
  "```mermaid",
  "這不是圖",
  "```",
].join("\n");

/** PNG 的寬、高、左上角那一點的顏色，和深色的點佔多少。 */
const inspect = (page, base64) =>
  page.evaluate(async (data) => {
    const img = new Image();
    img.src = `data:image/png;base64,${data}`;
    await img.decode();
    const canvas = document.createElement("canvas");
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(img, 0, 0);
    const { data: px } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    let dark = 0;
    for (let i = 0; i < px.length; i += 4) if (px[i] + px[i + 1] + px[i + 2] < 384) dark++;
    const colors = new Set();
    for (let i = 0; i < px.length; i += 4) colors.add(`${px[i]},${px[i + 1]},${px[i + 2]}`);
    return { width: img.naturalWidth, height: img.naturalHeight, corner: [...px.slice(0, 4)], dark: dark / (px.length / 4), colors: [...colors] };
  }, base64);

const borders = [];
for (const theme of ["light", "dark"]) {
  test(`桌面版（${theme}）：流程圖換成白底的圖片交給後端，畫不出來的留著原始碼`, async () => {
    const { page, context, errors } = await open({ desktop: { export_docx: [], export_binary: null }, });
    await page.emulateMedia({ colorScheme: theme });
    await setText(page, DOC);
    await runCommand(page, "匯出成 Word");
    await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "export_docx"));
    const { args } = (await calls(page)).find((c) => c.cmd === "export_docx");

    assert.doesNotMatch(args.markdown, /graph TD/, "畫得出來的圖不再留原始碼");
    assert.match(args.markdown, /!\[[^\]]*\]\(omarker-diagram-1\.png\)/);
    assert.match(args.markdown, /```js\nlet a = 1;\n```/, "其他程式碼區塊不動");
    assert.match(args.markdown, /```mermaid\n這不是圖\n```/, "畫不出來的留著原始碼");
    assert.equal(args.images.length, 1);
    const [image] = args.images;
    assert.equal(image.url, "omarker-diagram-1.png");
    assert.equal(image.kind, "png");
    const png = await inspect(page, image.data);
    // 圖片是兩倍解析度，回報的大小是原本的大小：放進 Word 才清楚。
    assert.equal(png.width, image.width * 2);
    assert.equal(png.height, image.height * 2);
    assert.deepEqual(png.corner, [255, 255, 255, 255], "白紙上的圖用白底");
    // 深色主題的方塊是深色的：畫成淺色的話，深色的只有字和線。
    assert.ok(png.dark < 0.2, `深色的點佔 ${png.dark}`);
    // 框線用配色淺色版的強調色（#2e7d4f 混背景），不是深色版那個很亮的綠（#5cc08a 混背景）：兩種主題匯出的圖一樣。
    borders.push(png.colors.filter((c) => { const [r, g, b] = c.split(",").map(Number); return g > r + 25 && g > b + 15 && g < 200; }).sort().join(" "));
    if (borders.length === 2) assert.equal(borders[0], borders[1]);
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test("圖片的說明文字用圖自己的標題，沒有標題的寫「流程圖」", async () => {
  const { page, context, errors } = await open({ desktop: { export_docx: [], export_binary: null } });
  await setText(page, ["```mermaid", "pie title 流量來源", '  "搜尋" : 60', '  "廣告" : 40', "```", "", "```mermaid", "graph TD", "  A --> B", "```"].join("\n"));
  await runCommand(page, "匯出成 Word");
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "export_docx"));
  const { args } = (await calls(page)).find((c) => c.cmd === "export_docx");
  assert.match(args.markdown, /!\[流量來源\]\(omarker-diagram-1\.png\)/);
  assert.match(args.markdown, /!\[流程圖\]\(omarker-diagram-2\.png\)/);
  assert.deepEqual(errors, []);
  await context.close();
});

test("很寬的橫向流程圖改成由上往下（字才不會縮得太小）；不寬的照原本的方向；很高的圖限制在一頁內", async () => {
  const { page, context, errors } = await open({ desktop: { export_docx: [], export_binary: null } });
  const chain = (direction, count) =>
    ["```mermaid", `graph ${direction}`, ...Array.from({ length: count - 1 }, (_, i) => `  N${i}[步驟 ${i + 1}] --> N${i + 1}[步驟 ${i + 2}]`), "```"].join("\n");
  await setText(page, [chain("LR", 10), chain("LR", 2), chain("TD", 30)].join("\n\n"));
  await runCommand(page, "匯出成 Word");
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "export_docx"));
  const { args } = (await calls(page)).find((c) => c.cmd === "export_docx");
  const [wide, narrow, tall] = args.images;
  assert.ok(wide.height > wide.width, `十個步驟改成直的：${wide.width}x${wide.height}`);
  assert.ok(narrow.width > narrow.height, `兩個步驟還是橫的：${narrow.width}x${narrow.height}`);
  assert.ok(tall.height <= 850, `很高的圖不超過一頁：${tall.height}`);
  // 畫面上的圖還是照原本的方向（橫的）。
  const shown = await page.locator('.cm-content svg[id^="mermaid"]').first().evaluate((svg) => ({ width: svg.viewBox.baseVal.width, height: svg.viewBox.baseVal.height }));
  assert.ok(shown.width > shown.height);
  assert.deepEqual(errors, []);
  await context.close();
});

test("網頁版：.docx 裡有圖片，沒有流程圖的原始碼", async () => {
  const { page, context, errors } = await open();
  await setText(page, DOC);
  const download = page.waitForEvent("download");
  await runCommand(page, "匯出成 Word");
  const zip = await JSZip.loadAsync(await readFile(await (await download).path()));
  const xml = await zip.file("word/document.xml").async("string");
  assert.doesNotMatch(xml, /graph TD/);
  assert.match(xml, /let a = 1;/);
  assert.match(xml, /這不是圖/);
  assert.equal(Object.keys(zip.files).filter((name) => /^word\/media\/.+\.png$/.test(name)).length, 1);
  assert.deepEqual(errors, []);
  await context.close();
});
