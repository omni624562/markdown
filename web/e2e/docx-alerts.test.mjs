/**
 * 匯出 Word（網頁版）：提示區塊（> [!WARNING]）的標題和左邊的框線用這一種提示的顏色，和預覽一樣；
 * 一般的引言還是灰色。桌面版的同一件事在 crates/md-docx 的測試裡。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import JSZip from "jszip";
import { open, runCommand, setText } from "./helpers.mjs";

test("提示區塊的標題和框線有顏色，一般引言是灰色", async () => {
  const { page, context, errors } = await open();
  await setText(page, "> [!WARNING]\n> 先備份\n\n一般段落\n\n> 一般引言\n");
  const download = page.waitForEvent("download");
  await runCommand(page, "匯出成 Word");
  const zip = await JSZip.loadAsync(await readFile(await (await download).path()));
  const xml = await zip.file("word/document.xml").async("string");
  const paragraphs = xml.split("<w:p>").slice(1);
  const title = paragraphs.find((p) => p.includes(">Warning<"));
  assert.match(title, /<w:left [^>]*w:color="9A6700"/);
  assert.match(title, /<w:b\/>/);
  assert.match(title, /<w:color w:val="9A6700"\/>/);
  assert.match(paragraphs.find((p) => p.includes(">先備份<")), /<w:left [^>]*w:color="9A6700"/);
  assert.match(paragraphs.find((p) => p.includes(">一般引言<")), /<w:left [^>]*w:color="D0D0D0"/);
  assert.deepEqual(errors, []);
  await context.close();
});
