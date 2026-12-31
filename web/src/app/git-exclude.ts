/**
 * 排除名單（原始碼控制）：把還沒追蹤的檔案從「變更」裡拿掉。
 * - 檔案的「⋯」：「不要追蹤（只有這台電腦）」「加到 .gitignore…」。
 * - 「變更」旁的「⋯」：「排除沒有勾選的檔案…」（先列出來確認，選只有這台電腦或整個團隊）、「管理排除名單…」。
 * 只有這台電腦的寫進 `.git/info/exclude`，整個團隊的寫進 `.gitignore`（原生端 desktop/src/git_ignore.rs）。
 */
import { desktop } from "../desktop.ts";
import { type ExcludeEntry, type ExcludePlan, excludePlan, ignoreChoices } from "../git-exclude.ts";
import { t } from "../i18n.ts";
import { basename } from "../paths.ts";
import { choose } from "../ui/choice.ts";
import { type MenuEntry, setupMenu } from "../ui/menu.ts";
import { toast } from "../ui/toast.ts";
import { app } from "./context.ts";
import { reportError } from "./git-actions.ts";
import { gitPanel } from "./work-item-updates.ts";
import { openPath } from "./workspace-ui.ts";

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text = ""): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text) e.textContent = text;
  return e;
};

async function write(entries: ExcludeEntry[], shared: boolean): Promise<number> {
  const added = (await desktop?.gitExclude(entries, shared)) ?? 0;
  await gitPanel?.refresh();
  return added;
}

/** 排除之後的提示：可以從這裡打開排除名單（放回來）。 */
function done(message: string): void {
  toast(message, { tone: "success", action: { label: t("管理排除名單…"), run: () => void manageExcluded().catch(reportError) } });
}

/** 「不要追蹤（只有這台電腦）」：直接排除這一個檔案。 */
export async function excludeLocally(path: string): Promise<void> {
  await write([{ path, kind: "file" }], false);
  done(t("已排除「{name}」（只有這台電腦）", { name: basename(path) }));
}

/** 「加到 .gitignore…」：選要排除這個檔案、所在的資料夾，還是同類型的所有檔案。 */
export async function addToGitignore(path: string): Promise<void> {
  const root = app.workspaceRoot?.path;
  if (!root) return;
  const c = ignoreChoices(path, root);
  const options = [
    { id: "file", label: t("這個檔案"), primary: true },
    ...(c.dir ? [{ id: "dir", label: t("資料夾 {name}", { name: c.dir.label }) }] : []),
    ...(c.ext ? [{ id: "ext", label: t("所有 {pattern} 檔案", { pattern: c.ext.label }) }] : []),
    { id: "cancel", label: t("取消") },
  ];
  const pick = await choose(
    t("加到 .gitignore"),
    t("「{name}」不會再出現在「變更」裡。.gitignore 是團隊共用的，提交之後其他人也會套用。", { name: basename(path) }),
    options,
  );
  const entry = pick === "file" ? c.file : pick === "dir" ? c.dir : pick === "ext" ? c.ext : null;
  if (!entry) return;
  await write([{ path: entry.path, kind: entry.kind }], true);
  done(t("已加到 .gitignore"));
}

/** 確認要排除的項目，並選範圍；取消時回傳 null。 */
function confirmExclude(plan: ExcludePlan): Promise<boolean | null> {
  const dialog = el("dialog", "choice exclude-dialog");
  dialog.setAttribute("aria-labelledby", "exclude-title");
  const files = plan.items.reduce((n, i) => n + i.count, 0);
  const h = el("h2", "", t("排除 {n} 個檔案", { n: files }));
  h.id = "exclude-title";
  const p = el("p", "", t("這些檔案不會再出現在「變更」裡，檔案本身不會被刪除。"));
  const list = el("ul", "exclude-list");
  for (const item of plan.items) {
    const li = el("li", "", item.label);
    if (item.kind === "dir") li.append(el("span", "exclude-note", t("（整個資料夾，{n} 個檔案）", { n: item.count })));
    list.append(li);
  }
  dialog.append(h, p, list);
  if (plan.skipped) dialog.append(el("p", "exclude-skipped", t("另外 {n} 個是 Git 已經在追蹤的檔案，不能排除，會略過。", { n: plan.skipped })));
  const scope = (value: string, title: string, note: string, checked: boolean): HTMLLabelElement => {
    const label = el("label", "exclude-scope");
    const radio = el("input");
    radio.type = "radio";
    radio.name = "exclude-scope";
    radio.value = value;
    radio.checked = checked;
    const text = el("span");
    text.append(el("b", "", title), el("small", "", note));
    label.append(radio, text);
    return label;
  };
  const actions = el("div", "choice-actions");
  const cancel = el("button", "btn", t("取消"));
  cancel.type = "button";
  const ok = el("button", "btn btn-primary", t("排除"));
  ok.type = "button";
  actions.append(cancel, ok);
  dialog.append(
    scope("local", t("只有這台電腦"), t("不會提交，不影響其他人（.git/info/exclude）"), true),
    scope("shared", t("整個團隊"), t("寫進 .gitignore，要提交後其他人才會套用"), false),
    actions,
  );
  return new Promise((resolve) => {
    let result: boolean | null = null;
    cancel.addEventListener("click", () => dialog.close());
    ok.addEventListener("click", () => {
      result = dialog.querySelector<HTMLInputElement>("input:checked")?.value === "shared";
      dialog.close();
    });
    dialog.addEventListener("click", (e) => e.target === dialog && dialog.close());
    dialog.addEventListener("close", () => {
      dialog.remove();
      resolve(result);
    });
    document.body.append(dialog);
    dialog.showModal();
    ok.focus();
  });
}

/** 「排除沒有勾選的檔案…」。 */
export async function excludeUnchecked(paths: readonly string[]): Promise<void> {
  const root = app.workspaceRoot?.path;
  const changes = gitPanel?.status?.changes;
  if (!root || !changes) return;
  const plan = excludePlan(changes, new Set(paths), root);
  if (!plan.items.length) {
    toast(paths.length ? t("沒有勾選的都是 Git 已經在追蹤的檔案，不能排除。") : t("先把不要提交的新檔案取消勾選，再排除。"));
    return;
  }
  const shared = await confirmExclude(plan);
  if (shared === null) return;
  await write(
    plan.items.map(({ path, kind }) => ({ path, kind })),
    shared,
  );
  done(shared ? t("已加到 .gitignore") : t("已排除 {n} 個項目（只有這台電腦）", { n: plan.items.length }));
}

/** 「管理排除名單…」：列出只有這台電腦排除的項目，可以逐項移除；.gitignore 只提供打開。 */
export async function manageExcluded(): Promise<void> {
  if (!desktop) return;
  let state = await desktop.gitExcluded();
  const dialog = el("dialog", "choice exclude-dialog");
  dialog.setAttribute("aria-labelledby", "excluded-title");
  const h = el("h2", "", t("排除名單"));
  h.id = "excluded-title";
  const body = el("div");
  const close = el("button", "btn btn-primary", t("關閉"));
  close.type = "button";
  close.addEventListener("click", () => dialog.close());
  const actions = el("div", "choice-actions");
  actions.append(close);
  const render = (): void => {
    const list = el("ul", "exclude-list exclude-rules");
    for (const rule of state.local) {
      const li = el("li");
      const remove = el("button", "btn", t("移除"));
      remove.type = "button";
      remove.setAttribute("aria-label", t("移除 {name}", { name: rule }));
      remove.addEventListener("click", () => {
        remove.disabled = true;
        void desktop!
          .gitExcludeRemove(rule)
          .then(() => desktop!.gitExcluded())
          .then((next) => {
            state = next;
            render();
            return gitPanel?.refresh();
          })
          .catch(reportError);
      });
      li.append(el("span", "", rule), remove);
      list.append(li);
    }
    const shared = el("div", "exclude-shared");
    shared.append(el("span", "", state.gitignore ? t("{n} 條規則", { n: state.shared }) : t("這個專案還沒有 .gitignore")));
    if (state.gitignore) {
      const open = el("button", "btn", t("打開 .gitignore"));
      open.type = "button";
      const path = state.gitignore;
      open.addEventListener("click", () => {
        dialog.close();
        void openPath(path).catch(reportError);
      });
      shared.append(open);
    }
    body.replaceChildren(
      el("h3", "exclude-group", t("只有這台電腦")),
      state.local.length ? list : el("p", "exclude-empty", t("還沒有排除任何檔案。")),
      el("h3", "exclude-group", t("整個團隊（.gitignore）")),
      shared,
    );
  };
  render();
  dialog.append(h, el("p", "", t("這些檔案和資料夾不會出現在「變更」裡。移除後會重新出現。")), body, actions);
  dialog.addEventListener("click", (e) => e.target === dialog && dialog.close());
  dialog.addEventListener("close", () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
  close.focus();
}

let anchor: HTMLButtonElement | null = null;
let unchecked: readonly string[] = [];

/** 「變更」旁的「⋯」選單。`paths` 是沒有勾選的檔案。 */
export function showChangesMenu(paths: readonly string[], x: number, y: number): void {
  if (!anchor) {
    anchor = el("button", "insert-anchor");
    anchor.type = "button";
    anchor.tabIndex = -1;
    anchor.id = "git-changes-menu";
    document.body.append(anchor);
    setupMenu(anchor, null, (): MenuEntry[] => {
      const n = excludePlan(gitPanel?.status?.changes ?? [], new Set(unchecked), app.workspaceRoot?.path ?? "").items.reduce((sum, i) => sum + i.count, 0);
      return [
        { label: n ? t("排除沒有勾選的檔案（{n}）…", { n }) : t("排除沒有勾選的檔案…"), icon: "eye-off", run: () => void excludeUnchecked(unchecked).catch(reportError) },
        { label: t("管理排除名單…"), icon: "settings", run: () => void manageExcluded().catch(reportError) },
      ];
    });
  }
  unchecked = paths;
  Object.assign(anchor.style, { left: `${x}px`, top: `${y}px`, width: "0px", height: "0px" });
  const pop = document.getElementById("git-changes-menu-popover");
  if (pop?.matches(":popover-open")) pop.hidePopover();
  anchor.click();
}
