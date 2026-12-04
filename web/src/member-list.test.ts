import assert from "node:assert/strict";
import { test } from "node:test";
import { MEMBER_LIMIT, memberList, sanitize } from "./settings.ts";

test("我的成員：整理名字（空白、重複、太長、不是字串的略過），最多 50 位", () => {
  assert.deepEqual(memberList([" 王小明 ", "李大同", "王小明", "", 3, null, "WANG", "wang", "a".repeat(101), "有\n換行"]), ["王小明", "李大同", "WANG"]);
  assert.equal(memberList("王小明"), null);
  assert.equal(memberList(Array.from({ length: 80 }, (_, i) => `成員${i}`))?.length, MEMBER_LIMIT);
});

test("設定裡的「我的成員」：預設是空的；格式不對時用預設值", () => {
  assert.deepEqual(sanitize({}).settings.adoMembers, []);
  assert.deepEqual(sanitize({ adoMembers: ["王小明", " 李大同 "] }).settings.adoMembers, ["王小明", "李大同"]);
  assert.deepEqual(sanitize({ adoMembers: "王小明" }).settings.adoMembers, []);
});
