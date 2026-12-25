/**
 * 被截掉的名稱找得回來：分頁放不下時截掉的是名稱的前段，結尾留著（同一個開頭的檔名才分得出來）；
 * 名稱真的被截掉時滑鼠移上去顯示完整的；清單上方那一行到上限時，數字後面馬上講還有更多沒列出來。
 * 先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { open } from "./helpers.mjs";

const NAMES = ["會議紀錄-2026-10-產品團隊的每週例會", "會議紀錄-2026-11-產品團隊的設計檢討", "會議紀錄-2026-12-產品團隊的上線回顧", "會議紀錄-2026-12-產品團隊的年度規劃"];

test("同一個開頭的分頁：放不下時結尾還看得到、各不相同；被截掉的滑鼠移上去看得到完整的名稱", async () => {
  const { page, context, errors } = await open();
  await page.setViewportSize({ width: 760, height: 560 });
  await page.locator(".cm-content").waitFor();
  for (const n of [...NAMES, "週報"]) {
    await page.locator(".cm-content").focus();
    await page.keyboard.insertText(`# ${n}`);
    await page.keyboard.press("Control+Alt+N");
  }
  await page.waitForFunction(() => document.querySelectorAll("#tab-bar .tab").length >= 6);
  const tabs = await page.evaluate(() =>
    [...document.querySelectorAll("#tab-bar .tab")].map((tab) => {
      const head = tab.querySelector(".tab-name-head");
      const tail = tab.querySelector(".tab-name-tail");
      const box = tab.querySelector(".tab-name").getBoundingClientRect();
      const r = tail?.getBoundingClientRect();
      return { name: tab.querySelector(".tab-name").textContent, tail: tail?.textContent ?? null, tailShown: !!r && r.width > 0 && r.right <= box.right + 0.5, cut: head.scrollWidth > head.clientWidth + 1 };
    }),
  );
  const long = tabs.filter((x) => x.name.startsWith("會議紀錄"));
  assert.deepEqual(long.map((x) => x.name), NAMES, "分頁上的文字沒有變");
  assert.deepEqual(long.map((x) => x.tail), ["每週例會", "設計檢討", "上線回顧", "年度規劃"]);
  for (const x of long) {
    assert.equal(x.cut, true, `${x.name}：放不下`);
    assert.equal(x.tailShown, true, `${x.name}：結尾看得到`);
  }
  // 短的名稱不拆，也沒被截掉。
  const short = tabs.find((x) => x.name === "週報");
  assert.deepEqual([short.tail, short.cut], [null, false]);

  const tip = page.locator(".app-tip:popover-open");
  await page.locator("#tab-bar .tab", { hasText: "年度規劃" }).locator(".tab-name").hover();
  await tip.waitFor();
  assert.match(await tip.textContent(), /會議紀錄-2026-12-產品團隊的年度規劃/);
  assert.deepEqual(errors, []);
  await context.close();
});

test("工作項目清單到 100 個的上限：數字後面馬上講「最近更新的，還有更多沒列出來」（預設的篩選也講）", async () => {
  const item = (i) => ({
    id: 1000 + i, title: `整理第 ${i + 1} 份文件`, state: "Active", kind: "Task", project: "產品", assignedTo: "王小明",
    changed: "2026-12-02T08:00:00Z", priority: 2, area: "產品", webUrl: `https://ado.test/c/產品/_workitems/edit/${1000 + i}`,
  });
  const { page, context, errors } = await open({
    desktop: { ado_account: { url: "https://ado.test/c", name: "王小明" }, ado_work_items: [Array.from({ length: 100 }, (_, i) => item(i))] },
  });
  await page.click("#side-tab-workitems");
  const status = page.locator("#workitems-host .workitems-status");
  await page.waitForFunction(() => /100/.test(document.querySelector("#workitems-host .workitems-status")?.textContent ?? ""));
  assert.equal(await status.textContent(), "100 個最近更新的，還有更多沒列出來");
  assert.deepEqual(errors, []);
  await context.close();
});
