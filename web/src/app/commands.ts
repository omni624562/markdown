/**
 * 指令：指令面板（Ctrl+Shift+P）裡的所有指令與快捷鍵。
 */
import { render as renderMarkdown, formatJson, formatAllTables, spacingPositions } from "../../pkg/md_wasm.js";
import { Commands, type Command, fuzzyScore, isMac } from "../commands.ts";
import { desktop, displayPath, isRemote } from "../desktop.ts";
import { openFile, stem, download } from "../files.ts";
import { insertBlock, toggleWrap, insertLink, clearInlineFormat, toggleLineStyle } from "../format.ts";
import { t } from "../i18n.ts";
import { KINDS, type DocKind } from "../kinds.ts";
import { saveDraft } from "../session.ts";
import { DEFAULTS as DEFAULT_SETTINGS } from "../settings.ts";
import { PALETTES } from "../palette.ts";
import { Palette } from "../ui/palette.ts";
import { Picker } from "../ui/picker.ts";
import { toast, announce } from "../ui/toast.ts";
import { templatePicker, saveAsTemplate, deleteTemplatePicker, openWelcome, openChangelog, exportDocx, importDocx, copyRich, insertToc, openInsertMenu } from "./activity-bar.ts";
import { aiAppPresent } from "./ai-app-presence.ts";
import { showShortcuts } from "./shortcuts-dialog.ts";
import { openGettingStarted } from "./getting-started.ts";
import { openClearData } from "./local-data.ts";
import { startScreenTour } from "./screen-tour.ts";
import { openDailyNote, openNeighborNote } from "./daily-notes.ts";
import { showDocStats, statsShown } from "./doc-stats.ts";
import { checkLinks } from "./link-check-ui.ts";
import { searchPanel } from "./git-history.ts";
import { closeItem, itemTabs, setItemPinned, tabOrder } from "./item-tabs.ts";
import { newProject } from "./new-project.ts";
import { imageInput } from "./new-work-item.ts";
import { runTableEdit } from "./offline-drive.ts";
import { canConvertToTable, convertSelectionToTable } from "./table-paste.ts";
import { copyTableAtCursor } from "./table-copy.ts";
import { openTablePicker } from "./table-picker.ts";
import { viewsFor } from "../view-modes.ts";
import { rightSideUsable } from "./right-tabs.ts";
import { type TableEdit, inTable } from "../table.ts";
import { exportPdf } from "./pdf-export.ts";
import { settingsDialog, fixTerms, convertToTraditional, changeFontSize } from "./settings-ui.ts";
import { saveVisibleSheet, zoomVisibleSheet } from "./sheet-zoom.ts";
import { issueSide, issueView } from "./wiki-edit.ts";
import { gitPanel } from "./work-item-updates.ts";
import { foldAll, unfoldAll } from "@codemirror/language";
import { closeSearchPanel, openSearchPanel, searchPanelOpen } from "@codemirror/search";
import { openPreviewFind } from "./preview-find.ts";
import { undoDoc } from "./undo-keys.ts";
import { blankDoc, docName } from "./doc-names.ts";
import { exportName } from "./export-target.ts";
import { reportIssue } from "./version-info.ts";
import type { Doc } from "../main.ts";
import { cometSetupAvailable, isCometProject, openCometProjectSetup } from "./comet-project.ts";
import { app } from "./context.ts";
import { closeProject, davDialog, setRightOutline, setWorkspace, showPanel, sshDialog } from "./workspace-ui.ts";
import { closeSide, openBeside } from "./side-by-side.ts";
import { quickOpen } from "./quick-open.ts";
import { joinSelectedLines } from "./join-lines.ts";

/** 目前開著的專案的名稱（自訂的名稱，沒有就是資料夾名稱）。 */
const projectName = () => app.projectUi?.current?.label ?? app.workspaceRoot?.name ?? "";


export const commands = new Commands();
/**
 * 編輯區的「尋找與取代」：焦點已經在尋找列裡時再按一次（Ctrl+F）是關閉、焦點回到編輯區；
 * 不然打開（已經開著就把焦點移到尋找框）。
 */
function toggleEditorFind(): void {
  const view = app.editor.view;
  const inPanel = !!document.activeElement?.closest(".cm-panels .find-panel");
  if (searchPanelOpen(view.state) && inPanel && view.dom.contains(document.activeElement)) {
    closeSearchPanel(view);
    view.focus();
  } else openSearchPanel(view);
}

/** 「復原」「重做」可以用：文件不是唯讀，而且看得到（目前的分頁不是工作項目之類的）。 */
const canUndo = () =>
  !app.editor.view.state.readOnly && (app.editor.view.dom.getClientRects().length > 0 || app.previewScroller.getClientRects().length > 0);

const isMarkdown = () => app.cur.kind === "markdown" && app.view !== "preview";

/** 插入一段範例區塊，並選取第 `line` 行（從 0 算起）的範例文字，直接打字就能取代。 */
function insertPlaceholder(text: string, line: number): void {
  app.editor.exec(insertBlock(text, text.split("\n")[line]?.trim()));
}

function fmt(id: string, title: string, iconName: string, run: () => void, keys?: string, group = t("格式")): Command {
  return { id, title, group, icon: iconName, keys, when: isMarkdown, run };
}

/** 表格操作：游標在表格裡時才出現。 */
function tableCmd(id: string, title: string, iconName: string, kind: TableEdit): Command {
  return { id, title, group: t("格式"), icon: iconName, when: () => isMarkdown() && inTable(app.editor.view.state), run: () => runTableEdit(kind) };
}

const palette = new Palette(commands);
export const TERMINAL_KEYS = new Set(["palette", "toggle-terminal"]);

/** 按右鍵的分頁（從指令面板執行時是目前的分頁）的 id：工作項目等或文件。 */
const menuTabId = (): string => app.menuItemTab()?.id ?? app.menuTab().id;

/** `id` 右邊沒有固定的分頁。 */
function rightOf(id: string): string[] {
  const order = tabOrder();
  return order.slice(order.indexOf(id) + 1).filter((x) => !app.tabPinned(x));
}

/** 沒有未存變更、沒有固定的分頁（工作項目等沒有要存的，也算）。 */
function savedTabs(): string[] {
  return tabOrder().filter(
    (id) => !app.tabPinned(id) && (itemTabs.some((tab) => tab.id === id) || app.docs.some((d) => d.id === id && !d.dirty)),
  );
}

/** 並排編輯：選一份開著的文件放在右邊（兩邊已經顯示的不列）。 */
let besidePicker: Picker<Doc> | null = null;
function pickBeside(): void {
  besidePicker ??= new Picker<Doc>({
    label: t("在右邊並排開啟"),
    placeholder: t("選一份開著的文件放在右邊"),
    empty: t("沒有其他開著的文件；先開一份文件再並排。"),
    query: (q) =>
      app.docs
        .filter((d) => d !== app.paneDocs.main && d !== app.paneDocs.side)
        .map((d) => ({ d, score: fuzzyScore(q, docName(d)) }))
        .filter((x) => x.score > 0)
        .sort((a, b) => b.score - a.score)
        .map((x) => x.d),
    render: (d) => ({ title: docName(d), detail: d.path ? displayPath(d.path) : undefined, icon: d.wiki ? "book-open-text" : "file-text" }),
    pick: (d) => openBeside(d),
  });
  besidePicker.open();
}

export function initCommands(): void {
  // 自訂的快速鍵在登記指令時就套用（之後登記的指令也會套用）。
  commands.setBindings(app.settings.value.keybindings);
  commands.register(
    {
      id: "new",
      title: t("新增文件"),
      group: t("檔案"),
      icon: "file-plus",
      // 桌面版用一般的 Ctrl+N；網頁版的 Ctrl+N 會被瀏覽器拿去開新視窗。
      keys: desktop ? "Mod-n" : "Mod-Alt-n",
      run() {
        // 只剩一份沒顯示的空白文件（一開始、關掉所有文件後留下的）時，addTab 會收掉它。
        const doc = app.makeDoc(blankDoc());
        saveDraft(doc.id, "");
        app.skipStartPage(doc.id);
        app.addTab(doc);
        app.editor.view.focus();
      },
    },
    {
      id: "reopen-closed-tab",
      title: t("重新開啟關閉的分頁"),
      group: t("分頁"),
      icon: "history",
      // 網頁版的 Ctrl+W、Ctrl+Shift+T、Ctrl+Tab 會被瀏覽器拿去用（關掉整個瀏覽器分頁），改用其他按鍵。
      keys: desktop ? "Mod-Shift-t" : "Mod-Alt-Shift-t",
      run: () => app.reopenClosedTab(),
    },
    {
      id: "new-from-template",
      title: t("從範本新增…"),
      group: t("檔案"),
      icon: "layout-template",
      run: () => templatePicker.open(),
    },
    {
      id: "save-as-template",
      title: t("把目前文件存成範本…"),
      group: t("檔案"),
      icon: "bookmark-plus", // 和「從範本新增…」分開：釘在標題列時兩個圖示不會一樣
      when: () => app.cur.kind === "markdown",
      run: () => saveAsTemplate(),
    },
    {
      id: "delete-template",
      title: t("刪除自訂範本…"),
      group: t("檔案"),
      icon: "x",
      when: () => app.settings.value.templates.length > 0,
      run: () => deleteTemplatePicker.open(),
    },
    {
      id: "daily-note",
      title: t("今天的筆記"),
      group: t("檔案"),
      icon: "calendar",
      keys: "Mod-Alt-d",
      when: () => !!desktop,
      unavailable: () => (app.workspaceRoot ? undefined : t("先開啟一個資料夾：每日筆記會存在資料夾裡。")),
      run: () => openDailyNote(),
    },
    {
      id: "daily-note-prev",
      title: t("前一天的筆記"),
      group: t("檔案"),
      icon: "chevron-left",
      when: () => !!desktop && !!app.workspaceRoot,
      run: () => openNeighborNote(-1),
    },
    {
      id: "daily-note-next",
      title: t("後一天的筆記"),
      group: t("檔案"),
      icon: "chevron-right",
      when: () => !!desktop && !!app.workspaceRoot,
      run: () => openNeighborNote(1),
    },
    {
      id: "tab-next",
      title: t("下一個分頁"),
      group: t("分頁"),
      icon: "arrow-right",
      keys: desktop ? "Ctrl-Tab" : "Alt-PageDown",
      when: () => tabOrder().length > 1,
      run: () => app.cycleTab(1),
    },
    {
      id: "tab-prev",
      title: t("上一個分頁"),
      group: t("分頁"),
      icon: "arrow-left",
      keys: desktop ? "Ctrl-Shift-Tab" : "Alt-PageUp",
      when: () => tabOrder().length > 1,
      run: () => app.cycleTab(-1),
    },
    {
      id: "tab-close",
      title: t("關閉分頁"),
      group: t("分頁"),
      icon: "x",
      keys: desktop ? "Mod-w" : "Mod-Alt-w",
      run: () => {
        // 工作項目等的分頁（按右鍵的，或顯示中而且並排時焦點在那一邊）：關掉它。
        const item = app.menuItemTab();
        return item ? closeItem(item.id) : app.closeTab(app.menuTab().id);
      },
    },
    {
      id: "fold-all",
      title: t("摺疊所有章節"),
      group: t("檢視"),
      icon: "chevrons-down-up",
      shownKeys: "Ctrl-Alt-[",
      run: () => void foldAll(app.editor.view),
    },
    {
      id: "unfold-all",
      title: t("展開所有章節"),
      group: t("檢視"),
      icon: "chevrons-up-down",
      shownKeys: "Ctrl-Alt-]",
      run: () => void unfoldAll(app.editor.view),
    },
    {
      id: "tab-close-others",
      title: t("關閉其他分頁"),
      group: t("分頁"),
      icon: "x",
      when: () => tabOrder().some((id) => id !== menuTabId() && !app.tabPinned(id)),
      run() {
        const keep = menuTabId();
        return app.closeTabIds(tabOrder().filter((id) => id !== keep && !app.tabPinned(id)));
      },
    },
    {
      id: "tab-close-all",
      title: t("關閉所有分頁"),
      group: t("分頁"),
      icon: "x",
      // 固定的分頁保留（和「關閉其他分頁」一致）；沒存的分頁會逐一詢問。
      when: () => tabOrder().some((id) => !app.tabPinned(id)),
      run: () => app.closeTabIds(tabOrder().filter((id) => !app.tabPinned(id))),
    },
    {
      id: "tab-close-right",
      title: t("關閉右側的分頁"),
      group: t("分頁"),
      icon: "x",
      when: () => rightOf(menuTabId()).length > 0,
      run: () => app.closeTabIds(rightOf(menuTabId())),
    },
    {
      id: "tab-close-saved",
      title: t("關閉已存檔的分頁"),
      group: t("分頁"),
      icon: "x",
      // 工作項目等沒有要存的，也算已儲存。
      when: () => savedTabs().length > 0,
      run: () => app.closeTabIds(savedTabs()),
    },
    {
      id: "tab-pin",
      title: t("釘選／取消釘選分頁"),
      group: t("分頁"),
      icon: "pin",
      run() {
        const item = app.menuItemTab();
        if (item) return setItemPinned(item.id, !item.pinned);
        const doc = app.menuTab();
        app.setPinned(doc, !doc.pinned);
      },
    },
    {
      id: "tab-copy-path",
      title: t("複製檔案路徑"),
      group: t("檔案"),
      icon: "copy",
      when: () => !app.menuItemTab() && !!app.tabPath(app.menuTab()),
      async run() {
        await navigator.clipboard.writeText(displayPath(app.tabPath(app.menuTab())!));
        toast(t("已複製路徑"), { duration: 1500 });
      },
    },
    {
      id: "tab-reveal",
      title: t("在檔案總管中顯示"),
      group: t("檔案"),
      icon: "folder-open",
      when: () => !!desktop && !app.menuItemTab() && !!app.tabPath(app.menuTab()),
      run: () => desktop!.revealEntry(app.tabPath(app.menuTab())!),
    },
    {
      id: "open",
      title: t("開啟檔案…"),
      group: t("檔案"),
      icon: "folder-open",
      keys: "Mod-o",
      async run() {
        const file = await openFile(app.fileInput);
        if (file) app.openOpenedFile(file);
      },
    },
    {
      id: "new-project",
      title: t("新專案…"),
      group: t("資料夾與專案"),
      icon: "folder-plus",
      when: () => !!desktop,
      run: () => newProject(),
    },
    {
      id: "open-folder",
      title: t("開啟資料夾…"),
      group: t("資料夾與專案"),
      icon: "folder-open",
      when: () => !!desktop,
      async run() {
        const folder = await desktop?.openFolder();
        if (!folder) return;
        await setWorkspace(folder);
        showPanel("files");
      },
    },
    {
      id: "close-folder",
      title: t("關閉專案"),
      group: t("資料夾與專案"),
      icon: "folder-x",
      when: () => !!desktop && !!app.workspaceRoot,
      run: () => closeProject(),
    },
    {
      id: "open-in-codex",
      title: t("在 Codex 開啟這個專案"),
      group: t("資料夾與專案"),
      icon: "hexagon",
      tip: () => t("在 Codex 開啟「{name}」", { name: projectName() }),
      // 沒裝 Codex 桌面版的電腦不顯示（見 ai-app-presence.ts）。
      when: () => !!desktop && !!app.workspaceRoot && !isRemote(app.workspaceRoot.path) && aiAppPresent("codex"),
      run: () => app.projectUi?.openInApp("codex"),
    },
    {
      id: "open-in-claude",
      title: t("在 Claude Code 開啟這個專案"),
      group: t("資料夾與專案"),
      icon: "asterisk",
      tip: () => t("在 Claude Code 開啟「{name}」", { name: projectName() }),
      // 沒裝 Claude 桌面版的電腦不顯示（見 ai-app-presence.ts）。
      when: () => !!desktop && !!app.workspaceRoot && !isRemote(app.workspaceRoot.path) && aiAppPresent("claude"),
      run: () => app.projectUi?.openInApp("claude"),
    },
    {
      id: "comet-setup-project",
      title: t("設定成 COMET 專案…"),
      group: t("資料夾與專案"),
      icon: "wand-sparkles",
      // 先建好的專案，之後才要用 COMET（這台電腦有 COMET、專案還不是 COMET 專案時）。
      when: () => cometSetupAvailable() && !isCometProject(),
      run: () => openCometProjectSetup(),
    },
    {
      id: "comet-resetup-project",
      title: t("重新設定 COMET…"),
      group: t("資料夾與專案"),
      icon: "rotate-ccw",
      // 已經是 COMET 專案：用新的設定再執行一次 comet setup（例如換 Sprint 或指派對象）。
      when: () => cometSetupAvailable() && isCometProject(),
      run: () => openCometProjectSetup(),
    },
    {
      id: "rename-project",
      title: t("重新命名專案…"),
      group: t("資料夾與專案"),
      icon: "text-cursor-input",
      when: () => !!desktop && !!app.workspaceRoot && !isRemote(app.workspaceRoot.path),
      run: () => app.projectUi?.renameCurrent(),
    },
    {
      id: "delete-project",
      title: t("刪除專案…"),
      group: t("資料夾與專案"),
      icon: "trash",
      when: () => !!desktop && !!app.workspaceRoot && !isRemote(app.workspaceRoot.path),
      run: () => app.projectUi?.deleteCurrent(),
    },
    {
      id: "switch-project",
      title: t("切換專案…"),
      group: t("資料夾與專案"),
      icon: "folder-kanban",
      keys: "Mod-Alt-p",
      when: () => !!app.projectUi,
      run: () => app.projectUi!.openSwitcher(),
    },
    {
      id: "project-overview",
      title: t("專案總覽"),
      group: t("資料夾與專案"),
      icon: "layout-dashboard",
      when: () => !!app.projectUi,
      run: () => app.projectUi!.openOverview(),
    },
    {
      id: "project-settings",
      title: t("目前專案的設定（名稱、顏色、群組）…"),
      group: t("資料夾與專案"),
      icon: "pencil",
      when: () => !!app.projectUi?.current,
      run: () => app.projectUi!.edit(app.projectUi!.current!),
    },
    {
      id: "connect-webdav",
      title: t("連線到遠端資料夾（WebDAV）…"),
      group: t("資料夾與專案"),
      icon: "cloud",
      when: () => app.features.remote,
      async run() {
        const folder = await davDialog?.open();
        if (!folder) return;
        await setWorkspace(folder);
        showPanel("files");
      },
    },
    {
      id: "getting-started",
      title: t("說明：開始使用"),
      group: t("說明"),
      icon: "list-checks",
      run: () => openGettingStarted(),
    },
    {
      id: "screen-tour",
      title: t("說明：認識畫面"),
      group: t("說明"),
      icon: "sparkles",
      run: () => startScreenTour(),
    },
    {
      id: "show-shortcuts",
      title: t("說明：快速鍵一覽"),
      group: t("說明"),
      icon: "command",
      keys: "F1",
      run: () => showShortcuts(),
    },
    {
      id: "show-welcome",
      title: t("說明：3 分鐘認識 oMarker"),
      group: t("說明"),
      icon: "book-open-text",
      run: () => openWelcome(),
    },
    {
      id: "show-changelog",
      title: t("說明：更新紀錄"),
      group: t("說明"),
      icon: "scroll-text",
      run: () => openChangelog(),
    },
    {
      id: "report-issue",
      title: t("說明：回報問題或建議…"),
      group: t("說明"),
      icon: "bug",
      run: () => reportIssue(),
    },
    {
      id: "clear-local-data",
      title: t("清除這台電腦上的資料…"),
      group: t("說明"),
      icon: "trash",
      keywords: "privacy cache offline 隱私 快取 離線 個資 清空", // i18n-ignore（搜尋用的關鍵字）
      when: () => !!desktop,
      run: () => openClearData(),
    },
    {
      id: "about",
      title: t("說明：關於 oMarker"),
      group: t("說明"),
      icon: "info",
      run: () => settingsDialog.open(t("關於")),
    },
    {
      id: "allow-remote-images",
      title: t("載入這份文件的遠端圖片"),
      group: t("檢視"),
      icon: "image",
      when: () => app.blockRemote(),
      run: () => app.allowRemoteImages(),
    },
    {
      id: "connect-ssh",
      title: t("連線到遠端資料夾（SSH）…"),
      group: t("資料夾與專案"),
      icon: "server",
      when: () => app.features.remote,
      async run() {
        const folder = await sshDialog?.open();
        if (!folder) return;
        await setWorkspace(folder);
        showPanel("files");
      },
    },
    {
      id: "quick-open",
      title: t("快速開啟檔案…"),
      group: t("檔案"),
      icon: "search",
      keys: "Mod-p",
      run: () => quickOpen.open(),
    },
    {
      id: "open-work-item",
      title: t("工作項目：開啟…"),
      group: "Azure DevOps",
      icon: "square-kanban",
      // 還沒連線也列出來（不然在指令面板打「工作項目」什麼都找不到）：右邊寫「還沒連線」，按了打開連線設定。
      when: () => !!app.ado,
      note: () => (app.ado?.loaded && !app.ado.account ? t("還沒連線") : undefined),
      // 快速開啟裡輸入 #編號 直接開啟，#文字 搜尋標題。
      run: () => (app.ado?.account ? quickOpen.open("#") : settingsDialog.open("Azure DevOps")),
    },
    {
      id: "search-in-folder",
      title: t("在資料夾中搜尋"),
      group: t("資料夾與專案"),
      icon: "search",
      keys: "Mod-Shift-f",
      when: () => !!desktop,
      run() {
        showPanel("search");
        // 選取範圍只有一行時，直接拿來當搜尋關鍵字。
        const { from, to } = app.editor.view.state.selection.main;
        const selected = app.editor.view.state.sliceDoc(from, to);
        searchPanel?.focus(selected && !selected.includes("\n") ? selected : undefined);
      },
    },
    {
      id: "replace-in-folder",
      title: t("在資料夾中取代…"),
      group: t("資料夾與專案"),
      icon: "replace",
      when: () => !!searchPanel && !!app.workspaceRoot && !isRemote(app.workspaceRoot.path),
      run() {
        showPanel("search");
        searchPanel?.showReplace();
      },
    },
    {
      id: "open-beside",
      title: t("並排編輯：在右邊開啟另一份文件…"),
      group: t("檢視"),
      icon: "columns-2",
      run: () => pickBeside(),
    },
    {
      id: "open-current-beside",
      title: t("並排編輯：把目前的文件移到右邊"),
      group: t("檢視"),
      icon: "columns-2",
      when: () => !app.paneDocs.side && app.docs.length > 1,
      run: () => openBeside(app.active),
    },
    {
      id: "focus-other-pane",
      title: t("並排編輯：換到另一邊"),
      group: t("檢視"),
      icon: "arrow-left-right",
      when: () => !!app.paneDocs.side,
      run: () => app.activate(app.active === app.paneDocs.main ? app.paneDocs.side! : app.paneDocs.main),
    },
    {
      id: "close-beside",
      title: t("並排編輯：關閉右邊的文件"),
      group: t("檢視"),
      icon: "x",
      when: () => !!app.paneDocs.side,
      run: () => closeSide(),
    },
    { id: "show-files", title: t("顯示檔案"), group: t("檢視"), icon: "folder", keys: "Mod-Shift-e", run: () => showPanel("files") },
    { id: "show-outline", title: t("顯示大綱"), group: t("檢視"), icon: "list-tree", run: () => showPanel("outline") },
    { id: "show-tasks", title: t("顯示待辦總覽"), group: t("檢視"), icon: "list-checks", run: () => showPanel("tasks") },
    { id: "show-tags", title: t("顯示標籤"), group: t("檢視"), icon: "tags", run: () => showPanel("tags", true, true) },
    {
      id: "show-git",
      title: t("Git：顯示原始碼控制"),
      group: t("Git"),
      icon: "git-branch",
      keys: "Mod-Shift-g",
      when: () => !!gitPanel,
      run: () => showPanel("git"),
    },
    { id: "save", title: t("存檔"), group: t("檔案"), icon: "save", keys: "Mod-s", run: () => void (saveVisibleSheet() || app.save(false)) },
    { id: "save-as", title: t("另存新檔…"), group: t("檔案"), icon: "file", keys: "Mod-Shift-s", run: () => app.save(true) },
    {
      id: "export-html",
      title: t("匯出成 HTML…"),
      group: t("匯入與匯出"),
      icon: "download",
      async run() {
        const html = await app.preview.exportDocument(app.editor.text, app.cur.kind, stem(app.cur.fileName));
        const name = exportName(".html");
        if ((await download(name, html, "text/html")) && desktop) toast(t("已匯出「{name}」", { name }), { tone: "success" });
      },
    },
    {
      id: "export-pdf",
      title: desktop ? t("匯出成 PDF…") : t("列印／匯出成 PDF…"),
      group: t("匯入與匯出"),
      icon: desktop ? "file-down" : "printer",
      run: () => exportPdf(),
    },
    {
      id: "print",
      title: t("列印…"),
      group: t("匯入與匯出"),
      icon: "printer",
      when: () => !!desktop,
      run: () => exportPdf(true),
    },
    {
      id: "copy-html",
      title: t("複製 HTML"),
      group: t("匯入與匯出"),
      icon: "copy",
      async run() {
        // 複製出去的 HTML 不需要捲動同步用的 data-sourcepos，直接重新渲染一份。
        const result = renderMarkdown(app.editor.text, { kind: app.cur.kind });
        if (result.error) {
          toast(t("文件有格式錯誤，修正後才能複製。"), { tone: "error" });
          return;
        }
        await navigator.clipboard.writeText(result.html);
        toast(t("已複製 HTML 到剪貼簿"), { tone: "success", duration: 1500 });
      },
    },
    {
      id: "export-docx",
      title: t("匯出成 Word（.docx）…"),
      group: t("匯入與匯出"),
      icon: "file-type",
      when: () => app.cur.kind === "markdown",
      run: () => exportDocx(),
    },
    {
      id: "import-docx",
      title: t("匯入 Word 文件（.docx）…"),
      group: t("匯入與匯出"),
      icon: "file-input",
      run: () => importDocx(),
    },
    {
      id: "copy-rich",
      title: t("複製為格式文字（貼到 Word、Outlook、Teams）"),
      group: t("匯入與匯出"),
      icon: "clipboard-copy",
      keys: "Mod-Alt-c",
      when: () => app.cur.kind === "markdown",
      run: () => copyRich(),
    },
    // 快速鍵只是顯示用（shownKeys）：按鍵本身由編輯區、輸入框各自處理，焦點在別處時見 undo-keys.ts。
    { id: "undo", title: t("復原"), group: t("編輯"), icon: "undo-2", shownKeys: "Mod-z", when: canUndo, run: () => void undoDoc() },
    { id: "redo", title: t("重做"), group: t("編輯"), icon: "redo-2", shownKeys: isMac ? "Mod-Shift-z" : "Mod-y", when: canUndo, run: () => void undoDoc(true) },
    {
      id: "join-lines",
      title: t("合併選取的行…"),
      group: t("編輯"),
      icon: "text-wrap",
      when: () => app.view !== "preview",
      run: () => joinSelectedLines(),
    },
    {
      id: "fix-terms",
      title: t("修正兩國用語、錯字與標點（整份文件）"),
      group: t("編輯"),
      icon: "spell-check",
      when: () => app.cur.kind !== "json" && app.view !== "preview",
      run: () => fixTerms(),
    },
    {
      id: "doc-stats",
      title: t("文件統計"),
      group: t("編輯"),
      icon: "chart-column",
      // 編輯中的文件（看工作項目、Wiki 頁面時狀態列沒有字數）。
      when: () => statsShown(),
      run: () => showDocStats(),
    },
    {
      id: "word-goal",
      title: t("字數目標…"),
      group: t("編輯"),
      icon: "chart-column",
      when: () => statsShown() && app.cur.kind !== "json",
      run: () => showDocStats(true),
    },
    {
      id: "check-links",
      title: t("檢查連結"),
      group: t("編輯"),
      icon: "unlink",
      // 要在本機查檔案存不存在：桌面版，而且不是遠端資料夾；看 Wiki 頁面時檢查頁面連結。
      when: () => !!desktop && (!isRemote(app.workspaceRoot?.path) || !!app.active.wiki || !!issueView.shownKey?.startsWith("wiki:")),
      run: () => checkLinks(),
    },
    {
      id: "s2t",
      title: t("簡體轉繁體（台灣用語）"),
      group: t("編輯"),
      icon: "languages",
      when: () => app.cur.kind !== "json" && app.view !== "preview",
      run: () => convertToTraditional(),
    },
    {
      id: "clear-term-ignore",
      title: t("兩國用語檢查：清除「不再提示」的詞"),
      group: t("編輯"),
      icon: "spell-check",
      when: () => app.settings.value.termIgnore.length > 0,
      run: () => {
        const n = app.settings.value.termIgnore.length;
        app.settings.update({ termIgnore: [] });
        toast(t("已清除 {n} 個不再提示的詞。", { n }), { tone: "success" });
      },
    },
    {
      id: "clear-spell-ignore",
      title: t("拼字檢查：清除個人字典"),
      group: t("編輯"),
      icon: "spell-check",
      when: () => app.settings.value.spellIgnore.length > 0,
      run: () => {
        const n = app.settings.value.spellIgnore.length;
        app.settings.update({ spellIgnore: [] });
        toast(t("已清除個人字典裡的 {n} 個字。", { n }), { tone: "success" });
      },
    },
    { id: "palette", title: t("開啟指令面板"), group: t("說明"), icon: "command", keys: "Mod-Shift-p", run: () => palette.open() },
    {
      id: "rename-doc",
      title: t("重新命名文件…"),
      group: t("檔案"),
      icon: "pencil",
      // 從分頁的右鍵選單執行時是按右鍵的分頁。
      run: () => app.tabBar.startRename(app.menuTab().id),
    },
    {
      id: "toggle-format-bar",
      title: t("固定顯示／隱藏格式工具列"),
      group: t("檢視"),
      icon: "bold",
      run: () => app.settings.update({ fixedToolbar: !app.settings.value.fixedToolbar }),
    },
    {
      id: "find",
      title: t("尋找與取代"),
      group: t("編輯"),
      icon: "search",
      keys: "Mod-f",
      // 工作項目開在主要區域時，在它的內容裡找字；「預覽」模式沒有編輯區，在預覽的內容裡找（沒有取代）。
      run: () => {
        if (issueView.isOpen && (!issueSide || issueView.hasFocus)) issueView.openFind();
        else if (app.view === "preview" && !app.previewScroller.classList.contains("html-mode")) openPreviewFind();
        else toggleEditorFind();
      },
    },
    {
      id: "format-json",
      title: t("格式化 JSON"),
      group: t("編輯"),
      icon: "wand-sparkles",
      keys: "Shift-Alt-f",
      when: () => app.cur.kind === "json",
      run() {
        if (app.editor.view.state.readOnly) {
          toast(t("這個檔案目前是唯讀的，不能重新排版。"));
          return;
        }
        try {
          const formatted = formatJson(app.editor.text);
          if (formatted !== app.editor.text) app.editor.replaceAll(formatted);
          announce(t("已重新排版（可用 Ctrl+Z 復原）"));
        } catch (e) {
          const err = app.preview.result?.error;
          toast(t("無法格式化：{error}", { error: e instanceof Error ? e.message : String(e) }), {
            tone: "error",
            action: err ? { label: t("跳到錯誤"), run: () => app.editor.reveal(err.line, err.column) } : undefined,
          });
        }
      },
    },
    fmt("bold", t("粗體"), "bold", () => app.editor.exec(toggleWrap("**")), "Mod-b"),
    fmt("italic", t("斜體"), "italic", () => app.editor.exec(toggleWrap("*")), "Mod-i"),
    fmt("strike", t("刪除線"), "strikethrough", () => app.editor.exec(toggleWrap("~~")), "Mod-Shift-x"),
    fmt("code", t("行內程式碼"), "code", () => app.editor.exec(toggleWrap("`")), "Mod-e"),
    fmt("link", t("插入連結"), "link", () => app.editor.exec(insertLink), "Mod-k", t("插入")),
    fmt("underline", t("底線"), "underline", () => app.editor.exec(toggleWrap("<u>", "</u>")), "Mod-u"),
    fmt("highlight", t("螢光標記"), "highlighter", () => app.editor.exec(toggleWrap("<mark>", "</mark>")), "Mod-Shift-h"),
    fmt("superscript", t("上標（例如 m²）"), "superscript", () => app.editor.exec(toggleWrap("<sup>", "</sup>"))),
    fmt("subscript", t("下標（例如 H₂O）"), "subscript", () => app.editor.exec(toggleWrap("<sub>", "</sub>"))),
    fmt(
      "clear-format",
      t("清除格式"),
      "remove-formatting",
      () => {
        const ok = clearInlineFormat({ state: app.editor.view.state, dispatch: (tr) => app.editor.view.dispatch(tr) });
        if (!ok) toast(t("請先選取要清除格式的文字。"));
        app.editor.view.focus();
      },
      "Mod-\\",
    ),
    fmt("h1", t("標題 1"), "heading-1", () => app.editor.exec(toggleLineStyle("h1")), "Mod-Alt-1"),
    fmt("h2", t("標題 2"), "heading-2", () => app.editor.exec(toggleLineStyle("h2")), "Mod-Alt-2"),
    fmt("h3", t("標題 3"), "heading-3", () => app.editor.exec(toggleLineStyle("h3")), "Mod-Alt-3"),
    fmt("quote", t("引言"), "quote", () => app.editor.exec(toggleLineStyle("quote"))),
    fmt("bullet", t("項目清單"), "list", () => app.editor.exec(toggleLineStyle("bullet")), "Mod-Shift-8"),
    fmt("ordered", t("編號清單"), "list-ordered", () => app.editor.exec(toggleLineStyle("ordered")), "Mod-Shift-7"),
    fmt("task", t("待辦清單"), "list-checks", () => app.editor.exec(toggleLineStyle("task")), "Mod-Shift-9"),
    fmt("code-block", t("程式碼區塊"), "square-code", () => insertPlaceholder(t("```\n程式碼\n```"), 1)),
    // 先選大小（幾欄、幾列）再插入。
    fmt("table", t("插入表格"), "table", () => openTablePicker(), undefined, t("插入")),
    fmt("hr", t("分隔線"), "minus", () => app.editor.exec(insertBlock("---")), undefined, t("插入")),
    fmt("insert-toc", t("插入或更新目錄"), "toc", () => insertToc(), undefined, t("插入")),
    fmt("math-block", t("數學公式區塊"), "sigma", () => insertPlaceholder(t("$$\n公式\n$$"), 1), undefined, t("插入")),
    fmt("mermaid-block", t("流程圖"), "workflow", () =>
      insertPlaceholder(t("```mermaid\nflowchart LR\n  A[開始] --> B[結束]\n```"), 2),
      undefined,
      t("插入"),
    ),
    fmt("insert-image", t("圖片…"), "image", () => imageInput.click(), undefined, t("插入")),
    fmt("insert-menu", t("插入…"), "plus", () => {
      const pos = app.editor.view.state.selection.main.head;
      const at = app.editor.view.coordsAtPos(pos);
      if (at) openInsertMenu(new DOMRect(at.left, at.top, 0, at.bottom - at.top));
    }, "Mod-Shift-Enter", t("插入")),
    // 游標在表格裡時才出現（右鍵選單的「表格」子選單、指令面板）；原始碼、分割模式也能用。
    tableCmd("table-insert-row-above", t("表格：在上方插入一列"), "arrow-up", "insert-row-above"),
    tableCmd("table-insert-row", t("表格：在下方插入一列"), "arrow-down", "insert-row"),
    tableCmd("table-insert-column-left", t("表格：在左側插入一欄"), "arrow-left", "insert-column-left"),
    tableCmd("table-insert-column", t("表格：在右側插入一欄"), "arrow-right", "insert-column"),
    tableCmd("table-delete-row", t("表格：刪除目前這一列"), "trash", "delete-row"),
    tableCmd("table-delete-column", t("表格：刪除目前這一欄"), "trash", "delete-column"),
    tableCmd("table-align-left", t("表格：這一欄靠左"), "align-left", "align-left"),
    tableCmd("table-align-center", t("表格：這一欄置中"), "align-center", "align-center"),
    tableCmd("table-align-right", t("表格：這一欄靠右"), "align-right", "align-right"),
    tableCmd("table-sort-asc", t("表格：依這一欄排序（小到大）"), "arrow-down-a-z", "sort-asc"),
    tableCmd("table-sort-desc", t("表格：依這一欄排序（大到小）"), "arrow-down-z-a", "sort-desc"),
    tableCmd("table-format", t("表格：對齊目前的表格"), "table", "format"),
    {
      id: "table-copy",
      title: t("表格：複製整個表格"),
      group: t("格式"),
      icon: "copy",
      when: () => isMarkdown() && inTable(app.editor.view.state),
      run: () => copyTableAtCursor(),
    },
    {
      id: "workitem-delete",
      title: t("工作項目：刪除目前的工作項目…"),
      group: "Azure DevOps",
      icon: "trash",
      // 顯示中的是工作項目（Wiki 頁面沒有這個動作）。
      when: () => !!issueView.deleteShown,
      run: () => issueView.deleteShown?.(),
    },
    {
      id: "table-from-text",
      title: t("轉成表格"),
      group: t("格式"),
      icon: "table",
      when: () => isMarkdown() && canConvertToTable(app.editor.view.state),
      run: () => convertSelectionToTable(),
    },
    {
      id: "format-tables",
      title: t("對齊文件中所有表格"),
      group: t("編輯"),
      icon: "wand-sparkles",
      keys: "Shift-Alt-f",
      when: () => app.cur.kind === "markdown",
      run() {
        const formatted = formatAllTables(app.editor.text);
        if (formatted === app.editor.text) {
          toast(t("所有表格都已經對齊。"));
          return;
        }
        app.editor.replaceAll(formatted);
        announce(t("已對齊所有表格（可用 Ctrl+Z 復原）"));
      },
    },
    {
      id: "tidy-spacing",
      title: t("整理文件：在中文與英文、數字之間加空格"),
      group: t("編輯"),
      icon: "wand-sparkles",
      when: () => app.cur.kind !== "json" && app.view !== "preview",
      run() {
        const text = app.editor.text;
        const positions = spacingPositions(text, app.cur.kind);
        if (!positions.length) {
          toast(t("沒有需要加空格的地方。"));
          return;
        }
        // 原本對齊的表格補完空格後重新對齊；整個過程是一次可復原的編輯。
        const realign = app.cur.kind === "markdown" && formatAllTables(text) === text;
        let spaced = "";
        let last = 0;
        for (const p of positions) {
          spaced += `${text.slice(last, p)} `;
          last = p;
        }
        spaced += text.slice(last);
        const result = realign ? formatAllTables(spaced) : spaced;
        if (result === spaced) {
          app.editor.view.dispatch({
            changes: [...positions].map((from) => ({ from, insert: " " })),
            userEvent: "input.format",
          });
        } else {
          app.editor.replaceAll(result);
        }
        announce(t("已補上 {n} 個空格（可用 Ctrl+Z 復原）", { n: positions.length }));
      },
    },
    {
      id: "settings",
      title: t("設定"),
      group: t("說明"),
      icon: "settings",
      keys: "Mod-,",
      run: () => settingsDialog.open(),
    },
    ...(["editor", "live", "split", "preview"] as const).map(
      (mode): Command => ({
        id: `view-${mode}`,
        title: {
          editor: t("只顯示原始碼"),
          live: t("即時預覽（在編輯區直接顯示排版）"),
          split: t("分割（原始碼與預覽）"),
          preview: t("只顯示預覽"),
        }[mode],
        group: t("檢視"),
        icon: { editor: "code", live: "file-pen-line", split: "columns-2", preview: "eye" }[mode],
        when: () => viewsFor(app.cur.kind, app.cur.fileName).includes(mode) && (mode !== "split" || !app.narrowQuery.matches),
        run: () => app.setView(mode),
      }),
    ),
    {
      id: "font-bigger",
      title: t("放大編輯區文字"),
      group: t("檢視"),
      icon: "a-arrow-up",
      keys: "Mod-Equal",
      run: () => void (zoomVisibleSheet(1) || changeFontSize(1)),
    },
    {
      id: "font-smaller",
      title: t("縮小編輯區文字"),
      group: t("檢視"),
      icon: "a-arrow-down",
      keys: "Mod-Minus",
      run: () => void (zoomVisibleSheet(-1) || changeFontSize(-1)),
    },
    {
      id: "font-reset",
      title: t("編輯區文字恢復預設大小"),
      group: t("檢視"),
      icon: "text-cursor",
      keys: "Mod-0",
      run: () => void (zoomVisibleSheet(0) || app.settings.update({ editorFontSize: DEFAULT_SETTINGS.editorFontSize })),
    },
    {
      id: "toggle-outline",
      title: t("顯示／隱藏側邊欄"),
      group: t("檢視"),
      icon: "panel-left",
      keys: "Mod-Shift-o",
      run: () => app.setOutline(!app.outlineShown),
    },
    {
      id: "toggle-outline-right",
      title: t("顯示／隱藏右側欄（大綱、反向連結等）"),
      group: t("檢視"),
      icon: "panel-right",
      keys: "Mod-Alt-b",
      when: () => rightSideUsable(),
      run: () => setRightOutline(!app.rightOutlineShown),
    },
    ...(["system", "light", "dark"] as const).map(
      (pref): Command => ({
        id: `theme-${pref}`,
        title: { system: t("明暗：跟隨系統"), light: t("明暗：淺色"), dark: t("明暗：深色") }[pref],
        group: t("檢視"),
        icon: { system: "monitor", light: "sun", dark: "moon" }[pref],
        checked: () => app.themePref === pref,
        run: () => app.setTheme(pref),
      }),
    ),
    {
      id: "choose-palette",
      title: t("配色…"),
      group: t("檢視"),
      icon: "palette",
      run: () => settingsDialog.open(t("外觀")),
    },
    ...PALETTES.map(
      (p): Command => ({
        id: `palette-${p.id}`,
        title: t("配色：{name}", { name: p.label }),
        group: t("檢視"),
        icon: "palette",
        when: () => app.palette !== p.id,
        run: () => app.setPalette(p.id),
      }),
    ),
    ...(Object.keys(KINDS) as DocKind[]).map(
      (k): Command => ({
        id: `kind-${k}`,
        title: t("文件類型改為 {kind}", { kind: KINDS[k].label }),
        group: t("檢視"),
        icon: "file-type",
        when: () => app.cur.kind !== k,
        run: () => app.setKind(k),
      }),
    ),
  );
}
