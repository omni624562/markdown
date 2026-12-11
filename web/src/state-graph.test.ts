import assert from "node:assert/strict";
import { test } from "node:test";
import type { AdoWorkItemRevision } from "./desktop.ts";
import {
  calendarDays,
  stateSteps,
  stayedDays,
  untilMidnight,
} from "./state-graph.ts";

const rev = (
  n: number,
  date: string,
  author: string,
  fields: [string, string | null, string | null][],
): AdoWorkItemRevision => ({
  rev: n,
  author,
  date,
  fields: fields.map(([field, old, nw]) => ({
    field,
    old,
    new: nw,
    long: false,
  })),
  comment: null,
  added: [],
  removed: [],
});

// 修改紀錄新的在前（和伺服器讀到的一樣）。
const history = [
  rev(6, "2026-11-26T02:00:00Z", "李大同", [
    ["System.State", "Resolved", "Active"],
    ["System.Reason", "Code complete", "Rejected by QA"],
  ]),
  rev(5, "2026-11-25T09:00:00Z", "王小明", [
    ["System.Title", "舊標題", "產品首頁效能調整"],
  ]),
  rev(4, "2026-11-25T02:00:00Z", "王小明", [
    ["System.State", "Active", "Resolved"],
    ["System.Reason", null, "Code complete"],
  ]),
  rev(2, "2026-11-19T02:00:00Z", "王小明", [
    ["System.State", "New", "Active"],
    ["System.Reason", "New", "Implementation started"],
  ]),
  rev(1, "2026-11-16T02:00:00Z", "李大同", [
    ["System.State", null, "New"],
    ["System.Reason", null, "New"],
    ["System.Title", null, "舊標題"],
  ]),
];

test("只挑狀態有變的那幾次，舊的在前；每個狀態停多久，目前的算到現在", () => {
  const steps = stateSteps(history, Date.parse("2026-12-04T02:00:00Z"));
  assert.deepEqual(
    steps.map((s) => [
      s.state,
      s.reason,
      s.who,
      stayedDays(s.stayed),
      s.current,
    ]),
    [
      ["New", "New", "李大同", 3, false],
      ["Active", "Implementation started", "王小明", 6, false],
      ["Resolved", "Code complete", "王小明", 1, false],
      ["Active", "Rejected by QA", "李大同", 8, true],
    ],
  );
});

test("沒有日期、狀態是空的略過；沒有改過狀態時是空的；時間倒退不算負的", () => {
  assert.deepEqual(stateSteps([], 0), []);
  const odd = [
    rev(3, "2026-11-20T00:00:00Z", "王小明", [["System.State", "New", ""]]),
    rev(2, "", "王小明", [["System.State", "New", "Active"]]),
    rev(1, "2026-11-16T00:00:00Z", "李大同", [["System.State", null, "New"]]),
  ];
  const steps = stateSteps(odd, Date.parse("2026-11-10T00:00:00Z"));
  assert.deepEqual(
    steps.map((s) => [s.state, s.stayed, s.current]),
    [["New", 0, true]],
  );
  assert.equal(stayedDays(86_399_999), 0);
});

test("隔了幾個日曆天：昨天晚上到今天早上是 1，不管差幾小時；下一個午夜", () => {
  const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).getTime();
  assert.equal(calendarDays(at(10, 15), at(11, 11, 51)), 1);
  assert.equal(calendarDays(at(11, 0, 5), at(11, 23, 59)), 0);
  assert.equal(calendarDays(at(8, 23), at(11, 1)), 3);
  assert.equal(calendarDays(new Date(2026, 11, 31, 22).getTime(), new Date(2027, 0, 1, 8).getTime()), 1);
  assert.equal(calendarDays(at(11, 9), at(10, 9)), 0, "時間倒退不算負的");
  assert.equal(untilMidnight(at(11, 23, 30)), 30 * 60_000);
});
