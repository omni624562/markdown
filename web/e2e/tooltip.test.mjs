/**
 * 滑鼠提示（ui/tooltip.ts）：停在有 title 的按鈕上很快就出現自己畫的提示（不等瀏覽器內建的），
 * 多行時第一行粗體；移開、按下時收起來，title 放回去。
 * 用假的原生端（見 helpers.mjs）。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { open } from "./helpers.mjs";

test("停在按鈕上 0.3 秒左右出現提示；移開收起、title 放回去；沿著工具列看下一個馬上出現", async () => {
  const { page, context, errors } = await open({ desktop: {} });
  // 先標上編號：指著時 title 會暫時拿掉，用 [title] 找會換成別的按鈕。只挑圖示按鈕（有字的按鈕提示重複時不顯示）。
  await page.evaluate(() => [...document.querySelectorAll("button[title]")].filter((b) => b.checkVisibility() && !b.textContent.trim()).slice(0, 2).forEach((b, i) => (b.dataset.n = String(i))));
  const first = page.locator('button[data-n="0"]');
  const title = await first.getAttribute("title");
  assert.ok(title);
  const tip = page.locator(".app-tip:popover-open");
  const start = Date.now();
  await first.hover();
  await tip.waitFor({ timeout: 2000 });
  assert.ok(Date.now() - start < 1000, `出現得太慢：${Date.now() - start}ms`);
  assert.equal((await tip.textContent()).replace(/\s+/g, ""), title.replace(/\s+/g, ""));
  assert.equal(await first.getAttribute("title"), null, "指著時暫時拿掉，不讓內建的提示跳出來");
  // 移到別的地方：收起來，title 放回去。
  await page.mouse.move(640, 500);
  await tip.waitFor({ state: "detached" }).catch(() => {});
  assert.equal(await page.locator(".app-tip:popover-open").count(), 0);
  assert.equal(await first.getAttribute("title"), title);
  // 剛看過提示，換一個按鈕馬上出現。
  await first.hover();
  await tip.waitFor();
  const second = page.locator('button[data-n="1"]');
  const secondTitle = await second.getAttribute("title");
  await second.hover();
  await page.waitForFunction((t) => document.querySelector(".app-tip:popover-open")?.textContent.replace(/\s+/g, "") === t.replace(/\s+/g, ""), secondTitle, { timeout: 200 });
  // 按下滑鼠：收起來（放開前就看，放開後按鈕的動作可能讓滑鼠落到別的按鈕上）。
  await page.mouse.down();
  assert.equal(await page.locator(".app-tip:popover-open").count(), 0);
  await page.mouse.up();
  assert.deepEqual(errors, []);
  await context.close();
});

test("多行的提示：第一行粗體，其餘是說明", async () => {
  const { page, context, errors } = await open({ desktop: {} });
  await page.evaluate(() => {
    const b = document.createElement("button");
    b.id = "multi";
    b.textContent = "Re";
    b.title = "發佈專案\n專案：產品\n人：所有人";
    b.style.cssText = "position:fixed;left:300px;top:300px;z-index:99";
    document.body.append(b);
  });
  await page.locator("#multi").hover();
  const tip = page.locator(".app-tip:popover-open");
  await tip.waitFor();
  assert.equal(await tip.locator(".app-tip-title").textContent(), "發佈專案");
  assert.equal(await tip.locator(".app-tip-body").textContent(), "專案：產品\n人：所有人");
  const box = await tip.boundingBox();
  const btn = await page.locator("#multi").boundingBox();
  assert.ok(box.y > btn.y + btn.height, "放在按鈕下方");
  assert.deepEqual(errors, []);
  await context.close();
});

test("提示大半是看得到的字時不顯示，內建的也不出現（截掉的標題也是）", async () => {
  const { page, context, errors } = await open({ desktop: {} });
  await page.evaluate(() => {
    const add = (id, top, html, title) => {
      const b = document.createElement("div");
      b.id = id;
      b.innerHTML = html;
      b.title = title;
      b.style.cssText = `position:fixed;left:300px;top:${top}px;z-index:99;width:120px`;
      document.body.append(b);
    };
    add("same", 300, "Bug 7 ・ 王小明<br>修好 登入頁", "#7：修好登入頁");
    add("cut", 360, '<span style="display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">修好登入頁、註冊頁與忘記密碼頁的版面</span>', "修好登入頁、註冊頁與忘記密碼頁的版面");
  });
  for (const id of ["same", "cut"]) {
    const title = await page.locator(`#${id}`).getAttribute("title");
    await page.locator(`#${id}`).hover();
    await page.waitForTimeout(700);
    assert.equal(await page.locator(".app-tip:popover-open").count(), 0, id);
    assert.equal(await page.locator(`#${id}`).getAttribute("title"), null, "指著時照樣拿掉，內建的提示不會跳出來");
    await page.mouse.move(10, 600);
    assert.equal(await page.locator(`#${id}`).getAttribute("title"), title);
  }
  assert.deepEqual(errors, []);
  await context.close();
});

test("選單開著時，指著它的按鈕不顯示提示（會蓋住選單）；關上後照常", async () => {
  const { page, context, errors } = await open({ desktop: {} });
  await page.evaluate(() => {
    const b = document.createElement("button");
    b.id = "menu-btn";
    b.innerHTML = "<span>▾</span>";
    b.title = "篩選第 B 欄…";
    b.setAttribute("aria-haspopup", "true");
    b.setAttribute("aria-expanded", "false");
    b.addEventListener("click", () => b.setAttribute("aria-expanded", String(b.getAttribute("aria-expanded") !== "true")));
    b.style.cssText = "position:fixed;left:300px;top:300px;z-index:99;padding:12px";
    document.body.append(b);
  });
  const tip = page.locator(".app-tip:popover-open");
  await page.click("#menu-btn");
  // 按了之後滑鼠在按鈕裡稍微移動。
  await page.mouse.move(303, 303);
  await page.mouse.move(306, 306);
  await page.waitForTimeout(600);
  assert.equal(await tip.count(), 0);
  await page.click("#menu-btn");
  await page.mouse.move(10, 600);
  await page.hover("#menu-btn");
  await tip.waitFor();
  assert.deepEqual(errors, []);
  await context.close();
});
