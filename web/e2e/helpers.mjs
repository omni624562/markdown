/**
 * 端對端測試共用的工具：用 Playwright 開啟建置好的 dist/。
 *
 * 不啟動伺服器：攔截瀏覽器的請求，直接回應 dist/ 裡的檔案；其他網址一律擋掉（也確認不會連到外部）。
 * `open({ desktop })` 會在頁面載入前放一個假的 Tauri 介面（`window.__TAURI__`），用來測試桌面版才有的畫面：
 * 原生指令的回應由 `desktop` 決定（也可以用 `{ $by: 參數名稱, values }` 依參數回應，參數名稱可以用「.」往裡面取，
 * 例如 `filter.iterations`；陣列用逗號接起來當鍵，空陣列是空字串、`{ $delay: 毫秒, value }` 慢一點回應、
 * `{ $error: 訊息 }` 回應失敗），呼叫過的指令與參數記在 `window.__fake.calls`，
 * 測試可以用 `window.__fake.emit(事件, 內容)` 模擬原生端送來的事件。
 * 終端機頁面（`open({ desktop, page: "terminal.html" })`）不收聽事件，原生端的資料只從它交給 `term_ready` 的
 * Channel 送來：用 `window.__fake.channel(種類, 內容)` 模擬（送給最近一次當作參數傳給指令的 Channel）。
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { extname, join } from "node:path";
import { after, before } from "node:test";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const DIST = fileURLToPath(new URL("../dist/", import.meta.url));
const ORIGIN = "http://omarker.test";
const TYPES = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".wasm": "application/wasm",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf",
};

let browser;
before(async () => {
  assert.ok(existsSync(join(DIST, "index.html")), "請先執行 npm run build");
  // 瀏覽器不在 Playwright 預設位置的機器（例如已經裝好 Chromium 的容器）：用環境變數指定執行檔，不用改這個檔案。
  const executablePath = process.env.OMARKER_E2E_CHROMIUM;
  browser = await chromium.launch(executablePath ? { executablePath } : {});
});
after(() => browser?.close());

/** 假的原生端：啟動時一定會呼叫的指令先給合理的預設值，其餘回傳 null。 */
function fakeTauri(respond) {
  const DEFAULTS = {
    ai_tools: { claude: null, codex: null },
    app_version: { version: "0.0.0", build: null, commit: null, updatable: false },
    projects_list: [],
    dav_connections: [],
    term_layout: false,
    custom_title_bar: false,
    recent: { files: [], folders: [] },
    list_fonts: [],
  };
  const listeners = new Map();
  const calls = [];
  // 每個指令可以有一串回應（依序用掉，最後一個重複用）。
  const queues = new Map(Object.entries(respond).map(([k, v]) => [k, Array.isArray(v) ? [...v] : [v]]));
  class Channel {
    onmessage = null;
    // 和 Tauri 一樣，傳給原生端時只送出編號。
    toJSON() {
      return "__CHANNEL__:fake";
    }
  }
  /** 當作參數傳給指令的 Channel（最後一個是最新的）。 */
  const channels = [];
  window.__fake = {
    calls,
    emit(event, payload) {
      for (const fn of listeners.get(event) ?? []) fn({ payload });
    },
    /** 換掉某個指令之後的回應（例如背景檢查的下一次多了一張新指派的工作項目）。 */
    respond(cmd, ...values) {
      queues.set(cmd, values);
    },
    /** 收聽過的事件名稱。 */
    listened: () => [...listeners.keys()],
    channel(event, payload) {
      const ch = channels.at(-1);
      if (!ch) throw new Error("還沒有 Channel 傳給原生端");
      ch.onmessage?.({ event, payload });
    },
  };
  window.__TAURI__ = {
    core: {
      async invoke(cmd, args) {
        if (args && typeof args === "object") channels.push(...Object.values(args).filter((v) => v instanceof Channel));
        calls.push({ cmd, args: args ?? null });
        const value = await window.__TAURI__.core.answer(cmd, args);
        // 測試大多在一開始的空白文件裡寫 Markdown：新文件的格式先設成 Markdown（正式的預設是純文字，
        // 要測預設值時用 `open({ newDocDefault: true })`）。測試自己指定了 `newDocKind` 的照測試的。
        if (cmd !== "load_settings" || window.__newDocDefault || (value !== null && typeof value !== "string")) return value;
        try {
          return JSON.stringify({ newDocKind: "markdown", ...JSON.parse(value ?? "{}") });
        } catch {
          return value; // 測試故意給壞掉的設定
        }
      },
      async answer(cmd, args) {
        const queue = queues.get(cmd);
        if (!queue) return cmd in DEFAULTS ? DEFAULTS[cmd] : null;
        let next = queue.length > 1 ? queue.shift() : queue[0];
        // `{ $base64: "…" }`：回傳二進位內容（ArrayBuffer，例如讀取 Word 檔）。
        const bytes = (v) => (v && typeof v === "object" && "$base64" in v ? Uint8Array.from(atob(v.$base64), (c) => c.charCodeAt(0)).buffer : v);
        // `{ $by: "id", values: { 42: … } }`：依參數決定回應（例如依工作項目編號）。
        // `$by: "filter.iterations"`：往參數裡面取（依篩選條件的其中一項回應）。
        if (next && typeof next === "object" && "$by" in next) {
          const arg = String(next.$by)
            .split(".")
            .reduce((v, k) => v?.[k], args);
          // 選到的回應本身可以再是 `{ $delay … }`、`{ $error … }`（那個參數的回應比較慢、失敗）。
          next = next.values[String(arg)] ?? null;
          if (!(next && typeof next === "object" && ("$delay" in next || "$error" in next))) return bytes(next);
        }
        if (next && typeof next === "object" && "$base64" in next) return bytes(next);
        // `{ $delay: 毫秒, value }`：慢一點才回應（模擬伺服器很慢）；`{ $error: 訊息 }`：失敗（模擬連不上）。
        if (next && typeof next === "object" && "$delay" in next) {
          await new Promise((r) => setTimeout(r, next.$delay));
          if ("$error" in next) throw next.$error;
          return next.value ?? null;
        }
        if (next && typeof next === "object" && "$error" in next) throw next.$error;
        return next;
        return cmd in DEFAULTS ? DEFAULTS[cmd] : null;
      },
      // 和 Windows 上的 Tauri 一樣：mdimg 協定的網址是 http://mdimg.localhost/<路徑>（CSP 允許這個來源）。
      convertFileSrc: (p, scheme = "asset") => `http://${scheme}.localhost/${encodeURIComponent(p)}`,
      Channel,
    },
    event: {
      async listen(event, fn) {
        if (!listeners.has(event)) listeners.set(event, []);
        listeners.get(event).push(fn);
        return () => {};
      },
      async emit() {},
    },
  };
}

/**
 * 把 `new Date()`、`Date.now()` 固定在一個時間（其餘照舊）。不用 Playwright 的 clock：它在 sandbox 的 iframe 裡會留下錯誤訊息。
 * 撥過的時間記在 localStorage，重新載入之後還是那個時間。
 */
function fixedNow(start) {
  const Real = Date;
  const KEY = "__e2e-now";
  let now = Number(localStorage.getItem(KEY)) || start;
  function Fixed(...args) {
    if (!new.target) return new Real(now).toString();
    return args.length ? new Real(...args) : new Real(now);
  }
  Fixed.prototype = Real.prototype;
  Fixed.now = () => now;
  Fixed.parse = Real.parse;
  Fixed.UTC = Real.UTC;
  window.Date = Fixed;
  window.__setNow = (ms) => {
    now = ms;
    localStorage.setItem(KEY, String(ms));
  };
}

/** 把頁面裡的「現在」撥到 `time`（要先用 `open({ now })` 開）。 */
export const setNow = (page, time) => page.evaluate((ms) => window.__setNow(ms), new Date(time).getTime());

/**
 * 開一個新頁面；回傳頁面、頁面上的錯誤，以及被擋下的外部請求。
 * `desktop` 是假原生端的回應（指令名稱 → 回傳值，或依序回傳的陣列）；不給就是網頁版。
 * `page: "terminal.html"` 開終端機的頁面（桌面版的終端機 webview），等 `ready` 選到的元素出現。
 */
export async function open({ desktop, android, settings, newDocDefault = false, viewport = { width: 1280, height: 800 }, page: path = "index.html", ready = ".cm-editor .cm-content", timezoneId, now, deviceScaleFactor } = {}) {
  // `timezoneId`：測試和時區有關的顯示（例如工作項目的日期）時固定時區。
  const context = await browser.newContext({ viewport, locale: "zh-TW", ...(timezoneId ? { timezoneId } : {}), ...(deviceScaleFactor ? { deviceScaleFactor } : {}) });
  // `deviceScaleFactor`：螢幕的縮放比例（1.5 是 150%）。
  // `now`：把頁面裡的「現在」固定在這個時間（計時器照常走）；之後用 `setNow(page, 時間)` 往後撥（例如到期提醒）。
  if (now) await context.addInitScript(fixedNow, new Date(now).getTime());
  // 網頁版、Android 版的設定存在瀏覽器裡：先放好。
  // 新文件的格式：測試大多在一開始的空白文件裡寫 Markdown，所以先設成 Markdown；`newDocDefault: true` 用正式的預設（純文字）。
  if (newDocDefault) await context.addInitScript(() => (window.__newDocDefault = true));
  if (settings) await context.addInitScript(([s, seed]) => localStorage.setItem("md-editor:settings", JSON.stringify(seed ? { newDocKind: "markdown", ...s } : s)), [settings, !newDocDefault]);
  // 測試沒有給設定：只在還沒有設定時放（重新載入時不要蓋掉頁面自己存的設定）。
  else if (!newDocDefault) {
    await context.addInitScript(() => {
      try {
        localStorage.getItem("md-editor:settings") ?? localStorage.setItem("md-editor:settings", JSON.stringify({ newDocKind: "markdown" }));
      } catch {
        // sandbox 的 iframe（PDF 檢視器）裡不能用 localStorage：那裡也用不到設定。
      }
    });
  }
  // Android 版：有 `window.__TAURI__`，但原生端只有助理等少數指令（見 platform.ts）。
  if (android) await context.addInitScript(() => (window.__OMARKER_ANDROID__ = true));
  if (desktop || android) await context.addInitScript(fakeTauri, desktop ?? (android === true ? {} : android));
  const page = await context.newPage();
  const errors = [];
  const external = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text());
  });
  await context.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== ORIGIN) {
      external.push(url.href);
      return route.abort();
    }
    const file = join(DIST, decodeURIComponent(url.pathname));
    if (!existsSync(file) || url.pathname.endsWith("/")) return route.fulfill({ status: 404, body: "" });
    return route.fulfill({ status: 200, contentType: TYPES[extname(file)] ?? "application/octet-stream", body: readFileSync(file) });
  });
  await page.goto(`${ORIGIN}/${path}`);
  await page.waitForSelector(ready);
  return { page, context, errors, external };
}

/** 把編輯器的內容換成 `text`。 */
export async function setText(page, text) {
  // 點第一行（左上角）：空白文件中間有「開始」頁的提示，點正中央可能點到提示而不是編輯區。
  await page.click(".cm-content", { position: { x: 4, y: 4 } });
  await page.keyboard.press("Control+A");
  await page.keyboard.press("Delete");
  await page.keyboard.insertText(text);
  // 空白文件打了字之後分頁列才出現，會把編輯區往下推：等它出現，之後量到的位置才不會再變
  // （電腦忙的時候它出現得比較晚，量完才被推開的話位置就對不上）。
  if (text.trim()) await page.waitForFunction(() => !document.querySelector("#tab-bar")?.classList.contains("blank"));
}

/** 用指令面板執行一個指令（輸入 `query`，選第一個結果）。 */
export async function runCommand(page, query) {
  await page.click(".cm-content");
  await page.keyboard.press("Control+Shift+P");
  const input = page.locator("dialog[open] input").first();
  await input.waitFor();
  await input.fill(query);
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => !document.querySelector("dialog[open].palette, dialog[open] .palette"));
}

/** 假原生端被呼叫過的指令。 */
export const calls = (page) => page.evaluate(() => window.__fake.calls);

/**
 * 設定裡某個服務的頁（Azure DevOps、GitHub、AI 協作…）：從「連線與 AI」那張卡片的「設定…」進去。
 * 左邊直接列著那一頁時（網頁版、手機版面）就直接點。設定要先開著。
 */
export async function settingsService(page, name) {
  const dialog = page.locator("dialog.settings[open]");
  // 等分類列出來再看（剛按下快速鍵時還沒有）；名稱要完全一樣（「Git」不是「GitHub」）。
  await dialog.locator("[role=tab]").first().waitFor();
  const tab = dialog.getByRole("tab", { name, exact: true, includeHidden: true }).first();
  if (await tab.isVisible()) return tab.click();
  await dialog.locator("[role=tab]", { hasText: "連線與 AI" }).click();
  await dialog.locator(".service-card", { has: page.locator("strong", { hasText: new RegExp(`^${name}$`) }) }).getByRole("button", { name: "設定" }).click();
}
