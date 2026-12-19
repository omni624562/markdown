/**
 * 自動更新（桌面版免安裝 exe）：照設定的「多久檢查一次新版本」（預設每天）檢查 GitHub 上的最新版，有新版時詢問使用者
 * （oMarker 在背景或系統匣時跳出系統通知，點一下回來看），
 * 下載並核對簽章與檢查碼後取代執行檔，重新啟動即完成更新。
 * 更新視窗會列出這一版改了什麼；重新啟動後第一次開啟時，再說明一次已經更新了哪些內容。
 */
import type { AppVersion, Desktop, UpdateManifest } from "./desktop.ts";
import { t } from "./i18n.ts";
import { changelogVersions, notesBetween } from "./release-notes.ts";
import type { SettingsStore } from "./settings.ts";
import * as storage from "./storage.ts";
import { showRelease } from "./ui/release-dialog.ts";
import { busy,  announce, toast } from "./ui/toast.ts";

const FIRST_CHECK_DELAY = 8000;
/** 更新後列出改動時最多列幾個版本（從很舊的版本更新上來時不要列一大串）。 */
const MAX_VERSIONS = 30;
/** 手動檢查超過這個時間還沒結果，就說明還在連線（公司網路可能要等比較久）。 */
const SLOW_CHECK = 3000;

/** 給人看的版本號（例如「1.2.0」）。 */
export function versionLabel(v: AppVersion): string {
  return v.version;
}

/** 版本號下面的說明：發佈日期；自己編譯的版本註明不會自動更新。 */
export function versionDetail(v: AppVersion): string {
  if (!v.build) return t("自行編譯的版本（不會自動更新）");
  return v.date ? t("{date} 發佈", { date: v.date }) : t("正式版");
}

/** 滑鼠停在版本號上時的技術資訊（回報問題時用得到）。 */
export function versionTooltip(v: AppVersion): string {
  if (!v.build) return t("自行編譯");
  const build = t("第 {n} 次建置", { n: v.build });
  return v.commit ? `${build}・${v.commit}` : build;
}

/** 上一次檢查時，設定的管道（`asked`）、實際跟的管道（`used`，還沒有穩定版時是搶先版）與那個管道目前的版本。 */
export interface ChannelInfo {
  asked: string;
  used: "stable" | "early";
  version: string;
}

const CHANNEL_KEY = "update-channel";

export type UpdateState =
  | { kind: "idle" }
  | { kind: "downloading"; version: string; percent: number }
  | { kind: "ready"; version: string };

export class Updater {
  #d: Desktop;
  #settings: SettingsStore;
  #status: HTMLElement;
  /** 重新啟動前要做的事（例如保存草稿）。 */
  #beforeRestart: () => void;
  #state: UpdateState = { kind: "idle" };
  /** 手動檢查進行中（連按時不重複檢查）。 */
  #checking = false;
  #listeners = new Set<(s: UpdateState) => void>();

  constructor(d: Desktop, settings: SettingsStore, status: HTMLElement, beforeRestart: () => void) {
    this.#d = d;
    this.#settings = settings;
    this.#status = status;
    this.#beforeRestart = beforeRestart;
    void d.onUpdateProgress(({ downloaded, total }) => {
      if (this.#state.kind !== "downloading") return;
      this.#setState({ ...this.#state, percent: Math.floor((downloaded / total) * 100) });
    });
    this.#welcome().catch((e) => console.warn("無法顯示更新說明", e)); // i18n-ignore（開發者主控台）
    setTimeout(() => void this.backgroundCheck(), FIRST_CHECK_DELAY);
    // 之後由 app/background-checks.ts 照設定的間隔呼叫 backgroundCheck()。
  }

  version(): Promise<AppVersion> {
    return this.#d.appVersion();
  }

  get state(): UpdateState {
    return this.#state;
  }

  /** 是否正在手動檢查（設定頁的按鈕暫時不能按）。 */
  get checking(): boolean {
    return this.#checking;
  }

  /** 上一次檢查得到的更新管道資訊（設定頁「更新管道」的說明）。 */
  channel(): ChannelInfo | null {
    try {
      const v = JSON.parse(storage.load(CHANNEL_KEY) ?? "null") as ChannelInfo | null;
      return v && typeof v.version === "string" && (v.used === "stable" || v.used === "early") ? v : null;
    } catch {
      return null;
    }
  }

  #saveChannel(r: { channel?: "stable" | "early" | null; channelVersion?: string | null }): void {
    if (!r.channel || !r.channelVersion) return;
    const info: ChannelInfo = { asked: this.#settings.value.updateChannel, used: r.channel, version: r.channelVersion };
    storage.save(CHANNEL_KEY, JSON.stringify(info));
    this.#notify();
  }

  /** 換了更新管道：只查一下那個管道目前是哪一版（設定頁說明用），不跳提示。 */
  async probeChannel(): Promise<void> {
    try {
      this.#saveChannel(await this.#d.updateCheck());
    } catch {
      // 沒有網路：說明只顯示管道的意思。
    }
  }

  /** 狀態改變時通知（設定頁的版本列用）。回傳取消訂閱的函式。 */
  subscribe(fn: (s: UpdateState) => void): () => void {
    this.#listeners.add(fn);
    return () => this.#listeners.delete(fn);
  }

  #notify(): void {
    for (const fn of this.#listeners) fn(this.#state);
  }

  #setState(s: UpdateState): void {
    this.#state = s;
    this.#status.hidden = s.kind === "idle";
    if (s.kind === "downloading") this.#status.textContent = t("正在下載 {version}　{percent}%", { version: s.version, percent: s.percent });
    else if (s.kind === "ready") this.#status.textContent = t("{version} 已下載，重新啟動即可更新", { version: s.version });
    this.#notify();
  }

  /**
   * 更新後第一次開啟：說明這一版改了什麼（內容取自打包進程式的 CHANGELOG.md）。
   * 第一次使用、自行編譯的版本只記下版本，不顯示。
   */
  async #welcome(): Promise<void> {
    const current = await this.#d.appVersion();
    if (!current) return;
    // 1.2.0 以前沒有記版本；檢查過更新代表是從舊版更新上來的，不是第一次使用。
    const seen = storage.load("seen-version") ?? (storage.load("update-checked") ? "舊版" : null); // i18n-ignore（內部記號）
    storage.save("seen-version", current.version);
    if (!seen || seen === current.version || !current.build) return;
    // 更新說明只有更新後第一次開啟才用到：這時才載入，平常啟動不必多讀。
    const { default: changelog } = await import("../../CHANGELOG.md?raw");
    // 一次跳過好幾版（例如穩定版）：列出上次用的版本之後每一版的改動；上次的版本認不得（很舊的版本）時只列這一版。
    const all = changelogVersions(changelog);
    const from = /^\d+\.\d+\.\d+$/.test(seen) ? seen : null;
    const { changes, count } = from
      ? notesBetween(all.slice(0, MAX_VERSIONS), from, current.version)
      : { changes: all.find((v) => v.version === current.version)?.notes ?? "", count: 1 };
    if (!changes) return;
    await showRelease({
      title: t("已更新到 {version}", { version: current.version }),
      subtitle: count > 1 ? t("從 {from} 到這一版（{n} 個版本）改了這些：", { from: from ?? "", n: count }) : t("這一版改了這些："),
      changes,
      buttons: [{ id: "ok", label: t("知道了"), primary: true }],
    });
  }

  /**
   * 背景檢查（啟動後、照設定的間隔、系統匣的「立即檢查」）：距離上次檢查不到一個間隔就不再問（`now` 例外）。
   * 有新版時，oMarker 在前景就顯示提示，在背景或系統匣就跳出系統通知（同一版只通知一次）。
   */
  async backgroundCheck(now = false): Promise<void> {
    if (!this.#settings.value.autoUpdate || this.#state.kind !== "idle") return;
    const last = Number(storage.load("update-checked")) || 0;
    const interval = Number(this.#settings.value.updateCheck) * 60 * 60_000;
    // 計時器不會剛好準時：差一分鐘以內也算到了。
    if (!now && Date.now() - last < interval - 60_000) return;
    try {
      const result = await this.#d.updateCheck();
      const { latest } = result;
      storage.save("update-checked", String(Date.now()));
      this.#saveChannel(result);
      if (!latest || String(latest.build) === storage.load("update-skipped")) return;
      if (document.hidden || !document.hasFocus()) {
        if (storage.load("update-notified") === String(latest.build)) return;
        storage.save("update-notified", String(latest.build));
        void this.#d.notifyAppUpdate(latest.version).catch(() => {});
        return;
      }
      // 自動檢查不直接跳出視窗打斷工作，先用通知提醒；同一版只提醒一次（每 10 分鐘檢查也不會一直跳）。
      if (storage.load("update-toasted") === String(latest.build)) return;
      storage.save("update-toasted", String(latest.build));
      const text = latest.notes
        ? t("有新版本 {version}：{notes}", { version: latest.version, notes: latest.notes })
        : t("有新版本 {version}", { version: latest.version });
      toast(text, {
        duration: 30000,
        action: { label: t("看看新功能"), primary: true, run: () => void this.#offer(latest) },
      });
    } catch (e) {
      // 沒有網路時不打擾使用者，下次再試。
      console.warn("檢查更新失敗", e); // i18n-ignore（開發者主控台）
    }
  }

  /** 手動檢查（指令面板、設定）。 */
  async check(): Promise<void> {
    if (this.#state.kind === "ready") {
      this.#offerRestart();
      return;
    }
    if (this.#state.kind === "downloading") {
      toast(t("正在下載 {version}（{percent}%）…", { version: this.#state.version, percent: this.#state.percent }));
      return;
    }
    // 上一次檢查還沒結果時不再送出（連按、指令面板重複執行）。
    if (this.#checking) {
      announce(t("正在檢查更新…"));
      return;
    }
    this.#checking = true;
    this.#notify();
    let slow: { dismiss(): void } | null = null;
    const timer = setTimeout(() => {
      slow = busy(t("正在檢查有沒有新版本…"), { duration: 60000 });
    }, SLOW_CHECK);
    const done = () => {
      clearTimeout(timer);
      slow?.dismiss();
      this.#checking = false;
      this.#notify();
    };
    try {
      const result = await this.#d.updateCheck().finally(done);
      const { current, latest } = result;
      storage.save("update-checked", String(Date.now()));
      this.#saveChannel(result);
      if (!current.updatable) {
        toast(t("這個版本是自行編譯的，不支援自動更新。"), { duration: 6000 });
      } else if (latest) {
        storage.remove("update-skipped");
        await this.#offer(latest);
      } else {
        toast(t("已經是最新版本（{version}）。", { version: versionLabel(current) }), { tone: "success" });
      }
    } catch (e) {
      toast(t("無法檢查更新：{error}", { error: e instanceof Error ? e.message : String(e) }), { tone: "error", duration: 8000 });
    }
  }

  /** 列出新版改了什麼，詢問要不要更新。 */
  /** 從「有新版本」的系統通知回來：直接問要不要更新（和手動檢查一樣）。 */
  fromNotification(): void {
    void this.check();
  }

  async #offer(m: UpdateManifest): Promise<void> {
    // 有壓縮過的下載時，實際下載的是它（原生端在它不能用時才下載原檔）。
    const bytes = m.packed && m.packed.size > 0 && m.packed.size < m.size ? m.packed.size : m.size;
    const size = `${(bytes / 1024 / 1024).toFixed(1)} MB`;
    // 跳過好幾版時（例如穩定版）：列出目前版本之後每一版的改動（更新資訊附了最近幾版的說明）。
    const current = (await this.#d.appVersion().catch(() => null))?.version;
    const between = current && m.history?.length ? notesBetween(m.history, current, m.version) : { changes: "", count: 0 };
    const choice = await showRelease({
      title: t("有新版本 {version}", { version: m.version }),
      subtitle: [
        between.count > 1 && current && t("包含 {from} 之後 {n} 個版本的改動", { from: current, n: between.count }),
        m.date && t("{date} 發佈", { date: m.date }),
        t("下載 {size}", { size }),
        t("更新時未存檔的內容會保留"),
      ]
        .filter(Boolean)
        .join("・"),
      changes: between.count > 1 ? between.changes : m.changes,
      summary: m.notes,
      buttons: [
        { id: "skip", label: t("略過這一版") },
        { id: "later", label: t("稍後") },
        { id: "install", label: t("下載並更新"), primary: true },
      ],
    });
    if (choice === "install") await this.#install(m);
    // 略過的版本，自動檢查時不再提醒（手動檢查仍然會顯示）。
    else if (choice === "skip") storage.save("update-skipped", String(m.build));
  }

  async #install(m: UpdateManifest): Promise<void> {
    if (this.#state.kind !== "idle") return;
    this.#setState({ kind: "downloading", version: m.version, percent: 0 });
    try {
      await this.#d.updateInstall();
      this.#setState({ kind: "ready", version: m.version });
      this.#offerRestart();
    } catch (e) {
      this.#setState({ kind: "idle" });
      toast(t("更新失敗：{error}", { error: e instanceof Error ? e.message : String(e) }), { tone: "error", duration: 12000 });
    }
  }

  #offerRestart(): void {
    if (this.#state.kind !== "ready") return;
    toast(t("{version} 已下載完成，重新啟動就會使用新版（未存檔的內容會保留）。", { version: this.#state.version }), {
      duration: 60000,
      action: { label: t("立即重新啟動"), primary: true, run: () => this.restart() },
    });
  }

  /** 重新啟動並套用已下載的新版。 */
  restart(): void {
    if (this.#state.kind !== "ready") return;
    this.#beforeRestart();
    void this.#d.updateRestart();
  }
}
