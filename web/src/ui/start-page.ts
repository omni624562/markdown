/**
 * 起始頁：空白文件時顯示在編輯區（或預覽區）中間。左欄「開始」「連線」，右欄專案與最近開啟的檔案，
 * 下方一排小提示。直接打字就開始寫，起始頁跟著消失（呼叫端在文件有內容時藏起來）。
 */
import { t } from "../i18n.ts";
import type { Project } from "../desktop.ts";
import { cometBadge } from "./comet-badge.ts";
import { projectLabel, recentLabel } from "../start-page.ts";
import { icon } from "./icons.ts";

export interface StartAction {
  icon: string;
  label: string;
  /** 快速鍵（`formatKeys` 之後的文字），顯示在右邊。 */
  keys?: string;
  primary?: boolean;
  run(): void;
}

export interface StartPageOptions {
  /** 標題下的一句話：怎麼開始寫。 */
  hint: string;
  /** 「開始」：新增、開啟檔案、開啟資料夾、從範本新增… */
  actions: StartAction[];
  /** 「連線」：還沒連線的 Azure DevOps、GitHub（沒有就不顯示這一段）。 */
  connect: StartAction[];
  /** 下方的小提示：快速鍵與說明，點了就執行。 */
  /** `keyboard`：只對有鍵盤、滑鼠的裝置有用（快速鍵一覽、拖檔案），只用觸控時不顯示。 */
  tips: { keys?: string; label: string; run?(): void; keyboard?: boolean }[];
  /** 「3 分鐘認識 oMarker」。 */
  tour?(): void;
  /** 「開始使用」清單（放在最上面；不顯示時是 null）。 */
  checklist?: HTMLElement | null;
}

export interface StartRecent {
  /** 最近開啟的專案（自訂的名稱與顏色），最近開啟的在前。 */
  projects: Pick<Project, "path" | "label" | "color" | "comet">[];
  files: string[];
  /** 完整路徑的顯示方式（滑鼠提示）。 */
  display(path: string): string;
  openProject(path: string): void;
  openFile(path: string): void;
  /** 「全部專案…」。 */
  allProjects(): void;
}

const button = (className: string, ...children: (Node | string)[]): HTMLButtonElement => {
  const b = document.createElement("button");
  b.type = "button";
  b.className = className;
  b.append(...children);
  return b;
};

const kbd = (keys: string): HTMLElement => Object.assign(document.createElement("kbd"), { textContent: keys });

const heading = (text: string): HTMLElement => Object.assign(document.createElement("h3"), { textContent: text });

function actionButton(a: StartAction): HTMLButtonElement {
  const label = Object.assign(document.createElement("span"), { textContent: a.label });
  const b = button(a.primary ? "start-action primary" : "start-action", icon(a.icon), label, ...(a.keys ? [kbd(a.keys)] : []));
  b.addEventListener("click", () => a.run());
  return b;
}

/**
 * 起始頁開著時，在（空白的）編輯區按 Tab：焦點移到起始頁的第一個按鈕，不是在文件裡打一個 Tab 字元
 * （那樣起始頁會消失，還多出一份「未命名」的修改）。只用鍵盤的人才走得到起始頁的按鈕。
 */
let tabHooked = false;
function hookTab(): void {
  if (tabHooked) return;
  tabHooked = true;
  document.addEventListener(
    "keydown",
    (e) => {
      if (e.key !== "Tab" || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey || e.isComposing) return;
      const editor = e.target instanceof Element ? e.target.closest(".cm-editor") : null;
      if (!editor) return;
      // 剛打了字、起始頁還沒收起來的那一瞬間：文件已經有內容，Tab 照常縮排。
      if (!editor.querySelector(".cm-placeholder") && editor.querySelector(".cm-content")?.textContent) return;
      const first = document.querySelector<HTMLElement>(".empty-state:not([hidden]) .start-page button:not([disabled])");
      if (!first?.getClientRects().length) return;
      e.preventDefault();
      e.stopPropagation();
      first.focus();
    },
    true,
  );
}

/** 建立起始頁（最近開啟的清單之後用 `fillStartRecent` 補上，桌面版要先讀）。 */
export function buildStartPage(o: StartPageOptions): HTMLElement {
  hookTab();
  const page = document.createElement("div");
  page.className = "start-page";

  const head = document.createElement("header");
  head.className = "start-head";
  const logo = document.createElement("img");
  logo.src = "favicon.svg";
  logo.alt = "";
  const title = document.createElement("div");
  const h = Object.assign(document.createElement("h2"), { textContent: "oMarker" });
  const p = Object.assign(document.createElement("p"), { textContent: o.hint });
  title.append(h, p);
  head.append(logo, title);

  const start = document.createElement("section");
  start.className = "start-main";
  start.append(heading(t("開始")), ...o.actions.map(actionButton));
  if (o.connect.length) start.append(heading(t("連線")), ...o.connect.map(actionButton));

  const recent = document.createElement("section");
  recent.className = "start-recent";
  recent.hidden = true;

  // 右欄：「指派給我的工作項目」（連上 Azure DevOps 時，`fillStartWork`）在上，專案與最近開啟的檔案在下。
  const side = document.createElement("div");
  side.className = "start-side";
  side.append(recent);

  const cols = document.createElement("div");
  cols.className = "start-cols";
  cols.append(start, side);

  const tips = document.createElement("footer");
  tips.className = "start-tips";
  for (const tip of o.tips) {
    const children = [...(tip.keys ? [kbd(tip.keys)] : []), tip.label];
    const run = tip.run;
    if (run) {
      const b = button("start-tip", ...children);
      b.addEventListener("click", () => run());
      tips.append(b);
    } else {
      const span = Object.assign(document.createElement("span"), { className: "start-tip" });
      span.append(...children);
      tips.append(span);
    }
    if (tip.keyboard) tips.lastElementChild!.classList.add("keyboard-only");
  }
  if (o.tour) {
    const tour = button("start-tour", icon("book-open-text"), t("3 分鐘認識 oMarker"));
    tour.addEventListener("click", () => o.tour!());
    tips.append(tour);
  }

  page.append(head, ...(o.checklist ? [o.checklist] : []), cols, tips);
  return page;
}

/** 專案的顏色點（沒有設定顏色時是空心圓）。 */
function projectDot(color: string | null): HTMLElement {
  const dot = Object.assign(document.createElement("span"), { className: "project-dot" });
  if (color) dot.dataset.color = color;
  return dot;
}

/**
 * 補上右欄「專案」「最近開啟的檔案」：名稱加上所在位置的最後兩層，完整路徑在滑鼠提示裡。
 * 專案用自訂的名稱與顏色（和切換專案、專案總覽一樣），下面是「全部專案…」。
 */
export function fillStartRecent(page: HTMLElement, r: StartRecent): void {
  const box = page.querySelector<HTMLElement>(".start-recent");
  if (!box) return;
  const row = (mark: Element, { name, where }: { name: string; where: string }, path: string, open: () => void, comet = false) => {
    const b = button(
      "start-recent-item",
      mark,
      Object.assign(document.createElement("span"), { className: "start-recent-name", textContent: name }),
      ...(comet ? [cometBadge()] : []),
      Object.assign(document.createElement("span"), { className: "start-recent-where", textContent: where }),
    );
    b.title = r.display(path);
    b.addEventListener("click", open);
    return b;
  };
  const parts: HTMLElement[] = [];
  if (r.projects.length) {
    const all = button("start-recent-more", icon("layout-dashboard"), t("全部專案…"));
    all.addEventListener("click", () => r.allProjects());
    parts.push(
      heading(t("專案")),
      ...r.projects.map((p) => row(projectDot(p.color), projectLabel(p.path, p.label), p.path, () => r.openProject(p.path), p.comet)),
      all,
    );
  }
  if (r.files.length) {
    parts.push(heading(t("最近開啟的檔案")), ...r.files.map((p) => row(icon("file-text"), recentLabel(p), p, () => r.openFile(p))));
  }
  box.replaceChildren(...parts);
  box.hidden = !parts.length;
  syncSide(page);
}

/** 右欄有東西（工作項目或最近開啟的）時才分成兩欄。 */
function syncSide(page: HTMLElement): void {
  const side = page.querySelector<HTMLElement>(".start-side");
  const has = !!side && [...side.children].some((el) => !(el as HTMLElement).hidden);
  page.classList.toggle("has-recent", has);
}

/** 起始頁的「指派給我的工作項目」：`items` 是 null 時還在讀，顯示「讀取中…」。 */
export interface StartWork {
  items: { id: number; title: string; state: string; kind: string }[] | null;
  /** 讀不到時的原因。 */
  error?: string;
  open(id: number): void;
  /** 「全部工作項目」：打開工作項目面板。 */
  all(): void;
  /** 「今天」總覽：到期、有更新、提到我、Wiki 最近的修改一起看。 */
  today?(): void;
  /** Sprint 進度。 */
  sprint?(): void;
}

/** 起始頁最多列幾個工作項目（其餘按「全部工作項目」看）。 */
export const START_WORK_LIMIT = 6;

/** 補上（或更新）右欄最上面的「指派給我的工作項目」；連上 Azure DevOps 時才呼叫。 */
export function fillStartWork(page: HTMLElement, w: StartWork): void {
  const side = page.querySelector<HTMLElement>(".start-side");
  if (!side) return;
  let box = side.querySelector<HTMLElement>(".start-work");
  if (!box) {
    box = document.createElement("section");
    box.className = "start-work";
    side.prepend(box);
  }
  const rows: Node[] = [heading(t("指派給我的工作項目"))];
  if (w.today) {
    const today = button("start-action start-work-today", icon("sun"), t("今天：到期、有更新、提到我"));
    today.addEventListener("click", () => w.today!());
    rows.push(today);
  }
  if (w.sprint) {
    const sprint = button("start-action start-work-sprint", icon("gauge"), t("Sprint 進度：完成了多少、還剩哪些"));
    sprint.addEventListener("click", () => w.sprint!());
    rows.push(sprint);
  }
  const note = (text: string) => Object.assign(document.createElement("p"), { className: "start-work-note", textContent: text });
  if (w.items === null) rows.push(note(t("讀取中…")));
  else if (w.error) rows.push(note(t("讀不到指派給你的工作項目：{error}", { error: w.error })));
  else if (!w.items.length) rows.push(note(t("目前沒有指派給你、還沒結束的工作項目")));
  else
    for (const it of w.items.slice(0, START_WORK_LIMIT)) {
      const id = Object.assign(document.createElement("span"), { className: "start-work-id", textContent: `${it.id}` });
      const name = Object.assign(document.createElement("span"), { className: "start-work-title", textContent: it.title });
      const state = Object.assign(document.createElement("small"), { className: "start-work-state", textContent: it.state });
      const b = button("start-action start-work-item", icon("square-kanban"), id, name, state);
      b.title = t("{kind} {id}：{title}（{state}）", { kind: it.kind, id: it.id, title: it.title, state: it.state });
      b.addEventListener("click", () => w.open(it.id));
      rows.push(b);
    }
  const all = button("start-action start-work-all", icon("list"), t("全部工作項目"));
  all.addEventListener("click", () => w.all());
  rows.push(all);
  box.replaceChildren(...rows);
  syncSide(page);
}
