import assert from "node:assert/strict";
import test from "node:test";
import { type ItemPlacing, arrangeTabs, reorderTabs, itemTabText, neighborAfterClose, parseSavedItemTabs, placeNewItem } from "./item-tabs.ts";

test("關掉分頁後切到右邊那一個，最右邊時切到左邊", () => {
  assert.equal(neighborAfterClose(["a", "b", "c"], "b"), "c");
  assert.equal(neighborAfterClose(["a", "b", "c"], "c"), "b");
  assert.equal(neighborAfterClose(["a"], "a"), null);
  assert.equal(neighborAfterClose(["a"], "x"), null);
});

test("讀回存下的分頁", () => {
  const raw = JSON.stringify([
    { key: "ado:1", name: "修正登入", title: "Bug 1：修正登入", origin: "ado", preview: true, ref: { workItem: 1, kind: "Bug", title: "修正登入" } },
    { key: "wiki:w:/安裝", name: "安裝", origin: "wiki", preview: true, ref: { wiki: "w", wikiName: "P.wiki", path: "/安裝" } },
    { key: "ado:1", name: "重複", origin: "ado", ref: { workItem: 1, kind: "Bug", title: "x" } },
    { key: "github:3", name: "不能還原", origin: "github", ref: { workItem: 3, kind: "Bug", title: "x" } },
    { key: "ado:4", name: "壞的", origin: "ado", ref: { workItem: -4 } },
    // 檔案捷徑不是項目分頁（檔案開成文件的分頁）。
    { key: "wiki:w:/x", name: "檔案", origin: "wiki", ref: { file: "D:\\筆記\\週報.md" } },
    "x",
  ]);
  assert.deepEqual(parseSavedItemTabs(raw), [
    // 舊版存的 preview（預覽分頁）不再使用，讀回時拿掉。
    { key: "ado:1", name: "修正登入", title: "Bug 1：修正登入", origin: "ado", ref: { workItem: 1, kind: "Bug", title: "修正登入" }, after: null, pinned: false },
    // 沒有滑鼠提示時用名稱。
    { key: "wiki:w:/安裝", name: "安裝", title: "安裝", origin: "wiki", ref: { wiki: "w", wikiName: "P.wiki", path: "/安裝" }, after: null, pinned: false },
  ]);
  // 位置與固定。
  const placed = parseSavedItemTabs(
    JSON.stringify([{ key: "ado:5", name: "x", origin: "ado", preview: true, pinned: true, after: "d1", ref: { workItem: 5, kind: "Task", title: "x" } }]),
  );
  assert.equal(placed[0].after, "d1");
  assert.equal(placed[0].pinned, true);
  assert.deepEqual(parseSavedItemTabs(null), []);
  assert.deepEqual(parseSavedItemTabs("{"), []);
  assert.deepEqual(parseSavedItemTabs("{}"), []);
});

test("分頁的順序：固定的在前，項目接在它後面的文件後面", () => {
  const docs = [{ id: "p", pinned: true }, { id: "a" }, { id: "b" }];
  const items = [
    { id: "i1", after: "a", pinned: false },
    { id: "i2", after: null, pinned: false },
    { id: "i3", after: "b", pinned: false },
    { id: "i4", after: "a", pinned: false },
    { id: "i5", after: "p", pinned: false },
    { id: "i6", after: "gone", pinned: false },
    { id: "i7", after: "b", pinned: true },
  ];
  assert.deepEqual(arrangeTabs(docs, items), ["p", "i7", "i2", "i5", "a", "i1", "i4", "b", "i3", "i6"]);
  assert.deepEqual(arrangeTabs([{ id: "a" }], []), ["a"]);
});

test("新的項目分頁放在目前分頁的右邊", () => {
  const docs = [{ id: "p", pinned: true }, { id: "a" }, { id: "b" }];
  const items = [
    { id: "i1", after: "a", pinned: false },
    { id: "i2", after: "a", pinned: false },
    { id: "i3", after: "b", pinned: false },
    { id: "i9", after: "b", pinned: true },
  ];
  // 目前是文件 a：接在 a 後面、排在 a 原有的項目前面。
  assert.deepEqual(placeNewItem(docs, items, "a"), { after: "a", index: 0 });
  // 目前是項目 i1：緊接在 i1 後面。
  assert.deepEqual(placeNewItem(docs, items, "i1"), { after: "a", index: 1 });
  // 目前是文件 b（後面已經有 i3）。
  assert.deepEqual(placeNewItem(docs, items, "b"), { after: "b", index: 2 });
  // 目前是固定的文件或項目：放在一般分頁最前面。
  assert.deepEqual(placeNewItem(docs, items, "p"), { after: null, index: 4 });
  assert.deepEqual(placeNewItem(docs, items, "i9"), { after: null, index: 4 });
  // 新的放進去後，順序符合「右邊」。
  const next: ItemPlacing[] = [...items];
  const at = placeNewItem(docs, items, "a");
  next.splice(at.index, 0, { id: "new", after: at.after, pinned: false });
  assert.deepEqual(arrangeTabs(docs, next), ["p", "i9", "a", "new", "i1", "i2", "b", "i3"]);
});

test("分頁上的字：工作項目加編號與類型，Wiki 頁面提示完整位置", () => {
  assert.deepEqual(itemTabText("定義需求", "Task 12：定義需求", { workItem: 12, kind: "User Story", title: "定義需求" }), {
    name: "12 定義需求",
    title: "Task 12：定義需求",
    kind: "user-story",
  });
  assert.deepEqual(itemTabText("安裝", "P.wiki：安裝", { wiki: "w1", wikiName: "P.wiki", path: "/產品/說明/安裝" }), {
    name: "安裝",
    title: "P.wiki › 產品 › 說明 › 安裝",
  });
  // 不知道 Wiki 名稱時只列路徑；沒有對應的捷徑（附件）維持原樣。
  assert.equal(itemTabText("A", "x", { wiki: "w1", wikiName: "", path: "/A" }).title, "A");
  assert.deepEqual(itemTabText("#3 問題", "GitHub：#3", null), { name: "#3 問題", title: "GitHub：#3" });
});

test("拖曳改分頁順序：文件與項目分頁都能移動，項目分頁跟著放到的位置改接在前面的文件後面", () => {
  const docs = [{ id: "a" }, { id: "b" }, { id: "c" }];
  const items = [{ id: "x", after: "a", pinned: false }];
  // 原本：a x b c
  assert.deepEqual(arrangeTabs(docs, items), ["a", "x", "b", "c"]);
  // 把 c 拖到 a 前面：c a x b
  const r1 = reorderTabs(docs, items, "c", "a", true)!;
  assert.deepEqual(r1.docs, ["c", "a", "b"]);
  assert.deepEqual(arrangeTabs(r1.docs.map((id) => ({ id })), r1.items.map((i) => ({ ...i, pinned: false }))), ["c", "a", "x", "b"]);
  // 把項目 x 拖到 c 後面：a b c x
  const r2 = reorderTabs(docs, items, "x", "c", false)!;
  assert.deepEqual(r2.items, [{ id: "x", after: "c" }]);
  assert.deepEqual(arrangeTabs(r2.docs.map((id) => ({ id })), r2.items.map((i) => ({ ...i, pinned: false }))), ["a", "b", "c", "x"]);
  // 把項目 x 拖到最前面：x a b c（接在「最前面」）。
  const r3 = reorderTabs(docs, items, "x", "a", true)!;
  assert.deepEqual(r3.items, [{ id: "x", after: null }]);
  // 拖到自己、拖過固定與一般的界線：不動。
  assert.equal(reorderTabs(docs, items, "a", "a", true), null);
  assert.equal(reorderTabs([{ id: "p", pinned: true }, ...docs], items, "a", "p", true), null);
});

test("檢視本機檔案的分頁（圖片、PDF、Office）也會存下來；暫存資料夾裡的附件、路徑不對的不存", async () => {
  const { viewedFile } = await import("./item-tabs.ts");
  assert.equal(viewedFile("pdf:C:\\Users\\me\\筆記\\報告.pdf"), "C:\\Users\\me\\筆記\\報告.pdf");
  assert.equal(viewedFile("office:/home/me/notes/預算.xlsx"), "/home/me/notes/預算.xlsx");
  assert.equal(viewedFile("pdf:C:\\Users\\me\\AppData\\Local\\Temp\\omarker-attachments\\0a1b\\規格書.pdf"), null);
  // 從 ZIP 壓縮檔解到暫存資料夾的檔案、壓縮檔的清單與裡面的文字檔：不還原，助理也讀不到（app/assistant.ts 靠這個判斷）。
  assert.equal(viewedFile("pdf:C:\\Users\\me\\AppData\\Local\\Temp\\omarker-zip\\0a1b\\規格書.pdf"), null);
  assert.equal(viewedFile("office:/tmp/omarker-zip/0a1b/測試報告.docx"), null);
  assert.equal(viewedFile("zip:att:https://ado.test/c/_apis/wit/attachments/z1|截圖"), null);
  assert.equal(viewedFile("ziptext:file:C:\\Users\\me\\筆記\\測試報告.zip|說明.txt"), null);
  assert.equal(viewedFile("ado:123"), null);
  assert.equal(viewedFile("pdf:..\\x.pdf"), null);
  const raw = JSON.stringify([
    { key: "pdf:C:\\Users\\me\\筆記\\報告.pdf", name: "報告.pdf", origin: "pdf", after: null },
    { key: "office:relative.docx", name: "relative.docx", origin: "office" },
    { key: "image:C:\\Users\\me\\筆記\\圖.png", name: "圖.png", origin: "pdf" },
  ]);
  assert.deepEqual(parseSavedItemTabs(raw), [{ key: "pdf:C:\\Users\\me\\筆記\\報告.pdf", name: "報告.pdf", title: "報告.pdf", origin: "pdf", ref: null, after: null, pinned: false }]);
});
