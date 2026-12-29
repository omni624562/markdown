/**
 * 工作項目、Wiki 內容裡連到 Azure DevOps 儲存庫檔案或附件的連結：
 * 辨認出可以直接在 oMarker 閱讀的文字檔（Markdown、純文字、程式碼），不碰畫面，方便測試。
 */

import { underServer } from "./server-url.ts";

export type RepoFileLink =
  | {
      kind: "git";
      project: string;
      repo: string;
      /** 檔案在儲存庫裡的路徑（以 `/` 開頭）。 */
      path: string;
      /** 分支、標籤或提交（網址裡 `version=GBmain` 的 `main`）。 */
      version: string | null;
      versionType: "branch" | "tag" | "commit" | null;
      name: string;
    }
  | { kind: "attachment"; url: string; name: string };

/** 可以在 oMarker 閱讀的檔案（副檔名）。 */
const TEXT_FILE =
  /\.(md|markdown|mdx|txt|log|json|jsonc|ya?ml|toml|ini|cfg|conf|csv|tsv|xml|html?|css|scss|less|js|mjs|cjs|jsx|ts|tsx|py|rb|go|rs|java|kt|cs|c|h|cc|cpp|hpp|swift|php|sh|bash|ps1|psm1|bat|cmd|sql|gradle|properties|env|dockerfile|editorconfig|gitignore)$/i;

export function isReadableFileName(name: string): boolean {
  return TEXT_FILE.test(name) || /^(readme|license|changelog|dockerfile|makefile)$/i.test(name);
}

export function isMarkdownName(name: string): boolean {
  return /\.(md|markdown|mdx)$/i.test(name);
}

function decode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

const VERSION_TYPES = { GB: "branch", GT: "tag", GC: "commit" } as const;

/** 可以在 oMarker 裡放大檢視的圖片（副檔名；SVG 可能帶指令碼，不算）。 */
export function isImageName(name: string): boolean {
  return /\.(png|jpe?g|gif|webp|bmp)$/i.test(name);
}

/**
 * `href` 是不是連線中那台伺服器（`base` 是集合的網址）上、可以閱讀的儲存庫檔案或附件。
 * 網址的寫法可以和連線設定不同（http／https、埠號、只寫電腦名稱）；附件的網址改用連線設定的伺服器。
 */
export function parseRepoFileLink(href: string, base: string): RepoFileLink | null {
  return serverFileLink(href, base, isReadableFileName);
}

/**
 * 連到伺服器上的圖片：工作項目的附件、儲存庫（含 Wiki 的儲存庫）裡的圖片，
 * 包括 Git 的網頁網址（`/_git/儲存庫?path=…`）與 API 的網址（`/_apis/git/repositories/…/items?path=…`）。
 */
/** 連到伺服器上儲存庫裡的 PDF、Office 文件、郵件（例如 Wiki 的附件）。 */
export function parseViewerLink(href: string, base: string): RepoFileLink | null {
  const link = serverFileLink(href, base, (name) => /\.(pdf|docx|xlsx|pptx|msg)$/i.test(name));
  return link?.kind === "git" ? link : null;
}

/** 連到伺服器上儲存庫裡的 ZIP 壓縮檔（例如 Wiki 的附件）：在分頁裡列出內容。只做 .zip。 */
export function parseZipLink(href: string, base: string): Extract<RepoFileLink, { kind: "git" }> | null {
  const link = serverFileLink(href, base, (name) => /\.zip$/i.test(name));
  return link?.kind === "git" ? link : null;
}

export function parseImageLink(href: string, base: string): RepoFileLink | null {
  return serverFileLink(href, base, isImageName);
}

function serverFileLink(href: string, base: string, accept: (name: string) => boolean): RepoFileLink | null {
  const at = underServer(href, base);
  if (!at) return null;
  const { rest, params: query } = at;
  const attachment = /^(?:\/[^/]+)?\/_apis\/wit\/attachments\/[^/]+$/i.exec(rest);
  if (attachment) {
    const name = query.get("fileName") ?? "";
    return name && accept(name) ? { kind: "attachment", url: `${at.root}${rest}${at.search}`, name } : null;
  }
  // `/專案/_git/儲存庫?path=/docs/a.md&version=GBmain`；舊版也可能省略專案（和儲存庫同名）。
  // `/專案/_apis/git/repositories/儲存庫/items?path=/.attachments/a.png`：Wiki 附件的網址常是這種。
  const git =
    /^(?:\/([^/]+))?\/_git\/([^/]+)\/?$/i.exec(rest) ?? /^(?:\/([^/]+))?\/_apis\/git\/repositories\/([^/]+)\/items\/?$/i.exec(rest);
  if (!git) return null;
  const rawPath = query.get("path");
  if (!rawPath) return null;
  const path = rawPath.startsWith("/") ? rawPath : `/${rawPath}`;
  const name = path.slice(path.lastIndexOf("/") + 1);
  if (!accept(name)) return null;
  const repo = decode(git[2]);
  const version = query.get("version") ?? query.get("versionDescriptor.version");
  const prefixed = version ? VERSION_TYPES[version.slice(0, 2).toUpperCase() as keyof typeof VERSION_TYPES] : undefined;
  // API 網址的版本不加 GB／GT／GC，當成分支。
  const api = !/_git/i.test(rest);
  const type = api ? (version ? "branch" : undefined) : prefixed;
  return {
    kind: "git",
    project: git[1] ? decode(git[1]) : repo,
    repo,
    path,
    version: version && type ? (api ? version : version.slice(2)) : null,
    versionType: type ?? null,
    name,
  };
}

/** 依 `.`、`..` 整理路徑（以 `/` 開頭）。 */
function normalize(path: string): string {
  const out: string[] = [];
  for (const part of path.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") out.pop();
    else out.push(part);
  }
  return `/${out.join("/")}`;
}

/** 儲存庫檔案內容裡的相對路徑（連結、圖片）指到儲存庫裡的哪個檔案；網址、錨點回傳 null。 */
export function resolveRepoPath(fromFile: string, href: string): string | null {
  const raw = href.trim().split(/[?#]/)[0];
  if (!raw || /^([a-z][a-z0-9+.-]*:|\/\/)/i.test(raw)) return null;
  const path = decode(raw);
  const dir = fromFile.slice(0, fromFile.lastIndexOf("/"));
  return normalize(path.startsWith("/") ? path : `${dir}/${path}`);
}

/** 儲存庫檔案在瀏覽器裡的網址（同一個分支）。 */
export function repoFileUrl(base: string, link: Extract<RepoFileLink, { kind: "git" }>, path = link.path): string {
  const root = base.trim().replace(/\/+$/, "");
  const prefix = { branch: "GB", tag: "GT", commit: "GC" } as const;
  const version = link.version && link.versionType ? `&version=${prefix[link.versionType]}${encodeURIComponent(link.version)}` : "";
  return `${root}/${encodeURIComponent(link.project)}/_git/${encodeURIComponent(link.repo)}?path=${encodeURIComponent(path)}${version}`;
}

/** 程式碼檔案用哪種語言上色（Markdown 程式碼區塊的語言名稱）。 */
export function fenceLanguage(name: string): string {
  const ext = name.slice(name.lastIndexOf(".") + 1).toLowerCase();
  const map: Record<string, string> = { yml: "yaml", mjs: "js", cjs: "js", ps1: "powershell", psm1: "powershell", sh: "bash", h: "c", hpp: "cpp", cc: "cpp", htm: "html", txt: "", log: "" };
  return map[ext] ?? ext;
}

/** JSON 超過這個大小就不重新排版（解析、縮排很大的檔案會卡住畫面）。 */
const PRETTY_JSON_MAX = 32_000_000;

/** 平均一行超過這麼多字，當成「擠成一行」的檔案。 */
const MINIFIED_LINE = 400;

/**
 * 不是合法 JSON（多一個逗號、有註解、被截斷）但擠成一行的內容：照括號和逗號重新縮排，
 * 字串和註解原樣保留。只動空白，不檢查對不對。
 */
export function looseJson(text: string): string {
  const out: string[] = [];
  let depth = 0;
  const line = () => out.push("\n", "  ".repeat(depth));
  const n = text.length;
  /** 跳過空白後的下一個字的位置。 */
  const skip = (i: number) => {
    while (i < n && (text.charCodeAt(i) <= 32 || text[i] === "\ufeff")) i++;
    return i;
  };
  for (let i = skip(0); i < n; ) {
    const c = text[i];
    if (c === '"') {
      // 字串：找到沒被反斜線跳脫的下一個引號。
      let j = i + 1;
      for (;;) {
        j = text.indexOf('"', j);
        if (j === -1) {
          j = n - 1;
          break;
        }
        let back = 0;
        while (text[j - 1 - back] === "\\") back++;
        if (back % 2 === 0) break;
        j++;
      }
      out.push(text.slice(i, j + 1));
      i = skip(j + 1);
    } else if (c === "{" || c === "[") {
      const close = c === "{" ? "}" : "]";
      const next = skip(i + 1);
      if (text[next] === close) {
        out.push(c, close);
        i = skip(next + 1);
      } else {
        out.push(c);
        depth++;
        line();
        i = next;
      }
    } else if (c === "}" || c === "]") {
      depth = Math.max(0, depth - 1);
      line();
      out.push(c);
      i = skip(i + 1);
    } else if (c === ",") {
      out.push(c);
      i = skip(i + 1);
      // 逗號後面接註解時，註解留在同一行。
      if (text[i] !== "/" || (text[i + 1] !== "/" && text[i + 1] !== "*")) line();
      else out.push(" ");
    } else if (c === ":") {
      out.push(": ");
      i = skip(i + 1);
    } else if (c === "/" && text[i + 1] === "/") {
      const end = text.indexOf("\n", i);
      const j = end === -1 ? n : end;
      out.push(text.slice(i, j).trimEnd());
      i = skip(j);
      if (i < n && text[i] !== "}" && text[i] !== "]") line();
    } else if (c === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      const j = end === -1 ? n : end + 2;
      out.push(text.slice(i, j));
      i = skip(j);
      if (i < n && text[i] !== "}" && text[i] !== "]" && text[i] !== ",") line();
    } else {
      // 數字、true／false／null，或看不懂的字：連續的一段原樣留著。
      let j = i + 1;
      while (j < n && !'"{}[],:/'.includes(text[j]) && text.charCodeAt(j) > 32) j++;
      out.push(text.slice(i, j));
      i = skip(j);
    }
  }
  return out.join("");
}

/**
 * 文字檔的內容放進程式碼區塊（照副檔名上色；圍欄比內容裡最長的 ` 多一個）。
 * JSON 重新縮排成一行一個欄位，`\uXXXX` 還原成原本的字（常見的是擠成一行、中文寫成跳脫碼的檔案）；
 * 不是合法的 JSON：擠成一行的照括號重新縮排（`looseJson`），其餘照原樣；太大時也照原樣。
 */
export function codeBlock(name: string, text: string): string {
  let body = text.replace(/\n$/, "");
  if (/\.jsonc?$/i.test(name) && body.length <= PRETTY_JSON_MAX) {
    try {
      body = JSON.stringify(JSON.parse(body), null, 2);
    } catch {
      // 不是合法的 JSON（有註解、結尾多一個逗號…）：本來就分行的照原樣；擠成一行的照括號重新縮排，不然沒辦法看。
      if (body.length > MINIFIED_LINE && body.length / (body.split("\n").length || 1) > MINIFIED_LINE) body = looseJson(body);
    }
  }
  const fence = "`".repeat(Math.max(3, ...[...body.matchAll(/`+/g)].map((m) => m[0].length + 1)));
  return `${fence}${fenceLanguage(name)}\n${body}\n${fence}`;
}

/**
 * Wiki 頁面的名稱是資料檔（`findings.json`、`設定.yaml`）：內容不是 Markdown，要照原本的格式顯示。
 * 只認資料、設定檔的副檔名——`.js`、`.cs`、`.net` 這類常出現在一般頁名裡（「Node.js」「ASP.NET」），不算。
 */
export function isDataFileName(name: string): boolean {
  return /\.(json|jsonc|ya?ml|toml|xml|csv|tsv|ini|properties|sql|log)$/i.test(name);
}
