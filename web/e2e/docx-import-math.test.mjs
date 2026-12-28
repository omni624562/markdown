/**
 * 匯入 Word：方程式換成 `$…$`、`$$…$$`，不會整個不見。拿 oMarker 自己匯出的 .docx 再匯入回來。
 * 先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { open, runCommand, setText } from "./helpers.mjs";

/** 編輯器（CodeMirror）的 view。 */
const VIEW = `(() => { const c = document.querySelector(".cm-content"); const tile = c.cmView ?? c.cmTile; return tile.view ?? tile.root.view; })()`;
const text = (page) => page.evaluate(`${VIEW}.state.doc.toString()`);
/** 等到編輯器的內容符合條件，回傳內容。 */
async function waitText(page, ready) {
  let md = "";
  for (let i = 0; i < 100; i++) {
    md = await text(page);
    if (ready(md)) return md;
    await page.waitForTimeout(100);
  }
  return md;
}

const DOC = ["# 公式", "", "質能關係 $E = mc^2$，還有 $\\sqrt{x}$。", "", "$$", "\\frac{a}{b} = \\sum_{i=1}^{n} i", "$$", "", "| 欄 | 值 |", "| --- | --- |", "| 面積 | $\\pi r^2$ |", "", "結尾的文字"].join("\n");

test("匯出成 Word 再匯入：公式還在，行內的和獨立一行的都對", async () => {
  const { page, context, errors } = await open();
  await setText(page, DOC);
  const download = page.waitForEvent("download");
  await runCommand(page, "匯出成 Word");
  const bytes = await readFile(await (await download).path());

  // 選檔的對話框：直接給剛才匯出的檔案。
  await page.evaluate((data) => {
    const file = new File([new Uint8Array(data)], "公式.docx");
    window.showOpenFilePicker = async () => [{ getFile: async () => file }];
  }, [...bytes]);
  await runCommand(page, "匯入 Word 文件");
  const md = await waitText(page, (t) => t.includes("結尾的文字") && !t.includes("\\frac{a}{b} ="));

  assert.match(md, /質能關係 \$E=mc\^2\$，還有 \$\\sqrt\{x\}\$。/);
  assert.match(md, /\n\$\$\n\\frac\{a\}\{b\}=\\sum_\{i=1\}\^\{n\} i\n\$\$\n/);
  assert.match(md, /\| 面積 \| \$\\pi r\^2\$ \|/);
  assert.match(md, /^# 公式/);
  // 記號用的字元不會留在文件裡。
  assert.doesNotMatch(md, /[\ue000\ue001]/);
  assert.deepEqual(errors, []);
  await context.close();
});

test("沒有方程式的 Word 檔：和以前一樣匯入", async () => {
  const { page, context, errors } = await open();
  await setText(page, "# 標題\n\n一段**粗體**文字\n\n最後一行");
  const download = page.waitForEvent("download");
  await runCommand(page, "匯出成 Word");
  const bytes = await readFile(await (await download).path());
  await page.evaluate((data) => {
    const file = new File([new Uint8Array(data)], "一般.docx");
    window.showOpenFilePicker = async () => [{ getFile: async () => file }];
  }, [...bytes]);
  await setText(page, "");
  await runCommand(page, "匯入 Word 文件");
  assert.match(await waitText(page, (t) => t.includes("最後一行")), /# 標題\n\n一段\*\*粗體\*\*文字\n\n最後一行/);
  assert.deepEqual(errors, []);
  await context.close();
});
