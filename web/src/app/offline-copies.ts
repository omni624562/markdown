/**
 * 離線副本：看過的工作項目、Wiki 頁面與圖片存一份在本機，連不上時拿來顯示。
 */
import { desktop } from "../desktop.ts";
import { t } from "../i18n.ts";
import { workItemMarkdown } from "../issue-doc.ts";
import { parseKept, type KeptPage, type OfflineRef, addImage, keep } from "../offline.ts";
import * as storage from "../storage.ts";
import type { IssueOffline } from "../ui/issue-view.ts";
import { Picker } from "../ui/picker.ts";
import { toast, announce } from "../ui/toast.ts";
import { wikiMarkdown } from "../wiki-text.ts";
import { CopyCache } from "../copy-cache.ts";
import { rememberAvatars } from "../ui/avatars.ts";
import type { AdoWorkItemDetail } from "../desktop.ts";

const remembered = (d: AdoWorkItemDetail): AdoWorkItemDetail => (rememberAvatars(d.avatars), d);
export { type Freshness, freshnessOf, keepFreshness } from "../copy-cache.ts";
import { app } from "./context.ts";
import { commands } from "./commands.ts";
import { reportError } from "./git-actions.ts";
import { showWikiPage } from "./wiki-edit.ts";
import { showWorkItem } from "./work-item-actions.ts";

/** 「保留離線」的頁面（不會自動刪掉，連線時在背景更新）。 */
export let keptPages = parseKept(storage.load("offline-kept"));
function saveKept(list: KeptPage[]): void {
  keptPages = list;
  storage.save("offline-kept", JSON.stringify(list));
}
const isKept = (key: string) => keptPages.some((p) => p.key === key);
/** 開過的頁面怎麼重新讀取（檢視的 key → 資料），可以保留離線的才有。 */
export const offlineRefs = new Map<string, OfflineRef>();
/** 這次執行已經存過的圖片（同一張不重複寫入）。 */
const savedImages = new Set<string>();

/** 這次執行讀過的圖片（切換分頁、重畫時不用再讀）：只留最近的，總大小有上限。 */
const shownImages = new Map<string, string>();
const SHOWN_MAX = 150;
const SHOWN_CHARS = 48 * 1024 * 1024;
let shownChars = 0;
function noteShown(key: string, url: string): void {
  shownChars -= shownImages.get(key)?.length ?? 0;
  shownImages.delete(key);
  shownImages.set(key, url);
  shownChars += url.length;
  while (shownImages.size > SHOWN_MAX || (shownChars > SHOWN_CHARS && shownImages.size > 1)) {
    const oldest = shownImages.keys().next().value!;
    shownChars -= shownImages.get(oldest)!.length;
    shownImages.delete(oldest);
  }
}

/** 副本是可以直接顯示的圖片（SVG 不行：可以夾帶指令碼）。 */
const usable = (copy: string | null | undefined): copy is string => !!copy && /^data:image\/(?!svg)/i.test(copy);

/**
 * 內容不會變的圖片：工作項目、留言裡貼的圖和附件，網址裡是伺服器給的一組識別碼（換了圖就是另一個網址）。
 * 這種圖有副本就直接用，不用再問伺服器。
 */
const fixedImage = (key: string) => /^ado-img:.*\/_apis\/wit\/attachments\/[0-9a-f]{8}-[0-9a-f-]{27}/i.test(key);

/** 圖片副本的檢查碼存在哪個鍵。 */
const sumKey = (key: string) => `${key}#sum`;

/** 內容的檢查碼（長度加上 FNV-1a）：只用來發現副本和存的時候不一樣，不是防人竄改。 */
export function checksum(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return `${text.length}:${(h >>> 0).toString(16)}`;
}

/** 存一份圖片的副本，連同檢查碼（讀回來時對不上就不用）。 */
async function putImage(key: string, url: string, kept: boolean): Promise<void> {
  await desktop!.offlinePut(key, url, kept);
  void desktop!.offlinePut(sumKey(key), checksum(url), kept).catch(() => {});
}

/**
 * 讀圖片的副本，並確認是完整的：和存的時候記下的檢查碼一樣；沒有檢查碼的（以前存的）看格式（見 intactImage）。
 * 不完整的回傳 null（照常向伺服器讀，讀到的會換掉它）。
 */
async function intactCopy(key: string): Promise<string | null> {
  const [saved, sum] = await Promise.all([desktop!.offlineGet(key).catch(() => null), desktop!.offlineGet(sumKey(key)).catch(() => null)]);
  if (!usable(saved) || !intactImage(saved)) return null;
  return sum && sum !== checksum(saved) ? null : saved;
}

/** Base64 的一小段（長度是 4 的倍數）解成位元組；解不出來是 null。 */
function bytes(b64: string): number[] | null {
  try {
    return [...atob(b64)].map((c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

/**
 * 圖片的副本是不是完整的（沒有被截斷、沒有壞掉）：Base64 的長度與結尾要對，PNG、JPEG、GIF、WebP 再看檔頭與檔尾。
 * 不完整的副本不拿來代替伺服器上的圖（不然會一直顯示破圖）；連不上伺服器時還是可以拿來頂著用。
 */
export function intactImage(copy: string): boolean {
  const m = /^data:image\/([a-z0-9.+-]+);base64,/i.exec(copy);
  if (!m) return false;
  const start = m[0].length;
  const length = copy.length - start;
  if (length < 16 || length % 4) return false;
  // 中間混進不是 Base64 的字（檔案壞了）。
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(copy.slice(start))) return false;
  const head = bytes(copy.slice(start, start + 16));
  const tail = bytes(copy.slice(-16));
  if (!head || !tail) return false;
  const ends = (...want: number[]) => want.every((b, i) => tail[tail.length - want.length + i] === b);
  const starts = (...want: number[]) => want.every((b, i) => head[i] === b);
  const kind = m[1].toLowerCase();
  if (kind === "png") return starts(0x89, 0x50, 0x4e, 0x47) && ends(0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82);
  if (kind === "jpeg" || kind === "jpg") return starts(0xff, 0xd8) && ends(0xff, 0xd9);
  if (kind === "gif") return starts(0x47, 0x49, 0x46, 0x38) && ends(0x3b);
  if (kind === "webp") {
    // RIFF 檔頭記著後面有幾個位元組：和實際的長度對得上才是完整的。
    const padding = copy.endsWith("==") ? 2 : copy.endsWith("=") ? 1 : 0;
    const size = (length / 4) * 3 - padding;
    const declared = head[4] + head[5] * 0x100 + head[6] * 0x10000 + head[7] * 0x1000000;
    return starts(0x52, 0x49, 0x46, 0x46) && declared + 8 === size;
  }
  return true;
}

/**
 * 讀圖片並存一份離線副本；讀不到時改用副本。
 *
 * 看過的圖不用等伺服器：內容不會變的（見 `fixedImage`）有副本就直接回傳；會變的（Wiki 儲存庫裡的圖）
 * 先把副本交給 `early` 顯示，再回傳伺服器上最新的。
 */
export async function offlineImage(key: string, fetch: () => Promise<string>, early?: (url: string) => void): Promise<string> {
  const page = app.issueKey;
  const kept = !!page && isKept(page);
  const fixed = fixedImage(key);
  let copy: string | null = shownImages.get(key) ?? null;
  if (!copy && desktop && (fixed || early)) {
    // 不完整的副本（寫到一半、檔案壞了）不用：照常向伺服器讀，讀到會換掉它。
    copy = await intactCopy(key);
  }
  if (copy) {
    noteShown(key, copy);
    if (fixed) {
      // 這一頁保留離線：圖片的副本也要算在裡面（放到不會自動刪掉的那一區）。
      if (kept && !keptPages.some((p) => p.key === page && p.images.includes(key))) {
        void putImage(key, copy, true).catch(() => {});
        saveKept(addImage(keptPages, page, key));
      }
      return copy;
    }
    early?.(copy);
  }
  try {
    const url = await fetch();
    noteShown(key, url);
    if (desktop && !savedImages.has(key)) {
      savedImages.add(key);
      void putImage(key, url, kept).catch(() => savedImages.delete(key));
    }
    if (kept) saveKept(addImage(keptPages, page, key));
    return url;
  } catch (e) {
    if (copy) return copy;
    const saved = await desktop?.offlineGet(key).catch(() => null);
    if (usable(saved)) return saved;
    throw e;
  }
}

/** 清單的副本（Wiki、頁面樹、工作項目）：存在本機的離線資料夾。 */
const copies = new CopyCache({
  get: async (key) => (desktop ? desktop.offlineGet(`list:${key}`) : null),
  put: async (key, raw) => void (await desktop?.offlinePut(`list:${key}`, raw, false)),
});

let offlineNoticeAt = 0;
function offlineNotice(): void {
  if (Date.now() - offlineNoticeAt < 60_000) return;
  offlineNoticeAt = Date.now();
  toast(t("連不上伺服器，先顯示上次存下的離線副本"));
}

/**
 * 讀清單並存一份副本；連不上時改用副本，並提示一次。
 * 給了 `onUpdate` 時，有副本就先回傳副本（不用等伺服器），背景讀完再呼叫它（通常是重新整理畫面，
 * 這時再呼叫一次會直接拿到剛讀到的結果）。是不是副本、什麼時候存的，用 `freshnessOf` 看。
 * `quiet`：改用副本時不提示（背景檢查用）。
 */
export function withOfflineCopy<T>(key: string, fetch: () => Promise<T>, onUpdate?: (changed: boolean) => void, quiet = false): Promise<T> {
  return copies.get(key, fetch, { onUpdate, onOffline: quiet ? undefined : offlineNotice });
}

/** 忘掉剛讀到的清單：下次一定向伺服器讀（按「重新整理」、網路恢復時）。 */
export function forgetListCopies(prefix = ""): void {
  copies.forget(prefix);
}

/** 超過這個長度的內容晚一點再存離線副本（見 `initOfflineCopies` 的 `save`）。 */
const BIG_COPY = 200_000;

function pageCopy(markdown: string, savedAt = Date.now()): string {
  return JSON.stringify({ markdown, savedAt });
}

/** 背景更新「保留離線」的頁面（啟動後、網路恢復時；最多每 30 分鐘一次）。 */
let keptRefreshed = 0;
export async function refreshKeptPages(): Promise<void> {
  if (!desktop || !app.ado?.account || !keptPages.length || Date.now() - keptRefreshed < 30 * 60_000) return;
  keptRefreshed = Date.now();
  for (const page of [...keptPages]) {
    try {
      const ref = page.ref;
      const markdown =
        ref.type === "ado"
          ? workItemMarkdown(remembered(await desktop.adoWorkItem(ref.item.id)))
          : wikiMarkdown((await desktop.adoWikiPage(ref.wiki, ref.path)).content);
      if (!isKept(page.key)) continue;
      await desktop.offlinePut(`page:${page.key}`, pageCopy(markdown), true);
      saveKept(keptPages.map((p) => (p.key === page.key ? { ...p, savedAt: Date.now() } : p)));
    } catch {
      // 連不上（或頁面已刪除）：下次再試。
      keptRefreshed = Math.min(keptRefreshed, Date.now() - 25 * 60_000);
      return;
    }
  }
}

export // 在 init 時建立。
let issueOffline: IssueOffline | undefined;

/** 列出「保留離線」的頁面，選一頁開啟（離線時顯示存下的內容）。 */
export // 在 init 時建立。
let keptPicker: Picker<KeptPage>;

export function initOfflineCopies(): void {
  issueOffline = desktop
    ? {
        save(source, markdown) {
          // 壓縮檔的內容（清單、裡面的文字檔）不存成離線副本：只在這次開著的時候看。工作項目的草稿也不存。
          if (/^(zip(text)?|ado-draft):|[\\/]omarker-zip[\\/]/.test(source.key)) return;
          const kept = isKept(source.key);
          const put = () => {
            void desktop!.offlinePut(`page:${source.key}`, pageCopy(markdown), kept).catch(() => {});
            if (kept) saveKept(keptPages.map((p) => (p.key === source.key ? { ...p, savedAt: Date.now() } : p)));
          };
          // 很大的內容（幾 MB 的資料檔）：包裝、交給原生端要幾十到幾百毫秒，等畫面畫好、有空再存。
          if (markdown.length < BIG_COPY) put();
          else if (typeof requestIdleCallback === "function") requestIdleCallback(put, { timeout: 5000 });
          else setTimeout(put, 500);
        },
        async load(source) {
          const raw = await desktop!.offlineGet(`page:${source.key}`);
          if (!raw) return null;
          try {
            const v = JSON.parse(raw) as { markdown?: unknown; savedAt?: unknown };
            return typeof v.markdown === "string" ? { markdown: v.markdown, savedAt: typeof v.savedAt === "number" ? v.savedAt : 0 } : null;
          } catch {
            return null;
          }
        },
        kept: (source) => (isKept(source.key) ? true : offlineRefs.has(source.key) ? false : null),
        toggle(source, markdown) {
          const old = keptPages.find((p) => p.key === source.key);
          if (old) {
            saveKept(keptPages.filter((p) => p.key !== source.key));
            for (const key of [`page:${source.key}`, ...old.images, ...old.images.map(sumKey)]) void desktop!.offlineRelease(key).catch(() => {});
            announce(t("已取消保留離線"));
            return;
          }
          const ref = offlineRefs.get(source.key);
          if (!ref) return;
          // 畫面上已經讀到的圖片一起保留。
          const images: string[] = [];
          for (const img of document.querySelectorAll<HTMLImageElement>(".issue-pane:not(.history-pane) img[data-offline-key]")) {
            const key = img.dataset.offlineKey!;
            if (!img.src.startsWith("data:")) continue;
            images.push(key);
            savedImages.add(key);
            void putImage(key, img.src, true).catch(() => {});
          }
          saveKept(keep(keptPages, { key: source.key, title: source.title, label: source.label, ref, images, savedAt: Date.now() }));
          void desktop!.offlinePut(`page:${source.key}`, pageCopy(markdown), true).catch((e: unknown) => {
            // 保留不了（例如保留的副本已經滿了）：取消這一頁的保留，圖片也放回自動存的區域。
            saveKept(keptPages.filter((p) => p.key !== source.key));
            for (const key of [...images, ...images.map(sumKey)]) void desktop!.offlineRelease(key).catch(() => {});
            reportError(e);
          });
          toast(t("已保留離線：沒有網路時也能開啟（指令面板的「{command}」）", { command: commands.title("ado-offline") }));
        },
      }
    : undefined;
  keptPicker = new Picker<KeptPage>({
    label: t("保留離線的頁面"),
    placeholder: t("輸入標題"),
    empty: t("還沒有保留離線的頁面。在工作項目或 Wiki 頁面的分頁上按右鍵，選「保留離線」。"),
    query(q) {
      const needle = q.trim().toLowerCase();
      return needle ? keptPages.filter((p) => `${p.label} ${p.title}`.toLowerCase().includes(needle)) : keptPages;
    },
    render: (p) => ({
      title: p.title,
      detail: p.savedAt ? t("{label}・{time} 更新", { label: p.label, time: new Date(p.savedAt).toLocaleString() }) : p.label,
      icon: p.ref.type === "ado" ? "square-kanban" : "book-open-text",
    }),
    pick(p) {
      if (p.ref.type === "ado") showWorkItem(p.ref.item);
      else showWikiPage(p.ref.wiki, p.ref.path);
    },
  });
}
