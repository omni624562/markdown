/**
 * 助理的幾個小地方（app/assistant.ts）：沒有回答時可以重試或把問題拿回來改；插入之後有看得到的確認、不會連按插兩次；
 * 「新對話」可以復原；還沒開啟助理時 Ctrl+Shift+L 會打開設定；已經到上限時直接寫出來。
 * 差異檢視（ui/review.ts）有上一處、下一處差異。用假的原生端（見 helpers.mjs）。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { calls, open, runCommand, setText } from "./helpers.mjs";

const ROOT = "C:\\Users\\me\\Documents\\旅遊";
const desktop = (more = {}) => ({
  startup_target: { kind: "folder", path: ROOT, name: "旅遊" },
  list_dir: { $by: "path", values: { [ROOT]: [] } },
  load_settings: JSON.stringify({ claudeApiEnabled: true, assistantProjects: [ROOT], assistantConfirmed: [ROOT] }),
  assistant_key_status: true,
  assistant_usage: { month: "2026-11", usd: 0, limit: 10 },
  ...more,
});
const sent = (page, n) => page.waitForFunction((n) => window.__fake.calls.filter((c) => c.cmd === "assistant_send").length === n, n);
const emit = (page, n, events) =>
  page.evaluate(
    ([n, events]) => {
      const id = window.__fake.calls.filter((c) => c.cmd === "assistant_send")[n - 1].args.id;
      for (const e of events) window.__fake.emit("assistant-run", { id, ...e });
    },
    [n, events],
  );
const answer = (text) => [{ kind: "delta", text }, { kind: "done", usd: 0.01, monthUsd: 0.01, stop: null }];

async function ask(page, question) {
  await page.locator(".cm-content").focus();
  if (!(await page.locator("#assistant-panel").isVisible())) await page.keyboard.press("Control+Shift+L");
  const input = page.locator("#assistant-panel textarea");
  await input.waitFor();
  await input.fill(question);
  await input.press("Enter");
  return input;
}

test("沒有回答（錯誤）：下面有「重試」與「編輯問題」；重試再送同樣的問題，編輯把問題放回輸入框", async () => {
  const { page, context, errors } = await open({ desktop: desktop() });
  const input = await ask(page, "第一天怎麼去？");
  await sent(page, 1);
  await emit(page, 1, [{ kind: "error", message: "連線逾時" }]);
  const panel = page.locator("#assistant-panel");
  const bar = panel.locator(".assistant-msg.error .assistant-retry");
  await bar.waitFor();
  assert.deepEqual(await bar.locator("button").allTextContents(), ["重試", "編輯問題"]);
  await bar.getByRole("button", { name: "再送出一次" }).click();
  await sent(page, 2);
  const requests = (await calls(page)).filter((c) => c.cmd === "assistant_send").map((c) => c.args.request.messages.at(-1).content);
  assert.equal(JSON.stringify(requests[0]), JSON.stringify(requests[1]), "同樣的問題");
  assert.equal(await panel.locator(".assistant-msg.error").count(), 0, "舊的錯誤拿掉了");
  assert.equal(await panel.locator(".assistant-user").count(), 1, "問題不會出現兩次");
  // 又失敗：這次把問題拿回來改。
  await emit(page, 2, [{ kind: "error", message: "連線逾時" }]);
  await bar.getByRole("button", { name: "編輯這個問題再送出" }).click();
  assert.equal(await input.inputValue(), "第一天怎麼去？");
  assert.equal(await panel.locator(".assistant-msg").count(), 0);
  // 被拒絕也一樣可以重試。
  await input.press("Enter");
  await sent(page, 3);
  await emit(page, 3, [{ kind: "done", usd: 0, monthUsd: 0, stop: "refusal" }]);
  await bar.waitFor();
  assert.match(await panel.locator(".assistant-msg.error").textContent(), /Claude 沒有回答這個要求。/);
  assert.deepEqual(errors, []);
  await context.close();
});

test("插入：通知寫出插到哪裡、附「復原」；按鈕短暫變成「已插入」，連按兩下只插一次", async () => {
  const { page, context, errors } = await open({ desktop: desktop() });
  await setText(page, "# 行程\n");
  await ask(page, "第一天怎麼去？");
  await sent(page, 1);
  await emit(page, 1, answer("搭地鐵。"));
  const insert = page.locator("#assistant-panel .assistant-tools button", { hasText: "插入" }).first();
  await insert.waitFor();
  await insert.dblclick();
  const doc = () => page.evaluate(() => document.querySelector(".cm-content").innerText);
  assert.equal((await doc()).split("搭地鐵。").length - 1, 1, "只插一次");
  assert.equal((await insert.textContent()).trim(), "已插入");
  const note = page.locator(".toast", { hasText: "已插入到文件的游標處" });
  await note.waitFor();
  await page.waitForFunction(() => [...document.querySelectorAll("#assistant-panel .assistant-tools button")].some((b) => b.textContent.trim() === "插入"));
  await note.getByRole("button", { name: "復原" }).click();
  assert.equal((await doc()).includes("搭地鐵。"), false, "復原之後拿掉了");
  assert.deepEqual(errors, []);
  await context.close();
});

test("新對話：通知附「復原」，按了原本的對話回來（還可以存成筆記）", async () => {
  const { page, context, errors } = await open({ desktop: desktop() });
  await ask(page, "第一天怎麼去？");
  await sent(page, 1);
  await emit(page, 1, answer("搭地鐵。"));
  const panel = page.locator("#assistant-panel");
  await panel.locator(".assistant-redo").waitFor();
  await panel.getByRole("button", { name: "新對話" }).click();
  assert.equal(await panel.locator(".assistant-msg").count(), 0);
  await page.locator(".toast", { hasText: "已開始新對話" }).getByRole("button", { name: "復原" }).click();
  assert.equal(await panel.locator(".assistant-user").count(), 1);
  assert.match(await panel.locator(".assistant-assistant").textContent(), /搭地鐵。/);
  assert.equal(await panel.getByRole("button", { name: "存成筆記" }).isDisabled(), false);
  // 空的對話按「新對話」不用通知。
  await panel.getByRole("button", { name: "新對話" }).click();
  await page.locator(".toast", { hasText: "已開始新對話" }).last().waitFor();
  await panel.getByRole("button", { name: "新對話" }).click();
  assert.deepEqual(errors, []);
  await context.close();
});

test("還沒開啟助理：Ctrl+Shift+L 打開設定的那一頁並說明，不會沒有反應；指令面板也找得到", async () => {
  const { page, context, errors } = await open({ desktop: desktop({ load_settings: null }) });
  await page.locator(".cm-content").focus();
  await page.keyboard.press("Control+Shift+L");
  await page.locator(".toast", { hasText: "助理還沒開啟" }).waitFor();
  await page.locator("dialog[open]", { hasText: "Claude API 助理" }).waitFor();
  assert.equal(await page.locator("#assistant-panel:not([hidden])").count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test("已經到上限：下面的用量直接寫「已到上限」", async () => {
  const { page, context } = await open({ desktop: desktop({ assistant_usage: { month: "2026-11", usd: 10, limit: 10 } }) });
  await page.locator(".cm-content").focus();
  await page.keyboard.press("Control+Shift+L");
  await page.waitForFunction(() => /已到上限/.test(document.querySelector("#assistant-panel .assistant-usage")?.textContent ?? ""));
  await context.close();
});

test("指令面板：不能用的原因很長時，指令名稱還是看得到（不會被擠成一字一行）", async () => {
  const { page, context } = await open({ viewport: { width: 560, height: 520 }, desktop: {} });
  await page.keyboard.press("Control+Shift+P");
  const dialog = page.locator("dialog.palette[open]");
  await dialog.locator("input").fill("今天的筆記");
  const row = dialog.locator("li", { hasText: "先開啟一個資料夾" }).first();
  await row.waitFor();
  const { width, height, line } = await row.locator(".palette-title").evaluate((el) => ({ ...el.getBoundingClientRect().toJSON(), line: parseFloat(getComputedStyle(el).lineHeight) || 20 }));
  assert.ok(width >= 60, `名稱的寬度 ${width}`);
  assert.equal(await row.locator(".palette-title").evaluate((el) => el.scrollWidth <= el.clientWidth + 1), true, "名稱完整顯示");
  assert.ok(height <= line * 2.5, `名稱不會直排：高 ${height}`);
  await context.close();
});

test("差異檢視：提示列有「上一處差異」「下一處差異」，按了游標跳到那一處", async () => {
  const filler = Array.from({ length: 60 }, (_, i) => `第 ${i + 1} 行沒有改。`).join("\n\n");
  const status = { available: true, repo: true, trusted: true, branch: { name: "main", upstream: "origin/main", ahead: 0, behind: 0 }, changes: [{ path: "/notes/a.md", status: "modified" }], remote: "https://github.com/me/notes.git", merging: false };
  for (const layout of ["stacked", "side"]) {
    const { page, context, errors } = await open({
      desktop: {
        startup_target: { kind: "folder", path: "/notes", name: "notes" },
        list_dir: { $by: "path", values: { "/notes": [{ name: "a.md", path: "/notes/a.md", isDir: false }] } },
        github_account: null,
        git_status: status,
        git_fetch: status,
        reopen_file: { path: "/notes/a.md", name: "a.md", text: `# 新的標題\n\n${filler}\n\n新的結尾\n`, encoding: "utf-8" },
        git_file_at: `# 舊的標題\n\n${filler}\n\n舊的結尾\n`,
        load_settings: JSON.stringify({ gitCompareLayout: layout }),
      },
    });
    await page.locator("#side-tab-git").click();
    await page.locator("#git-host .git-files li", { hasText: "a.md" }).locator("button").first().click();
    const bar = page.locator("#review-bar");
    await bar.getByText("還有 2 處差異").waitFor();
    const line = () =>
      page.evaluate(() => {
        const sel = window.getSelection();
        const node = sel?.anchorNode;
        return (node?.nodeType === 1 ? node : node?.parentElement)?.closest(".cm-line")?.textContent ?? "";
      });
    await bar.getByRole("button", { name: "下一處差異" }).click();
    const first = await line();
    await bar.getByRole("button", { name: "下一處差異" }).click();
    const second = await line();
    assert.notEqual(first, second, `${layout}：跳到另一處`);
    assert.ok([first, second].some((l) => l.includes("新的結尾")), `${layout}：${first}｜${second}`);
    await bar.getByRole("button", { name: "上一處差異" }).click();
    assert.equal(await line(), first, `${layout}：回到上一處`);
    assert.deepEqual(errors, []);
    await context.close();
  }
});
