/**
 * 助理的對話續接（app/assistant.ts、assistant-chat-store.ts）：每個專案留目前的對話。重開程式後打開助理，
 * 上次的問答還在，接著問時帶著之前的對話；按「新對話」收進「對話紀錄」（app/assistant-chats.ts），可以搜尋、打開接著問、刪除。
 * 用假的原生端（見 helpers.mjs）。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { calls, open } from "./helpers.mjs";

const ROOT = "C:\\Users\\me\\Documents\\旅遊";
const desktop = {
  startup_target: { kind: "folder", path: ROOT, name: "旅遊" },
  list_dir: { $by: "path", values: { [ROOT]: [] } },
  load_settings: JSON.stringify({ claudeApiEnabled: true, assistantProjects: [ROOT], assistantConfirmed: [ROOT] }),
  assistant_key_status: true,
  assistant_usage: { month: "2026-11", usd: 0, limit: 10 },
};
const sends = async (page) => (await calls(page)).filter((c) => c.cmd === "assistant_send").map((c) => c.args.request);
const sent = (page, n) => page.waitForFunction((n) => window.__fake.calls.filter((c) => c.cmd === "assistant_send").length === n, n);
const reply = (page, n, text) =>
  page.evaluate(
    ([n, text]) => {
      const id = window.__fake.calls.filter((c) => c.cmd === "assistant_send")[n - 1].args.id;
      window.__fake.emit("assistant-run", { kind: "delta", id, text });
      window.__fake.emit("assistant-run", { kind: "done", id, usd: 0.01, monthUsd: 0.01, stop: null });
    },
    [n, text],
  );
async function openAssistant(page) {
  await page.waitForFunction(() => document.querySelector("#folder-name")?.textContent === "旅遊");
  await page.locator(".cm-content").waitFor();
  // 重開之後右側欄可能還記得開著助理：已經開著就不要再按（再按一次會關掉）。
  await page.waitForTimeout(300);
  if (!(await page.locator("#assistant-panel textarea").isVisible())) {
    await page.locator(".cm-content").focus();
    await page.keyboard.press("Control+Shift+L");
  }
  await page.locator("#assistant-panel textarea").waitFor();
}

test("重開程式後上次的對話還在，接著問時帶著之前的對話；按「新對話」就清掉", async () => {
  const { page, context, errors } = await open({ desktop });
  await openAssistant(page);
  const input = page.locator("#assistant-panel textarea");
  assert.equal(await page.locator("#assistant-panel .assistant-restored").count(), 0);
  await input.fill("第一天怎麼去？");
  await input.press("Enter");
  await sent(page, 1);
  await reply(page, 1, "搭**地鐵**。");
  await page.locator("#assistant-panel .assistant-redo").waitFor();

  // 重開：對話還在（問題、回答、回答下面的按鈕），最上面說明是上次的對話。
  await page.reload();
  await openAssistant(page);
  const panel = page.locator("#assistant-panel");
  await panel.locator(".assistant-restored").waitFor();
  assert.equal(await panel.locator(".assistant-user").textContent(), "第一天怎麼去？");
  assert.equal(await panel.locator(".assistant-assistant .assistant-answer strong").textContent(), "地鐵");
  assert.equal(await panel.locator(".assistant-assistant .assistant-tool", { hasText: "複製" }).count(), 1);
  // 接著問：送出的對話裡有上次的問答。
  await panel.locator("textarea").fill("要多久？");
  await panel.locator("textarea").press("Enter");
  await sent(page, 1);
  const messages = (await sends(page))[0].messages.map((m) => m.content);
  assert.deepEqual(messages.slice(0, 2), ["第一天怎麼去？", "搭**地鐵**。"]);
  assert.match(messages[2], /要多久？$/);
  assert.equal(messages.length, 3);
  await reply(page, 1, "半小時。");
  await panel.locator(".assistant-redo").waitFor();

  // 新對話：清掉；再重開也是空的。
  await panel.getByRole("button", { name: "新對話" }).click();
  assert.equal(await panel.locator(".assistant-msg").count(), 0);
  await page.reload();
  await openAssistant(page);
  await page.locator("#assistant-panel textarea").waitFor();
  assert.equal(await page.locator("#assistant-panel .assistant-msg").count(), 0);
  assert.equal(await page.locator("#assistant-panel .assistant-restored").count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test("對話紀錄：列出這個專案之前的對話，可以搜尋、打開接著問、刪除（可復原）；矮視窗裡清單留在視窗內", async () => {
  const key = ROOT.replace(/\\/g, "/").toLowerCase();
  const chat = (q, a) => ({ history: [{ role: "user", content: q }, { role: "assistant", content: a }], transcript: [{ question: q, answer: a }], untagged: false });
  const now = Date.now();
  const archive = [
    ...Array.from({ length: 6 }, (_, i) => ({ ...chat(`住宿第 ${i + 1} 晚訂哪裡？`, "車站附近。"), id: `old-${i}`, at: now - (i + 2) * 86_400_000 })),
    { ...chat("機場怎麼到市區？", "搭機場快線，約四十分鐘。"), id: "airport", at: now - 3_600_000 },
  ];
  const { page, context, errors } = await open({ desktop, viewport: { width: 1100, height: 420 } });
  await page.evaluate(
    ([key, archive, current]) => {
      localStorage.setItem("md-editor:assistant-chat-archive", JSON.stringify({ [key]: archive }));
      localStorage.setItem("md-editor:assistant-chats", JSON.stringify({ [key]: { ...current, at: Date.now() } }));
    },
    [key, archive, chat("第一天怎麼去？", "搭地鐵。")],
  );
  await page.reload();
  await openAssistant(page);
  const panel = page.locator("#assistant-panel");
  await panel.locator(".assistant-restored").waitFor();
  await panel.getByRole("button", { name: "對話紀錄" }).click();
  const list = page.locator(".chat-list");
  await list.waitFor();
  // 目前的那一段標「目前」、不能按；其他依時間排，分成今天／昨天／更早。
  assert.equal(await list.locator(".chat-list-row").count(), 8);
  assert.match(await list.locator(".chat-list-row.current").textContent(), /第一天怎麼去？.*目前/);
  assert.equal(await list.locator(".chat-list-row.current .chat-list-open").isDisabled(), true);
  assert.deepEqual(await list.locator(".chat-list-group").allTextContents(), ["今天", "更早"]);
  // 矮視窗：清單留在視窗內，最後一項捲得到。
  const box = await list.boundingBox();
  assert.ok(box.y >= 0 && box.y + box.height <= 420 + 1, JSON.stringify(box));
  await list.locator(".chat-list-row").last().scrollIntoViewIfNeeded();
  const lastRow = await list.locator(".chat-list-row").last().boundingBox();
  assert.ok(lastRow.y + lastRow.height <= 420 + 1);
  // 搜尋：問題或回答裡有就找得到。
  await list.locator(".chat-list-search").fill("機場快線");
  assert.deepEqual(await list.locator(".chat-list-text b").allTextContents(), ["機場怎麼到市區？"]);
  await list.locator(".chat-list-search").fill("沒有這個字");
  assert.match(await list.textContent(), /沒有符合的對話/);
  await list.locator(".chat-list-search").fill("");
  // 刪除一段，可以復原。
  await list.getByRole("button", { name: "刪除對話：住宿第 6 晚訂哪裡？" }).click();
  assert.equal(await list.locator(".chat-list-row").count(), 7);
  await page.locator(".toast", { hasText: "已刪除對話" }).getByRole("button", { name: "復原" }).click();
  if (!(await list.isVisible())) await panel.getByRole("button", { name: "對話紀錄" }).click();
  assert.equal(await list.locator(".chat-list-row").count(), 8);
  // 打開之前的那一段：畫面換成它，原本的那一段收進紀錄；接著問時帶著它的內容。
  await list.locator(".chat-list-open", { hasText: "機場怎麼到市區？" }).click();
  assert.match(await panel.locator(".assistant-restored").textContent(), /之前的對話/);
  assert.match(await panel.locator(".assistant-assistant").textContent(), /機場快線/);
  await panel.locator("textarea").fill("末班車幾點？");
  await panel.locator("textarea").press("Enter");
  await sent(page, 1);
  const messages = (await sends(page))[0].messages.map((m) => m.content);
  assert.equal(messages.length, 3);
  assert.equal(messages[0], "機場怎麼到市區？");
  await reply(page, 1, "十一點半。");
  await panel.locator(".assistant-redo").waitFor();
  await panel.getByRole("button", { name: "對話紀錄" }).click();
  assert.match(await list.locator(".chat-list-row.current").textContent(), /機場怎麼到市區？.*2 組問答/);
  assert.equal(await list.locator(".chat-list-open", { hasText: "第一天怎麼去？" }).count(), 1);
  // 重開之後紀錄還在。
  await page.reload();
  await openAssistant(page);
  await page.locator("#assistant-panel").getByRole("button", { name: "對話紀錄" }).click();
  assert.equal(await page.locator(".chat-list .chat-list-row").count(), 8);
  assert.deepEqual(errors, []);
  await context.close();
});
