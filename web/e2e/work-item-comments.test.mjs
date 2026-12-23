/**
 * Azure DevOps 工作項目的留言：自己的留言可以編輯、刪除（用假的原生端，見 helpers.mjs）。
 * 先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { calls, open } from "./helpers.mjs";

const ITEM = {
  id: 42,
  title: "修正登入",
  state: "Active",
  kind: "Task",
  project: "產品",
  assignedTo: "王小明",
  changed: "2026-10-30T00:00:00Z",
  priority: 2,
  webUrl: "https://ado.test/c/產品/_workitems/edit/42",
};
const DETAIL = {
  ...ITEM,
  createdBy: "王小明",
  area: "產品",
  iteration: "產品",
  tags: [],
  description: "<p>說明</p>",
  details: null,
  rev: 3,
  relations: [],
  attachments: [],
  comments: [
    { id: 7, author: "王小明", created: "2026-10-28T01:00:00Z", text: "<p>我的留言</p>" },
    { id: 8, author: "李大同", created: "2026-10-29T01:00:00Z", text: "<p>別人的留言</p>" },
  ],
};

async function openItem(page) {
  // 桌面版沒有開著的文件時是歡迎畫面（沒有編輯器），直接按快速鍵。
  await page.keyboard.press("Control+P");
  await page.locator("dialog[open] input").first().fill("#42");
  await page.locator("dialog[open] [role=option]").first().waitFor();
  await page.keyboard.press("Enter");
  await page.waitForSelector(".ado-comment[data-index]");
}

const desktop = {
  ado_account: { url: "https://ado.test/c", name: "王小明" },
  ado_work_item: DETAIL,
};

test("留言：只有自己的留言有編輯、刪除；改完用 Markdown 轉成 HTML 送出", async () => {
  const { page, context, errors } = await open({ desktop });
  await openItem(page);
  const mine = page.locator(".ado-comment[data-index='0']");
  const theirs = page.locator(".ado-comment[data-index='1']");
  assert.equal(await mine.locator(".ado-comment-tools button").count(), 2);
  assert.equal(await theirs.locator(".ado-comment-tools button").count(), 0);
  await mine.hover();
  await mine.locator("button[aria-label='編輯留言']").click();
  const box = mine.locator(".ado-comment-edit .md-field .cm-content");
  assert.equal(await box.evaluate((el) => el.closest(".md-field").value), "我的留言");
  await box.fill("改過的**留言**");
  await box.press("Control+Enter");
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "ado_comment_update"));
  const sent = (await calls(page)).find((c) => c.cmd === "ado_comment_update").args;
  assert.equal(sent.project, "產品");
  assert.equal(sent.id, 42);
  assert.equal(sent.commentId, 7);
  assert.match(sent.html, /<strong>留言<\/strong>/);
  assert.deepEqual(errors, []);
  await context.close();
});

test("留言：刪除前先確認，取消就不刪", async () => {
  const { page, context, errors } = await open({ desktop });
  await openItem(page);
  const mine = page.locator(".ado-comment[data-index='0']");
  await mine.hover();
  await mine.locator("button[aria-label='刪除留言']").click();
  await page.locator("dialog[open] button", { hasText: "取消" }).click();
  assert.ok(!(await calls(page)).some((c) => c.cmd === "ado_comment_delete"));
  await mine.hover();
  await mine.locator("button[aria-label='刪除留言']").click();
  await page.locator("dialog[open] button", { hasText: "刪除" }).click();
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "ado_comment_delete"));
  const sent = (await calls(page)).find((c) => c.cmd === "ado_comment_delete").args;
  assert.deepEqual(sent, { project: "產品", id: 42, commentId: 7 });
  assert.deepEqual(errors, []);
  await context.close();
});

test("留言：伺服器不支援編輯（TFS 2019，留言沒有編號）時不顯示按鈕", async () => {
  const old = { ...DETAIL, comments: DETAIL.comments.map((c) => ({ ...c, id: null })) };
  const { page, context, errors } = await open({ desktop: { ...desktop, ado_work_item: old } });
  await openItem(page);
  assert.equal(await page.locator(".ado-comment-tools").count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test("留言裡直接貼的附件網址（檔名有底線）：在 oMarker 裡開，不下載、不開瀏覽器", async () => {
  const url = "https://ado.test/c/0a1b2c3d/_apis/wit/attachments/9f8e7d6c?fileName=COMET_1953533_shared-report_r1.md";
  const { page, context, errors } = await open({
    desktop: {
      ...desktop,
      ado_work_item: { ...DETAIL, comments: [{ id: 9, author: "李大同", created: "2026-11-17T01:00:00Z", text: `<div>報告已發布：${url}</div>` }] },
      ado_attachment_text: "# 報告\n\n內容",
    },
  });
  await openItem(page);
  const link = page.locator(".ado-comment a", { hasText: "attachments" });
  assert.equal(await link.textContent(), url, "網址照原樣顯示，沒有多出 \\");
  await link.click();
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "ado_attachment_text"));
  assert.equal((await calls(page)).find((c) => c.cmd === "ado_attachment_text").args.url, url);
  assert.deepEqual((await calls(page)).filter((c) => /open_external|attachment_open|attachment_save/.test(c.cmd)), []);
  assert.deepEqual(errors, []);
  await context.close();
});

// 1×1 的 PNG（紅、藍）。
const RED = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==";
const BLUE = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const avatars = { 王小明: "https://ado.test/c/_api/_common/identityImage?id=a", 李大同: "https://ado.test/c/_api/_common/identityImage?id=b" };

test("大頭貼：有上傳照片的人顯示照片，讀不到的照舊是字", async () => {
  const { page, context, errors } = await open({
    desktop: {
      ...desktop,
      ado_work_item: { ...DETAIL, avatars },
      ado_image: { $by: "url", values: { [avatars.王小明]: RED } },
    },
  });
  await openItem(page);
  await page.locator(".ado-comment[data-index='0'] .ado-avatar.has-photo img.avatar-photo").waitFor();
  // 留言框是自己（王小明）。
  await page.locator(".ado-compose .ado-avatar.has-photo").waitFor();
  const theirs = page.locator(".ado-comment[data-index='1'] .ado-avatar");
  assert.equal(await theirs.locator("img").count(), 0);
  assert.equal(await theirs.textContent(), "李");
  assert.deepEqual(errors, []);
  await context.close();
});

test("大頭貼：兩個人是同一張圖（伺服器的預設圖）就當作沒有照片", async () => {
  const { page, context, errors } = await open({
    desktop: {
      ...desktop,
      ado_work_item: { ...DETAIL, avatars },
      ado_image: { $by: "url", values: { [avatars.王小明]: BLUE, [avatars.李大同]: BLUE } },
    },
  });
  await openItem(page);
  await page.waitForFunction(() => window.__fake.calls.filter((c) => c.cmd === "ado_image").length >= 2);
  await page.waitForTimeout(300);
  assert.equal(await page.locator(".ado-comment img.avatar-photo").count(), 0);
  assert.equal(await page.locator(".ado-comment[data-index='0'] .ado-avatar").textContent(), "王");
  assert.deepEqual(errors, []);
  await context.close();
});

test("留言裡的圖片在網頁上設定過寬度：照那個寬度顯示，編輯後存回去還在；沒設定的照原本的大小", async () => {
  // 4 × 2 像素的圖。
  const src = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAACCAIAAADwyuo0AAAAEElEQVR4nGNwmJAARwzIHAB6mgmByRkOSAAAAABJRU5ErkJggg==";
  const text = `<p>截圖</p><p><img src="${src}" alt="甲" style="width:120px"></p><p><img src="${src}" alt="乙"></p>`;
  const { page, context, errors } = await open({ desktop: { ...desktop, ado_work_item: { ...DETAIL, comments: [{ id: 7, author: "王小明", created: "2026-10-28T01:00:00Z", text }] } } });
  await openItem(page);
  const mine = page.locator(".ado-comment[data-index='0']");
  const width = (alt) => mine.locator(`img[alt="${alt}"]`).evaluate((el) => el.decode().then(() => Math.round(el.getBoundingClientRect().width)));
  assert.equal(await width("甲"), 120);
  assert.equal(await width("乙"), 4);
  await mine.hover();
  await mine.locator("button[aria-label='編輯留言']").click();
  const box = mine.locator(".ado-comment-edit .md-field .cm-content");
  await box.press("Control+End");
  await page.keyboard.type("補充");
  await box.press("Control+Enter");
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "ado_comment_update"));
  const { html } = (await calls(page)).find((c) => c.cmd === "ado_comment_update").args;
  assert.match(html, /<img [^>]*alt="甲" width="120"/);
  assert.match(html, /<img [^>]*alt="乙"(?! width)/);
  assert.deepEqual(errors, []);
  await context.close();
});

test("螢幕縮放 150%：說明、留言裡的截圖照截圖當時的大小；設定過寬度的不變，最寬 600，換到 100% 的螢幕跟著換", async () => {
  /** 指定大小的圖（SVG 以外的格式才有像素）。 */
  const picture = async (page, width, height) =>
    page.evaluate(([w, h]) => {
      const c = Object.assign(document.createElement("canvas"), { width: w, height: h });
      c.getContext("2d").fillRect(0, 0, w, h);
      return c.toDataURL("image/png");
    }, [width, height]);
  const maker = await open({});
  const shot = await picture(maker.page, 600, 300);
  const wide = await picture(maker.page, 3000, 300);
  await maker.context.close();
  const text = `<p><img src="${shot}" alt="截圖"></p><p><img src="${shot}" alt="設定過" width="300"></p><p><img src="${wide}" alt="很寬"></p>`;
  const { page, context, errors } = await open({
    deviceScaleFactor: 1.5,
    desktop: { ...desktop, ado_work_item: { ...DETAIL, description: `<p><img src="${shot}" alt="說明的圖"></p>`, comments: [{ id: 7, author: "王小明", created: "2026-10-28T01:00:00Z", text }] } },
  });
  await openItem(page);
  const size = (alt) => page.locator(`.issue-body img[alt="${alt}"]`).evaluate((el) => el.decode().then(() => new Promise((r) => requestAnimationFrame(() => r([Math.round(el.getBoundingClientRect().width), Math.round(el.getBoundingClientRect().height)])))));
  assert.deepEqual(await size("截圖"), [400, 200]);
  assert.deepEqual(await size("說明的圖"), [400, 200]);
  assert.deepEqual(await size("設定過"), [300, 150]);
  assert.deepEqual(await size("很寬"), [600, 60], "最寬 600");
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/cap.png` });
  // 移到 100% 的螢幕。
  const cdp = await context.newCDPSession(page);
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1300, height: 800, deviceScaleFactor: 1, mobile: false });
  await page.waitForFunction(() => document.documentElement.style.getPropertyValue("--screen-scale") === "1");
  assert.deepEqual(await size("截圖"), [600, 300]);
  assert.deepEqual(await size("很寬"), [600, 60]);
  // 視窗很窄：縮到放得下。
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 520, height: 800, deviceScaleFactor: 1, mobile: false });
  await page.waitForFunction(() => {
    const img = document.querySelector('.issue-body img[alt="很寬"]');
    return img.parentElement.clientWidth < 600 && Math.round(img.getBoundingClientRect().width) === img.parentElement.clientWidth;
  });
  assert.deepEqual(errors, []);
  await context.close();
});

test("內建螢幕 175%、外接 100%：在外接螢幕上看，寬的截圖照內建螢幕換算，但不會縮到 480 以下；設定改成「依目前的螢幕」後照原本的像素", async () => {
  const maker = await open({});
  const WIDTHS = [350, 518, 822, 945, 1400];
  const shots = await maker.page.evaluate(
    (widths) =>
      widths.map((width) => {
        const c = Object.assign(document.createElement("canvas"), { width, height: 175 });
        c.getContext("2d").fillRect(0, 0, width, 175);
        return c.toDataURL("image/png");
      }),
    WIDTHS,
  );
  await maker.context.close();
  const text = `${shots.map((s, i) => `<p><img src="${s}" alt="寬${WIDTHS[i]}"></p>`).join("")}<p><img src="${shots[0]}" alt="設定過" width="300"></p>`;
  const { page, context, errors } = await open({
    deviceScaleFactor: 1,
    desktop: { ...desktop, max_screen_scale: 1.75, ado_work_item: { ...DETAIL, comments: [{ id: 7, author: "王小明", created: "2026-10-28T01:00:00Z", text }] } },
  });
  await openItem(page);
  const width = (alt) => page.locator(`.issue-body img[alt="${alt}"]`).evaluate((el) => el.decode().then(() => new Promise((r) => requestAnimationFrame(() => r(Math.round(el.getBoundingClientRect().width))))));
  const all = async () => {
    const out = [];
    for (const w of WIDTHS) out.push(await width(`寬${w}`));
    return out;
  };
  assert.deepEqual(await all(), [350, 480, 480, 540, 600]);
  assert.equal(await width("設定過"), 300);
  await page.keyboard.press("Control+Shift+P");
  await page.locator("dialog[open] input").first().fill("設定");
  await page.locator("dialog[open] [role=option]", { hasText: /^設定/ }).first().click();
  await page.locator("dialog[open].settings").getByRole("tab", { name: "版面" }).click();
  const field = page.locator("dialog[open] #setting-imageScale");
  await field.waitFor();
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/set.png` });
  await field.selectOption("current");
  assert.deepEqual(await all(), [350, 518, 600, 600, 600]);
  assert.deepEqual(errors, []);
  await context.close();
});

test("編輯留言時貼上圖片：上傳後放在游標的位置，原本的圖還在；存回去兩張都有", async () => {
  const OLD = "https://ado.test/c/_apis/wit/attachments/old?fileName=a.png";
  const NEW = "https://ado.test/c/_apis/wit/attachments/new?fileName=b.png";
  const { page, context, errors } = await open({
    desktop: {
      ...desktop,
      ado_attachment_upload: NEW,
      ado_work_item: { ...DETAIL, comments: [{ id: 7, author: "王小明", created: "2026-10-28T01:00:00Z", text: `<p>原本的圖</p><p><img src="${OLD}" alt="a.png"></p>` }] },
    },
  });
  await openItem(page);
  const mine = page.locator(".ado-comment[data-index='0']");
  await mine.hover();
  await mine.locator("button[aria-label='編輯留言']").click();
  const box = mine.locator(".ado-comment-edit .md-field .cm-content");
  await box.click();
  await box.press("Control+End");
  await box.press("Enter");
  await box.evaluate((el) => {
    const dt = new DataTransfer();
    dt.items.add(new File([new Uint8Array([137, 80, 78, 71])], "image.png", { type: "image/png" }));
    el.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: dt }));
  });
  await page.waitForFunction(() => document.querySelector(".ado-comment-edit .md-field").value.includes("attachments/new"));
  assert.equal((await calls(page)).filter((c) => c.cmd === "ado_attachment_upload").length, 1, "只上傳一次");
  await box.press("Control+Enter");
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "ado_comment_update"));
  const { html } = (await calls(page)).find((c) => c.cmd === "ado_comment_update").args;
  assert.ok(html.indexOf("attachments/old") > 0 && html.indexOf("attachments/new") > html.indexOf("attachments/old"), html);
  assert.deepEqual(errors, []);
  await context.close();
});
