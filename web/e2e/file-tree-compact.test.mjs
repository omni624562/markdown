/**
 * 檔案樹：裡面只有一個資料夾的連續資料夾合併成一列（`src/main/java`），少佔幾列、少縮排幾層；
 * 這一列代表最後那個資料夾，前面每一段可以各自按右鍵。用假的原生端（見 helpers.mjs）。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { open } from "./helpers.mjs";

const R = "/notes";
const entry = (path, isDir = false) => ({ name: path.slice(path.lastIndexOf("/") + 1), path, isDir });
const ORDER = `${R}/src/main/java/com/contoso/order`;
const desktop = (extra = {}) => ({
  startup_target: { kind: "folder", path: R, name: "notes" },
  list_dir: {
    $by: "path",
    values: {
      [R]: [entry(`${R}/docs`, true), entry(`${R}/src`, true), entry(`${R}/pom.xml`)],
      [`${R}/docs`]: [entry(`${R}/docs/README.md`), entry(`${R}/docs/spec`, true)],
      [`${R}/src`]: [entry(`${R}/src/main`, true)],
      [`${R}/src/main`]: [entry(`${R}/src/main/java`, true)],
      [`${R}/src/main/java`]: [entry(`${R}/src/main/java/com`, true)],
      [`${R}/src/main/java/com`]: [entry(`${R}/src/main/java/com/contoso`, true)],
      [`${R}/src/main/java/com/contoso`]: [entry(ORDER, true)],
      [ORDER]: [entry(`${ORDER}/controller`, true), entry(`${ORDER}/dto`, true), entry(`${ORDER}/OrderService.java`)],
      [`${ORDER}/controller`]: [entry(`${ORDER}/controller/OrderController.java`)],
      [`${ORDER}/dto`]: [],
    },
  },
  list_files: [[]],
  scan_docs: [[]],
  ...extra,
});
const rows = (page) =>
  page.$$eval("#file-tree .tree-row", (list) => list.map((r) => `${r.style.getPropertyValue("--level")} ${r.querySelector(":scope > span:not(.git-badge)").textContent}${r.getAttribute("aria-expanded") === "true" ? " ▾" : ""}`));
const row = (page, path) => page.locator(`#file-tree .tree-row[data-path="${path}"]`);

test("展開只有一個資料夾的資料夾：一路合併成一列並展開到有內容的那一層；收合、再展開都是最後那個資料夾", async () => {
  const { page, context, errors } = await open({ desktop: desktop() });
  await row(page, `${R}/src`).waitFor();
  assert.deepEqual(await rows(page), ["0 docs", "0 src", "0 pom.xml"]);
  await row(page, `${R}/src`).click();
  await row(page, ORDER).waitFor();
  assert.deepEqual(await rows(page), ["0 docs", "0 src/main/java/com/contoso/order ▾", "1 controller", "1 dto", "1 OrderService.java", "0 pom.xml"]);
  // 有檔案的資料夾不合併。
  await row(page, `${R}/docs`).click();
  await row(page, `${R}/docs/spec`).waitFor();
  assert.deepEqual((await rows(page)).slice(0, 3), ["0 docs ▾", "1 README.md", "1 spec"]);
  // 裡面只有一個檔案的資料夾也不合併。
  await row(page, `${ORDER}/controller`).click();
  await row(page, `${ORDER}/controller/OrderController.java`).waitFor();
  assert.ok((await rows(page)).includes("1 controller ▾"));
  // 收合：整列留著，內容收起來；再點一下展開。
  await row(page, ORDER).click();
  await page.waitForFunction((p) => !document.querySelector(`#file-tree .tree-row[data-path="${p}/dto"]`), ORDER);
  assert.ok((await rows(page)).includes("0 src/main/java/com/contoso/order"));
  await row(page, ORDER).click();
  await row(page, `${ORDER}/dto`).waitFor();
  // 鍵盤：往左收合、往右展開。
  await row(page, ORDER).focus();
  await page.keyboard.press("ArrowLeft");
  await page.waitForFunction((p) => !document.querySelector(`#file-tree .tree-row[data-path="${p}/dto"]`), ORDER);
  await page.keyboard.press("ArrowRight");
  await row(page, `${ORDER}/dto`).waitFor();
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("data-path")), ORDER);
  assert.deepEqual(errors, []);
  await context.close();
});

test("合併的列：右鍵點前面的一段是那個資料夾的選單，點其他地方是最後那個資料夾的", async () => {
  const { page, context, errors } = await open({ desktop: desktop() });
  await row(page, `${R}/src`).click();
  await row(page, ORDER).waitFor();
  // 前面的一段：重新命名的是那個資料夾（輸入框裡是它的名稱）。
  await row(page, ORDER).locator(".tree-seg", { hasText: "java" }).click({ button: "right" });
  await page.locator(".menu:popover-open").getByRole("menuitem", { name: "重新命名" }).click();
  const input = page.locator("#file-tree .tree-input");
  await input.waitFor();
  assert.equal(await input.inputValue(), "java");
  await page.keyboard.press("Escape");
  // 最後一段（和列上其他地方）：最後那個資料夾。
  await row(page, ORDER).locator(".tree-seg", { hasText: "order" }).click({ button: "right" });
  await page.locator(".menu:popover-open").getByRole("menuitem", { name: "重新命名" }).click();
  await input.waitFor();
  assert.equal(await input.inputValue(), "order");
  await page.keyboard.press("Escape");
  // 「⋯」是最後那個資料夾：在裡面新增檔案，輸入框出現在它的內容裡。
  await row(page, ORDER).hover();
  await row(page, ORDER).locator(".tree-more").click();
  await page.locator(".menu:popover-open").getByRole("menuitem", { name: "新增檔案" }).click();
  await input.waitFor();
  assert.equal(await input.evaluate((el) => el.closest("[role=group]")?.getAttribute("data-dir")), ORDER);
  await page.keyboard.press("Escape");
  assert.deepEqual(errors, []);
  await context.close();
});

test("記得的展開狀態、目前的檔案在合併的資料夾裡：重新畫出來一樣是合併的；層次有引導線", async () => {
  const file = `${ORDER}/OrderService.java`;
  const { page, context, errors } = await open({
    desktop: desktop({ reopen_file: { $by: "path", values: { [file]: { path: file, name: "OrderService.java", text: "class OrderService {}\n", encoding: "utf-8" } } } }),
  });
  await row(page, `${R}/src`).click();
  await row(page, file).click();
  await page.waitForFunction(() => document.querySelector("#tab-bar .tab[aria-selected=true] .tab-name")?.textContent === "OrderService.java");
  assert.equal(await row(page, file).getAttribute("aria-selected"), "true");
  assert.ok((await rows(page)).includes("0 src/main/java/com/contoso/order ▾"));
  const guide = await page.locator(`#file-tree [role=group][data-dir="${ORDER}"]`).evaluate((g) => getComputedStyle(g, "::before").width);
  assert.equal(guide, "1px");
  assert.deepEqual(errors, []);
  await context.close();
});
