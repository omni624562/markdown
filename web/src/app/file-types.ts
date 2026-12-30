/**
 * 預設用 oMarker 開啟的檔案類型（Windows）：設定裡的「檔案類型」一頁、指令面板的指令、
 * 常開 .md 時只問一次的提示列，和 oMarker 換了位置時的提醒。
 *
 * Windows 不讓程式自己改預設程式：勾選只是登記 oMarker（出現在「開啟方式」清單），
 * 「設成預設…」打開 Windows 自己的選擇視窗，由使用者按「一律」（見 desktop/src/file_types.rs）。
 */
import { desktop, type FileTypeState, type FileTypesStatus } from "../desktop.ts";
import { errorMessage } from "../error-log.ts";
import { t } from "../i18n.ts";
import * as storage from "../storage.ts";
import type { FileTypesHooks } from "../ui/settings-dialog.ts";
import { icon } from "../ui/icons.ts";
import { announce, toast } from "../ui/toast.ts";
import { commands } from "./commands.ts";
import { settingsDialog } from "./settings-ui.ts";

/** 設定裡列出的副檔名（和 desktop/src/file_types.rs 的 TYPES 一樣）。 */
const EXTS = ["md", "markdown", "txt", "log", "json"];
const NAMES: Record<string, () => string> = {
  md: () => t("Markdown 文件"),
  markdown: () => t("Markdown 文件（長副檔名）"),
  txt: () => t("純文字"),
  log: () => t("記錄檔"),
  json: () => "JSON",
};
/** 開過幾次 .md 之後才問（確定常用才問，不要一開就跳出來）。 */
const ASK_AFTER = 3;
const OPENS_KEY = "file-types-md-opens";
const ASKED_KEY = "file-types-asked";
const MOVED_KEY = "file-types-moved-told";

let status: FileTypesStatus | null = null;
let loading: Promise<FileTypesStatus | null> | null = null;
const listeners = new Set<() => void>();

function apply(s: FileTypesStatus): FileTypesStatus {
  status = s;
  for (const fn of listeners) fn();
  return s;
}

function load(): Promise<FileTypesStatus | null> {
  if (!desktop) return Promise.resolve(null);
  loading ??= desktop
    .fileTypes()
    .then(apply)
    .catch(() => null)
    .finally(() => (loading = null));
  return loading;
}

/** 可以設定（Windows 桌面版）。還沒查到時看瀏覽器說的作業系統。 */
function supported(): boolean {
  if (!desktop) return false;
  return status ? status.supported : /Windows/.test(navigator.userAgent);
}

/** 執行一個動作，回來的狀態換上；失敗時說明原因。 */
async function run(job: Promise<FileTypesStatus>): Promise<void> {
  try {
    apply(await job);
  } catch (e) {
    toast(errorMessage(e), { tone: "error" });
  }
}

/** 勾選了、但還沒選 oMarker 的類型（「設成預設…」要問的）。 */
const pending = (s: FileTypesStatus | null): FileTypeState[] => (s?.types ?? []).filter((f) => f.registered && !f.isDefault);
const dotted = (list: FileTypeState[]): string => list.map((f) => `.${f.ext}`).join(t("、"));

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function button(label: string, cls: string, onClick: () => void): HTMLButtonElement {
  const b = el("button", `btn btn-small ${cls}`.trim(), label);
  b.type = "button";
  b.addEventListener("click", onClick);
  return b;
}

/** 設定的「檔案類型」一頁。 */
export function fileTypesPage(): FileTypesHooks | null {
  const d = desktop;
  if (!d || !supported()) return null;
  // 整頁算設定裡的一列：搜尋設定時找得到（「檔案類型」「預設開啟」「副檔名」也找得到）。
  const box = el("div", "settings-row ft-page");
  const keywords = el("span", "sr-only", [t("檔案類型"), t("預設開啟"), t("預設應用程式"), t("副檔名")].join(" "));
  box.id = "file-types-settings";
  const banner = el("div", "ft-banner");
  banner.setAttribute("role", "status");
  const list = el("div", "ft-list");
  const actions = el("div", "ft-actions");
  const hint = el("span", "ft-hint");
  let waiting = false;
  const choose = button(t("設成預設…"), "btn-primary", () => {
    const exts = pending(status).map((f) => f.ext);
    if (!exts.length) return;
    waiting = true;
    render();
    void run(d.fileTypesChoose(exts)).finally(() => {
      waiting = false;
      render();
    });
  });
  choose.id = "file-types-choose";
  const windowsSettings = button(t("打開 Windows 的「預設應用程式」"), "", () => void d.fileTypesSettings().catch((e) => toast(errorMessage(e), { tone: "error" })));
  windowsSettings.id = "file-types-windows";
  actions.append(choose, hint, el("span", "ft-grow"), windowsSettings);
  const where = el("p", "settings-note ft-where");
  box.append(keywords, banner, list, actions, where);

  const row = (ext: string): HTMLElement => {
    const f = status?.types.find((x) => x.ext === ext);
    const done = !!f?.isDefault;
    const r = el("label", `ft-row${done ? " done" : ""}`);
    r.dataset.ext = ext;
    const check = el("input");
    check.type = "checkbox";
    check.checked = !!f?.registered;
    check.disabled = !f;
    check.addEventListener("change", () => {
      check.disabled = true;
      void run(d.fileTypesSet(ext, check.checked));
    });
    const name = el("span", "ft-name", NAMES[ext]?.() ?? ext);
    if (f && !f.registered && f.app) name.append(el("small", "", t("目前用「{app}」開啟", { app: f.app })));
    let tag: HTMLElement;
    if (!f) tag = el("span", "ft-tag", t("讀取中…"));
    else if (f.registered && status?.movedFrom) tag = el("span", "ft-tag warn", t("要重新設定"));
    else if (done) tag = el("span", "ft-tag ok", t("✓ 已用 oMarker 開啟"));
    else if (f.registered) tag = el("span", "ft-tag warn", t("還沒選 oMarker"));
    else tag = el("span", "ft-tag", f.app ?? t("沒有預設程式"));
    r.append(check, el("code", "ft-ext", `.${ext}`), name, tag);
    return r;
  };

  const render = () => {
    list.replaceChildren(...EXTS.map(row));
    const s = status;
    const left = pending(s);
    const on = (s?.types ?? []).filter((f) => f.registered);
    banner.replaceChildren();
    banner.className = "ft-banner";
    if (s?.movedFrom) {
      banner.classList.add("warn");
      const fix = button(t("改到現在的位置"), "btn-primary", () => void run(d.fileTypesFix()));
      fix.id = "file-types-fix";
      banner.append(icon("circle-alert"), el("span", "", t("oMarker 換了位置（原本在 {path}），檔案總管按兩下會找不到程式", { path: s.movedFrom })), fix);
    } else if (on.length && !left.length) {
      banner.classList.add("ok");
      banner.append(icon("check"), el("span", "", t("已經設定好：{exts} 在檔案總管按兩下會用 oMarker 開啟", { exts: dotted(on) })));
    }
    banner.hidden = !banner.childElementCount;
    choose.disabled = waiting || !left.length;
    hint.textContent = !s
      ? t("讀取中…")
      : waiting
        ? t("等你在 Windows 的視窗選擇…")
        : left.length
          ? t("還有 {n} 個勾選的類型沒有選 oMarker", { n: left.length })
          : on.length
            ? t("勾選的都已經設定好")
            : t("先勾選要用 oMarker 開啟的類型");
    where.textContent = s?.exe ? t("oMarker 位置：{path}", { path: s.exe }) : "";
  };
  listeners.add(render);
  render();
  return {
    desc: t("勾選的檔案在檔案總管按兩下就用 oMarker 開啟；oMarker 已經開著時，開成新分頁。Windows 規定預設程式要由你確認一次：按「設成預設…」後，在 Windows 的視窗選 oMarker、按「一律」。"),
    content: [box],
    refresh: () => void load(),
  };
}

// ---- 常開 .md 時只問一次 -----------------------------------------------------------

let bar: HTMLElement | null = null;

function closeBar(): void {
  bar?.remove();
  bar = null;
  storage.save(ASKED_KEY, "1");
}

function showBar(): void {
  const d = desktop;
  if (bar || !d) return;
  const host = document.getElementById("offline-bar");
  if (!host) return;
  bar = el("div", "file-type-bar");
  bar.id = "file-type-bar";
  bar.setAttribute("role", "status");
  const yes = button(t("設成預設…"), "btn-primary", () => {
    closeBar();
    void run(d.fileTypesChoose(["md"]));
  });
  yes.id = "file-type-bar-yes";
  const no = button(t("不用了"), "", () => {
    closeBar();
    announce(t("之後可以到設定的「語言與啟動」改"));
  });
  no.id = "file-type-bar-no";
  bar.append(icon("file-type"), el("span", "file-type-bar-text", t(".md 檔在檔案總管按兩下還不是用 oMarker 開啟")), yes, no);
  host.after(bar);
}

/** 開了一個檔案（從檔案總管、檔案面板）：常開 .md、又還不是預設程式時問一次。 */
export function noteOpened(path: string | undefined): void {
  if (!path || !/\.md$/i.test(path) || !supported() || storage.load(ASKED_KEY)) return;
  const n = Number(storage.load(OPENS_KEY) ?? "0") + 1;
  storage.save(OPENS_KEY, String(n));
  if (n < ASK_AFTER) return;
  void load().then((s) => {
    const md = s?.types.find((f) => f.ext === "md");
    if (!s?.supported || !md) return;
    // 已經是 oMarker：不用問，以後也不問。
    if (md.isDefault) return void storage.save(ASKED_KEY, "1");
    showBar();
  });
}

// ---- oMarker 換了位置 --------------------------------------------------------------

function remindMoved(s: FileTypesStatus | null): void {
  const d = desktop;
  if (!d || !s?.movedFrom || storage.load(MOVED_KEY) === s.movedFrom) return;
  storage.save(MOVED_KEY, s.movedFrom);
  toast(t("oMarker 換了位置，檔案總管按兩下 .md 等檔案會找不到程式"), {
    duration: 20000,
    action: { label: t("改到現在的位置"), primary: true, run: () => void run(d.fileTypesFix()).then(() => announce(t("已改到現在的位置"))) },
  });
}

export function initFileTypes(): void {
  if (!desktop) return;
  commands.register({
    id: "file-types",
    title: t("說明：設定預設開啟的檔案類型…"),
    group: t("說明"),
    icon: "file-type",
    when: supported,
    run: () => settingsDialog.open(t("檔案類型")),
  });
  // 啟動後稍等再查（不和開啟分頁、讀資料夾搶時間）。
  setTimeout(() => void load().then(remindMoved), 4000);
}
