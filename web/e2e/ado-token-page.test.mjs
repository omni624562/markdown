/**
 * 設定 →「Azure DevOps」的「建立權杖」：填好網址後用瀏覽器打開那台伺服器建立權杖的網頁；權限檢查缺權限時也有連結。
 * 用假的原生端（見 helpers.mjs）。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { calls, open } from "./helpers.mjs";

async function adoSettings(page) {
  await page.keyboard.press("Control+Shift+P");
  await page.locator("dialog[open] input").first().fill("設定");
  await page.keyboard.press("Enter");
  await page.locator("dialog[open].settings").waitFor();
  await page.click("dialog[open] [role=tab]:has-text('Azure DevOps')");
}
const PAGE = "https://ado.test/tfs/DefaultCollection/_usersSettings/tokens";
const opened = async (page) => (await calls(page)).filter((c) => JSON.stringify(c.args ?? {}).includes("_usersSettings"));

test("還沒連線：沒填網址時按了去填網址；填好後（專案的網址也可以）打開那台伺服器的權杖網頁", async () => {
  const { page, context, errors } = await open({ desktop: { ado_account: null } });
  await adoSettings(page);
  const b = page.locator("#setting-ado-token-page");
  await b.waitFor();
  assert.equal(await b.getAttribute("aria-disabled"), "true");
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/p1.png` });
  await b.click({ force: true });
  assert.equal(await page.locator("#setting-ado-url").evaluate((el) => el === document.activeElement), true);
  assert.equal((await opened(page)).length, 0);

  await page.fill("#setting-ado-url", "https://ado.test/tfs/DefaultCollection/Contoso/_git/web");
  assert.equal(await b.getAttribute("aria-disabled"), "false");
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/p2.png` });
  await b.click();
  const list = await opened(page);
  assert.equal(list.length, 1);
  assert.ok(Object.values(list[0].args).includes(PAGE), JSON.stringify(list[0]));
  assert.equal(await page.locator("dialog[open].settings").isVisible(), true, "設定留著，回來直接貼上");
  assert.equal(await page.locator("#setting-ado-pat").evaluate((el) => el === document.activeElement), true);
  assert.deepEqual(errors, []);
  await context.close();
});

test("已連線：權限檢查有缺時，提示裡可以打開權杖的網頁", async () => {
  const account = { url: "https://ado.test/tfs/DefaultCollection", name: "王小明" };
  const { page, context, errors } = await open({
    desktop: { ado_account: account, ado_work_items: [[]], ado_work_items_due: [[]], ado_check: [[{ label: "Wiki", status: "fail", detail: "權杖沒有 Wiki 的權限" }]] },
  });
  await adoSettings(page);
  await page.click("#setting-ado-check");
  const b = page.locator(".ado-check-tip button");
  await b.waitFor();
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/p3.png` });
  await b.click();
  assert.ok(Object.values((await opened(page))[0].args).includes(PAGE));
  assert.deepEqual(errors, []);
  await context.close();
});
