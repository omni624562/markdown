/**
 * 左側圖示列的放置區（虛線框＋「＋」）只在拖曳捷徑時出現。拖曳沒有正常結束（沒有 dragend：
 * 拖的那一列在途中被重畫掉、從別的視窗拖進來又拖出去）時，不能一直留在圖示列上。
 * 用假的原生端（見 helpers.mjs）。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { open } from "./helpers.mjs";

const TYPE = "application/x-omarker-shortcut";
const zone = (page) => page.locator(".activity-bar .activity-wiki-drop");

/** 開始拖一個帶著捷徑資料的東西，然後把它從畫面上拿掉（之後不會有 dragend）。 */
async function dragWithoutEnd(page) {
  await page.evaluate((type) => {
    const row = document.createElement("div");
    row.draggable = true;
    document.body.append(row);
    const dt = new DataTransfer();
    dt.setData(type, JSON.stringify({ file: "C:\\Users\\me\\Documents\\產品筆記\\週報.md", name: "週報.md" }));
    row.dispatchEvent(new DragEvent("dragstart", { bubbles: true, dataTransfer: dt }));
    row.remove();
  }, TYPE);
  await zone(page).waitFor();
}

for (const [name, finish] of [
  ["滑鼠一動（沒有按著按鍵）", (page) => page.mouse.move(400, 300)],
  ["按下滑鼠", (page) => page.mouse.click(600, 400)],
  ["視窗失去焦點", (page) => page.evaluate(() => window.dispatchEvent(new Event("blur")))],
  ["放在別的地方", (page) => page.evaluate(() => document.querySelector(".cm-content").dispatchEvent(new DragEvent("drop", { bubbles: true, dataTransfer: new DataTransfer() })))],
]) {
  test(`拖曳沒有正常結束：${name}之後放置區就收起來，不會一直留著`, async () => {
    const { page, context, errors } = await open({ desktop: {} });
    assert.equal(await zone(page).isVisible(), false, "平常不出現");
    await dragWithoutEnd(page);
    assert.equal(await zone(page).isVisible(), true, "拖曳中出現");
    await finish(page);
    await zone(page).waitFor({ state: "hidden" });
    assert.equal(await page.locator(".activity-wiki").evaluate((el) => el.classList.contains("dropping")), false);
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test("正常的拖曳照舊：拖曳中一直看得到放置區（拖曳事件不會把它收掉），dragend 才收", async () => {
  const { page, context, errors } = await open({ desktop: {} });
  await page.evaluate((type) => {
    const row = document.createElement("div");
    row.id = "drag-source";
    row.draggable = true;
    document.body.append(row);
    const dt = new DataTransfer();
    dt.setData(type, "{}");
    row.dispatchEvent(new DragEvent("dragstart", { bubbles: true, dataTransfer: dt }));
    window.__dt = dt;
  }, TYPE);
  await zone(page).waitFor();
  await page.evaluate(() => {
    const bar = document.querySelector(".activity-bar");
    for (const type of ["dragenter", "dragover", "dragover"]) bar.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: window.__dt, clientX: 20, clientY: 300 }));
  });
  assert.equal(await zone(page).isVisible(), true);
  await page.evaluate(() => document.getElementById("drag-source").dispatchEvent(new DragEvent("dragend", { bubbles: true })));
  await zone(page).waitFor({ state: "hidden" });
  assert.deepEqual(errors, []);
  await context.close();
});
