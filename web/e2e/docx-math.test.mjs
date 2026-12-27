/**
 * 匯出 Word：公式換成 Word 的方程式（可以在 Word 裡編輯），不是一段 TeX 原始碼；語法有錯的保留原文。
 * 桌面版把換好的方程式交給後端，網頁版直接放進 .docx。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { copyFile, readFile, writeFile } from "node:fs/promises";
import { test } from "node:test";
import JSZip from "jszip";
import { calls, open, runCommand, setText } from "./helpers.mjs";

const DOC = ["質能關係 $E = mc^2$，同一個再寫一次 $E = mc^2$。", "", "$$", "\\frac{a}{b} + \\sqrt{x^2 + y^2} = \\sum_{i=1}^{n} i", "$$", "", "語法有錯的 $\\frac{a$ 保留原文。"].join("\n");

test("桌面版：換好的方程式交給後端，同一個公式只給一次，語法有錯的不給", async () => {
  const { page, context, errors } = await open({ desktop: { export_docx: [], export_binary: null } });
  await setText(page, DOC);
  await runCommand(page, "匯出成 Word");
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "export_docx"));
  const { args } = (await calls(page)).find((c) => c.cmd === "export_docx");
  if (process.env.DUMP) await writeFile(`${process.env.DUMP}/math.json`, JSON.stringify({ markdown: args.markdown, math: args.math }));
  assert.equal(args.math.length, 2);
  const [inline, block] = args.math;
  assert.deepEqual([inline.tex, inline.display], ["E = mc^2", false]);
  assert.match(inline.omml, /^<m:oMath>.*<m:sSup>.*<\/m:oMath>$/);
  assert.equal(block.display, true);
  assert.match(block.omml, /<m:f>.*<m:rad>.*<m:nary>/);
  assert.deepEqual(errors, []);
  await context.close();
});

test("網頁版：.docx 裡是方程式，沒有 TeX 原始碼；語法有錯的保留原文", async () => {
  const { page, context, errors } = await open();
  await setText(page, DOC);
  const download = page.waitForEvent("download");
  await runCommand(page, "匯出成 Word");
  const file = await (await download).path();
  if (process.env.DUMP) await copyFile(file, `${process.env.DUMP}/web.docx`);
  const zip = await JSZip.loadAsync(await readFile(file));
  const xml = await zip.file("word/document.xml").async("string");
  assert.match(xml, /xmlns:m="http:\/\/schemas\.openxmlformats\.org\/officeDocument\/2006\/math"/);
  assert.equal(xml.match(/<m:oMath>/g).length, 3);
  assert.match(xml, /<m:oMathPara><m:oMath><m:f>/);
  assert.match(xml, /<m:sSup><m:e><m:r>.*?<m:t[^>]*>c<\/m:t>/);
  assert.doesNotMatch(xml, /mc\^2|\\sqrt|\\sum/);
  assert.match(xml, /\\frac\{a/);
  assert.deepEqual(errors, []);
  await context.close();
});
