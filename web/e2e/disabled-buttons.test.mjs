/**
 * 不能按的按鈕（`.btn:disabled`）不管放在哪裡都變淡、滑鼠移上去不變色：以前只有幾個區域自己寫了樣式，
 * 其他地方（工作項目清單的「一起改…」、助理的送出…）停用時看起來和可以按的一樣。
 * 先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { open } from "./helpers.mjs";

test("停用的按鈕：一般的和主要的都變淡，游標是不能按，滑鼠移上去底色不變；可以按的不受影響", async () => {
  const { page, context, errors } = await open();
  await page.evaluate(() => {
    const host = document.createElement("div");
    host.id = "probe";
    host.style.cssText = "position:fixed;left:40px;top:40px;z-index:99999;display:flex;gap:12px";
    host.innerHTML = '<button class="btn" id="p1" disabled>一起改…</button><button class="btn btn-primary" id="p2" disabled>建立</button><button class="btn btn-primary" id="p3">建立</button>';
    document.body.append(host);
  });
  const look = (id) => page.locator(`#${id}`).evaluate((b) => ({ opacity: getComputedStyle(b).opacity, cursor: getComputedStyle(b).cursor, bg: getComputedStyle(b).backgroundColor }));
  for (const id of ["p1", "p2"]) {
    const before = await look(id);
    assert.equal(before.opacity, "0.5", id);
    assert.equal(before.cursor, "not-allowed", id);
    await page.locator(`#${id}`).hover({ force: true });
    assert.equal((await look(id)).bg, before.bg, `${id}：滑鼠移上去底色不變`);
  }
  const enabled = await look("p3");
  assert.equal(enabled.opacity, "1");
  assert.equal(enabled.cursor, "pointer");
  await page.locator("#p3").hover();
  assert.notEqual((await look("p3")).bg, enabled.bg, "可以按的滑鼠移上去還是會變色");
  assert.deepEqual(errors, []);
  await context.close();
});
