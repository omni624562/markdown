import assert from "node:assert/strict";
import { test } from "node:test";
import { addNotices, collapse, dropNotices, mergeNotices, noticeCount, noticeKeys, noticeUnread, type NoticeEntry, parseNotices, settleNotices, tidyNotices } from "./notice-list.ts";

const now = new Date("2026-12-03T10:00:00Z");
/** 幾小時前（ISO）。 */
const ago = (hours: number) => new Date(now.getTime() - hours * 3_600_000).toISOString();
const wi = (id: number, type: "assigned" | "updated", hours: number, title = `工作 ${id}`): NoticeEntry => ({
  key: type === "assigned" ? `wi:${id}` : `wi:${id}@${ago(hours)}`,
  type,
  title,
  at: ago(hours),
  id,
  kind: "Task",
});
const label = (n: NoticeEntry) => `${n.id}:${n.type}:${noticeCount(n)}`;

test("同一張工作項目只留一筆：種類用最早的、記幾次、時間與標題用最近的", () => {
  const list = mergeNotices([wi(1, "updated", 3, "新的標題"), wi(1, "assigned", 4), wi(2, "updated", 8), wi(1, "updated", 2, "最新的標題")]);
  assert.deepEqual(list.map(label), ["1:assigned:3", "2:updated:1"]);
  assert.equal(list[0].title, "最新的標題");
  assert.equal(list[0].at, ago(2));
  assert.equal(list[0].since, ago(4));
  assert.deepEqual(noticeKeys(list[0]), [wi(1, "assigned", 4).key, wi(1, "updated", 3).key, wi(1, "updated", 2).key]);
  // 只有更新的：種類是「有更新」，幾次都算。
  assert.deepEqual(mergeNotices([wi(5, "updated", 1), wi(5, "updated", 5), wi(5, "updated", 9)]).map(label), ["5:updated:3"]);
});

test("照時間排，最新的在上面（不管哪一批收到的）", () => {
  let log = addNotices([], [wi(1, "updated", 3), wi(2, "assigned", 8)]);
  log = addNotices(log, [wi(3, "assigned", 13 * 24), wi(4, "assigned", 4), wi(5, "updated", 0.5)]);
  assert.deepEqual(log.map((n) => n.id), [5, 1, 4, 2, 3]);
});

test("同一次（同一個識別）再收到不會多算一次；合併過的再合併不變", () => {
  const once = addNotices([wi(1, "assigned", 4)], [wi(1, "updated", 2)]);
  const twice = addNotices(once, [wi(1, "updated", 2)]);
  assert.deepEqual(twice.map(label), ["1:assigned:2"]);
  assert.deepEqual(mergeNotices(twice), twice);
});

test("有一次沒讀就算沒讀；全部讀了才算已讀", () => {
  const [n] = mergeNotices([wi(1, "assigned", 4), wi(1, "updated", 2)]);
  assert.equal(noticeUnread(n, new Set([wi(1, "assigned", 4).key])), true);
  assert.equal(noticeUnread(n, new Set(noticeKeys(n))), false);
  // 舊的紀錄沒有 keys：看它自己的識別。
  assert.equal(noticeUnread(wi(2, "assigned", 1), new Set(["wi:2"])), false);
});

test("清理：已讀而且超過 7 天的丟掉；沒讀的、7 天以內的留著", () => {
  const old = wi(1, "assigned", 8 * 24);
  const oldUnread = wi(2, "assigned", 13 * 24);
  const recent = wi(3, "updated", 6 * 24);
  const read = new Set([old.key, recent.key]);
  assert.deepEqual(tidyNotices([old, oldUnread, recent], read, now).map((n) => n.id), [3, 2]);
  // 一張裡最近一次在 7 天以內：整張留著。
  const merged = [wi(4, "assigned", 10 * 24), wi(4, "updated", 2)];
  assert.deepEqual(tidyNotices(merged, new Set(merged.map((n) => n.key)), now).map(label), ["4:assigned:2"]);
});

test("超過上限：先丟最舊的已讀，沒讀的盡量留", () => {
  const list = Array.from({ length: 8 }, (_, i) => wi(i + 1, "assigned", i + 1));
  // 1、2、7 已讀；上限 6：丟掉已讀裡最舊的 7、2，沒讀的（8 最舊）都留著。
  const read = new Set([list[0].key, list[1].key, list[6].key]);
  assert.deepEqual(tidyNotices(list, read, now, 6).map((n) => n.id), [1, 3, 4, 5, 6, 8]);
  // 上限 4：已讀的全丟了還不夠，再丟沒讀裡最舊的 8。
  assert.deepEqual(tidyNotices(list, read, now, 4).map((n) => n.id), [3, 4, 5, 6]);
  // 全都沒讀：留最新的。
  assert.deepEqual(tidyNotices(list, new Set(), now, 3).map((n) => n.id), [1, 2, 3]);
});

test("每一組先列 5 項，其餘收起來；展開時全部；剛好 5 項不收", () => {
  const rows = [1, 2, 3, 4, 5, 6, 7, 8];
  assert.deepEqual(collapse(rows, false), { shown: [1, 2, 3, 4, 5], hidden: 3 });
  assert.deepEqual(collapse(rows, true), { shown: rows, hidden: 0 });
  assert.deepEqual(collapse(rows.slice(0, 5), false), { shown: [1, 2, 3, 4, 5], hidden: 0 });
  assert.deepEqual(collapse([], false), { shown: [], hidden: 0 });
});

test("讀存下來的：舊版每一次各一筆的合併、格式不對的略過", () => {
  const raw = JSON.stringify([wi(1, "updated", 3), wi(2, "updated", 8), wi(1, "assigned", 4), { key: 1 }, null, { key: "x", title: "y", type: "別的" }, { ...wi(3, "assigned", 1), keys: [1, 2], since: 5 }]);
  const list = parseNotices(raw);
  assert.deepEqual(list.map(label), ["3:assigned:1", "1:assigned:2", "2:updated:1"]);
  assert.equal(list[0].keys, undefined, "壞掉的 keys 不用");
  assert.equal(list[0].since, undefined);
  assert.deepEqual(parseNotices("壞掉"), []);
  assert.deepEqual(parseNotices(null), []);
  // 存了再讀回來一樣。
  assert.deepEqual(parseNotices(JSON.stringify(list)), list);
});

test("已經結束：同一張的那一筆寫出原因，回傳要算已讀的識別", () => {
  const two = addNotices([], [wi(1, "updated", 5), wi(1, "updated", 2)]);
  const list = [...two, wi(2, "assigned", 1)];
  const { list: out, keys } = settleNotices(list, 1, "已完成");
  assert.equal(out.find((n) => n.id === 1)?.note, "已完成");
  assert.equal(out.find((n) => n.id === 2)?.note, undefined);
  assert.deepEqual(keys.sort(), noticeKeys(two[0]).sort());
  assert.equal(keys.length, 2);
  // 沒有這一張：不變。
  assert.deepEqual(settleNotices(list, 9, "已完成"), { list, keys: [] });
  // 存了再讀回來還在；格式不對的拿掉。
  assert.equal(parseNotices(JSON.stringify(out)).find((n) => n.id === 1)?.note, "已完成");
  assert.equal(parseNotices(JSON.stringify([{ ...wi(3, "assigned", 1), note: 5 }]))[0].note, undefined);
});

test("改派給別人：同一張的那一筆拿掉，回傳要算已讀的識別；以前存的「已改派給」讀進來時拿掉", () => {
  const two = addNotices([], [wi(1, "updated", 5), wi(1, "updated", 2)]);
  const list = [...two, wi(2, "assigned", 1)];
  const { list: out, keys } = dropNotices(list, 1);
  assert.deepEqual(out.map((n) => n.id), [2]);
  assert.deepEqual(keys.sort(), noticeKeys(two[0]).sort());
  assert.deepEqual(dropNotices(list, 9), { list, keys: [] });
  const old = [{ ...wi(3, "updated", 1), note: "已改派給 李大同" }, { ...wi(4, "updated", 1), note: "已取消指派" }, { ...wi(5, "updated", 1), note: "Reassigned to 李大同" }, wi(6, "assigned", 1)];
  assert.deepEqual(parseNotices(JSON.stringify(old)).map((n) => n.id), [6]);
});

test("以前存的「Wiki 頁面被改了」讀進來時丟掉（已經不再通知 Wiki 頁面）", () => {
  const old = [{ key: "wiki:p1@v2", type: "wiki", title: "安裝說明", at: ago(1), tab: "p1" }, wi(1, "assigned", 2)];
  assert.deepEqual(parseNotices(JSON.stringify(old)).map(label), ["1:assigned:1"]);
});
