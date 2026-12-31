/**
 * 原始碼控制的排除名單（app/git-exclude.ts）：檔案的「⋯」可以「不要追蹤（只有這台電腦）」「加到 .gitignore…」；
 * 「變更」旁的「⋯」一次排除沒有勾選的新檔案（先確認、選範圍），並管理排除名單。
 * 用假的原生端（見 helpers.mjs）。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { calls, open } from "./helpers.mjs";

const R = "/notes";
const rels = ["docs/規格.md", ".tools/settings.json", ".tools/agent.json", "memo/個人筆記.md", "memo/會議紀錄.md", "tmp/輸出.log", "AGENTS.md"];
const changes = rels.map((r, i) => ({ path: `${R}/${r}`, status: i === 0 ? "modified" : "untracked" }));
const STATUS = { available: true, repo: true, trusted: true, branch: { name: "main", upstream: "origin/main", ahead: 0, behind: 0 }, changes, remote: "https://ado.test/tfs/產品/_git/app", merging: false };

async function openGit(extra = {}) {
  const opened = await open({
    desktop: { startup_target: { kind: "folder", path: R, name: "產品" }, list_dir: { $by: "path", values: { [R]: [] } }, git_status: STATUS, git_fetch: STATUS, git_exclude: 1, ...extra },
  });
  await opened.page.locator("#side-tab-git").click();
  await opened.page.waitForSelector("#git-host .git-files li");
  return opened;
}
const row = (page, name) => page.locator("#git-host .git-files li", { hasText: name });
const menuItems = (page, id) => page.locator(`#${id}-popover button`);
const last = async (page, cmd) => (await calls(page)).filter((c) => c.cmd === cmd).at(-1)?.args;

test("排除沒有勾選的檔案：先列出來確認，整個資料夾合併成一項，預設只有這台電腦；已追蹤的略過", async () => {
  const { page, context, errors } = await openGit();
  for (const name of ["規格.md", "settings.json", "agent.json", "個人筆記.md", "輸出.log"]) await row(page, name).locator(".git-file-check").uncheck();
  await page.locator("#git-host .git-changes-more").click();
  assert.deepEqual(await menuItems(page, "git-changes-menu").allTextContents(), ["排除沒有勾選的檔案（4）…", "管理排除名單…"]);
  await menuItems(page, "git-changes-menu").first().click();
  const dialog = page.locator("dialog.exclude-dialog[open]");
  await dialog.waitFor();
  assert.equal(await dialog.locator("h2").textContent(), "排除 4 個檔案");
  assert.deepEqual(await dialog.locator(".exclude-list li").allTextContents(), [".tools/（整個資料夾，2 個檔案）", "memo/個人筆記.md", "tmp/（整個資料夾，1 個檔案）"]);
  assert.match(await dialog.locator(".exclude-skipped").textContent(), /另外 1 個是 Git 已經在追蹤的檔案/);
  assert.equal(await dialog.locator("input:checked").getAttribute("value"), "local");
  // 取消：什麼都不寫。
  await dialog.getByRole("button", { name: "取消" }).click();
  assert.equal(await last(page, "git_exclude"), undefined);

  await page.locator("#git-host .git-changes-more").click();
  await menuItems(page, "git-changes-menu").first().click();
  await dialog.getByRole("button", { name: "排除", exact: true }).click();
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "git_exclude"));
  assert.deepEqual(await last(page, "git_exclude"), {
    entries: [
      { path: `${R}/.tools`, kind: "dir" },
      { path: `${R}/memo/個人筆記.md`, kind: "file" },
      { path: `${R}/tmp`, kind: "dir" },
    ],
    shared: false,
  });
  await page.locator(".toast", { hasText: "已排除 3 個項目（只有這台電腦）" }).waitFor();
  assert.deepEqual(errors, []);
  await context.close();
});

test("排除沒有勾選的檔案：選「整個團隊」寫進 .gitignore；什麼都沒取消勾選時提示怎麼做", async () => {
  const { page, context, errors } = await openGit();
  await page.locator("#git-host .git-changes-more").click();
  assert.equal(await menuItems(page, "git-changes-menu").first().textContent(), "排除沒有勾選的檔案…");
  await menuItems(page, "git-changes-menu").first().click();
  await page.locator(".toast", { hasText: "先把不要提交的新檔案取消勾選，再排除。" }).waitFor();

  await row(page, "AGENTS.md").locator(".git-file-check").uncheck();
  await page.locator("#git-host .git-changes-more").click();
  await menuItems(page, "git-changes-menu").first().click();
  const dialog = page.locator("dialog.exclude-dialog[open]");
  await dialog.getByText("整個團隊").click();
  await dialog.getByRole("button", { name: "排除", exact: true }).click();
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "git_exclude"));
  assert.deepEqual(await last(page, "git_exclude"), { entries: [{ path: `${R}/AGENTS.md`, kind: "file" }], shared: true });
  assert.deepEqual(errors, []);
  await context.close();
});

test("檔案的「⋯」：新檔案可以「不要追蹤」或「加到 .gitignore…」（選檔案、資料夾或同類型）；改過的檔案沒有這兩項", async () => {
  const { page, context, errors } = await openGit();
  await row(page, "規格.md").hover();
  await row(page, "規格.md").locator(".git-file-more").click();
  let items = await menuItems(page, "file-menu").allTextContents();
  assert.ok(!items.includes("不要追蹤（只有這台電腦）") && !items.includes("加到 .gitignore…"), items.join());
  await page.keyboard.press("Escape");

  await row(page, "個人筆記.md").hover();
  await row(page, "個人筆記.md").locator(".git-file-more").click();
  items = await menuItems(page, "file-menu").allTextContents();
  assert.deepEqual(items.slice(-3), ["不要追蹤（只有這台電腦）", "加到 .gitignore…", "移到資源回收筒…"]);
  await menuItems(page, "file-menu").filter({ hasText: "不要追蹤" }).click();
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "git_exclude"));
  assert.deepEqual(await last(page, "git_exclude"), { entries: [{ path: `${R}/memo/個人筆記.md`, kind: "file" }], shared: false });

  // 右鍵是同一份選單。
  await row(page, "輸出.log").click({ button: "right" });
  await menuItems(page, "file-menu").filter({ hasText: "加到 .gitignore…" }).click();
  const dialog = page.locator("dialog.choice[open]");
  assert.deepEqual(await dialog.locator(".choice-actions button").allTextContents(), ["這個檔案", "資料夾 tmp/", "所有 *.log 檔案", "取消"]);
  await dialog.getByRole("button", { name: "所有 *.log 檔案" }).click();
  await page.waitForFunction(() => window.__fake.calls.filter((c) => c.cmd === "git_exclude").length === 2);
  assert.deepEqual(await last(page, "git_exclude"), { entries: [{ path: `${R}/tmp/輸出.log`, kind: "ext" }], shared: true });
  assert.deepEqual(errors, []);
  await context.close();
});

test("管理排除名單：列出這台電腦排除的項目，移除後重新讀取；指令面板也打得開", async () => {
  const { page, context, errors } = await openGit({
    git_excluded: [
      { local: ["/.tools/", "/memo/個人筆記.md"], shared: 12, gitignore: `${R}/.gitignore` },
      { local: ["/memo/個人筆記.md"], shared: 12, gitignore: `${R}/.gitignore` },
    ],
  });
  await page.locator("#git-host .git-changes-more").click();
  await menuItems(page, "git-changes-menu").nth(1).click();
  const dialog = page.locator("dialog.exclude-dialog[open]");
  await dialog.waitFor();
  assert.deepEqual(await dialog.locator(".exclude-rules li span").allTextContents(), ["/.tools/", "/memo/個人筆記.md"]);
  assert.match(await dialog.locator(".exclude-shared").textContent(), /12 條規則/);
  await dialog.getByRole("button", { name: "移除 /.tools/" }).click();
  await page.waitForFunction(() => document.querySelectorAll("dialog.exclude-dialog .exclude-rules li").length === 1);
  assert.deepEqual(await last(page, "git_exclude_remove"), { rule: "/.tools/" });
  await dialog.getByRole("button", { name: "關閉" }).click();
  await dialog.waitFor({ state: "detached" });

  await page.keyboard.press("Control+Shift+P");
  await page.keyboard.insertText("管理排除名單");
  await page.keyboard.press("Enter");
  await dialog.waitFor();
  assert.deepEqual(errors, []);
  await context.close();
});
