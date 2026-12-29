/**
 * 上次從伺服器讀到的小清單（專案、類型、區域、Sprint…）：記在本機，下次啟動先拿來用，
 * 選單不用等伺服器才有選項；讀到新的再換上並記下來。依伺服器分開記。
 */
import * as storage from "../storage.ts";
import { app } from "./context.ts";

const name = (key: string) => `known:${app.ado?.account?.url ?? ""}|${key}`;

/** 字串的陣列（存下來的內容拿來用之前檢查用）。 */
export const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string");

/**
 * 上次記下的；沒有是 undefined。`ok` 檢查格式：存壞了、或別的版本存的格式不一樣（`ok` 說不對、或檢查時出錯）
 * 也當成沒有——照常等伺服器，不要讓畫面壞掉。
 */
export function recall<T>(key: string, ok: (value: T) => boolean): T | undefined {
  try {
    const raw = storage.load(name(key));
    if (raw === null) return undefined;
    const value = JSON.parse(raw) as T;
    return value && typeof value === "object" && ok(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

/** 記下這次讀到的；和上次一樣時回傳 false（不用重畫）。 */
export function keep<T>(key: string, value: T): boolean {
  const raw = JSON.stringify(value);
  if (storage.load(name(key)) === raw) return false;
  storage.save(name(key), raw);
  return true;
}
