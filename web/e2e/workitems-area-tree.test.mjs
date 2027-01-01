/**
 * 工作項目清單「依區域＋上層項目分組」：外層和「依區域分組」一樣一個區域一組（順序、標題、數量），
 * 組裡再和「依上層項目分組」一樣排成樹，只用這一組的項目。上層在別的區域時（Task 在 Billing、它的 Story 在 Portal），
 * Story 淡淡地列在 Billing 那一組當上層，Task 只出現在 Billing；組與樹的節點各自收合，不會和別組、別的排法混在一起。
 * 用假的原生端（見 helpers.mjs）。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { calls, open } from "./helpers.mjs";

const P = "Contoso-Cloud_Platform";
/** 區域下拉選單的順序（伺服器的樹狀順序）。 */
const AREAS = ["App", "App\\前端", "Portal", "Portal\\監控", "Portal\\維運", "Billing", "Billing\\API", "DevOps", "共用服務"].map((a) => `${P}\\${a}`);
const at = (rel) => `${P}\\${rel}`;
const item = (id, title, kind, state, area) => ({
  id,
  title,
  state,
  kind,
  project: P,
  assignedTo: "王小明",
  changed: "2026-11-01T00:00:00Z",
  priority: 2,
  area,
  webUrl: `https://ado.test/c/${P}/_workitems/edit/${id}`,
});

const STORY_App = item(1200022, "雲端平台帳號申請流程上線", "User Story", "Active", at("App"));
const TASK_App = item(1200032, "調整登入頁面版面", "Task", "Active", at("App\\前端"));
const STORY_Portal = item(1200020, "提供 SRE 監控儀表板", "User Story", "Active", at("Portal"));
const TASK_Portal = item(1200028, "監控告警規則調整", "Task", "Active", at("Portal\\監控"));
const STORY_BILLING = item(1200023, "Billing API 閘道整合", "User Story", "Active", at("Billing"));
const TASK_BILLING = item(1200026, "撰寫 Billing API 串接文件", "Task", "New", at("Billing"));
const TASK_API = item(1200030, "API 金鑰輪替", "Task", "Active", at("Billing\\API"));
/** 在 Billing，但它的 Story 在 Portal。 */
const TASK_CROSS = item(1200031, "Billing 告警串接 SRE 儀表板", "Task", "Active", at("Billing"));
/** 兩個區域的 Story 共同的 Feature（不是指派給我的，不在清單上）。 */
const FEATURE = item(1200012, "雲端平台維運自動化", "Feature", "Active", at("Portal"));
/** 選了 App、Portal、Billing 時伺服器回的（最近更新的在前面）。 */
const LISTED = [TASK_Portal, STORY_App, TASK_BILLING, TASK_CROSS, STORY_Portal, TASK_API, TASK_App, STORY_BILLING];
const FILTER = { role: "assigned", person: "@me", state: "open", states: [], kinds: [], projects: [P], areas: [at("App"), at("Portal"), at("Billing")] };

/** 「提供 SRE 監控儀表板」的內容（從捷徑開啟用）。 */
const DETAIL = { ...STORY_Portal, createdBy: "王小明", iteration: P, tags: [], description: "<p>說明</p>", details: null, rev: 1, relations: [], attachments: [], comments: [] };

/** 清單上每一列：[標題〔子區域〕, 淡色, 縮排第幾層, 摘要]；區域的標題列寫成 `# 標題（數量）`。 */
const rows = (page) =>
  page.locator("#workitems-host .workitems-list > li").evaluateAll((lis) =>
    lis.map((li) => {
      if (li.classList.contains("workitems-group")) return `# ${li.querySelector(".workitems-group-name").textContent}（${li.querySelector(".workitems-group-count").textContent}）`;
      const note = li.querySelector(".workitem-note")?.textContent;
      return [
        li.querySelector(".workitem-title").textContent + (note ? `〔${note}〕` : ""),
        li.classList.contains("workitems-dim"),
        Number(li.dataset.depth ?? 0),
        li.querySelector(".workitem-summary")?.textContent ?? "",
      ];
    }),
  );
const titles = async (page) => (await rows(page)).map((r) => (typeof r === "string" ? r : r[0].replace(/〔.*〕$/, "")));

/** 等清單排好（上層在背景讀到後才排成樹），不對就照最後一次的結果比對。 */
async function expectRows(page, read, expected) {
  let got;
  for (let i = 0; i < 50; i++) {
    got = await read(page);
    if (JSON.stringify(got) === JSON.stringify(expected)) return;
    await page.waitForTimeout(100);
  }
  assert.deepEqual(got, expected);
}

const TREES = [
  "# App（2）",
  ["雲端平台帳號申請流程上線", false, 0, "1 個 Task"],
  ["調整登入頁面版面〔前端〕", false, 1, ""],
  // Feature 不在清單上：在 Portal、Billing 兩組各淡淡地出現一次，摘要只算這一組的項目。
  "# Portal（2）",
  ["雲端平台維運自動化", true, 0, "1 個 User Story・1 個 Task"],
  ["提供 SRE 監控儀表板", false, 1, "1 個 Task"],
  ["監控告警規則調整〔監控〕", false, 2, ""],
  // 「Billing 告警串接 SRE 儀表板」只在 Billing；它的 Story（在 Portal）在這裡是淡色的上層，數量不算它。
  "# Billing（4）",
  ["雲端平台維運自動化", true, 0, "1 個 User Story・3 個 Task"],
  ["提供 SRE 監控儀表板", true, 1, "1 個 Task"],
  ["Billing 告警串接 SRE 儀表板", false, 2, ""],
  ["Billing API 閘道整合", false, 1, "2 個 Task"],
  ["撰寫 Billing API 串接文件", false, 2, ""],
  ["API 金鑰輪替〔API〕", false, 2, ""],
];

test("依區域＋上層項目分組：區域一組，組裡排成樹；上層在別的區域時淡色地列在這一組，項目不重複；收合各自獨立", async () => {
  const { page, context, errors } = await open({
    desktop: {
      ado_account: { url: "https://ado.test/c", name: "王小明" },
      ado_work_item_filters: { projects: [P], kinds: ["Feature", "User Story", "Task"] },
      ado_work_item_scope: { areas: AREAS, people: ["王小明"] },
      ado_work_items: [LISTED],
      ado_work_item: DETAIL,
      // 一層一層往上讀：清單上的 → Feature。第一次慢一點，先看得到依區域分組的樣子。
      ado_work_item_parents: [
        {
          $delay: 800,
          value: {
            links: [
              [TASK_App.id, STORY_App.id],
              [TASK_Portal.id, STORY_Portal.id],
              [TASK_BILLING.id, STORY_BILLING.id],
              [TASK_API.id, STORY_BILLING.id],
              [TASK_CROSS.id, STORY_Portal.id],
              [STORY_Portal.id, FEATURE.id],
              [STORY_BILLING.id, FEATURE.id],
            ],
            parents: [STORY_App, STORY_Portal, STORY_BILLING, FEATURE],
          },
        },
        { links: [], parents: [] },
      ],
      ado_work_item_children: { links: [], items: [] },
    },
  });
  await page.evaluate((filter) => {
    localStorage.setItem("md-editor:workitem-filter", JSON.stringify(filter));
    localStorage.setItem("md-editor:wiki-shortcuts", JSON.stringify([{ workItem: 1200020, kind: "User Story", title: "提供 SRE 監控儀表板" }]));
  }, FILTER);
  await page.reload();
  await page.locator("#side-tab-workitems").click();
  await page.locator("#workitems-host .workitem-title", { hasText: "監控告警規則調整" }).waitFor();

  // 排列方式的選單裡有「依區域＋上層項目分組」，在「依區域分組」後面；原本的兩個不變。
  const arrange = page.locator("#workitems-host .workitems-arrange");
  const labels = await arrange.locator("option").allTextContents();
  assert.equal(labels[labels.indexOf("依區域分組") + 1], "依區域＋上層項目分組", labels.join("、"));
  assert.ok(labels.includes("依上層項目分組"), labels.join("、"));
  await arrange.selectOption({ label: "依區域＋上層項目分組" });
  assert.equal(await page.evaluate(() => localStorage.getItem("md-editor:workitem-arrange")), "area-parent", "記住排列方式");

  // 上層還沒讀到：先和依區域分組一樣（組、數量、子區域的小字）。
  assert.deepEqual(
    (await rows(page)).map((r) => (typeof r === "string" ? r : r[0])),
    ["# App（2）", "雲端平台帳號申請流程上線", "調整登入頁面版面〔前端〕", "# Portal（2）", "監控告警規則調整〔監控〕", "提供 SRE 監控儀表板", "# Billing（4）", "撰寫 Billing API 串接文件", "Billing 告警串接 SRE 儀表板", "API 金鑰輪替〔API〕", "Billing API 閘道整合"],
  );
  // 讀到上層後：每一組排成樹。
  await expectRows(page, rows, TREES);
  // 跨區域的 Task 只出現一次；它的 Story 在 Portal 是一般的列、在 Billing 是淡色的上層；Feature 兩組都是淡色。
  const shown = (id) => page.locator(`#workitems-host .workitems-list > li:has(> .workitem[data-id="${id}"])`).evaluateAll((lis) => lis.map((li) => li.classList.contains("workitems-dim")));
  assert.deepEqual(await shown(TASK_CROSS.id), [false]);
  assert.deepEqual(await shown(STORY_Portal.id), [false, true]);
  assert.deepEqual(await shown(FEATURE.id), [true, true]);
  // 不補不在清單上的子項目（組和依區域分組一樣）。
  assert.ok(!(await calls(page)).some((c) => c.cmd === "ado_work_item_children"), "沒有讀子項目");

  // 收合 Billing 那一組的 Feature：Portal 那一組的 Feature 還開著。
  // 收合的識別裡有區域路徑的「\」：選取器裡要寫成「\\」。
  const toggle = (key) => page.locator(`#workitems-host .workitems-group-toggle[data-key="${key.replaceAll("\\", "\\\\")}"]`);
  const cometFeature = `area-parent:area:${P.toLowerCase()}\\billing:tree:${FEATURE.id}`;
  const itaFeature = `area-parent:area:${P.toLowerCase()}\\portal:tree:${FEATURE.id}`;
  await toggle(cometFeature).click();
  assert.equal(await toggle(cometFeature).getAttribute("aria-expanded"), "false");
  assert.equal(await toggle(itaFeature).getAttribute("aria-expanded"), "true");
  assert.deepEqual(await titles(page), [
    "# App（2）",
    "雲端平台帳號申請流程上線",
    "調整登入頁面版面",
    "# Portal（2）",
    "雲端平台維運自動化",
    "提供 SRE 監控儀表板",
    "監控告警規則調整",
    "# Billing（4）",
    "雲端平台維運自動化",
  ]);
  // 收合 Portal 那一組：Billing 不受影響。
  await page.locator("#workitems-host .workitems-group button", { hasText: "Portal" }).click();
  assert.deepEqual(await titles(page), ["# App（2）", "雲端平台帳號申請流程上線", "調整登入頁面版面", "# Portal（2）", "# Billing（4）", "雲端平台維運自動化"]);

  // 換到「依上層項目分組」：Feature 是開著的（收合各排法分開記）；在那裡收合也不影響依區域＋上層項目分組。
  await arrange.selectOption({ label: "依上層項目分組" });
  assert.equal(await toggle(`parent:tree:${FEATURE.id}`).getAttribute("aria-expanded"), "true");
  assert.equal(await page.locator(`#workitems-host .workitem[data-id="${TASK_CROSS.id}"]`).count(), 1);
  await toggle(`parent:tree:${FEATURE.id}`).click();
  await arrange.selectOption({ label: "依區域＋上層項目分組" });
  assert.deepEqual(await titles(page), ["# App（2）", "雲端平台帳號申請流程上線", "調整登入頁面版面", "# Portal（2）", "# Billing（4）", "雲端平台維運自動化"]);

  // 從左側圖示列開啟「提供 SRE 監控儀表板」：展開它自己那一列所在的 Portal，Billing 裡淡色的那一份維持收著。
  await page.locator(".activity-wiki-page").first().click();
  await page.locator('#workitems-host li:not(.workitems-dim) > .workitem[aria-current="true"]', { hasText: "提供 SRE 監控儀表板" }).waitFor();
  assert.deepEqual(await titles(page), [
    "# App（2）",
    "雲端平台帳號申請流程上線",
    "調整登入頁面版面",
    "# Portal（2）",
    "雲端平台維運自動化",
    "提供 SRE 監控儀表板",
    "監控告警規則調整",
    "# Billing（4）",
    "雲端平台維運自動化",
  ]);

  // 全部展開：收起來的組與裡面收起來的節點都打開。
  const fold = page.locator("#workitems-host .workitems-fold:not(.workitems-pick)");
  await fold.click();
  assert.equal(await fold.getAttribute("aria-label"), "全部展開");
  assert.deepEqual(await titles(page), ["# App（2）", "# Portal（2）", "# Billing（4）"]);
  await fold.click();
  await expectRows(page, rows, TREES);
  assert.deepEqual(errors, []);
  await context.close();
});

test("上層讀不到（伺服器太慢）：先照區域列出、說明讀不到；清單重新讀取時再試一次，讀到就排成樹", async () => {
  const links = [
    [TASK_App.id, STORY_App.id],
    [TASK_Portal.id, STORY_Portal.id],
    [TASK_BILLING.id, STORY_BILLING.id],
    [TASK_API.id, STORY_BILLING.id],
    [TASK_CROSS.id, STORY_Portal.id],
    [STORY_Portal.id, FEATURE.id],
    [STORY_BILLING.id, FEATURE.id],
  ];
  const { page, context, errors } = await open({
    desktop: {
      ado_account: { url: "https://ado.test/c", name: "王小明" },
      ado_work_item_filters: { projects: [P], kinds: ["Feature", "User Story", "Task"] },
      ado_work_item_scope: { areas: AREAS, people: ["王小明"] },
      ado_work_items: [LISTED],
      ado_work_item_parents: [{ $error: "讀取上層項目失敗：逾時" }, { links, parents: [STORY_App, STORY_Portal, STORY_BILLING, FEATURE] }, { links: [], parents: [] }],
      ado_work_item_children: { links: [], items: [] },
    },
  });
  await page.evaluate((filter) => {
    localStorage.setItem("md-editor:workitem-filter", JSON.stringify(filter));
    localStorage.setItem("md-editor:workitem-arrange", "area-parent");
  }, FILTER);
  await page.reload();
  await page.locator("#side-tab-workitems").click();
  await page.locator(".toast", { hasText: "讀取上層項目失敗" }).waitFor();
  // 讀不到：沒有任何一列是淡色的上層，也沒有縮排；不會一直重試。
  assert.ok((await rows(page)).every((r) => typeof r === "string" || (!r[1] && r[2] === 0)));
  await page.waitForTimeout(600);
  assert.equal((await calls(page)).filter((c) => c.cmd === "ado_work_item_parents").length, 1);
  // 清單重新讀取（這裡用搜尋框按 Enter）：再讀一次上層，讀到就排成樹。
  await page.locator("#workitems-host .workitems-search").press("Enter");
  await expectRows(page, rows, TREES);
  assert.deepEqual(errors, ["讀取上層項目失敗：逾時"]);
  await context.close();
});
