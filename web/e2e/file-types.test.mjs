// 預設用 oMarker 開啟的檔案類型（Windows）：設定的「檔案類型」、指令面板、只問一次的提示列、換了位置的提醒。
import { test } from "node:test";
import assert from "node:assert/strict";
import { calls, open } from "./helpers.mjs";

/** 指令面板（桌面版一開始是起始頁，不點編輯區，直接按快捷鍵）。 */
async function runCommand(page, query) {
  await page.keyboard.press("Control+Shift+P");
  const input = page.locator("dialog[open] input").first();
  await input.waitFor();
  await input.fill(query);
  await page.keyboard.press("Enter");
}

const EXE = String.raw`C:\Users\me\Tools\omarker.exe`;
const type = (ext, registered, isDefault, app = null) => ({ ext, registered, isDefault, app });
const status = (types, movedFrom = null) => ({ supported: true, exe: EXE, movedFrom, types });
const START = status([
  type("md", true, true),
  type("markdown", true, false, "記事本"),
  type("txt", false, false, "記事本"),
  type("log", false, false, "記事本"),
  type("json", false, false, "Visual Studio Code"),
]);

/** e2e 的瀏覽器不是 Windows：假裝是（只有 Windows 有「檔案類型」）。 */
const asWindows = (page) => page.evaluate(() => Object.defineProperty(navigator, "userAgent", { value: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" }));
const cmds = async (page, name) => (await calls(page)).filter((c) => c.cmd === name).map((c) => c.args);

test("檔案類型：從指令面板打開設定，看得出哪些已經是 oMarker、勾選後一起設成預設", async () => {
  const all = status(START.types.map((f) => (["md", "markdown", "txt"].includes(f.ext) ? type(f.ext, true, true) : f)));
  const { page, context, errors } = await open({
    desktop: {
      file_types: START,
      file_types_set: status(START.types.map((f) => (f.ext === "txt" ? type("txt", true, false, "記事本") : f))),
      file_types_choose: all,
    },
  });
  await asWindows(page);
  await runCommand(page, "設定預設開啟的檔案類型");
  const dialog = page.locator("dialog.settings[open]");
  const pageEl = dialog.locator("#file-types-settings");
  await pageEl.waitFor();
  await page.waitForFunction(() => document.querySelector('#file-types-settings .ft-row[data-ext="md"] .ft-tag')?.textContent !== "讀取中…");
  const tags = await pageEl.locator(".ft-row").evaluateAll((rows) => rows.map((r) => `${r.dataset.ext}:${r.querySelector(".ft-tag").textContent}`));
  assert.deepEqual(tags, ["md:✓ 已用 oMarker 開啟", "markdown:還沒選 oMarker", "txt:記事本", "log:記事本", "json:Visual Studio Code"]);
  // 已經是 oMarker 的變灰；其他程式在開的寫出是哪一個。
  assert.equal(await pageEl.locator('.ft-row[data-ext="md"]').evaluate((r) => r.classList.contains("done")), true);
  assert.equal(await pageEl.locator('.ft-row[data-ext="json"] .ft-name small').textContent(), "目前用「Visual Studio Code」開啟");
  assert.equal(await pageEl.locator(".ft-hint").textContent(), "還有 1 個勾選的類型沒有選 oMarker");
  assert.equal(await pageEl.locator(".ft-where").textContent(), `oMarker 位置：${EXE}`);

  // 勾選 .txt：登記 oMarker。
  await pageEl.locator('.ft-row[data-ext="txt"] input').click();
  await page.waitForFunction(() => document.querySelector("#file-types-settings .ft-hint")?.textContent === "還有 2 個勾選的類型沒有選 oMarker");
  assert.deepEqual(await cmds(page, "file_types_set"), [{ ext: "txt", on: true }]);

  // 設成預設…：一起問勾選了、還不是 oMarker 的。
  await pageEl.locator("#file-types-choose").click();
  await page.waitForFunction(() => document.querySelector("#file-types-settings .ft-banner.ok"));
  assert.deepEqual(await cmds(page, "file_types_choose"), [{ exts: ["markdown", "txt"] }]);
  assert.equal(await pageEl.locator(".ft-banner").textContent(), "已經設定好：.md、.markdown、.txt 在檔案總管按兩下會用 oMarker 開啟");
  assert.equal(await pageEl.locator("#file-types-choose").isDisabled(), true);
  assert.equal(await pageEl.locator(".ft-hint").textContent(), "勾選的都已經設定好");
  // 搜尋設定也找得到這一頁。
  await dialog.locator(".settings-search").fill("副檔名");
  assert.equal(await pageEl.isVisible(), true);
  await dialog.locator(".settings-search").fill("");
  assert.deepEqual(errors, []);
  await context.close();
});

test("檔案類型：oMarker 換了位置時提醒一次，可以改到現在的位置", async () => {
  const moved = String.raw`C:\Users\me\Downloads\omarker.exe`;
  const { page, context, errors } = await open({
    desktop: { file_types: status(START.types, moved), file_types_fix: START },
  });
  await asWindows(page);
  // 啟動後稍等才查，查到就提醒一次。
  const toast = page.locator(".toast", { hasText: "oMarker 換了位置" });
  await toast.waitFor({ timeout: 8000 });
  await runCommand(page, "設定預設開啟的檔案類型");
  const pageEl = page.locator("#file-types-settings");
  await pageEl.locator(".ft-banner.warn").waitFor();
  assert.match(await pageEl.locator(".ft-banner").textContent(), /原本在 C:\\Users\\me\\Downloads\\omarker\.exe/);
  assert.equal(await pageEl.locator('.ft-row[data-ext="md"] .ft-tag').textContent(), "要重新設定");
  await pageEl.locator("#file-types-fix").click();
  await page.waitForFunction(() => document.querySelector("#file-types-settings .ft-banner")?.hidden);
  assert.equal((await cmds(page, "file_types_fix")).length, 1);
  assert.deepEqual(errors, []);
  await context.close();
});

test("檔案類型：常開 .md、還不是預設程式時只問一次", async () => {
  const notYet = status(START.types.map((f) => (f.ext === "md" ? type("md", false, false, "記事本") : f)));
  const { page, context, errors } = await open({
    desktop: { file_types: notYet, file_types_choose: START },
  });
  await asWindows(page);
  const file = (n) => ({ kind: "file", path: String.raw`C:\Users\me\筆記\第${n}週.md`, name: `第${n}週.md`, text: `# 第 ${n} 週\n`, encoding: "utf-8" });
  for (const n of [1, 2]) await page.evaluate((t) => window.__fake.emit("open-target", t), file(n));
  await page.waitForTimeout(300);
  assert.equal(await page.locator("#file-type-bar").count(), 0);
  await page.evaluate((t) => window.__fake.emit("open-target", t), file(3));
  const bar = page.locator("#file-type-bar");
  await bar.waitFor();
  assert.equal(await bar.locator(".file-type-bar-text").textContent(), ".md 檔在檔案總管按兩下還不是用 oMarker 開啟");
  await bar.locator("#file-type-bar-yes").click();
  await page.waitForFunction(() => !document.querySelector("#file-type-bar"));
  assert.deepEqual(await cmds(page, "file_types_choose"), [{ exts: ["md"] }]);
  // 問過了：再開也不問。
  await page.evaluate((t) => window.__fake.emit("open-target", t), file(4));
  await page.waitForTimeout(300);
  assert.equal(await page.locator("#file-type-bar").count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test("檔案類型：不是 Windows 時設定裡沒有這一頁、指令面板也找不到", async () => {
  const { page, context, errors } = await open({ desktop: {} });
  await page.keyboard.press("Control+,");
  const dialog = page.locator("dialog.settings[open]");
  await dialog.waitFor();
  assert.equal(await dialog.locator("#file-types-settings").count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
});
