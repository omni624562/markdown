/**
 * Azure DevOps 的大頭貼：有上傳照片的人顯示照片，沒有的（伺服器給的是預設圖）、還沒讀到、讀不到時維持彩色的字。
 *
 * - 名字對大頭貼網址：從工作項目（建立者、指派給、最後修改、留言的人）與團隊成員記下來，也存在本機，離線副本打開時也找得到。
 * - 圖片：先用本機的副本，超過一天才重新讀一次；讀不到時繼續用舊的。
 * - 預設圖：同一張圖出現在兩個以上不同的人身上，就當作沒有照片（伺服器給沒上傳照片的人同一張預設圖）。
 */
import { desktop } from "../desktop.ts";

/** 圖片多久重新讀一次。 */
const REFRESH = 24 * 60 * 60_000;
const INDEX_KEY = "avatars:index";
const DEFAULTS_KEY = "avatars:defaults";

interface Copy {
  /** data: 網址；空字串表示伺服器給的是預設圖（沒有照片）。 */
  data: string;
  at: number;
}

/** 名字 → 大頭貼網址。 */
const urls = new Map<string, string>();
/** 網址 → 圖片（讀取中是 Promise）。 */
const images = new Map<string, Promise<string>>();
/** 圖片內容的雜湊 → 用到這張圖的網址；兩個以上就是預設圖。 */
const seen = new Map<string, Set<string>>();
/** 確定是預設圖的雜湊。 */
const defaults = new Set<string>();
let loaded: Promise<void> | null = null;
let saveTimer: ReturnType<typeof setTimeout> | null = null;

/** 簡單的雜湊（FNV-1a），只用來比對兩張圖是否一樣。 */
export function hashOf(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `${(h >>> 0).toString(36)}-${text.length}`;
}

function load(): Promise<void> {
  loaded ??= (async () => {
    if (!desktop) return;
    const [index, known] = await Promise.all([
      desktop.offlineGet(INDEX_KEY).catch(() => null),
      desktop.offlineGet(DEFAULTS_KEY).catch(() => null),
    ]);
    try {
      for (const [name, url] of Object.entries(JSON.parse(index ?? "{}") as Record<string, string>)) {
        if (!urls.has(name) && typeof url === "string") urls.set(name, url);
      }
    } catch {
      // 壞掉的紀錄：重新記。
    }
    try {
      for (const h of JSON.parse(known ?? "[]") as string[]) if (typeof h === "string") defaults.add(h);
    } catch {
      // 同上。
    }
  })();
  return loaded;
}

function save(): void {
  if (!desktop || saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    void desktop?.offlinePut(INDEX_KEY, JSON.stringify(Object.fromEntries(urls)), false).catch(() => {});
    void desktop?.offlinePut(DEFAULTS_KEY, JSON.stringify([...defaults]), false).catch(() => {});
  }, 1000);
}

/** 記下名字的大頭貼網址（工作項目的 `avatars`、團隊成員的 `image`）。 */
export function rememberAvatars(entries: Record<string, string> | [string, string][] | undefined | null): void {
  if (!entries) return;
  let changed = false;
  for (const [name, url] of Array.isArray(entries) ? entries : Object.entries(entries)) {
    if (!name || !url || urls.get(name) === url) continue;
    urls.set(name, url);
    changed = true;
  }
  if (changed) save();
}

/** 這張圖是預設圖嗎（記下用到它的網址；兩個以上不同的網址用同一張圖就是）。 */
export function noteImage(url: string, data: string): boolean {
  const h = hashOf(data);
  if (defaults.has(h)) return true;
  const users = seen.get(h) ?? new Set<string>();
  users.add(url);
  seen.set(h, users);
  if (users.size < 2) return false;
  defaults.add(h);
  save();
  // 先前已經放上去的同一張圖換回字。
  if (typeof document === "undefined") return true;
  for (const img of document.querySelectorAll<HTMLImageElement>(`img.avatar-photo[data-hash="${h}"]`)) unfill(img);
  return true;
}

function unfill(img: HTMLImageElement): void {
  img.parentElement?.classList.remove("has-photo");
  img.remove();
}

function image(url: string): Promise<string> {
  let p = images.get(url);
  if (!p) {
    p = (async () => {
      const key = `avatar:${url}`;
      let copy: Copy | null = null;
      try {
        copy = JSON.parse((await desktop!.offlineGet(key)) ?? "null") as Copy | null;
      } catch {
        copy = null;
      }
      if (copy && Date.now() - copy.at < REFRESH) return copy.data;
      try {
        const data = await desktop!.adoImage(url);
        void desktop!.offlinePut(key, JSON.stringify({ data, at: Date.now() } satisfies Copy), false).catch(() => {});
        return data;
      } catch {
        return copy?.data ?? "";
      }
    })();
    images.set(url, p);
  }
  return p;
}

/**
 * 有照片的話把 `el`（顯示名字第一個字的圓圈）換成照片；沒有照片、讀取中、讀不到時維持原本的字。
 */
export function fillAvatar(el: HTMLElement, name: string | null | undefined): void {
  if (!desktop || !name) return;
  void (async () => {
    await load();
    const url = urls.get(name);
    if (!url) return;
    const data = await image(url);
    if (!data || !el.isConnected || noteImage(url, data)) return;
    const img = document.createElement("img");
    img.className = "avatar-photo";
    img.alt = "";
    img.dataset.hash = hashOf(data);
    img.addEventListener("error", () => unfill(img));
    img.src = data;
    el.querySelector("img.avatar-photo")?.remove();
    el.append(img);
    el.classList.add("has-photo");
  })();
}
