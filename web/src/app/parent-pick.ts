/**
 * 建立工作項目的「上層工作項目」：可以直接打編號，也可以按「挑選…」從清單找（正在看的、指派給我的，
 * 打字找標題或編號）；正在看工作項目時另有一鍵「設成正在看的…」。選了或打了編號，下面寫出是哪一個。
 */
import { type AdoWorkItem, desktop } from "../desktop.ts";
import { t } from "../i18n.ts";
import { Picker } from "../ui/picker.ts";
import { DEFAULT_WORK_ITEM_FILTER } from "../work-item-filter.ts";
import { app } from "./context.ts";
import { knownWorkItem } from "./work-item-updates.ts";

/** 主要區域正在看的工作項目（讀過的才有）。 */
function viewed(): AdoWorkItem | null {
  const m = /^ado:(\d+)$/.exec(app.issueKey ?? "");
  return m ? (knownWorkItem(Number(m[1])) ?? null) : null;
}

const name = (w: AdoWorkItem) => t("{kind} {id}「{title}」", { kind: w.kind, id: w.id, title: w.title });

let seq = 0;
let onPick: ((w: AdoWorkItem) => void) | null = null;
let picker: Picker<AdoWorkItem & { section?: string }> | null = null;

/** 找上層：沒打字時列出正在看的與指派給我的；打字時不限人、狀態，找標題或編號。 */
function openPicker(pick: (w: AdoWorkItem) => void): void {
  onPick = pick;
  picker ??= new Picker<AdoWorkItem & { section?: string }>({
    label: t("上層工作項目"),
    placeholder: t("上層項目：輸入標題關鍵字或編號"),
    empty: t("找不到符合的工作項目"),
    async query(q) {
      if (!desktop) return [];
      const text = q.trim().replace(/^#/, "");
      if (!text) {
        const here = viewed();
        const mine = app.pollItems.filter((w) => w.id !== here?.id);
        return [
          ...(here ? [{ ...here, section: t("正在看的") }] : []),
          ...mine.map((w) => ({ ...w, section: t("指派給我的") })),
        ];
      }
      const mine = ++seq;
      await new Promise((r) => setTimeout(r, 250));
      if (mine !== seq) return [];
      return (await desktop.adoWorkItems(text, { ...DEFAULT_WORK_ITEM_FILTER, person: "", state: "all" })).slice(0, 50);
    },
    render: (w) => ({ title: w.title, detail: [`${w.kind} ${w.id}`, w.state].join("・"), icon: "square-kanban", section: w.section }),
    pick: (w) => onPick?.(w),
  });
  picker.open();
}

/** 上層的欄位：編號輸入框、「挑選…」、一鍵設成正在看的、選到的是哪一個。 */
export function parentField(input: HTMLInputElement): HTMLElement {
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
  const set = (w: AdoWorkItem) => {
    input.value = String(w.id);
    show(name(w));
    input.dispatchEvent(new Event("picked"));
  };
  choose.addEventListener("click", () => openPicker(set));
  box.append(row);
  const here = viewed();
  if (here) {
    const quick = Object.assign(document.createElement("button"), {
      type: "button",
      className: "link-button wi-create-parent-here",
      textContent: t("設成正在看的 {name}", { name: `${here.kind} ${here.id}` }),
    });
    quick.addEventListener("click", () => set(here));
    // 已經是它了：不用再按。
    const sync = () => (quick.hidden = input.value.trim().replace(/^#/, "") === String(here.id));
    input.addEventListener("input", sync);
    input.addEventListener("picked", sync);
    box.append(quick);
  }
  box.append(note);
  // 自己打的編號：查一下是哪一個。
  let lookup = 0;
  input.addEventListener("input", () => {
    lookup++;
    show("");
  });
  input.addEventListener("change", () => {
    const id = Number(input.value.trim().replace(/^#/, ""));
    if (!desktop || !Number.isInteger(id) || id <= 0) return;
    const mine = ++lookup;
    const known = knownWorkItem(id);
    if (known) return show(name(known));
    show(t("讀取中…"));
    void desktop
      .adoWorkItemsByIds([id])
      .then(([w]) => mine === lookup && show(w ? name(w) : t("找不到工作項目 {id}", { id })))
      .catch(() => mine === lookup && show(""));
  });
  return box;
}
