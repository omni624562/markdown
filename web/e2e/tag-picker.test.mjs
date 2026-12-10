/**
 * 標籤的建議清單（app/tag-picker.ts）：建立工作項目、工作項目的「＋ 標籤」都列出專案已經有的標籤，打字時篩選；
 * 點一下或方向鍵＋Enter 選；Esc 先關清單；清單留在視窗內。用假的原生端（見 helpers.mjs）。
 * 先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { calls, open } from "./helpers.mjs";

const TAGS = ["Accessibility", "UAT", "前端", "前端效能", "後端", "登入"];
const ACCOUNT = { url: "https://ado.test/c", name: "王小明" };

const inViewport = (page, selector) =>
  page.evaluate((sel) => {
    const r = document.querySelector(sel).getBoundingClientRect();
    return (
      r.top >= 0 &&
      r.left >= 0 &&
      r.bottom <= innerHeight &&
      r.right <= innerWidth
    );
  }, selector);
const shown = (page) =>
  page.locator(".tag-suggest:not([hidden]) li[role=option]").allTextContents();

test("建立工作項目：標籤從清單挑（篩選、方向鍵、點選），Esc 只關清單", async () => {
  const { page, context, errors } = await open({
    desktop: {
      ado_account: ACCOUNT,
      ado_work_items: [[]],
      ado_work_item_filters: { projects: ["產品"], kinds: ["Bug"] },
      ado_project_members: [[]],
      ado_teams: [[]],
      ado_work_item_scope: { areas: ["產品"], people: [] },
      ado_work_item_type_fields: {
        priority: true,
        estimate: false,
        activity: null,
      },
      ado_project_tags: [TAGS],
      ado_work_item_create: {
        id: 77,
        kind: "Bug",
        title: "登入頁跑版",
        state: "New",
        webUrl: "https://ado.test/c/產品/_workitems/edit/77",
      },
      ado_work_item: null,
    },
  });
  await page.keyboard.press("Control+Shift+P");
  await page.locator("dialog[open] input").first().fill("建立工作項目");
  await page.keyboard.press("Enter");
  const dialog = page.locator("dialog.wi-create[open]");
  await dialog.waitFor();
  await page.waitForFunction(
    () =>
      document.querySelector("dialog.wi-create[open] select")?.value === "產品",
  );
  await dialog
    .locator("label.pdf-field", { hasText: "標題" })
    .locator("input")
    .fill("登入頁跑版");
  const tags = dialog
    .locator("label.pdf-field", { hasText: "標籤" })
    .locator("input");
  await tags.click();
  await page.locator(".tag-suggest:not([hidden])").waitFor();
  assert.deepEqual(await shown(page), TAGS, "一點進去就列出專案的標籤");
  assert.equal(await inViewport(page, ".tag-suggest"), true);

  await tags.pressSequentially("前");
  await page.waitForFunction(
    () =>
      document.querySelectorAll(".tag-suggest li[role=option]").length === 2,
  );
  assert.deepEqual(await shown(page), ["前端", "前端效能"]);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  assert.equal(await tags.inputValue(), "前端, ");
  assert.equal(await dialog.isVisible(), true, "Enter 是選標籤，不是送出");
  // 選過的不再列；點一下選。
  await page.waitForFunction(
    () =>
      document.querySelectorAll(".tag-suggest li[role=option]").length === 5,
  );
  await page.locator(".tag-suggest li", { hasText: "UAT" }).click();
  assert.equal(await tags.inputValue(), "前端, UAT, ");
  // 打新的標籤：清單沒有符合的就收起來，照樣可以送出。
  await tags.pressSequentially("手機");
  await page.waitForFunction(
    () => document.querySelector(".tag-suggest")?.hidden === true,
  );
  await tags.pressSequentially(", 登");
  await page.locator(".tag-suggest:not([hidden])").waitFor();
  await page.keyboard.press("Escape");
  assert.equal(await page.locator(".tag-suggest").isHidden(), true);
  assert.equal(await dialog.isVisible(), true, "Esc 先關清單，不關對話框");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() =>
    window.__fake.calls.some((c) => c.cmd === "ado_work_item_create"),
  );
  const made = (await calls(page)).find((c) => c.cmd === "ado_work_item_create")
    .args.item;
  assert.deepEqual(made.tags, ["前端", "UAT", "手機", "登"]);
  assert.deepEqual(errors, []);
  await context.close();
});

const DETAIL = {
  id: 42,
  title: "上線準備",
  state: "New",
  kind: "User Story",
  project: "產品",
  assignedTo: "王小明",
  changed: "2026-11-19T00:00:00Z",
  priority: 2,
  webUrl: "https://ado.test/c/產品/_workitems/edit/42",
  createdBy: "李大同",
  area: "產品",
  iteration: "產品\\Sprint 104",
  tags: ["UAT"],
  description: null,
  details: null,
  rev: 3,
  relations: [],
  attachments: [],
  comments: [],
};

test("工作項目的「＋ 標籤」：列出專案的標籤（已經有的不列），選了就加上；很矮的視窗清單也在視窗內", async () => {
  const { page, context, errors } = await open({
    viewport: { width: 900, height: 420 },
    desktop: {
      ado_account: ACCOUNT,
      ado_work_items: [[DETAIL]],
      ado_work_item: DETAIL,
      ado_work_item_update: null,
      ado_project_tags: [TAGS],
    },
  });
  await page.keyboard.press("Control+P");
  await page.locator("dialog[open] input").first().fill("#42");
  await page.locator("dialog[open] [role=option]").first().waitFor();
  await page.keyboard.press("Enter");
  await page.waitForSelector(".ado-hero");
  await page.locator(".ado-tag-add").click();
  await page.locator(".tag-suggest:not([hidden])").waitFor();
  assert.deepEqual(
    await shown(page),
    TAGS.filter((x) => x !== "UAT"),
    "工作項目上已經有的 UAT 不列",
  );
  assert.equal(await inViewport(page, ".tag-suggest"), true);
  await page.locator(".ado-tag-input").pressSequentially("後");
  await page.waitForFunction(
    () =>
      document.querySelectorAll(".tag-suggest li[role=option]").length === 1,
  );
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter"); // 選標籤
  await page.keyboard.press("Enter"); // 加上
  await page.waitForFunction(() =>
    window.__fake.calls.some((c) => c.cmd === "ado_work_item_update"),
  );
  const change = (await calls(page)).find(
    (c) => c.cmd === "ado_work_item_update",
  ).args.change;
  assert.deepEqual(change.tags, ["UAT", "後端"]);
  assert.deepEqual(errors, []);
  await context.close();
});

for (const [server, expected, label] of [
  [TAGS, TAGS, "伺服器讀得到標籤：以伺服器為準，伺服器上已經沒有的不列"],
  [[], ["舊版相容"], "伺服器沒有標籤的 API：列這台電腦記住的"],
]) {
  test(`建立工作項目的標籤清單：${label}`, async () => {
    const { page, context, errors } = await open({
      desktop: {
        ado_account: ACCOUNT,
        ado_work_items: [[]],
        ado_work_item_filters: { projects: ["產品"], kinds: ["Bug"] },
        ado_project_members: [[]],
        ado_teams: [[]],
        ado_work_item_scope: { areas: ["產品"], people: [] },
        ado_work_item_type_fields: {
          priority: true,
          estimate: false,
          activity: null,
        },
        ado_project_tags: [server],
        ado_work_item: null,
      },
    });
    await page.evaluate(() =>
      localStorage.setItem(
        "md-editor:ado-tags",
        JSON.stringify({ "https://ado.test/c|產品": ["舊版相容"] }),
      ),
    );
    await page.keyboard.press("Control+Shift+P");
    await page.locator("dialog[open] input").first().fill("建立工作項目");
    await page.keyboard.press("Enter");
    const dialog = page.locator("dialog.wi-create[open]");
    await dialog.waitFor();
    await page.waitForFunction(
      () =>
        document.querySelector("dialog.wi-create[open] select")?.value ===
        "產品",
    );
    await dialog
      .locator("label.pdf-field", { hasText: "標籤" })
      .locator("input")
      .click();
    await page
      .locator(".tag-suggest:not([hidden]) li[role=option]")
      .first()
      .waitFor();
    assert.deepEqual(await shown(page), expected);
    assert.deepEqual(errors, []);
    await context.close();
  });
}
