import assert from "node:assert/strict";
import { test } from "node:test";
import {
  badgeText,
  cleanMark,
  fileExtension,
  fileInitial,
  isFileShortcut,
  labelMark,
  wideMark,
  isItemShortcut,
  isViewShortcut,
  isWikiShortcut,
  isWorkItemShortcut,
  migratePinned,
  parseDraggedShortcut,
  parseShortcuts,
  placeShortcut,
  sameShortcut,
  sameViewSettings,
  SHORTCUT_LIMIT,
  VIEW_SHORTCUT_LIMIT,
  relabel,
  reorderShortcuts,
  shortcutLimit,
  shortcutHue,
  shortcutInitial,
  toShortcut,
  type FileShortcut,
  type ViewShortcut,
} from "./wiki-shortcuts.ts";

const s = (path: string, wiki = "w1") => ({ wiki, wikiName: "", path });

test("捷徑：讀取時略過格式不對的", () => {
  assert.deepEqual(parseShortcuts(null), []);
  assert.deepEqual(parseShortcuts("壞掉"), []);
  assert.deepEqual(parseShortcuts(JSON.stringify([s("/A"), { wiki: 1, path: "/B" }, { wiki: "w1", path: "C" }, { wiki: "w2", path: "/D" }])), [s("/A"), s("/D", "w2")]);
});

const w = (workItem: number, kind = "User Story") => ({ workItem, kind, title: `S${workItem}` });

test("捷徑：拖曳帶過來的頁面或工作項目", () => {
  assert.deepEqual(parseDraggedShortcut(JSON.stringify({ wiki: "w1", wikiName: "P.wiki", path: "/安裝" })), { wiki: "w1", wikiName: "P.wiki", path: "/安裝" });
  assert.deepEqual(parseDraggedShortcut(JSON.stringify({ workItem: 12, kind: "Feature", title: "匯出", state: "Active" })), { workItem: 12, kind: "Feature", title: "匯出" });
  assert.equal(parseDraggedShortcut("[文字](https://x)"), null);
  assert.equal(parseDraggedShortcut(JSON.stringify({ wiki: "w1" })), null);
  assert.equal(parseDraggedShortcut(JSON.stringify({ workItem: 1.5, kind: "Task", title: "x" })), null);
  assert.equal(parseDraggedShortcut(JSON.stringify({ workItem: 3, kind: "Task" })), null);
});

test("捷徑：Wiki 頁面與工作項目放在同一列", () => {
  const list = parseShortcuts(JSON.stringify([s("/A"), w(7), { workItem: "8", kind: "Bug", title: "壞" }]));
  assert.deepEqual(list, [s("/A"), w(7)]);
  assert.ok(sameShortcut(w(7), { ...w(7), title: "改了標題" }));
  assert.ok(!sameShortcut(w(7), s("/A")));
  assert.ok(!sameShortcut(s("/A"), w(7)));
  assert.deepEqual(placeShortcut(list, w(9, "Feature"), 0), [w(9, "Feature"), s("/A"), w(7)]);
  // 已經有的工作項目只會移位置，不會重複。
  assert.deepEqual(placeShortcut(list, w(7), 0), [w(7), s("/A")]);
});

test("捷徑：放到指定位置，已經有的移過去，滿了不能再加", () => {
  const list = [s("/A"), s("/B"), s("/C")];
  assert.deepEqual(placeShortcut(list, s("/D")), [s("/A"), s("/B"), s("/C"), s("/D")]);
  assert.deepEqual(placeShortcut(list, s("/D"), 1), [s("/A"), s("/D"), s("/B"), s("/C")]);
  // 往後移：A 拖到 C 的後面（位置 3）。
  assert.deepEqual(placeShortcut(list, s("/A"), 3), [s("/B"), s("/C"), s("/A")]);
  // 往前移：C 拖到最前面。
  assert.deepEqual(placeShortcut(list, s("/C"), 0), [s("/C"), s("/A"), s("/B")]);
  // 不同 Wiki 的同名頁面是不同捷徑。
  assert.equal(placeShortcut(list, s("/A", "w2"))?.length, 4);
  const full = Array.from({ length: SHORTCUT_LIMIT }, (_, i) => s(`/${i}`));
  assert.equal(placeShortcut(full, s("/新的")), null);
  assert.deepEqual(placeShortcut(full, s("/3"), 0)?.[0], s("/3"));
});

test("捷徑：舊的釘選搬過來（去重、有上限）", () => {
  assert.deepEqual(
    migratePinned([
      { wiki: "w1", pinned: ["/A", "/A", "壞"] },
      { wiki: "w2", pinned: ["/A"] },
    ]),
    [s("/A"), s("/A", "w2")],
  );
  const many = migratePinned([{ wiki: "w1", pinned: Array.from({ length: 40 }, (_, i) => `/${i}`) }]);
  assert.equal(many.length, SHORTCUT_LIMIT);
});

test("捷徑圖示上的字：跳過 emoji 與符號，中文一個字、英文兩個", () => {
  assert.equal(shortcutInitial("訂單明細查詢及退貨申請"), "訂");
  assert.equal(shortcutInitial("📕專案需求對焦專區"), "專");
  assert.equal(shortcutInitial("PRJ_00012_新客服3.0業務中台"), "PR");
  assert.equal(shortcutInitial("home"), "Ho");
  assert.equal(shortcutInitial("2048組專區"), "20");
  assert.equal(shortcutInitial("A專區"), "A");
  assert.equal(shortcutInitial("！！"), "?");
});

test("捷徑圖示的顏色：同一頁每次一樣", () => {
  assert.equal(shortcutHue("w1:/A"), shortcutHue("w1:/A"));
  assert.ok(shortcutHue("w1:/A") >= 0 && shortcutHue("w1:/A") < 360);
  assert.notEqual(shortcutHue("w1:/A"), shortcutHue("w1:/B"));
});

const f = (file: string) => ({ file });
const MENO = "D:\\Tools\\Notepad++\\MENO.txt";

test("捷徑：本機檔案只收這台電腦上的絕對路徑", () => {
  const list = parseShortcuts(
    JSON.stringify([
      f(MENO),
      f("/home/u/筆記/週報.md"),
      f("\\\\nas\\共用\\README-v6.5.0.md"),
      // 多的欄位拿掉。
      { file: "C:/筆記/a.md", extra: 1 },
      // SSH、WebDAV 的遠端檔案不行。
      f("ssh://cd34/筆記/a.md"),
      f("webdav://ab12/週報.md"),
      // 相對路徑、資料夾、往上一層、控制字元、空字串、不是字串都不行。
      f("筆記\\相對.md"),
      f("D:\\筆記\\"),
      f("D:\\筆記\\..\\秘密.txt"),
      f("/home/u/../秘密.txt"),
      f("D:\\a\u0000.md"),
      f(""),
      { file: 42 },
      // 有 `file` 但格式不對：不會被當成 Wiki 頁面。
      { file: null, wiki: "w1", path: "/A" },
    ]),
  );
  assert.deepEqual(list, [f(MENO), f("/home/u/筆記/週報.md"), f("\\\\nas\\共用\\README-v6.5.0.md"), f("C:/筆記/a.md")]);
  assert.deepEqual(toShortcut({ file: MENO, wiki: "w1", path: "/A" }), f(MENO));
  assert.equal(toShortcut({ file: "D:\\" + "長".repeat(40000) + ".md" }), null);
  assert.ok(isFileShortcut(list[0]) && !isWikiShortcut(list[0]) && !isWorkItemShortcut(list[0]));
});

test("捷徑：拖曳帶過來的檔案", () => {
  assert.deepEqual(parseDraggedShortcut(JSON.stringify(f(MENO))), f(MENO));
  assert.equal(parseDraggedShortcut(JSON.stringify(f("ssh://cd34/a.md"))), null);
  assert.equal(parseDraggedShortcut(JSON.stringify({ file: ["D:\\a.md"] })), null);
});

test("捷徑：檔案、Wiki 頁面、工作項目放在同一列，一起算上限", () => {
  const list = parseShortcuts(JSON.stringify([s("/A"), f(MENO), w(7)]));
  assert.deepEqual(list, [s("/A"), f(MENO), w(7)]);
  assert.ok(sameShortcut(f(MENO), f(MENO)));
  assert.ok(!sameShortcut(f(MENO), f("D:\\Tools\\Notepad++\\別的.txt")));
  assert.ok(!sameShortcut(f(MENO), s("/A")));
  assert.ok(!sameShortcut(s("/A"), f(MENO)));
  assert.ok(!sameShortcut(f(MENO), w(7)));
  // 已經有的檔案只會移位置，不會重複。
  assert.deepEqual(placeShortcut(list, f(MENO), 0), [f(MENO), s("/A"), w(7)]);
  const full = [...Array.from({ length: SHORTCUT_LIMIT - 1 }, (_, i) => s(`/${i}`)), f(MENO)];
  assert.equal(placeShortcut(full, f("D:\\筆記\\週報.md")), null);
  assert.equal(placeShortcut(full, f(MENO), 0)?.length, SHORTCUT_LIMIT);
  // 讀取時也只留前 SHORTCUT_LIMIT 個。
  const many = Array.from({ length: SHORTCUT_LIMIT + 3 }, (_, i) => f(`D:\\筆記\\${i}.md`));
  assert.equal(parseShortcuts(JSON.stringify(many)).length, SHORTCUT_LIMIT);
});

test("檔案捷徑圖示上的字與副檔名", () => {
  assert.equal(fileInitial(MENO), "ME");
  assert.equal(fileInitial("D:\\筆記\\週報.md"), "週");
  assert.equal(fileInitial("/home/u/README-v6.5.0.md"), "RE");
  assert.equal(fileInitial("/home/u/.env"), "En");
  assert.equal(fileExtension(MENO), "txt");
  assert.equal(fileExtension("D:\\筆記\\週報.MD"), "md");
  assert.equal(fileExtension("/home/u/README-v6.5.0.md"), "md");
  assert.equal(fileExtension("/home/u/說明.markdown"), "md");
  assert.equal(fileExtension("/home/u/a.properties"), "prop");
  assert.equal(fileExtension("/home/u/Makefile"), "");
  assert.equal(fileExtension("/home/u/.env"), "");
});

test("工作項目的一組篩選：格式整理、Sprint 的記法、比較設定", () => {
  const filter = { role: "assigned", person: "", people: [], state: "all", states: [], kinds: ["Bug"], projects: ["產品"], areas: [] };
  const v = toShortcut({ view: "v1", name: "  產品本週  ", filter: { ...filter, iterations: ["產品\\Sprint 46"] }, sprint: "current", arrange: "state", desc: true, extra: 1 });
  assert.deepEqual(v, { view: "v1", name: "產品本週", filter, sprint: "current", arrange: "state", desc: true });
  assert.ok(v && isViewShortcut(v) && !isItemShortcut(v));
  // 指定的 Sprint 照記；所有 Sprint 是空的陣列。
  assert.deepEqual((toShortcut({ view: "v2", name: "上一期", filter, sprint: ["產品\\Sprint 46"] }) as ViewShortcut).sprint, ["產品\\Sprint 46"]);
  // Sprint 是專案自己的：沒選或選了好幾個專案時不記。
  assert.deepEqual((toShortcut({ view: "v3", name: "全部", filter: { ...filter, projects: [] }, sprint: "current" }) as ViewShortcut).sprint, []);
  // 格式不對的不收：沒有名稱、沒有條件、Sprint 不是認得的樣子。
  assert.equal(toShortcut({ view: "v4", name: " ", filter, sprint: [] }), null);
  assert.equal(toShortcut({ view: "v4", name: "名稱", sprint: [] }), null);
  assert.equal(toShortcut({ view: "v4", name: "名稱", filter, sprint: "next" }), null);
  assert.equal(toShortcut({ view: "", name: "名稱", filter, sprint: [] }), null);
  // 壞掉的條件回到預設值，不會讓整個捷徑壞掉。
  assert.deepEqual((toShortcut({ view: "v5", name: "名稱", filter: { state: "怪", projects: "產品" }, sprint: [] }) as ViewShortcut).filter.state, "open");
  // 同一個捷徑看識別；設定一不一樣不看名稱。
  const a = v as ViewShortcut;
  assert.ok(sameShortcut(a, { ...a, name: "別的名字" }));
  assert.ok(!sameShortcut(a, { ...a, view: "v9" }));
  assert.ok(!sameShortcut(a, { workItem: 1, kind: "Bug", title: "標題" }));
  const renamed: ViewShortcut = { ...a, view: "v9", name: "別的名字" };
  assert.ok(sameViewSettings(a, renamed));
  assert.ok(!sameViewSettings(a, { ...a, sprint: [] }));
  assert.ok(!sameViewSettings(a, { ...a, arrange: "kind" }));
  assert.ok(!sameViewSettings(a, { ...a, filter: { ...a.filter, people: ["王小明"] } }));
  assert.ok(!sameViewSettings(a, { ...a, filter: { ...a.filter, kinds: [] } }));
  // 和其他捷徑一起存、一起讀。
  assert.deepEqual(parseShortcuts(JSON.stringify([a, { file: "/home/me/MEMO.txt" }])), [a, { file: "/home/me/MEMO.txt" }]);
});

test("篩選捷徑（標題列）和其他捷徑（左側圖示列）的上限各算各的", () => {
  const filter: ViewShortcut["filter"] = { role: "assigned", person: "", people: [], state: "all", states: [], kinds: [], projects: ["產品"], areas: [] };
  const view = (i: number): ViewShortcut => ({ view: `v${i}`, name: `篩選 ${i}`, filter, sprint: [] });
  const page = (i: number) => ({ wiki: "w1", wikiName: "產品", path: `/${i}` });
  assert.equal(shortcutLimit(view(0)), VIEW_SHORTCUT_LIMIT);
  assert.equal(shortcutLimit(page(0)), SHORTCUT_LIMIT);
  const pages = Array.from({ length: SHORTCUT_LIMIT }, (_, i) => page(i));
  const views = Array.from({ length: VIEW_SHORTCUT_LIMIT }, (_, i) => view(i));
  // 左側的捷徑滿了：還可以加篩選捷徑；反過來也一樣。
  assert.equal(placeShortcut(pages, page(99)), null);
  assert.equal(placeShortcut(pages, view(0))?.length, SHORTCUT_LIMIT + 1);
  assert.equal(placeShortcut(views, view(99)), null);
  assert.equal(placeShortcut(views, page(0))?.length, VIEW_SHORTCUT_LIMIT + 1);
  // 兩類都滿了：都不能再加，已經有的還是可以移位置。
  const both = [...pages, ...views];
  assert.equal(placeShortcut(both, page(99)), null);
  assert.equal(placeShortcut(both, view(99)), null);
  assert.deepEqual(placeShortcut(both, view(3), 0)?.[0], view(3));
  // 讀取：兩類各自只留到上限，順序不變；舊版存的（全部最多 12 個）一個都不會少。
  assert.deepEqual(parseShortcuts(JSON.stringify(both)), both);
  const mixed = [view(0), page(0), view(1), page(1)];
  assert.deepEqual(parseShortcuts(JSON.stringify(mixed)), mixed);
  const tooMany = [...views, view(50), ...pages, page(50), view(51)];
  assert.deepEqual(parseShortcuts(JSON.stringify(tooMany)), both.slice(SHORTCUT_LIMIT).concat(pages));
  assert.ok(VIEW_SHORTCUT_LIMIT >= 12, "不能比舊版共用的上限少，否則舊版存的篩選捷徑會不見");
});

test("只調整其中一類的順序：其他捷徑的位置不變", () => {
  const filter: ViewShortcut["filter"] = { role: "assigned", person: "", people: [], state: "all", states: [], kinds: [], projects: [], areas: [] };
  const view = (i: number): ViewShortcut => ({ view: `v${i}`, name: `篩選 ${i}`, filter, sprint: [] });
  const page = (i: number) => ({ wiki: "w1", wikiName: "產品", path: `/${i}` });
  const list = [page(1), view(1), page(2), view(2), view(3)];
  assert.deepEqual(reorderShortcuts(list, isViewShortcut, [view(3), view(1), view(2)]), [page(1), view(3), page(2), view(1), view(2)]);
  assert.deepEqual(reorderShortcuts(list, (x) => !isViewShortcut(x), [page(2), page(1)]), [page(2), view(1), page(1), view(2), view(3)]);
  // 給的不是同一批（少了、多了、換了別的）：不動。
  assert.equal(reorderShortcuts(list, isViewShortcut, [view(1), view(2)]), list);
  assert.equal(reorderShortcuts(list, isViewShortcut, [view(1), view(2), view(9)]), list);
});

test("自己取的名稱：存下來、讀回來；圖示上的字最多 2 個字", () => {
  const file: FileShortcut = { file: "C:\\Users\\me\\筆記\\Test.txt" };
  const named = relabel(file, "  待辦清單 ");
  assert.deepEqual(named, { file: file.file, label: "待辦清單" });
  assert.equal(badgeText(named, "Te"), "待");
  assert.equal(badgeText(file, "Te"), "Te");
  // 圖示上的字自己改過：固定；和名稱自動帶出來的一樣時不存（之後跟著名稱）。
  assert.deepEqual(relabel(file, "待辦清單", "清單 X"), { file: file.file, label: "待辦清單", mark: "清單" });
  assert.deepEqual(relabel(file, "待辦清單", "待"), { file: file.file, label: "待辦清單" });
  assert.equal(cleanMark(" a b c "), "ab");
  // 名稱清空：恢復成檔名，圖示上的字也一起恢復。
  assert.deepEqual(relabel({ ...file, label: "待辦清單", mark: "清" }, " ", "清"), file);
  // 讀回來：檔案、Wiki 頁面、工作項目都有；格式不對的名稱略過。
  const list = [
    { file: file.file, label: "待辦清單", mark: "清" },
    { wiki: "w1", wikiName: "產品", path: "/首頁", label: "產品首頁" },
    { workItem: 7, kind: "Bug", title: "登入頁面跑版", label: 42, mark: "X" },
  ];
  assert.deepEqual(parseShortcuts(JSON.stringify(list)), [list[0], list[1], { workItem: 7, kind: "Bug", title: "登入頁面跑版" }]);
});

test("已經在圖示列上的再放一次：留著自己取的名稱", () => {
  const list = [{ file: "C:\\Users\\me\\週報.md", label: "週報", mark: "週" }, s("/a")];
  assert.deepEqual(placeShortcut(list, { file: "C:\\Users\\me\\週報.md" }, 2), [s("/a"), { file: "C:\\Users\\me\\週報.md", label: "週報", mark: "週" }]);
});

test("名稱只有 1、2 個字：圖示上整個放；比較長的取第一個字", () => {
  assert.equal(labelMark("常用"), "常用");
  assert.equal(labelMark("★常用"), "常用");
  assert.equal(labelMark("待辦清單"), "待");
  assert.equal(labelMark("Go"), "Go");
  assert.equal(labelMark("Notes"), "No");
  assert.equal(badgeText({ label: "常用" }, "ME"), "常用");
  // 「常用」是名稱自動帶出來的：不另外存圖示上的字。
  assert.deepEqual(relabel<FileShortcut>({ file: "C:\\Users\\me\\MENO.txt" }, "常用", "常用"), { file: "C:\\Users\\me\\MENO.txt", label: "常用" });
  assert.equal(wideMark("常用"), true);
  assert.equal(wideMark("常"), false);
  assert.equal(wideMark("ME"), false);
});
