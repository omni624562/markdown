/**
 * CHANGELOG.md 中一版的說明（Markdown）轉成更新視窗用的結構：開頭的說明文字，加上「新功能」「修正」等分類的項目。
 * 只認得這份檔案用到的寫法（### 分類、- 項目），其他內容當成一般文字；顯示時一律用 textContent。
 */
export interface ReleaseNotes {
  intro: string[];
  sections: { title: string; items: string[] }[];
}

export function parseReleaseNotes(markdown: string): ReleaseNotes {
  const notes: ReleaseNotes = { intro: [], sections: [] };
  const clean = (s: string) => s.replace(/`([^`]*)`/g, "$1").replace(/\*\*([^*]+)\*\*/g, "$1").trim();
  for (const raw of markdown.split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    const heading = /^#{2,4}\s+(.+)$/.exec(line);
    if (heading) {
      notes.sections.push({ title: clean(heading[1]), items: [] });
      continue;
    }
    const item = /^[-*]\s+(.+)$/.exec(line);
    const section = notes.sections.at(-1);
    if (item && section) section.items.push(clean(item[1]));
    else if (item) notes.sections.push({ title: "", items: [clean(item[1])] });
    else if (section?.items.length) section.items[section.items.length - 1] += clean(line);
    else notes.intro.push(clean(line));
  }
  notes.sections = notes.sections.filter((s) => s.items.length);
  return notes;
}

/** CHANGELOG.md 中某一版的說明（`## 1.2.0 — 日期` 到下一個 `## ` 之前）；找不到時回傳空字串。 */
export function notesForVersion(changelog: string, version: string): string {
  const lines = changelog.split("\n");
  const escaped = version.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const head = new RegExp(`^## \\[?v?${escaped}\\]?(\\s|$)`);
  const start = lines.findIndex((l) => head.test(l));
  if (start < 0) return "";
  const end = lines.findIndex((l, i) => i > start && l.startsWith("## "));
  return lines
    .slice(start + 1, end < 0 ? undefined : end)
    .join("\n")
    .trim();
}

/** 一版的說明（Markdown，CHANGELOG.md 裡那一版標題下面的內容）。 */
export interface VersionNotes {
  version: string;
  notes: string;
}

/** 比較 `x.y.z` 版本號：a 比 b 新回傳正數。認不得的版本號當成 0.0.0。 */
export function compareVersions(a: string, b: string): number {
  const parts = (v: string) => {
    const m = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(v.trim());
    return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : [0, 0, 0];
  };
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
}

/** CHANGELOG.md 裡每一版的說明（新的在前）。 */
export function changelogVersions(changelog: string): VersionNotes[] {
  const out: VersionNotes[] = [];
  for (const line of changelog.split("\n")) {
    const m = /^## \[?v?(\d+\.\d+\.\d+)\]?(\s|$)/.exec(line);
    if (m) out.push({ version: m[1], notes: notesForVersion(changelog, m[1]) });
  }
  return out;
}

/**
 * 從 `from`（不含）到 `to`（含）之間每一版的說明合在一起（例如穩定版一次跳過好幾版）：
 * 同一個分類（「新功能」「修正」…）的項目放在一起，新的版本在前。只有一版時就是那一版的說明。
 * 回傳合起來的 Markdown 與包含幾個版本。
 */
export function notesBetween(list: VersionNotes[], from: string, to: string): { changes: string; count: number } {
  const picked = list
    .filter((v) => compareVersions(v.version, from) > 0 && compareVersions(v.version, to) <= 0)
    .sort((a, b) => compareVersions(b.version, a.version));
  if (picked.length <= 1) return { changes: picked[0]?.notes ?? "", count: picked.length };
  const intro: string[] = [];
  const sections = new Map<string, string[]>();
  for (const v of picked) {
    const notes = parseReleaseNotes(v.notes);
    intro.push(...notes.intro);
    for (const sec of notes.sections) sections.set(sec.title, [...(sections.get(sec.title) ?? []), ...sec.items]);
  }
  const body = [...sections].map(([title, items]) => [title ? `### ${title}` : "", ...items.map((i) => `- ${i}`)].filter(Boolean).join("\n"));
  return { changes: [...intro, ...body].join("\n\n"), count: picked.length };
}
