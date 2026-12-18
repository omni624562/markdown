/**
 * 選取文字的助理快速動作：選了文字後，浮動格式列的「助理」按鈕與右鍵選單的「助理」都列出改寫、翻譯、精簡、改成條列…，
 * 執行後右側欄切到助理，回答變成建議卡片，按「套用」才取代選取的文字。助理沒開時兩個入口都不出現；
 * 專案還沒允許時打開助理說明原因，不送出。很矮的視窗、選取在下緣時選單留在視窗內。
 * 用假的原生端（見 helpers.mjs），回覆用 `assistant-run` 事件模擬。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { calls, open, setText } from "./helpers.mjs";

const ROOT = "C:\\Users\\me\\Documents\\個人筆記";
const project = { path: ROOT, label: "個人筆記", name: null, color: "green", group: null, pinned: false, lastOpened: 0 };
const desktop = (settings) => ({
  load_settings: settings ? JSON.stringify(settings) : null,
  projects_list: [[project]],
  reopen_folder: { path: ROOT, name: "個人筆記" },
  list_dir: [[]],
  assistant_key_status: true,
  assistant_usage: { month: "2026-11", usd: 0.42, limit: 10 },
});
// 已經確認過送出（assistantConfirmed），不必每個測試都按一次確認。
const ON = { claudeApiEnabled: true, assistantProjects: [ROOT], assistantConfirmed: [ROOT] };
// 最後一項不取代文字（回答是工作項目的草稿），放在分隔線後面。
const BUILTIN = ["改寫", "翻譯", "精簡", "改成條列", "整理成表格", "改成正式語氣", "改成口語", "轉成工作項目草稿"];

/** 開專案、開新文件、寫入 `text` 並全選（用鍵盤選取，浮動格式列才會出現）。 */
async function selectAll(page, text) {
  await page.locator(".empty-state .start-recent-item", { hasText: "個人筆記" }).click();
  await page.waitForFunction(() => document.querySelector("#folder-name").textContent === "個人筆記");
  await page.keyboard.press("Control+N");
  await page.locator(".cm-content").waitFor({ state: "visible" });
  await setText(page, text);
  await page.locator(".cm-content").focus();
  await page.keyboard.press("Control+A");
}

/** 浮動格式列的「助理」按鈕打開的選單。 */
async function bubbleMenu(page) {
  await page.locator(".cm-format-bubble .assistant-selection").click();
  const menu = page.locator("#assistant-selection-anchor-popover");
  await menu.waitFor();
  return menu;
}

/** 右鍵選單裡「助理」的子選單。 */
async function contextSubmenu(page) {
  await page.locator(".cm-line").first().click({ button: "right" });
  const menu = page.locator("#context-anchor-popover");
  await menu.waitFor();
  await menu.locator(":scope > button.has-submenu", { hasText: "助理" }).click();
  const sub = menu.locator(".submenu:popover-open");
  await sub.waitFor();
  return sub;
}

const sends = async (page) => (await calls(page)).filter((c) => c.cmd === "assistant_send").map((c) => c.args);

/** 模擬原生端回覆最近一次送出的要求。 */
async function reply(page, text) {
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "assistant_send"));
  const [{ id }] = (await sends(page)).slice(-1);
  await page.evaluate(
    ([id, text]) => {
      window.__fake.emit("assistant-run", { kind: "delta", id, text });
      window.__fake.emit("assistant-run", { kind: "done", id, usd: 0.01, monthUsd: 0.43, stop: null });
    },
    [id, text],
  );
}

const docText = (page) =>
  page.evaluate(() => {
    const content = document.querySelector(".cm-content");
    const tile = content?.cmView ?? content?.cmTile;
    return (tile?.view ?? tile?.root?.view).state.doc.toString();
  });

const inViewport = (page, locator) =>
  locator.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return r.top >= 0 && r.left >= 0 && r.bottom <= window.innerHeight && r.right <= window.innerWidth && r.height > 0;
  });

test("浮動格式列的「助理」按鈕：列出取代選取文字的動作，執行後打開助理、出現建議卡片，按「套用」才取代", async () => {
  const { page, context, errors } = await open({ desktop: desktop(ON) });
  await selectAll(page, "我們下週要討論備份的事情，王小明負責準備資料。");
  const menu = await bubbleMenu(page);
  assert.deepEqual(await menu.locator(":scope > button").allTextContents(), BUILTIN);
  // 助理還沒打開。
  assert.equal(await page.locator("#assistant-panel:not([hidden])").count(), 0);
  await menu.getByRole("menuitem", { name: "改成條列" }).click();
  const panel = page.locator("#assistant-panel");
  await panel.waitFor();
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "assistant_send"));
  const [{ request }] = await sends(page);
  assert.match(request.messages[0].content, /<selection>\n我們下週要討論備份的事情，王小明負責準備資料。\n<\/selection>/);
  assert.match(request.messages[0].content, /改成 Markdown 條列/);
  assert.match(request.system, /只輸出取代選取文字/);
  await reply(page, "- 下週討論備份\n- 王小明準備資料");
  const card = panel.locator(".assistant-card");
  await card.waitFor();
  assert.equal(await card.isVisible(), true);
  // 還沒套用：文件沒變，建議標在文件裡（原本的文字畫刪除線，新的內容接在下面）。
  assert.equal(await docText(page), "我們下週要討論備份的事情，王小明負責準備資料。");
  assert.equal(await page.locator(".cm-ai-add").textContent(), "- 下週討論備份\n- 王小明準備資料");
  await card.getByRole("button", { name: "套用" }).click();
  await page.locator(".cm-ai-suggest").waitFor({ state: "detached" });
  // 即時預覽會把「-」畫成圓點：直接讀編輯器的內容。
  assert.equal(await docText(page), "- 下週討論備份\n- 王小明準備資料");
  assert.equal((await sends(page)).length, 1);
  assert.deepEqual(errors, []);
  await context.close();
});

test("右鍵選單的「助理」：和浮動格式列同一組動作（含自訂的取代動作），執行結果一樣", async () => {
  const assistantActions = [
    { name: "摘要成一句", prompt: "請摘要成一句話。", mode: "answer" },
    { name: "改成敬語", prompt: "請把選取的文字改成敬語。", mode: "replace" },
  ];
  const { page, context, errors } = await open({ desktop: desktop({ ...ON, assistantActions }) });
  await selectAll(page, "李大同明天把報告交給我。");
  const expected = [...BUILTIN, "改成敬語"];
  const bubble = await bubbleMenu(page);
  assert.deepEqual(await bubble.locator(":scope > button").allTextContents(), expected);
  await page.keyboard.press("Escape");
  await bubble.waitFor({ state: "hidden" });

  const sub = await contextSubmenu(page);
  assert.deepEqual(await sub.locator(":scope > button").allTextContents(), expected);
  // 翻譯是子選單：選語言（選了就記住，下次動作列的按鈕直接翻成這一種）。
  await sub.getByRole("menuitem", { name: "翻譯" }).click();
  const langs = page.locator(".submenu:popover-open").last();
  await langs.getByRole("menuitemradio", { name: "英文", exact: true }).waitFor();
  assert.deepEqual(await langs.locator(":scope > button").allTextContents(), ["英文", "繁體中文", "日文", "韓文", "自動（中文翻英文，其他翻中文）", "其他語言…"]);
  await langs.getByRole("menuitemradio", { name: "英文", exact: true }).click();
  const panel = page.locator("#assistant-panel");
  await panel.waitFor();
  await reply(page, "Li Datong will hand me the report tomorrow.");
  const [{ request }] = await sends(page);
  assert.match(request.messages[0].content, /<selection>\n李大同明天把報告交給我。\n<\/selection>/);
  assert.match(request.messages[0].content, /請把選取的文字翻成英文。/);
  const saved = (await calls(page)).filter((c) => c.cmd === "save_settings").map((c) => JSON.parse(c.args.json).assistantTranslateTo);
  assert.equal(saved.at(-1), "en");
  const card = panel.locator(".assistant-card");
  await card.waitFor();
  assert.equal(await docText(page), "李大同明天把報告交給我。");
  // 文件裡的「套用」和面板上的一樣；面板上的卡片跟著變成已套用。
  await page.locator(".cm-ai-suggest").getByRole("button", { name: "套用" }).click();
  assert.equal(await docText(page), "Li Datong will hand me the report tomorrow.");
  await card.getByText("已套用").waitFor();

  // 自訂的取代動作：送出的是設定裡的提示詞。
  await page.locator(".cm-content").focus();
  await page.keyboard.press("Control+A");
  const again = await contextSubmenu(page);
  await again.getByRole("menuitem", { name: "改成敬語" }).click();
  await page.waitForFunction(() => window.__fake.calls.filter((c) => c.cmd === "assistant_send").length === 2);
  assert.match((await sends(page))[1].request.messages[0].content, /請把選取的文字改成敬語。/);
  assert.deepEqual(errors, []);
  await context.close();
});

test("沒有選取文字時，右鍵選單沒有「助理」", async () => {
  const { page, context, errors } = await open({ desktop: desktop(ON) });
  await selectAll(page, "週報：本週完成登入頁。");
  await page.keyboard.press("End");
  await page.locator(".cm-line").first().click({ button: "right", position: { x: 5, y: 5 } });
  const menu = page.locator("#context-anchor-popover");
  await menu.waitFor();
  const items = await menu.locator(":scope > button").allTextContents();
  assert.ok(items.some((s) => s.startsWith("貼上")), items.join());
  assert.ok(!items.some((s) => s.includes("助理")), items.join());
  assert.deepEqual(errors, []);
  await context.close();
});

test("助理沒開（預設）：浮動格式列沒有「助理」按鈕，右鍵選單也沒有", async () => {
  const { page, context, errors } = await open({ desktop: desktop(null) });
  await selectAll(page, "週報：本週完成登入頁。");
  await page.locator(".cm-format-bubble").waitFor();
  assert.equal(await page.locator(".cm-format-bubble .assistant-selection").count(), 0);
  await page.locator(".cm-line").first().click({ button: "right" });
  const menu = page.locator("#context-anchor-popover");
  await menu.waitFor();
  const items = await menu.locator(":scope > button").allTextContents();
  assert.ok(items.some((s) => s.startsWith("複製")), items.join());
  assert.ok(!items.some((s) => s.includes("助理")), items.join());
  assert.ok(!(await calls(page)).some((c) => c.cmd === "assistant_send"));
  assert.deepEqual(errors, []);
  await context.close();
});

test("專案還沒允許：兩個入口都打開助理說明原因，不送出、文件不變", async () => {
  const { page, context, errors } = await open({ desktop: desktop({ claudeApiEnabled: true }) });
  await selectAll(page, "我們下週要討論備份的事情。");
  const menu = await bubbleMenu(page);
  await menu.getByRole("menuitem", { name: "改寫" }).click();
  const panel = page.locator("#assistant-panel");
  await panel.waitFor();
  const notice = panel.locator(".assistant-notice");
  await notice.waitFor();
  assert.match(await notice.textContent(), /「個人筆記」還沒允許使用 AI/);
  assert.equal(await notice.getByRole("button", { name: "允許這個專案使用 AI" }).isVisible(), true);

  // 右鍵選單也一樣。
  await page.locator(".cm-content").focus();
  await page.keyboard.press("Control+A");
  const sub = await contextSubmenu(page);
  await sub.getByRole("menuitem", { name: "精簡" }).click();
  await page.waitForTimeout(300);
  assert.equal(await notice.isVisible(), true);
  assert.equal(await page.locator("dialog.choice[open]").count(), 0);
  assert.equal(await panel.locator(".assistant-card").count(), 0);
  assert.equal((await sends(page)).length, 0);
  assert.equal(await page.locator(".cm-content").textContent(), "我們下週要討論備份的事情。");
  assert.deepEqual(errors, []);
  await context.close();
});

test("很矮的視窗、選取在視窗下緣：兩個入口的選單都留在視窗內，最後一項也選得到", async () => {
  const { page, context, errors } = await open({ desktop: desktop(ON), viewport: { width: 900, height: 360 } });
  const lines = Array.from({ length: 40 }, (_, i) => `第 ${i + 1} 行：產品的待辦事項。`);
  await selectAll(page, lines.join("\n"));
  // 只選最後一行，捲到視窗下緣。
  await page.keyboard.press("Control+End");
  await page.keyboard.press("Shift+Home");
  await page.locator(".cm-format-bubble .assistant-selection").waitFor();
  const menu = await bubbleMenu(page);
  assert.equal(await inViewport(page, menu), true);
  const last = menu.locator(":scope > button").last();
  await last.scrollIntoViewIfNeeded();
  assert.equal(await inViewport(page, last), true);
  await page.keyboard.press("Escape");
  await menu.waitFor({ state: "hidden" });

  const line = page.locator(".cm-line").last();
  await line.click({ button: "right", position: { x: 30, y: 8 } });
  const ctx = page.locator("#context-anchor-popover");
  await ctx.waitFor();
  assert.equal(await inViewport(page, ctx), true);
  const entry = ctx.locator(":scope > button.has-submenu", { hasText: "助理" });
  await entry.scrollIntoViewIfNeeded();
  await entry.click();
  const sub = ctx.locator(".submenu:popover-open");
  await sub.waitFor();
  assert.equal(await inViewport(page, sub), true);
  const lastSub = sub.locator(":scope > button").last();
  await lastSub.scrollIntoViewIfNeeded();
  assert.equal(await inViewport(page, lastSub), true);
  assert.equal(await lastSub.textContent(), "轉成工作項目草稿");
  await lastSub.click();
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "assistant_send"));
  assert.match((await sends(page))[0].request.messages[0].content, /<selection>\n第 40 行：產品的待辦事項。\n<\/selection>/);
  assert.deepEqual(errors, []);
  await context.close();
});

test("浮動格式列：AI 協作的快速動作寫出工具的名稱，和「✦ 助理」分得出來", async () => {
  const { page, context, errors } = await open({ desktop: desktop({ ...ON, aiEnabled: true, aiTool: "codex" }) });
  await selectAll(page, "第一天去花蓮。");
  const bubble = page.locator(".cm-format-bubble");
  await bubble.locator(".assistant-selection").waitFor();
  const tool = bubble.locator(".ai-tool-selection");
  assert.equal(await tool.textContent(), "Codex");
  assert.match(await tool.getAttribute("title"), /^AI 協作：用 Codex 處理選取的文字…/);
  assert.equal(await tool.locator(".icon").count(), 0, "不再是第二個 ✦ 圖示");
  assert.deepEqual(errors, []);
  await context.close();
});

test("純文字檔（.txt）選取文字：浮出「✦ 助理」與 AI 協作，沒有 Markdown 的格式按鈕；右鍵選單也有「助理」", async () => {
  const text = "下週三和李大同討論備份的事情。";
  const { page, context, errors } = await open({
    desktop: {
      ...desktop({ ...ON, aiEnabled: true, aiTool: "codex" }),
      startup_target: { kind: "file", path: `${ROOT}\\備忘.txt`, name: "備忘.txt", text, encoding: "utf-8" },
    },
  });
  await page.locator(".cm-content").waitFor({ state: "visible" });
  await page.locator(".cm-content").focus();
  await page.keyboard.press("Control+A");
  const bubble = page.locator(".cm-format-bubble");
  await bubble.locator(".assistant-selection").waitFor();
  assert.equal(await bubble.locator(".ai-tool-selection").textContent(), "Codex");
  assert.equal(await bubble.locator("[data-keys-for=bold]").count(), 0, "純文字沒有粗體");
  assert.equal(await bubble.locator(".format-sep").count(), 0);
  const menu = await bubbleMenu(page);
  assert.ok(await menu.locator("button", { hasText: "改寫" }).first().isVisible());
  await page.keyboard.press("Escape");
  const sub = await contextSubmenu(page);
  assert.ok(await sub.locator("button", { hasText: "精簡" }).first().isVisible());
  assert.deepEqual(errors, []);
  await context.close();
});

/** 只看預覽時，用滑鼠在預覽裡選取 `el` 裡從 `from` 到 `to` 的字（同一個文字節點）。 */
async function selectInPreview(page, selector, from, to) {
  const box = await page.locator(selector).first().evaluate(
    (el, [from, to]) => {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      const node = walker.nextNode();
      const r = document.createRange();
      r.setStart(node, from);
      r.setEnd(node, from + 1);
      const a = r.getBoundingClientRect();
      r.setStart(node, to - 1);
      r.setEnd(node, to);
      const b = r.getBoundingClientRect();
      return { x1: a.left + 1, x2: b.right - 1, y: (a.top + a.bottom) / 2 };
    },
    [from, to],
  );
  await page.mouse.move(box.x1, box.y);
  await page.mouse.down();
  await page.mouse.move(box.x2, box.y, { steps: 5 });
  await page.mouse.up();
}

test("只看預覽時在預覽裡選取文字：浮出「✦ 助理」，執行後切回即時預覽、選好原文，建議標在文件裡", async () => {
  const { page, context, errors } = await open({ desktop: desktop(ON) });
  await selectAll(page, "# 週會\n\n我們下週要討論備份的事情，王小明負責準備資料。\n\n李大同**明天**交報告。");
  await page.locator('.statusbar [data-view="preview"], [role="radio"][data-view="preview"]').first().click();
  await page.locator("#preview p").first().waitFor();
  // 只看預覽時沒有編輯區的浮動格式列。
  assert.equal(await page.locator(".cm-format-bubble").count(), 0);
  await selectInPreview(page, "#preview p", 0, 13);
  const button = page.locator("#view-selection-assistant");
  await button.waitFor();
  await button.click();
  await page.getByRole("menuitem", { name: "改寫" }).click();
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "assistant_send"));
  const [{ request }] = await sends(page);
  assert.match(request.messages[0].content, /<selection>\n我們下週要討論備份的事情，\n<\/selection>/);
  // 切回即時預覽，原文選好了。
  await page.locator(".cm-content").waitFor({ state: "visible" });
  assert.equal(await page.locator('[role="radio"][data-view="live"][aria-checked="true"]').count(), 1);
  await reply(page, "下週我們要討論備份，");
  await page.locator(".cm-ai-add").waitFor();
  assert.equal(await page.locator(".cm-ai-add").textContent(), "下週我們要討論備份，");
  await page.locator("#assistant-panel .assistant-card").getByRole("button", { name: "套用" }).click();
  await page.locator(".cm-ai-suggest").waitFor({ state: "detached" });
  assert.equal(await docText(page), "# 週會\n\n下週我們要討論備份，王小明負責準備資料。\n\n李大同**明天**交報告。");
  assert.deepEqual(errors, []);
  await context.close();
});

test("只看預覽時選的文字中間有粗體：對回原文的整段", async () => {
  const { page, context, errors } = await open({ desktop: desktop(ON) });
  await selectAll(page, "第一段。\n\n李大同**明天**交報告。");
  await page.locator('[role="radio"][data-view="preview"]').first().click();
  await page.locator("#preview p").nth(1).waitFor();
  await page.locator("#preview p").nth(1).evaluate((p) => {
    const r = document.createRange();
    r.selectNodeContents(p);
    getSelection().removeAllRanges();
    getSelection().addRange(r);
  });
  await page.keyboard.press("Shift+ArrowRight");
  await page.keyboard.up("Shift");
  const button = page.locator("#view-selection-assistant");
  await button.waitFor();
  await button.click();
  await page.getByRole("menuitem", { name: "精簡" }).click();
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "assistant_send"));
  const [{ request }] = await sends(page);
  assert.match(request.messages[0].content, /<selection>\n李大同\*\*明天\*\*交報告。\n<\/selection>/);
  assert.deepEqual(errors, []);
  await context.close();
});
