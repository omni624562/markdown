/**
 * 「重新命名專案…」（ui/project-rename.ts）：改專案的顯示名稱；勾選「同時把資料夾改名」時連磁碟上的資料夾一起改，
 * 目前開著的專案先關閉、改好再用新路徑開回來。入口在「☰」→「專案」、專案總覽的卡片與指令面板。
 * 用假的原生端（見 helpers.mjs）。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { calls, open } from "./helpers.mjs";

const ROOT = "C:\\Users\\me\\Documents\\產品筆記";
const MOVED = "C:\\Users\\me\\Documents\\工作筆記";
const project = { path: ROOT, label: "產品筆記", name: null, color: "blue", group: "公司", pinned: true, lastOpened: 0, comet: false };
const desktop = {
  projects_list: [[project]],
  reopen_folder: { path: ROOT, name: "產品筆記" },
  list_dir: [[]],
  project_update: project,
  project_rename_folder: { ...project, path: MOVED, label: "工作筆記" },
};

async function openProject(page) {
  await page.locator(".empty-state .start-recent-item", { hasText: "產品筆記" }).click();
  await page.waitForFunction(() => document.querySelector("#folder-name").textContent === "產品筆記");
}

async function renameDialog(page) {
  await page.evaluate(() => document.querySelector("#main-menu").click());
  const menu = page.locator("#main-menu-popover");
  await menu.locator(":scope > button", { hasText: "專案" }).click();
  const sub = menu.locator(":scope > .submenu:popover-open");
  await sub.locator(":scope > button", { hasText: "重新命名專案…" }).click();
  const dialog = page.locator("dialog.project-rename[open]");
  await dialog.waitFor();
  return dialog;
}
const of = async (page, cmd) => (await calls(page)).filter((c) => c.cmd === cmd).map((c) => c.args);

test("重新命名專案：只改顯示名稱，資料夾不動，顏色、群組、釘選保留", async () => {
  const { page, context, errors } = await open({ desktop });
  await openProject(page);
  const dialog = await renameDialog(page);
  const name = dialog.locator("input[name=name]");
  assert.equal(await name.inputValue(), "產品筆記");
  const submit = dialog.getByRole("button", { name: "重新命名" });
  assert.equal(await submit.isDisabled(), true, "名稱沒變不能送出");
  await name.fill("工作筆記");
  assert.match(await dialog.locator(".pr-note").textContent(), /只改 oMarker 裡顯示的名稱/);
  await submit.click();
  await dialog.waitFor({ state: "detached" });
  assert.deepEqual(await of(page, "project_update"), [{ path: ROOT, change: { name: "工作筆記", color: "blue", group: "公司", pinned: true } }]);
  assert.deepEqual(await of(page, "project_rename_folder"), []);
  assert.deepEqual(errors, []);
  await context.close();
});

test("重新命名專案：勾選「同時把資料夾改名」，先關閉專案、改名、再用新路徑開回來，記住的分頁跟著搬", async () => {
  const { page, context, errors } = await open({ desktop });
  await openProject(page);
  const dialog = await renameDialog(page);
  await dialog.locator("input[name=name]").fill("工作筆記");
  await dialog.locator("input[name=folder]").check();
  const note = await dialog.locator(".pr-note").textContent();
  assert.ok(note.includes("工作筆記") && note.includes("會先關閉"), note);
  const before = (await of(page, "reopen_folder")).length;
  await dialog.getByRole("button", { name: "重新命名" }).click();
  await dialog.waitFor({ state: "detached" });
  assert.deepEqual(await of(page, "project_rename_folder"), [{ path: ROOT, name: "工作筆記" }]);
  // 資料夾就叫這個名稱了：不另外記顯示名稱。
  assert.deepEqual(await of(page, "project_update"), [{ path: MOVED, change: { name: null, color: "blue", group: "公司", pinned: true } }]);
  const reopened = (await of(page, "reopen_folder")).slice(before);
  assert.deepEqual(reopened, [{ path: MOVED }]);
  // 順序：先關閉（close_folder）才改名。
  const order = (await calls(page)).map((c) => c.cmd).filter((c) => c === "close_folder" || c === "project_rename_folder");
  assert.deepEqual(order.slice(-2), ["close_folder", "project_rename_folder"]);
  assert.deepEqual(errors, []);
  await context.close();
});

test("重新命名專案：資料夾改名失敗時顯示原因，並把原本的專案開回來", async () => {
  const { page, context, errors } = await open({ desktop: { ...desktop, project_rename_folder: { $error: "「工作筆記」已經存在" } } });
  await openProject(page);
  const dialog = await renameDialog(page);
  await dialog.locator("input[name=name]").fill("工作筆記");
  await dialog.locator("input[name=folder]").check();
  const before = (await of(page, "reopen_folder")).length;
  await dialog.getByRole("button", { name: "重新命名" }).click();
  await dialog.locator(".dav-error", { hasText: "已經存在" }).waitFor();
  await page.waitForFunction((n) => window.__fake.calls.filter((c) => c.cmd === "reopen_folder").length > n, before);
  assert.deepEqual((await of(page, "reopen_folder")).slice(before), [{ path: ROOT }]);
  assert.deepEqual(await of(page, "project_update"), []);
  assert.deepEqual(errors.filter((e) => !e.includes("已經存在")), []);
  await context.close();
});
