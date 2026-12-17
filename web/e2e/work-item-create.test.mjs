/**
 * 建立工作項目的其他欄位（app/new-work-item-fields.ts）：指派給（我、常用、團隊成員、不指派）、優先順序、
 * 反覆項目（預設目前的 Sprint）、區域、標籤，Task 才有的活動與原始估計；這個類型沒有的欄位不顯示。
 * 反覆項目、區域記住每個專案上次選的。
 * 用假的原生端（見 helpers.mjs）。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { calls, open } from "./helpers.mjs";

const TASK_FIELDS = { priority: true, estimate: true, activity: ["Design", "Development", "Testing"] };
const BUG_FIELDS = { priority: true, estimate: false, activity: null };
const desktop = () => ({
  ado_account: { url: "https://ado.test/c", name: "王小明" },
  ado_work_items: [[]],
  ado_work_item_filters: { projects: ["產品"], kinds: ["Task", "Bug"] },
  ado_project_members: [
    [
      { name: "王小明", unique: "contoso\\ming", id: "1" },
      { name: "李大同", unique: "contoso\\datong", id: "2" },
      { name: "陳美玲", unique: "contoso\\meiling", id: "3" },
    ],
  ],
  ado_teams: [[{ id: "t1", name: "產品團隊", default: true, mine: true }]],
  ado_team_iterations: [
    [
      { id: "i1", name: "Sprint 104", path: "產品\\Sprint 104", start: null, finish: null, current: false },
      { id: "i2", name: "Sprint 105", path: "產品\\Sprint 105", start: null, finish: null, current: true },
      { id: "i3", name: "Sprint 106", path: "產品\\Sprint 106", start: null, finish: null, current: false },
    ],
  ],
  ado_work_item_scope: { areas: ["產品", "產品\\前端", "產品\\後端"], people: [] },
  ado_work_item_type_fields: { $by: "kind", values: { Task: TASK_FIELDS, Bug: BUG_FIELDS } },
  ado_work_item_create: { id: 4321, kind: "Task", title: "首頁圖片改用延遲載入", state: "New", webUrl: "https://ado.test/c/產品/_workitems/edit/4321" },
  ado_work_item: null,
});
const creates = async (page) => (await calls(page)).filter((c) => c.cmd === "ado_work_item_create").map((c) => c.args.item);

async function openDialog(page) {
  await page.keyboard.press("Control+Shift+P");
  await page.locator("dialog[open] input").first().fill("建立工作項目");
  await page.keyboard.press("Enter");
  const dialog = page.locator("dialog.wi-create[open]");
  await dialog.waitFor();
  // 讀完伺服器的資料（「讀取中…」消失）。
  await page.waitForFunction(() => {
    const d = document.querySelector("dialog.wi-create[open]");
    return d?.querySelector("select")?.value === "產品" && d.querySelector(".wi-create-status")?.textContent === "";
  });
  return dialog;
}
const select = (dialog, label) => dialog.locator("label.pdf-field", { hasText: label }).locator("select");
const input = (dialog, label) => dialog.locator("label.pdf-field", { hasText: label }).locator("input");

test("Task：指派給、優先順序、Sprint（預設目前的）、區域、標籤、活動與原始估計一起送出", async () => {
  const { page, context, errors } = await open({ desktop: desktop() });
  const dialog = await openDialog(page);
  assert.equal(await select(dialog, "反覆項目").inputValue(), "產品\\Sprint 105", "預設目前的 Sprint");
  assert.equal(await select(dialog, "區域").inputValue(), "產品", "預設專案本身");
  assert.equal(await select(dialog, "優先順序").inputValue(), "2");
  const assignee = select(dialog, "指派給");
  assert.equal(await assignee.inputValue(), "me");
  // 選項：我、團隊成員（自己不重複列）、不指派。
  const options = await assignee.locator("option").allTextContents();
  assert.deepEqual(options, ["我（王小明）", "李大同", "陳美玲", "不指派"]);
  assert.equal(await dialog.locator(".wi-create-task").isVisible(), true);

  await input(dialog, "標題").fill("首頁圖片改用延遲載入");
  await assignee.selectOption({ label: "李大同" });
  await select(dialog, "優先順序").selectOption("1");
  await select(dialog, "反覆項目").selectOption("產品\\Sprint 106");
  await select(dialog, "區域").selectOption("產品\\前端");
  await input(dialog, "標籤").fill("效能，前端");
  await select(dialog, "活動").selectOption("Development");
  await input(dialog, "原始估計").fill("4");
  await dialog.getByRole("button", { name: "建立", exact: true }).click();
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "ado_work_item_create"));
  const [made] = await creates(page);
  assert.equal(made.assignToMe, false);
  assert.equal(made.assignedTo, "contoso\\datong");
  assert.equal(made.priority, 1);
  assert.equal(made.iteration, "產品\\Sprint 106");
  assert.equal(made.area, "產品\\前端");
  assert.deepEqual(made.tags, ["效能", "前端"]);
  assert.equal(made.activity, "Development");
  assert.equal(made.originalEstimate, 4);

  // 再開一次：記得這個專案上次選的 Sprint 與區域；指派過的人列在「常用」。
  const again = await openDialog(page);
  assert.equal(await select(again, "反覆項目").inputValue(), "產品\\Sprint 106");
  assert.equal(await select(again, "區域").inputValue(), "產品\\前端");
  assert.deepEqual(await select(again, "指派給").locator("optgroup").evaluateAll((gs) => gs.map((g) => g.label)), ["常用", "團隊成員"]);
  assert.deepEqual(await select(again, "指派給").locator("optgroup[label='常用'] option").allTextContents(), ["李大同"]);
  assert.deepEqual(errors, []);
  await context.close();
});

test("Bug 沒有活動、原始估計：那一塊收起來，送出時也不帶；選「不指派」就不指派", async () => {
  const { page, context, errors } = await open({ desktop: desktop() });
  const dialog = await openDialog(page);
  await select(dialog, "類型").selectOption("Bug");
  await page.waitForFunction(() => document.querySelector("dialog.wi-create .wi-create-task")?.hidden === true);
  assert.equal(await select(dialog, "優先順序").isVisible(), true);
  await input(dialog, "標題").fill("登入頁在手機上跑版");
  await select(dialog, "指派給").selectOption("");
  await dialog.getByRole("button", { name: "建立", exact: true }).click();
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "ado_work_item_create"));
  const [made] = await creates(page);
  assert.equal(made.kind, "Bug");
  assert.equal(made.assignToMe, false);
  assert.equal(made.assignedTo, null);
  assert.equal(made.activity, null);
  assert.equal(made.originalEstimate, null);
  assert.equal(made.iteration, "產品\\Sprint 105");
  assert.deepEqual(errors, []);
  await context.close();
});

test("選了「專案預設」的反覆項目，下次打開還是專案預設", async () => {
  const { page, context, errors } = await open({ desktop: desktop() });
  const dialog = await openDialog(page);
  await input(dialog, "標題").fill("整理部署說明");
  await select(dialog, "反覆項目").selectOption("");
  await dialog.getByRole("button", { name: "建立", exact: true }).click();
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "ado_work_item_create"));
  const [made] = await creates(page);
  assert.equal(made.iteration, null);
  const again = await openDialog(page);
  assert.equal(await select(again, "反覆項目").inputValue(), "", "沿用上次的專案預設，不跳回目前的 Sprint");
  assert.deepEqual(errors, []);
  await context.close();
});

test("原始估計填負數：顯示錯誤、不送出", async () => {
  const { page, context, errors } = await open({ desktop: desktop() });
  const dialog = await openDialog(page);
  await input(dialog, "標題").fill("補上單元測試");
  await input(dialog, "原始估計").fill("-2");
  await dialog.getByRole("button", { name: "建立", exact: true }).click();
  await dialog.locator(".wi-create-error", { hasText: "原始估計要填 0 以上的數字。" }).waitFor();
  assert.deepEqual(await creates(page), []);
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("type")), "number");
  await input(dialog, "原始估計").fill("1.25");
  await dialog.getByRole("button", { name: "建立", exact: true }).click();
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "ado_work_item_create"));
  assert.equal((await creates(page))[0].originalEstimate, 1.25, "不限 0.5 的倍數");
  assert.deepEqual(errors, []);
  await context.close();
});

test("內容打 @ 選同事：清單在對話框裡，選了插入「@名字」，送出時換成 Azure DevOps 的 @", async () => {
  const { page, context, errors } = await open({ viewport: { width: 1000, height: 560 }, desktop: { ...desktop(), ado_search_people: [[]] } });
  const dialog = await openDialog(page);
  await input(dialog, "標題").fill("結帳頁面的錯誤訊息");
  const body = dialog.locator("textarea");
  await body.click();
  await body.pressSequentially("請 @李");
  const list = dialog.locator(".mention-list");
  await list.locator("li", { hasText: "李大同" }).waitFor();
  const box = await list.boundingBox();
  const view = page.viewportSize();
  assert.ok(box && box.y + box.height <= view.height + 1, "清單在視窗裡");
  await page.keyboard.press("Enter");
  assert.equal(await list.isHidden(), true);
  await body.pressSequentially("幫忙看");
  assert.equal(await body.inputValue(), "請 @李大同 幫忙看");
  // Esc 只關清單，不關對話框。
  await body.pressSequentially(" @");
  await list.locator("li").first().waitFor();
  await page.keyboard.press("Escape");
  assert.equal(await dialog.isVisible(), true);
  await dialog.locator("button", { hasText: "建立" }).click();
  await dialog.waitFor({ state: "detached" });
  const [item] = await creates(page);
  assert.match(item.description, /<a href="#" data-vss-mention="version:2.0,2">@李大同<\/a> 幫忙看/);
  assert.deepEqual(errors, []);
  await context.close();
});

test("正在看工作項目時建立：專案、反覆項目、區域照那個工作項目填；回到文件就不照它", async () => {
  const ITEM = { id: 4218, title: "結帳頁面改版", state: "Active", kind: "User Story", project: "Contoso", assignedTo: "王小明", changed: "2026-12-01T02:00:00Z", priority: 2, webUrl: "https://ado.test/c/Contoso/_workitems/edit/4218" };
  const { page, context, errors } = await open({
    desktop: {
      ...desktop(),
      ado_work_item_filters: { projects: ["產品", "Contoso"], kinds: ["Task", "Bug"] },
      ado_work_items: [[ITEM]],
      ado_work_item: { ...ITEM, createdBy: "李大同", area: "Contoso\\後端", iteration: "Contoso\\Sprint 7", tags: [], description: null, details: null, rev: 3, relations: [], attachments: [], comments: [] },
      ado_work_item_rev: 3,
      ado_work_item_scope: { areas: ["Contoso", "Contoso\\前端", "Contoso\\後端"], people: [] },
    },
  });
  await page.keyboard.press("Control+P");
  await page.locator("dialog[open] input").first().fill("#4218");
  await page.locator("dialog[open] [role=option]").first().waitFor();
  await page.keyboard.press("Enter");
  await page.waitForSelector(".ado-hero");

  await page.keyboard.press("Control+Shift+P");
  await page.locator("dialog[open] input").first().fill("建立工作項目");
  await page.keyboard.press("Enter");
  const dialog = page.locator("dialog.wi-create[open]");
  await dialog.waitFor();
  await page.waitForFunction(() => {
    const d = document.querySelector("dialog.wi-create[open]");
    return d?.querySelector("select")?.value === "Contoso" && d.querySelector(".wi-create-status")?.textContent === "";
  });
  assert.equal(await dialog.locator(".wi-create-from").textContent(), "專案、反覆項目、區域照 User Story 4218 填好了。");
  assert.equal(await select(dialog, "反覆項目").inputValue(), "Contoso\\Sprint 7", "不是團隊選用的 Sprint 也照樣列出來");
  assert.equal(await select(dialog, "區域").inputValue(), "Contoso\\後端");
  await input(dialog, "標題").fill("結帳按鈕的文字");
  await dialog.locator("button", { hasText: "建立" }).click();
  await dialog.waitFor({ state: "detached" });
  const [item] = await creates(page);
  assert.equal(item.project, "Contoso");
  assert.equal(item.iteration, "Contoso\\Sprint 7");
  assert.equal(item.area, "Contoso\\後端");

  // 回到文件：不照工作項目填，也不顯示說明。
  await page.keyboard.press("Escape");
  await page.locator(".ado-hero").waitFor({ state: "detached" });
  await page.keyboard.press("Control+Shift+P");
  await page.locator("dialog[open] input").first().fill("建立工作項目");
  await page.keyboard.press("Enter");
  await dialog.waitFor();
  assert.equal(await dialog.locator(".wi-create-from").isHidden(), true);
  assert.deepEqual(errors, []);
  await context.close();
});

test("上層工作項目：「挑選…」列出正在看的與指派給我的，也能打字找；一鍵設成正在看的；打編號會寫出是哪一個", async () => {
  const ITEM = { id: 4218, title: "結帳頁面改版", state: "Active", kind: "User Story", project: "產品", assignedTo: "王小明", changed: "2026-12-01T02:00:00Z", priority: 2, area: "產品", webUrl: "https://ado.test/c/產品/_workitems/edit/4218" };
  const MINE = { ...ITEM, id: 4300, title: "會員中心的通知設定", kind: "Feature" };
  const FOUND = { ...ITEM, id: 4400, title: "購物車的運費計算", kind: "User Story", assignedTo: "李大同" };
  const { page, context, errors } = await open({
    desktop: {
      ...desktop(),
      ado_work_items: { $by: "search", values: { "": [ITEM, MINE], "4218": [ITEM], "運費": [FOUND] } },
      ado_work_item: { ...ITEM, createdBy: "李大同", area: "產品", iteration: "產品", tags: [], description: null, details: null, rev: 3, relations: [], attachments: [], comments: [] },
      ado_work_item_rev: 3,
      ado_work_items_by_ids: [[MINE]],
    },
  });
  // 先打開 4218（正在看的）。
  await page.keyboard.press("Control+P");
  await page.locator("dialog[open] input").first().fill("#4218");
  await page.locator("dialog[open] [role=option]").first().waitFor();
  await page.keyboard.press("Enter");
  await page.waitForSelector(".ado-hero");
  await page.keyboard.press("Control+Shift+P");
  await page.locator("dialog[open] input").first().fill("建立工作項目");
  await page.keyboard.press("Enter");
  const dialog = page.locator("dialog.wi-create[open]");
  await dialog.waitFor();
  const parent = input(dialog, "上層工作項目").first();
  const note = dialog.locator(".wi-create-parent .wi-create-note");

  // 一鍵設成正在看的。
  await dialog.locator(".wi-create-parent-here").click();
  assert.equal(await parent.inputValue(), "4218");
  assert.equal(await note.textContent(), "User Story 4218「結帳頁面改版」");
  assert.equal(await dialog.locator(".wi-create-parent-here").isHidden(), true, "已經是它了：不用再按");

  // 「挑選…」：沒打字時列出正在看的與指派給我的。
  await dialog.locator("button", { hasText: "挑選…" }).click();
  const picker = page.locator("dialog[open]").last();
  await picker.locator("[role=option]").first().waitFor();
  assert.deepEqual(await picker.locator(".palette-section").allTextContents(), ["正在看的", "指派給我的"]);
  assert.equal(await picker.locator("[role=option]").count(), 2);
  // 工作項目的清單比較寬（不是一般選擇清單的 560px），類型、編號、狀態在名稱下面一行，圖示是類型的顏色。
  assert.ok((await picker.boundingBox()).width > 700, "清單夠寬");
  const first = picker.locator("[role=option]").first();
  assert.equal(await first.locator(".palette-text .palette-group").count(), 1, "說明在名稱下面一行");
  assert.ok(await first.locator(".icon.palette-kind[data-wi-kind]").count(), "圖示依類型上色");
  // 打字找。
  await picker.locator("input").fill("運費");
  await picker.locator("[role=option]", { hasText: "購物車的運費計算" }).waitFor();
  await page.keyboard.press("Enter");
  assert.equal(await parent.inputValue(), "4400");
  assert.equal(await note.textContent(), "User Story 4400「購物車的運費計算」");
  assert.equal(await dialog.isVisible(), true, "挑完回到建立的對話框");
  assert.equal(await dialog.locator(".wi-create-parent-here").isVisible(), true, "換成別的：又可以一鍵設回來");

  // 自己打編號：寫出是哪一個。
  await parent.fill("4300");
  await parent.press("Tab");
  await page.waitForFunction(() => document.querySelector(".wi-create-parent .wi-create-note")?.textContent === "Feature 4300「會員中心的通知設定」");

  await input(dialog, "標題").fill("運費的單元測試");
  await dialog.locator("button", { hasText: "建立" }).click();
  await dialog.waitFor({ state: "detached" });
  const [item] = await creates(page);
  assert.equal(item.parent, 4300);
  assert.deepEqual(errors, []);
  await context.close();
});

test("專案清單讀得慢：上次選的專案、類型先放上去，反覆項目、區域不用等清單；清單到了也不換掉", async () => {
  const fake = { ...desktop(), ado_work_item_filters: { $delay: 3000, value: { projects: ["Contoso", "產品"], kinds: ["Bug", "Task"] } } };
  const { page, context, errors } = await open({ desktop: fake });
  await page.evaluate(() => {
    localStorage.setItem("md-editor:wi-create-project", "產品");
    localStorage.setItem("md-editor:wi-create-kind", "Task");
  });
  await page.keyboard.press("Control+Shift+P");
  await page.locator("dialog[open] input").first().fill("建立工作項目");
  await page.keyboard.press("Enter");
  const dialog = page.locator("dialog.wi-create[open]");
  await dialog.waitFor();
  const started = Date.now();
  // 清單還沒到（3 秒）：專案、類型已經是上次的，反覆項目、區域讀到了，可以直接建立。
  await page.waitForFunction(() => {
    const d = document.querySelector("dialog.wi-create[open]");
    const sels = [...(d?.querySelectorAll("select") ?? [])];
    return sels.some((s) => s.value === "產品\\Sprint 105") && sels.some((s) => s.options.length === 3 && s.value === "產品");
  });
  assert.ok(Date.now() - started < 2500, "不用等專案清單");
  const project = dialog.locator("select").first();
  assert.equal(await project.inputValue(), "產品");
  assert.equal(await dialog.locator("select").nth(1).inputValue(), "Task");
  assert.equal(await dialog.locator("button.btn-primary").isDisabled(), false);
  // 清單到了：完整的清單，選的不變。
  await page.waitForFunction(() => document.querySelector("dialog.wi-create[open] select")?.options.length === 2);
  assert.equal(await project.inputValue(), "產品");
  assert.equal(await dialog.locator("select").nth(1).inputValue(), "Task");
  assert.equal(await select(dialog, "反覆項目").inputValue(), "產品\\Sprint 105");
  assert.deepEqual(errors, []);
  await context.close();
});

test("專案清單讀得慢、沒建立過：用設定的預設專案與 Task 先填上，反覆項目、區域不用等清單；清單到了也不換掉", async () => {
  const fake = { ...desktop(), ado_work_item_filters: { $delay: 3000, value: { projects: ["Contoso", "產品"], kinds: ["Bug", "Task"] } } };
  const { page, context, errors } = await open({ desktop: { ...fake, load_settings: JSON.stringify({ adoDefaultProject: "產品" }) } });
  await page.keyboard.press("Control+Shift+P");
  await page.locator("dialog[open] input").first().fill("建立工作項目");
  await page.keyboard.press("Enter");
  const dialog = page.locator("dialog.wi-create[open]");
  await dialog.waitFor();
  const started = Date.now();
  // 清單還沒到（3 秒）：專案、類型已經是上次的，反覆項目、區域讀到了，可以直接建立。
  await page.waitForFunction(() => {
    const d = document.querySelector("dialog.wi-create[open]");
    const sels = [...(d?.querySelectorAll("select") ?? [])];
    return sels.some((s) => s.value === "產品\\Sprint 105") && sels.some((s) => s.options.length === 3 && s.value === "產品");
  });
  assert.ok(Date.now() - started < 2500, "不用等專案清單");
  const project = dialog.locator("select").first();
  assert.equal(await project.inputValue(), "產品");
  assert.equal(await dialog.locator("select").nth(1).inputValue(), "Task");
  assert.equal(await dialog.locator("button.btn-primary").isDisabled(), false);
  // 清單到了：完整的清單，選的不變。
  await page.waitForFunction(() => document.querySelector("dialog.wi-create[open] select")?.options.length === 2);
  assert.equal(await project.inputValue(), "產品");
  assert.equal(await dialog.locator("select").nth(1).inputValue(), "Task");
  assert.equal(await select(dialog, "反覆項目").inputValue(), "產品\\Sprint 105");
  assert.deepEqual(errors, []);
  await context.close();
});

test("上層工作項目只找同一個區域：清單只列這個區域的，標題符合的排前面；換了區域跟著換；別的區域的編號會註明", async () => {
  const base = { state: "Active", project: "產品", assignedTo: "王小明", changed: "2026-12-01T02:00:00Z", priority: 2 };
  const at = (id, kind, title, area) => ({ ...base, id, kind, title, area, webUrl: `https://ado.test/c/產品/_workitems/edit/${id}` });
  const HERE = at(5100, "User Story", "首頁的值班表", "產品\\前端");
  const MINE_FRONT = at(5101, "Feature", "首頁改版", "產品\\前端");
  const MINE_BACK = at(5102, "Feature", "訂單服務拆分", "產品\\後端");
  const IN_TITLE = at(5103, "User Story", "值班排程頁", "產品\\前端");
  const IN_BODY = at(5104, "User Story", "通知中心", "產品\\前端");
  const SUB_AREA = at(5105, "User Story", "值班的手機版", "產品\\前端\\手機");
  const { page, context, errors } = await open({
    desktop: {
      ...desktop(),
      ado_work_items: { $by: "search", values: { "": [HERE, MINE_FRONT, MINE_BACK], "5100": [HERE], "值班": [IN_BODY, IN_TITLE, SUB_AREA] } },
      ado_work_item: { ...HERE, createdBy: "李大同", iteration: "產品", tags: [], description: null, details: null, rev: 3, relations: [], attachments: [], comments: [] },
      ado_work_item_rev: 3,
      ado_work_items_by_ids: [[MINE_BACK]],
    },
  });
  // 正在看 5100（前端）。
  await page.keyboard.press("Control+P");
  await page.locator("dialog[open] input").first().fill("#5100");
  await page.locator("dialog[open] [role=option]").first().waitFor();
  await page.keyboard.press("Enter");
  await page.waitForSelector(".ado-hero");
  const dialog = await openDialog(page);
  const parent = input(dialog, "上層工作項目").first();
  const note = dialog.locator(".wi-create-parent .wi-create-note");
  const quick = dialog.locator(".wi-create-parent-here");
  const area = select(dialog, "區域");

  // 區域預設和正在看的一樣（前端）：可以一鍵設；換成專案本身就不行。
  assert.equal(await area.inputValue(), "產品\\前端");
  assert.equal(await quick.isVisible(), true);
  await area.selectOption("產品");
  assert.equal(await quick.isHidden(), true, "正在看的在別的區域");
  await area.selectOption("產品\\前端");
  assert.equal(await quick.isVisible(), true, "換回同一個區域：可以一鍵設");

  // 沒打字：只列前端的（正在看的、指派給我的），後端的不列。
  await dialog.locator("button", { hasText: "挑選…" }).click();
  const picker = page.locator("dialog[open]").last();
  await picker.locator("[role=option]").first().waitFor();
  assert.deepEqual(await picker.locator("[role=option] .palette-title").allTextContents(), ["首頁的值班表", "首頁改版"]);
  // 打字：只找這個專案、這個區域（子區域的也不列），標題符合的排前面。
  await picker.locator("input").fill("值班");
  await picker.locator("[role=option]", { hasText: "通知中心" }).waitFor();
  assert.deepEqual(await picker.locator(".palette-section").allTextContents(), ["標題符合", "內容符合"]);
  assert.deepEqual(await picker.locator("[role=option] .palette-title").allTextContents(), ["值班排程頁", "通知中心"]);
  const search = (await calls(page)).filter((c) => c.cmd === "ado_work_items" && c.args.search === "值班").at(-1);
  assert.deepEqual(search.args.filter.projects, ["產品"]);
  assert.deepEqual(search.args.filter.areas, ["產品\\前端"]);
  await page.keyboard.press("Enter");
  assert.equal(await parent.inputValue(), "5103");
  assert.equal(await note.textContent(), "User Story 5103「值班排程頁」");

  // 自己打別的區域的編號：註明不在同一個區域。
  await parent.fill("5102");
  await parent.press("Tab");
  await page.waitForFunction(() => document.querySelector(".wi-create-parent .wi-create-note")?.textContent.includes("不在同一個區域"));
  assert.equal(await note.textContent(), "Feature 5102「訂單服務拆分」：在「產品\\後端」，和這個工作項目不在同一個區域");
  // 換成後端：就是同一個區域了。
  await area.selectOption("產品\\後端");
  assert.equal(await note.textContent(), "Feature 5102「訂單服務拆分」");
  assert.deepEqual(errors, []);
  await context.close();
});
