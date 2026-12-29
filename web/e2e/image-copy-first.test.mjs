/**
 * 工作項目裡的圖片：看過的不用等伺服器。貼在說明、留言裡的圖和附件（網址是伺服器給的識別碼，內容不會變）
 * 有存下來的副本就直接用、不再下載；其他會變的圖先顯示副本，讀到伺服器上的再換上。
 * 用假的原生端（見 helpers.mjs）。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { calls, open } from "./helpers.mjs";

const OLD = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
const NEW = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
const FIXED = "https://ado.test/c/_apis/wit/attachments/11111111-2222-3333-4444-555555555555?fileName=screen.png";
const LIVE = "https://ado.test/c/Contoso/_apis/git/repositories/docs/items?path=/logo.png";
const detail = (src) => ({
  id: 42,
  title: "修正登入",
  state: "Active",
  kind: "Task",
  project: "產品",
  assignedTo: "王小明",
  changed: "2026-10-30T00:00:00Z",
  priority: 2,
  webUrl: "https://ado.test/c/產品/_workitems/edit/42",
  createdBy: "王小明",
  area: "產品",
  iteration: "產品",
  tags: [],
  description: `<p>畫面如下</p><p><img src="${src}" alt="畫面"></p>`,
  details: null,
  rev: 3,
  relations: [],
  attachments: [],
  comments: [],
});
const ACCOUNT = { url: "https://ado.test/c", name: "王小明" };

async function openItem(page) {
  await page.keyboard.press("Control+P");
  await page.locator("dialog[open] input").first().fill("#42");
  await page.locator("dialog[open] [role=option]").first().waitFor();
  await page.keyboard.press("Enter");
}
const src = (page) => page.locator('.issue-pane img[alt="畫面"]').first().getAttribute("src");
const until = async (read, want) => {
  const deadline = Date.now() + 5000;
  let got = await read();
  while (got !== want && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 50));
    got = await read();
  }
  return got;
};

test("貼在工作項目裡的圖（內容不會變）：有副本就直接用，不再向伺服器下載", async () => {
  const { page, context, errors } = await open({
    desktop: { ado_account: ACCOUNT, ado_work_item: detail(FIXED), offline_get: { $by: "key", values: { [`ado-img:${FIXED}`]: OLD } }, ado_image: { $delay: 3000, value: NEW } },
  });
  await openItem(page);
  assert.equal(await until(() => src(page), OLD), OLD);
  await page.waitForTimeout(300);
  assert.equal((await calls(page)).filter((c) => c.cmd === "ado_image").length, 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test("沒有副本：照舊向伺服器讀，並存一份", async () => {
  const { page, context, errors } = await open({ desktop: { ado_account: ACCOUNT, ado_work_item: detail(FIXED), ado_image: NEW } });
  await openItem(page);
  assert.equal(await until(() => src(page), NEW), NEW);
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "offline_put" && String(c.args.key).startsWith("ado-img:")));
  assert.deepEqual(errors, []);
  await context.close();
});

test("會變的圖：先顯示副本，伺服器回應後換上新的；讀不到時副本留著", async () => {
  const desktop = { ado_account: ACCOUNT, ado_work_item: detail(LIVE), offline_get: { $by: "key", values: { [`ado-img:${LIVE}`]: OLD } } };
  const slow = await open({ desktop: { ...desktop, ado_image: { $delay: 1500, value: NEW } } });
  await openItem(slow.page);
  assert.equal(await until(() => src(slow.page), OLD), OLD);
  assert.equal(await until(() => src(slow.page), NEW), NEW);
  assert.deepEqual(slow.errors, []);
  await slow.context.close();

  const down = await open({ desktop: { ...desktop, ado_image: { $error: "連不上伺服器" } } });
  await openItem(down.page);
  assert.equal(await until(() => src(down.page), OLD), OLD);
  await down.page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "ado_image"));
  await down.page.waitForTimeout(200);
  assert.equal(await src(down.page), OLD);
  assert.deepEqual(down.errors, []);
  await down.context.close();
});

// 被截斷的副本：長度不是 4 的倍數、少了檔尾、Base64 裡有不該有的字。
const CUT = [OLD.slice(0, -7), OLD.slice(0, -12), OLD.slice(0, 60) + "!!!!" + OLD.slice(64), "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBD"];

test("副本不完整（被截斷、壞掉）：不拿來用，照常向伺服器讀，讀到的換掉它", async () => {
  for (const cut of CUT) {
    const { page, context, errors } = await open({
      desktop: { ado_account: ACCOUNT, ado_work_item: detail(FIXED), offline_get: { $by: "key", values: { [`ado-img:${FIXED}`]: cut } }, ado_image: NEW },
    });
    await openItem(page);
    assert.equal(await until(() => src(page), NEW), NEW, cut.slice(-20));
    await page.waitForFunction((want) => window.__fake.calls.some((c) => c.cmd === "offline_put" && String(c.args.key).startsWith("ado-img:") && c.args.value === want), NEW);
    assert.deepEqual(errors, []);
    await context.close();
  }
});

test("副本不完整、伺服器也連不上：還是先拿副本頂著（有一部分總比沒有好）", async () => {
  const cut = CUT[1];
  const { page, context } = await open({
    desktop: { ado_account: ACCOUNT, ado_work_item: detail(FIXED), offline_get: { $by: "key", values: { [`ado-img:${FIXED}`]: cut } }, ado_image: { $error: "連不上伺服器" } },
  });
  await openItem(page);
  assert.equal(await until(() => src(page), cut), cut);
  await context.close();
});

// 和 app/offline-copies.ts 的 checksum 一樣的算法。
const checksum = (text) => {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return `${text.length}:${(h >>> 0).toString(16)}`;
};
const KEY = `ado-img:${FIXED}`;

test("存副本時連檢查碼一起存", async () => {
  const { page, context, errors } = await open({ desktop: { ado_account: ACCOUNT, ado_work_item: detail(FIXED), ado_image: NEW } });
  await openItem(page);
  assert.equal(await until(() => src(page), NEW), NEW);
  await page.waitForFunction((key) => window.__fake.calls.some((c) => c.cmd === "offline_put" && c.args.key === key), `${KEY}#sum`);
  const put = (await calls(page)).find((c) => c.cmd === "offline_put" && c.args.key === `${KEY}#sum`);
  assert.equal(put.args.value, checksum(NEW));
  assert.deepEqual(errors, []);
  await context.close();
});

test("副本看起來完整、但內容和存的時候不一樣（檢查碼對不上）：不拿來用，向伺服器讀；對得上的直接用", async () => {
  // 中間改了一個字：還是合法的 Base64，檔頭檔尾也都對。
  const altered = OLD.replace("lEQVR42", "lEQVR43");
  assert.notEqual(altered, OLD);
  const bad = await open({
    desktop: { ado_account: ACCOUNT, ado_work_item: detail(FIXED), offline_get: { $by: "key", values: { [KEY]: altered, [`${KEY}#sum`]: checksum(OLD) } }, ado_image: NEW },
  });
  await openItem(bad.page);
  assert.equal(await until(() => src(bad.page), NEW), NEW);
  assert.deepEqual(bad.errors, []);
  await bad.context.close();

  const good = await open({
    desktop: { ado_account: ACCOUNT, ado_work_item: detail(FIXED), offline_get: { $by: "key", values: { [KEY]: OLD, [`${KEY}#sum`]: checksum(OLD) } }, ado_image: { $delay: 3000, value: NEW } },
  });
  await openItem(good.page);
  assert.equal(await until(() => src(good.page), OLD), OLD);
  await good.page.waitForTimeout(300);
  assert.equal((await calls(good.page)).filter((c) => c.cmd === "ado_image").length, 0);
  assert.deepEqual(good.errors, []);
  await good.context.close();
});
