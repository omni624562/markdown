/**
 * 「開始使用」：起始頁上方的一份清單，帶第一次用的人做完幾件事（打開資料夾、連上 Azure DevOps、認識畫面、
 * 看快速鍵、讀「3 分鐘認識 oMarker」）。認識 oMarker 的入口都收在這裡，「☰ → 說明」只放「開始使用」一項。
 * 每一項右邊的按鈕直接去做；做完了自動打勾、變灰（看實際的狀態，不用自己勾）。
 * - 桌面版第一次使用時顯示；按「隱藏這份清單」之後不再顯示，從「☰ → 說明 → 開始使用」或指令面板再打開
 *   （網頁版不主動顯示，從選單打開時一樣有導覽、快速鍵、說明文件三項）。
 * - 都做完時換成「都完成了」，只留「關閉這份清單」。
 * 起始頁的「連線」也放在這裡：清單上已經有「連上 Azure DevOps」時，「連線」不再重複列出。
 */
import { desktop } from "../desktop.ts";
import { t } from "../i18n.ts";
import { saveDraft } from "../session.ts";
import * as storage from "../storage.ts";
import { icon } from "../ui/icons.ts";
import type { StartAction } from "../ui/start-page.ts";
import { openWelcome } from "./activity-bar.ts";
import { app } from "./context.ts";
import { commands } from "./commands.ts";
import { settingsDialog } from "./settings-ui.ts";
import { startScreenTour } from "./screen-tour.ts";
import { showShortcuts } from "./shortcuts-dialog.ts";

/** "show"：起始頁上顯示清單；"hidden"：使用者關掉了；沒有值：更新上來的舊使用者，不主動顯示。 */
const KEY = "getting-started";
/** 做過的步驟（沒有實際狀態可以看的，例如看過快速鍵）。 */
const DONE_KEY = "getting-started-done";

/** Azure DevOps、GitHub 的帳號讀到了沒（讀到之前不列「連線」，免得已連線的人看到一閃而過的連結）。 */
let accountsReady = false;
export function setAccountsReady(): void {
  accountsReady = true;
}

/** 桌面版第一次使用：起始頁顯示「開始使用」（網頁版從「說明：開始使用」打開）。 */
export function gettingStartedFirstLaunch(): void {
  if (desktop && storage.load(KEY) === null) storage.save(KEY, "show");
}

function doneSteps(): string[] {
  try {
    const v = JSON.parse(storage.load(DONE_KEY) ?? "[]") as unknown;
    return Array.isArray(v) ? v.filter((s): s is string => typeof s === "string") : [];
  } catch {
    return [];
  }
}

/** 做過了某一步（導覽的按鈕用來打勾）。 */
export function stepDone(id: string): boolean {
  return doneSteps().includes(id);
}

/** 記下做過了某一步（例如打開過快速鍵一覽，不管是從清單還是按 F1）。 */
export function markStep(id: string): void {
  const done = doneSteps();
  if (!done.includes(id)) storage.save(DONE_KEY, JSON.stringify([...done, id]));
}

interface Step {
  id: string;
  icon: string;
  label: string;
  /** 做完時的說明（例如打開的是哪個資料夾）。 */
  doneText?: string;
  /** null：還不知道（例如帳號還沒讀到），顯示「讀取中…」。 */
  done: boolean | null;
  action: string;
  run(): void;
}

function steps(): Step[] {
  const list: Step[] = [];
  const run = (id: string) => () => void commands.run(id).catch(() => undefined);
  if (desktop) {
    const folder = app.workspaceRoot;
    list.push({
      id: "folder",
      icon: "folder-open",
      label: t("打開一個資料夾或 Git 專案"),
      doneText: folder ? t("已經打開「{name}」", { name: folder.name }) : undefined,
      done: !!folder,
      action: t("開啟資料夾…"),
      run: run("open-folder"),
    });
  }
  if (desktop && app.ado) {
    const account = accountsReady ? app.ado.account : undefined;
    list.push({
      id: "ado",
      icon: "briefcase-business",
      label: t("連上 Azure DevOps（工作項目、Wiki）"),
      doneText: account ? t("已經連上") : undefined,
      done: accountsReady ? !!account : null,
      action: t("設定連線…"),
      run: () => settingsDialog.open("Azure DevOps"),
    });
  }
  list.push({
    id: "tour",
    icon: "sparkles",
    label: t("認識畫面（約 1 分鐘）"),
    done: doneSteps().includes("tour"),
    action: t("開始導覽"),
    run: () => startScreenTour(() => app.renderNow()),
  });
  list.push({
    id: "shortcuts",
    icon: "command",
    label: t("常用的快速鍵"),
    done: doneSteps().includes("shortcuts"),
    action: t("快速鍵一覽"),
    run: () => {
      showShortcuts();
      app.renderNow();
    },
  });
  list.push({
    id: "welcome",
    icon: "book-open-text",
    label: t("讀「3 分鐘認識 oMarker」"),
    done: doneSteps().includes("welcome"),
    action: t("打開"),
    run: () => openWelcome(),
  });
  return list;
}

/** 使用者打開著（桌面版第一次使用時自動打開，見 `gettingStartedFirstLaunch`）。 */
const shown = () => storage.load(KEY) === "show";

/** 清單目前的樣子（一樣時起始頁不重畫）。 */
export function checklistKey(): string {
  if (!shown()) return "";
  return steps()
    .map((s) => `${s.id}:${s.done}:${s.doneText ?? ""}`)
    .join(",");
}

/** 起始頁上方的「開始使用」清單；不顯示時回傳 null。 */
export function startChecklist(): HTMLElement | null {
  if (!shown()) return null;
  const list = steps();
  const allDone = list.every((s) => s.done);
  const box = document.createElement("section");
  box.className = "start-checklist";
  box.setAttribute("aria-label", t("開始使用"));
  const head = document.createElement("div");
  head.className = "start-checklist-head";
  const h = Object.assign(document.createElement("h3"), {
    textContent: allDone ? t("開始使用：都完成了") : t("開始使用"),
  });
  const count = Object.assign(document.createElement("span"), {
    className: "start-checklist-count",
    textContent: t("{done}／{total}", { done: list.filter((s) => s.done).length, total: list.length }),
  });
  const hide = document.createElement("button");
  hide.type = "button";
  hide.className = "btn btn-small start-checklist-hide";
  hide.textContent = allDone ? t("關閉這份清單") : t("隱藏這份清單");
  hide.title = t("之後可以從「☰ → 說明 → 開始使用」再打開");
  hide.addEventListener("click", () => {
    storage.save(KEY, "hidden");
    app.renderNow();
  });
  head.append(h, count, hide);
  const ol = document.createElement("ol");
  for (const s of list) {
    const li = document.createElement("li");
    li.className = "start-checklist-item";
    li.dataset.step = s.id;
    if (s.done) li.classList.add("done");
    const mark = document.createElement("span");
    mark.className = "start-checklist-mark";
    mark.append(icon(s.done ? "check" : s.icon));
    const text = document.createElement("span");
    text.className = "start-checklist-text";
    text.append(Object.assign(document.createElement("span"), { textContent: s.label }));
    if (s.done && s.doneText)
      text.append(Object.assign(document.createElement("small"), { textContent: s.doneText }));
    li.append(mark, text);
    if (s.done === null) {
      li.append(Object.assign(document.createElement("small"), { className: "start-checklist-wait", textContent: t("讀取中…") }));
    } else if (!s.done) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "btn btn-small";
      b.textContent = s.action;
      b.addEventListener("click", () => s.run());
      li.append(b);
      // 整列都可以點（按鈕看起來就是按鈕，點旁邊的說明也一樣）。
      li.classList.add("todo");
      li.addEventListener("click", (e) => {
        if (!(e.target as HTMLElement).closest("button")) s.run();
      });
    }
    ol.append(li);
  }
  box.append(head, ol);
  return box;
}

/** 還沒連線的 Azure DevOps、GitHub（起始頁的「連線」）。功能關掉時不列；清單上已經有的不重複。 */
export function startConnect(): StartAction[] {
  if (!desktop || !accountsReady) return [];
  const list: StartAction[] = [];
  const { ado, github } = app;
  if (ado && !ado.account && !shown())
    list.push({ icon: "briefcase-business", label: t("連線 Azure DevOps／TFS…"), run: () => settingsDialog.open("Azure DevOps") });
  if (github && !github.account) list.push({ icon: "github", label: t("登入 GitHub…"), run: () => settingsDialog.open("GitHub") });
  return list;
}

/** 「說明：開始使用」：重新顯示清單，在空白分頁的起始頁上打開。 */
export function openGettingStarted(): void {
  storage.save(KEY, "show");
  const blank = !/\S/.test(app.editor.text) && !app.startSkipped(app.active.id) && app.active.kind === "markdown" && !app.active.path;
  if (!blank) {
    const doc = app.makeDoc({ name: t("未命名.md"), kind: "markdown", baseline: app.hash("") });
    saveDraft(doc.id, "");
    app.addTab(doc);
  }
  app.renderNow();
}
