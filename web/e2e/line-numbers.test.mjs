/**
 * 打開行號時：行號和內容之間有分隔線，目前這一行的行號和那一行同樣的底色、比較深的字；
 * 沒打開行號時（只有摺疊的箭頭）不畫分隔線。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { open, setText } from "./helpers.mjs";

const look = (page) =>
  page.evaluate(() => {
    const gutters = document.querySelector(".editor-pane .cm-gutters");
    const active = document.querySelector(".editor-pane .cm-lineNumbers .cm-activeLineGutter");
    const other = [...document.querySelectorAll(".editor-pane .cm-lineNumbers .cm-gutterElement")].find((e) => e.textContent === "1");
    const line = document.querySelector(".editor-pane .cm-activeLine");
    return {
      border: getComputedStyle(gutters).borderRightStyle,
      activeBg: active && getComputedStyle(active).backgroundColor,
      lineBg: line && getComputedStyle(line).backgroundColor,
      activeColor: active && getComputedStyle(active).color,
      otherColor: other && getComputedStyle(other).color,
    };
  });

test("行號和內容之間有分隔線，目前這一行的行號跟著那一行標出來", async () => {
  const { page, context, errors } = await open({ settings: { lineNumbers: true }, viewport: { width: 900, height: 600 } });
  await setText(page, "# 會議紀錄\n\n- 王小明：準備簡報\n\n\n結尾");
  await page.click('button[data-view="editor"]');
  await page.click(".cm-line >> nth=2");
  const g = await look(page);
  assert.equal(g.border, "solid");
  assert.equal(g.activeBg, g.lineBg, "行號的底色和目前這一行接在一起");
  assert.notEqual(g.activeColor, g.otherColor, "目前這一行的行號比較深");
  // 行號區不要佔太多空間：從編輯區的左邊到內文的第一個字不超過 60px。
  const left = await page.evaluate(() => {
    const ed = document.querySelector(".editor-pane .cm-editor").getBoundingClientRect().left;
    const r = document.createRange();
    r.selectNodeContents(document.querySelector(".editor-pane .cm-line"));
    return r.getClientRects()[0].left - ed;
  });
  assert.ok(left <= 60, String(left));
  assert.deepEqual(errors, []);
  await context.close();
});

test("沒打開行號時不畫分隔線", async () => {
  const { page, context } = await open({ settings: { lineNumbers: false }, viewport: { width: 900, height: 600 } });
  await setText(page, "# 會議紀錄\n\n## 準備\n\n內容");
  await page.click('button[data-view="editor"]');
  assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector(".editor-pane .cm-gutters")).borderRightStyle), "none");
  await context.close();
});
