/**
 * 工作項目頁面的小地方：成員很多時「找其他人…」排在成員前面、選單可以打字跳到開頭符合的項目；
 * 「更多」選單有「在文件右邊並排顯示」；大綱照畫面上的順序列留言；移除標籤不會推開旁邊的標籤、可以復原；
 * 並排（窄）時標頭排緊一點。
 * 用假的原生端（見 helpers.mjs）。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { calls, open } from "./helpers.mjs";

const ME = "王小明";
const ITEM = {
  project: "產品", assignedTo: ME, changed: "2026-10-30T00:00:00Z", priority: 2, kind: "Task",
  id: 42, title: "修正登入", state: "Active", webUrl: "https://ado.test/c/產品/_workitems/edit/42", createdBy: ME,
  area: "產品", iteration: "產品", tags: ["登入", "前端", "客戶回報"], description: "<p>原本的說明</p>", details: null, rev: 3, relations: [], attachments: [],
  comments: [
    { id: 1, author: "李大同", created: "2026-10-01T02:00:00Z", text: "<p>最舊的留言</p>" },
    { id: 2, author: "陳美玲", created: "2026-10-02T02:00:00Z", text: "<p>中間的留言</p>" },
    { id: 3, author: "張志豪", created: "2026-10-03T02:00:00Z", text: "<p>最新的留言</p>" },
  ],
};
// 20 位成員：成員 01 … 成員 18，加上兩位名字開頭是英文字母的。
const MEMBERS = [
  ...Array.from({ length: 18 }, (_, i) => ({ name: `成員 ${String(i + 1).padStart(2, "0")}`, unique: `contoso\\m${i + 1}`, id: String(i + 1) })),
  { name: "Amy 陳", unique: "contoso\\amy", id: "19" },
  { name: "Zoe 林", unique: "contoso\\zoe", id: "20" },
];

async function openItem(more = {}, opts = {}) {
  const s = await open({
    ...opts,
    desktop: {
      ado_account: { url: "https://ado.test/c", name: ME },
      ado_work_item_rev: 3,
      ado_work_item: ITEM,
      ado_work_item_states: [["New", "Active", "Closed"]],
      ado_work_item_update: null,
      ado_project_members: [MEMBERS],
      ...more,
    },
  });
  const { page } = s;
  await page.keyboard.press("Control+P");
  await page.locator("dialog[open] input").first().fill("#42");
  await page.locator("dialog[open] [role=option]").first().waitFor();
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => document.querySelector(".ado-hero h1")?.textContent.includes("修正登入"));
  return s;
}

test("指派給：成員很多時「找其他人…」「取消指派」排在成員前面；打字跳到開頭符合的人", async () => {
  const { page, context, errors } = await openItem();
  await page.locator("button#wi-edit-assignee").click();
  const menu = page.locator("#wi-edit-assignee-popover:popover-open");
  await menu.locator("button", { hasText: "Zoe 林" }).waitFor();
  const labels = await menu.locator(":scope > button, :scope > .menu-heading").evaluateAll((els) => els.map((el) => el.textContent.trim()));
  assert.ok(labels.indexOf("找其他人…") >= 0 && labels.indexOf("找其他人…") < labels.indexOf("Amy 陳"), `找其他人在成員前面：${labels.join("|")}`);
  assert.ok(labels.indexOf("取消指派") < labels.indexOf("Amy 陳"));
  assert.equal(labels.filter((l) => l === "找其他人…").length, 1, "只列一次");
  // 打字：跳到名字開頭符合的那一位。
  await page.keyboard.press("z");
  assert.equal(await page.evaluate(() => document.activeElement?.textContent.trim()), "Zoe 林");
  await page.waitForTimeout(800);
  await page.keyboard.press("a");
  assert.equal(await page.evaluate(() => document.activeElement?.textContent.trim()), "Amy 陳");
  assert.deepEqual(errors, []);
  await context.close();
});

test("「更多」選單有「在文件右邊並排顯示」（不只在分頁的右鍵選單）；指令面板也找得到", async () => {
  const { page, context, errors } = await openItem();
  await page.locator("#issue-more").click();
  await page.locator(".menu:popover-open button", { hasText: "在文件右邊並排顯示" }).click();
  await page.waitForFunction(() => document.querySelector(".workspace")?.classList.contains("issue-side"));
  await page.keyboard.press("Control+Shift+P");
  await page.locator("dialog.palette[open] input").fill("並排顯示");
  await page.locator("dialog.palette[open] [role=option]", { hasText: "顯示中的工作項目或 Wiki 頁面：在文件右邊並排顯示" }).waitFor();
  assert.deepEqual(errors, []);
  await context.close();
});

test("大綱照畫面上的順序列留言（最新的在上面時，大綱也是最新的在前）；換順序跟著換", async () => {
  const { page, context, errors } = await openItem();
  const pageOrder = () => page.locator(".issue-body .ado-comments .ado-comment-name").evaluateAll((els) => els.map((el) => el.textContent));
  const outline = async () => {
    const all = await page.locator("#outline-list a").evaluateAll((els) => els.map((el) => el.textContent));
    return all.filter((x) => /李大同|陳美玲|張志豪/.test(x)).map((x) => x.match(/李大同|陳美玲|張志豪/)[0]);
  };
  if (!(await page.locator("#outline-list").isVisible())) await page.keyboard.press("Control+Shift+O");
  await page.locator("#outline-list a", { hasText: "張志豪" }).waitFor();
  await page.waitForFunction(() => {
    const names = [...document.querySelectorAll(".issue-body .ado-comments .ado-comment-name")].map((el) => el.textContent);
    const links = [...document.querySelectorAll("#outline-list a")].map((el) => el.textContent).filter((x) => /李大同|陳美玲|張志豪/.test(x));
    return names.length === 3 && links.length === 3 && names.every((n, i) => links[i].includes(n));
  });
  const first = await pageOrder();
  assert.deepEqual(await outline(), first);
  await page.locator(".issue-body .ado-sort").click();
  await page.waitForFunction((was) => document.querySelector("#outline-list a[data-id]") && [...document.querySelectorAll("#outline-list a")].map((el) => el.textContent).filter((x) => /李大同|陳美玲|張志豪/.test(x))[0]?.includes(was), first[2]);
  assert.deepEqual(await outline(), [...first].reverse());
  assert.deepEqual(errors, []);
  await context.close();
});

test("標籤：滑鼠移上去出現 × 時旁邊的標籤不動；移除之後通知上可以「復原」", async () => {
  const { page, context, errors } = await openItem();
  const chips = page.locator(".issue-body .ado-field-tag[data-tag]");
  await chips.first().waitFor();
  const lefts = () => chips.evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().left)));
  const before = await lefts();
  await chips.first().hover();
  await chips.first().locator(".ado-tag-remove").waitFor();
  assert.deepEqual(await lefts(), before, "× 出現時位置不變");
  // 標籤和 × 都不放滑鼠提示（兩個會疊在一起）；× 的名稱留給螢幕報讀。
  assert.equal(await chips.first().getAttribute("title"), null);
  assert.equal(await chips.first().locator(".ado-tag-remove").getAttribute("title"), null);
  assert.equal(await chips.first().locator(".ado-tag-remove").getAttribute("aria-label"), "移除標籤「登入」");
  // 存好之後重新讀取：伺服器上已經沒有這個標籤。
  await page.evaluate((item) => window.__fake.respond("ado_work_item", { ...item, tags: ["前端", "客戶回報"] }), ITEM);
  await chips.first().locator(".ado-tag-remove").click();
  const note = page.locator(".toast", { hasText: "已移除標籤「登入」" });
  await note.waitFor();
  const updates = async () => (await calls(page)).filter((c) => c.cmd === "ado_work_item_update").map((c) => c.args.change.tags);
  assert.deepEqual(await updates(), [["前端", "客戶回報"]]);
  await page.waitForFunction(() => document.querySelectorAll(".issue-body .ado-field-tag[data-tag]").length === 2);
  await note.getByRole("button", { name: "復原" }).click();
  await page.waitForFunction(() => window.__fake.calls.filter((c) => c.cmd === "ado_work_item_update").length === 2);
  assert.deepEqual((await updates())[1].slice().sort(), ["前端", "客戶回報", "登入"].sort());
  assert.deepEqual(errors, []);
  await context.close();
});

test("剛加上的唯一一個標籤也移得掉：送出空的標籤清單，重新讀取後畫面上沒有了", async () => {
  const { page, context, errors } = await openItem({ ado_work_item: { ...ITEM, tags: [] } });
  await page.locator(".issue-body .ado-tag-add").click();
  // 加上之後伺服器上有這個標籤。
  await page.evaluate((item) => window.__fake.respond("ado_work_item", { ...item, tags: ["待確認"], rev: 4 }), ITEM);
  await page.locator(".issue-body .ado-tag-input").fill("待確認");
  await page.keyboard.press("Enter");
  const chip = page.locator('.issue-body .ado-field-tag[data-tag="待確認"]');
  await chip.waitFor();
  // 馬上移除（剛加完、同一個畫面）。
  await page.evaluate((item) => window.__fake.respond("ado_work_item", { ...item, tags: [], rev: 5 }), ITEM);
  await chip.hover();
  await chip.locator(".ado-tag-remove").click();
  await page.waitForFunction(() => window.__fake.calls.filter((c) => c.cmd === "ado_work_item_update").length === 2);
  const changes = (await calls(page)).filter((c) => c.cmd === "ado_work_item_update").map((c) => c.args.change);
  assert.deepEqual(changes.map((c) => [c.tags, c.rev]), [[["待確認"], 3], [[], 4]]);
  await chip.waitFor({ state: "detached" });
  assert.deepEqual(errors, []);
  await context.close();
});

test("相關工作項目的「Resolved」標籤和進度條的「待驗證」同一個色系（不是紫色）", async () => {
  const { page, context } = await openItem();
  const tone = await page.evaluate(() => {
    const chip = Object.assign(document.createElement("span"), { className: "wi-chip" });
    chip.dataset.tone = "resolved";
    document.body.append(chip);
    const [r, g, b] = getComputedStyle(chip).color.match(/[\d.]+/g).map(Number);
    chip.remove();
    return { r, g, b };
  });
  assert.ok(tone.r > tone.b + 60, `偏橘不偏紫：${JSON.stringify(tone)}`);
  await context.close();
});
