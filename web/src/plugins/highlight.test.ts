import assert from "node:assert/strict";
import { test } from "node:test";
import { chunkText } from "./highlight.ts";

const rows = (p: string) => p.split("\n").length - (p.endsWith("\n") ? 1 : 0);

test("chunkText：每段固定行數，接起來和原本一模一樣", () => {
  const text = Array.from({ length: 10 }, (_, i) => `line ${i}`).join("\n");
  const parts = chunkText(text, 4);
  assert.deepEqual(parts.map((p) => rows(p.text)), [4, 4, 2]);
  assert.ok(parts.every((p) => !p.long && p.clean));
  assert.equal(parts.map((p) => p.text).join(""), text);
  assert.equal(chunkText(`${text}\n`, 5).map((p) => p.text).join(""), `${text}\n`);
  assert.deepEqual(chunkText("a\nb\n", 2).map((p) => p.text), ["a\nb\n"]);
  assert.deepEqual(chunkText("", 2), []);
  assert.deepEqual(chunkText("沒有換行", 2).map((p) => p.text), ["沒有換行"]);
});

test("chunkText：很長的一行照長度切，盡量切在 }, 和 >< 後面；切不乾淨的不上色", () => {
  const json = `[${Array.from({ length: 50 }, (_, i) => `{"id":${i},"name":"項目 ${i}"}`).join(",")}]`;
  const parts = chunkText(`前一行\n${json}\n後一行\n`, 200, 100);
  assert.equal(parts.map((p) => p.text).join(""), `前一行\n${json}\n後一行\n`);
  const long = parts.filter((p) => p.long);
  assert.ok(long.length > 5);
  assert.ok(long.every((p) => p.clean), "每一段都切在邊界上");
  assert.ok(long.slice(0, -1).every((p) => p.text.endsWith("},")), JSON.stringify(long.slice(0, 3)));
  assert.ok(long.every((p) => p.text.length <= 100));
  assert.deepEqual([parts[0], parts.at(-1)], [{ text: "前一行\n", long: false, clean: true }, { text: "後一行\n", long: false, clean: true }]);
  // 找不到邊界（一個超長的字串）：照長度硬切，前後兩段都不上色。
  const hard = chunkText("x".repeat(250), 200, 100);
  assert.deepEqual(hard.map((p) => [p.text.length, p.long, p.clean]), [[100, true, false], [100, true, false], [50, true, false]]);
  // 很多短行但總長超過上限：也會提早換段。
  assert.ok(chunkText(Array.from({ length: 30 }, () => "y".repeat(40)).join("\n"), 200, 100).length > 5);
});
