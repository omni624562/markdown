#!/usr/bin/env node
/**
 * 自動更新用的壓縮檔：把 omarker.exe 用 Brotli 壓成 omarker.exe.br（大約原本的三分之一），
 * 程式更新時下載它再解開，解開後的大小與檢查碼要和簽過章的 version.json 一樣（desktop/src/update.rs 的 `unpack`）。
 *
 *   node scripts/pack-update.mjs omarker.exe        # 寫出 omarker.exe.br，印出壓縮後的大小（bytes）
 *
 * 壓縮檔本身不用簽章：解開後的內容不對，程式不會接受，會改下載原本的 omarker.exe。
 */
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { brotliCompressSync, brotliDecompressSync, constants } from "node:zlib";

/** 壓縮；回傳前先解開比對一次，壓壞的檔案不會發佈出去。 */
export function pack(data) {
  const packed = brotliCompressSync(data, {
    params: {
      [constants.BROTLI_PARAM_QUALITY]: constants.BROTLI_MAX_QUALITY,
      [constants.BROTLI_PARAM_LGWIN]: constants.BROTLI_MAX_WINDOW_BITS,
      [constants.BROTLI_PARAM_SIZE_HINT]: data.length,
    },
  });
  if (!brotliDecompressSync(packed).equals(data)) throw new Error("壓縮後解開的內容和原本的不一樣");
  return packed;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const file = process.argv[2];
  if (!file) {
    console.error("用法：node scripts/pack-update.mjs <檔案>");
    process.exit(2);
  }
  const packed = pack(readFileSync(file));
  writeFileSync(`${file}.br`, packed);
  console.log(packed.length);
}
