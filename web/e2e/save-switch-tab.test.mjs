/**
 * 存檔比較慢（例如網路磁碟）時切換分頁：存檔的結果要記在存的那一份，不能把切過去的分頁變成那個檔案，
 * 不然下一次存檔會把別份的內容蓋上去。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { calls, open } from "./helpers.mjs";

const A = "C:\\Users\\me\\甲.md";
const B = "C:\\Users\\me\\乙.md";
const tabs = (page) => page.$$eval("#tab-bar .tab-name", (l) => l.map((n) => n.textContent));
const tab = (page, name) => page.locator("#tab-bar .tab-name", { hasText: name }).first().click();
const saves = async (page) => (await calls(page)).filter((c) => c.cmd === "save_file").map((c) => [c.args.path, c.args.text]);

async function typeAtEnd(page, text) {
  await page.locator(".cm-content").first().click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type(text);
}

async function start(first) {
  const s = await open({
    desktop: {
      load_settings: JSON.stringify({ autoSave: false }),
      open_file: [
        { path: A, name: "甲.md", text: "AAA\n", encoding: "utf-8" },
        { path: B, name: "乙.md", text: "BBB\n", encoding: "utf-8" },
      ],
      save_file: [{ $delay: 900, value: first }, { status: "saved", path: B, name: "乙.md" }],
    },
  });
  for (const name of ["甲.md", "乙.md"]) {
    await s.page.keyboard.press("Control+O");
    await s.page.locator("#tab-bar .tab-name", { hasText: name }).waitFor();
  }
  await tab(s.page, "甲.md");
  await typeAtEnd(s.page, "a1");
  await s.page.keyboard.press("Control+S");
  await s.page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "save_file"));
  await tab(s.page, "乙.md");
  return s;
}

test("存檔期間切到別的分頁：分頁不會變成剛存的檔案，下次存檔存到自己的檔案", async () => {
  const { page, context, errors } = await start({ status: "saved", path: A, name: "甲.md" });
  await page.waitForTimeout(1300);
  assert.deepEqual(await tabs(page), ["甲.md", "乙.md"]);
  await typeAtEnd(page, "b1");
  await page.keyboard.press("Control+S");
  await page.waitForFunction(() => window.__fake.calls.filter((c) => c.cmd === "save_file").length === 2);
  assert.deepEqual(await saves(page), [
    [A, "AAA\na1"],
    [B, "BBB\nb1"],
  ]);
  // 甲已經存好：分頁上沒有「還沒存檔」的圓點。
  assert.equal(await page.locator("#tab-bar .dirty").count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test("存檔期間切走、檔案又被別人改過：回到那一份再比較", async () => {
  const { page, context, errors } = await start({ status: "conflict", path: A, name: "甲.md", diskText: "別人改的\n" });
  await page.waitForFunction(() => /a1/.test(document.querySelector(".cm-content")?.textContent ?? "") || document.querySelector("dialog[open]"));
  assert.equal(await page.locator("#tab-bar [aria-selected=true] .tab-name, #tab-bar .active .tab-name").first().textContent(), "甲.md");
  assert.deepEqual(errors, []);
  await context.close();
});
