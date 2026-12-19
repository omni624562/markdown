/** 非阻斷式通知，取代 alert()。可附一個動作按鈕（例如「復原」）。 */
import { t } from "../i18n.ts";

export interface ToastAction {
  label: string;
  run(): void;
  /** 醒目的按鈕（這則通知主要就是要使用者按它）。 */
  primary?: boolean;
}

export interface ToastOptions {
  tone?: "info" | "success" | "error";
  action?: ToastAction;
  /** 顯示時間（毫秒）。有動作按鈕時預設較長。 */
  duration?: number;
}

const region = document.createElement("div");
region.className = "toasts";
region.setAttribute("role", "status");
region.setAttribute("aria-live", "polite");
// 用 Popover 放進最上層，開著設定等對話框時通知也不會被遮住或變暗。
region.popover = "manual";
document.body.append(region);

/**
 * 把通知區移到最上層（之後才開的對話框會蓋在它上面，所以每次顯示通知時重新放一次）。
 * 開著對話框（例如設定）時，對話框以外的東西都不能點，所以通知區暫時放進對話框裡，關閉時再移回來。
 */
function raise(): void {
  const modal = [...document.querySelectorAll("dialog")].filter((d) => d.matches(":modal")).at(-1);
  const host = modal ?? document.body;
  if (typeof region.showPopover === "function" && region.matches(":popover-open")) region.hidePopover();
  if (region.parentElement !== host) {
    host.append(region);
    modal?.addEventListener("close", () => raise(), { once: true });
  }
  if (typeof region.showPopover === "function" && region.isConnected) region.showPopover();
}

// 通知顯示中才開啟的對話框（例如先跳出「已下載新版」，再打開設定）：
// 通知要跟著移到對話框裡，不然會被對話框的灰色遮罩蓋住、也點不到按鈕。
new MutationObserver((records) => {
  if (!region.childElementCount) return;
  const opened = records.some((r) => r.target instanceof HTMLDialogElement && r.target.open);
  if (opened) raise();
}).observe(document.body, { subtree: true, attributeFilter: ["open"] });

let errorAction: ((message: string) => ToastAction | undefined) | null = null;

/**
 * 錯誤通知自動附上的按鈕（例如「GitHub 登入已過期」附上「重新登入」）。
 * 錯誤訊息來自很多地方（拉取、推送、工作項目…），在這裡統一處理，不用每個地方各自加。
 */
export function setErrorAction(fn: (message: string) => ToastAction | undefined): void {
  errorAction = fn;
}

/** 顯示通知；回傳的 `dismiss()` 可以提早關掉（例如「正在下載…」完成時）。 */
export function toast(message: string, opts: ToastOptions = {}): { dismiss(): void } {
  const el = document.createElement("div");
  el.className = `toast toast-${opts.tone ?? "info"}`;
  const text = document.createElement("span");
  text.textContent = message;
  el.append(text);

  let timer = 0;
  const close = () => {
    clearTimeout(timer);
    el.classList.add("leaving");
    el.addEventListener("animationend", () => el.remove(), { once: true });
    // 使用者關閉動畫時不會觸發 animationend。
    setTimeout(() => el.remove(), 300);
  };

  if (!opts.action && opts.tone === "error") {
    const action = errorAction?.(message);
    if (action) opts = { ...opts, action, duration: Math.max(opts.duration ?? 0, 12000) };
  }
  if (opts.action) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = opts.action.label;
    if (opts.action.primary) btn.className = "primary";
    btn.addEventListener("click", () => {
      opts.action!.run();
      close();
    });
    el.append(btn);
  }

  // 錯誤訊息要讓螢幕閱讀器立即唸出。
  if (opts.tone === "error") el.setAttribute("role", "alert");
  // 同一則通知還在畫面上時（例如連按兩次同一個按鈕），換成新的，不要疊兩則一樣的。
  el.dataset.message = message;
  for (const old of region.children) {
    if (old instanceof HTMLElement && old.dataset.message === message && old.className === el.className) old.remove();
  }
  region.append(el);
  raise();
  timer = window.setTimeout(close, opts.duration ?? (opts.action ? 8000 : 3500));
  el.addEventListener("pointerenter", () => clearTimeout(timer));
  el.addEventListener("pointerleave", () => (timer = window.setTimeout(close, 2000)));
  return { dismiss: close };
}

export interface ProgressToast {
  /** 更新進度（0 到 1）。 */
  set(fraction: number): void;
  dismiss(): void;
}

/**
 * 要等一陣子的工作（例如讀取很大的檔案）：一則不會自己消失的通知，有進度條與百分比，下面是按鈕
 * （例如「取消」；按了就關掉通知）。還不知道進度時（沒呼叫過 `set`）進度條是來回跑的樣子。完成或失敗時呼叫 `dismiss()`。
 * 百分比每次更新都會變，不讓螢幕閱讀器逐一念出來（`aria-hidden`）：只在每多 25% 時念一次。
 */
export function progressToast(message: string, actions: ToastAction[] = []): ProgressToast {
  const el = document.createElement("div");
  el.className = "toast toast-info toast-progress";
  const head = document.createElement("div");
  head.className = "toast-progress-head";
  const text = document.createElement("span");
  text.textContent = message;
  const percent = document.createElement("span");
  percent.className = "toast-progress-percent";
  percent.setAttribute("aria-hidden", "true");
  head.append(text, percent);
  const bar = document.createElement("progress");
  bar.max = 1;
  bar.setAttribute("aria-label", message);
  el.append(head, bar);

  const close = () => {
    el.classList.add("leaving");
    el.addEventListener("animationend", () => el.remove(), { once: true });
    setTimeout(() => el.remove(), 300);
  };
  if (actions.length) {
    const row = document.createElement("div");
    row.className = "toast-progress-actions";
    for (const action of actions) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = action.label;
      if (action.primary) btn.className = "primary";
      btn.addEventListener("click", () => {
        action.run();
        close();
      });
      row.append(btn);
    }
    el.append(row);
  }
  region.append(el);
  raise();

  let spokenStep = 0;
  return {
    set(fraction) {
      const value = Math.min(1, Math.max(0, fraction));
      const n = Math.floor(value * 100);
      bar.value = value;
      percent.textContent = `${n}%`;
      const step = Math.floor(n / 25);
      if (step > spokenStep && n < 100) announce(`${message} ${n}%`);
      spokenStep = Math.max(spokenStep, step);
    },
    dismiss: close,
  };
}

/** 只給螢幕閱讀器的說明區（畫面上看不到）。 */
const spoken = document.createElement("div");
spoken.className = "sr-only";
spoken.setAttribute("role", "status");
spoken.setAttribute("aria-live", "polite");
document.body.append(spoken);

/**
 * 結果在畫面上已經看得到的操作（例如改了工作項目的狀態、插入了連結）：不跳通知，只讓螢幕閱讀器念出來。
 * 有「復原」等按鈕、或結果看不到的（複製、下載、背景完成）照樣用 {@link toast}。
 */
export function announce(message: string): void {
  spoken.textContent = "";
  // 換一個畫面再填：同一句連續出現時螢幕閱讀器也會再念一次。
  requestAnimationFrame(() => (spoken.textContent = message));
}

/**
 * 按了「複製」按鈕：不跳通知，按鈕上打一個勾一秒半（螢幕閱讀器念「已複製」）。
 * 從選單、指令面板複製（沒有看得到的按鈕）的仍然用 {@link toast}。
 */
export function copied(button: Element | null = document.activeElement): void {
  announce(t("已複製"));
  if (!(button instanceof HTMLElement) || !button.matches("button, [role=menuitem]")) return;
  button.classList.add("just-copied");
  window.setTimeout(() => button.classList.remove("just-copied"), 1500);
}

/** 狀態列上「處理中」的那一項（同時有好幾件在做時顯示最新的一件）。 */
const busyNow: { message: string; id: number }[] = [];
let busyIds = 0;
let busyEl: HTMLElement | null = null;

function renderBusy(): void {
  const bar = document.querySelector(".statusbar .status-items");
  const top = busyNow.at(-1);
  if (!top || !bar) {
    busyEl?.remove();
    busyEl = null;
    return;
  }
  if (!busyEl) {
    busyEl = document.createElement("span");
    busyEl.className = "status-busy";
    busyEl.append(Object.assign(document.createElement("span"), { className: "status-busy-spin" }), document.createElement("span"));
    busyEl.querySelector(".status-busy-spin")!.setAttribute("aria-hidden", "true");
  }
  const label = busyEl.lastElementChild as HTMLElement;
  label.textContent = busyNow.length > 1 ? t("{message}（還有 {n} 件）", { message: top.message, n: busyNow.length - 1 }) : top.message;
  busyEl.title = busyNow.map((b) => b.message).join("\n");
  if (busyEl.parentElement !== bar) bar.prepend(busyEl);
}

/**
 * 要等一下的工作（下載、上傳、連線…）：不跳通知，在狀態列左邊顯示一個轉圈與說明，做完呼叫 `dismiss()` 收起來。
 * 很快就做完的（`delay` 毫秒內）不顯示，免得一閃而過。`duration` 毫秒後一定收起來（呼叫的地方忘了收或卡住時）。
 * 失敗、或結果在畫面上看不到時，另外用 {@link toast} 說。
 */
export function busy(message: string, opts: { delay?: number; duration?: number } = {}): { dismiss(): void } {
  const id = ++busyIds;
  let shown = false;
  const show = window.setTimeout(() => {
    shown = true;
    busyNow.push({ message, id });
    renderBusy();
    announce(message);
  }, opts.delay ?? 400);
  const dismiss = () => {
    clearTimeout(show);
    clearTimeout(limit);
    if (!shown) return;
    shown = false;
    const i = busyNow.findIndex((b) => b.id === id);
    if (i >= 0) busyNow.splice(i, 1);
    renderBusy();
  };
  const limit = window.setTimeout(dismiss, opts.duration ?? 600_000);
  return { dismiss };
}
