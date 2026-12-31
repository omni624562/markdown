/**
 * 排除名單（原始碼控制）：把沒有勾選的新檔案整理成要排除的項目。這裡只有純函式；
 * 對話框與選單在 app/git-exclude.ts，寫入在原生端（desktop/src/git_ignore.rs）。
 */

export interface ChangeLike {
  path: string;
  status: string;
}

export interface ExcludeEntry {
  path: string;
  kind: "file" | "dir" | "ext";
}

export interface ExcludeItem extends ExcludeEntry {
  /** 顯示用：相對於專案、用 / 分隔（資料夾結尾有 /）。 */
  label: string;
  /** 資料夾：裡面有幾個檔案。 */
  count: number;
}

export interface ExcludePlan {
  items: ExcludeItem[];
  /** 選到但不能排除的（Git 已經在追蹤的檔案）。 */
  skipped: number;
}

const sepOf = (path: string): string => (path.includes("\\") ? "\\" : "/");

/**
 * 要排除的項目。只有還沒追蹤的檔案（`untracked`）能排除；一個資料夾裡的新檔案全部都選了，就排除整個資料夾
 * （取最上層的那一個；專案的根目錄不算），之後放進去的檔案也一併排除。
 */
export function excludePlan(changes: readonly ChangeLike[], picked: ReadonlySet<string>, root: string): ExcludePlan {
  const sep = sepOf(root);
  const base = root.endsWith(sep) ? root : root + sep;
  const rel = (path: string): string => (path.startsWith(base) ? path.slice(base.length) : path).split(sep).join("/");
  const untracked = changes.filter((c) => c.status === "untracked");
  const chosen = untracked.filter((c) => picked.has(c.path));
  const skipped = [...picked].filter((p) => !chosen.some((c) => c.path === p)).length;
  // 每個資料夾裡有幾個新檔案、其中選了幾個。
  const total = new Map<string, number>();
  const taken = new Map<string, number>();
  const dirsOf = (r: string): string[] => {
    const parts = r.split("/").slice(0, -1);
    return parts.map((_, i) => parts.slice(0, i + 1).join("/"));
  };
  for (const c of untracked) for (const d of dirsOf(rel(c.path))) total.set(d, (total.get(d) ?? 0) + 1);
  for (const c of chosen) for (const d of dirsOf(rel(c.path))) taken.set(d, (taken.get(d) ?? 0) + 1);
  const items = new Map<string, ExcludeItem>();
  for (const c of chosen) {
    const r = rel(c.path);
    // 最上層、裡面的新檔案全部都選了的資料夾。
    const dir = dirsOf(r).find((d) => total.get(d) === taken.get(d));
    if (dir) {
      if (!items.has(`${dir}/`)) items.set(`${dir}/`, { path: base + dir.split("/").join(sep), kind: "dir", label: `${dir}/`, count: taken.get(dir) ?? 0 });
    } else {
      items.set(r, { path: c.path, kind: "file", label: r, count: 1 });
    }
  }
  return { items: [...items.values()].sort((a, b) => a.label.localeCompare(b.label, "en")), skipped };
}

/** 單一檔案「加到 .gitignore…」可以選的範圍：這個檔案、所在的資料夾（不在根目錄時）、同類型的檔案（有副檔名時）。 */
export function ignoreChoices(path: string, root: string): { file: ExcludeEntry; dir: (ExcludeEntry & { label: string }) | null; ext: (ExcludeEntry & { label: string }) | null } {
  const sep = sepOf(root);
  const base = root.endsWith(sep) ? root : root + sep;
  const rel = path.startsWith(base) ? path.slice(base.length) : path;
  const at = rel.lastIndexOf(sep);
  const name = rel.slice(at + 1);
  const ext = /\.([A-Za-z0-9_-]+)$/.exec(name)?.[1] ?? null;
  return {
    file: { path, kind: "file" },
    dir: at > 0 ? { path: base + rel.slice(0, at), kind: "dir", label: `${rel.slice(0, at).split(sep).join("/")}/` } : null,
    ext: ext && name.length > ext.length + 1 ? { path, kind: "ext", label: `*.${ext}` } : null,
  };
}
