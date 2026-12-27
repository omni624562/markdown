import assert from "node:assert/strict";
import { test } from "node:test";
import { mermaidBlocks, replaceBlocks } from "./mermaid-blocks.ts";

test("找出 mermaid 區塊，其他程式碼區塊不算", () => {
  const md = ["# 標題", "```mermaid", "graph TD", "  A --> B", "```", "", "```js", "let a = 1;", "```", "~~~mermaid", "pie", "~~~"].join("\n");
  const blocks = mermaidBlocks(md);
  assert.deepEqual(blocks.map((b) => [b.start, b.end, b.code]), [
    [1, 4, "graph TD\n  A --> B"],
    [9, 11, "pie"],
  ]);
});

test("寫在其他程式碼區塊裡的不算；沒有結尾的不算", () => {
  assert.deepEqual(mermaidBlocks(["````md", "```mermaid", "graph TD", "```", "````"].join("\n")), []);
  assert.deepEqual(mermaidBlocks(["```mermaid", "graph TD"].join("\n")), []);
});

test("清單和引言裡的區塊：保留前面的縮排", () => {
  const md = ["- 項目", "", "  ```mermaid", "  graph TD", "    A --> B", "  ```", "", "> ```mermaid", "> pie", "> ```"].join("\n");
  const blocks = mermaidBlocks(md);
  assert.deepEqual(blocks.map((b) => [b.prefix, b.code]), [
    ["  ", "graph TD\n  A --> B"],
    ["> ", "pie"],
  ]);
  const out = replaceBlocks(md, blocks, (i) => (i === 0 ? "![圖](a.png)" : null));
  assert.equal(out, ["- 項目", "", "", "  ![圖](a.png)", "", "", "> ```mermaid", "> pie", "> ```"].join("\n"));
});

test("Windows 換行", () => {
  const blocks = mermaidBlocks("```mermaid\r\ngraph TD\r\n```\r\n");
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].code, "graph TD");
});
