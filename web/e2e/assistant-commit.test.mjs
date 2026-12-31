/**
 * 原始碼控制面板的「AI 草擬」（app/assistant-commit.ts）：助理讀勾選的變更，草擬提交說明填進欄位。
 * 助理沒開時按鈕不出現；Azure DevOps 的儲存庫、沒有金鑰、專案沒允許、沒有變更、沒勾選時按鈕變灰並說明原因，
 * 而且不讀也不送任何內容；欄位原本有字時先問；產生中可以取消；變更很多時只送一部分並說明。
 * 用假的原生端（見 helpers.mjs），回覆用 `assistant-run` 事件模擬。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { calls, open } from "./helpers.mjs";

const ROOT = { kind: "folder", path: "/notes", name: "產品筆記" };
const ON = { claudeApiEnabled: true, assistantProjects: ["/notes"], assistantConfirmed: ["/notes"] };
const STATUS = {
  available: true,
  repo: true,
  trusted: true,
  branch: { name: "main", upstream: "origin/main", ahead: 0, behind: 0 },
  changes: [
    { path: "/notes/會議/週會.md", status: "modified" },
    { path: "/notes/待辦.md", status: "modified" },
  ],
  remote: "https://github.com/me/notes.git",
  merging: false,
};
const FILES = [
  { path: "會議/週會.md", oldPath: null, status: "modified", additions: 1, deletions: 1, binary: false },
  { path: "待辦.md", oldPath: null, status: "modified", additions: 1, deletions: 0, binary: false },
];
const PAIRS = {
  "會議/週會.md": { before: "# 週會\n\n王小明報告進度\n", after: "# 週會\n\n李大同報告進度\n", note: null },
  "待辦.md": { before: "- [ ] 買咖啡\n", after: "- [ ] 買咖啡\n- [ ] 訂會議室\n", note: null },
};
const LOG = {
  commits: ["整理十一月的會議記錄", "新增採買清單"].map((summary, i) => ({
    id: String(i).repeat(40),
    parents: [],
    summary,
    author: "王小明",
    email: "ming@example.test",
    time: 1790000000 - i,
    refs: [],
    unpushed: false,
    unpulled: false,
  })),
  more: false,
  head: null,
};
/** 會讀到儲存庫內容、或把內容送出去的指令。 */
const CONTENT = ["git_worktree_changes", "git_file_pair", "git_log", "git_abs_path", "assistant_send", "assistant_count"];

async function openGit({ settings = ON, status = STATUS, viewport, ...extra } = {}) {
  const opened = await open({
    viewport,
    desktop: {
      load_settings: settings ? JSON.stringify(settings) : null,
      startup_target: ROOT,
      list_dir: [[]],
      github_account: { login: "me", id: 1, name: null },
      git_status: status,
      git_fetch: status,
      git_worktree_changes: { files: FILES, truncated: false },
      git_abs_path: { $by: "path", values: Object.fromEntries(FILES.map((f) => [f.path, `/notes/${f.path}`])) },
      git_file_pair: { $by: "path", values: PAIRS },
      git_log: LOG,
      assistant_key_status: true,
      assistant_usage: { month: "2026-12", usd: 0.42, limit: 10 },
      ...extra,
    },
  });
  const { page } = opened;
  await page.locator("#side-tab-git").click();
  await page.waitForSelector("#git-host .git-branch");
  return opened;
}

const named = async (page, ...names) => (await calls(page)).filter((c) => names.includes(c.cmd));
const sends = async (page) => (await named(page, "assistant_send")).map((c) => c.args);
const draftButton = (page) => page.locator("#git-host .git-draft-btn");
const note = (page) => page.locator("#git-host .git-draft-note");
const message = (page) => page.locator("#git-host .git-message");

async function waitSend(page, n = 1) {
  await page.waitForFunction((n) => window.__fake.calls.filter((c) => c.cmd === "assistant_send").length >= n, n);
  return (await sends(page)).at(-1);
}

/** 模擬原生端回覆最近一次送出的要求。 */
async function reply(page, text, id) {
  id ??= (await sends(page)).at(-1).id;
  await page.evaluate(
    ([id, text]) => {
      window.__fake.emit("assistant-run", { kind: "delta", id, text: text.slice(0, 3) });
      window.__fake.emit("assistant-run", { kind: "delta", id, text: text.slice(3) });
      window.__fake.emit("assistant-run", { kind: "done", id, usd: 0.012, monthUsd: 0.43, stop: null });
    },
    [id, text],
  );
}

test("助理沒開（預設）時，「AI 草擬」不出現", async () => {
  const { page, context, errors } = await openGit({ settings: null });
  await message(page).waitFor();
  assert.equal(await page.locator("#git-host .git-draft").count(), 0);
  assert.equal(await page.locator("#git-host button", { hasText: "AI 草擬" }).count(), 0);
  assert.deepEqual(await named(page, ...CONTENT), []);
  assert.deepEqual(errors, []);
  await context.close();
});

test("只讀、只送勾選的檔案的差異；草擬好的說明填進欄位，不會自己提交", async () => {
  const { page, context, errors } = await openGit({ settings: { ...ON, assistantConfirmed: [] } });
  const btn = draftButton(page);
  await btn.waitFor();
  assert.equal(await btn.isDisabled(), false);
  // 按鈕在提交說明欄位和「提交」之間。
  const order = await page.evaluate(() => [...document.querySelector("#git-host").children].map((el) => el.className.split(" ")[0]));
  assert.deepEqual(order.slice(order.indexOf("git-message"), order.indexOf("git-message") + 3), ["git-message", "git-draft", "git-actions"]);
  // 還沒按之前不讀也不送任何內容。
  assert.deepEqual(await named(page, ...CONTENT), []);

  await page.locator('.git-file-check[data-path="/notes/待辦.md"]').uncheck();
  await draftButton(page).click();
  // 第一次在這個專案送出：先說明要送什麼。
  const confirm = page.locator("dialog.choice[open]");
  await confirm.waitFor();
  assert.match(await confirm.textContent(), /Anthropic/);
  assert.match(await confirm.textContent(), /要提交的 1 個檔案的變更，和最近 2 則提交說明/);
  assert.deepEqual(await sends(page), []);
  await confirm.getByRole("button", { name: "送出" }).click();

  const { id, request } = await waitSend(page);
  assert.ok(id > 1_000_000, String(id));
  assert.equal(request.model, "claude-sonnet-5-5");
  assert.equal(request.messages.length, 1);
  const content = request.messages[0].content;
  assert.match(content, /<recent-commits>\n- 整理十一月的會議記錄\n- 新增採買清單\n<\/recent-commits>/);
  assert.match(content, /<changes>\nM 會議\/週會\.md \(\+1 -1\)\n<\/changes>/);
  assert.match(content, /<diff>\n--- 會議\/週會\.md\n\+\+\+ 會議\/週會\.md\n@@ -1,3 \+1,3 @@\n # 週會\n \n-王小明報告進度\n\+李大同報告進度\n<\/diff>/);
  // 沒勾的檔案：內容沒有讀，也沒有送。
  assert.doesNotMatch(content, /待辦|訂會議室/);
  assert.deepEqual((await named(page, "git_file_pair")).map((c) => c.args.path), ["會議/週會.md"]);
  assert.match(request.system, /50 個字以內/);
  assert.ok(!request.webSearch && !request.webFetch?.length && !request.deep);
  const saved = (await named(page, "save_settings")).map((c) => JSON.parse(c.args.json));
  assert.deepEqual(saved.at(-1).assistantConfirmed, ["/notes"]);

  // 產生中：看得出來在進行，按鈕換成「取消」。
  assert.match(await note(page).textContent(), /AI 草擬中/);
  assert.equal((await draftButton(page).textContent()).trim(), "取消");
  assert.equal(await message(page).inputValue(), "");

  await reply(page, "```\n週會改由李大同報告\n\n- 更新報告人  \n```");
  await page.waitForFunction(() => document.querySelector("#git-host .git-message").value !== "");
  assert.equal(await message(page).inputValue(), "週會改由李大同報告\n\n- 更新報告人");
  assert.match(await note(page).textContent(), /已草擬，請看過再提交。看了 1 個檔案，約 US\$0\.01/);
  assert.equal((await draftButton(page).textContent()).trim(), "AI 草擬");
  // 欄位原本是空的：沒有「復原」。
  assert.equal(await page.locator("#git-host .git-draft-action").isHidden(), true);
  // 助理不會自己提交。
  assert.deepEqual(await named(page, "git_commit", "git_push"), []);
  assert.deepEqual(errors, []);
  await context.close();
});

test("欄位原本有字：先問；取消就不送；接在後面可以復原；失敗時原本的字不變", async () => {
  const { page, context, errors } = await openGit();
  await draftButton(page).waitFor();
  await message(page).fill("我自己寫的說明");

  // 取消：什麼都不讀、不送。
  await draftButton(page).click();
  const ask = page.locator("dialog.choice[open]");
  await ask.waitFor();
  assert.match(await ask.textContent(), /提交說明欄位裡已經有字/);
  await ask.getByRole("button", { name: "取消" }).click();
  await page.waitForTimeout(150);
  assert.deepEqual(await named(page, ...CONTENT), []);
  assert.equal(await message(page).inputValue(), "我自己寫的說明");

  // 接在後面；按「復原」拿回原本的字。
  await draftButton(page).click();
  await ask.getByRole("button", { name: "接在後面" }).click();
  await waitSend(page);
  // 兩個檔案都勾著：都送。
  assert.match((await sends(page)).at(-1).request.messages[0].content, /週會\.md[\s\S]*待辦\.md[\s\S]*\+- \[ \] 訂會議室/);
  await reply(page, "更新週會與待辦");
  await page.waitForFunction(() => document.querySelector("#git-host .git-message").value.includes("更新週會"));
  assert.equal(await message(page).inputValue(), "我自己寫的說明\n\n更新週會與待辦");
  const undo = page.locator("#git-host .git-draft-action", { hasText: "復原" });
  await undo.click();
  assert.equal(await message(page).inputValue(), "我自己寫的說明");
  assert.match(await note(page).textContent(), /已復原/);

  // 取代，但原生端回報失敗（例如到了每月上限）：說明原因，原本的字不變。
  await draftButton(page).click();
  await ask.getByRole("button", { name: "取代" }).click();
  const { id } = await waitSend(page, 2);
  await page.evaluate((id) => {
    window.__fake.emit("assistant-run", { kind: "delta", id, text: "寫到一半" });
    window.__fake.emit("assistant-run", { kind: "error", id, message: "和 Claude API 的連線中斷了" });
  }, id);
  await page.waitForSelector("#git-host .git-draft-note.error");
  assert.match(await note(page).textContent(), /和 Claude API 的連線中斷了/);
  assert.equal(await message(page).inputValue(), "我自己寫的說明");
  assert.equal(await draftButton(page).isDisabled(), false);
  assert.deepEqual(errors, []);
  await context.close();
});

test("原生端拒絕送出（例如這個月到了上限）：顯示原因，欄位不變", async () => {
  const { page, context, errors } = await openGit({ assistant_send: { $error: "這個月已經用了 US$10.00，到達上限 US$10.00；可以在設定調高上限" } });
  await draftButton(page).waitFor();
  await message(page).fill("原本的字");
  await draftButton(page).click();
  await page.locator("dialog.choice[open]").getByRole("button", { name: "取代" }).click();
  await page.waitForSelector("#git-host .git-draft-note.error");
  assert.match(await note(page).textContent(), /到達上限/);
  assert.equal(await message(page).inputValue(), "原本的字");
  assert.deepEqual(errors, []);
  await context.close();
});

test("產生中可以取消：通知原生端停止，之後才到的回答不會填進欄位", async () => {
  const { page, context, errors } = await openGit();
  await draftButton(page).waitFor();
  await draftButton(page).click();
  const { id } = await waitSend(page);
  const cancel = page.locator("#git-host .git-draft-btn", { hasText: "取消" });
  await cancel.waitFor();
  await page.evaluate((id) => window.__fake.emit("assistant-run", { kind: "delta", id, text: "寫到一半" }), id);
  await cancel.click();
  assert.deepEqual((await named(page, "assistant_cancel")).map((c) => c.args), [{ id }]);
  assert.match(await note(page).textContent(), /已取消/);
  assert.equal((await draftButton(page).textContent()).trim(), "AI 草擬");
  await reply(page, "太晚到的回答", id);
  await page.waitForTimeout(150);
  assert.equal(await message(page).inputValue(), "");
  assert.deepEqual(errors, []);
  await context.close();
});

test("還在讀變更的時候取消：什麼都不送", async () => {
  const { page, context, errors } = await openGit({ git_worktree_changes: { $delay: 600, value: { files: FILES, truncated: false } } });
  await draftButton(page).waitFor();
  await draftButton(page).click();
  await page.locator("#git-host .git-draft-note", { hasText: "正在讀取變更" }).waitFor();
  await page.locator("#git-host .git-draft-btn", { hasText: "取消" }).click();
  await page.waitForTimeout(900);
  assert.deepEqual(await sends(page), []);
  assert.deepEqual(await named(page, "git_file_pair"), []);
  assert.match(await note(page).textContent(), /已取消/);
  assert.deepEqual(errors, []);
  await context.close();
});

for (const remote of ["https://dev.azure.com/contoso/產品/_git/notes", "https://ado.test/tfs/DefaultCollection/產品/_git/notes"]) {
  test(`Azure DevOps 的儲存庫（${new URL(remote).host}）：按鈕變灰並說明原因，不讀也不送任何內容`, async () => {
    const { page, context, errors } = await openGit({ status: { ...STATUS, remote } });
    const btn = draftButton(page);
    await btn.waitFor();
    assert.equal(await btn.isDisabled(), true);
    assert.match(await note(page).textContent(), /這是 Azure DevOps 的儲存庫，內容不會送給 Claude API/);
    assert.match(await btn.getAttribute("title"), /Azure DevOps/);
    // 硬按（繞過停用）、從指令面板執行，都一樣什麼也不做。
    await btn.evaluate((el) => {
      el.disabled = false;
      el.click();
    });
    await page.keyboard.press("Control+Shift+P");
    const input = page.locator("dialog[open] input").first();
    await input.fill("用 AI 草擬提交說明");
    assert.match(await page.locator("dialog[open]").textContent(), /Git：用 AI 草擬提交說明/);
    await page.keyboard.press("Enter");
    await page.waitForTimeout(300);
    assert.deepEqual(await named(page, ...CONTENT), []);
    assert.equal(await page.locator("dialog[open]").count(), 0);
    assert.equal(await draftButton(page).isDisabled(), true);
    assert.match(await note(page).textContent(), /Azure DevOps/);
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test("變更很多：只送檔案清單與各檔案開頭的一部分差異，並在畫面上說明；lock 檔與二進位檔只送檔名", async () => {
  const big = Array.from({ length: 12 }, (_, i) => ({ path: `章節/第${i + 1}章.md`, oldPath: null, status: "added", additions: 800, deletions: 0, binary: false }));
  const files = [
    ...big,
    { path: "package-lock.json", oldPath: null, status: "modified", additions: 4000, deletions: 3000, binary: false },
    { path: "圖/封面.png", oldPath: null, status: "added", additions: 0, deletions: 0, binary: true },
  ];
  const body = Array.from({ length: 800 }, (_, i) => `這是第 ${i + 1} 行，內容寫得比較長一點，用來把差異撐大。`).join("\n");
  const { page, context, errors } = await openGit({
    status: { ...STATUS, changes: files.map((f) => ({ path: `/notes/${f.path}`, status: f.status === "added" ? "untracked" : "modified" })) },
    git_worktree_changes: { files, truncated: false },
    git_abs_path: { $by: "path", values: { [files[0].path]: `/notes/${files[0].path}` } },
    git_file_pair: { $by: "path", values: Object.fromEntries(big.map((f) => [f.path, { before: null, after: body, note: null }])) },
  });
  await draftButton(page).waitFor();
  await draftButton(page).click();
  const { request } = await waitSend(page);
  const content = request.messages[0].content;
  // 大小有上限（每個檔案的全文約 2.5 萬字，12 個檔案約 30 萬字）。
  assert.ok(content.length < 30_000, String(content.length));
  assert.match(content, /<diff truncated="true">/);
  for (const f of files) assert.ok(content.includes(f.path), f.path);
  assert.match(content, /M package-lock\.json \(\+4000 -3000\) \[lock file, content not included\]/);
  assert.match(content, /A 圖\/封面\.png \[binary, content not included\]/);
  assert.match(content, /\+這是第 1 行/);
  assert.doesNotMatch(content, /這是第 800 行/);
  // lock 檔與二進位檔的內容連讀都不讀。
  const read = (await named(page, "git_file_pair")).map((c) => c.args.path);
  assert.equal(read.length, 12);
  assert.ok(!read.includes("package-lock.json") && !read.includes("圖/封面.png"));

  await reply(page, "新增十二章的初稿");
  await page.waitForFunction(() => document.querySelector("#git-host .git-message").value !== "");
  assert.match(await note(page).textContent(), /變更很多，只看了一部分/);
  assert.deepEqual(errors, []);
  await context.close();
});

test("不能用的情況都有說明：沒有金鑰、專案沒允許（可以直接允許）、沒有變更、沒有勾選", async () => {
  {
    const { page, context, errors } = await openGit({ assistant_key_status: false });
    await page.locator("#git-host .git-draft-note", { hasText: "還沒有輸入 Claude API 金鑰" }).waitFor();
    assert.equal(await draftButton(page).isDisabled(), true);
    assert.equal(await page.locator("#git-host .git-draft-action", { hasText: "打開設定" }).isVisible(), true);
    assert.deepEqual(await named(page, ...CONTENT), []);
    assert.deepEqual(errors, []);
    await context.close();
  }
  {
    const { page, context, errors } = await openGit({ settings: { claudeApiEnabled: true } });
    await page.locator("#git-host .git-draft-note", { hasText: "「產品筆記」還沒允許使用 AI" }).waitFor();
    assert.equal(await draftButton(page).isDisabled(), true);
    await page.locator("#git-host .git-draft-action", { hasText: "允許這個專案使用 AI" }).click();
    await page.waitForFunction(() => !document.querySelector("#git-host .git-draft-btn").disabled);
    assert.equal(await note(page).isHidden(), true);
    assert.deepEqual(await named(page, ...CONTENT), []);
    assert.deepEqual(errors, []);
    await context.close();
  }
  {
    const { page, context, errors } = await openGit({ status: { ...STATUS, changes: [] } });
    await page.locator("#git-host .git-draft-note", { hasText: "沒有變更可以草擬" }).waitFor();
    assert.equal(await draftButton(page).isDisabled(), true);
    assert.deepEqual(errors, []);
    await context.close();
  }
  {
    const { page, context, errors } = await openGit();
    await draftButton(page).waitFor();
    await page.locator(".git-changes-head .git-file-check").uncheck();
    await page.locator("#git-host .git-draft-note", { hasText: "先勾選要提交的檔案" }).waitFor();
    assert.equal(await draftButton(page).isDisabled(), true);
    await page.locator('.git-file-check[data-path="/notes/待辦.md"]').check();
    await page.waitForFunction(() => !document.querySelector("#git-host .git-draft-btn").disabled);
    assert.deepEqual(await named(page, ...CONTENT), []);
    assert.deepEqual(errors, []);
    await context.close();
  }
});

test("窄的側邊欄、很長的說明：按鈕看得到，欄位和「提交」沒有被擠壞，內容不超出面板", async () => {
  const long = "無法連線到 Claude API（" + "https://api.anthropic.test/v1/messages?".repeat(12) + "）";
  const { page, context, errors } = await openGit({ viewport: { width: 700, height: 520 }, assistant_send: { $error: long } });
  await draftButton(page).waitFor();
  const widths = () =>
    page.evaluate(() => {
      const box = (sel) => document.querySelector(sel).getBoundingClientRect();
      const host = box("#git-host");
      return {
        host: [Math.round(host.left), Math.round(host.right)],
        message: Math.round(box("#git-host .git-message").width),
        actions: Math.round(box("#git-host .git-actions").width),
        draftRight: Math.round(box("#git-host .git-draft").right),
        button: box("#git-host .git-draft-btn").width,
        buttonWraps: document.querySelector("#git-host .git-draft-btn").getBoundingClientRect().height > 34,
        overflow: document.querySelector("#git-host").scrollWidth > document.querySelector("#git-host").clientWidth,
        noteHeight: document.querySelector("#git-host .git-draft-note")?.getBoundingClientRect().height ?? 0,
      };
    });
  const before = await widths();
  await draftButton(page).click();
  await page.waitForSelector("#git-host .git-draft-note.error");
  const after = await widths();
  assert.equal(after.message, before.message);
  assert.equal(after.actions, before.actions);
  assert.equal(after.overflow, false);
  assert.ok(after.draftRight <= after.host[1], JSON.stringify(after));
  assert.ok(after.button > 60 && !after.buttonWraps, JSON.stringify(after));
  // 很長的說明最多幾行，完整的內容在滑鼠提示裡。
  assert.ok(after.noteHeight > 0 && after.noteHeight < 90, JSON.stringify(after));
  assert.equal(await note(page).getAttribute("title"), long);
  assert.deepEqual(errors, []);
  await context.close();
});

test("地端模型：Azure DevOps 的儲存庫允許讀就能草擬（不用 Claude 的金鑰）；還沒允許時說明並可以打開設定", async () => {
  const ADO = { ...STATUS, remote: "https://ado.test/tfs/DefaultCollection/產品/_git/notes" };
  const LOCAL = { localModelEnabled: true, localModelUrl: "http://llm.test:8000/v1", localModelName: "gemma", assistantProjects: [ROOT.path], assistantConfirmed: [ROOT.path] };
  // 還沒允許讀 Azure DevOps：變灰，說明原因，不讀也不送。
  {
    const { page, context, errors } = await openGit({ settings: LOCAL, status: ADO, assistant_key_status: false });
    const btn = draftButton(page);
    await btn.waitFor();
    assert.equal(await btn.isDisabled(), true);
    assert.match(await note(page).textContent(), /地端模型還沒允許讀 Azure DevOps 的內容/);
    assert.equal(await page.locator("#git-host .git-draft-action").textContent(), "打開設定");
    assert.deepEqual(await named(page, ...CONTENT, "local_model_send"), []);
    assert.deepEqual(errors, []);
    await context.close();
  }
  // 允許了：可以按，送到地端模型，不送給 Claude。
  {
    const { page, context, errors } = await openGit({ settings: { ...LOCAL, localModelAdo: true }, status: ADO, assistant_key_status: false });
    const btn = draftButton(page);
    await btn.waitFor();
    await page.waitForFunction(() => !document.querySelector("#git-host .git-draft-btn").disabled);
    await btn.click();
    await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "local_model_send"));
    const sent = (await named(page, "local_model_send")).at(-1).args;
    assert.match(JSON.stringify(sent), /李大同報告進度/);
    assert.deepEqual(await named(page, "assistant_send"), []);
    await page.evaluate((id) => {
      window.__fake.emit("assistant-run", { kind: "delta", id, text: "更新週會記錄" });
      window.__fake.emit("assistant-run", { kind: "done", id, usd: 0, monthUsd: 0, stop: null });
    }, sent.id);
    await page.waitForFunction(() => document.querySelector("#git-host .git-message").value === "更新週會記錄");
    assert.deepEqual(errors, []);
    await context.close();
  }
});
