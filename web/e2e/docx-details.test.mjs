/**
 * 匯出 Word（網頁版）：可收合的區塊（<details><summary>標題</summary>）的標題是一行粗體字，內容照常輸出。
 * 桌面版的同一件事在 crates/md-docx 的測試裡。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import JSZip from "jszip";
import { open, runCommand, setText } from "./helpers.mjs";

test("可收合區塊的標題和內容都在", async () => {
  const { page, context, errors } = await open();
  await setText(page, "<details><summary>安裝步驟</summary>\n\n先下載\n\n</details>\n\n結尾\n");
  const download = page.waitForEvent("download");
  await runCommand(page, "匯出成 Word");
  const zip = await JSZip.loadAsync(await readFile(await (await download).path()));
  const xml = await zip.file("word/document.xml").async("string");
  const paragraphs = xml.split("<w:p>").slice(1);
  const title = paragraphs.find((p) => p.includes(">安裝步驟<"));
  assert.ok(title, "標題要在");
  assert.match(title, /<w:b\/>/);
  assert.ok(paragraphs.some((p) => p.includes(">先下載<")));
  assert.deepEqual(errors, []);
  await context.close();
});
