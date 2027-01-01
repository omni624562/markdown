/**
 * Wiki 頁面裡的連結都在 oMarker 裡開：相對路徑的子頁面、完整網址（主機名稱寫法和連線設定不同）、
 * 工作項目、Wiki 儲存庫裡的檔案；找不到的頁面只提示，不會開瀏覽器。
 * 先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { calls, open } from "./helpers.mjs";

const WIKI = {
  id: "w1",
  name: "Contoso.wiki",
  project: "Contoso",
  projectId: "p1",
  code: false,
  repositoryId: "r1",
  mappedPath: "/",
  version: "wikiMaster",
  webUrl: "https://ado.test/c/Contoso/_wiki/wikis/Contoso.wiki",
};
const PAGES = [
  {
    path: "/Portal專區",
    id: 1,
    children: [
      {
        path: "/Portal專區/BILLING",
        id: 2,
        children: [
          { path: "/Portal專區/BILLING/GET-STARTED-guide", id: 3, children: [] },
          { path: "/Portal專區/BILLING/Skill使用範例", id: 4, children: [] },
        ],
      },
    ],
  },
];
const BILLING = [
  "# BILLING",
  "",
  "- [開始](GET-STARTED-guide)",
  // 連線設定是 https://ado.test/c，連結只寫電腦名稱、用 http。
  "- [Skill 範例](http://ado/c/Contoso/_wiki/wikis/Contoso.wiki/4/Skill使用範例)",
  "- [工作項目](http://ado/c/Contoso/_workitems/edit/42)",
  "- [設定檔](release-notes.json)",
  "- [沒有這頁](沒有這頁)",
  "- [外部網站](https://example.com/doc)",
  "",
].join("\n");
const page = (content) => ({ content, webUrl: null, etag: null });
const ITEM = {
  id: 42,
  title: "修正登入",
  state: "Active",
  kind: "Task",
  project: "Contoso",
  assignedTo: "王小明",
  changed: "2026-10-30T00:00:00Z",
  priority: 2,
  webUrl: "https://ado.test/c/Contoso/_workitems/edit/42",
  createdBy: "王小明",
  area: "Contoso",
  iteration: "Contoso",
  tags: [],
  description: "<p>說明</p>",
  details: null,
  rev: 3,
  relations: [],
  attachments: [],
  comments: [],
};
const desktop = {
  ado_account: { url: "https://ado.test/c", name: "王小明" },
  // 陣列是依序的回應，回傳清單要再包一層。
  ado_wikis: [[WIKI]],
  ado_wiki_pages: [PAGES],
  ado_wiki_page: {
    $by: "path",
    values: {
      "/Portal專區": page("# Portal專區"),
      "/Portal專區/BILLING": page(BILLING),
      "/Portal專區/BILLING/GET-STARTED-guide": page("# 從這裡開始\n\n[回到 BILLING](../BILLING)"),
      "/Portal專區/BILLING/Skill使用範例": page("# Skill 範例"),
    },
  },
  ado_work_item: ITEM,
  ado_repo_text: '{ "version": "6.3.0" }',
};

/** 頁面內容自己的大標題（不算頁名和內容標題不同時，最上面補上的頁名）。 */
const heading = (p) => p.textContent(".issue-body h1:not([data-added])");
const externals = async (p) => (await calls(p)).filter((c) => c.cmd === "open_external").map((c) => c.args.url);

async function openComet(p) {
  await p.click("#side-tab-wiki");
  // 頁面樹一開始收著：展開「Portal專區」再點「BILLING」。
  await p.locator("#wiki-host li", { has: p.locator('.wiki-page[data-path="/Portal專區"]') }).locator(".wiki-toggle").first().click();
  await p.click('#wiki-host .wiki-page[data-path="/Portal專區/BILLING"]');
  await p.waitForFunction(() => document.querySelector(".issue-body h1:not([data-added])")?.textContent === "BILLING");
}

async function clickLink(p, text) {
  await p.locator(".issue-body a", { hasText: text }).click();
}

test("Wiki 頁面裡的子頁面、完整網址、工作項目都在 oMarker 裡開，不開瀏覽器", async () => {
  const { page: p, context, errors } = await open({ desktop });
  await openComet(p);

  // 相對路徑寫成「子頁面」（不是「BILLING/子頁面」）：當成目前頁面底下的子頁面。
  await clickLink(p, "開始");
  await p.waitForFunction(() => document.querySelector(".issue-body h1:not([data-added])")?.textContent === "從這裡開始");
  // 子頁面裡的 ../BILLING 回到上一層。
  await clickLink(p, "回到 BILLING");
  await p.waitForFunction(() => document.querySelector(".issue-body h1:not([data-added])")?.textContent === "BILLING");

  // 完整網址：只寫電腦名稱、http，也認得是連線中的伺服器。
  await clickLink(p, "Skill 範例");
  await p.waitForFunction(() => document.querySelector(".issue-body h1:not([data-added])")?.textContent === "Skill 範例");
  await p.keyboard.press("Alt+ArrowLeft");
  await p.waitForFunction(() => document.querySelector(".issue-body h1:not([data-added])")?.textContent === "BILLING");

  await clickLink(p, "工作項目");
  await p.waitForSelector(".ado-hero h1");
  assert.equal(await p.textContent(".ado-hero h1"), "修正登入");

  assert.deepEqual(await externals(p), []);
  assert.deepEqual(errors, []);
  await context.close();
});

test("Wiki 儲存庫裡的檔案開成唯讀分頁；找不到的頁面只提示；其他網站才用瀏覽器", async () => {
  const { page: p, context, errors } = await open({ desktop });
  await openComet(p);

  await clickLink(p, "設定檔");
  await p.waitForFunction(() => document.querySelector(".issue-body")?.textContent.includes('"version"'));
  const read = (await calls(p)).find((c) => c.cmd === "ado_repo_text");
  assert.equal(read.args.path, "/Portal專區/release-notes.json");
  assert.equal(read.args.repo, "Contoso.wiki");
  await p.keyboard.press("Alt+ArrowLeft");
  await p.waitForFunction(() => document.querySelector(".issue-body h1:not([data-added])")?.textContent === "BILLING");

  await clickLink(p, "沒有這頁");
  await p.waitForSelector(".toast", { hasText: "找不到連結的頁面：沒有這頁" });
  assert.equal(await heading(p), "BILLING");
  assert.deepEqual(await externals(p), []);

  await clickLink(p, "外部網站");
  await p.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "open_external"));
  assert.deepEqual(await externals(p), ["https://example.com/doc"]);
  assert.deepEqual(errors, []);
  await context.close();
});

test("網址只寫頁面編號、頁面樹裡又沒有編號（有些伺服器不回傳）：問伺服器那一頁在哪裡，在 oMarker 裡開", async () => {
  // 頁面樹沒有編號。
  const strip = (list) => list.map(({ id: _id, children, ...p }) => ({ ...p, children: strip(children) }));
  const START = "# 從這裡開始\n\n[返回 BILLING](https://ado.test/c/Contoso/_wiki/wikis/Contoso.wiki/1059)";
  const { page: p, context, errors } = await open({
    desktop: {
      ...desktop,
      ado_wiki_pages: [strip(PAGES)],
      ado_wiki_page: {
        $by: "path",
        values: { ...desktop.ado_wiki_page.values, "/Portal專區/BILLING/GET-STARTED-guide": page(START) },
      },
      ado_wiki_page_path: "/Portal專區/BILLING",
    },
  });
  await openComet(p);
  await clickLink(p, "開始");
  await p.waitForFunction(() => document.querySelector(".issue-body h1:not([data-added])")?.textContent === "從這裡開始");
  await clickLink(p, "返回 BILLING");
  await p.waitForFunction(() => document.querySelector(".issue-body h1:not([data-added])")?.textContent === "BILLING");
  const asked = (await calls(p)).find((c) => c.cmd === "ado_wiki_page_path").args;
  assert.deepEqual(asked, { projectId: "p1", wikiId: "w1", pageId: 1059 });
  assert.deepEqual(await externals(p), []);
  assert.deepEqual(errors, []);
  await context.close();
});

test("同一頁有好幾個連到圖片附件的連結：是一組，可以換上一張、下一張；換到那一張才向伺服器讀", async () => {
  const px = (b) => `data:image/png;base64,${b}`;
  const A = px("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==");
  const B = px("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==");
  const C = px("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==");
  const at = (id, name) => `https://ado.test/c/_apis/wit/attachments/${id}?fileName=${name}`;
  const SHOTS = [
    "# 測試截圖",
    "",
    `- [登入頁](${at("a1", "login.png")})`,
    `- [規格](${at("d9", "spec.pdf")})`,
    `- [首頁](${at("b2", "home.png")})`,
    `- [設定](${at("c3", "settings.png")})`,
    "",
  ].join("\n");
  const { page: p, context, errors } = await open({
    desktop: {
      ...desktop,
      ado_wiki_page: { $by: "path", values: { ...desktop.ado_wiki_page.values, "/Portal專區/BILLING": page(SHOTS) } },
      ado_image: { $by: "url", values: { [at("a1", "login.png")]: A, [at("b2", "home.png")]: B, [at("c3", "settings.png")]: C } },
    },
  });
  await p.click("#side-tab-wiki");
  await p.locator("#wiki-host li", { has: p.locator('.wiki-page[data-path="/Portal專區"]') }).locator(".wiki-toggle").first().click();
  await p.click('#wiki-host .wiki-page[data-path="/Portal專區/BILLING"]');
  await p.waitForFunction(() => document.querySelector(".issue-body h1:not([data-added])")?.textContent === "測試截圖");
  const read = async () => (await calls(p)).filter((c) => c.cmd === "ado_image").map((c) => c.args.url.split("fileName=")[1]);

  await clickLink(p, "首頁");
  const box = p.locator(".lightbox[open]");
  await box.locator(":scope > img").waitFor();
  // 三張圖是一組（PDF 的連結不算），從點的那一張開始；其他兩張還沒讀。
  assert.equal(await box.locator(".lightbox-count").textContent(), "2 / 3");
  assert.equal(await box.locator(".lightbox-name").textContent(), "home.png");
  assert.equal(await box.locator(":scope > img").getAttribute("src"), B);
  assert.deepEqual(await read(), ["home.png"]);
  await p.keyboard.press("ArrowRight");
  await p.waitForFunction((src) => document.querySelector(".lightbox[open] > img")?.getAttribute("src") === src, C);
  assert.equal(await box.locator(".lightbox-count").textContent(), "3 / 3");
  assert.deepEqual(await read(), ["home.png", "settings.png"]);
  // 回到看過的那一張：不再讀一次。
  await p.keyboard.press("ArrowLeft");
  assert.equal(await box.locator(":scope > img").getAttribute("src"), B);
  assert.deepEqual(await read(), ["home.png", "settings.png"]);
  assert.deepEqual(await externals(p), []);
  assert.deepEqual(errors, []);
  await context.close();
});

test("Wiki 頁面裡連到圖片（附件、儲存庫的圖片網址）：在 oMarker 裡放大檢視，不開瀏覽器", async () => {
  const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
  const IMAGES = [
    "# 預期結果畫面",
    "",
    "- 申請中畫面：[查看 S07 原圖](/.attachments/S07-1.png)。",
    "- 補件畫面：[查看 S08 原圖](http://ado/c/Contoso/_apis/git/repositories/r1/items?path=%2F.attachments%2FS08-2.png&download=false)。",
    "- [附件的圖](https://ado.test/c/_apis/wit/attachments/9f8e?fileName=S09.png)",
    "",
  ].join("\n");
  const { page: p, context, errors } = await open({
    desktop: {
      ...desktop,
      ado_wiki_page: { $by: "path", values: { ...desktop.ado_wiki_page.values, "/Portal專區/BILLING": page(IMAGES) } },
      ado_wiki_image: PNG,
      ado_image: PNG,
    },
  });
  await p.click("#side-tab-wiki");
  await p.locator("#wiki-host li", { has: p.locator('.wiki-page[data-path="/Portal專區"]') }).locator(".wiki-toggle").first().click();
  await p.click('#wiki-host .wiki-page[data-path="/Portal專區/BILLING"]');
  await p.waitForFunction(() => document.querySelector(".issue-body h1:not([data-added])")?.textContent === "預期結果畫面");

  const viewed = async (text) => {
    await clickLink(p, text);
    await p.waitForSelector(".lightbox[open] img");
    assert.equal(await p.getAttribute(".lightbox[open] img", "src"), PNG);
    await p.keyboard.press("Escape");
    await p.waitForSelector(".lightbox[open]", { state: "detached" }).catch(() => p.waitForSelector(".lightbox:not([open])", { state: "attached" }));
  };
  await viewed("查看 S07 原圖");
  await viewed("查看 S08 原圖");
  await viewed("附件的圖");
  const reads = (await calls(p)).filter((c) => c.cmd === "ado_wiki_image").map((c) => [c.args.repositoryId, c.args.path]);
  assert.deepEqual(reads, [
    ["r1", "/.attachments/S07-1.png"],
    ["r1", "/.attachments/S08-2.png"],
  ]);
  assert.equal((await calls(p)).find((c) => c.cmd === "ado_image").args.url, "https://ado.test/c/_apis/wit/attachments/9f8e?fileName=S09.png");
  assert.deepEqual(await externals(p), []);
  assert.deepEqual(errors, []);
  await context.close();
});

test("Wiki 頁面裡連到 PDF 附件（/.attachments/…、儲存庫的網址）：下載後開成檢視分頁，不開瀏覽器", async () => {
  const DOCS = ["# 規格", "", "- [規格書](/.attachments/規格書.pdf)", "- [另一份](http://ado/c/Contoso/_apis/git/repositories/r1/items?path=%2F.attachments%2F附錄.pdf)", ""].join("\n");
  const TEMP = "C:\\Users\\me\\AppData\\Local\\Temp\\omarker-attachments\\0a1b\\規格書.pdf";
  const { page: p, context, errors } = await open({
    desktop: {
      ...desktop,
      ado_wiki_page: { $by: "path", values: { ...desktop.ado_wiki_page.values, "/Portal專區/BILLING": page(DOCS) } },
      ado_repo_file_view: TEMP,
    },
  });
  await p.click("#side-tab-wiki");
  await p.locator("#wiki-host li", { has: p.locator('.wiki-page[data-path="/Portal專區"]') }).locator(".wiki-toggle").first().click();
  await p.click('#wiki-host .wiki-page[data-path="/Portal專區/BILLING"]');
  await p.waitForFunction(() => document.querySelector(".issue-body h1:not([data-added])")?.textContent === "規格");
  await clickLink(p, "規格書");
  await p.locator(".pdf-view iframe.pdf-view-frame").waitFor({ state: "attached" });
  const asked = (await calls(p)).filter((c) => c.cmd === "ado_repo_file_view").map((c) => [c.args.repositoryId, c.args.path]);
  assert.deepEqual(asked, [["r1", "/.attachments/規格書.pdf"]]);
  assert.deepEqual(await externals(p), []);
  assert.deepEqual(errors, []);
  await context.close();
});

test("Wiki 頁面裡連到 ZIP 附件（/.attachments/…、儲存庫的網址）：開一個分頁列出裡面的檔案，不開瀏覽器", async () => {
  const DOCS = ["# 報告", "", "- [測試報告](/.attachments/測試報告.zip)", "- [壓測報告](http://ado/c/Contoso/_apis/git/repositories/r1/items?path=%2F.attachments%2F壓測報告.zip)", ""].join("\n");
  const entry = (name, index) => ({ name, path: name, isDir: false, size: 2048, modified: Date.now(), index });
  const listing = (name, entries) => ({ name, path: "", parent: null, entries, more: false, files: entries.length, skipped: 0, depth: 1 });
  const { page: p, context, errors } = await open({
    desktop: {
      ...desktop,
      ado_wiki_page: { $by: "path", values: { ...desktop.ado_wiki_page.values, "/Portal專區/BILLING": page(DOCS) } },
      ado_zip_repo_file: { $by: "path", values: { "/.attachments/測試報告.zip": { id: "z1", name: "測試報告.zip" }, "/.attachments/壓測報告.zip": { id: "z2", name: "壓測報告.zip" } } },
      zip_list: { $by: "id", values: { z1: listing("測試報告.zip", [entry("SIT 報告.docx", 0)]), z2: listing("壓測報告.zip", [entry("第一輪結果.txt", 0)]) } },
    },
  });
  await p.click("#side-tab-wiki");
  await p.locator("#wiki-host li", { has: p.locator('.wiki-page[data-path="/Portal專區"]') }).locator(".wiki-toggle").first().click();
  await p.click('#wiki-host .wiki-page[data-path="/Portal專區/BILLING"]');
  await p.waitForFunction(() => document.querySelector(".issue-body h1:not([data-added])")?.textContent === "報告");
  await clickLink(p, "測試報告");
  await p.locator(".issue-body table.folder-list a.folder-entry", { hasText: "SIT 報告.docx" }).waitFor();
  assert.equal(await p.locator("#tab-bar .tab[aria-selected=true] .tab-name").textContent(), "測試報告.zip");
  // 回到頁面，再點寫成儲存庫網址的那一個。
  await p.keyboard.press("Alt+ArrowLeft");
  await p.waitForFunction(() => document.querySelector(".issue-body h1:not([data-added])")?.textContent === "報告");
  await clickLink(p, "壓測報告");
  await p.locator(".issue-body table.folder-list a.folder-entry", { hasText: "第一輪結果.txt" }).waitFor();
  const asked = (await calls(p)).filter((c) => c.cmd === "ado_zip_repo_file").map((c) => c.args.path);
  assert.deepEqual(asked, ["/.attachments/測試報告.zip", "/.attachments/壓測報告.zip"]);
  assert.deepEqual(await externals(p), []);
  assert.equal(await p.locator(".toast", { hasText: "找不到連結的頁面" }).count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test("螢幕縮放 150%：Wiki 頁面裡的截圖照截圖當時的大小；用 =300x 設定過寬度的不變", async () => {
  const maker = await open({});
  const shot = await maker.page.evaluate(() => {
    const c = Object.assign(document.createElement("canvas"), { width: 600, height: 300 });
    c.getContext("2d").fillRect(0, 0, 600, 300);
    return c.toDataURL("image/png");
  });
  await maker.context.close();
  const text = "# 安裝\n\n![截圖](/.attachments/a.png)\n\n![設定過](/.attachments/b.png =300x)\n\n![附件](https://ado.test/c/_apis/wit/attachments/9f8e?fileName=c.png)\n";
  const { page: p, context, errors } = await open({
    deviceScaleFactor: 1.5,
    desktop: { ...desktop, ado_wiki_page: { $by: "path", values: { ...desktop.ado_wiki_page.values, "/Portal專區/BILLING": page(text) } }, ado_wiki_image: shot, ado_image: shot },
  });
  await p.click("#side-tab-wiki");
  await p.locator("#wiki-host li", { has: p.locator('.wiki-page[data-path="/Portal專區"]') }).locator(".wiki-toggle").first().click();
  await p.click('#wiki-host .wiki-page[data-path="/Portal專區/BILLING"]');
  const width = async (alt) => {
    const img = p.locator(`.issue-body img[alt="${alt}"][src]`);
    await img.waitFor();
    return img.evaluate((el) => el.decode().then(() => new Promise((r) => requestAnimationFrame(() => r(Math.round(el.getBoundingClientRect().width))))));
  };
  assert.equal(await width("截圖"), 400);
  assert.equal(await width("設定過"), 300);
  assert.equal(await width("附件"), 400);
  assert.deepEqual(errors, []);
  await context.close();
});

test("螢幕縮放 150%：編輯 Wiki 頁面時，編輯器與預覽裡的截圖也照截圖當時的大小；很高的圖不壓扁", async () => {
  const maker = await open({});
  const [shot, tall, wide] = await maker.page.evaluate(() =>
    [[600, 300], [600, 1800], [1800, 600]].map(([w, h]) => {
      const c = Object.assign(document.createElement("canvas"), { width: w, height: h });
      c.getContext("2d").fillRect(0, 0, w, h);
      return c.toDataURL("image/png");
    }),
  );
  await maker.context.close();
  const text = "# 安裝\n\n開頭\n\n![截圖](/.attachments/a.png)\n\n![設定過|300](/.attachments/a.png)\n\n![很高](/.attachments/t.png)\n\n![很寬](/.attachments/w.png)\n";
  const { page: p, context, errors } = await open({
    deviceScaleFactor: 1.5,
    viewport: { width: 2300, height: 1400 },
    desktop: {
      ...desktop,
      ado_wiki_page: { $by: "path", values: { ...desktop.ado_wiki_page.values, "/Portal專區/BILLING": { ...page(text), etag: '"1"' } } },
      ado_wiki_page_info: null,
      ado_wiki_image: { $by: "path", values: { "/.attachments/a.png": shot, "/.attachments/t.png": tall, "/.attachments/w.png": wide } },
    },
  });
  await p.click("#side-tab-wiki");
  await p.locator("#wiki-host li", { has: p.locator('.wiki-page[data-path="/Portal專區"]') }).locator(".wiki-toggle").first().click();
  await p.click('#wiki-host .wiki-page[data-path="/Portal專區/BILLING"]');
  await p.locator(".issue-actions .btn-primary", { hasText: "編輯" }).click();
  const size = async (root, alt) => {
    const img = p.locator(`${root} img[alt="${alt}"][src]`);
    await img.waitFor();
    return img.evaluate((el) => el.decode().then(() => new Promise((r) => requestAnimationFrame(() => r([Math.round(el.getBoundingClientRect().width), Math.round(el.getBoundingClientRect().height)])))));
  };
  for (const [name, root, high] of [["即時預覽", ".cm-content", [160, 480]], ["分割", "#preview", [400, 1200]]]) {
    await p.locator(".view-switch button", { hasText: name }).click();
    assert.deepEqual(await size(root, "截圖"), [400, 200], name);
    assert.deepEqual(await size(root, "設定過"), [300, 150], name);
    assert.deepEqual(await size(root, "很高"), high, name);
    assert.deepEqual(await size(root, "很寬"), [600, 200], `${name}：最寬 600`);
  }
  // 打字後預覽更新，圖片的大小不變。
  await p.locator(".cm-content").click();
  await p.keyboard.press("Control+Home");
  await p.keyboard.press("End");
  await p.keyboard.type("步驟");
  await p.locator("#preview h1", { hasText: "安裝步驟" }).waitFor();
  assert.deepEqual(await size("#preview", "截圖"), [400, 200]);
  assert.deepEqual(errors, []);
  await context.close();
});
