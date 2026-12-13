/**
 * 比較工作項目 Excel 附件的新舊版本（修改紀錄裡「更新附件 … （比較新舊版本）」）：兩個版本都下載下來，
 * 列出每個工作表改了哪些儲存格（原本 → 改成），新增、刪除的工作表另外寫。開在同一個分頁，按上一頁回到修改紀錄。
 * 換掉的附件在 Azure DevOps 上還留著，所以舊的版本也下載得到。
 */
import { type AdoWorkItem, desktop } from "../desktop.ts";
import { t } from "../i18n.ts";
import { inlineText, issueFileName } from "../issue-doc.ts";
import { readXlsx } from "../office-read.ts";
import { diffSheets } from "../sheet-diff.ts";
import { reportError } from "./git-actions.ts";
import { issueView } from "./wiki-edit.ts";

/** 一個工作表最多列幾格（太多時畫面很長，看不完）。 */
const MAX_ROWS = 500;

/** 表格裡的文字：直線、換行不能出現在 Markdown 表格的格子裡。 */
const cell = (s: string) => (s ? inlineText(s).replace(/\|/g, "\\|").replace(/\r?\n/g, " ↵ ") : t("（空白）"));

export async function compareMarkdown(name: string, before: ArrayBuffer, after: ArrayBuffer): Promise<string> {
  const diff = diffSheets(await readXlsx(before), await readXlsx(after));
  const title = t("比較附件：{name}", { name: inlineText(name) });
  const lines = ["# " + title, ""];
  if (!diff.length) {
    lines.push(t("兩個版本的內容一樣。"));
    return lines.join("\n") + "\n";
  }
  const total = diff.reduce((n, d) => n + d.changes.length, 0);
  lines.push(t("共 {n} 格不同。", { n: total }), "");
  for (const d of diff) {
    lines.push(`## ${inlineText(d.name)}`, "");
    if (d.status === "added") lines.push(t("新增的工作表"), "");
    else if (d.status === "removed") lines.push(t("刪除的工作表"), "");
    if (!d.changes.length) continue;
    const head = [t("儲存格"), t("原本"), t("改成")];
    lines.push("| " + head.join(" | ") + " |", "| --- | --- | --- |");
    for (const c of d.changes.slice(0, MAX_ROWS)) lines.push(`| ${c.cell} | ${cell(c.before)} | ${cell(c.after)} |`);
    lines.push("");
    if (d.changes.length > MAX_ROWS) lines.push(t("還有 {n} 格沒有列出。", { n: d.changes.length - MAX_ROWS }), "");
  }
  return lines.join("\n");
}

/** 開啟比較：`before`、`after` 是舊的與新的附件網址；「插入連結」插入工作項目的連結。 */
export function showAttachmentCompare(item: AdoWorkItem, link: { before: string; after: string; name: string }, insertLink: () => void): void {
  const d = desktop!;
  const name = link.name || "workbook.xlsx";
  const read = async (url: string) => d.readOffice(await d.adoAttachmentView(url, name));
  void issueView
    .show({
      key: `ado-compare:${link.before}:${link.after}`,
      origin: { kind: "ado", icon: "git-compare", text: t("Azure DevOps 工作項目") },
      label: t("比較附件"),
      title: t("比較附件：{name}", { name }),
      webUrl: item.webUrl,
      fileName: issueFileName(t("比較 {name}", { name }), `${item.kind} ${item.id}`),
      load: async () => {
        const [before, after] = await Promise.all([read(link.before), read(link.after)]);
        return compareMarkdown(name, before, after);
      },
      insertLink,
    })
    .catch(reportError);
}
