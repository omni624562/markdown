/**
 * 工作項目進度：
 * - 「依上層項目分組」時 Feature、Story 那一列有進度條與「完成數/全部」，Feature 算的是底下所有的 Task；
 *   排列方式旁邊可以切換依數量／依工時。
 * - 工作項目分頁「子項目」上方有分色長條、「4/8 完成」與圖例；點圖例只留那個狀態的子項目，再點一次回到平常。
 * - 「子項目」右邊的「顯示：Active、New ▾」選要列出哪些狀態（預設關掉 Closed、Removed），「＋ 新增子項目」直接打標題建立。
 * 用假的原生端（見 helpers.mjs）。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { open } from "./helpers.mjs";

const item = (id, title, kind = "Task", state = "Active", extra = {}) => ({
  id,
  title,
  state,
  kind,
  project: "產品",
  assignedTo: "王小明",
  changed: "2026-11-01T00:00:00Z",
  priority: 2,
  webUrl: `https://ado.test/tfs/DefaultCollection/產品/_workitems/edit/${id}`,
  ...extra,
});

const FEATURE = item(200, "會員中心", "Feature");
const STORY = item(201, "登入與註冊", "User Story");
const STORY2 = item(202, "個人資料編輯", "User Story");
const TASKS = [
  item(1001, "畫面切版", "Task", "Closed", { remaining: 0, completed: 6 }),
  item(1002, "串接登入 API", "Task", "Active", { remaining: 4, completed: 2 }),
  item(1003, "忘記密碼信", "Bug", "Resolved"),
  item(1004, "記住我", "Task", "New", { remaining: 3 }),
  item(1005, "頭像上傳", "Task", "Done", { remaining: 0, completed: 5 }),
];
const LINKS = [[201, 200], [202, 200], [1001, 201], [1002, 201], [1003, 201], [1004, 201], [1005, 202]];
const FILTER = { role: "assigned", person: "", state: "all", kinds: [], projects: ["產品"], areas: [] };

test("依上層項目分組：Feature、Story 有進度條，可以切換依工時", async () => {
  const { page, context, errors } = await open({
    desktop: {
      ado_account: { url: "https://ado.test/tfs/DefaultCollection", name: "王小明" },
      ado_work_items: [TASKS],
      ado_work_item_parents: [
        { links: LINKS.filter(([c]) => c > 1000), parents: [STORY, STORY2] },
        { links: [[201, 200], [202, 200]], parents: [FEATURE] },
        { links: [], parents: [] },
      ],
      ado_work_item_children: { links: [], items: [] },
    },
  });
  await page.evaluate((filter) => {
    localStorage.setItem("md-editor:workitem-arrange", "parent");
    localStorage.setItem("md-editor:workitem-filter", JSON.stringify(filter));
  }, FILTER);
  await page.reload();
  await page.locator("#side-tab-workitems").click();
  const card = (title) => page.locator("#workitems-host .workitems-group-card", { hasText: title });
  await card("會員中心").locator(".workitem-progress").waitFor();
  // Feature 算的是底下所有的 Task（5 個，完成的是 Closed 與 Done），不是 Story 的數量。
  assert.equal(await card("會員中心").locator(".workitem-progress-num").first().textContent(), "完成 2/5");
  const story = card("登入與註冊").locator(".workitem-progress");
  assert.equal(await story.locator(".workitem-progress-num").textContent(), "完成 1/4");
  const segments = await story.locator(".wi-bar > i").evaluateAll((els) => els.map((el) => [el.className, el.style.width]));
  assert.deepEqual(segments, [["wi-bar-closed", "25%"], ["wi-bar-resolved", "25%"], ["wi-bar-active", "25%"], ["wi-bar-new", "25%"]]);
  const tip = await story.getAttribute("title");
  assert.match(tip, /User Story 201：1\/4 完成（25%）/);
  assert.match(tip, /待驗證 1（Resolved）/);
  assert.match(tip, /剩餘 7 小時・已完成 8 小時/);
  // Task 沒有子項目：沒有進度條。
  assert.equal(await page.locator("#workitems-host .workitems-child", { hasText: "畫面切版" }).locator(".workitem-progress").count(), 0);

  // 切換成依工時：已完成 8、剩餘 7。
  const toggle = page.locator("#workitems-host .workitems-progress");
  assert.equal(await toggle.getAttribute("aria-pressed"), "false");
  await toggle.click();
  assert.equal(await toggle.getAttribute("aria-pressed"), "true");
  assert.equal(await card("登入與註冊").locator(".workitem-progress-num").textContent(), "8/15 h");
  assert.equal(await page.evaluate(() => localStorage.getItem("md-editor:workitem-progress-hours")), "1");
  assert.deepEqual(errors, []);
  await context.close();
});

const DETAIL = {
  ...STORY,
  createdBy: "王小明",
  area: "產品",
  iteration: "產品",
  tags: [],
  description: "<p>說明</p>",
  details: null,
  rev: 3,
  relations: [{ ...FEATURE, link: "parent" }, ...TASKS.slice(0, 4).map((t) => ({ ...t, link: "child" }))],
  attachments: [],
  comments: [],
};

test("工作項目分頁：子項目上方的分色長條，點圖例只看那個狀態", async () => {
  const { page, context, errors } = await open({
    desktop: { ado_account: { url: "https://ado.test/tfs/DefaultCollection", name: "王小明" }, ado_work_item: DETAIL },
  });
  await page.keyboard.press("Control+P");
  await page.locator("dialog[open] input").first().fill("#201");
  await page.locator("dialog[open] [role=option]").first().waitFor();
  await page.keyboard.press("Enter");
  const box = page.locator(".issue-pane .wi-progress");
  await box.waitFor();
  // 完成只算結束的項目；待驗證、進行中另外寫出來，顏色和長條的那一段一樣。
  assert.equal(await box.locator(".wi-progress-head").textContent(), "1/4 完成・1 待驗證・1 進行中");
  const colors = await box.locator(".wi-progress-count").evaluateAll((els) => els.map((el) => [el.className, getComputedStyle(el).color]));
  assert.deepEqual(colors.map(([c]) => c), ["wi-progress-count closed", "wi-progress-count resolved", "wi-progress-count active"]);
  assert.equal(new Set(colors.map(([, c]) => c)).size, 3);
  assert.deepEqual(await box.locator(".wi-progress-legend button").allTextContents(), ["完成 1", "待驗證 1", "進行中 1", "還沒開始 1"]);
  assert.equal(await box.locator(".wi-progress-hours").textContent(), "剩餘 7 小時・已完成 8 小時・合計 15 小時");
  // 進度條在「子項目」標題的下面、子項目清單的上面。
  assert.equal(await box.evaluate((el) => el.previousElementSibling?.dataset.group), "子項目");
  const rows = page.locator(".issue-pane .wi-progress + ul > li");
  assert.equal(await rows.count(), 4);
  const visible = () => rows.evaluateAll((els) => els.filter((el) => !el.hidden).map((el) => el.querySelector("a")?.textContent));
  await box.getByRole("button", { name: "進行中 1" }).click();
  assert.deepEqual(await visible(), [(await rows.nth(1).locator("a").textContent())]);
  assert.match((await visible())[0], /串接登入 API/);
  assert.equal(await box.getByRole("button", { name: "進行中 1" }).getAttribute("aria-pressed"), "true");
  // 再點一次：回到平常（預設不顯示 Closed：只剩 3 個）。
  await box.getByRole("button", { name: "進行中 1" }).click();
  assert.equal((await visible()).length, 3);
  assert.deepEqual(errors, []);
  await context.close();
});

test("子項目：預設不顯示 Closed，可以選要顯示哪些狀態、顯示全部；「＋ 新增子項目」打標題就建立，Sprint、區域跟著上層", async () => {
  const created = { ...item(1010, "寫登入的單元測試", "Task", "New"), createdBy: "王小明" };
  const { page, context, errors } = await open({
    desktop: {
      ado_account: { url: "https://ado.test/tfs/DefaultCollection", name: "王小明" },
      ado_work_item: { ...DETAIL, iteration: "產品\\Sprint 49", area: "產品\\前端" },
      ado_work_item_filters: { projects: ["產品"], kinds: ["Bug", "Feature", "Task", "User Story"] },
      ado_work_item_create: created,
    },
  });
  await page.keyboard.press("Control+P");
  await page.locator("dialog[open] input").first().fill("#201");
  await page.locator("dialog[open] [role=option]").first().waitFor();
  await page.keyboard.press("Enter");
  const sec = page.locator('.issue-pane .ado-sec[data-kind="relations"]');
  const hide = sec.locator("#wi-child-states");
  await hide.waitFor();
  assert.equal((await hide.textContent()).trim(), "顯示：Active、Resolved、New");
  const rows = sec.locator(".wi-progress + form + ul > li, .wi-progress + ul > li");
  const visible = () => rows.evaluateAll((els) => els.filter((el) => !el.hidden).map((el) => el.querySelector("a")?.textContent.replace(/^.*?：/, "")));
  assert.deepEqual(await visible(), ["串接登入 API", "忘記密碼信", "記住我"]);
  assert.equal((await sec.locator(".wi-child-more").textContent()).trim(), "另外 1 個 Closed 沒有顯示顯示全部");
  // 「顯示全部」：只打開這一張；再按一次藏起來。
  await sec.locator(".wi-child-more button").click();
  assert.equal((await visible()).length, 4);
  await sec.locator(".wi-child-more button", { hasText: "收起 Closed" }).click();
  assert.equal((await visible()).length, 3);
  // 選單：列出實際有的狀態和個數，打開的才顯示：打開 Closed、關掉 New；設定會記住。
  await hide.click();
  const menu = page.locator("#wi-child-states-popover");
  await menu.getByRole("menuitemcheckbox").first().waitFor();
  assert.deepEqual(await menu.getByRole("menuitemcheckbox").allTextContents(), ["Closed（1）", "Active（1）", "Resolved（1）", "New（1）"]);
  const checks = () => menu.getByRole("menuitemcheckbox").evaluateAll((els) => els.map((el) => el.getAttribute("aria-checked")));
  assert.deepEqual(await checks(), ["false", "true", "true", "true"]);
  await menu.getByRole("menuitemcheckbox", { name: "Closed（1）" }).click();
  await menu.getByRole("menuitemcheckbox", { name: "New（1）" }).click();
  assert.deepEqual(await checks(), ["true", "true", "true", "false"]);
  await page.keyboard.press("Escape");
  assert.deepEqual(await visible(), ["畫面切版", "串接登入 API", "忘記密碼信"]);
  assert.equal((await hide.textContent()).trim(), "顯示：Closed、Active、Resolved");
  assert.equal(await page.evaluate(() => localStorage.getItem("md-editor:wi-child-hidden")), JSON.stringify(["Removed", "New"]));

  // 新增子項目：清單上面出現一列，預設 Task，Enter 建立；Sprint、區域跟著上層，建好後這一列還在（接著打下一個）。
  await sec.getByRole("button", { name: "新增子項目" }).click();
  const form = sec.locator("form.wi-child-new");
  await form.waitFor();
  assert.equal(await form.locator("select").inputValue(), "Task");
  assert.match(await form.locator(".wi-child-new-hint").textContent(), /Sprint 49、產品 › 前端/);
  const input = form.getByRole("textbox", { name: "子項目的標題" });
  assert.equal(await input.evaluate((el) => el === document.activeElement), true);
  await input.fill("寫登入的單元測試");
  await input.press("Enter");
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "ado_work_item_create"));
  const call = await page.evaluate(() => window.__fake.calls.find((c) => c.cmd === "ado_work_item_create").args.item);
  assert.equal(call.title, "寫登入的單元測試");
  assert.equal(call.kind, "Task");
  assert.equal(call.parent, 201);
  assert.equal(call.iteration, "產品\\Sprint 49");
  assert.equal(call.area, "產品\\前端");
  await page.waitForFunction(() => document.querySelector("form.wi-child-new input")?.value === "" && document.activeElement === document.querySelector("form.wi-child-new input"));
  await page.keyboard.press("Escape");
  assert.equal(await sec.locator("form.wi-child-new").count(), 0);
  // 「加入關聯」選單裡也有「新增子項目…」。
  await sec.locator("#wi-add-link").click();
  await page.locator("#wi-add-link-popover").getByRole("menuitem", { name: "新增子項目…" }).click();
  await sec.locator("form.wi-child-new").waitFor();
  assert.deepEqual(errors, []);
  await context.close();
});

test("子項目很多時：選單開著切換狀態、捲動頁面，選單都跟著按鈕，不會留在原地；按鈕捲到看不見時選單還能用", async () => {
  const many = Array.from({ length: 75 }, (_, i) => item(2001 + i, `整理測試資料 ${i + 1}`, "Task", "Closed"));
  const { page, context, errors } = await open({
    desktop: {
      ado_account: { url: "https://ado.test/tfs/DefaultCollection", name: "王小明" },
      ado_work_item: {
        ...DETAIL,
        relations: [...many, item(2101, "補上說明", "Task", "New"), item(2102, "調整版面", "Task", "Active")].map((t) => ({ ...t, link: "child" })),
        comments: Array.from({ length: 12 }, (_, i) => ({ id: i + 1, author: "李大同", date: "2026-11-01T00:00:00Z", html: `<p>留言 ${i + 1}</p>` })),
      },
    },
  });
  await page.keyboard.press("Control+P");
  await page.locator("dialog[open] input").first().fill("#201");
  await page.locator("dialog[open] [role=option]").first().waitFor();
  await page.keyboard.press("Enter");
  const button = page.locator("#wi-child-states");
  const menu = page.locator("#wi-child-states-popover");
  await button.waitFor();
  await button.scrollIntoViewIfNeeded();
  await button.click();
  const closed = menu.getByRole("menuitemcheckbox", { name: "Closed（75）" });
  await closed.waitFor();
  /** 選單和按鈕的距離（在下面或上面都算）。 */
  const gap = async () => {
    await page.waitForTimeout(150);
    const [b, m] = [await button.boundingBox(), await menu.boundingBox()];
    return Math.round(m.y >= b.y + b.height ? m.y - b.y - b.height : b.y - m.y - m.height);
  };
  assert.equal(await gap(), 4);
  await closed.click();
  assert.equal(await gap(), 4, "打開 Closed");
  // 清單變長後捲一段，再關掉 Closed：頁面變短，按鈕換了位置。
  const scrollBy = (dy) =>
    button.evaluate((el, dy) => {
      let p = el.parentElement;
      while (p && !(p.scrollHeight > p.clientHeight && /auto|scroll/.test(getComputedStyle(p).overflowY))) p = p.parentElement;
      p.scrollBy(0, dy);
    }, dy);
  const before = (await button.boundingBox()).y;
  await scrollBy(120);
  assert.equal(await gap(), 4, "捲動之後");
  assert.notEqual((await button.boundingBox()).y, before, "按鈕真的移動了");
  await closed.click();
  assert.equal(await gap(), 4, "關掉 Closed");
  await closed.click();
  await scrollBy(1500);
  await page.waitForTimeout(150);
  assert.equal(await menu.isVisible(), true, "按鈕捲到看不見：選單還在");
  const box = await menu.boundingBox();
  assert.ok(box.y >= 0 && box.y + box.height <= 800, "還在視窗內");
  await button.evaluate((el) => el.scrollIntoView({ block: "center" }));
  assert.equal(await gap(), 4, "捲回來接回按鈕旁邊");
  assert.deepEqual(errors, []);
  await context.close();
});
