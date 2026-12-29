import assert from "node:assert/strict";
import { test } from "node:test";
import { chunkLines } from "./highlight.ts";

test("chunkLines：每段固定行數，接起來和原本一模一樣", () => {
  const text = Array.from({ length: 10 }, (_, i) => `line ${i}`).join("\n");
  const parts = chunkLines(text, 4);
  assert.deepEqual(
    parts.map((p) => p.split("\n").length - (p.endsWith("\n") ? 1 : 0)),
    [4, 4, 2],
  );
  assert.equal(parts.join(""), text);
  assert.equal(chunkLines(`${text}\n`, 5).join(""), `${text}\n`);
  assert.deepEqual(chunkLines("a\nb\n", 2), ["a\nb\n"]);
  assert.deepEqual(chunkLines("", 2), []);
  assert.deepEqual(chunkLines("沒有換行", 2), ["沒有換行"]);
});
