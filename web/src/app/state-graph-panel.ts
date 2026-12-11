/**
 * 右側欄「歷史」在工作項目的分頁上：列出狀態變化（直的，照時間順序、目前的狀態在最下面，和上面的色帶同一個方向），
 * 每一步寫原因、誰、日期、停了幾天；建立時的狀態不到一天就改掉的，只在上面寫一行「建立」，不另列一步。
 * 上面一條色帶照時間比例畫出每個狀態停多久，最下面連到完整的修改紀錄。
 * 資料是「修改紀錄」那一份（`adoWorkItemHistory`），只在這一頁看得到時讀；同一個修訂版本讀過就不重讀。
 * 狀態標籤的選單裡有「狀態變化…」打開這一頁。
 */
import { type AdoWorkItemDetail, desktop } from "../desktop.ts";
import { t } from "../i18n.ts";
import {
  calendarDays,
  type StateStep,
  stateSteps,
  stayedDays,
  untilMidnight,
} from "../state-graph.ts";
import { icon } from "../ui/icons.ts";
import { stateTone } from "../work-item-state.ts";
import { app } from "./context.ts";
import { issueView } from "./wiki-edit.ts";

/** 每張工作項目最後讀到的修訂版本（讀到內容時更新）與讀過的狀態變化。 */
const latestRev = new Map<number, number | null>();
const cache = new Map<number, { rev: number | null; steps: StateStep[] }>();

/** 讀到工作項目的內容（打開、改了之後重新讀取）：修訂版本變了，右側欄開著這一張就重讀。 */
export function stateGraphLoaded(d: AdoWorkItemDetail): void {
  const before = latestRev.get(d.id);
  latestRev.set(d.id, d.rev);
  if (
    before !== undefined &&
    before !== d.rev &&
    app.issueKey === `ado:${d.id}`
  ) {
    void import("./history-panel.ts").then((m) => m.refreshHistory());
  }
}

/** 狀態標籤選單裡的「狀態變化…」：打開右側欄並切到「歷史」。 */
export async function showStateGraph(): Promise<void> {
  const { setRightOutline } = await import("./workspace-ui.ts");
  const { selectRightTab } = await import("./right-tabs.ts");
  if (!app.rightOutlineShown) setRightOutline(true);
  selectRightTab("history");
}

/** 在 `el`（右側欄「歷史」）畫出工作項目 `id` 的狀態變化；`stillHere` 為 false 時（換了分頁）不畫。 */
export async function renderStateGraph(
  el: HTMLElement,
  id: number,
  stillHere: () => boolean,
): Promise<void> {
  const rev = latestRev.get(id) ?? null;
  const known = cache.get(id);
  if (known && known.rev === rev && rev !== null) {
    draw(el, known.steps);
    return;
  }
  if (el.dataset.path !== `ado:${id}`) el.replaceChildren(note(t("讀取中…")));
  el.dataset.path = `ado:${id}`;
  let steps: StateStep[];
  try {
    steps = stateSteps(await desktop!.adoWorkItemHistory(id), Date.now());
  } catch (e) {
    if (stillHere())
      el.replaceChildren(
        note(
          t("讀不到修改紀錄：{error}", {
            error: e instanceof Error ? e.message : String(e),
          }),
        ),
      );
    return;
  }
  cache.set(id, { rev, steps });
  if (stillHere()) draw(el, steps);
}

function note(text: string): HTMLElement {
  return Object.assign(document.createElement("p"), {
    className: "side-empty",
    textContent: text,
  });
}

const fmtDate = (ms: number) =>
  new Date(ms).toLocaleDateString(undefined, {
    month: "numeric",
    day: "numeric",
  });
const stayText = (s: StateStep, now: number) => {
  // 目前的狀態照日期算（昨天晚上改的，今天早上看是「昨天」，不是「今天」）。
  if (s.current) {
    const days = calendarDays(s.at, now);
    if (days === 0) return t("今天");
    return days === 1 ? t("昨天") : t("已經 {n} 天", { n: days });
  }
  const days = stayedDays(s.stayed);
  return days ? t("停 {n} 天", { n: days }) : t("不到 1 天");
};

/** 各個面板等著過午夜重畫的計時器。 */
const midnight = new WeakMap<HTMLElement, number>();

function draw(el: HTMLElement, steps: StateStep[]): void {
  const now = Date.now();
  // 讀過的步驟會留著重用：目前的狀態停多久算到現在。
  const last = steps.at(-1);
  if (last?.current) last.stayed = Math.max(0, now - last.at);
  // 開著過了午夜：重畫一次，「今天」「建立至今」跟著換。
  clearTimeout(midnight.get(el));
  const path = el.dataset.path;
  midnight.set(
    el,
    window.setTimeout(() => {
      if (el.isConnected && el.dataset.path === path) draw(el, steps);
    }, untilMidnight(now) + 1000),
  );
  const box = document.createElement("div");
  box.className = "state-graph";
  const head = document.createElement("h3");
  head.textContent = t("狀態變化");
  box.append(head);
  if (!steps.length) {
    box.append(note(t("修改紀錄裡沒有狀態的變化。")));
  } else {
    const first = steps[0].at;
    const total = steps.reduce((sum, s) => sum + s.stayed, 0);
    const sub = document.createElement("p");
    sub.className = "state-graph-sub";
    sub.textContent =
      steps.length > 1
        ? t("建立至今 {days} 天，改了 {n} 次狀態", {
            days: calendarDays(first, now),
            n: steps.length - 1,
          })
        : t("建立至今 {days} 天", { days: calendarDays(first, now) });
    box.append(sub);
    // 色帶：每個狀態照停留的時間比例（至少看得到一點）。
    if (total > 0) {
      const bar = document.createElement("div");
      bar.className = "state-graph-bar";
      for (const s of steps) {
        const seg = document.createElement("span");
        seg.className = `ado-state-dot ${stateTone(s.state)}`;
        seg.style.flexGrow = String(Math.max(s.stayed / total, 0.01));
        seg.title = `${s.state}：${stayText(s, now)}`; // i18n-ignore
        bar.append(seg);
      }
      const ends = document.createElement("div");
      ends.className = "state-graph-ends";
      ends.append(
        Object.assign(document.createElement("span"), {
          textContent: fmtDate(first),
        }),
        Object.assign(document.createElement("span"), {
          textContent: t("今天"),
        }),
      );
      box.append(bar, ends);
    }
    // 建立時的狀態馬上就改掉了（不到一天）：寫成一行「建立」，不列成一步（「不到 1 天」容易看成整段從建立就開始算）。
    const created = steps.length > 1 && stayedDays(steps[0].stayed) === 0 ? steps[0] : null;
    if (created) {
      const line = document.createElement("p");
      line.className = "state-graph-created";
      line.textContent = created.who
        ? t("{who} 在 {date} 建立（{state}）", { who: created.who, date: fmtDate(created.at), state: created.state })
        : t("{date} 建立（{state}）", { date: fmtDate(created.at), state: created.state });
      box.append(line);
    }
    const list = document.createElement("ol");
    list.className = "state-graph-steps";
    for (const s of created ? steps.slice(1) : steps) {
      const li = document.createElement("li");
      if (s.current) li.className = "current";
      const dot = document.createElement("span");
      dot.className = `ado-state-dot ${stateTone(s.state)}`;
      const text = document.createElement("div");
      const name = Object.assign(document.createElement("b"), {
        textContent: s.state,
      });
      const stay = Object.assign(document.createElement("span"), {
        className: "state-graph-stay",
        textContent: ` · ${stayText(s, now)}`,
      });
      text.append(name, stay);
      if (s.reason)
        text.append(
          Object.assign(document.createElement("small"), {
            textContent: s.reason,
          }),
        );
      text.append(
        Object.assign(document.createElement("small"), {
          textContent: [s.who, fmtDate(s.at)].filter(Boolean).join(" · "),
        }),
      );
      li.append(dot, text);
      list.append(li);
    }
    box.append(list);
  }
  const more = document.createElement("button");
  more.type = "button";
  more.className = "state-graph-more";
  more.append(icon("history"), t("完整的修改紀錄"));
  more.addEventListener("click", () => issueView.source?.history?.());
  box.append(more);
  el.replaceChildren(box);
}
