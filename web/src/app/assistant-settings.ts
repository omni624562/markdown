/**
 * 設定 →「Claude API 助理」那一頁：總開關、API 金鑰、模型、每月上限、哪些專案可以用、自訂動作。
 * 金鑰交給原生端存進 Windows 認證管理員，這裡只顯示有沒有設定。
 */
import { MODEL_LABELS, formatUsd, listed, toggled } from "../assistant-text.ts";
import { type Project, native } from "../desktop.ts";
import { isMobileApp } from "../platform.ts";
import { t } from "../i18n.ts";
import { ASSISTANT_ACTION_LIMITS, ASSISTANT_FONT_RANGE, type AssistantCustomAction, CLAUDE_MODELS, type ClaudeModel, DEFAULTS as DEFAULT_SETTINGS } from "../settings.ts";
import { askText } from "../ui/choice.ts";
import { icon } from "../ui/icons.ts";
import { announce, toast } from "../ui/toast.ts";
import { assistantKeyChanged } from "./assistant.ts";
import { commitDraftKeyChanged } from "./assistant-commit.ts";
import { app } from "./context.ts";

export function row(id: string, label: string, hint: string | undefined, control: HTMLElement, status?: HTMLElement): HTMLElement {
  const el = document.createElement("div");
  el.className = "settings-row";
  const text = document.createElement("div");
  const l = document.createElement("label");
  l.htmlFor = `setting-${id}`;
  l.textContent = label;
  text.append(l);
  if (hint) {
    const h = document.createElement("small");
    h.textContent = hint;
    text.append(h);
  }
  // 目前的狀態（已設定、本月已用多少）放在說明下面一行：不擠在右邊的按鈕、輸入框旁邊。
  if (status) text.append(status);
  if (!control.id) control.id = `setting-${id}`;
  el.append(text, control);
  return el;
}

export function button(label: string, run: () => void): HTMLButtonElement {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "btn btn-small";
  b.textContent = label;
  b.addEventListener("click", run);
  return b;
}

export function switchInput(checked: boolean, onChange: (on: boolean) => void): HTMLInputElement {
  const input = document.createElement("input");
  input.type = "checkbox";
  input.role = "switch";
  input.className = "switch";
  input.checked = checked;
  input.addEventListener("change", () => onChange(input.checked));
  return input;
}

const MODES: { value: AssistantCustomAction["mode"]; label: () => string }[] = [
  { value: "answer", label: () => t("在助理裡回答") },
  { value: "replace", label: () => t("取代選取的文字") },
  { value: "insert", label: () => t("插在後面") },
];

const providerOf = (value: string): Pick<AssistantCustomAction, "provider"> => (value === "claude" || value === "local" ? { provider: value } : {});

/** 自訂動作：每個一張卡片（名稱、回答怎麼用、提示詞），和 AI 快速動作同樣的樣子。 */
function customActionsEditor(): { box: HTMLElement; render: () => void } {
  const L = ASSISTANT_ACTION_LIMITS;
  const box = document.createElement("div");
  const title = document.createElement("h5");
  title.className = "assistant-projects-title";
  title.textContent = t("自訂動作");
  const hint = document.createElement("small");
  hint.className = "assistant-projects-hint";
  hint.textContent = t("出現在助理的「更多」選單。提示詞會連同目前的文件、選取的文字一起送出；取代、插入一樣先變成建議，按「套用」才會改。");
  const list = document.createElement("div");
  list.className = "quick-actions assistant-actions-list";
  const add = document.createElement("button");
  add.type = "button";
  add.className = "quick-action-add";
  add.append(icon("plus"), t("新增動作"));
  const save = () => {
    const rows = [...list.querySelectorAll<HTMLElement>(".quick-action")];
    app.settings.update({
      assistantActions: rows.map((r) => ({
        name: r.querySelector("input")!.value,
        prompt: r.querySelector("textarea")!.value,
        mode: r.querySelector<HTMLSelectElement>(".assistant-action-mode")!.value as AssistantCustomAction["mode"],
        ...providerOf(r.querySelector<HTMLSelectElement>(".assistant-action-provider")!.value),
      })),
    });
  };
  add.addEventListener("click", () => {
    const actions = app.settings.value.assistantActions;
    app.settings.update({
      assistantActions: [...actions, { name: t("新動作"), prompt: t("請描述要助理怎麼處理這份內容"), mode: "answer" }],
    });
    render();
    list.querySelector<HTMLInputElement>(".quick-action:last-child input")?.select();
  });
  const render = () => {
    const actions = app.settings.value.assistantActions;
    add.disabled = actions.length >= L.count;
    list.replaceChildren(
      ...actions.map((a, i) => {
        const row = document.createElement("div");
        row.className = "quick-action";
        const name = document.createElement("input");
        name.value = a.name;
        name.maxLength = L.name;
        name.placeholder = t("動作名稱");
        name.setAttribute("aria-label", t("第 {n} 個動作的名稱", { n: i + 1 }));
        const mode = document.createElement("select");
        mode.className = "assistant-action-mode";
        mode.setAttribute("aria-label", t("「{name}」的回答怎麼用", { name: a.name }));
        for (const m of MODES) mode.append(new Option(m.label(), m.value));
        mode.value = a.mode;
        // 用哪一個模型：預設跟著助理標題列選的；處理內部資料的動作可以固定用地端模型。
        const provider = document.createElement("select");
        provider.className = "assistant-action-provider";
        provider.setAttribute("aria-label", t("「{name}」用哪一個模型", { name: a.name }));
        provider.append(new Option(t("跟著目前選的模型"), ""), new Option("Claude", "claude"), new Option(t("地端模型"), "local"));
        provider.value = a.provider ?? "";
        const del = document.createElement("button");
        del.type = "button";
        del.className = "quick-action-delete";
        del.title = t("刪除這個動作");
        del.setAttribute("aria-label", t("刪除「{name}」", { name: a.name }));
        del.append(icon("x"));
        del.addEventListener("click", () => {
          row.remove();
          save();
          render();
        });
        const prompt = document.createElement("textarea");
        prompt.value = a.prompt;
        prompt.rows = 2;
        prompt.maxLength = L.prompt;
        prompt.placeholder = t("要助理怎麼處理這份內容（選取的文字優先）");
        prompt.setAttribute("aria-label", t("「{name}」的提示詞", { name: a.name }));
        for (const el of [name, prompt, mode, provider]) el.addEventListener("change", save);
        row.append(name, mode, provider, del, prompt);
        return row;
      }),
    );
  };
  box.append(title, hint, list, add);
  return { box, render };
}

/**
 * 「哪些專案可以使用 AI」：Claude API 助理與地端模型共用同一份清單（`assistantProjects`），兩頁都列出來。
 * Android 版沒有專案資料夾，不列出。
 */
export function projectsEditor(prefix = "assistant"): { elements: HTMLElement[]; refresh: () => Promise<void> } {
  const desktopProjects = () => native?.projects() ?? Promise.resolve([]);
  const projectsTitle = document.createElement("h5");
  projectsTitle.className = "assistant-projects-title";
  projectsTitle.textContent = t("哪些專案可以使用 AI");
  const projects = document.createElement("div");
  projects.className = "assistant-projects";
  const projectsHint = document.createElement("small");
  projectsHint.className = "assistant-projects-hint";
  projectsHint.textContent = t("新專案預設不允許。Azure DevOps 下載的儲存庫就算打開也不會送出。");
  const s = () => app.settings.value;
  const renderProjects = (list: Project[]) => {
    const paths = new Map(list.map((p) => [p.path, p.label]));
    const root = app.workspaceRoot;
    if (root && ![...paths.keys()].some((p) => listed([p], root.path))) paths.set(root.path, root.name);
    // 允許過、但已經不在專案清單裡的資料夾也列出來，才能取消。
    for (const p of s().assistantProjects) if (![...paths.keys()].some((k) => listed([k], p))) paths.set(p, p);
    if (!paths.size) {
      const empty = document.createElement("small");
      empty.textContent = t("還沒有專案。開啟資料夾後會出現在這裡。");
      projects.replaceChildren(empty);
      return;
    }
    projects.replaceChildren(
      ...[...paths].map(([path, label], i) => {
        const input = switchInput(listed(s().assistantProjects, path), (on) =>
          app.settings.update({ assistantProjects: toggled(s().assistantProjects, path, on) }),
        );
        input.setAttribute("aria-label", t("「{name}」可以使用 AI", { name: label }));
        const r = row(`${prefix}-project-${i}`, label, path === label ? undefined : path, input);
        r.title = path;
        return r;
      }),
    );
  };
  // Android 版沒有專案資料夾：不分專案（不列出專案清單）。
  const refreshProjects = async () => {
    if (!isMobileApp) renderProjects(await desktopProjects().catch(() => []));
  };

  return { elements: isMobileApp ? [] : [projectsTitle, projects, projectsHint], refresh: refreshProjects };
}

/** 設定裡「Claude API 助理」那一頁的說明與選項。 */
export function assistantSettings(): { desc: string; content: HTMLElement[] } | null {
  // 桌面版與 Android 版（原生端有助理）才有這一頁。
  const d = native;
  if (!d) return null;
  const s = () => app.settings.value;
  const desc = t("用你自己的 Claude API 金鑰，在右側的助理問問題、摘要、改寫、翻譯。只在私人電腦使用，公司電腦請保持關閉；Azure DevOps 的內容一律不會送出。");
  const card = document.createElement("div");
  card.className = "settings-group";
  card.id = "assistant-settings";

  const enabled = switchInput(s().claudeApiEnabled, (on) => app.settings.update({ claudeApiEnabled: on }));
  enabled.dataset.key = "claudeApiEnabled";

  const keyText = document.createElement("span");
  keyText.className = "settings-status";
  const keyBox = document.createElement("span");
  keyBox.className = "setting-buttons";
  const change = button(t("輸入金鑰…"), async () => {
    const key = await askText(t("Claude API 金鑰"), t("貼上 Anthropic Console 建立的 API 金鑰（sk-ant- 開頭）。金鑰存在 Windows 認證管理員，不會存在設定檔。"), "", t("儲存"), true);
    if (!key) return;
    try {
      await d.assistantKeySet(key);
      announce(t("已儲存 API 金鑰"));
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), { tone: "error" });
    }
    void refreshKey();
  });
  const remove = button(t("移除"), async () => {
    await d.assistantKeyForget().catch(() => {});
    void refreshKey();
  });
  keyBox.append(change, remove);
  const refreshKey = async () => {
    const has = await d.assistantKeyStatus().catch(() => false);
    keyText.textContent = has ? t("已設定，存在 Windows 認證管理員") : t("還沒設定");
    keyText.classList.toggle("ok", has);
    change.textContent = has ? t("更換…") : t("輸入金鑰…");
    remove.hidden = !has;
    assistantKeyChanged();
    commitDraftKeyChanged();
  };

  const model = document.createElement("select");
  for (const m of CLAUDE_MODELS) model.append(new Option(MODEL_LABELS[m](), m));
  model.value = s().claudeModel;
  model.addEventListener("change", () => app.settings.update({ claudeModel: model.value as ClaudeModel }));

  const font = document.createElement("select");
  for (let n = ASSISTANT_FONT_RANGE.min; n <= ASSISTANT_FONT_RANGE.max; n++)
    font.append(new Option(n === DEFAULT_SETTINGS.assistantFontSize ? t("{n}px（預設）", { n }) : t("{n}px", { n }), String(n)));
  font.value = String(s().assistantFontSize);
  font.addEventListener("change", () => app.settings.update({ assistantFontSize: Number(font.value) }));

  const limitBox = document.createElement("span");
  limitBox.className = "setting-buttons";
  const limit = document.createElement("input");
  limit.type = "number";
  limit.min = "0";
  limit.max = "1000";
  limit.step = "1";
  limit.value = String(s().claudeMonthlyLimit);
  limit.setAttribute("aria-label", t("每月上限（美元）"));
  limit.addEventListener("change", () => {
    const n = Number(limit.value);
    if (Number.isFinite(n) && n >= 0 && n <= 1000) app.settings.update({ claudeMonthlyLimit: n });
    else limit.value = String(s().claudeMonthlyLimit);
  });
  const used = document.createElement("small");
  used.className = "settings-status";
  // 金額的單位放在輸入框裡面的左邊，和數字是一個欄位。
  const money = document.createElement("span");
  money.className = "settings-money";
  money.append(Object.assign(document.createElement("span"), { textContent: "US$" }), limit);
  limitBox.append(money);
  const refreshUsage = async () => {
    const u = await d.assistantUsage().catch(() => null);
    used.textContent = u ? t("本月已用 {usd}", { usd: formatUsd(u.usd) }) : "";
  };

  const projects = projectsEditor("assistant");

  const web = switchInput(s().claudeWebSearch, (on) => app.settings.update({ claudeWebSearch: on }));
  web.dataset.key = "claudeWebSearch";
  const custom = customActionsEditor();
  const dependents = document.createElement("div");
  dependents.className = "assistant-dependents";
  dependents.append(
    row("assistant-key", t("API 金鑰"), t("在 Anthropic Console 建立；費用算在這把金鑰上"), keyBox, keyText),
    row("claudeModel", t("預設模型"), t("Haiku 最便宜、Opus 最強；側欄也可以臨時換"), model),
    row("assistantFontSize", t("字級"), t("助理側欄的字；在助理裡也可以按 Ctrl+=、Ctrl+-"), font),
    row("claudeMonthlyLimit", t("每月上限"), t("這個月估計的費用到了上限就停止送出"), limitBox, used),
    row("claudeWebSearch", t("允許上網查資料"), t("按「上網查」的那一題才搜尋（每次約 US$0.01）；也會讀問題裡的網址"), web),
    ...projects.elements,
    custom.box,
  );
  card.append(
    row("claudeApiEnabled", t("啟用 Claude API 助理"), t("只在私人電腦開啟；開啟時會再確認一次"), enabled),
    dependents,
  );

  const sync = () => {
    enabled.checked = s().claudeApiEnabled;
    dependents.classList.toggle("is-off", !s().claudeApiEnabled);
    model.value = s().claudeModel;
    font.value = String(s().assistantFontSize);
    web.checked = s().claudeWebSearch;
    if (limit !== document.activeElement) limit.value = String(s().claudeMonthlyLimit);
  };
  app.settings.subscribe((_, changed) => {
    sync();
    if (changed.includes("assistantProjects")) void projects.refresh();
    // 自己在這頁改的不用重畫（輸入中的游標不會跳掉）。
    if (changed.includes("assistantActions") && !custom.box.contains(document.activeElement)) custom.render();
  });
  sync();
  custom.render();
  void refreshKey();
  void refreshUsage();
  void projects.refresh();
  // 每次打開設定時更新用量與專案清單。
  card.addEventListener("assistant-refresh", () => {
    void refreshUsage();
    void projects.refresh();
  });
  return { desc, content: [card] };
}
