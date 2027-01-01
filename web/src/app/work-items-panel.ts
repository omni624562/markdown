/**
 * 側邊欄的 Azure DevOps 面板：工作項目、Wiki，以及釘在上方的捷徑。
 */
import { dueLabel, dueMark } from "../due-reminders.ts";
import { leaves, progressOf } from "../work-item-progress.ts";
import { progressBar, progressByHours, progressNumbers, progressTooltip, setProgressByHours } from "../ui/progress-bar.ts";
import { workItemLink } from "../ado-text.ts";
import { setBounded } from "../bounded.ts";
import { type AdoTeamIteration, type AdoWorkItem, desktop, type AdoWorkItemFilter, type AdoWiki } from "../desktop.ts";
import { t } from "../i18n.ts";
import * as storage from "../storage.ts";
import { icon } from "../ui/icons.ts";
import { type IssueSummary, type IssueGroup, type IssueTreeNode, shortDate, IssuesPanel } from "../ui/issues-panel.ts";
import { MultiSelect } from "../ui/multi-select.ts";
import { toast, announce } from "../ui/toast.ts";
import { WikiPanel } from "../ui/wiki-panel.ts";
import { SHORTCUT_DRAG_TYPE, type Shortcut, type ViewShortcut, badgeText, wideMark, fileInitial, type ViewSettings, isViewShortcut, parseShortcuts, migratePinned, isFileShortcut, isItemShortcut, isWikiShortcut, isWorkItemShortcut, placeShortcut, shortcutLimit, sameShortcut, shortcutInitial, shortcutHue, parseDraggedShortcut } from "../wiki-shortcuts.ts";
import { kindKey } from "../work-item-colors.ts";
import { pageName, wikiPageLink, wikiPageUrl, flattenPages, pageFromGitPath } from "../wiki-text.ts";
import { areaGroups, areaTrees, kindCounts, parentTree, type TreeNode } from "../workitem-groups.ts";
import {
  DEFAULT_WORK_ITEM_FILTER,
  fromStateChoice,
  type KindStates,
  sprintOptions,
  type SprintItem,
  SPRINT_PAST,
  sprintTeam,
  stateChoice,
  stateLabel,
  type StateOption,
  stateOptions,
  statesFor,
  storedWorkItemFilter,
  workItemFilterKey,
} from "../work-item-filter.ts";
import { markOf } from "../workitem-seen.ts";
import { peekWorkItem } from "./ado-links.ts";
import { keep, recall, strings } from "./last-known.ts";
import { pingAdo } from "./ado-status.ts";
import { forgetListCopies, keepFreshness, withOfflineCopy } from "./offline-copies.ts";
import { collapsedWikis, selectedWikis } from "./favorite-lists.ts";
import { app } from "./context.ts";
import { findItemTab, moveTab } from "./item-tabs.ts";
import { openWikiRecent } from "./wiki-history.ts";
import { openWikiBacklinks } from "./wiki-backlinks.ts";
import { downloadWikiPage, WIKI_PAGE_DRAG_TYPE } from "./wiki-download.ts";
import { moveWikiPage } from "./wiki-move.ts";
import { bulkEditWorkItems } from "./work-item-bulk.ts";
import { manageMembers } from "./work-item-members.ts";
import { initWorkItemViews, openViewShortcut, viewDragging, viewShortcutShown } from "./work-item-views.ts";
import { workItemEmptyHint } from "./work-item-empty-hint.ts";
import { markTitleViews, renderTitlePins } from "./title-pins.ts";
import { initShortcutNames } from "./shortcut-names.ts";
import { drawFileShortcut, fileShortcut, fileShortcutShown, initFileShortcuts, openFileShortcut, syncFileShortcuts } from "./file-shortcuts.ts";
import { basename } from "../paths.ts";
import { initFilterCollapse } from "./filter-collapse.ts";
import { commands } from "./commands.ts";
import { createWikiPage } from "./ado-files.ts";
import { groupItems, showWorkItem } from "./work-item-actions.ts";
import { issueView, showWikiPage } from "./wiki-edit.ts";
import { markSprintTab, renderSprintTab } from "./sprint-tab.ts";
import { notificationsAccountChanged } from "./notifications.ts";
import { checkPinnedWorkItems } from "./pin-cleanup.ts";
import { noteWorkItems, pollWorkItems, renderWorkItemMarks, workItemSeen } from "./work-item-updates.ts";
import { panelAvailable, panelUnavailable, showPanel, wikiPlacedRight } from "./workspace-ui.ts";
import { reportError } from "./git-actions.ts";


// 舊版記住的 Azure DevOps 已儲存查詢（已經拿掉這個功能）。
storage.remove("workitem-query");

/**
 * 工作項目的篩選，一直顯示在面板上方：專案一整列（右邊的 × 一次清掉所有條件），下面是人與區域、類型與狀態，
 * 最後是搜尋框。
 * 選項第一次列出工作項目時才讀取；區域只在選了專案後出現，人名是團隊成員的建議（也可以自己輸入）。
 */
function workItemFilterBar(): { filters: HTMLElement; placeSearch(input: HTMLInputElement): void } {
  const bar = document.createElement("div");
  bar.className = "workitems-filters";
  bar.id = "workitem-filters";
  // 有設定條件時，專案右邊多一個「×」，一次清掉（只有這一個清除按鈕）。
  const clear = document.createElement("button");
  clear.type = "button";
  clear.className = "workitems-filter-clear";
  const clearLabel = t("清除全部篩選條件（回到「指派給我、進行中」）");
  clear.title = clearLabel;
  clear.setAttribute("aria-label", clearLabel);
  clear.append(icon("x"));
  clear.addEventListener("click", () => resetAll());
  const searchBox = document.createElement("div");
  searchBox.className = "workitems-search-box";
  // 左邊的放大鏡：一眼看出這是搜尋框，不是另一個下拉選單。
  searchBox.append(icon("search"));
  /** 依目前的條件：和預設不同的條件用強調色、有條件時才有清除按鈕。 */
  const renderState = () => {
    const set = [
      !(f.role === "assigned" && f.person === "@me"),
      f.state !== "open" || f.states.length > 0,
      f.kinds.length > 0,
      f.projects.length > 0,
      f.areas.length > 0,
      // Sprint 的預設是本週的 Sprint：選的不是那一個才算改過。
      !(f.iterations.length === (sprintCurrent ? 1 : 0) && (!sprintCurrent || f.iterations[0] === sprintCurrent)),
    ];
    // 和預設不一樣的條件，按鈕用強調色。
    [person, state, kind, project, area, sprint].forEach((m, i) => m.el.classList.toggle("chosen", set[i]));
    clear.hidden = !set.some(Boolean);
  };
  const changed = () => {
    storage.save("workitem-filter", storedWorkItemFilter(app.workItemFilter));
    renderState();
    markBarShortcuts();
    void workItemsPanel?.refresh();
  };
  const pairs = (values: string[]): [string, string][] => values.map((v) => [v, v]);
  /** 「人」的選單裡，「我的成員」平常列出幾位（另外加「全部成員」那一項）。 */
  const MEMBERS_SHOWN = 6;

  // 人：指派給我、我建立的、所有人、「我的成員」（設定裡常看的幾個人，全部或其中一位），或指定某個人（輸入名字）。
  const f = app.workItemFilter;
  const members = () => app.settings.value.adoMembers;
  const isMember = (name: string) => members().some((m) => m === name);
  /** 目前的條件在選單裡是哪一項。 */
  const personChoice = () =>
    f.people.length
      ? "members"
      : f.person === "@me"
        ? `${f.role}:@me`
        : !f.person
          ? "any"
          : f.role === "assigned" && isMember(f.person)
            ? `member:${f.person}`
            : `${f.role}:`;
  const personValue = personChoice();
  const name = document.createElement("input");
  name.type = "search";
  name.className = "workitems-person";
  name.value = f.person === "@me" ? "" : f.person;
  name.placeholder = t("輸入名字（部分即可）");
  name.setAttribute("aria-label", t("名字"));
  name.setAttribute("list", "workitem-people");
  name.hidden = !/^(assigned|created):$/.test(personValue);
  const people = document.createElement("datalist");
  people.id = "workitem-people";
  let timer = 0;
  name.addEventListener("input", () => {
    clearTimeout(timer);
    timer = window.setTimeout(() => {
      if (f.person === name.value.trim()) return;
      f.person = name.value.trim();
      changed();
    }, 500);
  });
  // 整排篩選用同一種下拉選單：人是單選（點了就套用），其他可以複選（選單關上時套用），
  // 都不勾或全部勾都等於不限。
  /** 打開「我的成員」的名單；關上後名單變了就照新的名單篩選。 */
  const openMembers = () =>
    void manageMembers([...people.options].map((o) => o.value), (from, to) => {
      // 正在看的那一位改了名字：條件跟著改，重新查一次。
      if (!f.people.length && f.person === from) {
        f.person = to;
        renamed = true;
      }
    }).then(() => syncMembers());
  const person = new MultiSelect({
    label: t("人"),
    all: t("所有人"),
    single: true,
    // 按鈕上寫清楚是整組成員（選單裡那一項叫「全部成員」）。
    summary: ([v]) => (v === "members" ? t("我的成員（{n} 人）", { n: members().length }) : v?.startsWith("member:") ? v.slice(7) : null),
    rich: (v) => {
      // 「我的成員」這一組上面有組名，增修刪的入口是組名右邊的按鈕（人再多也在同一個地方）；還沒有名單時是一個選項。
      if (v === "members") return { name: t("全部成員"), aside: t("{n} 人", { n: members().length }), group: t("我的成員") };
      if (v.startsWith("member:")) return { name: v.slice(7), group: t("我的成員") };
      if (v === "assigned:" || v === "created:") return { name: v === "assigned:" ? t("指派給…") : t("建立者是…"), group: t("其他人") };
      if (v === "manage") return { name: t("建立我的成員…"), group: t("我的成員") };
      return null;
    },
    // 成員多的時候只列前幾位（選著的一定列出），其餘按「顯示其他 N 位」展開；打字找時全部都找。
    fold: { group: t("我的成員"), keep: MEMBERS_SHOWN + 1, count: false, more: (n) => t("顯示其他 {n} 位", { n }) },
    groupAction: (g) => (g === t("我的成員") && members().length ? { label: t("新增、修改、移除成員…"), icon: "pencil", run: openMembers } : null),
    onChange: ([v]) => {
      clearTimeout(timer);
      if (v === "manage") {
        // 不是條件：選單回到原本那一項，打開名單的對話框。
        person.value = [personChoice()];
        openMembers();
        return;
      }
      name.hidden = !/^(assigned|created):$/.test(v);
      if (v === "members") Object.assign(f, { role: "assigned", person: "", people: [...members()] });
      else if (v.startsWith("member:")) Object.assign(f, { role: "assigned", person: v.slice(7), people: [] });
      else {
        const [role, who] = v === "any" ? ["assigned", ""] : v.split(":");
        Object.assign(f, { role, person: who === "@me" ? "@me" : name.hidden ? "" : name.value.trim(), people: [] });
      }
      if (!name.hidden) name.focus();
      changed();
    },
  });
  const personOptions = () =>
    person.setOptions([
      ["assigned:@me", t("指派給我")],
      ["created:@me", t("我建立的")],
      ["any", t("所有人")],
      ...(members().length ? ([["members", t("全部成員")]] as [string, string][]) : []),
      ...members().map((m): [string, string] => [`member:${m}`, m]),
      ...(members().length ? [] : ([["manage", t("建立我的成員…")]] as [string, string][])),
      ["assigned:", t("指派給…")],
      ["created:", t("建立者是…")],
    ]);
  personOptions();
  person.value = [personValue];
  /** 名單改了：選單跟著換；正在看「全部成員」時照新的名單重新篩選（名單清空就回到所有人）。 */
  let renamed = false;
  const syncMembers = () => {
    personOptions();
    const list = members();
    if (f.people.length && f.people.join("\n") !== list.join("\n")) {
      f.people = [...list];
      person.value = [personChoice()];
      changed();
    } else {
      // 正在看的那一位被移出名單：變成「指派給…」，名字留在輸入框裡。
      const choice = personChoice();
      person.value = [choice];
      name.hidden = !/^(assigned|created):$/.test(choice);
      if (!name.hidden) name.value = f.person;
      if (renamed) changed();
      else renderState();
      renamed = false;
    }
  };
  app.settings.subscribe((_, keys) => {
    if (keys.includes("adoMembers")) syncMembers();
  });
  // 狀態：選的專案、類型實際用得到的狀態（New、Active、Resolved…）；勾了所有還沒結束的就是「進行中」（見 work-item-filter.ts）。
  let states: StateOption[] = [];
  /** 各專案、類型的狀態：篩選選項讀到的（前 20 個專案），與選了的專案另外讀到的。 */
  let stateSets: KindStates[] = [];
  const projectStateSets = new Map<string, KindStates[]>();
  const state = new MultiSelect({
    label: t("狀態"),
    all: t("全部狀態"),
    summary: () => stateLabel(f),
    onChange: (v) => {
      Object.assign(f, fromStateChoice(v, states));
      // 按鈕上的文字跟著條件（例如勾回所有還沒結束的，顯示「進行中」）。
      state.value = stateChoice(f, states);
      changed();
    },
  });
  const setStates = (list: StateOption[]) => {
    states = list;
    state.setOptions(stateOptions(states));
    state.value = stateChoice(f, states);
  };
  setStates([]);
  /** 依目前選的專案、類型重新列狀態。 */
  const refreshStates = () => {
    const extra = [...projectStateSets.values()].flat().filter((s) => !stateSets.some((o) => o.project === s.project && o.kind === s.kind));
    setStates(statesFor([...stateSets, ...extra], f.projects, f.kinds));
  };
  const kind = new MultiSelect({
    label: t("類型"),
    all: t("所有類型"),
    onChange: (v) => {
      f.kinds = v;
      refreshStates();
      changed();
    },
  });
  const area = new MultiSelect({
    label: t("區域"),
    all: t("所有區域"),
    onChange: (v) => {
      f.areas = v;
      changed();
    },
  });
  area.el.classList.add("workitems-area");
  // Sprint：只選一個專案時出現（專案下面一整列：名字常常比較長）。預設是那個專案預設團隊目前的 Sprint
  // （和 Azure DevOps 的 Sprint 頁面一樣由伺服器判斷），每次打開都回到本週：選了別的只在這次有效，不存起來。
  /** 這次打開之後手動改過 Sprint（改過就不再自動換成本週的）；換專案時重來。 */
  let sprintTouched = false;
  /** 本週的 Sprint 路徑（讀到之前、或團隊沒有設定日期時是 null）。 */
  let sprintCurrent: string | null = null;
  let sprintLoading = false;
  /** 選單裡的樣子：分組、本週、日期（見 sprintOptions）。 */
  let sprintItems = new Map<string, SprintItem>();
  const sprint = new MultiSelect({
    label: t("Sprint"),
    all: t("所有 Sprint"),
    rich: (v) => sprintItems.get(v) ?? null,
    // 已結束的平常只列最近 3 個。
    fold: { group: SPRINT_PAST(), keep: 3 },
    summary: () => (sprintLoading ? t("Sprint 讀取中…") : null),
    onChange: (v) => {
      sprintTouched = true;
      f.iterations = v;
      changed();
    },
  });
  sprint.el.classList.add("workitems-sprint", "workitems-wide");
  /** 同一個專案的 Sprint 只讀一次（挑團隊 → 團隊的 Sprint；見 sprintTeam）。 */
  const sprintLists = new Map<string, Promise<{ team: string | null; list: AdoTeamIteration[] }>>();
  const sprintsOf = (p: string) => {
    let list = sprintLists.get(p);
    if (!list) {
      list = desktop!.adoTeams(p).then(async (teams) => {
        const team = sprintTeam(teams, p, app.settings.value);
        return { team: team?.name ?? null, list: team ? await desktop!.adoTeamIterations(p, team.id) : [] };
      });
      sprintLists.set(p, list);
      list.catch(() => sprintLists.delete(p));
    }
    return list;
  };
  // 設定裡改了預設專案或團隊：Sprint 改依新的團隊重讀。
  app.settings.subscribe((_, changed) => {
    if (!changed.includes("adoDefaultProject") && !changed.includes("adoDefaultTeam")) return;
    sprintLists.clear();
    if (loaded) {
      sprintTouched = false;
      loadSprints();
    }
  });
  const loadSprints = () => {
    const only = f.projects.length === 1 ? f.projects[0] : null;
    sprint.hidden = !only;
    sprintCurrent = null;
    if (!only || !desktop) {
      // 沒選或選了好幾個專案：Sprint 是各專案自己定義的，不篩選。
      f.iterations = [];
      sprint.value = [];
      return;
    }
    const show = ({ team, list }: { team: string | null; list: AdoTeamIteration[] }) => {
        const { options, current, items } = sprintOptions(list, only);
        sprintItems = items;
        sprintLoading = false;
        sprint.setCaption(team ? t("{team} 的 Sprint", { team }) : "");
        sprintCurrent = current;
        sprint.setOptions(options);
        if (!sprintTouched) {
          const next = current ? [current] : [];
          const same = next.join("\n") === f.iterations.join("\n");
          f.iterations = next;
          sprint.value = next;
          if (!same) changed();
          else renderState();
        } else {
          sprint.value = f.iterations;
          renderState();
        }
    };
    // 上次讀到的先用（選單馬上有選項、目前的 Sprint 馬上套用），讀到新的、有變才換。
    const key = `sprints:${only}:${app.settings.value.adoDefaultTeam ?? ""}`;
    const old = recall<{ team: string | null; list: AdoTeamIteration[] }>(
      key,
      (v) => (v.team === null || typeof v.team === "string") && Array.isArray(v.list) && v.list.every((s) => s && strings([s.id, s.name, s.path]) && typeof s.current === "boolean"),
    );
    if (old) show(old);
    else {
      sprintLoading = true;
      sprint.setOptions([]);
      sprint.setCaption("");
    }
    void sprintsOf(only)
      .then((fresh) => {
        if (f.projects.length !== 1 || f.projects[0] !== only) return;
        if (keep(key, fresh) || !old) show(fresh);
      })
      .catch(() => {
        // 讀不到（權限不足、舊版伺服器）：不顯示 Sprint，也不篩選；有上次讀到的就照舊用它。
        if (f.projects[0] !== only || old) return;
        sprintLoading = false;
        sprint.hidden = true;
        if (f.iterations.length) {
          f.iterations = [];
          changed();
        }
      });
  };
  const project = new MultiSelect({
    label: t("專案"),
    all: t("所有專案"),
    onChange: (v) => {
      f.projects = v;
      // 區域跟著專案：留下還在選的專案底下的區域。
      f.areas = f.areas.filter((a) => v.some((p) => a === p || a.startsWith(`${p}\\`)));
      area.value = f.areas;
      sprintTouched = false;
      loadScope();
      loadSprints();
      refreshStates();
      changed();
    },
  });
  project.el.classList.add("workitems-project");
  kind.value = f.kinds;
  project.value = f.projects;
  area.value = f.areas;
  /** 區域只在選了專案時出現（和人同一列）；沒有區域時人佔一整列。 */
  const showArea = (on: boolean) => {
    area.hidden = !on;
    person.el.classList.toggle("workitems-wide", !on);
  };
  showArea(f.projects.length > 0);

  /** 區域（選了專案時）與人名建議；同一個專案只讀一次。 */
  const scopes = new Map<string, Promise<{ areas: string[]; people: string[]; stateSets?: KindStates[] }>>();
  const scopeOf = (key: string) => {
    let p = scopes.get(key);
    if (!p) {
      p = desktop!.adoWorkItemScope(key || null);
      scopes.set(key, p);
      p.catch(() => scopes.delete(key));
    }
    return p;
  };
  const loadScope = () => {
    const keys = [...f.projects];
    showArea(keys.length > 0);
    if (!desktop) return;
    const now = () => keys.join("\n") === f.projects.join("\n");
    type Scope = { areas: string[]; people: string[]; stateSets?: KindStates[] };
    const wanted = keys.length ? keys : [""];
    const show = (all: Scope[]) => {
        // 區域路徑的第一層是專案本身：只選一個專案時顯示時省略，選了幾個時留著才分得出來。
        area.setOptions(all.flatMap(({ areas }, i) => areas.map((a): [string, string] => [a, keys.length === 1 ? a.slice(keys[i].length + 1) : a])));
        // 「依區域分組」的組照這個順序排（順序變了才重畫）。
        const order = all.flatMap(({ areas }) => areas);
        if (order.join("\n") !== workItemAreaOrder.join("\n")) {
          workItemAreaOrder = order;
          workItemsPanel?.rearrange();
        }
        const names = [...new Set(all.flatMap((s) => s.people))].sort((a, b) => a.localeCompare(b));
        people.replaceChildren(...names.map((n) => new Option(n)));
        // 選的專案不在篩選選項讀到的前 20 個裡時，狀態從這裡補。
        keys.forEach((k, i) => projectStateSets.set(k, all[i].stateSets ?? []));
        if (keys.length) refreshStates();
    };
    // 上次讀到的先用，讀到新的、有變才換。
    const old = wanted.map((k) => recall<Scope>(`scope:${k}`, (v) => strings(v.areas) && strings(v.people) && okStateSets(v.stateSets)));
    const known = old.every((s) => !!s);
    if (known) show(old as Scope[]);
    void Promise.all(wanted.map(scopeOf))
      .then((all) => {
        const changedAny = all.map((s, i) => keep(`scope:${wanted[i]}`, s)).some(Boolean);
        if (now() && (changedAny || !known)) show(all);
      })
      .catch(() => {});
  };
  /** 存下來的狀態清單格式對不對（沒有也算對）。 */
  function okStateSets(v: unknown): boolean {
    if (v === undefined) return true;
    return Array.isArray(v) && v.every((k) => k && strings([k.project, k.kind]) && Array.isArray(k.states) && k.states.every((s: unknown) => !!s && typeof s === "object" && typeof (s as { name?: unknown }).name === "string"));
  }
  let loaded = false;
  app.loadWorkItemFilterOptions = () => {
    if (loaded || !desktop) return;
    loaded = true;
    loadScope();
    loadSprints();
    type Filters = Awaited<ReturnType<NonNullable<typeof desktop>["adoWorkItemFilters"]>>;
    const show = ({ projects, kinds, stateSets: sets }: Filters) => {
      kind.setOptions(pairs(kinds));
      stateSets = sets ?? [];
      refreshStates();
      project.setOptions(pairs(projects));
    };
    // 上次讀到的先用；沒有才在選單裡寫「讀取中…」。沒讀到寫出來並給「重試」（不然只有一個「全部」）。
    const old = recall<Filters>("filters", (v) => strings(v.projects) && strings(v.kinds) && okStateSets(v.stateSets));
    if (old) show(old);
    else for (const pick of [kind, project]) pick.setPending(t("讀取中…"));
    void desktop
      .adoWorkItemFilters()
      .then((fresh) => {
        if (keep("filters", fresh) || !old) show(fresh);
      })
      .catch(() => {
        loaded = false;
        if (!old) for (const pick of [kind, project]) pick.setPending(t("讀不到選項"), () => app.loadWorkItemFilterOptions?.());
      });
  };
  /** 清掉全部條件，回到預設（指派給我、進行中）。 */
  const resetAll = () => {
    clearTimeout(timer);
    Object.assign(f, DEFAULT_WORK_ITEM_FILTER);
    person.value = ["assigned:@me"];
    name.hidden = true;
    name.value = "";
    kind.value = [];
    project.value = [];
    area.value = [];
    sprintTouched = false;
    loadScope();
    loadSprints();
    refreshStates();
    changed();
  };
  /** 整組換掉條件：篩選列上每個選單跟著顯示新的值，存起來並重新查。`touched`：Sprint 算手動選的（不自動換回本週）。 */
  const setAll = (filter: Omit<AdoWorkItemFilter, "iterations">, iterations: readonly string[], touched: boolean) => {
    clearTimeout(timer);
    Object.assign(f, {
      ...filter,
      people: [...filter.people],
      states: [...filter.states],
      kinds: [...filter.kinds],
      projects: [...filter.projects],
      areas: [...filter.areas],
      iterations: [...iterations],
    });
    const choice = personChoice();
    person.value = [choice];
    name.hidden = !/^(assigned|created):$/.test(choice);
    name.value = name.hidden ? "" : f.person;
    kind.value = f.kinds;
    project.value = f.projects;
    area.value = f.areas;
    sprintTouched = touched;
    loadScope();
    loadSprints();
    refreshStates();
    changed();
  };
  // 左側圖示列上的「一組篩選」捷徑（app/work-item-views.ts）：讀出目前的條件、套用存起來的那一組。
  workItemFilterView = {
    capture: () => {
      const { iterations, ...filter } = f;
      const only = f.projects.length === 1;
      // 還沒動過 Sprint、或選的剛好是本週的那一個：記成「跟著本週」。
      const follows = !sprintTouched || (!!sprintCurrent && iterations.length === 1 && iterations[0] === sprintCurrent);
      return {
        filter: { ...filter, people: [...filter.people], states: [...filter.states], kinds: [...filter.kinds], projects: [...filter.projects], areas: [...filter.areas] },
        sprint: only && follows ? "current" : only ? [...iterations] : [],
      };
    },
    // 指定了 Sprint（或所有 Sprint）：當成手動選的，不自動換回本週。
    apply: ({ filter, sprint: wanted }) => setAll(filter, wanted === "current" ? [] : wanted, wanted !== "current"),
    // 放寬其中幾項：Sprint 沒有要改時照原樣（還跟著本週的繼續跟著），要改時算手動選的。
    relax: (part) => setAll({ ...f, ...part }, part.iterations ?? f.iterations, part.iterations ? true : sprintTouched),
    reset: () => resetAll(),
  };
  // 專案在最上面一整列（區域、狀態都看選的專案），右邊是清掉全部條件的 ×；下面是人與區域（輸入名字的框在這列下面）、
  // 類型與狀態，最後是搜尋框。
  const top = document.createElement("div");
  top.className = "workitems-filter-top";
  top.append(project.el, clear);
  sprint.hidden = f.projects.length !== 1;
  bar.append(top, sprint.el, person.el, area.el, name, kind.el, state.el, searchBox, people);
  renderState();
  return {
    filters: bar,
    placeSearch: (input) => searchBox.append(input),
  };
}

/** 篩選列提供給「一組篩選」捷徑用的：目前的條件與套用（篩選列建立後才有）。 */
export let workItemFilterView: {
  capture(): Pick<ViewSettings, "filter" | "sprint">;
  apply(v: Pick<ViewSettings, "filter" | "sprint">): void;
  /** 放寬其中幾項條件（清單是空的時候的捷徑，見 work-item-empty-hint.ts）：其他條件不動。 */
  relax(part: Partial<AdoWorkItemFilter>): void;
  /** 清掉全部條件，回到預設（和篩選列的 × 一樣）。 */
  reset(): void;
} | null = null;

/** 「依上層項目分組」：每個工作項目的上層（null 是沒有）與讀到的上層項目；讀過的不再讀。 */
const workItemParentOf = new Map<number, number | null>();
/** 目前清單上的工作項目（分組標題列上另外讀來的上層項目不算）。 */
let workItemListed = new Set<number>();
const workItemParentItems = new Map<number, AdoWorkItem & IssueSummary>();
let workItemParentsLoading = false;
/**
 * 這次沒讀到上層的項目（伺服器太慢、斷線）：先當成沒有上層，清單照樣顯示、不一直重試；
 * 清單重新讀取（重新整理、換篩選）時再試一次，不會一次失敗就整段時間都排不成樹。
 */
const workItemParentsFailed = new Set<number>();

/** 清單最多幾個工作項目（後端只取最近更新的這麼多個，見 ado_work_items）。 */
const WORK_ITEM_LIMIT = 100;
/**
 * 「依上層項目分組」補齊的子項目（上層 → 子項目）：清單只有最近更新的 100 個，比較早更新的子項目
 * 不在清單上，組裡就會比上層項目實際的子項目少；另外依目前的搜尋與篩選讀上層底下的子項目補進組裡。
 */
const workItemChildren = new Map<number, (AdoWorkItem & IssueSummary)[]>();
/** 讀子項目用的搜尋與篩選；「只看這些」時是 null（不補）。 */
let workItemChildScope: { search: string; filter: AdoWorkItemFilter } | null = null;
/** 每次重新讀清單就換一代，舊的子項目結果不用。 */
let workItemChildGen = 0;
let workItemChildrenLoading: number | null = null;

/** 清單重新讀取時：子項目跟著重讀（`scope` 是 null 時不補）。 */
function resetWorkItemChildren(scope: { search: string; filter: AdoWorkItemFilter } | null): void {
  workItemChildScope = scope;
  workItemChildGen++;
  workItemChildren.clear();
  workItemParentsFailed.clear();
}

/** 組裡要補上的子項目（不在清單上的）；還沒讀過的上層在背景讀，讀到後重畫。 */
function moreChildren(items: (AdoWorkItem & IssueSummary)[]): (AdoWorkItem & IssueSummary)[] {
  const scope = workItemChildScope;
  if (!scope || !desktop) return [];
  const parents = [...new Set(items.map((w) => workItemParentOf.get(w.id)).filter((p): p is number => p != null))];
  const missing = parents.filter((p) => !workItemChildren.has(p));
  if (missing.length && workItemChildrenLoading !== workItemChildGen) {
    const gen = (workItemChildrenLoading = workItemChildGen);
    void desktop
      .adoWorkItemChildren(missing, scope.search, scope.filter)
      .then(({ links, items: found }) => {
        if (gen !== workItemChildGen) return;
        const byId = new Map(found.map((w) => [w.id, w]));
        for (const p of missing) workItemChildren.set(p, []);
        for (const [child, parent] of links) {
          const w = byId.get(child);
          if (!w) continue;
          workItemParentOf.set(child, parent);
          workItemChildren.get(parent)?.push(workItemRow(w));
        }
      })
      // 讀不到（例如舊版伺服器不支援連結查詢）：組裡就只有清單上的，不另外提示。
      .catch(() => {
        if (gen === workItemChildGen) for (const p of missing) workItemChildren.set(p, []);
      })
      .finally(() => {
        if (workItemChildrenLoading === gen) workItemChildrenLoading = null;
        workItemsPanel?.rearrange();
      });
  }
  const seen = new Set(items.map((w) => w.id));
  const out: (AdoWorkItem & IssueSummary)[] = [];
  for (const p of parents) {
    for (const w of workItemChildren.get(p) ?? []) {
      if (seen.has(w.id)) continue;
      seen.add(w.id);
      out.push(w);
    }
  }
  // 樹裡依編號排，這裡不用排。
  return out;
}

/** 還沒讀過上層的項目在背景讀（一次讀一批），讀到後重畫；上層的上層也這樣一層一層往上讀。 */
function loadWorkItemParents(ids: number[]): void {
  if (workItemParentsLoading || !desktop || !ids.length) return;
  workItemParentsLoading = true;
  void desktop
    .adoWorkItemParents(ids)
    .then(({ links, parents }) => {
      for (const id of ids) workItemParentOf.set(id, null);
      for (const [id, parent] of links) workItemParentOf.set(id, parent);
      for (const p of parents) setBounded(workItemParentItems, p.id, workItemRow(p), app.CACHE_MAX);
    })
    .catch((e) => {
      // 讀不到：這一次先當成都沒有上層（不要一直重試），清單重新讀取時再試。
      for (const id of ids) workItemParentsFailed.add(id);
      reportError(e);
    })
    .finally(() => {
      workItemParentsLoading = false;
      workItemsPanel?.rearrange();
    });
}

/** 清單上的項目都讀過上層了沒有；還沒讀的在背景讀（讀到後重畫），先照原本的方式顯示。 */
function parentsKnown(items: (AdoWorkItem & IssueSummary)[]): boolean {
  const missing = items.map((w) => w.id).filter((id) => !workItemParentOf.has(id) && !workItemParentsFailed.has(id));
  loadWorkItemParents(missing);
  return !missing.length;
}

/** 沿著上層往上走，走到還沒讀過上層的項目就在背景讀（讀過的不再讀；讀到一層就重畫一次）。 */
function loadAncestors(all: (AdoWorkItem & IssueSummary)[]): void {
  const ids = new Set(all.map((w) => w.id));
  const ancestors = new Set<number>();
  for (const w of all) {
    const seen = new Set<number>();
    for (let p = workItemParentOf.get(w.id); p != null && !seen.has(p) && (ids.has(p) || workItemParentItems.has(p)); p = workItemParentOf.get(p)) {
      seen.add(p);
      if (!workItemParentOf.has(p)) {
        if (!workItemParentsFailed.has(p)) ancestors.add(p);
        break;
      }
    }
  }
  loadWorkItemParents([...ancestors]);
}

/**
 * 樹的節點換成清單畫的節點：有子項目的是標題列，寫摘要（「3 個 User Story・8 個 Task」，淡色的不算）。
 * `row` 可以換掉列上的項目（例如加上子區域的小字）。
 */
function issueTree(
  n: TreeNode<AdoWorkItem & IssueSummary>,
  row: (item: AdoWorkItem & IssueSummary) => AdoWorkItem & IssueSummary = (item) => item,
): IssueTreeNode<AdoWorkItem & IssueSummary> {
  return {
    item: row(n.item),
    dim: n.dim,
    summary: n.children.length
      ? kindCounts(n)
          .map(([kind, count]) => t("{n} 個 {kind}", { n: count, kind }))
          .join(t("・"))
      : undefined,
    progress: n.children.length ? progressRow(n) : undefined,
    children: n.children.map((c) => issueTree(c, row)),
  };
}

/**
 * 標題列上的進度：底下所有最下層的項目（Feature 是底下所有的 Task）完成了多少；淡色的不算。
 * 只算清單上列出的項目（依目前的篩選），滑鼠移上去看各狀態的數量與工時。
 */
function progressRow(n: TreeNode<AdoWorkItem & IssueSummary>): (() => HTMLElement) | undefined {
  const p = progressOf(leaves(n));
  if (!p.total) return undefined;
  return () => {
    const hours = progressByHours();
    const box = document.createElement("span");
    box.className = "workitem-progress";
    box.title = [progressTooltip(`${n.item.kind} ${n.item.id}`, p), t("（只算清單上列出的項目）")].join("\n");
    const num = document.createElement("span");
    num.className = "workitem-progress-num";
    num.textContent = progressNumbers(p, hours);
    box.append(progressBar(p, hours), num);
    return box;
  };
}

/**
 * 「依上層項目分組」：排成樹（Epic → Feature → Story → Task），每一項只出現一次。
 * 清單上的項目的上層還沒讀到時先照原本的順序顯示；上層的上層讀到一層就重畫一次。
 */
function groupByParentItems(items: (AdoWorkItem & IssueSummary)[], desc: boolean): IssueGroup<AdoWorkItem & IssueSummary>[] {
  if (!parentsKnown(items)) return [{ title: null, items }];
  const extra = moreChildren(items);
  const all = extra.length ? [...items, ...extra] : items;
  loadAncestors(all);
  const roots = parentTree(all, workItemParentOf, workItemParentItems, desc);
  // 沒有上層的項目也是樹的最上層（例如 Epic 底下的都不在清單上），不另外分「沒有上層」一組。
  return [{ title: null, items: [], tree: roots.map((n) => issueTree(n)) }];
}

/** 區域下拉選單列出的順序（「依區域分組」的組照這個順序）；還沒讀到時是空的。 */
let workItemAreaOrder: string[] = [];

/**
 * 「依區域分組」：篩選選了區域時一個區域一組（照下拉選單的順序），在子區域的項目列上標出子區域（例如 Portal 那一組裡的「監控」，
 * 滑鼠移上去看完整的區域）；沒選區域時依專案底下的第一層區域分組。
 * 沒有區域的（更新前存下的離線副本）放在最後的「其他」，重新整理後就會分好。
 */
function groupByArea(items: (AdoWorkItem & IssueSummary)[]): IssueGroup<AdoWorkItem & IssueSummary>[] {
  return areaGroups(items, app.workItemFilter.areas, workItemAreaOrder).map((g) => ({
    key: areaGroupKey(g.area),
    title: g.title ?? t("其他"),
    items: g.items.map(({ item, sub }) => withSubArea(item, sub)),
  }));
}

/** 區域那一組收合用的識別：區域可能就叫「其他」，用路徑分開。 */
const areaGroupKey = (area: string | null): string => (area === null ? "none" : `area:${area.toLowerCase()}`);

/** 在子區域的項目：列上的小字旁邊標出子區域（`sub`，例如「監控」），滑鼠移上去看完整的區域。 */
function withSubArea(item: AdoWorkItem & IssueSummary, sub: string | null): AdoWorkItem & IssueSummary {
  return sub ? { ...item, note: sub, noteTitle: t("區域：{area}", { area: (item.area ?? "").split("\\").join(" › ") }) } : item;
}

/**
 * 「依區域＋上層項目分組」：組和「依區域分組」一樣（順序、標題、數量、子區域的小字），組裡再和「依上層項目分組」一樣
 * 排成樹，只用這一組的項目。上層在別的區域時（例如 Task 在 Billing、它的 Story 在 Portal），Story 淡淡地列在 Billing 那一組
 * 當 Task 的上層，Task 只出現在 Billing；組的數量只算這一組的項目。上層還沒讀到時先照依區域分組顯示，讀到後重畫。
 *
 * 不補不在清單上的子項目（`moreChildren`）：補的是符合同樣篩選、只是因為清單只取最近更新的 100 個而沒列到的，
 * 補進來組的數量、甚至組本身就和依區域分組不一樣了；依區域分組也只列清單上的，兩種排法列的項目一致比較好懂。
 */
function groupByAreaAndParent(items: (AdoWorkItem & IssueSummary)[], desc: boolean): IssueGroup<AdoWorkItem & IssueSummary>[] {
  if (!parentsKnown(items)) return groupByArea(items);
  loadAncestors(items);
  return areaTrees(items, app.workItemFilter.areas, workItemAreaOrder, workItemParentOf, workItemParentItems, desc).map((g) => {
    // 子區域的小字只標在這一組自己的項目上（淡色的上層不標）。
    const subs = new Map(g.items.map(({ item, sub }) => [item.id, sub]));
    return {
      key: areaGroupKey(g.area),
      title: g.title ?? t("其他"),
      items: [],
      tree: g.tree.map((n) => issueTree(n, (item) => withSubArea(item, subs.get(item.id) ?? null))),
    };
  });
}

/** 清單上的一列：上面一行是類型、編號、指派對象與更新日期，狀態在右邊（`kind`、`state` 由清單上色）。 */
function workItemRow(w: AdoWorkItem): AdoWorkItem & IssueSummary {
  // 今天到期、已過期的（還沒結束的）在小字旁邊標出來，不靠通知也看得到。
  const due = dueMark(w, new Date());
  return {
    ...w,
    ...(due ? { due: { label: dueLabel(due), tone: due.when === "overdue" ? ("overdue" as const) : ("today" as const), title: t("目標日期 {date}", { date: [shortDate(w.targetDate), due.time].filter(Boolean).join(" ") }) } } : {}),
    // 旁邊標了「過期 N 天」「今天到期」時，日期寫明是更新的日期，才不會被當成到期日。
    meta: [`${w.kind} ${w.id}`, app.showAssignee() ? w.assignedTo : "", due && w.changed ? t("{date} 更新", { date: shortDate(w.changed) }) : shortDate(w.changed)].filter(Boolean).join("・"),
  };
}

export // 在 init 時建立。
let workItemsPanel: IssuesPanel<AdoWorkItem & IssueSummary> | null;

/**
 * 捷徑：常看的 Wiki 頁面、工作項目、本機的檔案在左側圖示列（從清單、檔案樹拖過去，或用圖釘、分頁的右鍵選單放上去）；
 * 工作項目的一組篩選在標題列（app/title-pins.ts 畫，見 app/work-item-views.ts）。兩種存在同一份清單，各排各的。
 */
export let barShortcuts: Shortcut[] = loadBarShortcuts();
/** 正在從 Wiki、工作項目清單、檔案樹或分頁拖曳（圖示列上顯示放置區）。 */
let shortcutDragging = false;
export const shortcutBar = document.createElement("div");
const shortcutDrop = document.createElement("div");

function loadBarShortcuts(): Shortcut[] {
  const raw = storage.load("wiki-shortcuts");
  if (raw !== null) return parseShortcuts(raw);
  // 第一次：舊版每個 Wiki 各自的「已釘選」搬到圖示列。
  const prefix = "ado-wiki-pages:";
  const lists = storage.keys(prefix).map((key) => {
    try {
      const v = JSON.parse(storage.load(key) ?? "{}") as { pinned?: unknown };
      const pinned = Array.isArray(v.pinned) ? v.pinned.filter((p): p is string => typeof p === "string") : [];
      return { wiki: key.slice(prefix.length), pinned };
    } catch {
      return { wiki: key.slice(prefix.length), pinned: [] };
    }
  });
  const list = migratePinned(lists);
  storage.save("wiki-shortcuts", JSON.stringify(list));
  return list;
}

export function setBarShortcuts(list: Shortcut[]): void {
  barShortcuts = list;
  storage.save("wiki-shortcuts", JSON.stringify(list));
  renderBarShortcuts();
  renderTitlePins();
  wikiPanel?.refreshPins();
  syncFileShortcuts();
}

/** 捷徑的名稱（提示訊息、滑鼠提示用）：自己取的名稱，沒取時是原本的名稱。 */
export function shortcutName(item: Shortcut): string {
  if (isViewShortcut(item)) return item.name;
  return item.label ?? originalName(item);
}

/** 原本的名稱：檔名、Wiki 頁面名稱、「類型 編號：標題」。 */
export function originalName(item: Exclude<Shortcut, ViewShortcut>): string {
  if (isFileShortcut(item)) return basename(item.file);
  return isWorkItemShortcut(item) ? t("{kind} {id}：{title}", { kind: item.kind, id: item.workItem, title: item.title }) : pageName(item.path);
}

/** 沒自己取名稱時圖示上的字：檔名、頁面名稱、標題的第一個字。 */
export function autoMark(item: Exclude<Shortcut, ViewShortcut>): string {
  if (isFileShortcut(item)) return fileInitial(item.file);
  return shortcutInitial(isWorkItemShortcut(item) ? item.title : pageName(item.path));
}

/** 圖示的顏色（工作項目是類型的顏色，其他依檔案、頁面固定的色相）與上面的字。 */
export function paintBadge(badge: HTMLElement, item: Exclude<Shortcut, ViewShortcut>): void {
  if (isWorkItemShortcut(item)) {
    badge.classList.add("workitem-badge");
    badge.dataset.wiKind = kindKey(item.kind);
  } else {
    badge.style.setProperty("--hue", String(shortcutHue(isFileShortcut(item) ? `file:${item.file}` : `${item.wiki}:${item.path}`)));
  }
  badge.textContent = badgeText(item, autoMark(item));
  badge.classList.toggle("mark-wide", wideMark(badge.textContent));
}

/** 捷徑的內容正開在中間（工作項目、Wiki 頁面和 `issueKey` 比對；檔案看目前的文件）。 */
export function shortcutShown(item: Shortcut): boolean {
  if (isFileShortcut(item)) return fileShortcutShown(item);
  if (isViewShortcut(item)) return viewShortcutShown(item);
  return app.issueKey === (isWorkItemShortcut(item) ? `ado:${item.workItem}` : `wiki:${item.wiki}:${item.path}`);
}

/** 放到圖示列（一組篩選放到標題列）；`index` 是在整份清單裡的位置，沒給放最後面。已經有的移過去。 */
export function addBarShortcut(item: Shortcut, index?: number): void {
  const next = placeShortcut(barShortcuts, item, index);
  const view = isViewShortcut(item);
  if (!next) {
    const n = shortcutLimit(item);
    toast(view ? t("標題列最多放 {n} 組篩選捷徑，先移除一些再加。", { n }) : t("左側圖示列最多放 {n} 個捷徑，先移除一些再加。", { n }), { tone: "error" });
    return;
  }
  const added = !barShortcuts.some((s) => sameShortcut(s, item));
  setBarShortcuts(next);
  if (!added) return;
  // 釘上工作項目：查一次狀態，之後結束了就自動拿掉（app/pin-cleanup.ts）。
  if (isWorkItemShortcut(item)) void checkPinnedWorkItems();
  const name = shortcutName(item);
  announce(view ? t("已把「{name}」的篩選放到標題列：點一下套用，右鍵可以改名、移除。", { name }) : t("已把「{name}」放到左側圖示列：點一下開啟，右鍵可以移除。", { name }));
}

export function removeBarShortcut(item: Shortcut): void {
  setBarShortcuts(barShortcuts.filter((s) => !sameShortcut(s, item)));
}

/** 工作項目放到圖示列，或從圖示列移除。 */
export function toggleWorkItemShortcut(w: Pick<AdoWorkItem, "id" | "kind" | "title">): void {
  const item = { workItem: w.id, kind: w.kind, title: w.title };
  if (barShortcuts.some((s) => sameShortcut(s, item))) removeBarShortcut(item);
  else addBarShortcut(item);
}

export function toggleWikiShortcut(wiki: AdoWiki, path: string): void {
  const item = { wiki: wiki.id, wikiName: wiki.name, path };
  if (barShortcuts.some((s) => sameShortcut(s, item))) removeBarShortcut(item);
  else addBarShortcut(item);
}

export async function openBarShortcut(item: Shortcut): Promise<boolean> {
  if (!desktop) return false;
  if (isFileShortcut(item)) return openFileShortcut(item);
  if (isViewShortcut(item)) return openViewShortcut(item);
  if (isWorkItemShortcut(item)) {
    let w: AdoWorkItem;
    try {
      w = await peekWorkItem(item.workItem);
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e);
      toast(t("讀不到工作項目 {id}：{error}。在捷徑上按右鍵可以移除。", { id: item.workItem, error }), { tone: "error" });
      return false;
    }
    // 標題、類型改了就更新圖示。
    if (w.title !== item.title || w.kind !== item.kind)
      setBarShortcuts(barShortcuts.map((s) => (sameShortcut(s, item) ? { ...s, workItem: w.id, kind: w.kind, title: w.title } : s)));
    showWorkItem(w);
    return true;
  }
  const wikis = await withOfflineCopy("wikis", () => desktop!.adoWikis());
  const wiki = wikis.find((w) => w.id === item.wiki);
  if (!wiki) {
    toast(t("找不到這個 Wiki（可能已經刪除或沒有權限），在捷徑上按右鍵可以移除。"), { tone: "error" });
    return false;
  }
  // 舊的釘選搬過來時不知道 Wiki 名稱，開啟時補上（滑鼠提示用）。
  if (item.wikiName !== wiki.name) setBarShortcuts(barShortcuts.map((s) => (sameShortcut(s, item) ? { ...s, wikiName: wiki.name } : s)));
  showWikiPage(wiki, item.path);
  return true;
}

/**
 * 在左側圖示列按了捷徑：開啟後側邊欄換到對應的面板（工作項目、Wiki），
 * 和按面板圖示一樣看得到它在清單、樹上的位置（開啟時已經標出來）。側邊欄收起來時不打開。
 */
export async function openShortcutFromBar(item: Shortcut): Promise<void> {
  if (await openBarShortcut(item)) showShortcutPanel(item);
}

function showShortcutPanel(item: Shortcut): void {
  // 檔案：側邊欄維持原樣（檔案常不在目前的資料夾裡，換到檔案面板也看不到它）。一組篩選：開啟時已經換到工作項目面板。
  if (isFileShortcut(item) || isViewShortcut(item)) return;
  const panel = isWorkItemShortcut(item) ? "workitems" : "wiki";
  // Wiki 放在右側、右側欄收起來時，和左邊的側邊欄收起來一樣不自己打開。
  if (panel === "wiki" && wikiPlacedRight() && !app.rightOutlineShown) return;
  showPanel(panel, false);
}

function renderBarShortcuts(): void {
  // 一組篩選畫在標題列，這裡略過；`data-index` 是在整份清單裡的位置（兩種混在一起存）。
  const buttons = barShortcuts.flatMap((item, i) => {
    if (isViewShortcut(item)) return [];
    const b = document.createElement("button");
    b.type = "button";
    b.className = "activity-btn activity-wiki-page";
    b.dataset.index = String(i);
    b.draggable = true;
    if (shortcutShown(item)) b.setAttribute("aria-current", "page");
    const badge = document.createElement("span");
    badge.className = "wiki-badge";
    // 工作項目：整塊塗上類型的顏色；字取自己取的名稱，沒取時是標題、頁面名稱、檔名。
    paintBadge(badge, item);
    // 滑鼠提示：自己取了名稱時第一行是名稱，下面是原本的名稱。
    const named = item.label ? [item.label] : [];
    b.setAttribute("aria-label", shortcutName(item));
    if (isFileShortcut(item)) {
      drawFileShortcut(b, item);
      if (item.label) b.title = [item.label, basename(item.file), item.file].join("\n");
    } else if (isWorkItemShortcut(item)) {
      b.title = [...named, originalName(item)].join("\n");
    } else {
      const where = [item.wikiName, ...item.path.slice(1).split("/").slice(0, -1)].filter(Boolean).join(" › ");
      b.title = [...named, pageName(item.path), where].filter(Boolean).join("\n");
    }
    b.prepend(badge);
    b.addEventListener("click", () => {
      // 開著的那一個再按一次：捲回最上面（不要「按了沒反應」）。
      if (isItemShortcut(item) && b.getAttribute("aria-current") === "page" && issueView.isOpen) {
        issueView.scrollToTop();
        showShortcutPanel(item);
        return;
      }
      void openShortcutFromBar(item).catch(reportError);
    });
    return [b];
  });
  shortcutDrop.classList.remove("over");
  shortcutDrop.hidden = !shortcutDragging;
  shortcutBar.classList.toggle("dropping", shortcutDragging);
  shortcutBar.replaceChildren(...buttons, shortcutDrop);
  shortcutBar.hidden = !desktop || (!buttons.length && !shortcutDragging);
}

/** 目前開著的頁面在圖示列上標出來；工作項目面板現在是哪一組篩選在標題列上標出來。 */
export function markBarShortcuts(): void {
  markTitleViews();
  markSprintTab();
  for (const b of shortcutBar.querySelectorAll<HTMLElement>(".activity-wiki-page")) {
    const item = barShortcuts[Number(b.dataset.index)];
    const on = !!item && shortcutShown(item);
    if (on) b.setAttribute("aria-current", "page");
    else b.removeAttribute("aria-current");
  }
}
// 整條圖示列都可以放（包含下面的空白處），放置區跟著滑鼠移到要插入的位置。
// 在 init 時建立。
let activityBar: HTMLElement;
const carriesShortcut = (e: DragEvent) => !!e.dataTransfer?.types.includes(SHORTCUT_DRAG_TYPE);
const shortcutDragOver = (e: DragEvent) => {
  // 一組篩選（拖面板標題「工作項目」）放到標題列，這裡不收。
  if (!carriesShortcut(e) || viewDragging()) return;
  e.preventDefault();
  e.dataTransfer!.dropEffect = "copy";
  if (shortcutBar.hidden || shortcutDrop.hidden) {
    shortcutDragging = true;
    renderBarShortcuts();
  }
  shortcutDrop.classList.add("over");
  // 在哪個捷徑的上半就插在它前面；在所有捷徑下面（或圖示列其他地方）就放最後面。
  const target = [...shortcutBar.querySelectorAll<HTMLElement>(".activity-wiki-page")].find((b) => {
    const r = b.getBoundingClientRect();
    return e.clientY < r.top + r.height / 2 && e.clientY >= shortcutBar.getBoundingClientRect().top;
  });
  if (target) {
    if (shortcutDrop.nextSibling !== target) shortcutBar.insertBefore(shortcutDrop, target);
  } else if (shortcutBar.lastChild !== shortcutDrop) shortcutBar.append(shortcutDrop);
};

/** Azure DevOps 的 Wiki：選一個 Wiki，看頁面樹狀目錄，點頁面在主要區域開啟（唯讀）。 */
export // 在 init 時建立。
let wikiPanel: WikiPanel<AdoWiki> | null;

/** 連線到 Azure DevOps 後才顯示「工作項目」「Wiki」圖示。 */
export function renderAdoTab(): void {
  for (const panel of ["workitems", "wiki"] as const) {
    const tab = app.$(`#side-tab-${panel}`);
    tab.hidden = !app.ado?.account;
    if (tab.hidden) panelUnavailable(panel);
    else panelAvailable(panel);
  }
  renderSprintTab();
  // Wiki 放在右側的：連線或中斷時放上去或拿下來。
  app.applyLayout();
  void pingAdo();
  notificationsAccountChanged();
  if (app.ado?.account) void pollWorkItems();
  else {
    app.pollItems = [];
    renderWorkItemMarks();
  }
}

/** 「只看這些」：清單只列「有 n 個新的或有更新」算的那些。 */
let onlyUnseen = false;
const unseenLine = document.createElement("div");

/** 指派給你、還沒結束的工作項目裡，新的或看過之後有更新的（清單上方「有 n 個新的或有更新」）。 */
export function unseenItems(): AdoWorkItem[] {
  return app.pollItems.filter((w) => markOf(workItemSeen, w));
}

function showOnlyUnseen(on: boolean): void {
  onlyUnseen = on;
  renderUnseenLine();
  void workItemsPanel?.refresh();
}

/** 上次畫出來的內容（只看這些／數字）：一樣就不重畫（背景檢查常常呼叫，重畫會閃一下）。 */
let unseenShown = "";

/** 清單上方的「指派給你的有 N 個新的或有更新・只看這些・全部標示為看過」。 */
export function renderUnseenLine(): void {
  if (!workItemsPanel) return;
  const n = unseenItems().length;
  unseenLine.hidden = !onlyUnseen && !n;
  if (unseenLine.hidden) return;
  const shown = `${onlyUnseen}|${n}`;
  if (shown === unseenShown && unseenLine.childElementCount) return;
  unseenShown = shown;
  const link = (text: string, run: () => void) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "workitems-unseen-action";
    b.textContent = text;
    b.addEventListener("click", run);
    return b;
  };
  const text = document.createElement("span");
  if (onlyUnseen) {
    text.textContent = t("只列出新的或有更新的（{n}）", { n });
    unseenLine.replaceChildren(text, link(t("顯示完整清單"), () => showOnlyUnseen(false)));
    return;
  }
  text.textContent = t("指派給你的工作項目有 {n} 個新的或有更新", { n });
  unseenLine.replaceChildren(
    text,
    link(t("只看這些"), () => showOnlyUnseen(true)),
    link(t("全部標示為已讀"), () => commands.run("workitems-mark-all-seen")),
  );
}

export function initWorkItemsPanel(): void {
  workItemsPanel = desktop
    ? new IssuesPanel<AdoWorkItem & IssueSummary>(app.$("#workitems-host"), {
        placeholder: t("搜尋標題、內容或 #編號"),
        arrangements: [
          // 伺服器回傳的順序就是最近更新的在前面。
          { id: "recent", label: t("最近更新"), arrange: (items) => [{ title: null, items }] },
          {
            id: "priority",
            label: t("優先順序"),
            arrange: (items) => [{ title: null, items: [...items].sort((a, b) => (a.priority ?? 99) - (b.priority ?? 99)) }],
          },
          { id: "state", label: t("依狀態分組"), arrange: (items) => groupItems(items, (w) => w.state) },
          { id: "parent", label: t("依上層項目分組"), arrange: (items, desc) => groupByParentItems(items, desc), ordered: true },
          { id: "kind", label: t("依類型分組"), arrange: (items) => groupItems(items, (w) => w.kind) },
          { id: "area", label: t("依區域分組"), arrange: (items) => groupByArea(items) },
          { id: "area-parent", label: t("依區域＋上層項目分組"), arrange: (items, desc) => groupByAreaAndParent(items, desc), ordered: true },
        ],
        arrangement: {
          load: () => storage.load("workitem-arrange"),
          save: (id) => {
            storage.save("workitem-arrange", id);
            markBarShortcuts();
          },
        },
        order: {
          load: () => storage.load("workitem-order") === "desc",
          save: (desc) => {
            storage.save("workitem-order", desc ? "desc" : "asc");
            markBarShortcuts();
          },
        },
        progressMode: { load: progressByHours, save: setProgressByHours },
        mark: (item) => {
          // 分組標題列上、不在清單裡的上層項目（不是指派給你的）不標。
          if (!workItemListed.has(item.id)) return null;
          const mark = markOf(workItemSeen, item);
          if (!mark) return null;
          return { kind: mark, label: mark === "new" ? t("新指派給你，還沒看過") : t("上次看過之後有更新") };
        },
        link: (item) => workItemLink(item),
        // 拖到左側圖示列變成捷徑（例如常看的 User Story、Feature）。
        dragData: (item) => ({ [SHORTCUT_DRAG_TYPE]: JSON.stringify({ workItem: item.id, kind: item.kind, title: item.title }) }),
        ...workItemFilterBar(),
        list: async (search, update) => {
          app.loadWorkItemFilterOptions();
          // 「只看這些」：「有 n 個新的或有更新」算的那些（指派給你、新的或有更新的），不用再讀一次。
          resetWorkItemChildren(onlyUnseen && !search ? null : { search, filter: { ...app.workItemFilter } });
          if (onlyUnseen && !search) {
            const items = unseenItems();
            workItemListed = new Set(items.map((w) => w.id));
            return items.map(workItemRow);
          }
          // 有副本就先顯示（不用等伺服器），背景讀完再換上新的。
          const found = await withOfflineCopy(`wi-list:${search}:${workItemFilterKey(app.workItemFilter)}`, () => desktop!.adoWorkItems(search, app.workItemFilter), update);
          noteWorkItems(found, !search && app.isDefaultFilter());
          workItemListed = new Set(found.map((w) => w.id));
          return keepFreshness(found, found.map(workItemRow));
        },
        forget: () => forgetListCopies("wi-"),
        // 查不到東西：列出目前套用的條件與放寬的捷徑。「只看這些」是另一份清單（不看篩選），不用。
        emptyHint: (search) => (onlyUnseen && !search ? null : workItemEmptyHint(search)),
        view: (item) => showWorkItem(item),
        // 選了好幾個一起改狀態、指派、優先順序、Sprint，或一起加留言。
        bulk: { run: (items) => bulkEditWorkItems(items, () => workItemsPanel?.clearSelection()) },
        status: (n, search) =>
          onlyUnseen && !search
            ? n
              ? t("{n} 個指派給你、新的或有更新的工作項目", { n })
              : t("指派給你的工作項目都看過了")
            : n >= WORK_ITEM_LIMIT
              ? // 到上限了：不管是預設、篩選還是搜尋都講，緊接在數字後面（這一行很窄，後半段會被截掉）。
                t("{n} 個最近更新的，還有更多沒列出來", { n })
              : n
            ? search
              ? t("找到 {n} 個工作項目", { n })
              : app.isDefaultFilter()
                ? t("{n} 個指派給你、還沒結束的工作項目", { n })
                : t("{n} 個符合篩選條件的工作項目", { n })
            : search
              ? t("找不到符合的工作項目")
              : app.isDefaultFilter()
                ? t("目前沒有指派給你、還沒結束的工作項目")
                : t("沒有符合篩選條件的工作項目"),
      })
    : null;
  if (workItemsPanel) {
    unseenLine.className = "workitems-unseen";
    unseenLine.hidden = true;
    app.$("#workitem-filters").after(unseenLine);
  }
  shortcutBar.className = "activity-wiki";
  shortcutBar.setAttribute("role", "toolbar");
  shortcutBar.setAttribute("aria-label", t("捷徑"));
  shortcutBar.setAttribute("aria-orientation", "vertical");
  shortcutBar.hidden = true;
  shortcutDrop.className = "activity-wiki-drop";
  shortcutDrop.title = t("放到這裡，變成圖示列上的捷徑");
  shortcutDrop.append(icon("plus"));
  app.$(".activity-tabs").after(shortcutBar);
  // 從 Wiki、工作項目清單、檔案樹、文件的分頁拖曳時（帶著捷徑的資料），圖示列上出現放置區；放下就變成捷徑。
  document.addEventListener("dragstart", (e) => {
    // 拖的是一組篩選：放置區在標題列（work-item-views.ts），圖示列不出現。
    if (e.defaultPrevented || !e.dataTransfer?.types.includes(SHORTCUT_DRAG_TYPE) || viewDragging()) return;
    shortcutDragging = true;
    // 等瀏覽器取完拖曳的畫面再改版面。
    requestAnimationFrame(() => renderBarShortcuts());
  });
  const endShortcutDrag = () => {
    if (!shortcutDragging) return;
    shortcutDragging = false;
    renderBarShortcuts();
  };
  document.addEventListener("dragend", endShortcutDrag);
  // 有些拖曳不會有 dragend：拖的那一列在拖曳途中被重畫掉了（清單自己更新）、從別的視窗拖進來又拖出去、按 Esc 取消。
  // 放置區就會一直留在圖示列上。拖曳中不會有滑鼠移動的事件，所以收到「沒有按著按鍵的滑鼠移動」、
  // 按下滑鼠、放下東西、視窗失去焦點，都表示拖曳已經結束。
  document.addEventListener("drop", () => setTimeout(endShortcutDrag), true);
  document.addEventListener("mousemove", (e) => {
    if (shortcutDragging && e.buttons === 0) endShortcutDrag();
  });
  document.addEventListener("pointerdown", endShortcutDrag, true);
  window.addEventListener("blur", endShortcutDrag);
  activityBar = app.$(".activity-bar");
  activityBar.addEventListener("dragenter", shortcutDragOver);
  activityBar.addEventListener("dragover", shortcutDragOver);
  activityBar.addEventListener("dragleave", (e) => {
    if (!activityBar.contains(e.relatedTarget as Node)) shortcutDrop.classList.remove("over");
  });
  activityBar.addEventListener("drop", (e) => {
    const item = carriesShortcut(e) ? parseDraggedShortcut(e.dataTransfer!.getData(SHORTCUT_DRAG_TYPE)) : null;
    // 一組篩選放到標題列才算，這裡不收。檔案只收這台電腦上的（網頁版、遠端資料夾的檔案不能放）。
    if (!item || isViewShortcut(item) || (isFileShortcut(item) && !fileShortcut(item.file))) return;
    e.preventDefault();
    // 放在哪個捷徑前面：用它在整份清單裡的位置（清單裡還混著標題列的篩選捷徑）；後面沒有捷徑就放最後面。
    const after = [...shortcutBar.querySelectorAll<HTMLElement>(".activity-wiki-page, .activity-wiki-drop")];
    const next = after.slice(after.indexOf(shortcutDrop) + 1).find((b) => b.classList.contains("activity-wiki-page"));
    shortcutDragging = false;
    addBarShortcut(item, next && shortcutDrop.isConnected ? Number(next.dataset.index) : undefined);
  });
  renderBarShortcuts();
  initFileShortcuts();
  initWorkItemViews();
  initShortcutNames();
  // 工作項目、Wiki 頁面的分頁：和側邊欄清單一樣，拖到圖示列就變成捷徑。
  app.tabBar.extend({
    dragData: (id) => {
      const ref = findItemTab(id)?.ref;
      return ref ? { [SHORTCUT_DRAG_TYPE]: JSON.stringify(ref) } : null;
    },
    // 在分頁列上拖曳分頁：改順序。
    reorder: moveTab,
  });
  wikiPanel = desktop
    ? new WikiPanel<AdoWiki>(app.$("#wiki-host"), {
        // 有副本就先顯示（不用等伺服器），背景讀完再換上新的。
        wikis: (update) => withOfflineCopy("wikis", () => desktop!.adoWikis(), update),
        pages: (wiki, update) => withOfflineCopy(`wiki-pages:${wiki.id}`, () => desktop!.adoWikiPages(wiki), update),
        forget: () => forgetListCopies("wiki"),
        open: (wiki, path) => showWikiPage(wiki, path),
        load: () => selectedWikis.load(),
        save: (ids) => selectedWikis.save(ids),
        collapsed: collapsedWikis,
        prefs(id) {
          const paths = (v: unknown) => (Array.isArray(v) ? v.filter((p): p is string => typeof p === "string") : []);
          try {
            const v = JSON.parse(storage.load(`ado-wiki-pages:${id}`) ?? "{}") as Record<string, unknown>;
            return { pinned: paths(v.pinned), shown: paths(v.shown), root: typeof v.root === "string" ? v.root : undefined };
          } catch {
            return { pinned: [] };
          }
        },
        savePrefs: (id, prefs) => storage.save(`ado-wiki-pages:${id}`, JSON.stringify(prefs)),
        link: (wiki, path) => (wiki.webUrl ? wikiPageLink(pageName(path), wikiPageUrl(wiki.webUrl, path)) : null),
        create: (wiki, parent) => void createWikiPage(wiki, parent).catch(reportError),
        recent: (wiki, scope) => openWikiRecent(wiki, scope),
        backlinks: (wiki, path) => void openWikiBacklinks(wiki, path).catch(reportError),
        download: (wiki, path) => void downloadWikiPage(wiki, path).catch(reportError),
        move: (wiki, path, to) => void moveWikiPage(wiki, path, to).catch(reportError),
        canCreate: (wiki) => !wiki.code,
        async reorder(wiki, path, index) {
          try {
            await desktop!.adoWikiMove(wiki, path, path, index);
          } catch (e) {
            reportError(e);
            throw e;
          }
          // 下次讀頁面樹時向伺服器讀新的順序。
          forgetListCopies("wiki");
        },
        // 釘選＝放到左側圖示列；拖曳頁面到圖示列也可以。
        pins: {
          has: (wiki, path) => barShortcuts.some((s) => isWikiShortcut(s) && s.wiki === wiki.id && s.path === path),
          toggle: (wiki, path) => toggleWikiShortcut(wiki, path),
          labels: [t("放到左側圖示列"), t("從左側圖示列移除")],
        },
        // 拖到圖示列是捷徑；拖到檔案樹是下載進專案（見 app/wiki-download.ts）。
        dragData: (wiki, path) => ({ [SHORTCUT_DRAG_TYPE]: JSON.stringify({ wiki: wiki.id, wikiName: wiki.name, path }), [WIKI_PAGE_DRAG_TYPE]: JSON.stringify({ wiki, path }) }),
        async searchContent(wiki, text) {
          const found = await desktop!.adoWikiSearch(wiki, text);
          const pages = flattenPages(wikiPanel?.pagesOf(wiki.id) ?? []);
          const seen = new Set<string>();
          const results: { path: string; snippet: string }[] = [];
          for (const r of found.results) {
            const path = pageFromGitPath(r.path, wiki.mappedPath, pages);
            if (path && !seen.has(path)) {
              seen.add(path);
              results.push({ path, snippet: r.snippet });
            }
          }
          return { available: found.available, results };
        },
      })
    : null;
  initFilterCollapse();
}
