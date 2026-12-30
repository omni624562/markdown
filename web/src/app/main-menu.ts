/**
 * 主選單（☰）：第一層放最常用的（新增、開啟、存檔）與分好類的子選單，復原、尋找與少用的工具收進「編輯與工具」。
 * 子選單最多一層，不再往下分（項目名稱本身說清楚是哪一種，例如「GitHub：下載儲存庫…」）。
 * 項目是指令的 id（`commands`），「-」是分隔線；用不到的指令（`when`）自動不列。從 main.ts 拆出來。
 */
import { t } from "../i18n.ts";
import { setupMenu } from "../ui/menu.ts";
import { app } from "./context.ts";
import { commands } from "./commands.ts";

export function initMainMenu(): void {
  setupMenu(app.$<HTMLButtonElement>("#main-menu"), commands, [
    "new",
    "new-from-template",
    "open",
    "open-recent",
    "save",
    "save-as",
    "-",
    {
      label: t("專案"),
      icon: "folder-kanban",
      items: [
        "new-project",
        "switch-project",
        "project-overview",
        "open-in-codex",
        "open-in-claude",
        "comet-setup-project",
        "comet-resetup-project",
        "-",
        "open-folder",
        "github-open",
        "ado-open",
        "connect-webdav",
        "connect-ssh",
        "-",
        "rename-project",
        "delete-project",
      ],
    },
    {
      label: t("Git"),
      icon: "git-branch",
      items: [
        "show-git",
        "git-history",
        "git-commit",
        "git-sync",
        "git-branch-switch",
        "git-create-pr",
        "git-merge-finish",
        "-",
        "github-publish",
        "ado-publish",
        "-",
        "git-file-history",
        "git-open-web",
        "git-copy-link",
      ],
    },
    "-",
    {
      label: t("匯入與匯出"),
      icon: "download",
      items: ["export-pdf", "export-docx", "export-html", "print", "-", "copy-rich", "-", "import-docx"],
    },
    {
      label: t("編輯與工具"),
      icon: "pencil",
      items: ["undo", "redo", "find", "join-lines", "-", "doc-stats", "history", "-", "save-as-template", "delete-template", "daily-note", "-", "fix-terms", "check-links", "s2t"],
    },
    "-",
    { label: t("AI 與終端機"), icon: "sparkles", items: ["toggle-terminal", "start-claude", "start-codex", "-", "ai-settings"] },
    { label: t("外觀"), icon: "sun", items: ["theme-system", "theme-light", "theme-dark", "-", "choose-palette"] },
    {
      label: t("說明"),
      icon: "circle-help",
      items: ["getting-started", "show-shortcuts", "show-changelog", "-", "check-update", "report-issue", "copy-error-log", "-", "clear-local-data", "-", "about"],
    },
    "pin-manage", "shortcuts-manage", "palette",
    "settings",
  ]);
}
