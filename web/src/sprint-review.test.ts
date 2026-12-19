import assert from "node:assert/strict";
import { test } from "node:test";
import { byPerson, currentSprint, nextSprint, summarize, workdaysLeft } from "./sprint-review.ts";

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
