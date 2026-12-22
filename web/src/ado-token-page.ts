/**
 * Azure DevOps 建立個人存取權杖的網頁：`{集合或組織}/_usersSettings/tokens`。
 * 使用者填的可能是專案、儲存庫、工作項目的網址（和 desktop/src/ado/mod.rs 的 `candidates` 一樣都收），
 * 這裡還沒連線、不能問伺服器哪一段是集合，照網址的寫法判斷；看不出集合時回傳 null。
 * `account` 是已經連線的集合網址：填的網址在它底下時直接用它。
 */
export function tokenPageUrl(input: string, account?: string | null): string | null {
  let u: URL;
  try {
    u = new URL(input.trim());
  } catch {
    return null;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  const page = (base: string) => `${base}/_usersSettings/tokens`;
  const path = u.pathname.split("/").filter(Boolean);
  // `_git`、`_wiki`、`_workitems` 之後是頁面的路徑。
  const end = path.findIndex((s) => s.startsWith("_"));
  const parts = end < 0 ? path : path.slice(0, end);
  // `origin` 不含帳號密碼：貼上 `https://名字@…` 的複製網址時不帶過去。
  const at = (n: number) => (parts.length >= n ? page([u.origin, ...parts.slice(0, n)].join("/")) : null);

  const base = account?.replace(/\/+$/, "");
  const full = [u.origin, ...parts].join("/").toLowerCase();
  if (base && `${full}/`.startsWith(`${base.toLowerCase()}/`)) return page(base);

  // 舊的雲端網址：組織寫在主機名稱裡。
  if (u.hostname.endsWith(".visualstudio.com")) return page(u.origin);
  const named = parts.findIndex((s) => s.toLowerCase() === "defaultcollection");
  if (named >= 0) return at(named + 1);
  // 自架的常裝在 /tfs 底下，集合是下一段；其他的（雲端版、裝在根目錄的）第一段就是。
  return at(parts[0]?.toLowerCase() === "tfs" ? 2 : 1);
}
