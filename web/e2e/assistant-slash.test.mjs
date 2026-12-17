/**
 * 助理輸入框的「/」（app/assistant-slash.ts）：開頭打「/」列出動作，繼續打字篩選（中文或英文代號），
 * ↑↓ 選、Enter 執行、Esc 關掉，滑鼠點也可以。
 * 用假的原生端（見 helpers.mjs）。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { open } from "./helpers.mjs";

const ROOT = "C:\\Users\\me\\Documents\\旅遊";
const desktop = {
  startup_target: { kind: "folder", path: ROOT, name: "旅遊" },
  list_dir: { $by: "path", values: { [ROOT]: [] } },
  load_settings: JSON.stringify({ claudeApiEnabled: true, assistantProjects: [ROOT], assistantConfirmed: [ROOT] }),
  assistant_key_status: true,
  assistant_usage: { month: "2026-11", usd: 0, limit: 10 },
};

const sends = (page) => page.evaluate(() => window.__fake.calls.filter((c) => c.cmd === "assistant_send").map((c) => c.args.request));

test("助理輸入框打「/」：列出動作、篩選、鍵盤選了按 Enter 執行，打的「/…」拿掉", async () => {
  const { page, context, errors } = await open({ desktop });
  await page.locator(".cm-content").focus();
  await page.keyboard.insertText("# 行程\n\n第一天去花蓮。\n");
  await page.keyboard.press("Control+Shift+L");
  const input = page.locator("#assistant-panel textarea");
  await input.waitFor();
  assert.match(await input.getAttribute("placeholder"), /\/ 選動作/);
  const list = page.locator("#assistant-slash");

  await input.pressSequentially("/");
  await list.waitFor();
  const all = await list.getByRole("option").locator("span").allTextContents();
  assert.ok(all.includes("摘要") && all.includes("改寫") && all.includes("翻譯"), all.join("|"));
  assert.equal(await input.getAttribute("aria-expanded"), "true");
  // 清單在輸入框上方、不超出視窗。
  const box = await page.locator(".assistant-input").boundingBox();
  const lb = await list.boundingBox();
  assert.ok(lb.y >= 0 && lb.y + lb.height <= box.y, `${lb.y} ${lb.height} ${box.y}`);
  // 要先選取文字的動作（改寫）還沒選取：字變淡。
  assert.ok(await list.getByRole("option", { name: /改寫/ }).evaluate((b) => b.classList.contains("menu-muted")));

  // 英文代號也能篩選。
  await input.pressSequentially("sum");
  assert.deepEqual(await list.getByRole("option").locator("span").allTextContents(), ["摘要"]);
  // 篩不到：清單關掉；Esc 也會關掉，Enter 就是一般的送出。
  await input.pressSequentially("xyz");
  await list.waitFor({ state: "hidden" });
  await input.fill("/摘");
  await list.waitFor();
  await input.press("Escape");
  await list.waitFor({ state: "hidden" });
  assert.ok(await page.locator("#assistant-panel").isVisible(), "Esc 只關掉清單，助理還在");

  // ↓ 移到下一項、Enter 執行：送出的是那個動作，輸入框清空。
  await input.fill("/");
  await list.waitFor();
  const names = await list.getByRole("option").locator("span").allTextContents();
  await input.press("ArrowDown");
  assert.equal(await list.locator("[aria-selected=true] span").textContent(), names[1]);
  await input.press("ArrowUp");
  await input.fill("/摘要");
  await input.press("Enter");
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "assistant_send"));
  const [first] = await sends(page);
  assert.match(first.messages.at(-1).content, /請用條列重點摘要這份內容/);
  assert.equal(await input.inputValue(), "");
  await list.waitFor({ state: "hidden" });
  assert.deepEqual(errors, []);
  await context.close();
});

test("助理輸入框打「/」：滑鼠點動作也會執行；「/」不在開頭就不是指令", async () => {
  const { page, context, errors } = await open({ desktop });
  await page.locator(".cm-content").focus();
  await page.keyboard.insertText("# 行程\n");
  await page.keyboard.press("Control+Shift+L");
  const input = page.locator("#assistant-panel textarea");
  await input.waitFor();
  const list = page.locator("#assistant-slash");
  await input.pressSequentially("請看 /sum");
  assert.ok(!(await list.isVisible()));
  await input.fill("");
  await input.pressSequentially("/");
  await list.getByRole("option", { name: /摘要/ }).click();
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "assistant_send"));
  const [first] = await sends(page);
  assert.match(first.messages.at(-1).content, /請用條列重點摘要這份內容/);
  assert.deepEqual(errors, []);
  await context.close();
});
