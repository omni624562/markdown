/**
 * Git 整合（桌面版）：側邊欄的「原始碼控制」面板、檔案樹的變更標記、自動同步。
 * Git 內建在程式裡（不需要安裝）；資料夾還不是 Git 儲存庫時，面板改成引導：
 * 用 GitHub 登入、從 GitHub 開啟儲存庫、把資料夾上傳到 GitHub。
 */
import type { Desktop, GitChange, GitConflict, GitStatus } from "./desktop.ts";
import type { GitHub } from "./github-ui.ts";
import type { SettingsStore } from "./settings.ts";
import type { FileTree } from "./ui/filetree.ts";
import { currentLang, t } from "./i18n.ts";
import { samePath } from "./links.ts";
import { icon } from "./ui/icons.ts";
import * as storage from "./storage.ts";
import { askText, choose } from "./ui/choice.ts";
import { toast } from "./ui/toast.ts";

/** 答應過自動同步的儲存庫（`資料夾|遠端網址`）。 */
const SYNC_ALLOWED = "git-sync-allowed";

function syncAllowed(): string[] {
  try {
    const v = JSON.parse(storage.load(SYNC_ALLOWED) ?? "[]") as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

const MARK: Record<GitChange["status"], string> = {
  modified: "M",
  added: "A",
  deleted: "D",
  renamed: "R",
  untracked: "U",
  conflicted: "!",
};

/** 變更清單上的說明（滑鼠提示）。 */
const LABEL: Record<GitChange["status"], (path: string) => string> = {
  modified: (path) => t("修改：{path}", { path }),
  added: (path) => t("新增：{path}", { path }),
  deleted: (path) => t("刪除：{path}", { path }),
  renamed: (path) => t("改名：{path}", { path }),
  untracked: (path) => t("新檔案：{path}", { path }),
  conflicted: (path) => t("衝突：{path}", { path }),
};

/** 只有一個檔案時的預設提交說明。 */
const SUMMARY: Record<GitChange["status"], (name: string) => string> = {
  modified: (name) => t("修改 {name}", { name }),
  added: (name) => t("新增 {name}", { name }),
  deleted: (name) => t("刪除 {name}", { name }),
  renamed: (name) => t("改名 {name}", { name }),
  untracked: (name) => t("新檔案 {name}", { name }),
  conflicted: (name) => t("衝突 {name}", { name }),
};

/** 預設的提交說明。 */
export function defaultMessage(changes: GitChange[], name: (path: string) => string): string {
  if (changes.length === 1) return SUMMARY[changes[0].status](name(changes[0].path));
  return t("更新 {n} 個檔案", { n: changes.length });
}

export function syncMessage(date = new Date()): string {
  const locale = currentLang() === "en" ? "en-US" : "zh-TW";
  const f = new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "short", hour12: false });
  return t("自動同步 {time}", { time: f.format(date) });
}

const baseName = (p: string) => p.slice(Math.max(p.lastIndexOf("/"), p.lastIndexOf("\\")) + 1);

/** 提交說明欄位目前的情況（給欄位下面的工具列用）。 */
export interface GitMessageContext {
  status: GitStatus;
  /** 勾選要提交的檔案。 */
  picked: GitChange[];
  /** 正在提交、拉取或推送。 */
  busy: boolean;
  /** 提交說明的欄位。 */
  message: HTMLTextAreaElement;
  /** 重畫面板（工具列要出現或消失時）。 */
  redraw(): void;
}

export interface GitPanelHooks {
  /** 目前的工作區根目錄。 */
  root(): string | null;
  /** 點變更清單中的檔案。 */
  open(path: string): void;
  /** 開啟衝突的檔案並逐段比較（`theirs` 是都採用遠端時的內容）。 */
  resolve(path: string, theirs: string): void;
  /** 修改過的檔案：打開並和最後一次提交的版本逐段比較。 */
  compare(path: string): void;
  /** 還沒推送的檔案：打開並和遠端分支（`upstream`）上的版本比較。 */
  compareRemote(path: string, upstream: string): void;
  /** 每一列的「⋯」／右鍵：打開檔案的選單（和檔案面板共用，見 app/file-menu.ts）。 */
  fileMenu(path: string, x: number, y: number): void;
  /** 「變更」旁的「⋯」：排除沒有勾選的檔案、管理排除名單。`unchecked` 是沒有勾選的檔案。 */
  changesMenu(unchecked: string[], x: number, y: number): void;
  /** 切換或建立分支。 */
  switchBranch(): void;
  /** 建立 Pull Request。 */
  createPr(): void;
  /** 開啟 Git 歷史。 */
  history(): void;
  /** 從 Azure DevOps 下載儲存庫（有這個功能時）。 */
  openAdo: (() => void) | null;
  /** 把目前的資料夾上傳到 Azure DevOps（有這個功能時）。 */
  publishAdo: (() => void) | null;
  /** 儲存庫狀態改變（更新活動列圖示的變更數）。沒有開啟資料夾時是 null。 */
  changed(status: GitStatus | null): void;
  /** 提交說明欄位下面的工具列（「AI 草擬」，見 app/assistant-commit.ts）；不顯示時回傳 null。 */
  messageTools?(ctx: GitMessageContext): HTMLElement | null;
}

/** 視窗在前面時，多久向遠端檢查一次有沒有新的提交。 */
const FETCH_INTERVAL = 5 * 60_000;

/** 按鈕上的數字（差幾個提交）。 */
function count(n: number): HTMLElement {
  return Object.assign(document.createElement("span"), { className: "git-count", textContent: String(n) });
}

/** 面板標題列上只有圖示的按鈕。 */
function headButton(iconName: string, label: string, run: () => void): HTMLButtonElement {
  const el = document.createElement("button");
  el.type = "button";
  el.className = "btn icon-only";
  el.title = label;
  el.setAttribute("aria-label", label);
  el.append(icon(iconName));
  el.addEventListener("click", run);
  return el;
}

export class GitPanel {
  #d: Desktop;
  #settings: SettingsStore;
  #tree: FileTree;
  #host: HTMLElement;
  #hooks: GitPanelHooks;
  /** GitHub 在設定裡關掉時是 null：面板照常可以用，只是不提 GitHub。 */
  #github: GitHub | null;
  #status: GitStatus | null = null;
  #busy = false;
  /** 正在拉取或推送：那顆按鈕寫「拉取中…」「推送中…」（不然只看得到按鈕變灰，不知道有沒有在跑）。 */
  #syncing: "pull" | "push" | null = null;
  #refreshTimer = 0;
  #syncTimer = 0;
  /** 自動同步出錯後，這次開啟期間先暫停。 */
  #syncPaused = false;
  /** 上次向遠端檢查（抓取）的時間；0 表示還沒檢查。 */
  #lastFetch = 0;
  #fetching = false;
  /** 上次檢查遠端失敗的原因（例如沒有登入）。 */
  #fetchError: string | null = null;
  #message: HTMLTextAreaElement;
  /** 這次合併中，每個衝突檔案「都採用遠端」的內容（重新開啟程式後就沒有了）。 */
  #theirs = new Map<string, string>();
  /** 已經提交、還沒推送的檔案（領先遠端時才讀）。 */
  #unpushed: GitChange[] = [];
  /** 變更清單裡取消勾選的檔案（這次不提交）；預設全部勾選。 */
  #unchecked = new Set<string>();
  /** 面板標題列的按鈕（和其他面板一樣放在標題旁邊）：Git 歷史、建立 PR、立刻檢查遠端。 */
  #head: HTMLElement;
  #historyButton: HTMLButtonElement;
  #prButton: HTMLButtonElement;
  #checkButton: HTMLButtonElement;

  constructor(host: HTMLElement, head: HTMLElement, d: Desktop, settings: SettingsStore, tree: FileTree, github: GitHub | null, hooks: GitPanelHooks) {
    this.#host = host;
    this.#head = head;
    this.#historyButton = headButton("git-graph", t("Git 歷史（線圖）"), () => hooks.history());
    this.#prButton = headButton("git-pull-request", t("建立 Pull Request"), () => hooks.createPr());
    // 立刻向遠端檢查，比對本機和遠端差幾個提交（不合併、不動檔案）。
    this.#checkButton = headButton("refresh-cw", t("立刻檢查遠端"), () => void this.#fetchRemote(true));
    this.#checkButton.title = t("立刻檢查遠端（比對本機和遠端差幾個提交）");
    head.append(this.#historyButton, this.#prButton, this.#checkButton);
    this.#github = github;
    this.#d = d;
    this.#settings = settings;
    this.#tree = tree;
    this.#hooks = hooks;
    this.#message = document.createElement("textarea");
    this.#message.className = "git-message";
    this.#message.rows = 3;
    this.#message.setAttribute("aria-label", t("提交說明"));
    this.#message.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !e.isComposing) {
        e.preventDefault();
        void this.commit(false);
      }
    });
    settings.subscribe((_, changed) => {
      if (changed.includes("gitAutoSync") || changed.includes("gitSyncMinutes")) {
        this.#syncPaused = false;
        if (changed.includes("gitAutoSync")) this.#syncAsked = "";
        this.#scheduleSync();
      }
    });
    window.addEventListener("focus", () => this.refreshSoon());
    // 視窗沒在前面時不用輪詢；切回來時 focus 事件會更新。
    setInterval(() => {
      if (!document.hidden) this.refreshSoon();
    }, 60_000);
  }

  get status(): GitStatus | null {
    return this.#status;
  }

  /** 檔案有變動時呼叫；稍候再重新讀取狀態。 */
  refreshSoon(delay = 1200): void {
    clearTimeout(this.#refreshTimer);
    this.#refreshTimer = window.setTimeout(() => void this.refresh(), delay);
  }

  /**
   * 存檔後只更新這個檔案的狀態，不重新掃描整個資料夾（自動存檔每停手一次就會存一次）。
   * 查不到（例如不在儲存庫裡）時改成重新整理全部。
   */
  async fileSaved(path: string): Promise<void> {
    const status = this.#status;
    if (!status?.repo || this.#busy) return this.refreshSoon(300);
    let change: GitChange | null;
    try {
      change = await this.#d.gitStatusFile(path);
    } catch {
      return this.refreshSoon(300);
    }
    // 等待期間整份狀態可能已經重新整理過：以最新的為準。
    const current = this.#status;
    if (!current?.repo) return;
    const same = (p: string) => samePath(p, path) || (change !== null && samePath(p, change.path));
    const changes = current.changes.filter((c) => !same(c.path));
    if (change) changes.push(change);
    changes.sort((a, b) => a.path.localeCompare(b.path));
    this.#status = { ...current, changes };
    this.#apply();
  }

  async refresh(): Promise<void> {
    // 先知道有沒有登入 GitHub，拉取、推送按鈕才不會在啟動時誤停用。
    await this.#github?.ready();
    if (!this.#hooks.root()) {
      this.#status = null;
    } else {
      try {
        this.#status = await this.#d.gitStatus();
      } catch {
        this.#status = null;
      }
    }
    // 有還沒推送的提交：讀出是哪幾個檔案（可以和遠端比較）。
    const ahead = this.#status?.branch?.upstream ? this.#status.branch.ahead : 0;
    try {
      this.#unpushed = (ahead ? await this.#d.gitUnpushed() : null) ?? [];
    } catch {
      this.#unpushed = [];
    }
    this.#apply();
    if (Date.now() - this.#lastFetch > FETCH_INTERVAL) void this.#fetchRemote();
  }

  /** 把目前的狀態畫到面板與檔案樹上。 */
  #apply(): void {
    const marks = new Map<string, string>();
    for (const c of this.#status?.changes ?? []) marks.set(c.path, MARK[c.status]);
    this.#tree.setStatus(marks);
    this.#render();
    this.#hooks.changed(this.#status);
    this.#scheduleSync();
  }

  /**
   * 在背景向遠端檢查有沒有新的提交（只抓取，不合併、不動檔案），拉取按鈕才知道差幾個版本。
   * 視窗在前面時每幾分鐘一次；沒有登入等原因失敗時不跳出錯誤，只顯示在按鈕的說明裡。
   */
  async #fetchRemote(manual = false): Promise<void> {
    if (this.#fetching || this.#busy || !this.#status?.branch?.upstream || this.#status.merging) return;
    this.#fetching = true;
    this.#lastFetch = Date.now();
    if (manual) this.#render();
    try {
      await this.#d.gitFetch(!manual);
      this.#fetchError = null;
    } catch (e) {
      this.#fetchError = e instanceof Error ? e.message : String(e);
    } finally {
      this.#fetching = false;
    }
    await this.refresh();
    if (!manual) return;
    // 按「立刻檢查」時把結果說出來（背景檢查只更新按鈕上的數字）。
    const b = this.#status?.branch;
    if (this.#fetchError) toast(t("無法檢查遠端：{error}", { error: this.#fetchError }), { tone: "error", duration: 12000 });
    else if (!b?.ahead && !b?.behind) toast(t("已經和遠端一致"), { tone: "success" });
    else {
      const parts = [
        ...(b.behind ? [t("遠端有 {n} 個新提交", { n: b.behind })] : []),
        ...(b.ahead ? [t("{n} 個提交還沒推送", { n: b.ahead })] : []),
      ];
      toast(parts.join(t("，")));
    }
  }

  /** 把焦點放到提交說明（指令「Git：提交變更」）。 */
  focusMessage(): void {
    this.#message.focus();
  }

  #render(): void {
    const s = this.#status;
    if (!s?.repo) {
      this.#renderSetup();
      return;
    }
    const b = s.branch;
    const changes = s.changes;
    // 遠端在 GitHub 但還沒登入：拉取、推送一定失敗，先停用，提示先登入（「提交」不需要登入）。
    const signIn = this.#needsSignIn(s);

    // 標題列的按鈕
    this.#head.hidden = false;
    this.#historyButton.disabled = this.#busy;
    this.#prButton.hidden = !s.remote;
    this.#prButton.disabled = this.#busy;
    this.#checkButton.disabled = this.#busy || this.#fetching || !b?.upstream || s.merging;
    this.#checkButton.classList.toggle("spinning", this.#fetching);

    // 分支與同步按鈕（排成一列）
    const branch = document.createElement("div");
    branch.className = "git-branch";
    const info = document.createElement("button");
    info.type = "button";
    info.className = "git-info";
    const branchName = b?.name ?? t("（未知分支）");
    const tracking = b?.upstream
      ? t("追蹤 {upstream}；按一下切換或建立分支", { upstream: b.upstream })
      : t("這個分支還沒有設定遠端；按一下切換或建立分支");
    // 第一行是完整的分支名稱（面板窄時名稱會截斷）。
    info.title = [branchName, tracking].join("\n");
    info.disabled = this.#busy || s.merging;
    info.addEventListener("click", () => this.#hooks.switchBranch());
    info.append(icon("git-branch"), Object.assign(document.createElement("strong"), { textContent: branchName }));
    const sync = document.createElement("div");
    sync.className = "git-sync";
    // 拉取、推送按鈕上顯示和遠端差幾個提交。
    const pull = this.#button(t("拉取"), "arrow-down-to-line", () => this.pull());
    const push = this.#button(t("推送"), "arrow-up-from-line", () => this.push());
    if (signIn) {
      for (const el of [pull, push]) {
        el.disabled = true;
        el.title = t("登入 GitHub 才能拉取與推送。");
      }
    } else if (b?.upstream) {
      if (b.behind) pull.append(count(b.behind));
      if (b.ahead) push.append(count(b.ahead));
      const checked = this.#fetchError
        ? t("無法檢查遠端：{error}", { error: this.#fetchError })
        : this.#lastFetch
          ? t("上次檢查遠端：{time}", { time: new Date(this.#lastFetch).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) })
          : t("還沒檢查遠端");
      const incoming = b.behind ? t("遠端有 {n} 個新提交", { n: b.behind }) : t("沒有新的遠端提交");
      pull.title = `${incoming}\n${checked}`;
      push.title = b.ahead ? t("{n} 個提交還沒推送", { n: b.ahead }) : t("沒有要推送的提交");
    }
    for (const [el, on, label] of [
      [pull, "pull", t("拉取中…")],
      [push, "push", t("推送中…")],
    ] as const) {
      if (this.#syncing !== on) continue;
      el.querySelector("span")!.textContent = label;
      el.setAttribute("aria-busy", "true");
    }
    sync.append(pull, push);
    branch.append(info, sync);

    // 提交（只提交勾選的檔案）
    const root = this.#hooks.root() ?? "";
    for (const p of this.#unchecked) if (!changes.some((c) => c.path === p)) this.#unchecked.delete(p);
    const picked = this.#picked();
    this.#message.placeholder = !changes.length
      ? t("沒有需要提交的變更")
      : picked.length
        ? t("提交說明（留空就用「{message}」）", { message: defaultMessage(picked, baseName) })
        : t("勾選要提交的檔案");
    this.#message.disabled = this.#busy || !changes.length || s.merging;
    const actions = document.createElement("div");
    actions.className = "git-actions";
    const commit = this.#button(t("提交"), "git-commit-horizontal", () => this.commit(false));
    const commitPush = this.#button(t("提交並推送"), "arrow-up-from-line", () => this.commit(true));
    for (const el of [commit, commitPush]) el.disabled = this.#busy || !picked.length || s.merging;
    commit.title = t("提交（Ctrl+Enter）");
    // 只勾了一部分：按鈕旁邊標出要提交幾個檔案（和拉取、推送的數字一樣）。
    if (picked.length && picked.length < changes.length) {
      for (const [el, label] of [
        [commit, t("提交")],
        [commitPush, t("提交並推送")],
      ] as const) {
        el.append(count(picked.length));
        el.setAttribute("aria-label", t("{label}（只提交勾選的 {n} 個檔案）", { label, n: picked.length }));
      }
      commit.title = t("只提交勾選的 {n} 個檔案（Ctrl+Enter）", { n: picked.length });
    }
    if (signIn) {
      commitPush.disabled = true;
      commitPush.title = t("登入 GitHub 才能推送；可以先按「提交」，登入後再推送。");
    }
    (signIn ? commit : commitPush).classList.add("btn-primary");
    actions.append(commit, commitPush);

    // 變更清單
    const head = document.createElement("h3");
    head.className = "git-changes-head";
    head.textContent = changes.length ? t("變更（{n}）", { n: changes.length }) : t("沒有變更");
    if (changes.some((c) => c.status === "conflicted")) head.textContent += t("・有衝突");
    // 全選：勾了一部分時是「部分勾選」的樣子。
    if (changes.length && !s.merging) {
      const all = document.createElement("input");
      all.type = "checkbox";
      all.className = "git-file-check";
      all.checked = picked.length === changes.length;
      all.indeterminate = picked.length > 0 && picked.length < changes.length;
      all.setAttribute("aria-label", t("全部提交"));
      all.title = t("全部勾選或全部取消");
      all.addEventListener("change", () => {
        this.#unchecked = all.checked ? new Set() : new Set(changes.map((c) => c.path));
        this.#rerenderKeeping(null);
      });
      head.prepend(all);
    }
    // 「⋯」：排除沒有勾選的檔案、管理排除名單（沒有變更時也在：要能把排除的放回來）。
    if (!s.merging) {
      const more = document.createElement("button");
      more.type = "button";
      more.className = "git-changes-more";
      more.title = t("排除檔案");
      more.setAttribute("aria-label", t("排除檔案"));
      more.append(icon("ellipsis"));
      more.addEventListener("click", () => {
        const r = more.getBoundingClientRect();
        this.#hooks.changesMenu(
          changes.filter((c) => this.#unchecked.has(c.path)).map((c) => c.path),
          r.left,
          r.bottom + 2,
        );
      });
      head.append(more);
    }
    const list = document.createElement("ul");
    list.className = "git-files";
    list.append(
      ...changes.map((c) => {
        const li = document.createElement("li");
        if (!s.merging) {
          const check = document.createElement("input");
          check.type = "checkbox";
          check.className = "git-file-check";
          check.checked = !this.#unchecked.has(c.path);
          check.dataset.path = c.path;
          check.setAttribute("aria-label", t("提交「{name}」", { name: baseName(c.path) }));
          check.title = t("勾選的檔案才會提交");
          check.addEventListener("change", () => {
            if (check.checked) this.#unchecked.delete(c.path);
            else this.#unchecked.add(c.path);
            this.#rerenderKeeping(c.path);
          });
          li.append(check);
        }
        const btn = document.createElement("button");
        btn.type = "button";
        btn.dataset.status = c.status;
        const rel = c.path.startsWith(root) ? c.path.slice(root.length + 1) : c.path;
        const dir = rel.includes("/") || rel.includes("\\") ? rel.slice(0, rel.length - baseName(rel).length - 1) : "";
        btn.title = LABEL[c.status](rel);
        btn.append(
          Object.assign(document.createElement("span"), { className: "git-file-name", textContent: baseName(rel) }),
          Object.assign(document.createElement("span"), { className: "git-file-dir", textContent: dir }),
          Object.assign(document.createElement("b"), { textContent: MARK[c.status], title: LABEL[c.status](rel) }),
        );
        btn.disabled = c.status === "deleted";
        // 修改過的檔案：點一下就標出和上次提交比起來改了哪些地方（新檔案沒有上一版，照常打開）。
        const diff = c.status === "modified";
        if (diff) btn.title = t("{label}（點一下看改了哪些地方）", { label: btn.title });
        btn.addEventListener("click", () => {
          const theirs = this.#theirs.get(c.path);
          if (c.status === "conflicted" && theirs !== undefined) this.#hooks.resolve(c.path, theirs);
          else if (diff) this.#hooks.compare(c.path);
          else this.#hooks.open(c.path);
        });
        li.append(btn);
        // 看得到的「比較」按鈕（滑鼠移到列上或用鍵盤移到時都看得到）。
        if (diff) {
          const cmp = document.createElement("button");
          cmp.type = "button";
          cmp.className = "git-file-diff";
          const label = t("看改了哪些地方");
          cmp.title = label;
          cmp.setAttribute("aria-label", t("{name}：看改了哪些地方", { name: baseName(rel) }));
          cmp.append(icon("git-compare"));
          cmp.addEventListener("click", () => this.#hooks.compare(c.path));
          li.append(cmp);
        }
        // 每一列右邊的「⋯」（滑鼠移上去或選取時出現；右鍵是同一份選單）：依檔案狀態列出能做的事。
        const more = document.createElement("button");
        more.type = "button";
        more.className = "git-file-more";
        more.title = t("更多動作");
        more.setAttribute("aria-label", t("{name} 的更多動作", { name: baseName(rel) }));
        more.append(icon("ellipsis"));
        more.addEventListener("click", () => {
          const r = more.getBoundingClientRect();
          this.#hooks.fileMenu(c.path, r.left, r.bottom + 2);
        });
        li.append(more);
        li.addEventListener("contextmenu", (e) => {
          e.preventDefault();
          const show = () => this.#hooks.fileMenu(c.path, e.clientX, e.clientY);
          // Linux 在按下右鍵時就觸發 contextmenu：等放開再開，免得放開時被當成點在選單外而關掉。
          if (e.buttons & 2) window.addEventListener("pointerup", () => setTimeout(show), { once: true });
          else show();
        });
        return li;
      }),
    );

    const hint = s.merging ? this.#mergeBox(changes) : this.#syncHint(s);
    const tools = this.#hooks.messageTools?.({ status: s, picked, busy: this.#busy, message: this.#message, redraw: () => this.#render() }) ?? null;
    this.#host.replaceChildren(...(hint ? [hint] : []), branch, this.#message, ...(tools ? [tools] : []), actions, head, list, ...this.#unpushedList(s, root));
  }

  /** 「還沒推送」：已經提交、還沒推送的檔案；修改過的點一下和遠端上的版本比較。 */
  #unpushedList(s: GitStatus, root: string): HTMLElement[] {
    const upstream = s.branch?.upstream;
    if (!upstream || !s.branch?.ahead || !this.#unpushed.length) return [];
    const head = document.createElement("h3");
    head.className = "git-changes-head git-unpushed-head";
    head.textContent = t("還沒推送（{n} 個提交）", { n: s.branch.ahead });
    head.title = t("已經提交、還沒推送到 {name} 的檔案", { name: upstream });
    const list = document.createElement("ul");
    list.className = "git-files git-unpushed";
    for (const c of this.#unpushed) {
      const rel = c.path.startsWith(root) ? c.path.slice(root.length + 1) : c.path;
      const li = document.createElement("li");
      const btn = document.createElement("button");
      btn.type = "button";
      btn.dataset.status = c.status;
      const dir = rel.includes("/") || rel.includes("\\") ? rel.slice(0, rel.length - baseName(rel).length - 1) : "";
      btn.append(
        Object.assign(document.createElement("span"), { className: "git-file-name", textContent: baseName(rel) }),
        Object.assign(document.createElement("span"), { className: "git-file-dir", textContent: dir }),
        Object.assign(document.createElement("b"), { textContent: MARK[c.status], title: LABEL[c.status](rel) }),
      );
      btn.disabled = c.status === "deleted";
      const diff = c.status === "modified";
      btn.title = diff ? t("{label}（點一下和遠端比較）", { label: LABEL[c.status](rel) }) : LABEL[c.status](rel);
      btn.addEventListener("click", () => (diff ? this.#hooks.compareRemote(c.path, upstream) : this.#hooks.open(c.path)));
      li.append(btn);
      if (diff) {
        const cmp = document.createElement("button");
        cmp.type = "button";
        cmp.className = "git-file-diff";
        cmp.title = t("和遠端比較");
        cmp.setAttribute("aria-label", t("{name}：和遠端比較", { name: baseName(rel) }));
        cmp.append(icon("git-compare"));
        cmp.addEventListener("click", () => this.#hooks.compareRemote(c.path, upstream));
        li.append(cmp);
      }
      list.append(li);
    }
    return [head, list];
  }

  /** 正在合併：說明怎麼處理，並提供「完成合併」「放棄合併」。 */
  #mergeBox(changes: GitChange[]): HTMLElement {
    const box = document.createElement("div");
    box.className = "git-hint git-merge";
    const left = changes.filter((c) => c.status === "conflicted").length;
    box.append(
      Object.assign(document.createElement("strong"), { textContent: t("正在合併遠端的變更") }),
      Object.assign(document.createElement("span"), {
        textContent: left
          ? t("下面標「!」的 {n} 個檔案兩邊改到同一個地方。點檔案逐段選「採用遠端」或「保留本機」，存檔後按「完成合併」。", { n: left })
          : t("處理完了，按「完成合併」建立合併提交。"),
      }),
    );
    const finish = this.#button(t("完成合併"), "git-merge", () => this.finishMerge());
    finish.classList.add("btn-primary");
    const abort = this.#button(t("放棄合併"), "x", () => this.abortMerge());
    const row = document.createElement("div");
    row.className = "git-merge-actions";
    row.append(finish, abort);
    box.append(row);
    return box;
  }

  /** 還沒有開啟資料夾，或資料夾還不是 Git 儲存庫：引導用 GitHub 同步。 */
  #renderSetup(): void {
    this.#head.hidden = true;
    const root = this.#hooks.root();
    const box = document.createElement("div");
    box.className = "git-setup";
    const title = document.createElement("strong");
    const text = document.createElement("p");
    const actions = document.createElement("div");
    actions.className = "git-setup-actions";
    const github = this.#github;
    const ado = this.#hooks.openAdo;
    if (!github) {
      // GitHub 關掉了：不提 GitHub，只留 Azure DevOps 的動作（有連線的話），並說明要到哪裡打開。
      title.textContent = root ? t("這個資料夾還不是 Git 儲存庫") : t("用 Git 同步你的筆記");
      text.textContent = root
        ? t("上傳到伺服器之後，可以在其他電腦下載同一個資料夾，每次的修改都會留下紀錄。要用 GitHub，先到「設定」→「連線與 AI」打開。")
        : t("先開啟資料夾，或下載一個儲存庫。要用 GitHub，先到「設定」→「連線與 AI」打開。");
      const toAdo = this.#hooks.publishAdo;
      if (root && toAdo) actions.append(this.#button(t("上傳到 Azure DevOps…"), "briefcase-business", async () => toAdo()));
      if (ado) actions.append(this.#button(t("Azure DevOps：下載儲存庫…"), "briefcase-business", async () => ado()));
      box.append(title, text, actions);
      this.#host.replaceChildren(box);
      return;
    }
    const open = this.#button(t("GitHub：下載儲存庫…"), "github", () => github.openRepo());
    if (root) {
      title.textContent = t("這個資料夾還沒有同步到 GitHub");
      text.textContent = t("上傳到 GitHub 之後，可以在其他電腦下載同一個資料夾，每次的修改都會留下紀錄，也可以自動同步。不需要安裝 Git。");
      const publish = this.#button(t("上傳到 GitHub"), "arrow-up-from-line", () => github.publish());
      publish.classList.add("btn-primary");
      actions.append(publish);
      const toAdo = this.#hooks.publishAdo;
      if (toAdo) actions.append(this.#button(t("上傳到 Azure DevOps…"), "briefcase-business", async () => toAdo()));
      actions.append(open);
    } else {
      title.textContent = t("用 GitHub 同步你的筆記");
      text.textContent = t("從 GitHub 下載儲存庫到電腦，編輯後一鍵同步；或先開啟資料夾，再上傳到 GitHub。不需要安裝 Git。");
      open.classList.add("btn-primary");
      actions.append(open);
    }
    if (ado) actions.append(this.#button(t("Azure DevOps：下載儲存庫…"), "briefcase-business", async () => ado()));
    box.append(title, text, actions, this.#accountLine(github));
    this.#host.replaceChildren(box);
  }

  /** 目前登入的 GitHub 帳號（或登入按鈕）。 */
  #accountLine(github: GitHub): HTMLElement {
    const line = document.createElement("div");
    line.className = "git-account";
    const a = github.account;
    if (a) {
      line.append(Object.assign(document.createElement("span"), { textContent: t("已登入 GitHub：{login}", { login: a.login }) }));
    } else {
      line.append(
        Object.assign(document.createElement("span"), { textContent: t("還沒有登入 GitHub") }),
        this.#button(t("用 GitHub 登入"), "shield-check", async () => {
          await github.login();
          this.#render();
        }),
      );
    }
    return line;
  }

  /** 已經是儲存庫，但還不能同步時的提示（沒有遠端、還沒登入 GitHub）。 */
  #syncHint(s: GitStatus): HTMLElement | null {
    const github = this.#github;
    if (!s.remote) {
      const box = document.createElement("div");
      box.className = "git-hint";
      const toAdo = this.#hooks.publishAdo;
      const where = github ? (toAdo ? t("這個儲存庫還沒有連到 GitHub 或 Azure DevOps。") : t("這個儲存庫還沒有連到 GitHub。")) : t("這個儲存庫還沒有連到伺服器。");
      box.append(Object.assign(document.createElement("span"), { textContent: where }));
      if (github) box.append(this.#button(t("上傳到 GitHub"), "arrow-up-from-line", () => github.publish()));
      if (toAdo) box.append(this.#button(t("上傳到 Azure DevOps…"), "briefcase-business", async () => toAdo()));
      return box;
    }
    if (github && this.#needsSignIn(s)) {
      const box = document.createElement("div");
      box.className = "git-hint";
      const login = this.#button(t("用 GitHub 登入"), "shield-check", async () => {
        await github.login();
        this.#render();
      });
      login.classList.add("btn-primary");
      box.append(Object.assign(document.createElement("span"), { textContent: t("登入 GitHub 才能拉取與推送。") }), login);
      return box;
    }
    return null;
  }

  /** 遠端在 GitHub、還沒登入：拉取與推送都會失敗（GitHub 關掉時不提醒登入）。 */
  #needsSignIn(s: GitStatus): boolean {
    return !!this.#github && !!s.remote && /^https:\/\/github\.com\//i.test(s.remote) && !this.#github.account;
  }

  /** 變更清單裡勾選的檔案（這次要提交的）。 */
  #picked(): GitChange[] {
    return (this.#status?.changes ?? []).filter((c) => !this.#unchecked.has(c.path));
  }

  /** 勾選框改了之後重畫，焦點放回同一個勾選框（用鍵盤勾的時候不會跳走）。 */
  #rerenderKeeping(path: string | null): void {
    this.#render();
    const sel = path === null ? ".git-changes-head .git-file-check" : `.git-file-check[data-path="${CSS.escape(path)}"]`;
    this.#host.querySelector<HTMLInputElement>(sel)?.focus();
  }

  #button(label: string, iconName: string, run: () => Promise<void>): HTMLButtonElement {
    const el = document.createElement("button");
    el.type = "button";
    el.className = "btn";
    el.disabled = this.#busy;
    el.append(icon(iconName), Object.assign(document.createElement("span"), { textContent: label }));
    el.addEventListener("click", () => void run());
    return el;
  }

  async #run(label: string, task: () => Promise<string>, quiet = false): Promise<boolean> {
    if (this.#busy) return false;
    this.#busy = true;
    this.#render();
    try {
      const message = await task();
      if (!quiet) toast(message, { tone: "success" });
      return true;
    } catch (e) {
      toast(t("{label}：{error}", { label, error: e instanceof Error ? e.message : String(e) }), { tone: "error", duration: 12000 });
      return false;
    } finally {
      this.#busy = false;
      await this.refresh();
    }
  }

  async pull(): Promise<void> {
    if (this.#busy) return;
    this.#busy = true;
    this.#syncing = "pull";
    this.#render();
    try {
      toast(await this.#d.gitPull(), { tone: "success" });
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      // 兩邊改到同一個地方：讓使用者選擇逐段處理。
      if (message.includes(t("逐段處理"))) {
        toast(message, {
          tone: "error",
          duration: 20000,
          action: { label: t("逐段處理"), run: () => void this.startMerge() },
        });
      } else {
        toast(t("Git：{message}", { message }), { tone: "error", duration: 12000 });
      }
    } finally {
      this.#busy = false;
      this.#syncing = null;
      await this.refresh();
    }
  }

  /** 開始合併：沒有衝突的部分直接合併，有衝突的檔案逐段處理。 */
  async startMerge(): Promise<void> {
    let conflicts: Awaited<ReturnType<Desktop["gitMergeStart"]>> = [];
    const ok = await this.#run(
      t("合併失敗"),
      async () => {
        conflicts = await this.#d.gitMergeStart();
        return "";
      },
      true,
    );
    if (ok) this.resolveConflicts(conflicts);
  }

  /** 合併後有衝突的檔案：逐段處理（從 Git 歷史合併分支時也用這裡）。 */
  resolveConflicts(conflicts: GitConflict[]): void {
    this.#theirs.clear();
    for (const c of conflicts) if (c.theirs !== null) this.#theirs.set(c.path, c.theirs);
    const notes = conflicts.filter((c) => c.note).map((c) => t("{name}：{note}", { name: baseName(c.path), note: c.note ?? "" }));
    if (notes.length) toast(notes.join(t("；")), { duration: 12000 });
    const first = conflicts.find((c) => c.theirs !== null);
    if (first) this.#hooks.resolve(first.path, first.theirs!);
    else toast(t("沒有需要逐段處理的檔案，按「完成合併」就好。"));
  }

  finishMerge(): Promise<void> {
    return this.#run(t("完成合併失敗"), async () => {
      const message = await this.#d.gitMergeFinish();
      this.#theirs.clear();
      return message;
    }).then(() => {});
  }

  async abortMerge(): Promise<void> {
    const ok = await choose(
      t("放棄合併"),
      t("會回到拉取前的狀態，剛才逐段處理的內容會被丟掉。遠端的變更之後還可以再拉取一次。"),
      [
        { id: "cancel", label: t("取消") },
        { id: "abort", label: t("放棄合併"), danger: true },
      ],
    );
    if (ok !== "abort") return;
    await this.#run(t("放棄合併失敗"), async () => {
      const message = await this.#d.gitMergeAbort();
      this.#theirs.clear();
      return message;
    });
  }

  push(): Promise<void> {
    if (!this.#busy) this.#syncing = "push";
    return this.#run("Git", () => this.#d.gitPush().finally(() => (this.#syncing = null))).then(() => {});
  }

  async commit(push: boolean): Promise<void> {
    const changes = this.#status?.changes ?? [];
    if (!changes.length) {
      toast(t("沒有需要提交的變更。"));
      return;
    }
    const picked = this.#picked();
    if (!picked.length) {
      toast(t("勾選要提交的檔案"));
      return;
    }
    if (!(await this.#identity())) return;
    const message = this.#message.value.trim() || defaultMessage(picked, baseName);
    // 全部勾選：照舊提交整個資料夾；只勾一部分：只提交那幾個檔案。
    const paths = picked.length < changes.length ? picked.map((c) => c.path) : undefined;
    const ok = await this.#run(t("提交失敗"), async () => {
      const summary = await this.#d.gitCommit(message, paths);
      return t("已提交：{summary}", { summary });
    });
    if (!ok) return;
    this.#message.value = "";
    if (push) await this.push();
  }

  /** 提交要寫上名字與 Email：都沒有時請使用者輸入，記在這個儲存庫。按了取消時回傳 false。 */
  async #identity(): Promise<boolean> {
    if ((await this.#d.gitHasIdentity().catch(() => true)) !== false) return true;
    const why = t("提交紀錄會寫上這個名字與 Email，推送之後看得到這個儲存庫的人都看得到。只記在這個儲存庫。");
    const name = (await askText(t("提交要用的名字"), why, "", t("下一步")))?.trim();
    if (!name) return false;
    const email = (await askText(t("提交要用的 Email"), why))?.trim();
    if (!email) return false;
    try {
      await this.#d.gitSetIdentity(name, email);
      return true;
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), { tone: "error" });
      return false;
    }
  }

  // ---- 自動同步 -----------------------------------------------------------

  /** 這次開啟期間已經問過的儲存庫。 */
  #syncAsked = "";

  /**
   * 自動同步會推送到遠端的儲存庫，第一次先說明要送到哪裡，答應了才開始（記住答應過的資料夾與網址；
   * 遠端換了網址就重新問）。還沒有對應的遠端分支時只在本機提交，不用問。
   */
  #syncAllowed(): boolean {
    const root = this.#hooks.root();
    const upstream = this.#status?.branch?.upstream;
    if (!root || !upstream) return true;
    // 網址裡可能寫著帳號或權杖：不顯示也不記。
    const remote = (this.#status?.remote ?? upstream).replace(/\/\/[^/@]*@/, "//");
    const key = `${root}|${remote}`;
    if (syncAllowed().includes(key)) return true;
    if (this.#syncAsked !== key) {
      this.#syncAsked = key;
      toast(t("自動同步會把「{name}」的變更提交並推送到 {url}，按「開始同步」才會開始。", { name: baseName(root), url: remote }), {
        duration: 60_000,
        action: {
          label: t("開始同步"),
          primary: true,
          run: () => {
            storage.save(SYNC_ALLOWED, JSON.stringify([key, ...syncAllowed()].slice(0, 200)));
            void this.#identity().then(() => this.#scheduleSync());
          },
        },
      });
    }
    return false;
  }

  #scheduleSync(): void {
    clearTimeout(this.#syncTimer);
    const s = this.#settings.value;
    if (!s.gitAutoSync || this.#syncPaused || !this.#status?.repo || !this.#syncAllowed()) return;
    this.#syncTimer = window.setTimeout(() => void this.#sync(), s.gitSyncMinutes * 60_000);
  }

  /** 提交 → 拉取 → 推送。任何一步出錯就暫停自動同步，不會自動處理衝突。 */
  async #sync(): Promise<void> {
    if (this.#busy || !this.#status?.repo || !this.#syncAllowed()) return this.#scheduleSync();
    const ok = await this.#run(
      t("自動同步失敗，已暫停"),
      async () => {
        if (this.#status?.changes.length) await this.#d.gitCommit(syncMessage());
        if (this.#status?.branch?.upstream) {
          await this.#d.gitPull();
          await this.#d.gitPush();
        }
        return t("已自動同步");
      },
      true,
    );
    if (!ok) this.#syncPaused = true;
    this.#scheduleSync();
  }
}
