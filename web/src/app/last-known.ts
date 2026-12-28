/**
 * 上次從伺服器讀到的小清單（專案、類型、區域、Sprint…）：記在本機，下次啟動先拿來用，
 * 選單不用等伺服器才有選項；讀到新的再換上並記下來。依伺服器分開記。
 */
import * as storage from "../storage.ts";
import { app } from "./context.ts";

const name = (key: string) => `known:${app.ado?.account?.url ?? ""}|${key}`;

/** 上次記下的；沒有（或壞了）是 undefined。 */
export function recall<T>(key: string): T | undefined {
  try {
    const raw = storage.load(name(key));
    return raw === null ? undefined : (JSON.parse(raw) as T);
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
