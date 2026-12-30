/**
 * 設定對話框的分類：外觀與版面分開、Git 與 GitHub 各自一頁、Azure DevOps 沒連線時不留空卡片、關於只寫一次版本號
 * （桌面版用假的原生端，見 helpers.mjs）。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { open, runCommand, settingsService } from "./helpers.mjs";

/** 左邊分類的名稱。 */
const tabNames = (page) => page.locator("dialog[open] [role=tab]:visible").allTextContents();

/** 目前這一頁看得到的選項名稱。 */
const visibleLabels = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll("dialog[open] .settings-body section[data-current] .settings-row label")]
      .filter((l) => l.offsetParent)
      .map((l) => l.textContent),
  );

/** 桌面版沒有開著的文件時是歡迎畫面：直接按快速鍵開指令面板。 */
async function desktopCommand(page, query) {
  await page.keyboard.press("Control+Shift+P");
  await page.locator("dialog[open] input").first().fill(query);
  await page.keyboard.press("Enter");
}

test("設定：外觀只放配色與字型，公式與圖表在「預覽與圖表」，分頁樣式與左側圖示列在「版面」；搜尋找得到搬過去的選項", async () => {
  const { page, context, errors } = await open();
  await runCommand(page, "設定");
  // 設定對話框第一次打開時才載入：等它出現。
  await page.locator("dialog[open].settings").waitFor();
  const names = await tabNames(page);
  assert.ok(names.indexOf("版面") === names.indexOf("外觀") + 1, names.join("、"));

  await page.click("dialog[open] [role=tab]:has-text('外觀')");
  const look = await visibleLabels(page);
  for (const label of ["配色風格", "明暗", "內文字型"]) assert.ok(look.includes(label), `外觀少了「${label}」：${look}`);
  for (const label of ["分頁樣式", "行距", "圖示與順序", "顯示數學公式", "封鎖遠端圖片"]) assert.ok(!look.includes(label), `外觀不該有「${label}」`);

  await page.click("dialog[open] [role=tab]:has-text('預覽與圖表')");
  assert.ok((await visibleLabels(page)).includes("顯示數學公式"));
  // 安全相關的選項不再藏在「外觀」裡。
  await page.click("dialog[open] [role=tab]:has-text('隱私與安全')");
  assert.ok((await visibleLabels(page)).includes("封鎖遠端圖片"));

  await page.click("dialog[open] [role=tab]:has-text('版面')");
  const layout = await visibleLabels(page);
  for (const label of ["分頁樣式", "行距", "文字欄寬", "固定顯示格式工具列", "圖示與順序"]) assert.ok(layout.includes(label), `版面少了「${label}」：${layout}`);

  // 搜尋：跨分類找得到搬過去的選項，所在的分類一起顯示。
  await page.fill("dialog[open] .settings-search", "分頁樣式");
  assert.deepEqual(await visibleLabels(page), ["分頁樣式"]);
  // 依狀態藏起來的列（內文字型不是「自訂」時的自訂字型），清掉搜尋後仍然藏著。
  await page.fill("dialog[open] .settings-search", "字型");
  await page.fill("dialog[open] .settings-search", "");
  await page.click("dialog[open] [role=tab]:has-text('外觀')");
  assert.ok(!(await visibleLabels(page)).includes("自訂內文字型"));
  assert.ok(await page.locator("#setting-docFont").isVisible());
  assert.deepEqual(errors, []);
  await context.close();
});

test("設定（桌面版）：Git 自己一頁（沒有開關）、GitHub 在「連線與 AI」、Azure DevOps 一行排得下且沒連線時不留空卡片、版本號只寫一次", async () => {
  const { page, context, errors } = await open({ desktop: {} });
  await desktopCommand(page, "設定");
  await page.locator("dialog[open].settings").waitFor();
  const names = await tabNames(page);
  // 服務各自的頁從「連線與 AI」的卡片進去，左邊只列「連線與 AI」；Git 是內建的，自己一頁。
  assert.ok(names.includes("連線與 AI") && names.includes("Git") && !names.includes("GitHub") && !names.includes("Azure DevOps"), names.join("、"));

  // 每個分類名稱都排在一行（「Azure DevOps／TFS」以前會折成兩行）。
  const lines = await page.$$eval("dialog[open] [role=tab]", (tabs) =>
    tabs.filter((b) => b.offsetParent).map((b) => {
      const range = document.createRange();
      range.selectNodeContents(b.lastChild);
      return [b.textContent, new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size];
    }),
  );
  assert.deepEqual(lines.filter(([, n]) => n !== 1), [], JSON.stringify(lines));

  // 一次性的動作（下載、上傳儲存庫、顯示工作項目）不放在設定裡；帳號的登入還在。
  await settingsService(page, "Git");
  assert.deepEqual(await visibleLabels(page), ["自動同步", "同步頻率", "比較的方式"]);
  await settingsService(page, "GitHub");
  assert.deepEqual(await visibleLabels(page), ["使用 GitHub", "GitHub 帳號"]);
  assert.ok(await page.locator("#setting-github").isVisible());
  for (const id of ["github-open", "github-publish", "ado-open", "ado-items"]) assert.equal(await page.locator(`#setting-${id}`).count(), 0, id);

  // 還沒連線：只有連線的欄位，「工作項目」那一組連小標題一起藏起來，不留一張空卡片。
  await settingsService(page, "Azure DevOps");
  assert.deepEqual(await visibleLabels(page), ["使用 Azure DevOps", "伺服器網址", "個人存取權杖（PAT）", "權杖到期日", "連線"]);
  const section = page.locator("dialog[open] section[data-current]");
  assert.equal(await section.locator(".settings-group-title:visible").allTextContents().then((t) => t.join()), "連線");
  assert.equal(await section.locator(".settings-group:visible").count(), 2, "開關一張、連線一張");

  // 關於：版本號只出現一次（在「更新」那一列，旁邊是「檢查更新」）。
  await page.click("dialog[open] [role=tab]:has-text('關於')");
  await page.locator("dialog[open] label[for=setting-version]", { hasText: "版本 0.0.0" }).waitFor();
  const about = await page.locator("dialog[open] section[data-current]").innerText();
  assert.equal(about.match(/版本 0\.0\.0/g)?.length, 1, about);

  // 指令「Azure DevOps：連線設定…」（和工作項目面板的「開啟連線設定」一樣）到 Azure DevOps 頁。
  await page.keyboard.press("Escape");
  await desktopCommand(page, "Azure DevOps：連線設定");
  await page.locator("dialog[open] section[data-current] h3", { hasText: "Azure DevOps" }).waitFor();
  // 左邊標在「連線與 AI」上。
  assert.match(await page.locator("dialog[open] [role=tab].has-current").textContent(), /連線與 AI/);
  assert.deepEqual(errors, []);
  await context.close();
});

test("設定（桌面版）：Azure DevOps 的預設專案與團隊（建立工作項目、設定 COMET 時先選這個）", async () => {
  const { page, context, errors } = await open({
    desktop: {
      ado_account: { url: "https://ado.test/c", name: "王小明", account: "CONTOSO\\wang" },
      ado_work_item_filters: { projects: ["產品", "Contoso"], kinds: [] },
      ado_teams: { $by: "project", values: { 產品: [{ id: "t1", name: "產品團隊", default: true }, { id: "t2", name: "平台組", default: false }], Contoso: [] } },
    },
  });
  await desktopCommand(page, "設定");
  await settingsService(page, "Azure DevOps");
  const section = page.locator("dialog[open] section[data-current]");
  await section.locator(".settings-group-title", { hasText: "預設專案與團隊" }).waitFor();
  const project = page.locator("#setting-ado-default-project");
  const team = page.locator("#setting-ado-default-team");
  await page.waitForFunction(() => document.querySelectorAll("#setting-ado-default-project option").length === 3);
  assert.deepEqual(await project.locator("option").allTextContents(), ["不指定（用上次選的）", "產品", "Contoso"]);
  assert.equal(await project.inputValue(), "");
  // 沒指定專案時不能選團隊。
  assert.equal(await team.isDisabled(), true);
  await project.selectOption("產品");
  // 預設團隊只列一次：第一項「不指定」就是它，顯示團隊名稱。
  await page.waitForFunction(() => document.querySelector("#setting-ado-default-team option")?.textContent === "產品團隊（預設）");
  assert.deepEqual(await team.locator("option").allTextContents(), ["產品團隊（預設）", "平台組"]);
  assert.equal(await team.inputValue(), "");
  assert.equal(await team.isDisabled(), false);
  await team.selectOption("平台組");
  await page.waitForFunction(() =>
    window.__fake.calls.some((c) => {
      if (c.cmd !== "save_settings") return false;
      const s = JSON.parse(c.args.json);
      return s.adoDefaultProject === "產品" && s.adoDefaultTeam === "平台組";
    }),
  );
  // 換專案：團隊回到「專案的預設團隊」。
  await project.selectOption("Contoso");
  await page.waitForFunction(() => document.querySelector("#setting-ado-default-team").value === "");
  assert.deepEqual(errors, []);
  await context.close();
});

test("設定（桌面版）：存的預設團隊剛好是專案的預設團隊時，選單不會列兩次", async () => {
  const { page, context, errors } = await open({
    desktop: {
      load_settings: JSON.stringify({ adoDefaultProject: "產品", adoDefaultTeam: "產品團隊" }),
      ado_account: { url: "https://ado.test/c", name: "王小明", account: "CONTOSO\\wang" },
      ado_work_item_filters: { projects: ["產品"], kinds: [] },
      ado_teams: { $by: "project", values: { 產品: [{ id: "t1", name: "產品團隊", default: true }, { id: "t2", name: "平台組", default: false }] } },
    },
  });
  await desktopCommand(page, "設定");
  await settingsService(page, "Azure DevOps");
  const team = page.locator("#setting-ado-default-team");
  await page.waitForFunction(() => document.querySelector("#setting-ado-default-team option")?.textContent === "產品團隊（預設）");
  assert.deepEqual(await team.locator("option").allTextContents(), ["產品團隊（預設）", "平台組"]);
  assert.equal(await team.inputValue(), "");
  assert.deepEqual(errors, []);
  await context.close();
});

test("設定（桌面版）：在設定連上 Azure DevOps 後，才出現工作項目的通知與類型顏色", async () => {
  const { page, context, errors } = await open({
    desktop: { ado_connect: { url: "https://ado.test/c", name: "王小明" } },
  });
  await desktopCommand(page, "設定");
  await settingsService(page, "Azure DevOps");
  const section = page.locator("dialog[open] section[data-current]");
  assert.equal(await section.locator(".settings-group-title:visible", { hasText: "工作項目" }).count(), 0);
  await page.fill("#setting-ado-url", "https://ado.test/c");
  await page.fill("#setting-ado-pat", "token");
  await page.click("#setting-ado-connect");
  await section.locator(".settings-group-title", { hasText: "工作項目" }).waitFor();
  const labels = await visibleLabels(page);
  for (const label of ["帳號", "新指派或有更新時通知", "工作項目類型的顏色"]) assert.ok(labels.includes(label), labels.join("、"));
  assert.ok(!labels.includes("伺服器網址"));
  // 搜尋再清掉：依狀態藏起來的網址與權杖欄位不會跑出來。
  await page.fill("dialog[open] .settings-search", "權杖");
  await page.fill("dialog[open] .settings-search", "");
  assert.ok(!(await visibleLabels(page)).includes("伺服器網址"));
  assert.deepEqual(errors, []);
  await context.close();
});

test("設定（桌面版）：換 Azure DevOps 伺服器時在系統的確認對話框選「否」，不顯示錯誤，欄位留著", async () => {
  // 假的原生端回傳 null：使用者選了「否」，原本的連線不變。
  const { page, context, errors } = await open({ desktop: { ado_connect: null } });
  await desktopCommand(page, "設定");
  await settingsService(page, "Azure DevOps");
  await page.fill("#setting-ado-url", "https://ado.test/c");
  await page.fill("#setting-ado-pat", "token");
  await page.click("#setting-ado-connect");
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "ado_connect"));
  await page.waitForFunction(() => !document.querySelector("#setting-ado-connect").disabled);
  assert.equal(await page.locator(".toast-error").count(), 0);
  assert.equal(await page.locator(".toast", { hasText: "已連線到 Azure DevOps" }).count(), 0);
  assert.equal(await page.inputValue("#setting-ado-pat"), "token");
  assert.deepEqual(errors, []);
  await context.close();
});

test("設定（桌面版）：在系統的確認對話框拒絕開啟 AI 協作，開關跟著原生端存下的值改回關閉", async () => {
  // 假的原生端：存設定回傳 false（使用者選了「否」），之後讀到的設定是原生端存下的關閉。
  const { page, context, errors } = await open({
    desktop: { save_settings: false, load_settings: [null, JSON.stringify({ aiEnabled: false })] },
  });
  await desktopCommand(page, "設定");
  await settingsService(page, "AI 協作");
  await page.locator("dialog[open] input[data-key=aiEnabled]").click();
  await page.waitForFunction(() =>
    window.__fake.calls.some((c) => c.cmd === "save_settings" && JSON.parse(c.args.json).aiEnabled === true),
  );
  await page.waitForFunction(() => !document.querySelector("dialog[open] input[data-key=aiEnabled]").checked);
  // 改回關閉後又存一次（原生端已經是關閉，不會再問）。
  await page.waitForFunction(() => {
    const saves = window.__fake.calls.filter((c) => c.cmd === "save_settings");
    return saves.length >= 2 && JSON.parse(saves.at(-1).args.json).aiEnabled === false;
  });
  assert.deepEqual(errors, []);
  await context.close();
});

test("設定（手機寬度）：佔滿整個畫面、開關留在右邊不被說明擠下去、選到的分類捲進畫面", async () => {
  const { page, context, errors } = await open({ desktop: {} });
  await page.setViewportSize({ width: 412, height: 915 });
  await desktopCommand(page, "設定");
  const dialog = page.locator("dialog[open].settings");
  await dialog.waitFor();
  const box = await dialog.boundingBox();
  assert.ok(box.x <= 1 && box.y <= 1 && box.width >= 411 && box.height >= 914, JSON.stringify(box));
  // 「使用 GitHub」的說明很長：開關仍然和名稱同一行，在右邊。
  await settingsService(page, "GitHub");
  const row = page.locator("dialog[open] .settings-row", { has: page.locator("label", { hasText: "使用 GitHub" }) });
  const label = await row.locator("label").first().boundingBox();
  const sw = await row.locator(".switch").boundingBox();
  assert.ok(sw.y < label.y + label.height, `開關掉到下一行：${JSON.stringify({ label, sw })}`);
  assert.ok(sw.x > box.width / 2, `開關不在右邊：${JSON.stringify(sw)}`);
  // 分類排成一列可以左右捲：點最後一個，它整個在畫面裡。
  const last = page.locator("dialog[open] [role=tab]:visible").last();
  await last.click();
  const tab = await last.boundingBox();
  assert.ok(tab.x >= 0 && tab.x + tab.width <= 412 + 1, JSON.stringify(tab));
  assert.deepEqual(errors, []);
  await context.close();
});

test("設定改了就套用：右上角只有關閉（✕），沒有「完成」", async () => {
  const { page, context, errors } = await open();
  await runCommand(page, "設定");
  const dialog = page.locator("dialog[open].settings");
  await dialog.waitFor();
  assert.equal(await dialog.getByRole("button", { name: "完成" }).count(), 0);
  await dialog.getByRole("button", { name: "關閉設定" }).click();
  await dialog.waitFor({ state: "detached" });
  assert.deepEqual(errors, []);
  await context.close();
});

test("設定：「恢復預設值…」先問並列出會清掉的自訂內容；取消就什麼都不動，確認後才清掉並顯示訊息", async () => {
  const mine = {
    templates: [
      { name: "站立會議", body: "# 站立會議\n" },
      { name: "週報", body: "# 週報\n" },
    ],
    keybindings: { save: "Mod-Alt-s" },
    lineNumbers: true,
  };
  const { page, context, errors } = await open({ desktop: { load_settings: JSON.stringify(mine) } });
  await desktopCommand(page, "設定");
  const dialog = page.locator("dialog.settings");
  await dialog.waitFor();
  const saved = () => page.evaluate(() => window.__fake.calls.filter((c) => c.cmd === "save_settings").map((c) => JSON.parse(c.args.json)));
  const before = (await saved()).length;
  // 這一列的按鈕以列的名稱（「所有設定」）當無障礙名稱，所以用按鈕上的字找。
  await dialog.locator("[role=tab]", { hasText: "更新與關於" }).click();
  const reset = dialog.locator("button", { hasText: "恢復預設值…" });
  await reset.scrollIntoViewIfNeeded();
  await reset.click();
  const ask = page.locator("dialog[open].choice");
  await ask.waitFor();
  assert.equal(await ask.locator("h2").textContent(), "要把所有設定恢復成預設值嗎？");
  assert.equal(
    await ask.locator("p").textContent(),
    "所有選項都會回到預設值，你自己加的這些也會清掉：自訂範本 2 個、自訂快速鍵 1 個。明暗、配色與版面配置不受影響。",
  );
  // 預設停在「取消」：順手按 Enter 或 Esc 不會清掉。
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), "取消");
  await page.keyboard.press("Enter");
  await ask.waitFor({ state: "detached" });
  assert.equal((await saved()).length, before, "取消：設定沒有動");

  await reset.click();
  await ask.getByRole("button", { name: "恢復預設值" }).click();
  await page.locator(".toast", { hasText: "已恢復預設值" }).waitFor();
  const last = (await saved()).at(-1);
  assert.deepEqual(last.templates, []);
  assert.deepEqual(last.keybindings, {});
  assert.equal(last.lineNumbers, false);
  assert.deepEqual(errors, []);
  await context.close();
});
