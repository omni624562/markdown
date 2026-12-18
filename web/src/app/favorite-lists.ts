/**
 * Wiki 面板勾選的 Wiki（存在本機）。
 */
import { parseFavorites } from "../favorites.ts";
import * as storage from "../storage.ts";

function list(key: string): { load(): string[]; save(values: string[]): void } {
  return {
    load: () => parseFavorites(storage.load(key)),
    save: (values) => (values.length ? storage.save(key, JSON.stringify(values)) : storage.remove(key)),
  };
}

/** 收合起來的組（Wiki id）。 */
export const collapsedWikis = list("ado-wiki-collapsed");

/**
 * Wiki 面板勾選的 Wiki（id，照顯示的順序）。還沒存過時是以前只能選一個時選的那個
 * （以前的「常用」只是選單列哪些，不是同時顯示，不搬過來）。
 */
export const selectedWikis = {
  load(): string[] {
    const raw = storage.load("ado-wikis");
    if (raw !== null) return parseFavorites(raw);
    const last = storage.load("ado-wiki");
    return last ? [last] : [];
  },
  save(ids: string[]): void {
    storage.save("ado-wikis", JSON.stringify(ids));
  },
};
