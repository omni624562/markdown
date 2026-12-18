/**
 * 建立工作項目的欄位與送出（草稿分頁用，見 work-item-draft.ts）：
 * 專案、類型、標題、內容（Markdown，送出時轉成 HTML；打 @ 選同事）、指派給、優先順序、反覆項目、區域、標籤、
 * Task 的活動與原始估計（見 new-work-item-fields.ts）、上層項目（可以挑選，見 parent-pick.ts）。
 * 正在看工作項目時，專案、反覆項目、區域照那個工作項目填。
 */
import { render as renderMarkdown } from "../../pkg/md_wasm.js";
import { type AdoWorkItem, desktop } from "../desktop.ts";
import { t } from "../i18n.ts";
import { applyMentions } from "../mentions.ts";
import * as storage from "../storage.ts";
import { app } from "./context.ts";
import { forgetListCopies } from "./offline-copies.ts";
import { type ExtraFields, workItemFields } from "./new-work-item-fields.ts";
import { parentField } from "./parent-pick.ts";
import { viewedWorkItem } from "./viewed-work-item.ts";
import { workItemsPanel } from "./work-items-panel.ts";
import { mentionPicker } from "./work-item-mentions.ts";
import { hashPicker } from "./work-item-hash.ts";
import { type TextField, mdField } from "./md-field.ts";
import { type WorkItemLink, applyWorkItemLinks, stripHeadingAnchors } from "../md-edit.ts";

/** 專案與類型的清單（同一個伺服器只讀一次；讀失敗下次再讀）。 */
let filters: { server: string; list: Promise<{ projects: string[]; kinds: string[] }> } | null = null;
function projectsAndKinds(): Promise<{ projects: string[]; kinds: string[] }> {
  const server = app.ado?.account?.url ?? "";
  if (filters?.server !== server) {
    const list = desktop!.adoWorkItemFilters();
    filters = { server, list };
    list.catch(() => {
      if (filters?.list === list) filters = null;
    });
  }
  return filters.list;
}

/** 一個欄位：上面是名稱，下面是輸入框。 */
export function formField(label: string, control: HTMLElement): HTMLLabelElement {
  const l = document.createElement("label");
  l.className = "pdf-field";
  l.append(Object.assign(document.createElement("span"), { textContent: label }), control);
  return l;
}

export interface WorkItemForm {
  /** 正在看的工作項目（專案、反覆項目、區域照它填）。 */
  from: ReturnType<typeof viewedWorkItem>;
  project: HTMLSelectElement;
  kind: HTMLSelectElement;
  /** 專案與類型那一列。 */
  row: HTMLElement;
  title: HTMLInputElement;
  /** 內容（Markdown）。 */
  body: TextField;
  /** 指派給、優先順序、反覆項目、區域、標籤、活動、原始估計。 */
  fields: HTMLElement;
  /** 上層工作項目。 */
  parent: HTMLElement;
  /** 內容裡打 # 連到的工作項目。 */
  links(): WorkItemLink[];
  error: HTMLParagraphElement;
  /** 檢查欄位並建立；有問題時顯示在 `error`、回傳 null。 */
  create(): Promise<AdoWorkItem | null>;
}

/**
 * 做好建立工作項目的欄位（還沒放進畫面）。`ok` 是「建立」按鈕：專案還不知道時變灰，建立中顯示「建立中…」。
 * `field` 把名稱和輸入框包成一個欄位（草稿分頁用小標籤，見 work-item-draft.ts）。
 */
export function workItemForm(
  draft: { title?: string; description?: string },
  ok: HTMLButtonElement,
  field: (label: string, control: HTMLElement) => HTMLLabelElement = formField,
): WorkItemForm {
  const from = viewedWorkItem();
  const project = document.createElement("select");
  const kind = document.createElement("select");
  const row = document.createElement("div");
  row.className = "wi-create-row";
  row.append(field(t("專案"), project), field(t("類型"), kind));
  const title = document.createElement("input");
  title.type = "text";
  title.value = draft.title ?? "";
  title.maxLength = 255;
  const body = mdField({ value: draft.description ?? "", placeholder: t("可以用 Markdown，打 @ 提到同事；送出時會轉成格式化的內容") });
  const parentInput = document.createElement("input");
  parentInput.type = "text";
  parentInput.inputMode = "numeric";
  parentInput.placeholder = t("編號，或按「挑選…」找（可以不填）");
  const extra = workItemFields(project, kind, field, from);
  // 內容打 @ 選同事（和留言一樣）：送出時換成 Azure DevOps 的 @，對方會收到通知。
  const people = mentionPicker(body, () => project.value);
  // 打 # 連結工作項目：送出時換成工作項目連結。
  const hashes = hashPicker(body, () => project.value);
  const error = document.createElement("p");
  error.className = "wi-create-error";
  error.hidden = true;
  // 上層要在同一個專案、同一個區域：換了專案或區域時，「設成正在看的」與選到的上層跟著檢查一次。
  const parentPart = parentField(parentInput, () => ({ project: project.value, area: extra.values().area }));
  for (const sel of [project, extra.element]) sel.addEventListener("change", () => parentPart.refresh());

  // 專案與類型：正在看的工作項目的專案優先，再來是設定的預設專案、上次選的、篩選列選的專案（和設定 COMET 一樣）。
  const fill = (sel: HTMLSelectElement, values: string[], preferred: (string | null | undefined)[]) => {
    sel.replaceChildren(...values.map((v) => new Option(v, v)));
    const pick = preferred.find((p) => p && values.includes(p));
    if (pick) sel.value = pick;
  };
    const wantProject = [from?.project, app.settings.value.adoDefaultProject, storage.load("wi-create-project"), app.workItemFilter.projects[0]];
  const wantKind = [storage.load("wi-create-kind"), "Task", "User Story"];
  // 清單要讀每個專案的類型（專案多時要好幾秒）：先放要選的那一個，反覆項目、區域、成員馬上開始讀，不用等清單。
  const firstProject = wantProject.find((p) => p);
  if (firstProject) fill(project, [firstProject], [firstProject]);
  fill(kind, [wantKind.find((k) => k) ?? "Task"], wantKind);
  // 已經有專案（類型沒選過時是 Task，每種流程範本都有）就可以直接建立，不用等清單確認。
  ok.disabled = !firstProject;
  const okText = ok.textContent;
  void projectsAndKinds()
    .then(({ projects, kinds }) => {
      fill(project, projects, [project.value, ...wantProject]);
      fill(kind, kinds, [kind.value, ...wantKind]);
      ok.disabled = false;
    })
    .catch((e) => {
      error.hidden = false;
      error.textContent = e instanceof Error ? e.message : String(e);
    });

  const fail = (message: string, focus?: HTMLElement) => {
    error.hidden = false;
    error.textContent = message;
    focus?.focus();
    return null;
  };
  const create = async (): Promise<AdoWorkItem | null> => {
    const name = title.value.trim();
    const parentId = parentInput.value.trim().replace(/^#/, "");
    if (!name) return fail(t("請輸入標題。"), title);
    if (parentId && !/^\d+$/.test(parentId)) return fail(t("上層工作項目要填編號（數字）。"), parentInput);
    const problem = extra.problem();
    if (problem) return fail(problem.message, problem.focus);
    error.hidden = true;
    ok.disabled = true;
    ok.textContent = t("建立中…");
    const markdown = body.value.trim();
    const values: ExtraFields = extra.values();
    try {
      const w = await desktop!.adoWorkItemCreate({
        project: project.value,
        kind: kind.value,
        title: name,
        description: markdown ? applyWorkItemLinks(applyMentions(stripHeadingAnchors(renderMarkdown(markdown, { kind: "markdown" }).html), people.mentions()), hashes.links()) : null,
        ...values,
        parent: parentId ? Number(parentId) : null,
      });
      storage.save("wi-create-project", project.value);
      storage.save("wi-create-kind", kind.value);
      extra.remember();
      forgetListCopies("wi-");
      void workItemsPanel?.refresh(true);
      return w;
    } catch (err) {
      ok.disabled = false;
      ok.textContent = okText;
      return fail(err instanceof Error ? err.message : String(err));
    }
  };
  return { from, project, kind, row, title, body, fields: extra.element, parent: parentPart.element, links: hashes.links, error, create };
}
