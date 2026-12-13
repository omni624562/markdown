import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { sha256Sync } from "./sha256.ts";

test("sha256Sync 和 Node 的 SHA-256 一樣（含跨區塊的長度）", () => {
  for (const n of [0, 1, 55, 56, 63, 64, 65, 1000, 100_000]) {
    const data = Uint8Array.from({ length: n }, (_, i) => (i * 31 + 7) & 0xff);
    assert.equal(sha256Sync(data), createHash("sha256").update(data).digest("hex"), `長度 ${n}`);
  }
  assert.equal(sha256Sync(new TextEncoder().encode("產品")), createHash("sha256").update("產品").digest("hex"));
});
