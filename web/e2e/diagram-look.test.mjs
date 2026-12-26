/**
 * 設定「流程圖的連線」「心智圖的方向」（plugins/mermaid.ts）：預設是直角轉彎、左右展開；在設定裡改成曲線、
 * 往下展開之後馬上重畫，改回來也一樣；圖裡自己寫的設定優先。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { open, runCommand, setText } from "./helpers.mjs";

const fence = (...lines) => ["```mermaid", ...lines, "```", ""];
const DOC = [
  ...fence("flowchart LR", "  A[資料來源] --> B[控制器]", "  B --> C[結果]", "  C --> A"),
  ...fence("mindmap", "  root((產品))", "    編輯", "      即時預覽", "    整合", "      Git", "      Wiki"),
  ...fence("---", "config:", "  curve: basis", "---", "flowchart LR", "  甲 --> 乙", "  乙 --> 丙", "  丙 --> 甲"),
].join("\n");

/** 每張圖：有幾條曲線的連線；`down` 是第二個標籤在第一個的正下方（心智圖往下展開時，子節點在根的下面）。 */
const look = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll("#preview figure.mermaid-diagram > svg")].map((svg) => {
      const [root, child] = [...svg.querySelectorAll("text")].map((x) => x.getBoundingClientRect());
      return { curved: [...svg.querySelectorAll(".edge path:not(.marker)")].filter((p) => /C/.test(p.getAttribute("d"))).length, down: child.top > root.bottom };
    }),
  );
const drawn = (page) => page.waitForFunction(() => document.querySelectorAll("#preview figure.mermaid-diagram > svg").length === 3, null, { timeout: 30000 });
/** 在設定裡搜尋 `word` 找到那一項，再選 `value`。 */
const choose = async (page, word, key, value) => {
  await page.locator("dialog[open] input.settings-search").fill(word);
  await page.locator(`dialog[open] select[data-key=${key}]`).selectOption(value);
};

test("預設：直角轉彎、心智圖左右展開；圖裡自己寫曲線的照圖裡的", async () => {
  const { page, context, errors } = await open();
  await setText(page, DOC);
  await page.click('button[data-view="split"]');
  await drawn(page);
  const [flow, mind, own] = await look(page);
  assert.equal(flow.curved, 0);
  assert.equal(mind.down, false);
  assert.ok(own.curved > 0, "圖裡寫了 curve: basis");
  assert.deepEqual(errors, []);
  await context.close();
});

test("在設定裡改成曲線、往下展開：馬上重畫；改回預設也一樣", async () => {
  const { page, context, errors } = await open();
  await setText(page, DOC);
  await page.click('button[data-view="split"]');
  await drawn(page);
  await runCommand(page, "設定");
  await choose(page, "心智圖", "mindmapLayout", "layered");
  await choose(page, "流程圖的連線", "diagramCurve", "basis");
  await page.waitForFunction(() => /C/.test(document.querySelector("#preview figure.mermaid-diagram > svg .edge path:not(.marker)")?.getAttribute("d") ?? ""), null, { timeout: 15000 });
  await drawn(page);
  let [flow, mind] = await look(page);
  assert.ok(flow.curved > 0);
  assert.equal(mind.down, true);

  await choose(page, "心智圖", "mindmapLayout", "tree");
  await choose(page, "流程圖的連線", "diagramCurve", "rounded");
  await page.waitForFunction(() => !/C/.test(document.querySelector("#preview figure.mermaid-diagram > svg .edge path:not(.marker)")?.getAttribute("d") ?? "C"), null, { timeout: 15000 });
  await drawn(page);
  [flow, mind] = await look(page);
  assert.equal(flow.curved, 0);
  assert.equal(mind.down, false);
  assert.deepEqual(errors, []);
  await context.close();
});
