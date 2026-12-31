/**
 * Git：合併衝突、分支、Pull Request。
 */
import { commitDraftReady, runCommitDraft } from "./assistant-commit.ts";
import { batchCommandReady, openBatchList, runBatchCommand } from "./assistant-batch.ts";
import { compareReady, openCompare } from "./assistant-compare.ts";
import { ASSISTANT_ACTIONS } from "../assistant-text.ts";
import { assistantEnabled, assistantOpen, localFits, openAssistantMore, runAssistantAction, toggleAssistant } from "./assistant.ts";
import type { Command } from "../commands.ts";
import { desktop, isRemote, native } from "../desktop.ts";
import { t } from "../i18n.ts";
import { basename } from "../paths.ts";
import { askText } from "../ui/choice.ts";
import { Picker } from "../ui/picker.ts";
import { announce, busy, toast } from "../ui/toast.ts";
import { compareWithOld } from "./compare-old.ts";
import { openGitHistory } from "./git-history.ts";
import { manageExcluded } from "./git-exclude.ts";
import { openWorkItemDraft } from "./work-item-draft.ts";
import { createWorkItemFromSelection, copySelection, pasteFromClipboard } from "./new-work-item.ts";
import { keptPicker, keptPages } from "./offline-copies.ts";
import { recentFilesPicker } from "./recent-files.ts";
import { openWikiHistory, openWikiRecent } from "./wiki-history.ts";
import { openWikiBacklinks } from "./wiki-backlinks.ts";
import { moveWikiPage } from "./wiki-move.ts";
import { adoNote, githubNote } from "./repo-sources.ts";
import { gitPanel, publishToAdo, showAdo } from "./work-item-updates.ts";
import { wikiPanel } from "./work-items-panel.ts";
import { selectAll, indentMore, indentLess, undo } from "@codemirror/commands";
import { app } from "./context.ts";
import { logError } from "../error-log.ts";
import { insertMyWorkItems } from "./daily-notes.ts";
import { TERMINAL_KEYS, commands } from "./commands.ts";
import { startAiTool, symbolPicker } from "./activity-bar.ts";
import { addClaudeWorkflow, aiPicker, sendSelectionToAi, terminalAiReady } from "./ai-terminal.ts";
import { copyWebLink, openOnWeb } from "./file-history.ts";
import { showHistoryOf } from "./history-panel.ts";
import { issueView } from "./wiki-edit.ts";
import { openPath, showPanel } from "./workspace-ui.ts";
import { reloadDoc } from "./desktop-startup.ts";
import { settingsDialog } from "./settings-ui.ts";
import { wikiLinkPicker, workItemLinkPicker } from "./quick-open.ts";


/** 開啟衝突的檔案（磁碟上是都採用本機的內容），逐段和「都採用遠端」比較。 */
export async function resolveMergeConflict(path: string, theirs: string): Promise<void> {
  const existing = app.tabForPath(path);
  if (existing) {
    app.activate(existing);
    await reloadDoc(existing, path);
  } else {
    await openPath(path);
  }
  if (app.cur.fileHandle?.path !== path) return;
  if (app.review.active) app.review.finish();
  const started = app.review.start(theirs, {
    title: t("合併衝突：「{name}」", { name: basename(path) }),
    hint: t("每一段選「採用遠端」或「保留本機」，處理完存檔，再到原始碼控制按「完成合併」"),
    acceptLabel: t("採用遠端"),
    rejectLabel: t("保留本機"),
    other: true,
  });
  if (!started) toast(t("這個檔案已經處理好了，存檔後按「完成合併」。"));
  showPanel("git", false);
}

/**
 * 原始碼控制的變更清單點修改過的檔案：打開它，標出和最後一次提交比起來改了哪些地方（在本機比，和有沒有推送無關）。
 * `upstream`（遠端分支的名稱，例如 `origin/main`）：改成和遠端分支上的版本比較（「還沒推送」清單）。
 * 比較的是編輯器裡目前的內容（包括還沒存檔的部分）；拿不到上一版（例如不是文字檔）時只打開檔案。
 */
export async function compareWithHead(path: string, upstream: string | null = null): Promise<void> {
  if (!desktop) return;
  const existing = app.tabForPath(path);
  if (existing) app.activate(existing);
  else await openPath(path);
  if (app.cur.fileHandle?.path !== path) return;
  let text: string;
  try {
    text = await desktop.gitFileAt(path, upstream ? "UPSTREAM" : "HEAD");
  } catch (e) {
    logError("compareWithHead", e);
    return;
  }
  if (app.cur.fileHandle?.path !== path) return;
  const when = upstream ? t("遠端（{name}）上", { name: upstream }) : t("上次提交時");
  compareWithOld(text, {
    title: upstream
      ? t("「{name}」和遠端比起來改了哪些地方", { name: basename(path) })
      : t("「{name}」改了哪些地方", { name: basename(path) }),
    when,
    same: upstream ? t("和遠端一樣，沒有改動。") : t("和上次提交時一樣，沒有改動。"),
  });
}

/**
 * 變更清單的「捨棄修改」：把檔案換回上次提交時的內容並存檔。改的是編輯器裡的內容，
 * 所以可以用 Ctrl+Z 或通知上的「復原」拿回來（復原後再存一次）。
 */
export async function discardChanges(path: string): Promise<void> {
  if (!desktop) return;
  const existing = app.tabForPath(path);
  if (existing) app.activate(existing);
  else await openPath(path);
  if (app.cur.fileHandle?.path !== path) return;
  const text = await desktop.gitFileAt(path, "HEAD");
  if (app.cur.fileHandle?.path !== path) return;
  if (app.review.active) app.review.finish();
  const view = app.editor.view;
  if (view.state.doc.toString() === text) return;
  view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text }, userEvent: "input.discard" });
  await app.save(false);
  const tab = app.active;
  toast(t("已把「{name}」改回上次提交時的內容", { name: basename(path) }), {
    action: {
      label: t("復原"),
      run: () => {
        if (!app.docs.includes(tab)) return;
        app.activate(tab);
        undo(app.editor.view);
        void app.save(false).catch(reportError);
      },
    },
  });
}

type BranchChoice = { name: string; kind: "local" | "remote" | "new" };

export async function switchBranch(): Promise<void> {
  if (!desktop) return;
  const b = await desktop.gitBranches();
  const items: BranchChoice[] = [
    { name: "", kind: "new" },
    ...b.local.map((name) => ({ name, kind: "local" as const })),
    ...b.remote.map((name) => ({ name, kind: "remote" as const })),
  ];
  new Picker<BranchChoice>({
    label: t("切換分支"),
    placeholder: t("目前在「{branch}」，選要切換的分支", { branch: b.current ?? t("（未知）") }),
    empty: t("找不到符合的分支"),
    query: (q) => {
      const needle = q.trim().toLowerCase();
      return items.filter((i) => i.kind === "new" || !needle || i.name.toLowerCase().includes(needle));
    },
    render: (i) =>
      i.kind === "new"
        ? { title: t("建立新分支…"), detail: t("從目前的提交建立，並切換過去"), icon: "plus" }
        : {
            title: i.name,
            detail: i.name === b.current ? t("目前的分支") : i.kind === "remote" ? t("遠端的分支（會在本機建立）") : "",
            icon: "git-branch",
          },
    pick: (i) => void (i.kind === "new" ? createBranch() : checkoutBranch(i.name)).catch(reportError),
  }).open();
}

async function checkoutBranch(name: string): Promise<void> {
  if (!desktop) return;
  if (app.docs.some((d) => d.dirty)) {
    toast(t("有分頁還沒存檔，請先存檔再切換分支。"), { tone: "error" });
    return;
  }
  // 狀態列與原始碼控制會顯示新的分支：只讓螢幕閱讀器念。
  announce(await desktop.gitCheckout(name));
  await gitPanel?.refresh();
  await app.fileTree?.refresh();
}

async function createBranch(): Promise<string | null> {
  if (!desktop) return null;
  const name = await askText(t("建立新分支"), t("分支名稱（例如 draft、fix-typo，不能有空白）："), "", t("建立"));
  if (!name?.trim()) return null;
  announce(await desktop.gitCreateBranch(name.trim()));
  await gitPanel?.refresh();
  return name.trim();
}

/** 建立 Pull Request：在預設分支上時先建立新分支，推送後在 GitHub 或 Azure DevOps 建立。 */
/** 拉取遠端的更新，再推送自己的提交（拉取失敗或有衝突時不推送）。 */
async function gitSync(): Promise<void> {
  if (!gitPanel) return;
  showPanel("git");
  await gitPanel.pull();
  if (gitPanel.status?.merging) return;
  await gitPanel.push();
}

export async function createPullRequest(): Promise<void> {
  const status = gitPanel?.status;
  if (!desktop || !status?.repo) return;
  if (status.changes.length) {
    toast(t("還有未提交的變更，請先提交再建立 Pull Request。"));
    showPanel("git");
    return;
  }
  const branch = status.branch?.name ?? "";
  let newBranch: string | null = null;
  if (/^(main|master|develop|trunk)$/i.test(branch)) {
    const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, "");
    newBranch = await askText(
      t("建立 Pull Request"),
      t("目前在「{branch}」。Pull Request 需要另一個分支，會用這個名稱建立新分支並推送：", { branch }),
      `update-${stamp}`,
      t("下一步"),
    );
    if (!newBranch?.trim()) return;
  }
  const title = await askText(t("建立 Pull Request"), t("標題："), "", t("建立"));
  if (!title?.trim()) return;
  const wait = busy(t("正在推送並建立 Pull Request…"), { duration: 600000 });
  try {
    const url = await desktop.gitCreatePr(title.trim(), t("由 oMarker 建立"), newBranch?.trim() || null);
    wait.dismiss();
    toast(t("已建立 Pull Request"), {
      tone: "success",
      duration: 15000,
      action: { label: t("在瀏覽器開啟"), run: () => void desktop!.openExternal(url) },
    });
  } catch (e) {
    wait.dismiss();
    reportError(e);
  } finally {
    await gitPanel?.refresh();
  }
}

/** 外部修改後，以修改前的版本為基準逐段標示（A4）。沒有差異時回傳 false。 */
export function showExternalChanges(original: string, current: string): boolean {
  return app.review.start(current, {
    original,
    source: "external",
    title: t("「{name}」被外部程式修改了", { name: app.cur.fileName }),
    hint: t("逐段檢查改了哪裡；選「還原」後記得存檔"),
    acceptLabel: t("保留"),
    rejectLabel: t("還原"),
  });
}

export function reportError(e: unknown): void {
  console.error(e);
  logError(t("操作"), e);
  const message = e instanceof Error ? e.message : String(e);
  // 訊息本身已經說了哪個動作失敗（「無法儲存…」「拉取失敗：…」）：不再加上「操作失敗」。
  const described = /^(無法|不能|找不到|Couldn't|Can't|Cannot|Unable)/i.test(message) || /^[^：:]{1,24}(失敗|failed)[：:]/i.test(message);
  toast(described ? message : t("操作失敗：{error}", { error: message }), { tone: "error" });
}

export function initGitActions(): void {
  commands.register(
    {
      id: "toggle-terminal",
      title: t("顯示／隱藏終端機"),
      group: t("AI 與終端機"),
      icon: "square-terminal",
      keys: "Mod-`",
      when: () => !!app.terminal,
      run: () => app.terminal?.toggle(),
    },
    {
      id: "ai-actions",
      title: t("AI 快速動作…"),
      group: t("AI 與終端機"),
      icon: "sparkles",
      keys: "Mod-j",
      when: () => !!app.ai?.enabled && app.view !== "preview",
      unavailable: () => (app.editor.view.state.selection.main.empty ? t("請先選取要處理的文字。") : undefined),
      run() {
        const { from, to } = app.editor.view.state.selection.main;
        if (from === to) toast(t("請先選取要處理的文字。"));
        else aiPicker.open();
      },
    },
    {
      id: "assistant",
      title: t("助理（Claude API）"),
      group: t("AI 與終端機"),
      icon: "sparkles",
      keys: "Mod-Shift-l",
      // 還沒開啟助理時也列出來（Ctrl+Shift+L 也有反應）：打開設定的那一頁，不會按了沒反應、也找不到在哪裡開。
      when: () => !!native,
      checked: assistantOpen,
      run: () => {
        if (assistantEnabled()) return toggleAssistant();
        toast(t("助理還沒開啟：在設定的「Claude API 助理」開啟後就可以用。"));
        settingsDialog.open(t("Claude API 助理"));
      },
    },
    ...ASSISTANT_ACTIONS.map(
      (a): Command => ({
        id: `assistant-${a.id}`,
        title: t("助理：{name}", { name: a.label() }),
        group: t("AI 與終端機"),
        icon: "sparkles",
        when: () => assistantEnabled() && app.cur.kind === "markdown" && localFits(a),
        run: () => runAssistantAction(a.id),
      }),
    ),
    {
      id: "assistant-batch",
      title: t("助理：批次處理資料夾…"),
      group: t("AI 與終端機"),
      icon: "sparkles",
      when: batchCommandReady,
      run: runBatchCommand,
    },
    {
      id: "assistant-compare",
      title: t("助理：比較兩份文件…"),
      group: t("AI 與終端機"),
      icon: "sparkles",
      when: compareReady,
      run: () => void openCompare(),
    },
    {
      id: "assistant-batches",
      title: t("助理：批次的進度與結果"),
      group: t("AI 與終端機"),
      icon: "sparkles",
      when: assistantEnabled,
      run: openBatchList,
    },
    {
      id: "git-draft-message",
      title: t("Git：用 AI 草擬提交說明"),
      group: t("Git"),
      icon: "sparkles",
      when: commitDraftReady,
      run: runCommitDraft,
    },
    {
      id: "assistant-custom",
      title: t("助理：自訂動作…"),
      group: t("AI 與終端機"),
      icon: "sparkles",
      when: () => assistantEnabled() && app.cur.kind === "markdown" && app.settings.value.assistantActions.length > 0,
      run: openAssistantMore,
    },
    ...(
      [
        ["github-open", t("GitHub：下載儲存庫…"), "github", () => app.github?.openRepo(), () => true],
        ["github-publish", t("GitHub：把這個資料夾上傳到 GitHub…"), "arrow-up-from-line", () => app.github?.publish(), () => !!app.workspaceRoot && !isRemote(app.workspaceRoot.path)],
        ["github-login", t("GitHub：登入"), "shield-check", () => app.github?.login(), () => !app.github?.account],
        ["github-logout", t("GitHub：登出"), "x", () => app.github?.logout(), () => !!app.github?.account],
        [
          "git-commit",
          t("Git：提交變更…"),
          "git-commit-horizontal",
          () => {
            showPanel("git");
            gitPanel?.focusMessage();
          },
          () => !!gitPanel?.status?.repo,
        ],
        ["git-pull", t("Git：拉取"), "arrow-down-to-line", () => gitPanel?.pull(), () => !!gitPanel?.status?.repo],
        ["git-push", t("Git：推送"), "arrow-up-from-line", () => gitPanel?.push(), () => !!gitPanel?.status?.repo],
        ["git-sync", t("Git：同步（拉取再推送）"), "arrow-down-up", () => void gitSync(), () => !!gitPanel?.status?.remote && !gitPanel.status.merging],
        ["git-branch-switch", t("Git：切換或建立分支…"), "git-branch", () => void switchBranch().catch(reportError), () => !!gitPanel?.status?.repo && !gitPanel.status.merging],
        ["git-create-pr", t("Git：建立 Pull Request…"), "git-pull-request", () => void createPullRequest().catch(reportError), () => !!gitPanel?.status?.remote],
        ["git-merge-finish", t("Git：完成合併"), "git-merge", () => void gitPanel?.finishMerge(), () => !!gitPanel?.status?.merging],
      ] as const
    ).map(
      ([id, title, iconName, run, when]): Command => ({
        id,
        title,
        group: "Git",
        icon: iconName,
        // GitHub 的指令只在 GitHub 開著時出現；Git 的一律都在（桌面版）。
        when: () => (id.startsWith("github-") ? !!app.github : !!desktop) && when(),
        note: id === "github-open" ? githubNote : undefined,
        run: () => void run(),
      }),
    ),
    // Azure DevOps 的指令都看 app.ado，跟 Git 整合有沒有開無關。
    ...(
      [
        ["ado-open", t("Azure DevOps：下載儲存庫…"), "briefcase-business", () => app.ado?.openRepo(), () => !!app.ado],
        [
          "ado-publish",
          t("Azure DevOps：把這個資料夾上傳到 Azure DevOps…"),
          "arrow-up-from-line",
          () => publishToAdo(),
          () => !!app.ado && !!app.workspaceRoot && !isRemote(app.workspaceRoot.path),
        ],
        ["ado-items", t("Azure DevOps：工作項目"), "square-kanban", () => showAdo("workitems"), () => !!app.ado?.account],
        ["ado-wiki", t("Azure DevOps：Wiki"), "book-open-text", () => showAdo("wiki"), () => !!app.ado?.account],
        ["ado-offline", t("Azure DevOps：保留離線的頁面…"), "download", () => keptPicker.open(), () => !!desktop && keptPages.length > 0],
        ["ado-connect", t("Azure DevOps：連線設定…"), "shield-check", () => settingsDialog.open("Azure DevOps"), () => !!app.ado],
        ["ado-create-work-item", t("Azure DevOps：建立工作項目…"), "plus", () => openWorkItemDraft(), () => !!app.ado?.account],
        [
          "ado-create-from-selection",
          t("Azure DevOps：用選取的文字建立工作項目…"),
          "plus",
          () => createWorkItemFromSelection(),
          () => !!app.ado?.account && app.cur.kind === "markdown" && !app.editor.view.state.selection.main.empty,
        ],
      ] as const
    ).map(
      ([id, title, iconName, run, when]): Command => ({
        id,
        title,
        group: "Azure DevOps",
        icon: iconName,
        when,
        note: id === "ado-open" ? adoNote : undefined,
        run: () => void run(),
      }),
    ),
    {
      id: "open-recent",
      title: t("最近開啟的檔案…"),
      group: t("檔案"),
      icon: "clock",
      // 跟 VS Code 一樣；只有桌面版有這個指令，網頁版的 Ctrl+R 照樣是瀏覽器的重新整理。
      keys: desktop ? "Mod-r" : undefined,
      when: () => !!desktop,
      run: () => recentFilesPicker.open(),
    },
    {
      id: "activity-customize",
      title: t("圖示列：自訂…"),
      group: t("檢視"),
      icon: "settings",
      run: () => settingsDialog.open(t("版面")),
    },
    {
      id: "git-history",
      title: t("Git：顯示歷史（線圖）"),
      group: t("Git"),
      icon: "git-graph",
      keys: "Mod-Alt-h",
      when: () => !!desktop && !!gitPanel?.status?.repo,
      run: () => openGitHistory(),
    },
    {
      id: "git-excluded",
      title: t("Git：管理排除名單…"),
      group: t("Git"),
      icon: "eye-off",
      when: () => !!desktop && !!gitPanel?.status?.repo && !!app.workspaceRoot && !isRemote(app.workspaceRoot.path),
      run: () => void manageExcluded().catch(reportError),
    },
    {
      id: "git-file-history",
      title: t("Git：這個檔案的提交歷史…"),
      group: t("Git"),
      icon: "git-commit-horizontal",
      when: () => !!desktop && !!app.cur.fileHandle?.path && !!gitPanel?.status?.repo,
      run: () => openGitHistory(app.cur.fileHandle?.path ?? null),
    },
    {
      id: "git-open-web",
      title: t("Git：在網頁上開啟這個檔案（GitHub／Azure DevOps）"),
      group: t("Git"),
      icon: "external-link",
      when: () => !!desktop && !!app.cur.fileHandle?.path && !!gitPanel?.status?.remote,
      run: () => void openOnWeb().catch(reportError),
    },
    {
      id: "git-copy-link",
      title: t("Git：複製這個檔案的網頁連結"),
      group: t("Git"),
      icon: "link",
      when: () => !!desktop && !!app.cur.fileHandle?.path && !!gitPanel?.status?.remote,
      run: () => void copyWebLink().catch(reportError),
    },
    {
      id: "wiki-history",
      title: t("Wiki：頁面的修改紀錄…"),
      group: "Azure DevOps",
      icon: "history",
      when: () => !!desktop && (!!app.active.wiki || (issueView.isOpen && !!app.wikiPage && !app.wikiPage.wiki.code)),
      run: () => {
        if (issueView.isOpen && app.wikiPage) {
          const { wiki, path } = app.wikiPage;
          openWikiHistory({ projectId: wiki.projectId, wikiId: wiki.id, repositoryId: wiki.repositoryId, path }, wiki);
        } else if (app.active.wiki) openWikiHistory(app.active.wiki, null);
      },
    },
    {
      id: "wiki-recent",
      title: t("Wiki：最近修改…"),
      group: "Azure DevOps",
      icon: "history",
      when: () => !!desktop && !!app.ado?.account && !!(app.wikiPage?.wiki ?? wikiPanel?.wikis[0]),
      run: () => {
        const wiki = app.wikiPage?.wiki ?? wikiPanel?.wikis[0];
        // 和 Wiki 面板的「最近修改」一樣，只列樹狀目錄目前範圍裡的頁面。
        if (wiki) openWikiRecent(wiki, wikiPanel?.scopeOf(wiki.id) ?? null);
      },
    },
    {
      id: "wiki-move",
      title: t("Wiki：改名或搬移…"),
      group: "Azure DevOps",
      icon: "text-cursor-input",
      when: () => !!desktop && !!app.ado?.account && issueView.isOpen && !!app.wikiPage && !app.wikiPage.wiki.code,
      run: () => {
        if (app.wikiPage) void moveWikiPage(app.wikiPage.wiki, app.wikiPage.path).catch(reportError);
      },
    },
    {
      id: "wiki-backlinks",
      title: t("Wiki：哪些頁面連到這一頁…"),
      group: "Azure DevOps",
      icon: "link-2",
      when: () => !!desktop && !!app.ado?.account && issueView.isOpen && !!app.wikiPage,
      run: () => {
        if (app.wikiPage) void openWikiBacklinks(app.wikiPage.wiki, app.wikiPage.path).catch(reportError);
      },
    },
    {
      id: "history",
      // 歷史只有這一個入口，依顯示中的內容打開：文件是存檔版本與提交（右側欄的「歷史」），
      // Wiki 頁面、工作項目是伺服器上的修改紀錄（和標頭的「修改紀錄」按鈕一樣）。
      title: t("歷史…"),
      group: t("檔案"),
      icon: "history",
      note: () =>
        issueView?.hasHistory ? t("修改紀錄") : app.cur.fileHandle?.path ? t("存檔版本、提交") : undefined,
      when: () => !!desktop && (!!issueView?.hasHistory || !!app.cur.fileHandle?.path),
      run: () => {
        if (issueView?.openHistory()) return;
        const path = app.cur.fileHandle?.path;
        if (path) void showHistoryOf(path).catch(reportError);
      },
    },
    {
      id: "check-update",
      title: t("說明：檢查更新"),
      group: t("說明"),
      icon: "refresh-cw",
      when: () => !!app.updater,
      run: () => app.updater?.check(),
    },
    {
      id: "ai-cancel",
      title: t("AI：取消處理中的快速動作"),
      group: t("AI 與終端機"),
      icon: "circle-stop",
      when: () => !!app.ai?.running,
      run: () => app.ai?.cancel(),
    },
    ...(["claude", "codex"] as const).map(
      (tool): Command => ({
        id: `start-${tool}`,
        title: t("AI：在終端機啟動 {tool}", { tool: tool === "claude" ? "Claude Code" : "Codex" }),
        group: t("AI 與終端機"),
        icon: "sparkles",
        // 沒開啟 AI 協作或沒安裝時也列出來（字變淡），按下去說明怎麼開始，而不是找不到這個功能。
        when: () => !!app.terminal,
        unavailable: () =>
          !app.ai?.enabled ? t("要先在設定開啟「啟用 AI 協作」，才能在終端機使用 {name}。", { name: tool === "claude" ? "Claude Code" : "Codex" }) : undefined,
        run: () => void startAiTool(tool),
      }),
    ),
    {
      id: "insert-work-item-link",
      title: t("插入工作項目連結…"),
      group: t("插入"),
      icon: "square-kanban",
      when: () => !!desktop && !!app.ado?.account && app.cur.kind === "markdown" && app.view !== "preview",
      run: () => workItemLinkPicker.open(),
    },
    {
      id: "insert-my-work-items",
      title: t("插入指派給我的工作項目（寫成待辦清單）"),
      group: t("插入"),
      icon: "list-checks",
      when: () => !!desktop && !!app.ado?.account && app.cur.kind === "markdown" && app.view !== "preview",
      run: () => insertMyWorkItems(),
    },
    {
      id: "insert-wiki-link",
      title: t("插入 Wiki 頁面連結…"),
      group: t("插入"),
      icon: "book-open-text",
      when: () => !!desktop && !!app.ado?.account && app.cur.kind === "markdown" && app.view !== "preview",
      run: () => wikiLinkPicker.open(),
    },
    {
      id: "insert-symbol",
      title: t("插入符號…"),
      group: t("插入"),
      icon: "omega",
      keys: "Mod-Alt-s",
      when: () => app.view !== "preview",
      run: () => symbolPicker.open(),
    },
    ...(
      [
        ["cut", t("剪下"), "scissors", "Mod-x", () => copySelection(true)],
        ["copy", t("複製"), "copy", "Mod-c", () => copySelection(false)],
        ["paste", t("貼上"), "clipboard-paste", "Mod-v", () => pasteFromClipboard(false)],
        ["paste-plain", t("貼上純文字"), "clipboard-type", "Mod-Shift-v", () => pasteFromClipboard(true)],
        ["select-all", t("全選"), "text-cursor", "Mod-a", () => app.editor.exec(selectAll)],
        ["indent-more", t("增加縮排"), "list-indent-increase", "Tab", () => app.editor.exec(indentMore)],
        ["indent-less", t("減少縮排"), "list-indent-decrease", "Shift-Tab", () => app.editor.exec(indentLess)],
      ] as const
    ).map(
      ([id, title, iconName, shownKeys, run]): Command => ({
        id,
        title,
        group: t("編輯"),
        icon: iconName,
        shownKeys,
        when: () =>
          app.view !== "preview" && ((id !== "cut" && id !== "copy") || !app.editor.view.state.selection.main.empty),
        run: () => void run(),
      }),
    ),
    {
      id: "send-to-terminal-ai",
      title: t("AI：把選取範圍傳給終端機中的 Claude Code／Codex"),
      group: t("AI 與終端機"),
      icon: "square-terminal",
      keys: "Mod-Alt-j",
      when: () => terminalAiReady() && app.view !== "preview",
      unavailable: () => (!app.cur.fileHandle && app.editor.view.state.selection.main.empty ? t("請先存檔，或選取要傳送的文字。") : undefined),
      run: () => sendSelectionToAi(),
    },
    {
      id: "ai-settings",
      title: t("AI 協作設定…"),
      group: t("AI 與終端機"),
      icon: "sparkles",
      when: () => !!desktop,
      run: () => settingsDialog.open(t("AI 協作")),
    },
    {
      id: "git-claude-workflow",
      title: t("Git：加入 Claude Code 自動校對（GitHub Actions）…"),
      group: t("Git"),
      icon: "github",
      when: () => !!gitPanel?.status?.repo && !!app.workspaceRoot && !isRemote(app.workspaceRoot.path),
      run: () => addClaudeWorkflow(),
    },
  );
  // 全域快速鍵：在捕獲階段處理，確保焦點在任何地方都一致。
  window.addEventListener(
    "keydown",
    (e) => {
      if (e.isComposing || document.querySelector("dialog[open]")) return;
      const cmd = commands.match(e);
      if (!cmd) return;
      const target = e.target as HTMLElement;
      // 終端機裡的按鍵大多要交給終端機（例如 Ctrl+W、Ctrl+P），只保留少數全域快速鍵。
      if (target.closest(".terminal-panel") && !TERMINAL_KEYS.has(cmd.id)) return;
      // 焦點在助理裡時，字級快速鍵調整助理的字（assistant.ts 處理），不動編輯區。
      if (target.closest("#assistant-panel") && cmd.id.startsWith("font-")) return;
      // 工作項目的編輯框（app/md-field.ts）雖然也是 CodeMirror，格式快捷鍵由它自己的工具列處理。
      const inField =
        (target.matches("input, select, textarea") && !target.closest(".cm-editor")) ||
        (target.isContentEditable && !!target.closest(".cm-lp-table, .md-field"));
      if (inField && (cmd.group === t("格式") || cmd.group === t("插入"))) return;
      e.preventDefault();
      e.stopPropagation();
      commands.run(cmd.id).catch(reportError);
    },
    { capture: true },
  );
}
