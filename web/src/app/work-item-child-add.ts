/**
 * 在工作項目分頁新增子項目：「子項目」標題右邊的「＋ 新增子項目」（沒有子項目時在「加入關聯」選單裡），
 * 清單最上面出現一列：選類型、打標題，Enter 建立並掛在這一張底下（Sprint、區域跟著上層）。
 * 建好後重新讀取，這一列留著可以接著打下一個；Esc 或「取消」收起來。
 */
import { type AdoWorkItem, desktop } from "../desktop.ts";
import { t } from "../i18n.ts";
import { icon } from "../ui/icons.ts";
import type { MenuEntry } from "../ui/menu.ts";
import { announce } from "../ui/toast.ts";
import * as storage from "../storage.ts";
import { childGroup, childTools } from "./work-item-children-progress.ts";
import type { WorkItemEditHooks } from "./work-item-edit.ts";
import { forgetListCopies } from "./offline-copies.ts";
import { workItemsPanel } from "./work-items-panel.ts";
import { issueView } from "./wiki-edit.ts";

/** 剛建好子項目的那一張：重新讀取後這一列再打開（接著打下一個）。 */
let again: { id: number; kind: string } | null = null;

/** 類型的清單（讀一次；讀失敗下次再讀）。 */
let kinds: Promise<string[]> | null = null;
function allKinds(): Promise<string[]> {
  kinds ??= desktop!.adoWorkItemFilters().then(
    (f) => f.kinds,
    () => {
      kinds = null;
      return [];
    },
  );
  return kinds;
}

/** 上層是這個類型時，子項目預設的類型。 */
function defaultKind(parent: string, list: readonly string[]): string {
  const remembered = storage.load(`wi-child-kind:${parent}`);
  if (remembered && (!list.length || list.includes(remembered))) return remembered;
  const first = (names: string[]) => names.find((k) => list.includes(k)) ?? names[0];
  if (parent === "Epic") return first(["Feature"]);
  if (parent === "Feature") return first(["User Story", "Product Backlog Item", "Requirement"]);
  return first(["Task"]);
}

/** 「子項目」標題右邊的「＋ 新增子項目」；建好一個之後重新讀取時，這一列接著打開。 */
export function childAddButton(box: HTMLElement, h: WorkItemEditHooks): void {
  const group = childGroup(box);
  if (group) {
    const tools = childTools(group.h3);
    tools.querySelector(":scope > .wi-child-add")?.remove();
    const b = document.createElement("button");
    b.type = "button";
    b.className = "wi-child-add wi-child-tool";
    b.append(icon("plus"), t("新增子項目"));
    b.addEventListener("click", () => openRow(box, h));
    tools.append(b);
  }
  if (again?.id === h.id) openRow(box, h, again.kind);
}

/** 「加入關聯」選單裡的「新增子項目…」（還沒有子項目時，這裡是唯一的入口）。 */
export function addChildEntry(box: HTMLElement, h: WorkItemEditHooks): MenuEntry {
  return { label: t("新增子項目…"), icon: "plus", run: () => openRow(box, h) };
}

function openRow(box: HTMLElement, h: WorkItemEditHooks, kindWanted?: string): void {
  const sec = box.closest<HTMLDetailsElement>("details");
  if (sec) sec.open = true;
  const old = box.querySelector<HTMLElement>(":scope > .wi-child-new");
  if (old) {
    old.querySelector("input")?.focus();
    return;
  }
  const form = document.createElement("form");
  form.className = "wi-child-new";
  const row = document.createElement("div");
  row.className = "wi-child-new-row";
  const kind = document.createElement("select");
  kind.setAttribute("aria-label", t("類型"));
  // 先放預設的類型（不用等伺服器），讀到清單再補上其他的。
  const first = kindWanted ?? defaultKind(h.kind, []);
  kind.append(new Option(first, first, true, true));
  void allKinds().then((list) => {
    const want = kindWanted ?? defaultKind(h.kind, list);
    const others = list.filter((k) => k !== want);
    kind.replaceChildren(new Option(want, want, true, true), ...others.map((k) => new Option(k, k)));
  });
  const title = document.createElement("input");
  title.type = "text";
  title.placeholder = t("子項目的標題");
  title.setAttribute("aria-label", t("子項目的標題"));
  const cancel = document.createElement("button");
  cancel.type = "button";
  cancel.className = "btn btn-small";
  cancel.textContent = t("取消");
  const ok = document.createElement("button");
  ok.type = "submit";
  ok.className = "btn btn-small btn-primary";
  ok.textContent = t("建立");
  row.append(kind, title, cancel, ok);
  const d = h.detail();
  const hint = document.createElement("p");
  hint.className = "wi-child-new-hint";
  const where = [d?.iteration?.split("\\").pop(), d?.area?.replace(/\\/g, " › ")].filter(Boolean).join(t("、"));
  hint.textContent = where ? t("會放在和上層一樣的 {where}；Enter 建立，可以接著打下一個。", { where }) : t("Enter 建立，可以接著打下一個。");
  const error = document.createElement("p");
  error.className = "wi-child-new-error";
  error.hidden = true;
  form.append(row, hint, error);
  const close = () => {
    again = null;
    form.remove();
  };
  cancel.addEventListener("click", close);
  form.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close();
    }
  });
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const name = title.value.trim();
    if (!name) {
      title.focus();
      return;
    }
    const current = h.detail();
    ok.disabled = true;
    ok.textContent = t("建立中…");
    error.hidden = true;
    void desktop!
      .adoWorkItemCreate({
        project: h.project,
        kind: kind.value,
        title: name,
        description: null,
        assignToMe: false,
        parent: h.id,
        iteration: current?.iteration ?? null,
        area: current?.area ?? null,
      })
      .then(async (w: AdoWorkItem) => {
        storage.save(`wi-child-kind:${h.kind}`, kind.value);
        again = { id: h.id, kind: kind.value };
        announce(t("已建立 {kind} {id}：{title}", { kind: w.kind, id: w.id, title: w.title }));
        forgetListCopies("wi-");
        void workItemsPanel?.refresh(true);
        await issueView.reload();
      })
      .catch((err: unknown) => {
        ok.disabled = false;
        ok.textContent = t("建立");
        error.textContent = err instanceof Error ? err.message : String(err);
        error.hidden = false;
      });
  });
  // 有子項目：放在進度條下面、清單上面；沒有：放在段落最後。
  const group = childGroup(box);
  if (group) group.ul.before(form);
  else box.append(form);
  title.focus();
}
