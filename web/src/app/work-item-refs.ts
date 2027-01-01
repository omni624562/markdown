/**
 * 工作項目、Wiki 內容裡的「#編號」（例如「Story #1200007 / Task #1200008」）換成工作項目連結。
 * 先在背景問伺服器有沒有這個工作項目，有才換：「#100 號」這類寫法、沒有權限看的項目都維持原本的文字。
 * 說明、留言、Wiki 頁面裡的（`titles`）和 Azure DevOps 網頁一樣，顯示成「Task 123：標題」加上狀態；在網頁上提到的
 * 「Task 123: 標題」也換成同一種樣子。讀不到時保留原本的文字。
 * 換好的連結和其他工作項目連結一樣：滑鼠停一下顯示摘要卡片，點一下在 oMarker 開啟。
 */
import { setBounded } from "../bounded.ts";
import { type AdoWorkItem, desktop } from "../desktop.ts";
import { t } from "../i18n.ts";
import { parseRemoteLink } from "../remote-links.ts";
import { findWorkItemRefs, isRefLabel, kindBefore } from "../work-item-refs.ts";
import { watchLinkCards } from "./ado-links.ts";
import { app } from "./context.ts";
import { workItemChip } from "./work-item-chips.ts";

/** 查過的編號：工作項目，或 null（伺服器上沒有、沒有權限看）。 */
const known = new Map<number, { item: AdoWorkItem | null; at: number }>();
const KNOWN_MAX = 2000;
/** 查不到的編號過一陣子再查（可能是剛建立的工作項目）。 */
const MISSING_TTL = 5 * 60_000;
/** 一次最多問幾個（伺服器的上限）。 */
const BATCH = 200;
/** 正在問伺服器的編號（同一個編號不重複問）。 */
const pending = new Set<number>();
/** 已經掛上摘要卡片的內容區（每次重畫都是同一個元素，只掛一次）。 */
const watched = new WeakSet<HTMLElement>();

/**
 * 這些地方的「#編號」不換：程式碼、本來就是連結、標題、工作項目的標頭、段落標題列（收合時的內容摘要，
 * 點了是展開段落）、標籤與檔案方塊、編輯中的欄位。
 */
const SKIP = "a, pre, code, kbd, samp, h1, h2, h3, h4, h5, h6, summary, .ado-hero, .wi-chip, .ado-tags, .ado-file, [contenteditable], textarea, input, button, select";

/** 文字裡有沒有「#數字」。 */
const HAS_REF = /#\d/;

function lookup(id: number): AdoWorkItem | null | undefined {
  const hit = known.get(id);
  if (!hit || (!hit.item && Date.now() - hit.at > MISSING_TTL)) return undefined;
  return hit.item;
}

function refLink(item: AdoWorkItem, text: string): HTMLAnchorElement {
  const a = document.createElement("a");
  a.className = "wi-ref";
  a.href = item.webUrl;
  a.dataset.wiRef = String(item.id);
  a.textContent = text;
  return a;
}

/** 同一段（同一列、同一項）裡已經寫了標題：只留編號，不要重複。 */
function titleShown(el: Element | null, item: AdoWorkItem): boolean {
  return !!el?.closest("tr, li, p, blockquote, div")?.textContent?.includes(item.title);
}

/** 顯示成「Task 123：標題」。 */
function showTitle(a: HTMLAnchorElement, item: AdoWorkItem): void {
  a.classList.add("wi-ref-title");
  a.textContent = t("{label}：{title}", { label: `${item.kind} ${item.id}`, title: item.title });
}

/** 句子裡其他的字有這麼多（不算編號、連結、標點與空白）就當成寫在句子中間。 */
const SENTENCE_CHARS = 24;

/**
 * 編號寫在一句話中間（同一段還有不少別的字）：只顯示「Task 123」和狀態，不展開標題——一句話裡插進兩三個完整的標題
 * 會讀不下去；標題滑鼠停一下的摘要看得到。自己一行、清單項目或表格格子裡的照舊顯示標題。
 */
function inSentence(el: Element | null): boolean {
  const block = el?.closest("p, li, td, th, dd, blockquote, div");
  // 裡面還有段落、清單的是外層的容器，不是一句話。
  if (!block || block.querySelector("p, div, ul, ol, table")) return false;
  let rest = "";
  const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (n.parentElement?.closest("a, .wi-chip") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  for (let n = walker.nextNode(); n; n = walker.nextNode()) rest += n.textContent ?? "";
  return rest.replace(/#\d+/g, "").replace(/[\s\p{P}\p{S}]/gu, "").length >= SENTENCE_CHARS;
}

/** 顯示成「Task 123」（寫在句子中間的）。 */
function showShort(a: HTMLAnchorElement, item: AdoWorkItem): void {
  a.textContent = `${item.kind} ${item.id}`;
}

/** 內容裡連到工作項目、文字是編號或「Task 123: 標題」的連結：換成目前的標題。自己取的連結文字不動。 */
function relabel(body: HTMLElement): number[] {
  const base = app.ado?.account?.url;
  if (!base) return [];
  const unknown = new Set<number>();
  for (const a of body.querySelectorAll<HTMLAnchorElement>("a[href]:not(.wi-ref, .wi-ref-title)")) {
    // 相關工作項目本來就是這個樣子；標題、標頭裡的不換。
    if (a.closest('.ado-sec[data-kind="relations"], .ado-sec[data-kind="attachments"], .ado-hero, h1, h2, h3, h4, h5, h6, summary, pre')) continue;
    const link = parseRemoteLink(a.getAttribute("href") ?? "", base);
    if (link?.kind !== "workitem" || !isRefLabel(a.textContent ?? "", link.id)) continue;
    const item = lookup(link.id);
    if (item === undefined) unknown.add(link.id);
    if (!item) continue;
    if (inSentence(a)) showShort(a, item);
    else showTitle(a, item);
    // 預覽加的狀態標籤可能還沒讀到（藏著）：換成已經知道狀態的。
    if (a.nextElementSibling?.classList.contains("wi-chip")) a.nextElementSibling.remove();
    a.after(workItemChip(item));
  }
  return [...unknown];
}

/** 換掉已經查過、確定有的「#編號」；回傳還沒查過的編號。 */
function wrap(body: HTMLElement, titles: boolean): number[] {
  const unknown = new Set<number>(titles ? relabel(body) : []);
  const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT, {
    // 先用最便宜的方式篩（大部分的文字沒有「#數字」），再往上找是不是在不該換的地方。
    acceptNode: (n) => (HAS_REF.test((n as Text).data) && !n.parentElement?.closest(SKIP) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT),
  });
  const nodes: Text[] = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push(n as Text);
  for (const node of nodes) {
    const text = node.data;
    // 要換成連結時才看是不是寫在句子中間（很長的頁面有上千個還沒查到的編號，不用每個都算）。
    let short: boolean | undefined;
    const parts: (string | Node)[] = [];
    let at = 0;
    for (const ref of findWorkItemRefs(text)) {
      const item = lookup(ref.id);
      if (item === undefined) unknown.add(ref.id);
      if (!item) continue;
      const link = refLink(item, text.slice(ref.index, ref.index + ref.length));
      let before = text.slice(at, ref.index);
      if (titles && !titleShown(node.parentElement, item)) {
        // 前面已經寫了「Task」：不要變成「Task Task 123」。
        before = before.slice(0, before.length - kindBefore(before, item.kind));
        short ??= inSentence(node.parentElement);
        if (short) showShort(link, item);
        else showTitle(link, item);
      }
      parts.push(before, link);
      if (titles) parts.push(workItemChip(item));
      at = ref.index + ref.length;
    }
    if (!parts.length) continue;
    parts.push(text.slice(at));
    node.replaceWith(...parts.filter((p) => p !== ""));
  }
  return [...unknown];
}

/** 問伺服器這些編號有沒有工作項目（分批）；讀不到時這次就不換，下次顯示再問。 */
async function check(ids: number[]): Promise<void> {
  for (let i = 0; i < ids.length; i += BATCH) {
    const batch = ids.slice(i, i + BATCH);
    try {
      const items = await desktop!.adoWorkItemsByIds(batch);
      const at = Date.now();
      for (const id of batch) setBounded(known, id, { item: items.find((w) => w.id === id) ?? null, at }, KNOWN_MAX);
    } catch {
      // 連不到伺服器：維持原本的文字。
    } finally {
      for (const id of batch) pending.delete(id);
    }
  }
}

/** 工作項目、Wiki 內容顯示之後呼叫（`decorate`）：內容裡的「#編號」換成工作項目連結。`titles`：連標題和狀態一起顯示。 */
export function linkWorkItemRefs(body: HTMLElement, { titles = false } = {}): void {
  if (!desktop || !app.ado?.account) return;
  if (!watched.has(body)) {
    watched.add(body);
    watchLinkCards(body, (a) => (a.classList.contains("wi-ref") ? { kind: "workitem", id: Number(a.dataset.wiRef) } : null));
  }
  const ask = wrap(body, titles).filter((id) => !pending.has(id));
  if (!ask.length) return;
  for (const id of ask) pending.add(id);
  void check(ask).then(() => {
    // 這段時間內容可能重畫過（同一個元素）：照目前的內容再換一次。
    if (body.isConnected) wrap(body, titles);
  });
}
