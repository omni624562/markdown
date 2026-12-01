import assert from "node:assert/strict";
import { test } from "node:test";
import { brotliDecompressSync } from "node:zlib";
import { pack } from "./pack-update.mjs";

test("壓縮後比較小，解開和原本一樣", () => {
  const data = Buffer.from(Array.from({ length: 200_000 }, (_, i) => (i * 7 + (i >> 8)) % 251));
  const packed = pack(data);
  assert.ok(packed.length < data.length / 10);
  assert.ok(brotliDecompressSync(packed).equals(data));
});

test("空的內容也能壓", () => {
  assert.equal(brotliDecompressSync(pack(Buffer.alloc(0))).length, 0);
});
