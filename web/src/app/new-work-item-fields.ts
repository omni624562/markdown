/**
 * 建立工作項目對話框裡的其他欄位：指派給、優先順序、反覆項目、區域、標籤，Task 才有的活動與原始估計。
 * - 伺服器的資料還沒讀到時先顯示預設值或上次的選擇，欄位旁寫「讀取中…」；成員、Sprint、區域、類型的欄位一起讀。
 * - 反覆項目、區域記住每個專案上次選的；指派給記住上次是不是指派給自己（「我」或「不指派」）。
 * - 從工作項目的分頁建立（`from`）：同一個專案時，反覆項目、區域先照那個工作項目填。
 * - 這個類型沒有優先順序、活動、原始估計時（流程範本不同）不顯示。
 */
import { favoritePeople, recordAssigned } from "../assign-favorites.ts";
import { type AdoTeamIteration, type AdoTeamMember, desktop } from "../desktop.ts";
import { t } from "../i18n.ts";
import * as storage from "../storage.ts";
import { parseTags } from "../work-item-fields.ts";
import { sprintTeam } from "../work-item-filter.ts";
import { app } from "./context.ts";
import { rememberTags, tagPicker } from "./tag-picker.ts";
import { projectMembers } from "./work-item-mentions.ts";

/** 建立時一起送出的欄位（給 adoWorkItemCreate）。 */
export interface ExtraFields {
  assignToMe: boolean;
  assignedTo: string | null;
  priority: number | null;
  iteration: string | null;
  area: string | null;
  tags: string[];
  activity: string | null;
  originalEstimate: number | null;
}

type TypeFields = { priority: boolean; estimate: boolean; activity: string[] | null };

const ME = "me";
const NOBODY = "";

/** 同一個專案、類型只讀一次（對話框開開關關不用重讀）。 */
const cache = new Map<string, Promise<unknown>>();
function once<T>(key: string, load: () => Promise<T>): Promise<T> {
  let p = cache.get(key) as Promise<T> | undefined;
  if (!p) {
    p = load().catch((e: unknown) => {
      cache.delete(key);
      throw e;
    });
    cache.set(key, p);
  }
  return p;
}

const server = () => app.ado?.account?.url ?? "";

/** 團隊選用的 Sprint：設定裡指定的團隊、自己的團隊、專案的預設團隊（和工作項目篩選的 Sprint 一樣，見 sprintTeam）。 */
function sprints(project: string): Promise<AdoTeamIteration[]> {
  const { adoDefaultProject, adoDefaultTeam } = app.settings.value;
  return once(`${server()}|sprints|${project}|${adoDefaultProject}|${adoDefaultTeam}`, async () => {
    const teams = await desktop!.adoTeams(project);
    const team = sprintTeam(teams, project, { adoDefaultProject, adoDefaultTeam });
    return team ? desktop!.adoTeamIterations(project, team.name) : [];
  });
}
const areas = (project: string) =>
  once(`${server()}|areas|${project}`, () => desktop!.adoWorkItemScope(project).then((s) => s.areas));
const typeFields = (project: string, kind: string) =>
  once<TypeFields>(`${server()}|fields|${project}|${kind}`, () => desktop!.adoWorkItemTypeFields(project, kind));

/** 「Sprint 105」：路徑的最後一段。 */
const leaf = (path: string) => path.split("\\").pop() ?? path;

export function workItemFields(
  project: HTMLSelectElement,
  kind: HTMLSelectElement,
  field: (label: string, control: HTMLElement) => HTMLLabelElement,
  from: { project: string; iteration: string | null; area: string | null } | null = null,
): { element: HTMLElement; values(): ExtraFields; remember(): void; problem(): { message: string; focus: HTMLElement } | null } {
  const box = document.createElement("div");
  box.className = "wi-create-fields";
  const status = document.createElement("small");
  status.className = "wi-create-status";
  const select = () => document.createElement("select");

  const assignee = select();
  const priority = select();
  priority.append(...[1, 2, 3, 4].map((n) => new Option(`P${n}`, String(n))));
  priority.value = "2";
  const iteration = select();
  const area = select();
  const tags = Object.assign(document.createElement("input"), { type: "text", placeholder: t("從清單挑，或輸入新的（逗號隔開）") });
  tagPicker(tags, () => project.value);
  const activity = select();
  const estimate = Object.assign(document.createElement("input"), { type: "number", min: "0", step: "any", placeholder: t("例如 4") });

  const priorityField = field(t("優先順序"), priority);
  const row1 = document.createElement("div");
  row1.className = "wi-create-row";
  row1.append(field(t("指派給"), assignee), priorityField);
  const row2 = document.createElement("div");
  row2.className = "wi-create-row";
  row2.append(field(t("反覆項目"), iteration), field(t("區域"), area));
  const task = document.createElement("div");
  task.className = "wi-create-task";
  const taskRow = document.createElement("div");
  taskRow.className = "wi-create-row";
  const activityField = field(t("活動"), activity);
  const estimateField = field(t("原始估計（小時）"), estimate);
  taskRow.append(activityField, estimateField);
  const taskNote = Object.assign(document.createElement("small"), {
    className: "wi-create-note",
    textContent: t("剩餘工時會填成和原始估計一樣。"),
  });
  task.append(taskRow, taskNote);
  box.append(status, row1, row2, field(t("標籤"), tags), task);

  // 指派給：我、常用、團隊成員、不指派。還沒讀到成員時先有「我」和「不指派」（上次是哪一個就選哪一個）。
  const meName = app.ado?.account?.name ?? "";
  let wanted = storage.load("wi-create-assign") === "0" ? NOBODY : ME;
  assignee.addEventListener("change", () => (wanted = assignee.value));
  const fillAssignee = (members: AdoTeamMember[]) => {
    const fav = favoritePeople(server()).filter((p) => p.name !== meName);
    const others = members.filter((m) => m.name !== meName && !fav.some((p) => p.unique === m.unique));
    const group = (label: string, people: { name: string; unique: string }[]) => {
      const g = document.createElement("optgroup");
      g.label = label;
      g.append(...people.map((p) => new Option(p.name, `u:${p.unique}`)));
      return people.length ? [g] : [];
    };
    assignee.replaceChildren(
      new Option(meName ? t("我（{name}）", { name: meName }) : t("我"), ME),
      ...group(t("常用"), fav),
      ...group(t("團隊成員"), others),
      new Option(t("不指派"), NOBODY),
    );
    assignee.value = [...assignee.options].some((o) => o.value === wanted) ? wanted : ME;
  };
  fillAssignee([]);

  // 反覆項目、區域：先放上次選的（還沒讀到清單時也看得到），讀到之後換成完整的清單。
  // 沒選過是 null；選過「專案預設」是空字串（要記住，不能當成沒選過）。
  const remembered = (what: string, p: string) => storage.load(`wi-create-${what}:${p}`);
  // 從工作項目建立：照它的反覆項目（專案本身就是「專案預設」）、區域。
  const fromIteration = (p: string) =>
    from?.project === p && from.iteration ? (from.iteration === p ? "" : from.iteration) : null;
  const fromArea = (p: string) => (from?.project === p && from.area ? from.area : null);
  const placeholder = (sel: HTMLSelectElement, value: string, label: string) => {
    sel.replaceChildren(new Option(label, value));
    sel.value = value;
  };
  const fillIteration = (p: string, list: AdoTeamIteration[] | null) => {
    const given = fromIteration(p);
    const last = iteration.dataset.project === p ? iteration.value : (given ?? remembered("iteration", p));
    if (!list) return placeholder(iteration, last ?? "", last ? leaf(last) : t("專案預設"));
    const current = list.find((x) => x.current);
    // 那個工作項目的反覆項目不是團隊選用的 Sprint：照樣列出來。
    const all: Pick<AdoTeamIteration, "name" | "path" | "current">[] =
      given && !list.some((x) => x.path === given) ? [...list, { name: leaf(given), path: given, current: false }] : list;
    iteration.replaceChildren(
      new Option(t("專案預設（{project}）", { project: p }), ""),
      ...all.map((x) => new Option(x.current ? t("{name}（目前）", { name: x.name }) : x.name, x.path)),
    );
    const pick = [last, current?.path].find((v) => v === "" || (v != null && all.some((x) => x.path === v)));
    iteration.value = pick ?? "";
    iteration.dataset.project = p;
  };
  const fillArea = (p: string, list: string[] | null) => {
    const given = fromArea(p);
    const last = area.dataset.project === p ? area.value : (given ?? remembered("area", p));
    if (!list) return placeholder(area, last ?? "", last || p);
    if (given && !list.includes(given)) list = [...list, given];
    area.replaceChildren(...list.map((a) => new Option(a, a)));
    area.value = last != null && list.includes(last) ? last : list.includes(p) ? p : (list[0] ?? "");
    area.dataset.project = p;
    // 讓表單知道區域定了（上層工作項目只找這個區域的，見 parent-pick.ts）。
    area.dispatchEvent(new Event("change", { bubbles: true }));
  };

  const showType = (f: TypeFields | null) => {
    priorityField.hidden = f ? !f.priority : false;
    activityField.hidden = !f?.activity;
    estimateField.hidden = !f?.estimate;
    task.hidden = !f || (!f.activity && !f.estimate);
    if (f?.activity) {
      const keep = activity.value;
      activity.replaceChildren(new Option(t("（不填）"), ""), ...f.activity.map((a) => new Option(a, a)));
      activity.value = f.activity.includes(keep) ? keep : "";
    }
  };
  // 類型的欄位還沒讀到時：Task 先照常見的樣子顯示（有活動、原始估計），其他類型先收起來。
  const guessType = (k: string): TypeFields | null => (/^task$/i.test(k) ? { priority: true, estimate: true, activity: [] } : null);

  let loading = 0;
  const busy = (on: boolean) => {
    loading += on ? 1 : -1;
    status.textContent = loading > 0 ? t("讀取中…") : "";
  };
  const track = <T,>(p: Promise<T>, use: (v: T) => void) => {
    busy(true);
    void p
      .then(use)
      .catch(() => {})
      .finally(() => busy(false));
  };

  let shownProject = "";
  const loadProject = () => {
    const p = project.value;
    if (!p || p === shownProject) return;
    shownProject = p;
    fillIteration(p, null);
    fillArea(p, null);
    // 一起送出：成員、Sprint、區域。
    track(projectMembers(p), (m) => project.value === p && fillAssignee(m ?? []));
    track(sprints(p), (list) => project.value === p && fillIteration(p, list));
    track(areas(p), (list) => project.value === p && fillArea(p, list));
  };
  let shownType = "";
  const loadType = () => {
    const p = project.value;
    const k = kind.value;
    if (!p || !k || `${p}|${k}` === shownType) return;
    shownType = `${p}|${k}`;
    showType(guessType(k));
    track(typeFields(p, k), (f) => shownType === `${p}|${k}` && showType(f));
  };
  // 專案、類型的清單是之後才填進去的：填好（或換了）就讀。
  const refresh = () => {
    loadProject();
    loadType();
  };
  project.addEventListener("change", refresh);
  kind.addEventListener("change", refresh);
  new MutationObserver(refresh).observe(project, { childList: true });
  new MutationObserver(refresh).observe(kind, { childList: true });
  showType(null);

  const number = (s: string) => {
    const n = Number(s);
    return s.trim() && Number.isFinite(n) && n >= 0 ? n : null;
  };
  const estimateShown = () => !task.hidden && !estimateField.hidden;
  return {
    element: box,
    problem: () =>
      estimateShown() && (estimate.validity.badInput || (estimate.value.trim() !== "" && number(estimate.value) === null))
        ? { message: t("原始估計要填 0 以上的數字。"), focus: estimate }
        : null,
    values: () => ({
      assignToMe: assignee.value === ME,
      assignedTo: assignee.value.startsWith("u:") ? assignee.value.slice(2) : null,
      priority: priorityField.hidden ? null : Number(priority.value),
      iteration: iteration.value || null,
      area: area.value || null,
      tags: parseTags(tags.value),
      activity: task.hidden || activityField.hidden ? null : activity.value || null,
      originalEstimate: estimateShown() ? number(estimate.value) : null,
    }),
    remember: () => {
      storage.save("wi-create-assign", assignee.value === NOBODY ? "0" : "1");
      // 指派給別人：記進「指派給」的常用名單。
      const chosen = assignee.selectedOptions[0];
      if (chosen?.value.startsWith("u:")) recordAssigned(server(), { name: chosen.text, unique: chosen.value.slice(2) });
      const p = project.value;
      rememberTags(p, parseTags(tags.value));
      if (iteration.dataset.project === p) storage.save(`wi-create-iteration:${p}`, iteration.value);
      if (area.dataset.project === p) storage.save(`wi-create-area:${p}`, area.value);
    },
  };
}
