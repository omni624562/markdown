/**
 * Excel 內建檢視的尋找（Ctrl+F，用內容上方的找字列）：找所有工作表的儲存格（不分大小寫；篩選掉的列不找），
 * 從目前的工作表開始；換到別的工作表裡的那一個時切過去，選到那一格並捲到中間，目前工作表裡符合的格子都標出來。
 */
import type { Sheet } from "../office-read.ts";
import { registerContentFind } from "../ui/issue-view.ts";

export interface SheetFindHost {
  view: HTMLElement;
  sheets: Sheet[];
  index(): number;
  select(i: number): void;
  pick(row: number, col: number): void;
  /** 篩選掉的列（不找）。 */
  hidden(sheet: number, row: number): boolean;
}

interface Match {
  sheet: number;
  row: number;
  col: number;
}

export function setupSheetFind(host: SheetFindHost): { repaint(): void } {
  const { view, sheets } = host;
  let matches: Match[] = [];
  let current = -1;

  const cell = (row: number, col: number) => view.querySelectorAll<HTMLTableRowElement>("table.sheet-grid tbody tr")[row]?.querySelector<HTMLElement>(`td[data-c="${col}"]`) ?? null;

  function repaint(): void {
    for (const td of view.querySelectorAll(".sheet-found")) td.classList.remove("sheet-found", "sheet-found-current");
    const i = host.index();
    matches.forEach((m, n) => {
      if (m.sheet !== i) return;
      const td = cell(m.row, m.col);
      td?.classList.add("sheet-found");
      if (n === current) td?.classList.add("sheet-found-current");
    });
  }

  registerContentFind(view, {
    search(query) {
      matches = [];
      current = -1;
      const q = query.toLowerCase();
      if (q) {
        // 從目前的工作表開始，接著後面的、再繞回前面的。
        const start = host.index();
        for (let k = 0; k < sheets.length; k++) {
          const s = (start + k) % sheets.length;
          sheets[s].rows.forEach((row, r) => {
            if (host.hidden(s, r)) return;
            row.forEach((v, c) => {
              if (v && v.toLowerCase().includes(q)) matches.push({ sheet: s, row: r, col: c });
            });
          });
        }
      }
      repaint();
      return matches.length;
    },
    show(n) {
      const m = matches[n];
      if (!m) return;
      current = n;
      // 選格子時可以編輯的話焦點會移到格子上：找字列還要繼續按 Enter 找下一個，焦點放回去。
      const typing = document.activeElement instanceof HTMLElement && !view.contains(document.activeElement) ? document.activeElement : null;
      if (m.sheet !== host.index()) host.select(m.sheet);
      host.pick(m.row, m.col);
      typing?.focus({ preventScroll: true });
      repaint();
      cell(m.row, m.col)?.scrollIntoView({ block: "center", inline: "center" });
    },
    clear() {
      matches = [];
      current = -1;
      repaint();
    },
  });
  return { repaint };
}
