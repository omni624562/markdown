/**
 * 助理讀專案裡的檔案：從問題裡找出使用者指名的檔案與資料夾（只認開啟的專案裡的），
 * 以及把要附上的內容裁到模型讀得下的長度。這裡只有純函式；讀檔在 app/assistant-files.ts。
 */

export interface ProjectFile {
  path: string;
  /** 相對於專案、以 / 分隔的路徑。 */
  rel: string;
}

export interface Mentioned {
  files: ProjectFile[];
  /** 指名的資料夾（相對於專案；專案本身是空字串）。 */
  dirs: string[];
  /** 問題裡有幾個專案以外的絕對路徑（不會讀取）。 */
  outside: number;
}

/** 一題最多附幾個指名的檔案、幾個資料夾的清單。 */
export const MENTION_LIMITS = { files: 20, dirs: 5, perName: 5 } as const;

const slashes = (s: string): string => s.replace(/\\/g, "/");
const trimSlashes = (s: string): string => s.replace(/^\/+|\/+$/g, "");
const baseName = (rel: string): string => rel.slice(rel.lastIndexOf("/") + 1);

/** 專案裡所有的資料夾（從檔案的路徑推出來）。 */
function dirsOf(files: readonly ProjectFile[]): Map<string, string> {
  const dirs = new Map<string, string>();
  for (const f of files) {
    let at = f.rel.lastIndexOf("/");
    while (at > 0) {
      const dir = f.rel.slice(0, at);
      if (dirs.has(dir.toLowerCase())) break;
      dirs.set(dir.toLowerCase(), dir);
      at = dir.lastIndexOf("/");
    }
  }
  return dirs;
}

/**
 * 問題裡指名的檔案與資料夾。認得：專案裡的絕對路徑、相對路徑（`src/main/App.java`、`main\java`）、
 * 檔名（`App.java`），以及像類別名稱的字（`RegisterService`，剛好是某個檔案去掉副檔名的名稱）。
 * 大小寫不分；專案以外的絕對路徑只計數、不讀取。
 */
export function mentionedPaths(question: string, files: readonly ProjectFile[], root: string): Mentioned {
  const out: Mentioned = { files: [], dirs: [], outside: 0 };
  const rootN = slashes(root).replace(/\/+$/, "").toLowerCase();
  const byRel = new Map(files.map((f) => [f.rel.toLowerCase(), f]));
  const dirs = dirsOf(files);
  const seenFiles = new Set<string>();
  const seenDirs = new Set<string>();
  const addFile = (f: ProjectFile): void => {
    if (seenFiles.has(f.rel) || out.files.length >= MENTION_LIMITS.files) return;
    seenFiles.add(f.rel);
    out.files.push(f);
  };
  const addDir = (dir: string): void => {
    if (seenDirs.has(dir) || out.dirs.length >= MENTION_LIMITS.dirs) return;
    seenDirs.add(dir);
    out.dirs.push(dir);
  };
  // 路徑裡不會有的字元當分隔（半形冒號不算：磁碟代號要用）。
  const tokens = slashes(question).split(/[\s"'`<>()[\]{}（）「」『』，。；、：！？,;]+/u);
  for (const raw of tokens) {
    const tok = raw.replace(/[.:!?]+$/, "");
    if (!tok) continue;
    const lower = tok.toLowerCase();
    let rel: string;
    if (rootN && (lower === rootN || lower.startsWith(`${rootN}/`))) {
      rel = trimSlashes(lower.slice(rootN.length));
      if (!rel) {
        addDir("");
        continue;
      }
    } else if (/^[a-z]:\//.test(lower) || /^\/[^/]+\//.test(lower) || lower.startsWith("//")) {
      out.outside++;
      continue;
    } else {
      rel = trimSlashes(lower.replace(/^(\.\/)+/, ""));
    }
    if (!rel || rel.includes("..")) continue;
    const file = byRel.get(rel);
    if (file) {
      addFile(file);
      continue;
    }
    const dir = dirs.get(rel);
    if (dir !== undefined) {
      addDir(dir);
      continue;
    }
    if (rel.includes("/")) {
      // 只寫了路徑的後半段（`svc/App.java`、`main/java`）。
      const tail = `/${rel}`;
      const hits = files.filter((f) => f.rel.toLowerCase().endsWith(tail));
      if (hits.length && hits.length <= MENTION_LIMITS.perName) hits.forEach(addFile);
      const dirHits = [...dirs].filter(([k]) => k.endsWith(tail));
      if (!hits.length && dirHits.length === 1) addDir(dirHits[0][1]);
      continue;
    }
    if (/\.[a-z0-9]{1,8}$/.test(rel)) {
      const hits = files.filter((f) => baseName(f.rel).toLowerCase() === rel);
      if (hits.length <= MENTION_LIMITS.perName) hits.forEach(addFile);
      continue;
    }
    // 像類別名稱的字（中間有大寫、底線或數字）：剛好是某個檔案的名稱（不含副檔名）。
    if (tok.length >= 4 && /^[A-Za-z_][\w-]*$/.test(tok) && /[A-Z_0-9-]/.test(tok.slice(1))) {
      const hits = files.filter((f) => baseName(f.rel).toLowerCase().replace(/\.[a-z0-9]+$/, "") === rel);
      if (hits.length <= MENTION_LIMITS.perName) hits.forEach(addFile);
    }
  }
  return out;
}

/** 資料夾裡的檔案清單（含子資料夾裡的），一行一個、相對於專案；太多時只列前面的。 */
export function dirListing(dir: string, files: readonly ProjectFile[], max = 300): { text: string; total: number } {
  const prefix = dir ? `${dir.toLowerCase()}/` : "";
  const inside = files.filter((f) => f.rel.toLowerCase().startsWith(prefix)).map((f) => f.rel);
  inside.sort((a, b) => a.localeCompare(b, "en"));
  const lines = inside.slice(0, max);
  // 給模型看的說明，不顯示在介面上，不翻譯。
  if (inside.length > max) lines.push(`…（還有 ${inside.length - max} 個檔案沒有列出）`); // i18n-ignore
  return { text: lines.join("\n"), total: inside.length };
}

/** 大約的 token 數（和原生端估地端模型上下文的算法一樣：中日韓的字一個算一個，其餘四個字元算一個）。 */
export function estimateTokens(text: string): number {
  let wide = 0;
  let narrow = 0;
  for (const ch of text) {
    if ((ch.codePointAt(0) ?? 0) >= 0x2e80) wide++;
    else narrow++;
  }
  return wide + Math.ceil(narrow / 4);
}

/**
 * 把要附上的文件裁到 `budget` 個 token 以內：照順序放，放不下的那一份只留前面一段，後面的不附。
 * `cut` 是有沒有裁掉內容。
 */
export function fitToTokens<T extends { name: string; text: string }>(notes: readonly T[], budget: number): { notes: T[]; cut: boolean } {
  const out: T[] = [];
  let left = budget;
  let cut = false;
  for (const n of notes) {
    // 每一份外面還有 <document title="…"> 的標記。
    const need = estimateTokens(n.text) + estimateTokens(n.name) + 12;
    if (need <= left) {
      out.push(n);
      left -= need;
      continue;
    }
    cut = true;
    const room = left - estimateTokens(n.name) - 48;
    if (room >= 200) {
      // 從前面取到放得下：先照比例估，再往回收到真的放得下。
      let keep = Math.floor((n.text.length * room) / Math.max(1, estimateTokens(n.text)));
      while (keep > 0 && estimateTokens(n.text.slice(0, keep)) > room) keep = Math.floor(keep * 0.9);
      // 給模型看的說明，不顯示在介面上，不翻譯。
      if (keep > 0) out.push({ ...n, text: `${n.text.slice(0, keep)}\n…（內容太長，後面沒有附上）` }); // i18n-ignore
    }
    break;
  }
  return { notes: out, cut };
}

/** 問整個專案時，用來在檔案內容裡搜尋的詞：最多 `max` 個，長的優先（短的詞到處都有）。 */
export function searchTerms(terms: readonly string[], max = 6): string[] {
  return terms
    .filter((x) => (/^[a-z0-9]/.test(x) ? x.length >= 3 : x.length >= 2))
    .sort((a, b) => b.length - a.length)
    .slice(0, max);
}
