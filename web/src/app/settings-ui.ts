/**
 * 設定：套用設定、字型大小、簡體轉繁體、設定對話框。
 */
import { loadPatExpiry, savePatExpiry } from "../pat-expiry.ts";
import { assistantSettings } from "./assistant-settings.ts";
import { localModelSettings } from "./local-model-settings.ts";
import { desktop, native } from "../desktop.ts";
import { fontStack } from "../fonts.ts";
import { t, currentLang } from "../i18n.ts";
import { refreshLivePreview } from "../live-preview.ts";
import { recheckTerms, scanDocument } from "../proofread.ts";
import { recheckSpelling } from "../spellcheck.ts";
import { type Convert, loadConverter, conversionChanges, looksSimplified } from "../s2t.ts";
import { type Settings, FONT_SIZE_RANGE, termCheckLabel } from "../settings.ts";
import * as storage from "../storage.ts";
import { sureFixes } from "../terms.ts";
import { initCaptureSize } from "../ui/capture-size.ts";
import type { SettingsDialog } from "../ui/settings-dialog.ts";
import { SIDEBAR_WIDTH, clampSidebarWidth, rightPanelMax, setupSidebarResize } from "../ui/sidebar-resize.ts";
import { setupSplitter } from "../ui/splitter.ts";
import { busy, announce, toast } from "../ui/toast.ts";
import { versionLabel, versionDetail, versionTooltip } from "../updater.ts";
import { applyActivityLayout, openUrl, openWelcome, openChangelog, panelOrder, PANEL_LABELS, PANEL_ICONS, addActivityCommand } from "./activity-bar.ts";
import { showShortcuts } from "./shortcuts-dialog.ts";
import { reportIssue } from "./version-info.ts";
import { reportError } from "./git-actions.ts";
import { buildFormatBar } from "./new-work-item.ts";
import { gitPanel } from "./work-item-updates.ts";
import { renderAdoTab } from "./work-items-panel.ts";
import { kindColorCss } from "../work-item-colors.ts";
import type { ViewUpdate } from "@codemirror/view";
import type { ViewMode } from "../view-modes.ts";
import { chatgptDesktopFound } from "./chatgpt.ts";
import { app } from "./context.ts";
import { saveAdoDiagnostics } from "./ado-status.ts";
import { drawerQuery, wideQuery } from "./workspace-ui.ts";
import { commands } from "./commands.ts";
import { rerenderIssue } from "./wiki-edit.ts";
import { fileTypesPage } from "./file-types.ts";


const PREVIEW_WIDTH: Record<Settings["previewWidth"], string> = { narrow: "680px", medium: "820px", wide: "1080px" };
/** 工作項目、Wiki 頁面的內容寬度（`.issue-body` 的 max-width）。 */
const ITEM_WIDTH: Record<Settings["itemWidth"], string> = { text: "var(--preview-width, 820px)", wide: "1440px", full: "none" };
/** 內文字型：英文字型在前，中文指定台灣的字型（沒有安裝時往後找）。 */
const DOC_FONT: Record<Settings["docFont"], string> = {
  sans: "",
  serif:
    'Georgia, "Times New Roman", "Noto Serif TC", "Source Han Serif TC", "思源宋體", "PMingLiU", "新細明體", "Songti TC", serif', // i18n-ignore
  kai: 'Georgia, "Times New Roman", "BiauKai", "DFKai-SB", "標楷體", "TW-Kai", "Kaiti TC", "AR PL UKai TW", serif', // i18n-ignore
  mono: "var(--font-mono)",
  // 由 docFontCustom 決定（見 applySettings）。
  custom: "",
};
const DOC_LINE_HEIGHT: Record<Settings["docLineHeight"], string> = { compact: "1.6", normal: "1.8", relaxed: "2.1" };

export function changeFontSize(delta: number): void {
  const size = Math.min(FONT_SIZE_RANGE.max, Math.max(FONT_SIZE_RANGE.min, app.settings.value.editorFontSize + delta));
  if (size === app.settings.value.editorFontSize) {
    announce(delta > 0 ? t("已經是最大的字級（{size}px）", { size }) : t("已經是最小的字級（{size}px）", { size }));
    return;
  }
  app.settings.update({ editorFontSize: size });
}

/** 工作項目類型的顏色：產生一段 CSS（分頁、標頭的類型標籤、左側捷徑用 `data-wi-kind` 套用）。 */
function applyKindColors(custom: Readonly<Record<string, string>>): void {
  let style = document.getElementById("wi-kind-colors");
  if (!style) {
    style = document.createElement("style");
    style.id = "wi-kind-colors";
    document.head.append(style);
  }
  style.textContent = kindColorCss(custom);
}

export function applySettings(s: Readonly<Settings>, changed?: (keyof Settings)[]): void {
  if (!changed || changed.some((k) => k.startsWith("activity"))) applyActivityLayout();
  const root = document.documentElement.style;
  root.setProperty("--editor-font-size", `${s.editorFontSize}px`);
  root.setProperty("--preview-width", PREVIEW_WIDTH[s.previewWidth]);
  root.setProperty("--item-width", ITEM_WIDTH[s.itemWidth]);
  const docFont =
    s.docFont === "custom" ? fontStack(s.docFontCustom, "var(--font-doc-default)") : DOC_FONT[s.docFont];
  if (docFont) root.setProperty("--font-doc", docFont);
  else root.removeProperty("--font-doc");
  const codeFont = fontStack(s.codeFont, "var(--font-mono-default)");
  if (codeFont) root.setProperty("--font-mono", codeFont);
  else root.removeProperty("--font-mono");
  root.setProperty("--doc-line-height", DOC_LINE_HEIGHT[s.docLineHeight]);
  document.body.classList.toggle("view-switch-icons", !s.viewSwitchLabels);
  document.documentElement.dataset.tabStyle = s.tabStyle;
  document.documentElement.dataset.panelStyle = s.panelStyle;
  if (!changed || changed.includes("workItemColors")) applyKindColors(s.workItemColors);
  // 介面大小：整個視窗縮放（啟動時預設 100% 就不用呼叫）。
  if (changed?.includes("panelStyle")) app.terminal?.relayout();
  if (desktop && (changed ? changed.includes("uiScale") : s.uiScale !== "100")) {
    void desktop.setUiZoom(Number(s.uiScale) / 100).catch(reportError);
    app.terminal?.relayout();
  }
  if (!changed) return;
  const fontKeys: (keyof Settings)[] = ["docFont", "docFontCustom", "codeFont", "docLineHeight"];
  // 並排編輯時兩邊的編輯器都要套用。
  const editors = app.editors;
  if (changed.some((k) => fontKeys.includes(k))) for (const ed of editors) ed.view.requestMeasure();
  const editorKeys: (keyof Settings)[] = ["lineNumbers", "autoPairBrackets"];
  if (changed.some((k) => editorKeys.includes(k))) {
    for (const ed of editors) {
      ed.configure({
        lineNumbers: s.lineNumbers,
        autoPairBrackets: s.autoPairBrackets,
      });
    }
  }
  // 比較的方式：正在比較時馬上換成新的方式（不用關掉重開）。
  if (changed.includes("gitCompareLayout")) app.review.relayout(s.gitCompareLayout);
  if (changed.includes("editorFontSize")) {
    for (const ed of editors) ed.view.requestMeasure();
    app.terminal?.applyFont();
  }
  if (changed.includes("fixedToolbar")) {
    buildFormatBar();
    for (const ed of editors) ed.view.requestMeasure();
  }
  if (["math", "mermaid", "diagramCurve", "mindmapLayout", "diagramColors", "blockRemoteImages"].some((k) => changed.includes(k as keyof Settings))) {
    app.preview.clear();
    app.renderNow();
    for (const ed of editors) refreshLivePreview(ed.view);
    rerenderIssue();
  }
  if (changed.includes("termCheck") || changed.includes("termIgnore")) for (const ed of editors) recheckTerms(ed.view);
  if (changed.includes("keybindings")) {
    commands.setBindings(s.keybindings);
    app.refreshKeyHints();
  }
  if (changed.includes("spellCheck") || changed.includes("spellIgnore")) for (const ed of editors) recheckSpelling(ed.view);
  if (changed.includes("outlineRight")) {
    // 打開「大綱放在右邊」時，一定讓它顯示出來。
    if (app.settings.value.outlineRight) app.rightOutlineShown = true;
    app.applyLayout();
  }
}

/** 整份文件的兩國用語與錯字：不需要判斷文意的直接換掉，其他的留著波浪底線。 */
/** 簡體轉繁體：有選取時只轉選取範圍，否則轉整份文件。程式碼與網址不轉。 */
export async function convertToTraditional(ranges?: readonly { from: number; to: number }[]): Promise<void> {
  const doc = app.active;
  const loading = busy(t("正在載入簡繁轉換詞庫…"), { delay: 300 });
  let convert: Convert;
  try {
    convert = await loadConverter();
  } finally {
    loading.dismiss();
  }
  if (app.active !== doc) return;
  const state = app.editor.view.state;
  const targets = ranges ?? state.selection.ranges.filter((r) => !r.empty);
  const list = targets.length ? targets : [{ from: 0, to: state.doc.length }];
  const changes = list.flatMap((r) => conversionChanges(state.sliceDoc(r.from, r.to), convert, r.from));
  if (!changes.length) {
    toast(t("沒有需要轉換的簡體字。"), { tone: "success" });
    return;
  }
  app.editor.view.dispatch({ changes, userEvent: "input.s2t" });
  // 文字已經換了，看得到：只讓螢幕閱讀器念。
  announce(
    targets.length
      ? t("已轉成繁體（選取範圍，{n} 處；可以按 Ctrl+Z 復原）。", { n: changes.length })
      : t("已轉成繁體（整份文件，{n} 處；可以按 Ctrl+Z 復原）。", { n: changes.length }),
  );
}

/** 貼上的內容看起來是簡體時，提示可以轉成繁體。 */
export function onSimplifiedPaste(u: ViewUpdate): void {
  if (app.cur.kind === "json" || !u.transactions.some((tr) => tr.isUserEvent("input.paste"))) return;
  const ranges: { from: number; to: number }[] = [];
  let inserted = "";
  u.changes.iterChanges((_fa, _ta, from, to, text) => {
    ranges.push({ from, to });
    inserted += text.toString();
  });
  if (!looksSimplified(inserted)) return;
  const doc = app.active;
  toast(t("貼上的內容看起來是簡體中文。"), {
    duration: 10000,
    action: {
      label: t("轉成繁體"),
      run: () => {
        // 貼上的內容還在原處就只轉它；之後又改過內容時改為轉換整份文件（或選取範圍）。
        const state = app.editor.view.state;
        const intact = app.active === doc && ranges.every((r) => r.to <= state.doc.length) &&
          ranges.map((r) => state.sliceDoc(r.from, r.to)).join("") === inserted;
        void convertToTraditional(intact ? ranges : undefined).catch(reportError);
      },
    },
  });
}

export function fixTerms(): void {
  const matches = scanDocument(app.editor.view.state, new Set(app.settings.value.termIgnore));
  const fixes = sureFixes(matches);
  const left = matches.length - fixes.length;
  if (fixes.length) app.editor.view.dispatch({ changes: fixes, userEvent: "input.proofread" });
  if (!matches.length) toast(t("沒有找到中國用語、常見錯字或半形標點。"), { tone: "success" });
  else {
    const parts = [
      fixes.length ? t("已修正 {n} 處（可以按 Ctrl+Z 復原）。", { n: fixes.length }) : "",
      left
        ? app.settings.value.termCheck
          ? t("另有 {n} 處要依文意判斷，已畫上波浪底線，滑鼠移上去可以選擇。", { n: left })
          : t("另有 {n} 處要依文意判斷；在設定中開啟「{setting}」就會標示出來。", { n: left, setting: termCheckLabel() })
        : "",
    ];
    // 英文的句子之間要空一格。
    toast(
      parts.filter(Boolean).join(currentLang() === "en" ? " " : ""),
      { tone: fixes.length ? "success" : "info", duration: left ? 8000 : undefined },
    );
  }
}
let dialog: Promise<SettingsDialog> | null = null;

/** 設定對話框：第一次打開時才載入（約 40 KB），之前的 `refresh` 不需要做事（打開時會重畫）。 */
export const settingsDialog = {
  /** 開啟設定；`page` 是分類名稱（例如「AI 協作」）。 */
  open(page?: string): void {
    dialog ??= import("../ui/settings-dialog.ts").then(({ SettingsDialog }) => createSettingsDialog(SettingsDialog));
    void dialog.then((d) => d.open(page)).catch(reportError);
  },
  /** 外部狀態改變（例如登入 GitHub）後更新畫面。 */
  refresh(): void {
    void dialog?.then((d) => d.refresh());
  },
};

/** 重新載入介面前記下設定開在哪一頁（只留到這個視窗關掉）。 */
const REOPEN_KEY = "omarker-reopen-settings";

/** 整合功能的開關和介面載入時不一樣了（要重新載入介面才會套用）。 */
function featuresChanged(): boolean {
  const v = app.settings.value;
  const now = { git: v.gitEnabled, ado: v.adoEnabled, remote: v.remoteEnabled };
  return !!desktop && (Object.keys(now) as (keyof typeof now)[]).some((k) => now[k] !== app.features[k]);
}

function reload(page: string | null): void {
  try {
    if (page !== null) sessionStorage.setItem(REOPEN_KEY, page);
  } catch {
    // 存不了就照原本的：重新載入後不開設定。
  }
  void app.settings.saved().then(() => location.reload());
}

let watching = false;

/**
 * 開關整合功能（Git、Azure DevOps、遠端資料夾）要重新載入介面才會套用。在設定裡切換時不馬上重新載入
 * （整個視窗會閃一下，設定也會重開）：開關照常切換，等關閉設定時才套用，切回原本的狀態就不用重新載入；
 * 剛打開的功能要進它那一頁設定時也先套用（那一頁的內容要載入後才有），載入後回到那一頁。
 * 「連線與 AI」的卡片以外（那個功能自己的頁面、指令）照舊馬上套用。
 */
export function featureSwitched(): void {
  const dialog = document.querySelector<HTMLDialogElement>("dialog.settings[open]");
  if (!dialog) return featuresChanged() ? reload(null) : undefined;
  // 在那個功能自己的頁面切換：那一頁的內容跟著開關有或沒有，馬上套用並回到這一頁。
  const current = dialog.querySelector<HTMLElement>("section[data-current]");
  if (current && !current.dataset.hub) return reload(current.querySelector("h3")?.textContent?.trim() ?? "");
  if (watching) return;
  watching = true;
  dialog.addEventListener("close", () => featuresChanged() && reload(null));
  dialog.addEventListener("click", (e) => {
    if (!(e.target as Element).closest?.(".service-card .service-foot button") || !featuresChanged()) return;
    // 這時設定已經換到那一頁了（卡片自己的處理先執行）。
    reload(dialog.querySelector("section[data-current] h3")?.textContent?.trim() ?? "");
  });
}

/** 剛才是在設定裡重新載入的：回到那一頁。 */
function reopenSettings(): void {
  let page: string | null = null;
  try {
    page = sessionStorage.getItem(REOPEN_KEY);
    sessionStorage.removeItem(REOPEN_KEY);
  } catch {
    return;
  }
  if (page !== null) settingsDialog.open(page || undefined);
}

function createSettingsDialog(SettingsDialog: typeof import("../ui/settings-dialog.ts").SettingsDialog): SettingsDialog {
  return new SettingsDialog(
    app.settings,
    {
      theme: () => app.themePref,
      setTheme: app.setTheme,
      palette: () => app.palette,
      setPalette: app.setPalette,
      accent: () => app.accent,
      setAccent: app.setAccent,
    },
    desktop && app.ai
      ? {
          available: () => desktop!.aiTools(),
          copyRegistration: (tool) => app.ai!.copyRegistration(tool),
          chatgptDesktop: chatgptDesktopFound,
          assistant: assistantSettings,
          localModel: localModelSettings,
        }
      : native
        ? // Android 版：原生端只有 Claude API 助理。
          { available: async () => ({ claude: null, codex: null }), copyRegistration: async () => {}, assistant: assistantSettings, assistantOnly: true }
        : null,
    app.updater
      ? {
          async version() {
            const v = await app.updater!.version();
            return { label: versionLabel(v), detail: versionDetail(v), title: versionTooltip(v) };
          },
          pending: () => (app.updater!.state.kind === "ready" ? app.updater!.state.version : null),
          checking: () => app.updater!.checking,
          downloading: () => {
            const st = app.updater!.state;
            return st.kind === "downloading" ? { version: st.version, percent: st.percent } : null;
          },
          channel: () => app.updater!.channel(),
          probeChannel: () => void app.updater!.probeChannel(),
          onChange: (fn) => void app.updater!.subscribe(fn),
          check: () => void app.updater!.check(),
          restart: () => app.updater!.restart(),
        }
      : null,
    app.github
      ? {
          account: () => app.github!.account,
          login: () => void app.github!.login(),
          logout: () => void app.github!.logout(),
        }
      : null,
    app.ado
      ? {
          account: () => app.ado!.account,
          connect: (url, pat) => app.ado!.connect(url, pat),
          disconnect: () => void app.ado!.disconnect(),
          kinds: () => desktop!.adoWorkItemFilters().then((f) => f.kinds),
          projects: () => desktop!.adoWorkItemFilters().then((f) => f.projects),
          teams: (project) => desktop!.adoTeams(project),
          check: () => desktop!.adoCheck(),
          diagnostics: () => void saveAdoDiagnostics(),
          patExpiry: () => loadPatExpiry(app.ado!.account?.url),
          setPatExpiry: (date) => {
            const url = app.ado!.account?.url;
            if (url) savePatExpiry(url, date);
            // 鈴鐺（app/notifications.ts）跟著更新；用事件，不讓設定頁直接依賴通知模組。
            window.dispatchEvent(new Event("ado-pat-expiry"));
          },
          openUrl,
        }
      : null,
    {
      version: __APP_VERSION__,
      openUrl,
      shortcuts: () => showShortcuts(),
      welcome: () => openWelcome(),
      changelog: () => void openChangelog().catch(reportError),
      report: () => reportIssue(),
    },
    {
      panels: () =>
        panelOrder().map((p) => ({ id: p, label: PANEL_LABELS[p](), icon: PANEL_ICONS[p], available: !app.$(`#side-tab-${p}`).hidden })),
      command(id) {
        const c = commands.get(id);
        return c ? { title: c.title, icon: c.icon ?? "command" } : null;
      },
      add: () => void addActivityCommand().catch(reportError),
      run: (id) => void commands.run(id).catch(reportError),
    },
    fileTypesPage(),
  );
}

export function initSettingsUi(): void {
  const resizeImages = initCaptureSize({
    uiScale: () => Number(app.settings.value.uiScale) / 100,
    useHighest: () => app.settings.value.imageScale === "highest",
    highest: async () => (await desktop?.maxScreenScale()) ?? null,
  });
  app.settings.subscribe((_s, changed) => changed.includes("imageScale") && resizeImages());
  app.settings.subscribe(applySettings);
  reopenSettings();
  void app.ado?.ready().then(() => {
    renderAdoTab();
    settingsDialog.refresh();
  });
  // 讀到 GitHub 登入狀態後更新設定頁與原始碼控制面板。
  void app.github?.ready().then(() => {
    settingsDialog.refresh();
    void gitPanel?.refresh();
  });
  document.querySelectorAll<HTMLButtonElement>(".segmented [data-view]").forEach((btn) => {
    const mode = btn.dataset.view as ViewMode;
    const cmd = commands.get(`view-${mode}`)!;
    btn.dataset.keysFor = cmd.id;
    btn.title = app.withKeys(cmd.title, cmd.keys);
    // 視窗窄時只剩圖示（文字藏起來）：螢幕閱讀器仍然要念得出名稱。
    btn.setAttribute("aria-label", btn.querySelector(".label")?.textContent || cmd.title);
    btn.addEventListener("click", () => app.setView(mode));
  });
  // 側邊欄與右邊大綱的寬度：拖曳面板邊緣調整，各自記住。
  for (const [panel, side, key, cssVar] of [
    [app.$("#sidebar"), "left", "sidebar-width", "--outline-width"],
    [app.$("aside#outline-right"), "right", "outline-right-width", "--outline-right-width"],
  ] as const) {
    // 右側欄可以拉得比左邊寬（見 rightPanelMax）。
    const max = side === "right" ? rightPanelMax : () => SIDEBAR_WIDTH.max;
    const saved = Number(storage.load(key));
    if (saved) document.documentElement.style.setProperty(cssVar, `${clampSidebarWidth(saved, max())}px`);
    setupSidebarResize(
      app.workspace,
      side,
      () => panel.getBoundingClientRect().width,
      (px) => {
        document.documentElement.style.setProperty(cssVar, `${px}px`);
        storage.save(key, String(px));
        app.editor.view.requestMeasure();
      },
      max,
    );
  }
  setupSplitter(app.$("#splitter"), app.workspace, app.splitRatio, (r) => {
    app.splitRatio = r;
    storage.save("split", String(r));
    app.applyLayout();
  });
  wideQuery.addEventListener("change", () => app.applyLayout());
  drawerQuery.addEventListener("change", () => app.applyLayout());
  app.narrowQuery.addEventListener("change", () => {
    // 切換到手機寬度時，大綱抽屜先收起來，避免蓋住內容。
    if (app.narrowQuery.matches) app.outlineShown = false;
    app.applyLayout();
  });
  // 手機版：大綱以抽屜方式蓋在內容上，點外面關閉（點了之後按鈕被重畫掉的不算外面，例如通知的「重試」「處理完」）。
  app.workspace.addEventListener("click", (e) => {
    const target = e.target as HTMLElement;
    if (app.narrowQuery.matches && app.outlineShown && target.isConnected && !target.closest(".sidebar, .activity-bar")) {
      app.setOutline(false);
    }
  });
}
