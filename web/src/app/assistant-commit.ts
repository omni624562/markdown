/**
 * 原始碼控制面板的「AI 草擬」：請 Claude API 助理讀這次要提交的變更（有勾選檔案時只看勾選的），
 * 草擬一則提交說明填進欄位。使用者可以再改；助理不會自己提交。
 *
 * 送出走助理原本的 `assistant_send`（desktop/src/assistant.rs）：總開關、專案允許、Azure DevOps 的儲存庫不送、
 * 金鑰與每月上限都由原生端檢查，這裡沒有另一條路。前端先把不能用的原因顯示出來（按鈕變灰），
 * 而且在不能用的時候連變更的內容都不讀。整理差異、限制大小的純函式在 ../commit-draft.ts。
 */
import { DRAFT_LOG, cleanMessage, draftContent, draftDiff, draftSystem, filesToRead, isAdoOrigin, mergeMessage, relativePaths } from "../commit-draft.ts";
import type { DraftFile, DraftTexts } from "../commit-draft.ts";
import { estimateUsd, formatUsd, listed, toggled } from "../assistant-text.ts";
import type { AssistantRunEvent, ChangedFile, GitChange } from "../desktop.ts";
import { desktop } from "../desktop.ts";
import type { GitMessageContext } from "../git-ui.ts";
import { t } from "../i18n.ts";
import { choose } from "../ui/choice.ts";
import { icon } from "../ui/icons.ts";
import { assistantEnabled, assistantKeyChanged } from "./assistant.ts";
import { currentProvider, providerChanged } from "./assistant-provider.ts";
import { app } from "./context.ts";
import { settingsDialog } from "./settings-ui.ts";
import { showPanel } from "./workspace-ui.ts";

/** 和助理側欄的編號（從 1 開始）分開，兩邊的回覆才不會混在一起。 */
const ID_BASE = 2_000_000_000;
let nextId = 1;
/** 填進草擬的說明之後，欄位最高拉到多高（像素）。 */
const MAX_HEIGHT = 200;

interface Note {
  text: string;
  tone?: "error";
  action?: { label: string; run: () => void };
}

type Run =
  /** 正在讀變更（還沒送出任何東西）。 */
  | { stage: "reading"; token: number }
  /** 已經送出，等回答。 */
  | { stage: "asking"; token: number; id: number; text: string; how: "replace" | "append"; root: string; info: { files: number; partial: boolean; nameOnly: number } };

let ctx: GitMessageContext | null = null;
let run: Run | null = null;
let tokens = 0;
/** 上一次的結果（草擬好了、失敗的原因、已取消）；按鈕不能用時先顯示不能用的原因。 */
let result: (Note & { filled?: string }) | null = null;
/** 有沒有 API 金鑰；還沒問過原生端時是 null。 */
let hasKey: boolean | null = null;
let ready = false;

/** 目前不能草擬的原因；可以時是 null。 */
function unavailable(c: GitMessageContext): Note | null {
  const local = currentProvider() === "local";
  // 來源是 Azure DevOps 的儲存庫：內容不送給 Claude API；地端模型在設定允許「可以讀 Azure DevOps 的內容」時可以
  // （和助理面板同一個規則；原生端也照這個檢查，見 assistant.rs 的 check_project 與 local_model.rs）。
  if (isAdoOrigin(c.status.remote) && !(local && app.settings.value.localModelAdo)) {
    if (!local) return { text: t("這是 Azure DevOps 的儲存庫，內容不會送給 Claude API；用地端模型可以草擬。") };
    return {
      text: t("地端模型還沒允許讀 Azure DevOps 的內容。"),
      action: { label: t("打開設定"), run: () => settingsDialog.open(t("地端模型")) },
    };
  }
  const openSettings = { label: t("打開設定"), run: () => settingsDialog.open(t("Claude API 助理")) };
  // 地端模型的 API 金鑰是選填的。
  if (!local && hasKey === false) return { text: t("還沒有輸入 Claude API 金鑰。"), action: openSettings };
  const root = app.workspaceRoot;
  if (!root) return { text: t("請先開啟專案資料夾；助理只在允許 AI 的專案裡使用。") };
  if (!listed(app.settings.value.assistantProjects, root.path)) {
    return {
      text: t("「{name}」還沒允許使用 AI。", { name: root.name }),
      action: {
        label: t("允許這個專案使用 AI"),
        run: () => app.settings.update({ assistantProjects: toggled(app.settings.value.assistantProjects, root.path, true) }),
      },
    };
  }
  if (c.status.merging) return { text: t("正在合併，完成合併後再草擬。") };
  if (!c.status.changes.length) return { text: t("沒有變更可以草擬。") };
  if (!c.picked.length) return { text: t("先勾選要提交的檔案，AI 只看勾選的。") };
  return null;
}

/**
 * 工具列的元件只建立一次，之後只改內容：按下去的那個按鈕如果在處理當中被換掉，
 * 其他聽同一次點擊的地方（例如窄視窗「點側邊欄外面就收起來」）會以為點的是別的地方。
 */
interface Parts {
  row: HTMLElement;
  btn: HTMLButtonElement;
  idleIcon: SVGElement;
  stopIcon: SVGElement;
  label: HTMLElement;
  note: HTMLElement;
  spinner: SVGElement;
  text: HTMLElement;
  act: HTMLButtonElement;
}
let parts: Parts | null = null;
let action: (() => void) | null = null;

function build(): Parts {
  const row = document.createElement("div");
  row.className = "git-draft";
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "btn btn-small git-draft-btn";
  const idleIcon = icon("sparkles");
  const stopIcon = icon("circle-stop");
  const label = document.createElement("span");
  btn.append(idleIcon, stopIcon, label);
  btn.addEventListener("click", () => (run ? cancel() : void draft()));
  const act = document.createElement("button");
  act.type = "button";
  act.className = "git-draft-action";
  act.addEventListener("click", () => action?.());
  const note = document.createElement("span");
  note.className = "git-draft-note";
  note.setAttribute("role", "status");
  const spinner = icon("loader");
  const text = document.createElement("span");
  note.append(spinner, text);
  row.append(btn, act, note);
  return { row, btn, idleIcon, stopIcon, label, note, spinner, text, act };
}

function render(): void {
  if (!parts || !ctx) return;
  const p = parts;
  const why = run ? null : unavailable(ctx);
  let shown: Note | null;
  if (run) {
    p.label.textContent = t("取消");
    p.btn.title = t("取消草擬（欄位裡的字不變）");
    p.btn.disabled = false;
    shown = { text: run.stage === "reading" ? t("正在讀取變更…") : t("AI 草擬中…") };
  } else {
    p.label.textContent = t("AI 草擬");
    p.btn.title = why?.text ?? t("請助理讀勾選的變更，草擬提交說明（不會自己提交）");
    p.btn.disabled = !!why || ctx.busy;
    shown = why ?? result;
  }
  p.row.classList.toggle("running", !!run);
  p.idleIcon.style.display = run ? "none" : "";
  p.stopIcon.style.display = run ? "" : "none";
  p.spinner.style.display = run ? "" : "none";
  p.note.hidden = !shown?.text;
  p.note.classList.toggle("error", shown?.tone === "error");
  p.text.textContent = shown?.text ?? "";
  // 很長的說明（例如錯誤訊息）不會撐破側邊欄；完整的內容在滑鼠提示裡。
  p.note.title = shown?.text ?? "";
  action = shown?.action?.run ?? null;
  p.act.hidden = !action;
  p.act.textContent = shown?.action?.label ?? "";
}

async function refreshKey(): Promise<void> {
  if (!desktop) return;
  const has = await desktop.assistantKeyStatus().catch(() => false);
  if (has === hasKey) return;
  hasKey = has;
  render();
}

function setup(): void {
  if (ready || !desktop) return;
  ready = true;
  void desktop.onAssistantRun(onRun);
  app.settings.subscribe((_s, changed) => {
    if (providerChanged(changed)) ctx?.redraw();
    else if (changed.includes("assistantProjects")) render();
  });
  // 在設定輸入或刪掉金鑰之後回到視窗：重新問一次。
  window.addEventListener("focus", () => assistantEnabled() && void refreshKey());
}

/**
 * 提交說明欄位下面的工具列（GitPanel 每次重畫時呼叫）。助理沒開時整個不出現。
 */
export function commitDraftTools(c: GitMessageContext): HTMLElement | null {
  setup();
  ctx = c;
  if (!desktop || !assistantEnabled()) return null;
  parts ??= build();
  // 提交之後欄位清空了，或使用者把草擬的說明改掉了：上次的結果（與「復原」）不再留著。
  if (result?.filled !== undefined && c.message.value !== result.filled) {
    result = null;
    c.message.style.height = "";
  }
  if (hasKey === null) void refreshKey();
  render();
  return parts.row;
}

/** 設定頁改了金鑰之後呼叫。 */
export function commitDraftKeyChanged(): void {
  if (ready && assistantEnabled()) void refreshKey();
}

/** 指令「Git：用 AI 草擬提交說明」可以用嗎（助理開著、開著 Git 儲存庫）。 */
export function commitDraftReady(): boolean {
  return !!desktop && assistantEnabled() && !!ctx?.status.repo;
}

/** 指令面板：打開原始碼控制，和按「AI 草擬」做一樣的事（不能用時原因顯示在按鈕旁邊）。 */
export function runCommitDraft(): void {
  showPanel("git");
  if (run) return;
  void draft();
}

function fail(message: string): void {
  run = null;
  result = { text: message, tone: "error" };
  render();
}

function cancel(): void {
  if (!run) return;
  if (run.stage === "asking") void desktop?.assistantCancel(run.id);
  run = null;
  result = { text: t("已取消，欄位裡的字沒有變。") };
  render();
  // 取消之前產生的部分照樣計費：助理側欄的用量跟著更新。
  assistantKeyChanged();
}

/** 第一次在這個專案送出：說明要送什麼、大約多少錢（和助理側欄共用「已經確認過」的紀錄）。 */
async function confirmFirst(root: string, files: number, commits: number, chars: number): Promise<boolean> {
  if (listed(app.settings.value.assistantConfirmed, root)) return true;
  const what = commits
    ? t("要提交的 {n} 個檔案的變更，和最近 {m} 則提交說明", { n: files, m: commits })
    : t("要提交的 {n} 個檔案的變更", { n: files });
  const choice = await choose(
    t("要把內容送到 Anthropic 嗎？"),
    t("這次會送出：{what}（約 {n} 字），估計費用約 {usd}。這個專案之後送出不會再問。", {
      what,
      n: chars.toLocaleString(),
      usd: formatUsd(estimateUsd(chars, app.settings.value.claudeModel)),
    }),
    [
      { id: "cancel", label: t("取消") },
      { id: "send", label: t("送出"), primary: true },
    ],
  );
  if (choice !== "send") return false;
  app.settings.update({ assistantConfirmed: toggled(app.settings.value.assistantConfirmed, root, true) });
  return true;
}

/** 勾選的檔案（面板上的絕對路徑）對到 `git_worktree_changes` 的檔案（有增減行數、是不是二進位、改名前的路徑）。 */
async function pickedFiles(picked: readonly GitChange[], all: readonly ChangedFile[]): Promise<DraftFile[]> {
  if (!desktop || !all.length) return [];
  const sample = all[0].path;
  const rels = new Set(relativePaths(picked.map((c) => c.path), await desktop.gitAbsPath(sample), sample));
  return all.filter((f) => rels.has(f.path));
}

async function draft(): Promise<void> {
  const d = desktop;
  if (!d || !ctx || run || !assistantEnabled()) return;
  // 金鑰可能剛在設定裡改過：送出前再問一次。
  hasKey = await d.assistantKeyStatus().catch(() => false);
  const c = ctx;
  if (run || !c) return;
  if (unavailable(c) || c.busy) return render();
  const root = app.workspaceRoot?.path;
  if (!root) return;
  // 欄位裡已經有字：先問要取代還是接在後面，不直接蓋掉。
  let how: "replace" | "append" = "replace";
  if (c.message.value.trim()) {
    const choice = await choose(t("提交說明欄位裡已經有字"), t("AI 草擬的說明要取代原本的字，還是接在後面？填進去之後可以按「復原」拿回原本的字。"), [
      { id: "cancel", label: t("取消") },
      { id: "append", label: t("接在後面") },
      { id: "replace", label: t("取代"), primary: true },
    ]);
    if (choice !== "append" && choice !== "replace") return;
    how = choice;
    if (run) return;
  }
  const token = ++tokens;
  const current = () => run?.token === token;
  run = { stage: "reading", token };
  result = null;
  render();
  try {
    const picked = c.picked;
    // 變更清單和最近的提交說明一起讀；提交說明讀不到（例如還沒有任何提交）就不帶範例。
    const [changes, log] = await Promise.all([d.gitWorktreeChanges(), d.gitLog(0, DRAFT_LOG, false, null, null).catch(() => null)]);
    if (!current()) return;
    const files = await pickedFiles(picked, changes.files);
    if (!current()) return;
    if (!files.length) return fail(t("讀不到勾選的檔案的變更，請重新整理後再試。"));
    const texts = new Map<string, DraftTexts>();
    await Promise.all(
      filesToRead(files).map(async (f) => {
        const pair = await d.gitFilePair(null, null, f.path, f.oldPath).catch(() => null);
        if (pair && !pair.note) texts.set(f.path, { before: pair.before, after: pair.after });
      }),
    );
    if (!current()) return;
    const diff = draftDiff(files, texts);
    const recent = log?.commits.map((x) => x.summary) ?? [];
    const system = draftSystem();
    const content = draftContent(diff, recent);
    // 地端模型不計費：不用問費用。
    const local = currentProvider() === "local";
    if (!local && !(await confirmFirst(root, files.length, Math.min(recent.length, DRAFT_LOG), system.length + content.length))) {
      if (current()) {
        run = null;
        render();
      }
      return;
    }
    if (!current()) return;
    const id = ID_BASE + nextId++;
    run = { stage: "asking", token, id, text: "", how, root, info: { files: diff.files, partial: diff.partial, nameOnly: diff.nameOnly } };
    render();
    if (local) await d.localModelSend(id, { system, messages: [{ role: "user", content }], deep: false });
    else await d.assistantSend(id, { model: app.settings.value.claudeModel, system, messages: [{ role: "user", content }] });
  } catch (e) {
    if (current()) fail(e instanceof Error ? e.message : String(e));
  }
}

function onRun(e: AssistantRunEvent): void {
  const r = run;
  if (!r || r.stage !== "asking" || e.id !== r.id) return;
  if (e.kind === "delta") {
    r.text += e.text;
    return;
  }
  if (e.kind === "error") {
    fail(e.message);
    assistantKeyChanged();
    return;
  }
  if (e.kind !== "done") return;
  run = null;
  assistantKeyChanged();
  const message = cleanMessage(r.text);
  const c = ctx;
  // 等回答的時候換了專案：這則說明不是這個儲存庫的，不填。
  if (!c || app.workspaceRoot?.path !== r.root) {
    result = null;
    return render();
  }
  if (!message) return fail(e.stop === "refusal" ? t("Claude 沒有回答這個要求。") : t("AI 沒有產生提交說明，請再試一次。"));
  const before = c.message.value;
  const filled = mergeMessage(before, message, r.how);
  c.message.value = filled;
  // 游標放在最前面：看得到第一行（摘要），不是捲到最後。
  c.message.setSelectionRange(0, 0);
  // 欄位拉高到看得到整則說明（太長時最高到 MAX_HEIGHT，再長用捲的）。
  c.message.style.height = `${Math.min(c.message.scrollHeight + 2, MAX_HEIGHT)}px`;
  c.message.scrollTop = 0;
  const usd = formatUsd(e.usd);
  const seen = r.info.partial
    ? t("已草擬，請看過再提交。變更很多，只看了一部分（{n} 個檔案的清單與各檔案開頭的差異）。約 {usd}", { n: r.info.files, usd })
    : r.info.nameOnly
      ? t("已草擬，請看過再提交。看了 {n} 個檔案；其中 {m} 個（二進位、lock 或產生的檔案）只看檔名。約 {usd}", { n: r.info.files, m: r.info.nameOnly, usd })
      : t("已草擬，請看過再提交。看了 {n} 個檔案，約 {usd}", { n: r.info.files, usd });
  result = {
    text: seen,
    filled,
    action: before.trim()
      ? {
          label: t("復原"),
          run: () => {
            c.message.value = before;
            result = { text: t("已復原成原本的提交說明。") };
            render();
            c.message.focus();
          },
        }
      : undefined,
  };
  render();
  c.message.focus();
}
