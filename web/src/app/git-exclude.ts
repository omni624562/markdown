/**
 * 排除名單（原始碼控制）：把還沒追蹤的檔案從「變更」裡拿掉。
 * - 檔案的「⋯」：「不要追蹤（只有這台電腦）」「加到 .gitignore…」。
 * - 「變更」旁的「⋯」：「排除檔案…」（列出所有新檔案，勾選要排除的，選只有這台電腦或整個團隊）、「管理排除名單…」。
 * 只有這台電腦的寫進 `.git/info/exclude`，整個團隊的寫進 `.gitignore`（原生端 desktop/src/git_ignore.rs）。
 */
import { desktop } from "../desktop.ts";
import { type ExcludeEntry, excludePlan, ignoreChoices } from "../git-exclude.ts";
import { icon } from "../ui/icons.ts";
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

/** 「不要追蹤（只有這台電腦）」：直接排除這一個檔案。不另外跳通知：檔案從「變更」消失就是結果。 */
export async function excludeLocally(path: string): Promise<void> {
  await write([{ path, kind: "file" }], false);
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
}

interface Picked {
  paths: string[];
  shared: boolean;
}

/** 檔案在專案裡的位置（用 / 分隔）。 */
function relOf(path: string, root: string): string {
  const sep = root.includes("\\") ? "\\" : "/";
  const base = root.endsWith(sep) ? root : root + sep;
  return (path.startsWith(base) ? path.slice(base.length) : path).split(sep).join("/");
}

const dirOf = (rel: string): string => (rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/")) : "");
const nameOf = (rel: string): string => rel.slice(rel.lastIndexOf("/") + 1);

/**
 * 「排除檔案…」：列出所有還沒追蹤的新檔案（依資料夾分組），勾選要排除的，再選範圍。
 * 勾資料夾就是勾裡面全部；`preset` 是一開始就勾好的（在變更清單取消勾選的）。取消時回傳 null。
 */
function pickExclude(files: readonly string[], preset: ReadonlySet<string>, root: string): Promise<Picked | null> {
  const dialog = el("dialog", "choice exclude-dialog");
  dialog.setAttribute("aria-labelledby", "exclude-title");
  const h = el("h2", "", t("排除檔案"));
  h.id = "exclude-title";
  const picked = new Set(files.filter((f) => preset.has(f)));
  const groups = new Map<string, string[]>();
  for (const f of [...files].sort((a, b) => relOf(a, root).localeCompare(relOf(b, root), "en"))) {
    const dir = dirOf(relOf(f, root));
    groups.set(dir, [...(groups.get(dir) ?? []), f]);
  }
  const filter = el("input", "choice-input exclude-filter");
  filter.type = "search";
  filter.placeholder = t("篩選檔名或資料夾");
  filter.setAttribute("aria-label", filter.placeholder);
  const all = el("input", "git-file-check");
  all.type = "checkbox";
  const allLabel = el("label", "exclude-all");
  const allText = el("span");
  allLabel.append(all, allText);
  const list = el("div", "exclude-pick");
  list.setAttribute("role", "group");
  const ok = el("button", "btn btn-primary");
  ok.type = "button";
  const shown = (f: string): boolean => relOf(f, root).toLowerCase().includes(filter.value.trim().toLowerCase());
  const check = (label: string, state: () => { on: boolean; some: boolean }, toggle: (on: boolean) => void): HTMLInputElement => {
    const box = el("input", "git-file-check");
    box.type = "checkbox";
    box.setAttribute("aria-label", label);
    const s = state();
    box.checked = s.on;
    box.indeterminate = !s.on && s.some;
    box.addEventListener("change", () => {
      toggle(box.checked);
      render();
    });
    return box;
  };
  const render = (): void => {
    const rows: HTMLElement[] = [];
    for (const [dir, members] of groups) {
      const visible = members.filter(shown);
      if (!visible.length) continue;
      if (dir) {
        const head = el("label", "exclude-row exclude-dir");
        const n = visible.filter((f) => picked.has(f)).length;
        head.append(
          check(
            t("資料夾 {name}", { name: `${dir}/` }),
            () => ({ on: n === visible.length, some: n > 0 }),
            (on) => visible.forEach((f) => (on ? picked.add(f) : picked.delete(f))),
          ),
          icon("folder"),
          el("span", "exclude-name", `${dir}/`),
          el("span", "exclude-count", String(visible.length)),
        );
        rows.push(head);
      }
      for (const f of visible) {
        const row = el("label", dir ? "exclude-row exclude-child" : "exclude-row");
        const name = nameOf(relOf(f, root));
        row.append(
          check(
            name,
            () => ({ on: picked.has(f), some: false }),
            (on) => (on ? picked.add(f) : picked.delete(f)),
          ),
          icon("file"),
          el("span", "exclude-name", name),
        );
        rows.push(row);
      }
    }
    list.replaceChildren(...(rows.length ? rows : [el("p", "exclude-empty", t("沒有符合的檔案。"))]));
    const visible = files.filter(shown);
    const n = visible.filter((f) => picked.has(f)).length;
    all.checked = visible.length > 0 && n === visible.length;
    all.indeterminate = n > 0 && n < visible.length;
    allText.textContent = t("全部（{n} 個新檔案）", { n: visible.length });
    ok.textContent = picked.size ? t("排除 {n} 個檔案", { n: picked.size }) : t("排除");
    ok.disabled = !picked.size;
  };
  all.addEventListener("change", () => {
    for (const f of files.filter(shown)) {
      if (all.checked) picked.add(f);
      else picked.delete(f);
    }
    render();
  });
  filter.addEventListener("input", render);
  const scope = (value: string, name: string, title: string, note: string, checked: boolean): HTMLLabelElement => {
    const label = el("label", "exclude-scope");
    const radio = el("input");
    radio.type = "radio";
    radio.name = "exclude-scope";
    radio.value = value;
    radio.checked = checked;
    const text = el("span");
    text.append(el("b", "", title), el("small", "", note));
    label.append(radio, icon(name), text);
    return label;
  };
  const scopes = el("div", "exclude-scopes");
  scopes.append(
    scope("local", "eye-off", t("只有這台電腦"), t("不會提交，不影響其他人"), true),
    scope("shared", "users", t("整個團隊"), t("寫進 .gitignore，提交後大家都套用"), false),
  );
  const actions = el("div", "choice-actions");
  const cancel = el("button", "btn", t("取消"));
  cancel.type = "button";
  actions.append(cancel, ok);
  const tools = el("div", "exclude-tools");
  tools.append(allLabel);
  // 檔案多的時候才需要篩選。
  if (files.length > 8) tools.append(filter);
  dialog.append(h, el("p", "", t("勾選不想提交的新檔案。排除後不會再出現在「變更」裡，檔案本身不會被刪除。")), tools, list, scopes, actions);
  render();
  return new Promise((resolve) => {
    let result: Picked | null = null;
    cancel.addEventListener("click", () => dialog.close());
    ok.addEventListener("click", () => {
      result = { paths: [...picked], shared: dialog.querySelector<HTMLInputElement>("input[type=radio]:checked")?.value === "shared" };
      dialog.close();
    });
    dialog.addEventListener("click", (e) => e.target === dialog && dialog.close());
    dialog.addEventListener("close", () => {
      dialog.remove();
      resolve(result);
    });
    document.body.append(dialog);
    dialog.showModal();
  });
}

/** 「排除檔案…」：`preset` 是變更清單裡沒有勾選的檔案（先幫忙勾好）。 */
export async function excludeFiles(preset: readonly string[]): Promise<void> {
  const root = app.workspaceRoot?.path;
  const changes = gitPanel?.status?.changes;
  if (!root || !changes) return;
  const files = changes.filter((c) => c.status === "untracked").map((c) => c.path);
  if (!files.length) {
    toast(t("沒有可以排除的新檔案（Git 已經在追蹤的檔案不能排除）。"));
    return;
  }
  const pick = await pickExclude(files, new Set(preset), root);
  if (!pick) return;
  const plan = excludePlan(changes, new Set(pick.paths), root);
  await write(
    plan.items.map(({ path, kind }) => ({ path, kind })),
    pick.shared,
  );
}

/** 「管理排除名單…」：列出只有這台電腦排除的項目，可以逐項或全部放回來；.gitignore 只提供打開。 */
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
  const reload = async (): Promise<void> => {
    state = await desktop!.gitExcluded();
    render();
    await gitPanel?.refresh();
  };
  const render = (): void => {
    const list = el("ul", "exclude-pick exclude-rules");
    for (const rule of state.local) {
      const li = el("li", "exclude-row");
      // 規則：`/資料夾/`、`/路徑/檔案`，或 `*.log` 這種樣式。
      const clean = rule.replace(/^\//, "");
      const isDir = clean.endsWith("/");
      const path = isDir ? clean.slice(0, -1) : clean;
      const remove = el("button", "exclude-remove");
      remove.type = "button";
      remove.title = t("放回來");
      remove.setAttribute("aria-label", t("放回來：{name}", { name: clean }));
      remove.append(icon("undo-2"));
      remove.addEventListener("click", () => {
        remove.disabled = true;
        void desktop!.gitExcludeRemove(rule).then(reload).catch(reportError);
      });
      li.append(icon(isDir ? "folder" : "file"), el("span", "exclude-name", nameOf(path) + (isDir ? "/" : "")), el("span", "exclude-in", dirOf(path)), remove);
      list.append(li);
    }
    const localHead = el("div", "exclude-group");
    localHead.append(icon("eye-off"), el("span", "", t("只有這台電腦")), el("span", "exclude-count", String(state.local.length)));
    if (state.local.length > 1) {
      const clear = el("button", "exclude-link", t("全部放回來"));
      clear.type = "button";
      clear.addEventListener("click", () => {
        clear.disabled = true;
        void state.local
          .reduce((p, rule) => p.then(() => desktop!.gitExcludeRemove(rule)), Promise.resolve())
          .then(reload)
          .catch(reportError);
      });
      localHead.append(clear);
    }
    const sharedHead = el("div", "exclude-group");
    sharedHead.append(icon("users"), el("span", "", t("整個團隊")));
    const shared = el("div", "exclude-shared");
    shared.append(icon("file-text"), el("span", "exclude-name", ".gitignore"), el("span", "exclude-in", state.gitignore ? t("{n} 條規則", { n: state.shared }) : t("這個專案還沒有")));
    if (state.gitignore) {
      const open = el("button", "btn", t("打開"));
      open.type = "button";
      open.setAttribute("aria-label", t("打開 .gitignore"));
      const path = state.gitignore;
      open.addEventListener("click", () => {
        dialog.close();
        void openPath(path).catch(reportError);
      });
      shared.append(open);
    }
    body.replaceChildren(localHead, state.local.length ? list : el("p", "exclude-empty", t("還沒有排除任何檔案。")), sharedHead, shared);
  };
  render();
  dialog.append(h, el("p", "", t("這些檔案和資料夾不會出現在「變更」裡。放回來之後會重新出現。")), body, actions);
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
    setupMenu(anchor, null, (): MenuEntry[] => [
      { label: t("排除檔案…"), icon: "eye-off", run: () => void excludeFiles(unchecked).catch(reportError) },
      { label: t("管理排除名單…"), icon: "settings", run: () => void manageExcluded().catch(reportError) },
    ]);
  }
  unchecked = paths;
  Object.assign(anchor.style, { left: `${x}px`, top: `${y}px`, width: "0px", height: "0px" });
  const pop = document.getElementById("git-changes-menu-popover");
  if (pop?.matches(":popover-open")) pop.hidePopover();
  anchor.click();
}
