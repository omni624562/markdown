/**
 * 建立工作項目的「上層工作項目」：可以直接打編號，也可以按「挑選…」從清單找（正在看的、指派給我的，
 * 打字找標題、內容或編號）；正在看工作項目時另有一鍵「設成正在看的…」。選了或打了編號，下面寫出是哪一個。
 *
 * 上層和要建立的工作項目在同一個專案、同一個區域：清單只列這個區域裡的（區域換了跟著換），
 * 標題有關鍵字的排前面，只有內容有的放在後面；自己打的編號在別的區域時，下面註明。
 */
import { type AdoWorkItem, desktop } from "../desktop.ts";
import { t } from "../i18n.ts";
import { Picker, workItemRow } from "../ui/picker.ts";
import { DEFAULT_WORK_ITEM_FILTER } from "../work-item-filter.ts";
import { app } from "./context.ts";
import { knownWorkItem } from "./work-item-updates.ts";

/** 主要區域正在看的工作項目（讀過的才有）。 */
function viewed(): AdoWorkItem | null {
  const m = /^ado:(\d+)$/.exec(app.issueKey ?? "");
  return m ? (knownWorkItem(Number(m[1])) ?? null) : null;
}

const name = (w: AdoWorkItem) => t("{kind} {id}「{title}」", { kind: w.kind, id: w.id, title: w.title });

/** 要建立的工作項目在哪裡：上層要在同一個專案、同一個區域（區域還沒讀到時只看專案）。 */
export interface ParentScope {
  project: string;
  area: string | null;
}

/** 在同一個專案、同一個區域裡。 */
export const inScope = (w: AdoWorkItem, s: ParentScope): boolean => w.project === s.project && (!s.area || w.area === s.area);

/**
 * 標題有所有關鍵字（順序不拘）的排前面（「標題符合」），只有內容有的放後面（「內容符合」）。
 * 打的是編號：編號剛好是它或以它開頭的排前面（「編號符合」），標題裡有這個數字的放後面（「標題符合」）。
 */
export function rankMatches(items: AdoWorkItem[], text: string): (AdoWorkItem & { section?: string })[] {
  if (/^\d+$/.test(text)) {
    const byId = items.filter((w) => String(w.id).startsWith(text)).sort((a, b) => Number(String(b.id) === text) - Number(String(a.id) === text));
    const rest = items.filter((w) => !String(w.id).startsWith(text));
    if (!byId.length || !rest.length) return [...byId, ...rest];
    return [...byId.map((w) => ({ ...w, section: t("編號符合") })), ...rest.map((w) => ({ ...w, section: t("標題符合") }))];
  }
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  const inTitle = (w: AdoWorkItem) => words.every((k) => w.title.toLowerCase().includes(k));
  const title = items.filter(inTitle);
  const body = items.filter((w) => !inTitle(w));
  if (!body.length) return title;
  return [...title.map((w) => ({ ...w, section: t("標題符合") })), ...body.map((w) => ({ ...w, section: t("內容符合") }))];
}

let seq = 0;
let onPick: ((w: AdoWorkItem) => void) | null = null;
let scopeOf: () => ParentScope = () => ({ project: "", area: null });
/** 打開建立的草稿時正在看的工作項目（草稿分頁打開後，主要區域看的就是草稿了）。 */
let hereOf: AdoWorkItem | null = null;
let picker: Picker<AdoWorkItem & { section?: string }> | null = null;

/** 找上層：沒打字時列出正在看的與指派給我的；打字時不限人、狀態，找標題、內容或編號。都只列同一個區域的。 */
function openPicker(pick: (w: AdoWorkItem) => void, scope: () => ParentScope, here: AdoWorkItem | null): void {
  onPick = pick;
  hereOf = here;
  scopeOf = scope;
  picker ??= new Picker<AdoWorkItem & { section?: string }>({
    label: t("上層工作項目"),
    placeholder: t("上層項目：輸入標題關鍵字或編號"),
    empty: t("這個區域裡找不到符合的工作項目"),
    async query(q) {
      if (!desktop) return [];
      const where = scopeOf();
      const text = q.trim().replace(/^#/, "");
      if (!text) {
        const here = hereOf;
        const near = here && inScope(here, where) ? here : null;
        const mine = app.pollItems.filter((w) => w.id !== here?.id && inScope(w, where));
        return [
          ...(near ? [{ ...near, section: t("正在看的") }] : []),
          ...mine.map((w) => ({ ...w, section: t("指派給我的") })),
        ];
      }
      const mine = ++seq;
      await new Promise((r) => setTimeout(r, 250));
      if (mine !== seq) return [];
      const filter = {
        ...DEFAULT_WORK_ITEM_FILTER,
        person: "",
        state: "all" as const,
        projects: where.project ? [where.project] : [],
        areas: where.area ? [where.area] : [],
      };
      // 伺服器找的是區域「底下」的（含子區域），這裡只留同一個區域的。
      const found = (await desktop.adoWorkItems(text, filter)).filter((w) => inScope(w, where));
      return rankMatches(found, text).slice(0, 50);
    },
    workItems: true,
    render: (w) => workItemRow(w, w.section),
    pick: (w) => onPick?.(w),
  });
  picker.open();
}

/**
 * 上層的欄位：編號輸入框、「挑選…」、一鍵設成正在看的、選到的是哪一個。
 * `scope`：要建立的工作項目現在選的專案與區域；改了專案或區域之後呼叫回傳的 `refresh`。
 */
export function parentField(input: HTMLInputElement, scope: () => ParentScope): { element: HTMLElement; refresh(): void } {
  const box = document.createElement("div");
  box.className = "wi-create-parent";
  const row = document.createElement("div");
  row.className = "wi-create-parent-row";
  const choose = Object.assign(document.createElement("button"), { type: "button", className: "btn", textContent: t("挑選…") });
  row.append(input, choose);
  const note = Object.assign(document.createElement("small"), { className: "wi-create-note" });
  note.hidden = true;
  const show = (text: string) => {
    note.textContent = text;
    note.hidden = !text;
  };
  // 選到的是哪一個；不在同一個區域時註明（自己打的編號、之後換了區域）。
  let chosen: AdoWorkItem | null = null;
  const describe = (w: AdoWorkItem) => {
    chosen = w;
    const where = scope();
    if (inScope(w, where)) return show(name(w));
    const place = w.project === where.project ? (w.area ?? w.project) : w.project;
    show(t("{name}：在「{place}」，和這個工作項目不在同一個區域", { name: name(w), place }));
  };
  const set = (w: AdoWorkItem) => {
    input.value = String(w.id);
    describe(w);
    input.dispatchEvent(new Event("picked"));
  };
  // 正在看的工作項目：建立的欄位一做好就記下來（之後打開的草稿分頁會蓋過它）。
  const here = viewed();
  choose.addEventListener("click", () => openPicker(set, scope, here));
  box.append(row);
  let syncQuick = () => {};
  if (here) {
    const quick = Object.assign(document.createElement("button"), {
      type: "button",
      className: "link-button wi-create-parent-here",
      textContent: t("設成正在看的 {name}", { name: `${here.kind} ${here.id}` }),
    });
    quick.addEventListener("click", () => set(here));
    // 已經是它了、或它在別的區域（不能當上層）：不用按。
    syncQuick = () => (quick.hidden = input.value.trim().replace(/^#/, "") === String(here.id) || !inScope(here, scope()));
    input.addEventListener("input", syncQuick);
    input.addEventListener("picked", syncQuick);
    syncQuick();
    box.append(quick);
  }
  box.append(note);
  // 自己打的編號：查一下是哪一個。
  let lookup = 0;
  input.addEventListener("input", () => {
    lookup++;
    chosen = null;
    show("");
  });
  input.addEventListener("change", () => {
    const id = Number(input.value.trim().replace(/^#/, ""));
    if (!desktop || !Number.isInteger(id) || id <= 0) return;
    const mine = ++lookup;
    const known = knownWorkItem(id);
    if (known) return describe(known);
    show(t("讀取中…"));
    void desktop
      .adoWorkItemsByIds([id])
      .then(([w]) => mine === lookup && (w ? describe(w) : show(t("找不到工作項目 {id}", { id }))))
      .catch(() => mine === lookup && show(""));
  });
  return {
    element: box,
    refresh() {
      syncQuick();
      if (chosen && input.value.trim().replace(/^#/, "") === String(chosen.id)) describe(chosen);
    },
  };
}
