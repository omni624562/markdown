/**
 * 助理讀專案裡的檔案（只限開啟的本機專案）：
 * - 問題裡寫了專案裡的路徑、檔名或類別名稱：附上那個檔案的內容；寫的是資料夾：附上檔案清單。
 * - 問整個專案：除了筆記，也從程式碼、設定檔裡找出和問題相關的檔案。
 * 專案以外的路徑不讀；讀檔都走原生端的 `read_docs`（只讀專案資料夾裡的文字檔，`.git` 不讀）。
 */
import { type Mentioned, type ProjectFile, dirListing, mentionedPaths, searchTerms } from "../assistant-files.ts";
import { pickNotes, queryTerms } from "../assistant-text.ts";
import { desktop, isRemote } from "../desktop.ts";
import { app } from "./context.ts";

export interface FileDoc {
  /** 在專案裡的位置（資料夾清單是「src 的檔案清單」這樣的標題）。 */
  name: string;
  text: string;
  /** 是資料夾的檔案清單，不是檔案的內容。 */
  list?: boolean;
}

export interface NamedFiles {
  docs: FileDoc[];
  /** 附上內容的檔案、列出清單的資料夾（相對於專案；專案本身是空字串）。 */
  files: string[];
  dirs: string[];
  /** 問題裡專案以外的路徑有幾個（沒有讀）。 */
  outside: number;
  /** 指名的資料夾裡還有幾個檔案沒有讀（一次最多讀 `MAX_DIR_FILES` 個）。 */
  more: number;
}

const NONE: NamedFiles = { docs: [], files: [], dirs: [], outside: 0, more: 0 };

/** 指名資料夾時，一次最多讀裡面幾個檔案。 */
const MAX_DIR_FILES = 40;

/** 檔案在不在這個資料夾裡（含子資料夾；空字串是整個專案）。 */
export const inDir = (rel: string, dir: string): boolean => !dir || rel.toLowerCase().startsWith(`${dir.toLowerCase()}/`);

/** 開啟的本機專案的資料夾（遠端資料夾、沒有專案時是 null）。 */
export function localRoot(): string | null {
  const root = app.workspaceRoot?.path;
  return desktop && root && !isRemote(root) ? root : null;
}

/** 問題裡看起來有沒有路徑、檔名或類別名稱（沒有就不用列出整個專案的檔案）。 */
const looksLikePath = (question: string): boolean => /[\\/]|\.[A-Za-z0-9]{1,8}(?![A-Za-z0-9])|[a-z][A-Z]|[A-Za-z]_[A-Za-z]/.test(question);

/** 給模型看的標題，不顯示在介面上，不翻譯。 */
const listingName = (dir: string): string => `${dir || "專案"} 的檔案清單`; // i18n-ignore

/**
 * 讀問題裡指名的檔案與資料夾。`skip` 是不用再附的檔案（目前的文件已經送了）。
 * 資料夾：附上檔案清單，再附上裡面檔案的內容（和問題最相關的在前，每個最多 `perFile` 個字）。
 */
export async function namedFiles(question: string, skip: string | null, perFile: number): Promise<NamedFiles> {
  const root = localRoot();
  if (!root || !looksLikePath(question)) return NONE;
  const all: ProjectFile[] = await desktop!.listFiles(root).catch(() => []);
  if (!all.length) return NONE;
  const found: Mentioned = mentionedPaths(question, all, root);
  const wanted = found.files.filter((f) => f.path !== skip);
  const texts = wanted.length ? await desktop!.readDocs(wanted.map((f) => f.path)).catch(() => []) : [];
  const docs: FileDoc[] = [];
  const files: string[] = [];
  wanted.forEach((f, i) => {
    const text = texts[i];
    if (typeof text !== "string" || !text.trim()) return;
    docs.push({ name: f.rel, text });
    files.push(f.rel);
  });
  // 清單放在檔案後面：內容比清單重要，放不下時先保住內容。
  for (const dir of found.dirs) docs.push({ name: listingName(dir), text: dirListing(dir, all).text, list: true });
  let more = 0;
  if (found.dirs.length) {
    const terms = queryTerms(question);
    const rank = (f: ProjectFile): number => {
      const name = f.rel.slice(f.rel.lastIndexOf("/") + 1).toLowerCase();
      return (terms.some((x) => x.length > 1 && name.includes(x)) ? 0 : 1000) + f.rel.split("/").length;
    };
    const inside = all
      .filter((f) => f.path !== skip && !files.includes(f.rel) && found.dirs.some((d) => inDir(f.rel, d)))
      .sort((a, b) => rank(a) - rank(b) || a.rel.localeCompare(b.rel, "en"));
    const pick = inside.slice(0, MAX_DIR_FILES);
    more = inside.length - pick.length;
    const read = pick.length ? await desktop!.readDocs(pick.map((f) => f.path)).catch(() => []) : [];
    const ranked = pickNotes(
      pick.map((f, i) => ({ rel: f.rel, text: read[i] ?? "" })).filter((n) => n.text.trim()),
      question,
      { total: Number.MAX_SAFE_INTEGER, perNote: perFile },
    );
    for (const n of ranked) {
      docs.push({ name: n.rel, text: n.text });
      files.push(n.rel);
    }
  }
  return { docs, files, dirs: found.dirs, outside: found.outside, more };
}

/** 問整個專案時最多再讀幾個筆記以外的檔案。 */
const MAX_CODE_FILES = 15;

/**
 * 問整個專案：筆記以外（程式碼、設定檔…）和問題相關的檔案。用問題裡的詞在專案裡全文搜尋，
 * 符合越多、檔名也對到的越前面。`known` 是已經有的筆記（不重複讀）。
 */
export async function relatedFiles(question: string, known: ReadonlySet<string>): Promise<{ rel: string; text: string }[]> {
  const root = localRoot();
  if (!root) return [];
  const terms = searchTerms(queryTerms(question));
  if (!terms.length) return [];
  const score = new Map<string, { rel: string; n: number }>();
  const results = await Promise.all(terms.map((term) => desktop!.search(term, false, false, root).catch(() => null)));
  results.forEach((r, i) => {
    for (const f of r?.files ?? []) {
      if (known.has(f.path)) continue;
      const at = score.get(f.path) ?? { rel: f.rel, n: 0 };
      at.n += Math.min(10, f.matches.length) + (f.rel.toLowerCase().includes(terms[i]) ? 5 : 0);
      score.set(f.path, at);
    }
  });
  const top = [...score].sort((a, b) => b[1].n - a[1].n || a[1].rel.localeCompare(b[1].rel, "en")).slice(0, MAX_CODE_FILES);
  if (!top.length) return [];
  const texts = await desktop!.readDocs(top.map(([path]) => path)).catch(() => []);
  return top.flatMap(([, f], i) => (typeof texts[i] === "string" && texts[i]!.trim() ? [{ rel: f.rel, text: texts[i]! }] : []));
}
