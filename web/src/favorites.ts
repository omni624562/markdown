/**
 * 存在本機的 id 清單（Wiki 面板勾選的 Wiki、收合的組）。不碰畫面，方便測試。
 */

/** 讀存下來的清單（壞掉就當沒有）。 */
export function parseFavorites(raw: string | null): string[] {
  try {
    const v = JSON.parse(raw ?? "[]") as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}
