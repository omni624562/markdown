import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { favoritePeople, forgetPerson, isPinned, matchPeople, recordAssigned, RECENT_SHOWN, setPinned } from "./assign-favorites.ts";

const S = "https://ado.test/c";
const p = (n: number) => ({ name: `成員${n}`, unique: `user${n}@contoso.test` });

// node 沒有 localStorage：每個測試給一個新的。
beforeEach(() => {
  const data = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
    key: (i: number) => [...data.keys()][i] ?? null,
    get length() {
      return data.size;
    },
  };
});

test("指派過的人自動記下：次數多的在前，同樣多時最近的在前；最多列 5 位", () => {
  for (let i = 1; i <= 7; i++) recordAssigned(S, p(i), i);
  recordAssigned(S, p(2), 100);
  recordAssigned(S, p(2), 101);
  recordAssigned(S, p(5), 102);
  const names = favoritePeople(S).map((x) => x.name);
  assert.equal(names.length, RECENT_SHOWN);
  assert.deepEqual(names, ["成員2", "成員5", "成員7", "成員6", "成員4"]);
});

test("固定的排最前面、不受 5 位的限制；取消固定後回到最近的裡面", () => {
  for (let i = 1; i <= 6; i++) recordAssigned(S, p(i), i);
  setPinned(S, p(1), true);
  setPinned(S, { name: "王小明", unique: "ming@contoso.test" }, true);
  const list = favoritePeople(S);
  assert.deepEqual(list.slice(0, 2).map((x) => x.name).sort(), ["成員1", "王小明"].sort());
  assert.equal(list.length, 2 + RECENT_SHOWN);
  assert.equal(isPinned(S, p(1).unique), true);
  setPinned(S, p(1), false);
  assert.equal(isPinned(S, p(1).unique), false);
  assert.equal(favoritePeople(S).filter((x) => x.pinned).length, 1);
});

test("拿掉之後不再列出；依伺服器分開記", () => {
  recordAssigned(S, p(1));
  recordAssigned(S, p(2));
  forgetPerson(S, p(1).unique);
  assert.deepEqual(favoritePeople(S).map((x) => x.name), ["成員2"]);
  assert.deepEqual(favoritePeople("https://tfs/other"), []);
});

test("打字篩選名稱或帳號", () => {
  const list = [
    { name: "林志豪", unique: "hao@contoso.test" },
    { name: "李大同", unique: "datong@contoso.test" },
  ];
  assert.deepEqual(matchPeople(list, "林").map((x) => x.name), ["林志豪"]);
  assert.deepEqual(matchPeople(list, "DATONG").map((x) => x.name), ["李大同"]);
  assert.equal(matchPeople(list, " ").length, 2);
});
