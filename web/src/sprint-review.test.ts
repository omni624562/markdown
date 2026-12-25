import assert from "node:assert/strict";
import { test } from "node:test";
import { byPerson, currentSprint, inAreas, moveTo, nextSprint, notStarted, previewRanks, summarize, workdaysLeft } from "./sprint-review.ts";

const NOW = new Date("2026-12-17T10:00:00+08:00"); // 週四
const item = (id: number, state: string, more: Record<string, unknown> = {}) => ({
  id,
  title: `項目 ${id}`,
  state,
  kind: "Task",
  project: "產品",
  assignedTo: "王小明",
  changed: "2026-12-16T08:00:00Z",
  priority: 2,
  webUrl: "",
  ...more,
});

test("只算沒有子項目在這個 Sprint 的（Story 本身不算），移除的不算", () => {
  const story = item(10, "Active", { kind: "User Story" });
  const data = {
    items: [story, item(11, "Closed"), item(12, "Active"), item(13, "Removed"), item(20, "New", { kind: "Bug" })],
    links: [
      [11, 10],
      [12, 10],
      [13, 10],
    ] as [number, number][],
    parents: [],
  };
  const s = summarize(data, NOW);
  assert.deepEqual(
    s.counted.map((w) => w.id),
    [11, 12, 20],
  );
  assert.equal(s.done, 1);
  assert.deepEqual(s.states, [
    ["Closed", 1],
    ["Active", 1],
    ["New", 1],
  ]);
  // 上層的在前，沒有上層的放最後。
  assert.deepEqual(
    s.groups.map((g) => [g.parent?.id ?? null, g.items.length, g.done]),
    [
      [10, 2, 1],
      [null, 1, 0],
    ],
  );
});

test("有 Backlog 的順序時：上層和底下的項目都照順序，完成的留在原位，沒有上層的放最後", () => {
  const story = (id: number, state = "Active") => item(id, state, { kind: "User Story" });
  const data = {
    items: [story(10), story(20), item(11, "Active"), item(12, "Active"), item(21, "Closed"), item(31, "Active"), story(40), item(50, "Active"), item(61, "Active")],
    links: [
      [11, 10],
      [12, 10],
      [21, 20],
      [31, 30],
      [40, 400],
      [61, 60],
    ] as [number, number][],
    // 30、60 是別的 Sprint 的 Story；400 是 Feature（它自己的順序不能拿來和 Story 比）。
    // 40 底下沒有項目在這個 Sprint：自己一組，排在它自己的位置。
    parents: [story(30), story(60), item(400, "Active", { kind: "Feature" })],
    ranks: [
      [20, 1],
      [30, 2.5],
      [40, 3],
      [10, 4],
      [400, 0.5],
      [12, 100],
      [11, 200],
      [50, 0],
    ] as [number, number][],
  };
  const s = summarize(data, NOW);
  assert.equal(s.ranked, true);
  // 60 沒有排過順序：在有順序的後面。
  assert.deepEqual(
    s.groups.map((g) => [g.parent?.id ?? null, g.items.map((w) => w.id)]),
    [
      [20, [21]],
      [30, [31]],
      [40, [40]],
      [10, [12, 11]],
      [60, [61]],
      [null, [50]],
    ],
  );
  // 讀不到順序：照舊，還沒完成的在前。
  const old = summarize({ ...data, ranks: null }, NOW);
  assert.equal(old.ranked, false);
  assert.deepEqual(old.groups.map((g) => g.parent?.id ?? null), [10, 30, 40, 60, 20, null]);
});

test("Story 那一層、沒有子項目在這個 Sprint 的：自己一組，排在 Backlog 的位置，照自己的狀態算一件", () => {
  const story = (id: number, state = "Active", kind = "User Story") => item(id, state, { kind });
  const data = {
    items: [
      story(30, "New"),
      story(10),
      item(11, "Closed"),
      item(12, "Closed"),
      story(40, "Closed"),
      story(50),
      item(60, "Active", { kind: "Bug" }),
      item(70, "Active"),
      item(80, "Active", { kind: "Bug" }),
      story(90, "New", "Product Backlog Item"),
    ],
    links: [
      [30, 400],
      [10, 400],
      [11, 10],
      [12, 10],
      [40, 400],
      [70, 400],
      [80, 410],
    ] as [number, number][],
    parents: [item(400, "Active", { kind: "Feature" }), item(410, "Active", { kind: "Feature" })],
    ranks: [
      [30, 1],
      [10, 2],
      [40, 3],
      [50, 4],
      [80, 5],
      [90, 6],
      [70, 7],
    ] as [number, number][],
  };
  const s = summarize(data, NOW);
  // 同一個 Feature 的 30、40 不擠在一起，各自排在自己的位置；沒有上層的 Story（50、90）、直接在 Feature 底下的 Bug（80）也一樣。
  // 直接掛在 Feature 底下的 Task（70）照舊放在 Feature 那一組；沒有上層的 Bug（60）照舊放最後。
  assert.deepEqual(
    s.groups.map((g) => [g.parent?.id ?? null, g.items.map((w) => w.id), g.solo, g.grand?.id ?? null, g.anchor]),
    [
      [30, [30], true, 400, 30],
      [10, [11, 12], false, 400, 10],
      [40, [40], true, 400, 40],
      [50, [50], true, null, 50],
      [80, [80], true, 410, 80],
      [90, [90], true, null, 90],
      [400, [70], false, null, 70],
      [null, [60], false, null, null],
    ],
  );
  assert.deepEqual(
    s.groups.map((g) => g.done),
    [0, 2, 1, 0, 0, 0, 0, 0],
  );
  // 件數不變：每一個還是照自己的狀態算一件。
  assert.deepEqual(
    s.counted.map((w) => w.id),
    [30, 11, 12, 40, 50, 60, 70, 80, 90],
  );
  assert.equal(s.done, 3);
  // 可以關閉的上層只有底下都完成的 10：自己一組的 Story 底下沒有東西，不算。
  assert.deepEqual(
    s.closable.map((w) => w.id),
    [10],
  );
  // 只看一部分時：有子項目在這個 Sprint（但沒列出來）的 Story 不會變成自己一組。
  const mine = summarize(data, NOW, (w) => w.id === 30 || w.id === 10);
  assert.deepEqual(
    mine.groups.map((g) => [g.parent?.id, g.solo]),
    [[30, true]],
  );
});

test("移動順序：先照新的先後顯示；自己一組的 Story 看它自己的順序，上層是 Feature 時看底下第一個項目", () => {
  assert.deepEqual(moveTo([1, 2, 3, 4], 0, 2), [2, 3, 1, 4]);
  assert.deepEqual(moveTo([1, 2, 3, 4], 3, 0), [4, 1, 2, 3]);
  const story = (id: number) => item(id, "Active", { kind: "User Story" });
  const data = {
    items: [story(10), story(20), item(11, "Active"), item(21, "Active"), story(40), item(50, "Active"), item(71, "Active")],
    links: [
      [11, 10],
      [21, 20],
      [40, 400],
      [71, 400],
    ] as [number, number][],
    parents: [item(400, "Active", { kind: "Feature" })],
    ranks: [
      [10, 1],
      [71, 1.5],
      [40, 2],
    ] as [number, number][],
  };
  const anchors = (d: typeof data) => summarize(d, NOW).groups.map((g) => g.anchor);
  // 71 是直接掛在 Feature 底下的 Task：Feature 那一組的位置看它。
  assert.deepEqual(anchors(data), [10, 71, 40, 20, null]);
  // 20 還沒有順序，移到最前面。
  assert.deepEqual(anchors({ ...data, ranks: previewRanks(data.ranks, [20, 10, 40]) }), [20, 10, 40, 71, null]);
});

test("要注意：還沒完成、沒有指派、好幾天沒更新、底下都完成了的上層", () => {
  const data = {
    items: [
      item(11, "Closed"),
      item(12, "Done"),
      item(21, "Active", { assignedTo: null }),
      item(22, "New", { changed: "2026-12-10T08:00:00Z" }),
      item(23, "Closed", { assignedTo: null, changed: "2026-12-01T08:00:00Z" }),
    ],
    links: [
      [11, 10],
      [12, 10],
      [21, 30],
    ] as [number, number][],
    // 上層不在這個 Sprint：另外讀回來的。
    parents: [item(10, "Active", { kind: "User Story" }), item(30, "Active", { kind: "User Story" })],
  };
  const s = summarize(data, NOW);
  const ids = (list: { id: number }[]) => list.map((w) => w.id);
  assert.deepEqual(ids(s.warnings.open), [21, 22]);
  assert.deepEqual(ids(s.warnings.unassigned), [21], "完成的沒有指派不用管");
  assert.deepEqual(ids(s.warnings.stale), [22]);
  assert.deepEqual(ids(s.closable), [10]);
  // 都完成的那組排在後面。
  assert.equal(s.groups[0].parent?.id, 30);
});

test("依人：沒有指派的放最後", () => {
  const people = byPerson([item(1, "Active", { assignedTo: "李大同" }), item(2, "Closed"), item(3, "New", { assignedTo: null }), item(4, "Active")]);
  assert.deepEqual(
    people.map((p) => [p.name, p.items.length, p.done]),
    [
      ["李大同", 1, 0],
      ["王小明", 2, 1],
      [null, 1, 0],
    ],
  );
});

test("還剩幾個工作天：今天到結束日，週末不算", () => {
  assert.equal(workdaysLeft("2026-12-18T00:00:00Z", NOW), 2); // 週四、週五
  assert.equal(workdaysLeft("2026-12-21T00:00:00Z", NOW), 3); // 跨過週末到週一
  assert.equal(workdaysLeft("2026-12-17T00:00:00Z", NOW), 1);
  assert.equal(workdaysLeft("2026-12-16T00:00:00Z", NOW), 0);
  assert.equal(workdaysLeft(null, NOW), null);
});

test("還沒開始的 Sprint：開始日在今天之後；今天開始、已經開始、不知道開始日都不算", () => {
  assert.equal(notStarted({ start: "2026-12-18T00:00:00Z" }, NOW), true);
  assert.equal(notStarted({ start: "2026-12-17T00:00:00Z" }, NOW), false);
  assert.equal(notStarted({ start: "2026-12-01T00:00:00Z" }, NOW), false);
  assert.equal(notStarted({ start: null }, NOW), false);
});

const sprint = (n: number, start: string | null, finish: string | null, current = false) => ({
  id: `s${n}`,
  name: `Sprint ${n}`,
  path: `產品\\Sprint ${n}`,
  start,
  finish,
  current,
});

test("目前的 Sprint 與下一個 Sprint", () => {
  const list = [
    sprint(23, "2026-11-23T00:00:00Z", "2026-12-04T00:00:00Z"),
    sprint(24, "2026-12-07T00:00:00Z", "2026-12-18T00:00:00Z"),
    sprint(25, "2026-12-21T00:00:00Z", "2027-01-01T00:00:00Z"),
  ];
  assert.equal(currentSprint(list, NOW)?.name, "Sprint 24", "沒有標目前的：用日期找");
  assert.equal(currentSprint([{ ...list[0], current: true }, list[1]], NOW)?.name, "Sprint 23");
  assert.equal(nextSprint(list, list[1])?.name, "Sprint 25");
  assert.equal(nextSprint(list, list[2]), null);
  const undated = [sprint(1, null, null), sprint(2, null, null)];
  assert.equal(nextSprint(undated, undated[0])?.name, "Sprint 2");
});

test("區域：選的區域含子區域；沒選是不限", () => {
  assert.equal(inAreas("產品\\前端", ["產品\\前端"]), true);
  assert.equal(inAreas("產品\\前端\\結帳", ["產品\\前端"]), true);
  assert.equal(inAreas("產品\\前端組", ["產品\\前端"]), false, "名字開頭一樣的不算子區域");
  assert.equal(inAreas("產品\\後端", ["產品\\前端"]), false);
  assert.equal(inAreas(null, ["產品\\前端"]), false);
  assert.equal(inAreas(null, []), true);
});

test("只看一部分（區域、只看我）：上層照全部的資料判斷，底下有沒列出的未完成項目時不算可以關閉", () => {
  const data = {
    items: [
      item(1, "Active", { kind: "User Story" }),
      item(2, "Closed", { area: "產品\\前端" }),
      item(3, "Active", { area: "產品\\後端" }),
      item(4, "Closed", { area: "產品\\前端" }),
    ],
    links: [
      [2, 1],
      [3, 1],
    ] as [number, number][],
    parents: [],
  };
  const s = summarize(data, NOW, (w) => inAreas(w.area, ["產品\\前端"]));
  assert.deepEqual(
    s.counted.map((w) => w.id),
    [2, 4],
    "上層（1）不會因為子項目被篩掉就算成一件",
  );
  assert.equal(s.done, 2);
  assert.deepEqual(s.closable, [], "後端的 3 還沒完成：上層不能關");
  assert.deepEqual(
    s.groups.map((g) => [g.parent?.id ?? null, g.items.map((w) => w.id)]),
    [
      [1, [2]],
      [null, [4]],
    ],
  );
});

test("沒有說明：清單上看得到的都算（上層、上層的 Feature、已經完成的），上層的放前面；不知道時不算", () => {
  const data = {
    items: [item(11, "Closed"), item(12, "Active"), item(13, "Removed"), item(20, "New", { kind: "Bug" })],
    links: [
      [11, 10],
      [12, 10],
      [13, 10],
      [10, 5],
    ] as [number, number][],
    parents: [item(10, "Active", { kind: "User Story" }), item(5, "Active", { kind: "Feature" })],
    emptyDescription: [5, 10, 11, 13, 20, 99],
  };
  const s = summarize(data, NOW);
  assert.deepEqual(
    s.warnings.nodesc.map((w) => w.id),
    [5, 10, 11, 20],
  );
  assert.equal(s.groups[0].grand?.id, 5, "Story 所屬的 Feature");
  assert.equal(s.emptyDescription?.has(11), true);
  const unknown = summarize({ ...data, emptyDescription: null }, NOW);
  assert.deepEqual(unknown.warnings.nodesc, []);
  assert.equal(unknown.emptyDescription, null);
});
