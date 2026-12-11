/**
 * 「合併選取的行…」（app/join-lines.ts）：選取的幾行（沒有選取時是整份文件）用自訂的符號接成一行，
 * 對話框裡有常用的符號、即時顯示結果；可以復原。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { open, setText } from "./helpers.mjs";

/** 編輯器（CodeMirror）的 view。 */
const VIEW = `(() => { const c = document.querySelector(".cm-content"); const tile = c.cmView ?? c.cmTile; return tile.view ?? tile.root.view; })()`;
const text = (page) => page.evaluate(`${VIEW}.state.doc.toString()`);

async function run(page) {
  await page.keyboard.press("Control+Shift+P");
  await page.locator("dialog[open] input").first().fill("合併選取的行");
  await page.keyboard.press("Enter");
  const dialog = page.locator("dialog.join-lines[open]");
  await dialog.waitFor();
  return dialog;
}

test("沒有選取：整份文件的行接成一行，空白行略過、結尾不多符號；點常用的符號、即時顯示；可以復原", async () => {
  const { page, context, errors } = await open();
  await setText(page, "王小明\n李大同\n  陳美玲  \n\n");
  const dialog = await run(page);
  assert.equal(await dialog.locator("h2").textContent(), "合併整份文件的行");
  assert.equal(await dialog.locator(".join-lines-preview").textContent(), "王小明, 李大同, 陳美玲");
  await dialog.locator(".choice-pick", { hasText: "、" }).click();
  assert.equal(await dialog.locator(".join-lines-preview").textContent(), "王小明、李大同、陳美玲");
  await dialog.locator("button", { hasText: "合併" }).click();
  await dialog.waitFor({ state: "detached" });
  assert.equal(await text(page), "王小明、李大同、陳美玲");
  await page.keyboard.press("Control+z");
  assert.equal(await text(page), "王小明\n李大同\n  陳美玲  \n\n");
  assert.deepEqual(errors, []);
  await context.close();
});

test("選取幾行：只合併那幾行；記住上次的符號；Tab 用 \\t", async () => {
  const { page, context, errors } = await open();
  await setText(page, "# 名單\nA\nB\nC\n結尾");
  // 選第 2～4 行（選到第 5 行的開頭也不算第 5 行）。
  await page.evaluate(`(() => { const view = ${VIEW}; const doc = view.state.doc; view.dispatch({ selection: { anchor: doc.line(2).from, head: doc.line(5).from } }); })()`);
  let dialog = await run(page);
  assert.equal(await dialog.locator("h2").textContent(), "合併選取的行");
  await dialog.locator("input").fill(" | ");
  await page.keyboard.press("Enter");
  await dialog.waitFor({ state: "detached" });
  assert.equal(await text(page), "# 名單\nA | B | C\n結尾");
  // 再開一次：記住上次的符號。
  await setText(page, "x\ny");
  dialog = await run(page);
  assert.equal(await dialog.locator("input").inputValue(), " | ");
  await dialog.locator(".choice-pick", { hasText: "Tab" }).click();
  await page.keyboard.press("Enter");
  await dialog.waitFor({ state: "detached" });
  assert.equal(await text(page), "x\ty");
  assert.deepEqual(errors, []);
  await context.close();
});
