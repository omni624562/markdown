import assert from "node:assert/strict";
import { test } from "node:test";
import type { AdoWorkItemFilter } from "./desktop.ts";
import { activeConditions, filterConditions, isIdSearch, relaxActions } from "./work-item-conditions.ts";
import { DEFAULT_WORK_ITEM_FILTER, isDefaultWorkItemFilter } from "./work-item-filter.ts";

const filter = (part: Partial<AdoWorkItemFilter> = {}): AdoWorkItemFilter => ({ ...DEFAULT_WORK_ITEM_FILTER, ...part });
const texts = (f: AdoWorkItemFilter, search = "") => activeConditions(f, search).map((c) => c.text);
const actions = (f: AdoWorkItemFilter, search = "") => relaxActions(f, search, isDefaultWorkItemFilter(f));

test("一組篩選的每一項條件：專案、人、狀態一定列，Sprint 只選一個專案時才有，區域與類型有選才列", () => {
  assert.deepEqual(
    filterConditions({ filter: filter(), sprint: [] }).map((c) => [c.key, c.text, c.set]),
    [
      ["projects", "專案：所有專案", false],
      ["person", "人：指派給我", true],
      ["state", "狀態：進行中", true],
    ],
  );
  const full = filter({ role: "created", person: "王小明", state: "all", states: ["New", "Active"], kinds: ["Bug", "Task"], projects: ["產品"], areas: ["產品\\前端\\登入"] });
  assert.deepEqual(
    filterConditions({ filter: full, sprint: ["產品\\Sprint 12", "產品"] }).map((c) => c.text),
    ["專案：產品", "Sprint：Sprint 12、沒有排進 Sprint（Backlog）", "人：建立者是 王小明", "區域：登入", "類型：Bug、Task", "狀態：New、Active"],
  );
  // 跟著本週的 Sprint、所有 Sprint；好幾個專案時沒有 Sprint。
  const one = filter({ projects: ["產品"], person: "", state: "all" });
  assert.deepEqual(
    filterConditions({ filter: one, sprint: "current" }).map((c) => [c.text, c.set]),
    [
      ["專案：產品", true],
      ["Sprint：目前的 Sprint（自動換到新的）", true],
      ["人：所有人", false],
      ["狀態：全部狀態", false],
    ],
  );
  assert.deepEqual(filterConditions({ filter: one, sprint: [] })[1], { key: "sprint", text: "Sprint：所有 Sprint", set: false });
  assert.deepEqual(
    filterConditions({ filter: filter({ projects: ["產品", "平台"], people: ["王小明", "李大同"], person: "", state: "closed" }), sprint: [] }).map((c) => c.text),
    ["專案：產品、平台", "人：我的成員（王小明、李大同）", "狀態：已結束"],
  );
  assert.equal(filterConditions({ filter: filter({ role: "created" }), sprint: [] })[1].text, "人：我建立的");
  assert.equal(filterConditions({ filter: filter({ person: "李大同" }), sprint: [] })[1].text, "人：指派給 李大同");
});

test("查不到東西時列的條件：不限的不列，最後是搜尋文字", () => {
  const f = filter({ role: "created", person: "王小明", projects: ["產品"], iterations: ["產品"] });
  assert.deepEqual(texts(f), ["專案：產品", "Sprint：沒有排進 Sprint（Backlog）", "人：建立者是 王小明", "狀態：進行中"]);
  assert.deepEqual(texts(filter({ person: "", state: "all" })), []);
  assert.deepEqual(texts(filter({ person: "", state: "all", kinds: ["Bug"] }), "  登入  "), ["類型：Bug", "搜尋：登入"]);
  assert.deepEqual(texts(filter(), "登入"), ["人：指派給我", "狀態：進行中", "搜尋：登入"]);
  // 所有 Sprint 不列。
  assert.deepEqual(texts(filter({ projects: ["產品"], person: "", state: "all" })), ["專案：產品"]);
});

test("只輸入編號是直接找那一個，不套用篩選：只列搜尋文字，只給「清掉搜尋文字」", () => {
  for (const q of ["123", "#123", " #7 "]) assert.equal(isIdSearch(q), true, q);
  for (const q of ["", "#", "12a", "登入 12", "1 2"]) assert.equal(isIdSearch(q), false, q);
  const f = filter({ role: "created", person: "王小明", projects: ["產品"], iterations: ["產品"], kinds: ["Bug"] });
  assert.deepEqual(texts(f, "#123"), ["搜尋：#123"]);
  assert.deepEqual(actions(f, "#123"), ["search"]);
  assert.deepEqual(actions(filter(), "123"), ["search"]);
});

test("放寬的動作：預設條件、沒有搜尋時沒有；有設定的條件各一個，照順序，最後是清除全部", () => {
  assert.deepEqual(actions(filter()), []);
  // 使用者遇到的情況：專案＋沒有排進 Sprint＋建立者是某人。
  assert.deepEqual(actions(filter({ role: "created", person: "王小明", projects: ["產品"], iterations: ["產品"] })), ["sprint", "state", "person", "all"]);
  assert.deepEqual(actions(filter({ person: "", state: "all", projects: ["產品"] })), ["all"], "只選了專案：只有清除全部");
  assert.deepEqual(actions(filter({ kinds: ["Bug"], person: "", state: "all" })), ["kinds", "all"]);
  assert.deepEqual(actions(filter({ projects: ["產品"], areas: ["產品\\前端"], person: "", state: "all" })), ["areas", "all"]);
  assert.deepEqual(actions(filter({ state: "all" })), ["person", "all"]);
  assert.deepEqual(actions(filter({ state: "all", states: ["New"], person: "" })), ["state", "all"]);
  assert.deepEqual(actions(filter({ state: "closed", person: "" })), ["state", "all"]);
  assert.deepEqual(actions(filter({ people: ["王小明"], person: "", state: "all" })), ["person", "all"]);
  assert.deepEqual(actions(filter({ person: "", state: "all" }), "登入"), ["search", "all"]);
  // 選了好幾個專案時 Sprint 不篩選，留著的 iterations 不算。
  assert.deepEqual(actions(filter({ projects: ["產品", "平台"], iterations: ["產品"], person: "", state: "all" })), ["all"]);
});

test("放寬的動作最多 3 個（Sprint、狀態、類型、區域、人、搜尋文字的順序取前 3 個），另外加清除全部", () => {
  const everything = filter({ role: "created", person: "王小明", projects: ["產品"], iterations: ["產品\\Sprint 12"], kinds: ["Bug"], areas: ["產品\\前端"] });
  assert.deepEqual(actions(everything, "登入"), ["sprint", "state", "kinds", "all"]);
  assert.deepEqual(actions({ ...everything, iterations: [] }, "登入"), ["state", "kinds", "areas", "all"]);
  assert.deepEqual(actions({ ...everything, iterations: [], state: "all" }, "登入"), ["kinds", "areas", "person", "all"]);
  assert.deepEqual(actions({ ...everything, iterations: [], state: "all", kinds: [] }, "登入"), ["areas", "person", "search", "all"]);
  assert.deepEqual(relaxActions(everything, "登入", false, 2), ["sprint", "state", "all"]);
});

test("預設條件加上搜尋文字：清除全部和清掉搜尋文字是同一件事，不重複列；搜尋文字一定列", () => {
  assert.deepEqual(actions(filter(), "登入"), ["state", "person", "search"]);
  assert.deepEqual(relaxActions(filter(), "登入", true, 1), ["search"]);
});
