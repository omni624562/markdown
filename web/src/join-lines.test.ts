import assert from "node:assert/strict";
import { test } from "node:test";
import { joinLines, linesToJoin, separatorText } from "./join-lines.ts";

test("用自訂的符號接成一行：前後空白去掉、空白行略過，結尾不會多一個符號", () => {
  assert.equal(joinLines("a\nb\nc\nd\ne\nf\n", ", "), "a, b, c, d, e, f");
  assert.equal(joinLines("  王小明 \r\n\r\n李大同\n   \n陳美玲", "、"), "王小明、李大同、陳美玲");
  assert.equal(joinLines("a\nb", ""), "ab");
  assert.deepEqual(linesToJoin("\n\n"), []);
});

test("連接符號：\\t 是 Tab、\\n 是換行、\\\\ 是反斜線，空白保留", () => {
  assert.equal(separatorText("\\t"), "\t");
  assert.equal(separatorText(" | "), " | ");
  assert.equal(separatorText("\\\\n"), "\\n");
  assert.equal(joinLines("a\nb", separatorText(",\\n")), "a,\nb");
});
