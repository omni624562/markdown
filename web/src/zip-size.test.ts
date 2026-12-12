import assert from "node:assert/strict";
import { test } from "node:test";
import JSZip from "jszip";
import { isCompoundFile, zipUncompressedSize } from "./zip-size.ts";

test("zipUncompressedSize 加總解壓縮後的大小（zip 炸彈檢查）", async () => {
  const zip = new JSZip();
  zip.file("word/document.xml", "a".repeat(100_000));
  zip.file("說明.txt", "你好");
  const data = await zip.generateAsync({ type: "arraybuffer", compression: "DEFLATE" });
  assert.ok(data.byteLength < 10_000, "高度壓縮");
  assert.equal(zipUncompressedSize(data), 100_000 + Buffer.byteLength("你好"));
  assert.equal(zipUncompressedSize(new TextEncoder().encode("不是 zip").buffer as ArrayBuffer), null);
});

test("isCompoundFile：加密的 Office 檔、舊版的 .doc（OLE 複合文件）認得出來，zip 不算", async () => {
  const cfb = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0]);
  assert.equal(isCompoundFile(cfb.buffer), true);
  const zip = new JSZip();
  zip.file("a.txt", "王小明");
  assert.equal(isCompoundFile((await zip.generateAsync({ type: "uint8array" })).buffer as ArrayBuffer), false);
  assert.equal(isCompoundFile(new ArrayBuffer(3)), false);
});
