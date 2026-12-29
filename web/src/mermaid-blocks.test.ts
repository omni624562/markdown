import assert from "node:assert/strict";
import { test } from "node:test";
import { diagramTitle, mermaidBlocks, pageScale, replaceBlocks, topDown } from "./mermaid-blocks.ts";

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

test("圖的標題", () => {
  assert.equal(diagramTitle("pie title 流量來源\n  \"搜尋\" : 40"), "流量來源");
  assert.equal(diagramTitle("pie showData title 流量來源\n"), "流量來源");
  assert.equal(diagramTitle("gantt\n  title 上線計畫\n  dateFormat YYYY-MM-DD"), "上線計畫");
  assert.equal(diagramTitle("---\ntitle: \"註冊流程\"\n---\ngraph TD\n  A --> B"), "註冊流程");
  assert.equal(diagramTitle("gantt\n  title 第一季 [草稿] | 產品"), "第一季 草稿 產品");
  assert.equal(diagramTitle("graph TD\n  A[title 不是標題] --> B"), null);
  assert.equal(diagramTitle("graph TD\n  A --> B"), null);
});

test("橫向的流程圖改成由上往下", () => {
  assert.equal(topDown("graph LR\n  A --> B"), "graph TB\n  A --> B");
  assert.equal(topDown("flowchart RL\n  A --> B"), "flowchart TB\n  A --> B");
  assert.equal(topDown("---\ntitle: 流程\n---\n%% 說明\nflowchart LR\n  A --> B"), "---\ntitle: 流程\n---\n%% 說明\nflowchart TB\n  A --> B");
  assert.equal(topDown("graph TD\n  A --> B"), null);
  assert.equal(topDown("gantt\n  title LR"), null);
  assert.equal(topDown("sequenceDiagram\n  A->>B: graph LR"), null);
});

test("放進頁面要縮多少", () => {
  assert.equal(pageScale(400, 300, 600, 850), 1);
  assert.equal(pageScale(1800, 60, 600, 850), 1 / 3);
  assert.equal(pageScale(300, 1700, 600, 850), 0.5);
});

test("Azure DevOps Wiki 的 ::: mermaid 也算；沒有結尾的、寫在程式碼區塊裡的、不是 mermaid 的不算", () => {
  const md = ["# 架構", "::: mermaid", "graph TB", "", '    subgraph s["服務"]', "    end", ":::", "", ":::Mermaid", "pie", ":::\r"].join("\n");
  assert.deepEqual(mermaidBlocks(md).map((b) => [b.start, b.end, b.code]), [
    [1, 6, 'graph TB\n\n    subgraph s["服務"]\n    end'],
    [8, 10, "pie"],
  ]);
  assert.deepEqual(mermaidBlocks("::: mermaid\ngraph TB\n"), []);
  assert.deepEqual(mermaidBlocks("```\n::: mermaid\ngraph TB\n:::\n```\n"), []);
  assert.deepEqual(mermaidBlocks("::: note\n內容\n:::\n"), []);
  const blocks = mermaidBlocks(md);
  assert.equal(replaceBlocks(md, blocks, (i) => `![圖${i}](d${i}.png)`).includes(":::"), false);
});
