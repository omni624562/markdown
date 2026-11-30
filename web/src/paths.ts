/**
 * 處理桌面版傳來的檔案路徑。Windows 用 `\`、其他系統用 `/`，這裡兩種都接受，
 * 並沿用路徑原本的分隔符號。
 */

function separator(path: string): string {
  return path.includes("\\") ? "\\" : "/";
}

/** 路徑所在的資料夾；沒有上層時回傳空字串。 */
export function dirname(path: string): string {
  const i = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  if (i < 0) return "";
  // 保留根目錄本身的分隔符號（`/`、`C:\`）。
  return i === 0 || (i === 2 && path[1] === ":") ? path.slice(0, i + 1) : path.slice(0, i);
}

export function basename(path: string): string {
  return path.slice(Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1);
}

/** `path` 是 `dir` 本身或位於其中。 */
export function isInside(path: string, dir: string): boolean {
  if (path === dir) return true;
  const sep = separator(dir);
  return path.startsWith(dir.endsWith(sep) ? dir : dir + sep);
}

/** 把 `path` 開頭的 `from` 換成 `to`（資料夾改名後更新底下檔案的路徑）。 */
export function rebase(path: string, from: string, to: string): string | null {
  return isInside(path, from) ? to + path.slice(from.length) : null;
}

/** 以 `dir` 為起點解析相對路徑（可含 `./`、`../`，分隔符號可用 `/` 或 `\`）。 */
export function resolvePath(dir: string, relative: string): string {
  const sep = separator(dir);
  const parts = dir.split(/[\\/]/);
  if (parts.length > 1 && parts.at(-1) === "") parts.pop();
  for (const seg of relative.split(/[\\/]/)) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") {
      // 不要退到根目錄（`/` 或 `C:`）之外。
      if (parts.length > 1) parts.pop();
    } else {
      parts.push(seg);
    }
  }
  const joined = parts.join(sep);
  return parts.length === 1 ? joined + sep : joined;
}

/**
 * 從資料夾 `fromDir` 到檔案 `to` 的相對路徑，一律用 `/` 分隔（Markdown 連結用）。
 * Windows 路徑不分大小寫；不在同一個磁碟機時回傳 null。
 */
export function relativePath(fromDir: string, to: string): string | null {
  const windows = /^[a-zA-Z]:|^\\\\/.test(fromDir) || fromDir.includes("\\");
  const split = (p: string) => p.split(/[\\/]/).filter((seg, i) => seg !== "" || i === 0);
  const a = split(fromDir);
  const b = split(to);
  const same = (x: string, y: string) => (windows ? x.toLowerCase() === y.toLowerCase() : x === y);
  if (!a.length || !b.length || !same(a[0], b[0])) return null;
  let common = 0;
  while (common < a.length && common < b.length - 1 && same(a[common], b[common])) common++;
  const up = a.length - common;
  return [...Array<string>(up).fill(".."), ...b.slice(common)].join("/");
}

/**
 * 檢視分頁標頭上寫的位置：檔案在專案資料夾裡時是「專案名稱/子資料夾」，不在裡面（別的資料夾、網路共用資料夾）
 * 時是它所在資料夾的完整路徑，不會寫成專案的名稱。
 */
export function folderLabel(path: string, root: { path: string; name: string } | null): string {
  const dir = dirname(path);
  if (!root) return dir;
  // 檔案相對於專案資料夾的寫法（`docs/api/規格書.pdf`）；要往上走（`../`）就是不在專案裡。
  const rel = relativePath(root.path, path);
  if (rel === null || rel.startsWith("../")) return dir;
  const sub = rel.split("/").slice(0, -1).join("/");
  return sub ? `${root.name}/${sub}` : root.name;
}

/** 本機絕對路徑（`C:\…`、`\\nas\…`、`/home/…`）。 */
export function isAbsolutePath(path: string): boolean {
  return /^[a-zA-Z]:[\\/]/.test(path) || path.startsWith("\\\\") || path.startsWith("/");
}

/**
 * 預覽中的圖片網址若是相對於文件的路徑，回傳解析後的本機路徑；
 * 網址（http:、data: 等）、頁內錨點則回傳 null。
 */
export function localImagePath(src: string, docDir: string): string | null {
  if (!src || src.startsWith("#") || src.startsWith("//")) return null;
  let decoded: string;
  try {
    decoded = decodeURI(src);
  } catch {
    decoded = src;
  }
  if (/^[a-zA-Z]:[\\/]/.test(decoded)) return decoded;
  // 網路路徑（\\伺服器\共用\…）：光是讀取就會連到那台伺服器並送出 Windows 登入資訊，
  // 所以只有文件本身就在同一個網路共用資料夾時才允許。
  if (decoded.startsWith("\\\\")) return sameShare(decoded, docDir) ? decoded : null;
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(src)) return null;
  if (decoded.startsWith("/")) return null; // 網站根目錄的路徑，對本機文件沒有意義
  // 去掉查詢字串與錨點。
  const path = resolvePath(docDir, decoded.replace(/[?#].*$/, ""));
  // 從網路共用資料夾用「..」往上跳到別的共用資料夾也不行。
  return path.startsWith("\\\\") && !sameShare(path, docDir) ? null : path;
}

/** `\\伺服器\共用` 部分（不分大小寫）；不是網路路徑時回傳 null。 */
function shareOf(path: string): string | null {
  const m = /^[\\/]{2}([^\\/]+)[\\/]+([^\\/]+)/.exec(path);
  return m ? `${m[1]}\\${m[2]}`.toLowerCase() : null;
}

/** 兩個路徑在同一個網路共用資料夾。 */
export function sameShare(a: string, b: string): boolean {
  const share = shareOf(a);
  return share !== null && share === shareOf(b);
}

/** Markdown 連結網址：含空白或括號時用 `<…>` 包起來。 */
export function markdownUrl(url: string): string {
  return /[\s()<>]/.test(url) ? `<${url.replace(/[<>]/g, encodeURIComponent)}>` : url;
}
