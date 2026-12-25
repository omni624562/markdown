import { t } from "../i18n.ts";
import { type Command, type Commands, formatKeys, fuzzyScore } from "../commands.ts";
import * as storage from "../storage.ts";
import { icon } from "./icons.ts";
import { Picker } from "./picker.ts";
import { searchWords } from "../search-words.ts";

/** 指令分類的顯示順序（指令面板、快速鍵一覽共用）；沒列到的分類排在最後。 */
export function commandGroups(): string[] {
  return [
    t("檔案"),
    t("分頁"),
    t("編輯"),
    t("格式"),
    t("插入"),
    t("檢視"),
    t("資料夾與專案"),
    t("匯入與匯出"),
    "Git",
    "Azure DevOps",
    t("AI 與終端機"),
    t("說明"),
  ];
}

/** 依分類排序；同一分類保持註冊的順序。 */
export function sortByGroup(list: Command[]): Command[] {
  const order = commandGroups();
  const rank = (g: string) => {
    const i = order.indexOf(g);
    return i < 0 ? order.length : i;
  };
  return list.map((c, i) => ({ c, i })).sort((a, b) => rank(a.c.group) - rank(b.c.group) || a.i - b.i).map((x) => x.c);
}

const RECENT_KEY = "palette-recent";
const RECENT_LIMIT = 5;

/** 沒有輸入時：最近用過的指令放最前面，其餘依分類分區；輸入時依符合程度排序。 */
export function paletteItems(all: Command[], query: string, recent: string[]): { c: Command; section?: string }[] {
  const list = all.filter((c) => c.id !== "palette");
  if (query.trim()) {
    const score = (q: string, c: Command) => Math.max(fuzzyScore(q, c.title), fuzzyScore(q, `${c.group} ${c.title}`) - 1, c.keywords ? fuzzyScore(q, c.keywords) - 2 : 0);
    // 同義詞（「儲存」找得到「存檔」）排在照字面找到的後面。
    const others = searchWords(query).slice(1);
    return list
      .map((c) => ({ c, score: Math.max(score(query, c), ...others.map((q) => score(q, c) - 3)) }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .map((x) => ({ c: x.c }));
  }
  const byId = new Map(list.map((c) => [c.id, c]));
  const used = recent.flatMap((id) => byId.get(id) ?? []).slice(0, RECENT_LIMIT);
  return [
    ...used.map((c) => ({ c, section: t("最近使用") })),
    ...sortByGroup(list.filter((c) => !used.includes(c))).map((c) => ({ c, section: c.group })),
  ];
}

/**
 * 指令面板（Ctrl/⌘+Shift+P）：輸入關鍵字即可找到所有功能並看到對應的快速鍵。
 */
export class Palette {
  #picker: Picker<{ c: Command; section?: string }>;

  constructor(commands: Commands) {
    this.#picker = new Picker({
      label: t("指令面板"),
      placeholder: t("輸入指令名稱，例如「匯出」「表格」「深色」"),
      empty: t("找不到符合的指令"),
      columns: true,
      // 和快速開啟一樣，從標題列的搜尋框往下展開（位置、樣子一樣；前面的圖示換成指令的）。
      top: true,
      searchIcon: "command",
      anchor: () => document.querySelector<HTMLElement>("#title-search"),
      query: (q) => paletteItems(commands.available(), q, recentCommandIds()),
      render: ({ c, section }) => {
        const keys = c.keys ?? c.shownKeys;
        return {
          title: c.title,
          // 分區顯示時標題已經說明分類；搜尋結果才在右邊註明。狀態（例如還沒登入）放在分類前面。
          detail: [c.unavailable?.() ?? c.note?.(), section ? undefined : c.group].filter(Boolean).join(" · ") || undefined,
          section,
          icon: c.icon ?? "command",
          keys: keys && formatKeys(keys),
          // 單選的指令（明暗、配色、文件格式…）：目前選的那一項打勾，和主選單一樣。
          badge: c.checked?.() ? currentMark() : undefined,
        };
      },
      pick: ({ c }) => {
        rememberCommand(c.id);
        void commands.run(c.id);
      },
    });
  }

  open(): void {
    this.#picker.open();
  }
}

/** 名稱後面的勾：這是目前選用的那一項。 */
function currentMark(): HTMLElement {
  const mark = document.createElement("span");
  mark.className = "palette-current";
  mark.title = t("目前");
  // 讀螢幕軟體唸得到「目前」，畫面上只顯示勾。
  mark.append(icon("check"), Object.assign(document.createElement("span"), { className: "palette-current-label", textContent: t("目前") }));
  return mark;
}

/** 記下用過的指令（指令面板、快速開啟的 `>` 共用「最近使用」）。 */
export function rememberCommand(id: string): void {
  storage.save(RECENT_KEY, JSON.stringify([id, ...recentCommandIds().filter((x) => x !== id)].slice(0, RECENT_LIMIT)));
}

export function recentCommandIds(): string[] {
  try {
    const v: unknown = JSON.parse(storage.load(RECENT_KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}
