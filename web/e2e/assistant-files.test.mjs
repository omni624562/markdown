/**
 * 助理讀專案裡的檔案（app/assistant-files.ts）：問題裡寫了專案裡的路徑、檔名或類別名稱就附上內容，
 * 寫的是資料夾就附上檔案清單；專案以外的路徑不讀。地端模型也能問整個專案（含程式碼）。
 * 用假的原生端（見 helpers.mjs）。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { calls, open } from "./helpers.mjs";

const ROOT = "C:\\Users\\me\\Documents\\產品";
const file = (rel) => ({ rel, path: `${ROOT}\\${rel.replace(/\//g, "\\")}` });
const FILES = ["README.md", "src/main/java/app/OrderService.java", "src/main/java/app/OrderController.java", "docs/規格.md"].map(file);
const [, SERVICE, CONTROLLER] = FILES.map((f) => f.path);
const JAVA = "package app;\n\npublic class OrderService {\n  void save() {}\n}\n";
const LOCAL = { localModelEnabled: true, localModelUrl: "http://llm.test:8000/v1", localModelName: "gemma" };
const desktop = (settings) => ({
  startup_target: { kind: "folder", path: ROOT, name: "產品" },
  list_dir: { $by: "path", values: { [ROOT]: [] } },
  load_settings: JSON.stringify({ assistantProjects: [ROOT], assistantConfirmed: [ROOT], ...settings }),
  assistant_key_status: true,
  assistant_usage: { month: "2026-12", usd: 1.5, limit: 10 },
  local_model_key_status: false,
  list_files: [FILES],
  read_docs: { $by: "paths", values: { [SERVICE]: [JAVA], [CONTROLLER]: ["class OrderController {}"], [`${SERVICE},${CONTROLLER}`]: [JAVA, "class OrderController {}"], [`${CONTROLLER},${SERVICE}`]: ["class OrderController {}", JAVA] } },
});
const ask = async (page, text, cmd, n) => {
  await page.locator("#assistant-panel textarea").fill(text);
  await page.locator("#assistant-panel textarea").press("Enter");
  await page.waitForFunction(([cmd, n]) => window.__fake.calls.filter((c) => c.cmd === cmd).length === n, [cmd, n]);
  return page.evaluate(([cmd, n]) => {
    const call = window.__fake.calls.filter((c) => c.cmd === cmd)[n - 1];
    window.__fake.emit("assistant-run", { kind: "delta", id: call.args.id, text: "好的。" });
    window.__fake.emit("assistant-run", { kind: "done", id: call.args.id, usd: 0, monthUsd: 0, stop: null, local: cmd === "local_model_send" });
    return call.args.request;
  }, [cmd, n]);
};
const openAssistant = async (page) => {
  await page.locator(".cm-content").focus();
  await page.keyboard.press("Control+Shift+L");
  await page.locator("#assistant-panel textarea").waitFor();
};
const scopes = (page) => page.locator("#assistant-panel .assistant-user").last().locator(".assistant-scope").allTextContents();

test("地端模型：問題裡寫了專案的資料夾就附上檔案清單和裡面檔案的內容；接著問時還在；專案以外的不讀", async () => {
  const { page, context, errors } = await open({ desktop: desktop(LOCAL) });
  await openAssistant(page);
  const names = ["src 的檔案清單", "src/main/java/app/OrderController.java", "src/main/java/app/OrderService.java"];

  let req = await ask(page, `請看 ${ROOT}\\src 裡有哪些程式`, "local_model_send", 1);
  let notes = req.messages.at(-1).notes;
  assert.deepEqual(notes.map((n) => n.name), names);
  assert.equal(notes[0].text, "src/main/java/app/OrderController.java\nsrc/main/java/app/OrderService.java");
  assert.equal(notes[2].text, JAVA);
  // 助理知道自己看得到什麼，不會再說「基於安全考量」。
  assert.match(req.system, /oMarker 會自動附上那個檔案的內容/);
  assert.deepEqual(await scopes(page), ["附上專案裡 2 個檔案的內容", "附上 1 個資料夾的檔案清單"]);

  // 接著問（沒有再寫路徑）：剛才的資料夾還附著。
  req = await ask(page, "可以怎麼改善？", "local_model_send", 2);
  assert.deepEqual(req.messages.at(-1).notes.map((n) => n.name), names);

  // 專案以外的路徑不讀，並且說清楚。
  await ask(page, "C:\\Users\\me\\Desktop\\密碼.txt 寫了什麼", "local_model_send", 3);
  assert.ok((await scopes(page)).includes("專案以外的路徑不會讀取"));
  const read = (await calls(page)).filter((c) => c.cmd === "read_docs").flatMap((c) => c.args.paths);
  assert.deepEqual([...new Set(read)].sort(), [CONTROLLER, SERVICE].sort());

  // 開新對話：不再附。
  await page.locator("#assistant-panel").getByRole("button", { name: "新對話" }).click();
  req = await ask(page, "你好", "local_model_send", 4);
  assert.equal(req.messages.at(-1).notes, undefined);

  // 只寫類別名稱：附上那一個檔案。
  req = await ask(page, "OrderService 的 save 做了什麼？", "local_model_send", 5);
  assert.deepEqual(req.messages.at(-1).notes, [{ name: "src/main/java/app/OrderService.java", text: JAVA }]);
  assert.deepEqual(await scopes(page), ["附上專案裡 1 個檔案的內容"]);
  assert.deepEqual(errors, []);
  await context.close();
});

test("問整個專案時指名了資料夾：只在那個資料夾裡找", async () => {
  const d = desktop(LOCAL);
  const docs = [
    { path: `${ROOT}\\docs\\規格.md`, rel: "docs/規格.md", mtime: 1, info: { tasks: [], tags: [], links: [] } },
    { path: `${ROOT}\\README.md`, rel: "README.md", mtime: 1, info: { tasks: [], tags: [], links: [] } },
  ];
  d.scan_docs = [docs];
  d.read_docs = { $by: "paths", values: { [docs[0].path]: ["# 規格\n\n訂單要先驗證。"] } };
  const { page, context, errors } = await open({ desktop: d });
  await openAssistant(page);
  await page.locator("#assistant-plus").click();
  await page.locator("#assistant-plus-popover").getByRole("menuitemcheckbox", { name: "問整個專案" }).click();
  await page.locator("#assistant-panel .assistant-chip", { hasText: "整個專案" }).waitFor();
  const req = await ask(page, "docs/ 裡訂單的規則是什麼？", "local_model_send", 1);
  const names = req.messages.at(-1).notes.map((n) => n.name);
  assert.ok(names.includes("docs/規格.md"), names.join());
  assert.ok(!names.includes("README.md"), names.join());
  assert.deepEqual(errors, []);
  await context.close();
});

test("地端模型：上下文放不下時只附前面一段，並且說明", async () => {
  const d = desktop({ ...LOCAL, localModelContext: 2048, localModelMaxTokens: 512 });
  const long = `class OrderService {\n${"  int value = 1;\n".repeat(2000)}}`;
  d.read_docs = { $by: "paths", values: { [SERVICE]: [long] } };
  const { page, context, errors } = await open({ desktop: d });
  await openAssistant(page);
  const req = await ask(page, "OrderService.java 有什麼問題？", "local_model_send", 1);
  const [note] = req.messages.at(-1).notes;
  assert.equal(note.name, "src/main/java/app/OrderService.java");
  assert.ok(note.text.length < 6000, String(note.text.length));
  assert.match(note.text, /後面沒有附上/);
  assert.deepEqual(await scopes(page), ["附上專案裡 1 個檔案的內容", "內容太長，只附上一部分"]);
  assert.deepEqual(errors, []);
  await context.close();
});

test("地端模型：上下文連一個檔案都放不下時，問題照樣送出，只是不附檔案並且說明", async () => {
  const d = desktop({ ...LOCAL, localModelContext: 1024, localModelMaxTokens: 512 });
  d.read_docs = { $by: "paths", values: { [SERVICE]: ["class OrderService {}"] } };
  const { page, context, errors } = await open({ desktop: d });
  await openAssistant(page);
  const req = await ask(page, "OrderService.java 有什麼問題？", "local_model_send", 1);
  assert.equal(req.messages.at(-1).notes, undefined);
  assert.match(req.messages.at(-1).content, /OrderService\.java 有什麼問題/);
  assert.deepEqual(await scopes(page), ["內容太長，沒有附上專案裡的檔案"]);
  assert.equal(await page.locator(".toast").count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test("地端模型也能問整個專案：筆記以外，程式碼裡和問題相關的檔案也一起送", async () => {
  const d = desktop(LOCAL);
  d.scan_docs = [[]];
  d.search = { files: [{ path: SERVICE, rel: "src/main/java/app/OrderService.java", matches: [{ line: 3, text: "public class OrderService {", ranges: [[13, 25]], column: 13 }] }], total: 1, truncated: false };
  const { page, context, errors } = await open({ desktop: d });
  await openAssistant(page);
  await page.locator("#assistant-plus").click();
  await page.locator("#assistant-plus-popover").getByRole("menuitemcheckbox", { name: "問整個專案" }).click();
  await page.locator("#assistant-panel .assistant-chip", { hasText: "整個專案" }).waitFor();
  const req = await ask(page, "訂單儲存的流程 orderservice", "local_model_send", 1);
  assert.deepEqual(req.messages.at(-1).notes, [{ name: "src/main/java/app/OrderService.java", text: JAVA }]);
  assert.deepEqual(await scopes(page), ["根據專案裡 1 個檔案"]);
  assert.deepEqual(errors, []);
  await context.close();
});

test("Claude API 助理：問題裡寫了檔名一樣附上（可以標出處）", async () => {
  const { page, context, errors } = await open({ desktop: desktop({ claudeApiEnabled: true }) });
  await openAssistant(page);
  const req = await ask(page, "比較 OrderService.java 和 OrderController.java", "assistant_send", 1);
  assert.deepEqual(req.messages.at(-1).notes, [
    { name: "src/main/java/app/OrderService.java", text: JAVA },
    { name: "src/main/java/app/OrderController.java", text: "class OrderController {}" },
  ]);
  assert.deepEqual(await scopes(page), ["附上專案裡 2 個檔案的內容"]);
  assert.deepEqual(errors, []);
  await context.close();
});
