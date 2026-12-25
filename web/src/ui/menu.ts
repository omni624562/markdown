import { type Commands, formatKeys } from "../commands.ts";
import { t } from "../i18n.ts";
import { containWheel } from "./contain-wheel.ts";
import { icon } from "./icons.ts";
import { placeMenu } from "./menu-place.ts";
// 所有 <select> 的清單也用 oMarker 的選單，一律留在視窗內（見 select-menu.ts）。
import "./select-menu.ts";

export type MenuEntry =
  | string
  | "-"
  /** 一般動作（沒給 `checked`）或可勾選的項目；`when` 回傳 false 時不列出。 */
  | {
      label: string;
      icon?: string;
      /** 不是內建圖示的圖（例如模型的標誌）：每次打開選單時畫一個新的；有它時不用 `icon`。 */
      iconEl?: () => Element;
      checked?: () => boolean;
      when?: () => boolean;
      /** 現在用不上（例如要先選取文字）：字變淡，滑鼠移上去顯示 `hint`；照樣可以按（按了說明要怎麼做）。 */
      muted?: () => boolean;
      hint?: string;
      run(): void;
      /** 危險的動作（刪除）：紅字。 */
      danger?: boolean;
      /** 開關：按了不關掉選單，打勾跟著換（可以連續切換好幾個）。 */
      keepOpen?: boolean;
      /** 有 `checked` 的開關畫成切換鈕（右邊），不是打勾。 */
      switch?: boolean;
      /** 右邊的小按鈕（例如固定 ☆、拿掉 ✕）：按了只做那件事，不會選這一項。 */
      actions?: MenuItemAction[];
      /** 滑鼠移到（或鍵盤停在）這一項時預覽會做什麼（例如把要放進去的區塊框起來）；離開、選了、選單關掉時 `on` 是 false。 */
      preview?: (on: boolean) => void;
    }
  /** 子選單：滑鼠移上去、點一下或按 → 展開。`actions`、`muted`、`hint` 和一般項目一樣。 */
  | { label: string; icon?: string; items: MenuEntry[]; actions?: MenuItemAction[]; muted?: () => boolean; hint?: string }
  /** 一區的小標題（不能點）。 */
  | { heading: string };

export interface MenuItemAction {
  icon: string;
  /** 滑鼠移上去的說明（也是螢幕閱讀器念的名稱）。 */
  label: string;
  /** 已經打開的狀態（例如已經固定：星星填滿）。 */
  on?: boolean;
  /** 只在滑鼠移到這一項（或鍵盤停在這一項）時顯示，例如 ✕。 */
  hoverOnly?: boolean;
  /** 開關（例如 📌 釘選）：按了直接換 `on` 的樣子，選單不用重畫。 */
  toggle?: boolean;
  run(): void;
}

/** 項目右邊的小按鈕。項目本身是按鈕，裡面不能再放按鈕：用 role=button 的 i，點了不讓外面的項目收到。 */
function actionBox(actions: MenuItemAction[]): HTMLElement {
  const box = document.createElement("i");
  box.className = "menu-actions";
  for (const a of actions) {
    const b = document.createElement("i");
    // 開著的開關（例如已經釘了）一直看得到。
    b.className = `menu-action${a.on ? " on" : ""}${a.hoverOnly && !(a.toggle && a.on) ? " hover-only" : ""}`;
    b.setAttribute("role", "button");
    b.dataset.icon = a.icon;
    b.setAttribute("aria-label", a.label);
    if (a.toggle) b.setAttribute("aria-pressed", String(!!a.on));
    b.title = a.label;
    b.append(icon(a.icon));
    b.addEventListener("click", (e) => {
      e.stopPropagation();
      e.preventDefault();
      a.run();
      if (a.toggle) {
        const on = b.classList.toggle("on");
        b.classList.toggle("hover-only", !on && !!a.hoverOnly);
        b.setAttribute("aria-pressed", String(on));
      }
    });
    box.append(b);
  }
  return box;
}

/** 把選單放在 `anchor` 旁邊，一律留在視窗內，太高時可以捲動。 */
function position(menu: HTMLElement, anchor: DOMRect, side: "below" | "right"): void {
  menu.style.maxHeight = "";
  const { width, height } = menu.getBoundingClientRect();
  const p = placeMenu(anchor, { width, height }, { width: window.innerWidth, height: window.innerHeight }, side);
  Object.assign(menu.style, { left: `${p.left}px`, top: `${p.top}px`, right: "auto", bottom: "auto", maxHeight: `${p.maxHeight}px` });
}

/** 按鈕是不是還看得到（沒有被捲出去）。 */
function inView(el: HTMLElement): boolean {
  const r = el.getBoundingClientRect();
  if (r.bottom <= 0 || r.top >= window.innerHeight) return false;
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
    if (p.scrollHeight <= p.clientHeight || !/auto|scroll/.test(getComputedStyle(p).overflowY)) continue;
    const box = p.getBoundingClientRect();
    if (r.bottom <= box.top || r.top >= box.bottom) return false;
  }
  return true;
}

/**
 * 選單開著時跟著按鈕走：捲動頁面、或按了不關掉選單的開關讓內容變長變短，按鈕換了位置，選單不能留在原地。
 * 按鈕只是變寬變窄（上面的字變了）時選單不左右移，滑鼠下面的那一項才不會跑掉。按鈕捲到看不見時選單留著
 * （可以邊往下看說明邊選），捲回來再接回按鈕旁邊。
 */
function follow(menu: HTMLElement, button: HTMLElement): void {
  let last = button.getBoundingClientRect();
  let x = last.x;
  const step = () => {
    if (!menu.matches(":popover-open")) return;
    const now = button.getBoundingClientRect();
    // 按鈕重畫不見了、捲出去了：選單留在原地。
    if (now.width && (now.top !== last.top || now.bottom !== last.bottom || now.left !== last.left || now.right !== last.right) && inView(button)) {
      const dl = now.left - last.left;
      const dr = now.right - last.right;
      const moved = dl * dr > 0 ? (Math.abs(dl) < Math.abs(dr) ? dl : dr) : 0;
      x += moved;
      if (moved || now.top !== last.top || now.bottom !== last.bottom) {
        const scrolled = menu.scrollTop;
        position(menu, new DOMRect(x, now.y, now.width, now.height), "below");
        menu.scrollTop = scrolled;
      }
      last = now;
    }
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

/** 子選單裡的指令省略和子選單同名的前綴（「Git」子選單裡的「Git：提交…」顯示成「提交…」）。 */
export function menuTitle(title: string, parent?: string): string {
  if (!parent) return title;
  for (const sep of ["：", ": "]) { // i18n-ignore（全形與半形冒號）
    if (title.startsWith(parent + sep) && title.length > parent.length + sep.length) return title.slice(parent.length + sep.length);
  }
  return title;
}

/** 打字跳到開頭符合的項目（很長的清單，例如幾十個團隊成員）：連續打的字接在一起，停一下重新開始。 */
let typed = "";
let typedAt = 0;

/** 上下鍵在同一層的項目間移動；打字跳到開頭符合的那一項。 */
function navigate(menu: HTMLElement, e: KeyboardEvent): boolean {
  const items = [...menu.querySelectorAll<HTMLElement>(":scope > button")];
  const i = items.indexOf(document.activeElement as HTMLElement);
  if (e.key.length === 1 && e.key !== " " && !e.ctrlKey && !e.metaKey && !e.altKey && !e.isComposing) {
    const now = Date.now();
    typed = now - typedAt > 700 ? e.key : typed + e.key;
    typedAt = now;
    const needle = typed.toLowerCase();
    const starts = (el: HTMLElement) => (el.querySelector("span")?.textContent ?? "").trim().toLowerCase().startsWith(needle);
    // 只打一個字時從下一項找起（同一個字連按可以輪流跳）；接著打時目前這一項還符合就留著。
    const from = typed.length > 1 ? Math.max(i, 0) : i + 1;
    const hit = [...items.slice(from), ...items.slice(0, from)].find(starts);
    if (!hit) return false;
    hit.focus();
    return true;
  }
  if (e.key !== "ArrowDown" && e.key !== "ArrowUp" && e.key !== "Home" && e.key !== "End") return false;
  const next =
    e.key === "Home" ? 0 : e.key === "End" ? items.length - 1 : (i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
  items[next]?.focus();
  return true;
}

/**
 * 焦點跟著滑鼠（和 Windows 的選單一樣）：開啟時鍵盤焦點在第一項，滑鼠移到別項時焦點也移過去，
 * 畫面上只會有一項反白，之後改用方向鍵也從滑鼠所在的那一項接著走。
 */
function focusOnHover(item: HTMLElement): void {
  item.addEventListener("pointermove", () => {
    if (document.activeElement !== item) item.focus({ preventScroll: true });
  });
}

/** 選單裡的指令可以釘到看得到的地方（標題列，見 app/pin-commands.ts）。 */
export interface CommandPins {
  /** 釘上去；已經釘了的是取消釘選。 */
  toggle(id: string): void;
  /** 已經釘了。 */
  pinned(id: string): boolean;
  /** 在指令項目上按右鍵：在滑鼠的位置開釘選的選項。 */
  context(id: string, at: DOMRect): void;
}
let commandPins: CommandPins | null = null;
export function onCommandPins(pins: CommandPins): void {
  commandPins = pins;
}

function newMenu(): HTMLDivElement {
  const menu = document.createElement("div");
  menu.className = "menu";
  menu.popover = "auto";
  menu.role = "menu";
  containWheel(menu);
  return menu;
}

/**
 * 下拉選單：用原生 Popover API（點外面、按 Esc 自動關閉），
 * 項目直接取自指令中心，名稱與快速鍵和指令面板一致。
 */
/** 項目名稱前面的圖示（記下名稱，連續相同的只畫第一個）。 */
function leadIcon(name: string): SVGElement {
  const el = icon(name);
  el.dataset.icon = name;
  return el;
}

/**
 * 連續幾項用同一個圖示（例如分頁選單的關閉分頁、關閉其他分頁、關閉所有分頁……）時只在第一項畫，
 * 後面的換成一樣寬的空白，文字照樣對齊；分隔線之後重新算。
 */
export function hideRepeatedIcons(items: readonly HTMLElement[]): void {
  let prev: string | null = null;
  for (const el of items) {
    if (el.classList.contains("menu-sep")) {
      prev = null;
      continue;
    }
    const lead = el.firstElementChild instanceof SVGElement ? el.firstElementChild : null;
    const name = lead?.dataset.icon ?? null;
    if (lead && name && name === prev) {
      const blank = document.createElement("span");
      blank.className = "icon menu-icon-blank";
      blank.setAttribute("aria-hidden", "true");
      lead.replaceWith(blank);
    }
    prev = name;
  }
}

/** `entries` 也可以是函式：每次打開選單時才產生（例如「最近用過」這種會變的項目）。 */
export function setupMenu(button: HTMLButtonElement, commands: Commands | null, entries: MenuEntry[] | (() => MenuEntry[])): HTMLDivElement {
  const root = newMenu();
  root.id = `${button.id || "menu"}-popover`;
  document.body.append(root);

  button.setAttribute("aria-haspopup", "menu");
  button.setAttribute("aria-expanded", "false");
  button.popoverTargetElement = root;
  // 同名的按鈕後來又建了一次（例如另一個工作項目的分頁），會把這個選單從畫面上拿掉；切回來按的時候放回去，
  // 不然按了沒有反應。按鈕的動作（打開選單）在 click 的監聽之後才執行，所以來得及。
  button.addEventListener("click", () => {
    if (root.isConnected) return;
    for (const other of document.querySelectorAll(`div#${CSS.escape(root.id)}`)) other.remove();
    document.body.append(root);
    button.popoverTargetElement = root;
  });

  /** 這次打開時有預覽的項目：選單關掉時都收起來。 */
  let previews: ((on: boolean) => void)[] = [];
  root.addEventListener("toggle", (e) => {
    if ((e as ToggleEvent).newState === "closed") for (const p of previews) p(false);
  });

  /** 建立一層選單的項目；子選單放在這一層裡面，Popover 才會當成巢狀（開子選單時不會關掉上一層）。 */
  const fill = (menu: HTMLElement, list: MenuEntry[], parent?: string): void => {
    let openSub: HTMLElement | null = null;
    let hoverTimer = 0;
    const closeSub = () => {
      clearTimeout(hoverTimer);
      if (openSub?.matches(":popover-open")) openSub.hidePopover();
      openSub = null;
    };
    const build = (entry: MenuEntry): HTMLElement[] => {
      if (entry === "-") {
        const hr = document.createElement("div");
        hr.className = "menu-sep";
        hr.role = "separator";
        return [hr];
      }
      if (typeof entry === "object" && "heading" in entry) {
        const head = document.createElement("div");
        head.className = "menu-head";
        head.role = "presentation";
        head.textContent = entry.heading;
        return [head];
      }
      const item = document.createElement("button");
      item.type = "button";
      if (typeof entry === "string") {
        const cmd = commands?.get(entry);
        if (!cmd || !(cmd.when?.() ?? true)) return [];
        // 單選的指令（例如明暗的跟隨系統／淺色／深色）：目前選的那一項打勾。
        const checked = cmd.checked?.();
        item.role = checked === undefined ? "menuitem" : "menuitemradio";
        if (checked !== undefined) item.setAttribute("aria-checked", String(checked));
        if (cmd.icon) item.append(leadIcon(cmd.icon));
        item.append(Object.assign(document.createElement("span"), { textContent: menuTitle(cmd.title, parent) }));
        const reason = cmd.unavailable?.();
        if (reason) {
          item.classList.add("menu-muted");
          item.title = reason;
        }
        const note = cmd.note?.();
        if (note) item.append(Object.assign(document.createElement("small"), { className: "menu-note", textContent: note }));
        const keys = cmd.keys ?? cmd.shownKeys;
        if (keys) item.append(Object.assign(document.createElement("kbd"), { textContent: formatKeys(keys) }));
        if (checked) item.append(icon("check"));
        item.addEventListener("click", () => {
          root.hidePopover();
          void commands?.run(cmd.id);
        });
        // 釘到標題列（有圖示的指令才能釘）：滑鼠移到項目上時右邊出現圖釘，按一下就釘上去，再按一下取消（→ 不拿來釘：找子選單時順手按到會誤釘）；
        // 已經釘了的圖釘一直顯示。按右鍵也可以。單選的項目（例如明暗）右邊是打勾，不放圖釘（按右鍵或用「釘選常用指令…」）。
        if (cmd.icon && commandPins) {
          const pins = commandPins;
          if (checked === undefined) {
            const pin = document.createElement("span");
            pin.className = "menu-pin";
            const mark = () => {
              const on = pins.pinned(cmd.id);
              pin.classList.toggle("pinned", on);
              pin.title = on ? t("從標題列移除") : t("釘到標題列");
            };
            mark();
            pin.setAttribute("aria-hidden", "true");
            pin.append(icon("pin"));
            item.append(pin);
            const toggle = (e: Event) => {
              // 不要執行指令本身；選單留著，看得到圖釘變了（滿了釘不上去時不變）。
              e.preventDefault();
              e.stopPropagation();
              pins.toggle(cmd.id);
              mark();
            };
            pin.addEventListener("click", toggle);
          }
          item.addEventListener("contextmenu", (e) => {
            e.preventDefault();
            e.stopPropagation();
            root.hidePopover();
            const at = new DOMRect(e.clientX, e.clientY, 0, 0);
            // 右鍵還按著時（Linux 放開前就觸發）：放開後才開，否則放開那一下會把剛開的選單關掉。
            if (e.buttons & 2) window.addEventListener("pointerup", () => setTimeout(() => pins.context(cmd.id, at)), { once: true });
            else pins.context(cmd.id, at);
          });
        }
      } else if ("items" in entry) {
        const sub = newMenu();
        sub.classList.add("submenu");
        fill(sub, entry.items, entry.label);
        const count = sub.querySelectorAll(":scope > button").length;
        if (!count) return [];
        // 只剩一項的子選單不必多點一層：那一項直接放在這一層（用完整的名稱，例如沒開資料夾時的「Git」）。
        if (count === 1) return entry.items.filter((e) => e !== "-").flatMap(build);
        item.role = "menuitem";
        item.setAttribute("aria-haspopup", "menu");
        item.setAttribute("aria-expanded", "false");
        item.classList.add("has-submenu");
        if (entry.muted?.()) {
          item.classList.add("menu-muted");
          if (entry.hint) item.title = entry.hint;
        }
        if (entry.icon) item.append(leadIcon(entry.icon));
        item.append(Object.assign(document.createElement("span"), { textContent: entry.label }));
        if (entry.actions?.length) item.append(actionBox(entry.actions));
        item.append(icon("chevron-right"));
        const open = (focusFirst: boolean) => {
          clearTimeout(hoverTimer);
          if (openSub !== sub) closeSub();
          if (!sub.matches(":popover-open")) {
            sub.showPopover();
            position(sub, item.getBoundingClientRect(), "right");
          }
          openSub = sub;
          if (focusFirst) sub.querySelector<HTMLElement>(":scope > button")?.focus();
        };
        item.addEventListener("click", () => open(false));
        item.addEventListener("pointerenter", () => {
          clearTimeout(hoverTimer);
          hoverTimer = window.setTimeout(() => open(false), 120);
        });
        item.addEventListener("keydown", (e) => {
          if (e.key !== "ArrowRight" && e.key !== "Enter" && e.key !== " ") return;
          e.preventDefault();
          e.stopPropagation();
          open(true);
        });
        sub.addEventListener("toggle", (e) => {
          const opened = (e as ToggleEvent).newState === "open";
          item.setAttribute("aria-expanded", String(opened));
          item.classList.toggle("open", opened);
          if (!opened && sub.contains(document.activeElement)) item.focus();
        });
        sub.addEventListener("keydown", (e) => {
          // 子選單在上一層裡面，按鍵不要再傳上去。
          if (navigate(sub, e)) e.preventDefault();
          else if (e.key === "ArrowLeft") {
            e.preventDefault();
            sub.hidePopover();
            item.focus();
          } else return;
          e.stopPropagation();
        });
        menu.append(sub);
        focusOnHover(item);
        return [item];
      } else {
        if (!(entry.when?.() ?? true)) return [];
        const checked = entry.checked?.();
        item.role = checked === undefined ? "menuitem" : entry.switch ? "menuitemcheckbox" : "menuitemradio";
        if (checked !== undefined) item.setAttribute("aria-checked", String(checked));
        if (entry.danger) item.classList.add("menu-danger");
        if (entry.muted?.()) {
          item.classList.add("menu-muted");
          if (entry.hint) item.title = entry.hint;
        }
        if (entry.iconEl) item.append(entry.iconEl());
        else if (entry.icon) item.append(leadIcon(entry.icon));
        item.append(Object.assign(document.createElement("span"), { textContent: entry.label }));
        if (entry.actions?.length) item.append(actionBox(entry.actions));
        // 切換鈕一直在（開或關），打勾只在打開時出現。
        const check = entry.switch ? Object.assign(document.createElement("i"), { className: "menu-switch" }) : icon("check");
        if (checked || (entry.switch && checked !== undefined)) item.append(check);
        const preview = entry.preview;
        if (preview) {
          for (const type of ["pointerenter", "focus"] as const) item.addEventListener(type, () => preview(true));
          for (const type of ["pointerleave", "blur"] as const) item.addEventListener(type, () => preview(false));
          previews.push(preview);
        }
        item.addEventListener("click", () => {
          preview?.(false);
          if (!entry.keepOpen) root.hidePopover();
          entry.run();
          if (!entry.keepOpen) return;
          const now = !!entry.checked?.();
          item.setAttribute("aria-checked", String(now));
          if (entry.switch) return;
          if (now) item.append(check);
          else check.remove();
        });
      }
      // 滑鼠移到其他項目時收起已展開的子選單。
      item.addEventListener("pointerenter", closeSub);
      focusOnHover(item);
      return [item];
    };
    const items = list.flatMap(build);
    // 隱藏的項目可能讓分隔線相鄰或出現在頭尾，一併拿掉。
    const isSep = (el: HTMLElement) => el.classList.contains("menu-sep");
    const shown: HTMLElement[] = [];
    for (const el of items) {
      if (isSep(el) && (!shown.length || isSep(shown[shown.length - 1]))) continue;
      shown.push(el);
    }
    if (shown.length && isSep(shown[shown.length - 1])) shown.pop();
    hideRepeatedIcons(shown);
    // 子選單（已經放進 menu）留在最後面。
    menu.prepend(...shown);
  };

  root.addEventListener("beforetoggle", (e) => {
    const opening = (e as ToggleEvent).newState === "open";
    button.setAttribute("aria-expanded", String(opening));
    if (!opening) return;
    root.replaceChildren();
    previews = [];
    fill(root, typeof entries === "function" ? entries() : entries);
    // 開啟後才量得到大小，定位好之前先不顯示。
    root.style.visibility = "hidden";
  });
  root.addEventListener("toggle", (e) => {
    if ((e as ToggleEvent).newState !== "open") return;
    position(root, button.getBoundingClientRect(), "below");
    root.style.visibility = "";
    follow(root, button);
    root.querySelector<HTMLElement>(":scope > button")?.focus();
  });
  root.addEventListener("keydown", (e) => {
    if (navigate(root, e)) e.preventDefault();
  });
  return root;
}
