import assert from "node:assert/strict";
import { test } from "node:test";
import {
  addDailySent,
  addNotices,
  badgeText,
  classifyDue,
  dailyDelay,
  dailyFresh,
  dueLabel,
  dueMark,
  dueReadKey,
  localDay,
  minutesOf,
  nextSoonDelay,
  nextWorkday,
  parseNotices,
  queryBefore,
  soonFresh,
  type NoticeEntry,
} from "./due-reminders.ts";

/** 在指定的時區執行（Date 的當地時間跟著換）。 */
function inZone<T>(zone: string, run: () => T): T {
  const before = process.env.TZ;
  process.env.TZ = zone;
  try {
    return run();
  } finally {
    if (before === undefined) delete process.env.TZ;
    else process.env.TZ = before;
  }
}
const taipei = <T>(run: () => T) => inZone("Asia/Taipei", run);
const item = (id: number, targetDate: string | null, state = "Active") => ({ id, state, targetDate, title: `項目 ${id}`, kind: "Task" });
const groups = (list: { item: { id: number }; when: string }[]) => list.map((e) => `${e.item.id}:${e.when}`);

test("下一個工作天：週五、週六、週日的下一個工作天都是週一", () => {
  assert.equal(nextWorkday("2026-12-03"), "2026-12-04"); // 週四 → 週五
  assert.equal(nextWorkday("2026-12-04"), "2026-12-07"); // 週五 → 週一
  assert.equal(nextWorkday("2026-12-05"), "2026-12-07"); // 週六
  assert.equal(nextWorkday("2026-12-06"), "2026-12-07"); // 週日
  assert.equal(nextWorkday("2026-12-31"), "2027-01-01"); // 跨年（週四 → 週五）
});

test("分成今天、過期、下一個工作天：用當地日期，已結束的不算", () => {
  taipei(() => {
    // 台灣時間 2026-12-03（週四）10:30。
    const now = new Date("2026-12-03T02:30:00Z");
    const list = classifyDue(
      [
        item(1, "2026-12-02T16:00:00Z"), // 台灣 12/03 00:00：今天
        item(2, "2026-12-03T16:00:00Z"), // 台灣 12/04：明天
        item(3, "2026-11-30T16:00:00Z"), // 台灣 12/01：過期 2 天
        item(4, "2026-12-04T16:00:00Z"), // 台灣 12/05：還早
        item(5, "2026-12-02T16:00:00Z", "Closed"),
        item(6, "2026-12-02T16:00:00Z", "已完成"),
        item(7, "2026-12-02T16:00:00Z", "Removed"),
        item(8, null),
        item(9, "不是日期"),
        item(10, "2026-12-01T16:00:00Z"), // 台灣 12/02：過期 1 天
      ],
      now,
      { before: true },
    );
    assert.deepEqual(groups(list), ["1:today", "3:overdue", "10:overdue", "2:next"]);
    assert.deepEqual(list.map((e) => e.days), [0, -2, -1, 1]);
    assert.equal(list[0].day, "2026-12-03");
    assert.equal(list[0].time, null);
  });
});

test("時區：台灣時間 12/04 的目標日期不會被算成 12/03", () => {
  // 伺服器上是 2026-12-03T16:00:00Z（台灣 12/04 00:00）。
  const target = "2026-12-03T16:00:00Z";
  taipei(() => {
    // 台灣 12/03 23:50：還是「明天」；台灣 12/04 00:10：今天（UTC 還在 12/03）。
    assert.deepEqual(groups(classifyDue([item(1, target)], new Date("2026-12-03T15:50:00Z"), { before: true })), ["1:next"]);
    assert.deepEqual(groups(classifyDue([item(1, target)], new Date("2026-12-03T16:10:00Z"), { before: true })), ["1:today"]);
    assert.equal(localDay(new Date(target)), "2026-12-04");
  });
  // 在洛杉磯（UTC−8）選 12/04 存成 12/04 08:00Z：洛杉磯 12/03 晚上看還是明天。
  inZone("America/Los_Angeles", () => {
    const la = "2026-12-04T08:00:00Z";
    assert.deepEqual(groups(classifyDue([item(1, la)], new Date("2026-12-04T07:00:00Z"), { before: true })), ["1:next"]);
    assert.deepEqual(groups(classifyDue([item(1, la)], new Date("2026-12-04T09:00:00Z"), { before: true })), ["1:today"]);
  });
});

test("有時刻的：顯示時刻，用當地日期分；時刻過了當天仍算今天到期，隔天才過期", () => {
  taipei(() => {
    // 台灣 12/04 22:00 是 UTC 12/04 14:00。
    const deploy = item(1, "2026-12-04T14:00:00Z");
    const at = (iso: string) => classifyDue([deploy], new Date(iso), { before: true })[0];
    const morning = at("2026-12-04T01:00:00Z"); // 台灣 12/04 09:00
    assert.equal(morning.when, "today");
    assert.equal(morning.time, "22:00");
    assert.equal(dueLabel(morning), "今天 22:00 到期");
    const late = at("2026-12-04T15:30:00Z"); // 台灣 12/04 23:30：時刻過了
    assert.equal(late.when, "today");
    const nextDay = at("2026-12-04T16:30:00Z"); // 台灣 12/05 00:30
    assert.equal(nextDay.when, "overdue");
    assert.equal(dueLabel(nextDay), "過期 1 天");
    const before = at("2026-12-03T02:00:00Z"); // 台灣 12/03
    assert.equal(dueLabel(before), "明天 22:00 到期");
    // 台灣 12/04 06:30（UTC 12/03 22:30）也有時刻，一樣算在 12/04。
    const early = classifyDue([item(2, "2026-12-03T22:30:00Z")], new Date("2026-12-04T01:00:00Z"), { before: true })[0];
    assert.equal(`${early.when} ${early.day} ${early.time}`, "today 2026-12-04 06:30");
  });
});

test("跨週末：週一到期的在週五提醒；關掉「前一個工作天也提醒」就不列", () => {
  taipei(() => {
    const monday = item(1, "2026-12-06T16:00:00Z"); // 台灣 12/07（週一）
    const saturday = item(2, "2026-12-04T16:00:00Z"); // 台灣 12/05（週六）
    const tuesday = item(3, "2026-12-07T16:00:00Z"); // 台灣 12/08（週二）
    const thursday = new Date("2026-12-03T02:00:00Z");
    const friday = new Date("2026-12-04T02:00:00Z");
    assert.deepEqual(groups(classifyDue([monday, saturday, tuesday], thursday, { before: true })), []);
    const list = classifyDue([monday, saturday, tuesday], friday, { before: true });
    assert.deepEqual(groups(list), ["2:next", "1:next"]);
    assert.equal(dueLabel(list[1]), "3 天後到期");
    assert.equal(dueLabel(list[0]), "明天到期");
    assert.deepEqual(groups(classifyDue([monday, saturday], friday, { before: false })), []);
    // 查詢多留兩天：週五查到下週三。
    assert.equal(queryBefore(friday), "2026-12-09");
    assert.equal(queryBefore(thursday), "2026-12-06");
  });
});

test("不再提醒：這一張不再列；目標日期之後被改了就重新算", () => {
  taipei(() => {
    const now = new Date("2026-12-03T02:00:00Z");
    const a = item(1, "2026-12-02T16:00:00Z");
    const b = item(2, "2026-12-02T16:00:00Z");
    const dismissed = { "1": "2026-12-02T16:00:00Z" };
    assert.deepEqual(groups(classifyDue([a, b], now, { before: true, dismissed })), ["2:today"]);
    const moved = item(1, "2026-12-03T16:00:00Z");
    assert.deepEqual(groups(classifyDue([moved, b], now, { before: true, dismissed })), ["2:today", "1:next"]);
    // 清單上的標記不管「不再提醒」；明天到期的不標。
    assert.equal(dueMark(a, now)?.when, "today");
    assert.equal(dueMark(moved, now), null);
    assert.equal(dueMark(item(3, "2026-12-02T16:00:00Z", "Done"), now), null);
  });
});

test("每天那一次：過了設定的時刻才發，同一張同一天只發一次，隔天再發", () => {
  taipei(() => {
    const list = classifyDue([item(1, "2026-12-02T16:00:00Z"), item(2, "2026-11-30T16:00:00Z")], new Date("2026-12-03T00:00:00Z"), { before: true });
    const early = new Date("2026-12-03T00:59:00Z"); // 台灣 08:59
    const nine = new Date("2026-12-03T01:00:00Z"); // 台灣 09:00
    const late = new Date("2026-12-03T02:30:00Z"); // 台灣 10:30 才開機
    assert.deepEqual(dailyFresh(list, early, "09:00", null), []);
    assert.equal(dailyFresh(list, nine, "09:00", null).length, 2);
    assert.equal(dailyFresh(list, late, "09:00", null).length, 2);
    assert.equal(dailyFresh(list, early, "08:30", null).length, 2);
    const sent = addDailySent(null, nine, [1, 2]);
    assert.deepEqual(sent, { day: "2026-12-03", ids: [1, 2] });
    assert.deepEqual(dailyFresh(list, late, "09:00", sent), []);
    // 後來才多一張：只發新的那一張。
    const more = classifyDue([item(1, "2026-12-02T16:00:00Z"), item(3, "2026-12-02T16:00:00Z")], late, { before: true });
    assert.deepEqual(dailyFresh(more, late, "09:00", sent).map((e) => e.item.id), [3]);
    assert.deepEqual(addDailySent(sent, late, [3]).ids, [1, 2, 3]);
    // 隔天：過期的再提醒一次。
    const tomorrow = new Date("2026-12-04T01:30:00Z");
    assert.equal(dailyFresh(list, tomorrow, "09:00", sent).length, 2);
    assert.deepEqual(addDailySent(sent, tomorrow, [1]), { day: "2026-12-04", ids: [1] });
    assert.equal(minutesOf("09:30"), 570);
    assert.equal(minutesOf("亂寫"), 540);
    assert.equal(dailyDelay(early, "09:00"), 60_000);
    assert.equal(dailyDelay(late, "09:00"), null);
  });
});

test("到期前 1 小時：有時刻的才有，同一個目標日期只發一次，過了就不發", () => {
  taipei(() => {
    const deploy = item(1, "2026-12-04T14:00:00Z"); // 台灣 22:00
    const dateOnly = item(2, "2026-12-03T16:00:00Z"); // 台灣 12/04 00:00
    const at = (iso: string) => {
      const now = new Date(iso);
      return { now, list: classifyDue([deploy, dateOnly], now, { before: true }) };
    };
    const noon = at("2026-12-04T04:00:00Z");
    assert.deepEqual(soonFresh(noon.list, noon.now, []), []);
    assert.equal(nextSoonDelay(noon.list, noon.now, []), 9 * 3_600_000); // 到 21:00 還有 9 小時
    const soon = at("2026-12-04T13:05:00Z"); // 21:05
    assert.deepEqual(soonFresh(soon.list, soon.now, []).map((e) => e.item.id), [1]);
    assert.deepEqual(soonFresh(soon.list, soon.now, ["1@2026-12-04T14:00:00Z"]), []);
    assert.equal(nextSoonDelay(soon.list, soon.now, []), null);
    // 目標日期改了：重新算。
    assert.equal(soonFresh(soon.list, soon.now, ["1@2026-12-04T12:00:00Z"]).length, 1);
    const passed = at("2026-12-04T14:10:00Z"); // 22:10：過了
    assert.deepEqual(soonFresh(passed.list, passed.now, []), []);
  });
});

test("鈴鐺：數字、每天的已讀識別、保留最近的通知", () => {
  assert.deepEqual([0, 1, 99, 100].map(badgeText), ["", "1", "99", "99+"]);
  taipei(() => {
    const [e] = classifyDue([item(5, "2026-12-01T16:00:00Z")], new Date("2026-12-03T02:00:00Z"), { before: true });
    assert.equal(dueReadKey(e, new Date("2026-12-03T02:00:00Z")), "due:5:2026-12-03");
    assert.equal(dueReadKey(e, new Date("2026-12-04T02:00:00Z")), "due:5:2026-12-04");
  });
  const n = (key: string, title = key): NoticeEntry => ({ key, type: "assigned", title, at: "2026-12-03T00:00:00Z", id: 1, kind: "Task" });
  const log = addNotices([n("a"), n("b")], [n("c"), n("a", "新的")]);
  assert.deepEqual(log.map((e) => `${e.key}:${e.title}`), ["c:c", "a:新的", "b:b"]);
  assert.equal(addNotices(log, [n("d")], 2).length, 2);
  assert.deepEqual(parseNotices(JSON.stringify([n("a"), { key: 1 }, null, { key: "x", title: "y", type: "別的" }])).map((e) => e.key), ["a"]);
  assert.deepEqual(parseNotices("壞掉"), []);
});
