/**
 * 設定 →「地端模型」那一頁：公司內部 OpenAI 相容的模型伺服器（vLLM 這類，`/v1/chat/completions`）。
 * 和 Claude API 助理分開開關；兩個都開時在助理的模型選單選要用哪一個。允許的專案兩邊共用。
 * 只有桌面版（Android 版連不到公司內部網路）。
 */
import { desktop } from "../desktop.ts";
import { t } from "../i18n.ts";
import { BRAND_LABELS, detectBrand, localIcon, modelIcon, type ResolvedIcon } from "../model-icons.ts";
import { LOCAL_ICON_IMAGE_MAX, LOCAL_INSTRUCTIONS_MAX, type LocalIcon, type Settings } from "../settings.ts";
import { askText } from "../ui/choice.ts";
import { announce, toast } from "../ui/toast.ts";
import { button, projectsEditor, row, switchInput } from "./assistant-settings.ts";
import { assistantKeyChanged } from "./assistant.ts";
import { app } from "./context.ts";

type TextKey = "localModelUrl" | "localModelName";
type NumberKey = "localModelContext" | "localModelMaxTokens";

function textInput(key: TextKey, placeholder: string): HTMLInputElement {
  const input = document.createElement("input");
  input.type = "text";
  input.className = "font-input local-model-text";
  input.spellcheck = false;
  input.placeholder = placeholder;
  input.value = app.settings.value[key];
  input.dataset.key = key;
  input.addEventListener("change", () => app.settings.update({ [key]: input.value.trim() } as Partial<Settings>));
  return input;
}

function numberInput(key: NumberKey, min: number, max: number): HTMLInputElement {
  const input = document.createElement("input");
  input.type = "number";
  input.min = String(min);
  input.max = String(max);
  input.step = "1";
  input.value = String(app.settings.value[key]);
  input.dataset.key = key;
  input.addEventListener("change", () => {
    const n = Math.round(Number(input.value));
    if (Number.isFinite(n) && n >= min && n <= max) app.settings.update({ [key]: n } as Partial<Settings>);
    else input.value = String(app.settings.value[key]);
  });
  return input;
}

/** 「圖示」：自動（依模型名稱）、Gemma 的標誌、伺服器，或自己選的圖片。按一下就套用。 */
function iconPicker(): { box: HTMLElement; render: () => void } {
  const s = () => app.settings.value;
  const box = document.createElement("div");
  box.className = "local-model-icons";
  box.role = "radiogroup";
  box.setAttribute("aria-label", t("地端模型的圖示"));
  const file = document.createElement("input");
  file.type = "file";
  file.accept = "image/png,image/jpeg,image/webp,image/gif,image/svg+xml";
  file.hidden = true;
  file.addEventListener("change", () => {
    const f = file.files?.[0];
    file.value = "";
    if (!f) return;
    const reader = new FileReader();
    reader.onload = () => {
      const url = String(reader.result ?? "");
      if (url.length > LOCAL_ICON_IMAGE_MAX) return void toast(t("圖片太大了，請選 96 KB 以下的圖片。"), { tone: "error" });
      app.settings.update({ localModelIcon: "custom", localModelIconImage: url });
    };
    reader.onerror = () => toast(t("讀不到這張圖片。"), { tone: "error" });
    reader.readAsDataURL(f);
  });
  const choice = (value: LocalIcon, label: string, look: ResolvedIcon) => {
    const b = document.createElement("button");
    b.type = "button";
    b.role = "radio";
    b.className = "local-model-icon-choice";
    b.dataset.value = value;
    b.title = label;
    b.setAttribute("aria-label", label);
    b.setAttribute("aria-checked", String(s().localModelIcon === value));
    b.append(modelIcon(look, s().localModelIconImage, 22));
    b.addEventListener("click", () => app.settings.update({ localModelIcon: value }));
    return b;
  };
  const render = () => {
    const detected = detectBrand(s().localModelName);
    const auto = choice("auto", t("自動（依模型名稱：{name}）", { name: detected === "server" ? t("伺服器") : BRAND_LABELS[detected] }), detected);
    auto.append(Object.assign(document.createElement("span"), { textContent: t("自動") }));
    auto.classList.add("is-auto");
    const brands = (["gemma"] as const).map((b) => choice(b, BRAND_LABELS[b], b));
    const server = choice("server", t("伺服器"), "server");
    const custom = s().localModelIconImage ? [choice("custom", t("自己選的圖片"), "custom")] : [];
    const pick = button(s().localModelIconImage ? t("換圖片…") : t("選擇圖片…"), () => file.click());
    const remove = button(t("移除圖片"), () =>
      app.settings.update({ localModelIconImage: "", ...(s().localModelIcon === "custom" ? { localModelIcon: "auto" as const } : {}) }),
    );
    remove.hidden = !s().localModelIconImage;
    box.replaceChildren(auto, ...brands, server, ...custom, pick, remove, file);
  };
  render();
  return { box, render };
}

/** 設定裡「地端模型」那一頁的說明與選項。 */
export function localModelSettings(): { desc: string; content: HTMLElement[] } | null {
  const d = desktop;
  if (!d) return null;
  const s = () => app.settings.value;
  const desc = t("連到公司內部的模型伺服器（OpenAI 相容的 API，例如 vLLM）。內容只送到這台伺服器，不會送到外部；和 Claude API 助理分開開關，都開著時在助理的模型選單選要用哪一個。");
  const card = document.createElement("div");
  card.className = "settings-group";
  card.id = "local-model-settings";

  const enabled = switchInput(s().localModelEnabled, (on) => app.settings.update({ localModelEnabled: on }));
  enabled.dataset.key = "localModelEnabled";

  const url = textInput("localModelUrl", "http://llm.test:8000/v1");
  const name = textInput("localModelName", t("例如 gemma"));
  // 測試連線：讀伺服器上的模型清單；名稱還沒填時直接選一個。
  const testBox = document.createElement("span");
  testBox.className = "setting-buttons";
  const testStatus = document.createElement("small");
  testStatus.className = "settings-status";
  testStatus.id = "local-model-test-status";
  const pick = document.createElement("span");
  pick.className = "local-model-picks";
  const test = button(t("測試連線"), async () => {
    const base = s().localModelUrl;
    if (!base) {
      testStatus.textContent = t("請先填伺服器網址。");
      testStatus.classList.remove("ok");
      return;
    }
    test.disabled = true;
    testStatus.textContent = t("連線中…");
    testStatus.classList.remove("ok");
    pick.replaceChildren();
    try {
      const models = await d.localModelTest(base, s().localModelNoProxy);
      testStatus.textContent = models.length ? t("連線成功，伺服器上有：{list}", { list: models.join(t("、")) }) : t("連線成功，但伺服器沒有列出模型。");
      testStatus.classList.add("ok");
      // 列出的模型做成按鈕：按一下填進「模型名稱」（已經是這個的不列）。
      pick.replaceChildren(
        ...models
          .filter((m) => m !== s().localModelName)
          .slice(0, 8)
          .map((m) => Object.assign(button(t("用 {name}", { name: m }), () => app.settings.update({ localModelName: m })), { value: m })),
      );
    } catch (e) {
      testStatus.textContent = e instanceof Error ? e.message : String(e);
    } finally {
      test.disabled = false;
    }
  });
  testBox.append(test);

  const context = numberInput("localModelContext", 1024, 2_000_000);
  const maxTokens = numberInput("localModelMaxTokens", 64, 200_000);
  const noProxy = switchInput(s().localModelNoProxy, (on) => app.settings.update({ localModelNoProxy: on }));
  noProxy.dataset.key = "localModelNoProxy";
  const vision = switchInput(s().localModelVision, (on) => app.settings.update({ localModelVision: on }));
  vision.dataset.key = "localModelVision";
  const ado = switchInput(s().localModelAdo, (on) => app.settings.update({ localModelAdo: on }));
  ado.dataset.key = "localModelAdo";

  const instructions = document.createElement("textarea");
  instructions.rows = 4;
  instructions.maxLength = LOCAL_INSTRUCTIONS_MAX;
  instructions.className = "local-model-instructions";
  instructions.placeholder = t("例如：回答一律用條列；專有名詞保留英文。");
  instructions.value = s().localModelInstructions;
  instructions.dataset.key = "localModelInstructions";
  instructions.addEventListener("change", () => app.settings.update({ localModelInstructions: instructions.value }));

  // API 金鑰是選填的：公司內部的伺服器多半不用。
  const keyText = document.createElement("span");
  keyText.className = "settings-status";
  const keyBox = document.createElement("span");
  keyBox.className = "setting-buttons";
  const change = button(t("輸入金鑰…"), async () => {
    const key = await askText(t("地端模型的 API 金鑰"), t("伺服器要求金鑰時才需要。金鑰存在 Windows 認證管理員，不會存在設定檔。"), "", t("儲存"), true);
    if (!key) return;
    try {
      await d.localModelKeySet(key);
      announce(t("已儲存 API 金鑰"));
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), { tone: "error" });
    }
    void refreshKey();
  });
  const remove = button(t("移除"), async () => {
    await d.localModelKeyForget().catch(() => {});
    void refreshKey();
  });
  keyBox.append(change, remove);
  const refreshKey = async () => {
    const has = await d.localModelKeyStatus().catch(() => false);
    keyText.textContent = has ? t("已設定，存在 Windows 認證管理員") : t("沒有設定（不需要金鑰的伺服器不用設定）");
    keyText.classList.toggle("ok", has);
    change.textContent = has ? t("更換…") : t("輸入金鑰…");
    remove.hidden = !has;
    assistantKeyChanged();
  };

  const icons = iconPicker();
  // 目前實際用的圖示（「自動」時看得到認成哪一家）。
  const iconNow = document.createElement("small");
  iconNow.className = "settings-status";
  const renderIconNow = () => {
    const v = s();
    const look = localIcon(v.localModelIcon, v.localModelName, v.localModelIconImage);
    const name = look === "custom" ? t("自己選的圖片") : look === "server" ? t("伺服器") : BRAND_LABELS[look];
    iconNow.textContent = t("標題列與模型選單顯示：{name}", { name });
  };
  renderIconNow();
  const projects = projectsEditor("local-model");
  const shared = document.createElement("small");
  shared.className = "assistant-projects-hint";
  shared.textContent = t("這份清單和 Claude API 助理共用。");

  const dependents = document.createElement("div");
  dependents.className = "assistant-dependents";
  const urlRow = row("localModelUrl", t("伺服器網址"), t("OpenAI 相容 API 的網址，通常以 /v1 結尾"), url);
  dependents.append(
    urlRow,
    row("local-model-test", t("測試連線"), t("讀伺服器上的模型清單，確認連得到"), testBox, testStatus),
    row("localModelName", t("模型名稱"), t("伺服器上的模型名稱；按「測試連線」可以直接選"), name, pick),
    Object.assign(row("localModelIcon", t("圖示"), t("標題列的助理按鈕和模型選單用；「自動」依模型名稱選"), icons.box, iconNow), {
      className: "settings-row local-model-wide",
    }),
    row("localModelContext", t("上下文長度"), t("模型一次能讀的 token 數（伺服器啟動時的設定）；內容太長時會先提醒"), context),
    row("localModelMaxTokens", t("回答長度上限"), t("一次最多回答多少 token；「深入思考」時會多給三分之一"), maxTokens),
    row("localModelNoProxy", t("不經過 Proxy"), t("公司內部的伺服器通常要直連；連不上時再試著關掉"), noProxy),
    row("localModelVision", t("可以看圖片"), t("模型支援圖片時才開啟；關著時不送圖片"), vision),
    row(
      "localModelAdo",
      t("可以讀 Azure DevOps 的內容"),
      t("工作項目、Wiki 頁面、Azure DevOps 儲存庫裡的檔案也能問地端模型；模型伺服器架在公司內部時才打開。Claude API 照樣不送"),
      ado,
    ),
    row("local-model-key", t("API 金鑰（選填）"), t("伺服器要求時才需要"), keyBox, keyText),
    Object.assign(row("localModelInstructions", t("自訂指示"), t("每一題都會附上；助理已經會用台灣的中文用語回答"), instructions), {
      className: "settings-row local-model-wide",
    }),
    ...projects.elements,
    ...(projects.elements.length ? [shared] : []),
  );
  card.append(row("localModelEnabled", t("啟用地端模型"), t("在助理裡用公司內部的模型回答"), enabled), dependents);

  const sync = () => {
    enabled.checked = s().localModelEnabled;
    dependents.classList.toggle("is-off", !s().localModelEnabled);
    noProxy.checked = s().localModelNoProxy;
    vision.checked = s().localModelVision;
    for (const input of [url, name, context, maxTokens, instructions]) {
      const key = input.dataset.key as keyof Settings;
      if (input !== document.activeElement) input.value = String(s()[key]);
    }
  };
  app.settings.subscribe((_, changed) => {
    sync();
    // 選好的模型不再列成按鈕。
    if (changed.includes("localModelName")) for (const b of pick.querySelectorAll("button")) b.hidden = b.value === s().localModelName;
    if (changed.includes("assistantProjects")) void projects.refresh();
    if (changed.some((k) => k === "localModelIcon" || k === "localModelIconImage" || k === "localModelName")) {
      icons.render();
      renderIconNow();
    }
  });
  sync();
  void refreshKey();
  void projects.refresh();
  card.addEventListener("assistant-refresh", () => void projects.refresh());
  return { desc, content: [card] };
}
