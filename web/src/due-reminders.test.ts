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
  minutesLeft,
  minutesOf,
  nextSoonDelay,
  nextWorkday,
  parseNotices,
  queryBefore,
  soonFresh,
  withinLead,
  workdayAhead,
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
      { lead: 1 },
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
    assert.deepEqual(groups(classifyDue([item(1, target)], new Date("2026-12-03T15:50:00Z"), { lead: 1 })), ["1:next"]);
    assert.deepEqual(groups(classifyDue([item(1, target)], new Date("2026-12-03T16:10:00Z"), { lead: 1 })), ["1:today"]);
    assert.equal(localDay(new Date(target)), "2026-12-04");
  });
  // 在洛杉磯（UTC−8）選 12/04 存成 12/04 08:00Z：洛杉磯 12/03 晚上看還是明天。
  inZone("America/Los_Angeles", () => {
    const la = "2026-12-04T08:00:00Z";
    assert.deepEqual(groups(classifyDue([item(1, la)], new Date("2026-12-04T07:00:00Z"), { lead: 1 })), ["1:next"]);
    assert.deepEqual(groups(classifyDue([item(1, la)], new Date("2026-12-04T09:00:00Z"), { lead: 1 })), ["1:today"]);
  });
});

test("有時刻的：顯示時刻，用當地日期分；時刻過了當天仍算今天到期，隔天才過期", () => {
  taipei(() => {
    // 台灣 12/04 22:00 是 UTC 12/04 14:00。
    const deploy = item(1, "2026-12-04T14:00:00Z");
    const at = (iso: string) => classifyDue([deploy], new Date(iso), { lead: 1 })[0];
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
    const early = classifyDue([item(2, "2026-12-03T22:30:00Z")], new Date("2026-12-04T01:00:00Z"), { lead: 1 })[0];
    assert.equal(`${early.when} ${early.day} ${early.time}`, "today 2026-12-04 06:30");
  });
});

test("跨週末：週一到期的在週五提醒；「不提前」就不列", () => {
  taipei(() => {
    const monday = item(1, "2026-12-06T16:00:00Z"); // 台灣 12/07（週一）
    const saturday = item(2, "2026-12-04T16:00:00Z"); // 台灣 12/05（週六）
    const tuesday = item(3, "2026-12-07T16:00:00Z"); // 台灣 12/08（週二）
    const thursday = new Date("2026-12-03T02:00:00Z");
    const friday = new Date("2026-12-04T02:00:00Z");
    assert.deepEqual(groups(classifyDue([monday, saturday, tuesday], thursday, { lead: 1 })), []);
    const list = classifyDue([monday, saturday, tuesday], friday, { lead: 1 });
    assert.deepEqual(groups(list), ["2:next", "1:next"]);
    assert.equal(dueLabel(list[1]), "3 天後到期");
    assert.equal(dueLabel(list[0]), "明天到期");
    assert.deepEqual(groups(classifyDue([monday, saturday], friday, { lead: 0 })), []);
    // 查詢多留兩天：週五查到下週三。
    assert.equal(queryBefore(friday, 1), "2026-12-09");
    assert.equal(queryBefore(thursday, 1), "2026-12-06");
  });
});

test("不再提醒：這一張不再列；目標日期之後被改了就重新算", () => {
  taipei(() => {
    const now = new Date("2026-12-03T02:00:00Z");
    const a = item(1, "2026-12-02T16:00:00Z");
    const b = item(2, "2026-12-02T16:00:00Z");
    const dismissed = { "1": "2026-12-02T16:00:00Z" };
    assert.deepEqual(groups(classifyDue([a, b], now, { lead: 1, dismissed })), ["2:today"]);
    const moved = item(1, "2026-12-03T16:00:00Z");
    assert.deepEqual(groups(classifyDue([moved, b], now, { lead: 1, dismissed })), ["2:today", "1:next"]);
    // 清單上的標記不管「不再提醒」；明天到期的不標。
    assert.equal(dueMark(a, now)?.when, "today");
    assert.equal(dueMark(moved, now), null);
    assert.equal(dueMark(item(3, "2026-12-02T16:00:00Z", "Done"), now), null);
  });
});

test("每天那一次：過了設定的時刻才發，同一張同一天只發一次，隔天再發", () => {
  taipei(() => {
    const list = classifyDue([item(1, "2026-12-02T16:00:00Z"), item(2, "2026-11-30T16:00:00Z")], new Date("2026-12-03T00:00:00Z"), { lead: 1 });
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
    const more = classifyDue([item(1, "2026-12-02T16:00:00Z"), item(3, "2026-12-02T16:00:00Z")], late, { lead: 1 });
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

test("提前 n 個工作天：只算週一到週五，跨週末；0 是不提前", () => {
  assert.equal(workdayAhead("2026-12-03", 0), "2026-12-03");
  assert.equal(workdayAhead("2026-12-05", 0), "2026-12-05"); // 週六當天
  assert.equal(workdayAhead("2026-12-03", 1), "2026-12-04"); // 週四 → 週五
  assert.equal(workdayAhead("2026-12-03", 2), "2026-12-07"); // 週四 → 下週一
  assert.equal(workdayAhead("2026-12-03", 3), "2026-12-08");
  assert.equal(workdayAhead("2026-12-03", 5), "2026-12-10"); // 一週後的週四
  assert.equal(workdayAhead("2026-12-03", 10), "2026-12-17");
  assert.equal(workdayAhead("2026-12-05", 2), "2026-12-08"); // 週六 → 週二
  taipei(() => {
    const monday = item(1, "2026-12-06T16:00:00Z"); // 台灣 12/07（週一）
    const wednesday = item(2, "2026-12-08T16:00:00Z"); // 台灣 12/09（週三）
    const sunday = item(3, "2026-12-05T16:00:00Z"); // 台灣 12/06（週日）
    const all = [monday, wednesday, sunday];
    const day = (d: string) => new Date(`2026-12-${d}T02:00:00Z`);
    // 提前 2 個工作天：週一到期的從上週四起每天都列（週四、週五、週末、週一當天）。
    assert.deepEqual(groups(classifyDue(all, day("02"), { lead: 2 })), []);
    assert.deepEqual(groups(classifyDue(all, day("03"), { lead: 2 })), ["3:next", "1:next"]);
    assert.deepEqual(groups(classifyDue(all, day("04"), { lead: 2 })), ["3:next", "1:next"]);
    assert.deepEqual(groups(classifyDue(all, day("05"), { lead: 2 })), ["3:next", "1:next"]);
    assert.deepEqual(groups(classifyDue(all, day("07"), { lead: 2 })), ["1:today", "3:overdue", "2:next"]);
    const [, far] = classifyDue(all, day("03"), { lead: 2 });
    assert.equal(dueLabel(far), "4 天後到期");
    // 提前 3 個、5 個工作天。
    assert.deepEqual(groups(classifyDue(all, day("03"), { lead: 3 })), ["3:next", "1:next"]);
    assert.deepEqual(groups(classifyDue(all, day("04"), { lead: 3 })), ["3:next", "1:next", "2:next"]);
    assert.deepEqual(groups(classifyDue(all, day("02"), { lead: 5 })), ["3:next", "1:next", "2:next"]);
    // 不提前：當天才列。
    assert.deepEqual(groups(classifyDue(all, day("04"), { lead: 0 })), []);
    assert.deepEqual(groups(classifyDue(all, day("06"), { lead: 0 })), ["3:today"]);
    // 查詢跟著往後推：第 n 個工作天再多留兩天。
    assert.equal(queryBefore(day("03"), 0), "2026-12-05");
    assert.equal(queryBefore(day("03"), 2), "2026-12-09");
    assert.equal(queryBefore(day("03"), 5), "2026-12-12");
    assert.equal(queryBefore(day("03"), 10), "2026-12-19");
    assert.equal(queryBefore(day("05"), 1), "2026-12-09"); // 週六：下一個工作天是週一
  });
});

test("到期前多久：有時刻的才有，同一個目標日期只發一次，過了就不發；各種長度", () => {
  taipei(() => {
    const deploy = item(1, "2026-12-04T14:00:00Z"); // 台灣 22:00
    const dateOnly = item(2, "2026-12-03T16:00:00Z"); // 台灣 12/04 00:00
    const H = 3_600_000;
    const at = (iso: string) => {
      const now = new Date(iso);
      return { now, list: classifyDue([deploy, dateOnly], now, { lead: 1 }) };
    };
    const noon = at("2026-12-04T04:00:00Z");
    assert.deepEqual(soonFresh(noon.list, noon.now, [], H), []);
    assert.equal(nextSoonDelay(noon.list, noon.now, [], H), 9 * H); // 到 21:00 還有 9 小時
    assert.equal(nextSoonDelay(noon.list, noon.now, [], 5 * H), 5 * H); // 提前 5 小時：17:00
    assert.equal(nextSoonDelay(noon.list, noon.now, [], H / 4), 9.75 * H); // 提前 15 分鐘：21:45
    assert.equal(nextSoonDelay(noon.list, noon.now, [], 8 * H), 2 * H);
    assert.deepEqual(soonFresh(noon.list, noon.now, [], 12 * H).map((e) => e.item.id), [1]); // 提前 12 小時：10:00 就過了，補發
    assert.equal(nextSoonDelay(noon.list, noon.now, [], 12 * H), null);
    // 不提醒（0）：沒有，也不排計時器。
    assert.deepEqual(soonFresh(noon.list, noon.now, [], 0), []);
    assert.equal(nextSoonDelay(noon.list, noon.now, [], 0), null);
    const five = at("2026-12-04T09:00:00Z"); // 17:00
    assert.deepEqual(soonFresh(five.list, five.now, [], 5 * H).map((e) => e.item.id), [1]);
    assert.equal(minutesLeft(five.list.find((e) => e.item.id === 1)!, five.now), 300);
    assert.deepEqual(soonFresh(five.list, five.now, [], 4 * H), []);
    const soon = at("2026-12-04T13:05:00Z"); // 21:05
    assert.deepEqual(soonFresh(soon.list, soon.now, [], H).map((e) => e.item.id), [1]);
    assert.equal(minutesLeft(soon.list.find((e) => e.item.id === 1)!, soon.now), 55);
    assert.deepEqual(soonFresh(soon.list, soon.now, [], H / 2), []);
    assert.deepEqual(soonFresh(soon.list, soon.now, ["1@2026-12-04T14:00:00Z"], H), []);
    assert.equal(nextSoonDelay(soon.list, soon.now, [], H), null);
    // 目標日期改了：重新算。
    assert.equal(soonFresh(soon.list, soon.now, ["1@2026-12-04T12:00:00Z"], H).length, 1);
    const passed = at("2026-12-04T14:10:00Z"); // 22:10：過了
    assert.deepEqual(soonFresh(passed.list, passed.now, [], 12 * H), []);
    assert.equal(minutesLeft({ at: passed.now.getTime() + 10_000 }, passed.now), 1);
  });
});

test("設定改長之後補發：那個時刻已經過了但還沒到期、還沒發過的才發；發過的不再發", () => {
  taipei(() => {
    const H = 3_600_000;
    const deploy = item(1, "2026-12-04T14:00:00Z"); // 台灣 22:00
    const now = new Date("2026-12-04T10:00:00Z"); // 18:00，還有 4 小時
    const list = classifyDue([deploy], now, { lead: 1 });
    // 原本提前 1 小時：還沒到，排在 3 小時後。
    assert.deepEqual(soonFresh(list, now, [], H), []);
    assert.equal(nextSoonDelay(list, now, [], H), 3 * H);
    // 改成 5 小時（17:00 已經過了、還沒到期）：這一次就補發，不再排計時器。
    assert.deepEqual(soonFresh(list, now, [], 5 * H).map((e) => e.item.id), [1]);
    assert.equal(nextSoonDelay(list, now, [], 5 * H), null);
    // 已經發過（例如 1 小時前那一次發了）再改長：不重發。
    assert.deepEqual(soonFresh(list, now, ["1@2026-12-04T14:00:00Z"], 5 * H), []);
  });
});

test("不提前、明天一早到期：進到「到期前多久」的時間裡就列出來；每天那一次不含它", () => {
  taipei(() => {
    const H = 3_600_000;
    const morning = item(1, "2026-12-04T00:00:00Z"); // 台灣 12/04 08:00
    const dateOnly = item(2, "2026-12-03T16:00:00Z"); // 台灣 12/04 00:00
    const afternoon = new Date("2026-12-03T08:00:00Z"); // 12/03 16:00
    const evening = new Date("2026-12-03T12:30:00Z"); // 12/03 20:30
    assert.deepEqual(groups(classifyDue([morning, dateOnly], afternoon, { lead: 0, soonMs: 12 * H })), []);
    const list = classifyDue([morning, dateOnly], evening, { lead: 0, soonMs: 12 * H });
    assert.deepEqual(groups(list), ["1:next"]);
    assert.equal(dueLabel(list[0]), "明天 08:00 到期");
    assert.equal(withinLead(list[0], evening, 0), false);
    assert.equal(withinLead(list[0], evening, 1), true);
    // 排計時器用的清單：還沒到期的都在。
    const all = classifyDue([morning, dateOnly], afternoon, { lead: 0, all: true });
    assert.deepEqual(groups(all), ["2:next", "1:next"]);
    assert.equal(nextSoonDelay(all, afternoon, [], 12 * H), 4 * H);
    const [today] = classifyDue([item(3, "2026-12-02T16:00:00Z")], evening, { lead: 0 });
    assert.equal(withinLead(today, evening, 0), true);
  });
});

test("鈴鐺：數字、每天的已讀識別、保留最近的通知", () => {
  assert.deepEqual([0, 1, 99, 100].map(badgeText), ["", "1", "99", "99+"]);
  taipei(() => {
    const [e] = classifyDue([item(5, "2026-12-01T16:00:00Z")], new Date("2026-12-03T02:00:00Z"), { lead: 1 });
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
