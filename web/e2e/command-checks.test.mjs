/**
 * 指令的一致性（防止選單和快速鍵越長越亂）：
 * - 同一組快速鍵只屬於一個指令（內建就依文件類型錯開的例外，要列在 SHARED_KEYS 並說明）；
 * - 指令面板裡沒有兩個同名的指令；
 * - 「☰」主選單的每一層裡沒有兩個同名的項目；
 * - 每個指令都有看得到的入口：指令面板列出所有目前能用的指令（不會被藏起來）。
 * 用假的原生端（見 helpers.mjs），開著資料夾、Git 儲存庫、連上 Azure DevOps，讓大部分的指令都能用。
 * 先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { open } from "./helpers.mjs";

const ROOT = { kind: "folder", path: "/notes", name: "notes" };
const DESKTOP = {
  startup_target: ROOT,
  list_dir: { $by: "path", values: { "/notes": [{ name: "a.md", path: "/notes/a.md", isDir: false }] } },
  git_status: {
    available: true,
    repo: true,
    trusted: true,
    branch: { name: "main", upstream: null, ahead: 0, behind: 0 },
    changes: [],
    remote: null,
    merging: false,
  },
  ado_account: { url: "https://ado.test/c", name: "王小明" },
};

/**
 * 內建就共用同一組快速鍵的指令：各自只在不同的文件裡能用，不會同時出現。
 * 新增例外時寫清楚為什麼不會撞到。
 */
const SHARED_KEYS = [
  // JSON 文件裡是「格式化 JSON」，Markdown 裡是「對齊所有表格」。
  ["format-json", "format-tables"],
];

/** 快速鍵一覽：每個有快速鍵的指令（不論現在能不能用）的 id、名稱與按法。 */
async function shortcutRows(page) {
  await page.keyboard.press("Control+Shift+P");
  await page.locator("dialog[open] input").first().fill("快速鍵一覽");
  await page.keyboard.press("Enter");
  await page.locator("dialog[open] .shortcut-key").first().waitFor();
  const rows = await page.evaluate(() =>
    [...document.querySelectorAll("dialog[open] .shortcut-key[data-id]")]
      .filter((b) => b.querySelector("kbd"))
      .map((b) => ({ id: b.dataset.id, title: b.closest("tr").cells[0].textContent, keys: b.textContent.trim() })),
  );
  await page.keyboard.press("Escape");
  return rows;
}

test("同一組快速鍵只屬於一個指令（依文件類型錯開的例外列在 SHARED_KEYS）", async () => {
  const { page, context, errors } = await open({ desktop: DESKTOP });
  await page.locator("#files-head").waitFor();
  const rows = await shortcutRows(page);
  assert.ok(rows.length > 30, `快速鍵一覽應該列出很多指令，只讀到 ${rows.length} 個`);
  const allowed = (ids) => SHARED_KEYS.some((pair) => ids.every((id) => pair.includes(id)));
  const byKeys = Map.groupBy(rows, (r) => r.keys);
  const dup = [...byKeys].filter(([, rs]) => rs.length > 1 && !allowed(rs.map((r) => r.id)));
  assert.deepEqual(
    dup.map(([k, rs]) => `${k}：${rs.map((r) => `${r.title}（${r.id}）`).join("、")}`),
    [],
    "同一組快速鍵綁了兩個指令",
  );
  // 例外的那幾個不會同時能用（Markdown 文件裡只有其中一個）。
  const palette = await paletteTitles(page);
  for (const pair of SHARED_KEYS) {
    const titles = pair.map((id) => rows.find((r) => r.id === id)?.title).filter(Boolean);
    assert.ok(titles.filter((x) => palette.includes(x)).length <= 1, `${titles.join("、")} 同時能用`);
  }
  assert.deepEqual(errors, []);
  await context.close();
});

/** 沒有輸入時的指令面板：每個指令的名稱。 */
async function paletteTitles(page) {
  await page.keyboard.press("Control+Shift+P");
  await page.locator("dialog[open] [role=option]").first().waitFor();
  const titles = await page.evaluate(() => [...document.querySelectorAll("dialog[open] [role=option] .palette-title")].map((e) => e.textContent));
  await page.keyboard.press("Escape");
  return titles;
}

test("指令面板沒有同名的指令；「☰」的每一層沒有同名的項目，也都找得到", async () => {
  const { page, context, errors } = await open({ desktop: DESKTOP });
  await page.locator("#files-head").waitFor();
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "git_status"));
  await page.waitForTimeout(300);

  const titles = await paletteTitles(page);
  assert.ok(titles.length > 50, `指令面板只列出 ${titles.length} 個指令`);
  const twice = [...Map.groupBy(titles, (x) => x)].filter(([, v]) => v.length > 1).map(([k]) => k);
  assert.deepEqual(twice, [], "指令面板裡有同名的指令");

  await page.click("#main-menu");
  await page.locator("#main-menu-popover").waitFor();
  const menus = await page.evaluate(() =>
    [...document.querySelectorAll(".menu")].map((m) => ({
      label: m.id || m.closest("[id]")?.id || "",
      items: [...m.querySelectorAll(":scope > button")].map((b) => b.querySelector(":scope > span")?.textContent ?? b.textContent.trim()),
    })),
  );
  assert.ok(menus.length > 3, "☰ 和它的子選單");
  for (const m of menus) {
    const same = [...Map.groupBy(m.items, (x) => x)].filter(([, v]) => v.length > 1).map(([k]) => k);
    assert.deepEqual(same, [], `「☰」的同一層裡有同名的項目：${m.items.join("、")}`);
  }
  await page.keyboard.press("Escape");
  assert.deepEqual(errors, []);
  await context.close();
});
