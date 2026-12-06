import assert from "node:assert/strict";
import { test } from "node:test";
import { ACTIVITY_LIMIT, DEFAULTS, sanitize } from "./settings.ts";

test("缺少的欄位使用預設值", () => {
  const { settings, problems } = sanitize({ math: false });
  assert.equal(settings.math, false);
  assert.equal(settings.editorFontSize, DEFAULTS.editorFontSize);
  assert.equal(problems, 0);
});

test("型別錯誤或超出範圍的欄位會被修正並計入問題", () => {
  const { settings, problems } = sanitize({ editorFontSize: 99, lineNumbers: "yes", previewWidth: "huge" });
  assert.equal(settings.editorFontSize, 24);
  assert.equal(settings.lineNumbers, DEFAULTS.lineNumbers);
  assert.equal(settings.previewWidth, DEFAULTS.previewWidth);
  assert.equal(problems, 2);
});

test("不是物件時整份退回預設值", () => {
  assert.deepEqual(sanitize(null).settings, DEFAULTS);
  assert.equal(sanitize("壞掉").problems, 1);
});

test("AI 功能預設全部關閉", () => {
  assert.equal(DEFAULTS.aiEnabled, false);
  assert.ok(DEFAULTS.quickActions.length > 0);
});

test("AI 快速動作會去掉無效項目並限制長度", () => {
  const { settings, problems } = sanitize({
    aiTool: "codex",
    quickActions: [
      { name: " 精簡 ", prompt: "改短一點" },
      { name: "", prompt: "沒有名稱" },
      { name: "沒有提示詞" },
      "不是物件",
      { name: "長".repeat(100), prompt: "x" },
    ],
  });
  assert.equal(settings.aiTool, "codex");
  assert.deepEqual(settings.quickActions[0], { name: "精簡", prompt: "改短一點" });
  assert.equal(settings.quickActions.length, 2);
  assert.equal(settings.quickActions[1].name.length, 40);
  assert.equal(problems, 1);
});

test("不認得的 AI 工具退回預設值", () => {
  const { settings, problems } = sanitize({ aiTool: "gpt" });
  assert.equal(settings.aiTool, "claude");
  assert.equal(problems, 1);
});

test("自訂字型名稱會去掉危險字元，型別錯誤時退回預設值", () => {
  const { settings, problems } = sanitize({ docFont: "custom", docFontCustom: ' "霞鶩文楷"; ', codeFont: 3 });
  assert.equal(settings.docFont, "custom");
  assert.equal(settings.docFontCustom, "霞鶩文楷");
  assert.equal(settings.codeFont, DEFAULTS.codeFont);
  assert.equal(problems, 1);
});

test("左側圖示列：只接受合法的 id，去掉重複", () => {
  const { settings, problems } = sanitize({
    activityOrder: ["git", "files", "git", "<script>"],
    activityHidden: ["tags"],
    activityCommands: ["git-history", 3, "toggle-terminal"],
  });
  assert.deepEqual(settings.activityOrder, ["git", "files"]);
  assert.deepEqual(settings.activityHidden, ["tags"]);
  assert.deepEqual(settings.activityCommands, ["git-history", "toggle-terminal"]);
  assert.equal(problems, 2);
  // 預設不釘指令（Git 歷史在原始碼控制面板的標題列）；存過的設定照舊。
  assert.deepEqual(sanitize({}).settings.activityCommands, []);
  assert.deepEqual(sanitize({ activityCommands: ["git-history"] }).settings.activityCommands, ["git-history"]);
  assert.deepEqual(sanitize({ activityCommands: "x" }).settings.activityCommands, DEFAULTS.activityCommands);
});

test("舊版釘在檔案面板上方的指令（filesHeadCommands）：搬到標題列，接在後面、不重複、不超過上限，之後不再寫出", () => {
  // 只釘在檔案面板上方：全部搬到標題列，順序照舊。
  const only = sanitize({ filesHeadCommands: ["open-in-codex", "open-in-claude"] });
  assert.deepEqual(only.settings.activityCommands, ["open-in-codex", "open-in-claude"]);
  assert.equal(only.problems, 0, "舊的鍵不算設定檔有問題");
  // 兩邊都有：接在標題列原本的後面，兩邊都釘了的不重複。
  const both = sanitize({ activityCommands: ["git-history", "open-in-codex"], filesHeadCommands: ["open-in-codex", "new-project", "open-in-claude"] });
  assert.deepEqual(both.settings.activityCommands, ["git-history", "open-in-codex", "new-project", "open-in-claude"]);
  assert.equal(both.problems, 0);
  // 不合法的 id、不是陣列的值：略過，不影響標題列原本釘的。
  assert.deepEqual(sanitize({ activityCommands: ["find"], filesHeadCommands: ["open-in-codex", 3, "<script>", "open-in-codex"] }).settings.activityCommands, ["find", "open-in-codex"]);
  assert.deepEqual(sanitize({ activityCommands: ["find"], filesHeadCommands: "x" }).settings.activityCommands, ["find"]);
  assert.deepEqual(sanitize({ filesHeadCommands: [] }).settings.activityCommands, []);
  // 標題列快滿了：搬得進去的先搬，總數不超過上限；原本釘的一個都不少。
  const bar = Array.from({ length: ACTIVITY_LIMIT - 1 }, (_, i) => `cmd-${i}`);
  const full = sanitize({ activityCommands: bar, filesHeadCommands: ["open-in-codex", "open-in-claude"] }).settings.activityCommands;
  assert.deepEqual(full, [...bar, "open-in-codex"]);
  assert.equal(full.length, ACTIVITY_LIMIT);
  // 設定裡不再有這個鍵：存檔寫出的內容沒有它；搬過的結果再讀一次也一樣。
  assert.equal("filesHeadCommands" in both.settings, false);
  assert.equal("filesHeadCommands" in DEFAULTS, false);
  assert.doesNotMatch(JSON.stringify(both.settings), /filesHeadCommands/);
  assert.deepEqual(sanitize(JSON.parse(JSON.stringify(both.settings))).settings.activityCommands, both.settings.activityCommands);
  // 還沒存檔之前舊的鍵還在檔案裡：再讀一次（搬過的加上舊的鍵）結果不變。
  assert.deepEqual(sanitize({ ...both.settings, filesHeadCommands: ["open-in-codex", "new-project", "open-in-claude"] }).settings.activityCommands, both.settings.activityCommands);
});

test("目標日期的提醒：舊版的兩個開關換成選單（開 → 1 個工作天／1 小時，關 → 不提前／不提醒），之後不再寫出", () => {
  assert.equal(DEFAULTS.dueNotifyLead, "1");
  assert.equal(DEFAULTS.dueNotifySoon, "60");
  assert.equal(DEFAULTS.dueNotifyFlash, true);
  const on = sanitize({ dueNotifyBefore: true, dueNotifyHourBefore: true });
  assert.deepEqual([on.settings.dueNotifyLead, on.settings.dueNotifySoon, on.problems], ["1", "60", 0]);
  const off = sanitize({ dueNotifyBefore: false, dueNotifyHourBefore: false });
  assert.deepEqual([off.settings.dueNotifyLead, off.settings.dueNotifySoon, off.problems], ["0", "0", 0]);
  const mixed = sanitize({ dueNotifyBefore: false, dueNotifyHourBefore: true });
  assert.deepEqual([mixed.settings.dueNotifyLead, mixed.settings.dueNotifySoon], ["0", "60"]);
  // 舊的鍵不是布林值：當成沒設定過。
  assert.deepEqual([sanitize({ dueNotifyBefore: "x" }).settings.dueNotifyLead, sanitize({ dueNotifyHourBefore: 1 }).settings.dueNotifySoon], ["1", "60"]);
  // 新的鍵：選單裡有的值才收（數字也可以），其他的用預設值並算有問題。
  const picked = sanitize({ dueNotifyLead: "5", dueNotifySoon: 300, dueNotifyFlash: false });
  assert.deepEqual([picked.settings.dueNotifyLead, picked.settings.dueNotifySoon, picked.settings.dueNotifyFlash, picked.problems], ["5", "300", false, 0]);
  const bad = sanitize({ dueNotifyLead: "4", dueNotifySoon: "45", dueNotifyFlash: "yes" });
  assert.deepEqual([bad.settings.dueNotifyLead, bad.settings.dueNotifySoon, bad.settings.dueNotifyFlash, bad.problems], ["1", "60", true, 3]);
  // 已經選過新的：以新的為準（舊的鍵還留在檔案裡也一樣）。
  const both = sanitize({ dueNotifyLead: "3", dueNotifySoon: "0", dueNotifyBefore: false, dueNotifyHourBefore: true });
  assert.deepEqual([both.settings.dueNotifyLead, both.settings.dueNotifySoon], ["3", "0"]);
  // 存檔寫出的內容沒有舊的鍵；換過的結果再讀一次（不管舊的鍵還在不在）也一樣。
  assert.equal("dueNotifyBefore" in off.settings || "dueNotifyHourBefore" in off.settings, false);
  assert.equal("dueNotifyBefore" in DEFAULTS || "dueNotifyHourBefore" in DEFAULTS, false);
  assert.doesNotMatch(JSON.stringify(off.settings), /dueNotifyBefore|dueNotifyHourBefore/);
  const again = sanitize(JSON.parse(JSON.stringify(off.settings))).settings;
  assert.deepEqual([again.dueNotifyLead, again.dueNotifySoon], ["0", "0"]);
  const kept = sanitize({ ...off.settings, dueNotifyBefore: true, dueNotifyHourBefore: true }).settings;
  assert.deepEqual([kept.dueNotifyLead, kept.dueNotifySoon], ["0", "0"]);
});

test("左側圖示列預設精簡：待辦總覽、標籤收起來；存過「全部顯示」的照舊", () => {
  assert.deepEqual(DEFAULTS.activityHidden, ["tasks", "tags"]);
  assert.deepEqual(sanitize({}).settings.activityHidden, ["tasks", "tags"]);
  assert.deepEqual(sanitize({ activityHidden: [] }).settings.activityHidden, []);
});

test("工作項目類型的顏色：只留格式正確的", () => {
  assert.deepEqual(sanitize({}).settings.workItemColors, {});
  const { settings, problems } = sanitize({ workItemColors: { Bug: "#00AA00", Task: "yellow" } });
  assert.deepEqual(settings.workItemColors, { Bug: "#00aa00" });
  assert.equal(problems, 1);
  assert.equal(sanitize({ workItemColors: "red" }).problems, 1);
  // 預設值不會被改到（每次都是新的物件）。
  sanitize({}).settings.workItemColors.Bug = "#000000";
  assert.deepEqual(DEFAULTS.workItemColors, {});
});

test("自訂快速鍵：只留合法的 id 與寫法，空字串是拿掉快速鍵", () => {
  const { settings, problems } = sanitize({
    keybindings: { bold: "Mod-Shift-b", save: "", "<x>": "Mod-k", italic: "Hyper-i", link: 3 },
  });
  assert.deepEqual(settings.keybindings, { bold: "Mod-Shift-b", save: "" });
  assert.equal(problems, 1);
  assert.deepEqual(sanitize({}).settings.keybindings, {});
  assert.deepEqual(sanitize({ keybindings: ["Mod-k"] }).settings.keybindings, {});
});

test("英文拼字檢查：預設開啟；個人字典只收小寫英文字", () => {
  assert.equal(DEFAULTS.spellCheck, true);
  const { settings, problems } = sanitize({ spellIgnore: ["kubernetes", "Kubernetes", "bad word", "o'neil", 3, "kubernetes"] });
  assert.deepEqual(settings.spellIgnore, ["kubernetes", "o'neil"]);
  assert.equal(problems, 1);
});

test("每日筆記的資料夾與範本", () => {
  assert.equal(sanitize({}).settings.dailyFolder, "每日筆記");
  assert.equal(sanitize({}).settings.dailyTemplate, "");
  assert.equal(sanitize({ dailyFolder: " 筆記\\每日/ " }).settings.dailyFolder, "筆記/每日");
  assert.equal(sanitize({ dailyFolder: "" }).settings.dailyFolder, "", "空白是放在最上層");
  // 跳出開啟的資料夾、不能用的字元：用預設值，並記一個問題。
  const bad = sanitize({ dailyFolder: "../外面" });
  assert.equal(bad.settings.dailyFolder, "每日筆記");
  assert.equal(bad.problems, 1);
  assert.equal(sanitize({ dailyTemplate: " 我的日誌 " }).settings.dailyTemplate, "我的日誌");
  assert.equal(sanitize({ dailyTemplate: 3 }).problems, 1);
});

test("1.118 的頂端列樣式已經拿掉：設定檔裡留著的 topbarStyle 直接忽略，不算錯誤", () => {
  const { settings, problems } = sanitize({ topbarStyle: "layout" });
  assert.equal(problems, 0);
  assert.ok(!("topbarStyle" in settings));
});

test("分頁樣式：預設是卡片；只接受三種樣式", () => {
  assert.equal(DEFAULTS.tabStyle, "card");
  assert.equal(sanitize({ tabStyle: "line" }).settings.tabStyle, "line");
  assert.equal(sanitize({ tabStyle: "underline" }).settings.tabStyle, "underline");
  const bad = sanitize({ tabStyle: "round" });
  assert.equal(bad.settings.tabStyle, "card");
  assert.equal(bad.problems, 1);
});

test("區塊樣式：預設是圓角區塊、留間隔；只接受圓角區塊與相連兩種", () => {
  assert.equal(DEFAULTS.gitCompareLayout, "side");
  assert.equal(sanitize({ gitCompareLayout: "stacked" }).settings.gitCompareLayout, "stacked");
  assert.equal(sanitize({ gitCompareLayout: "diagonal" }).settings.gitCompareLayout, "side");
  assert.equal(DEFAULTS.panelStyle, "spaced");
  assert.equal(sanitize({ panelStyle: "joined" }).settings.panelStyle, "joined");
  const bad = sanitize({ panelStyle: "floating" });
  assert.equal(bad.settings.panelStyle, "spaced");
  assert.equal(bad.problems, 1);
});

test("傳給 ChatGPT：預設關閉，只接受三種值", () => {
  assert.equal(sanitize({}).settings.chatgptSend, "off");
  assert.equal(sanitize({}).settings.chatgptAcknowledged, false);
  assert.equal(sanitize({ chatgptSend: "desktop" }).settings.chatgptSend, "desktop");
  assert.equal(sanitize({ chatgptSend: "web", chatgptAcknowledged: true }).settings.chatgptAcknowledged, true);
  const bad = sanitize({ chatgptSend: "https://example.test/" });
  assert.equal(bad.settings.chatgptSend, "off");
  assert.equal(bad.problems, 1);
});

test("助理的自訂動作：名稱、提示詞不能空白，回答怎麼用只能是三種之一", () => {
  const { settings, problems } = sanitize({
    assistantActions: [
      { name: " 會議紀錄 ", prompt: "整理成會議紀錄", mode: "insert" },
      { name: "空的", prompt: "  ", mode: "answer" },
      { name: "亂填", prompt: "做點事", mode: "delete" },
      "不是物件",
    ],
  });
  assert.deepEqual(settings.assistantActions, [{ name: "會議紀錄", prompt: "整理成會議紀錄", mode: "insert" }]);
  assert.ok(problems > 0);
  assert.deepEqual(sanitize({}).settings.assistantActions, []);
});

test("預設值：文字欄寬寬、大綱在右邊、檢視切換只顯示圖示、不顯示行號", () => {
  assert.equal(DEFAULTS.previewWidth, "wide");
  assert.equal(DEFAULTS.outlineRight, true);
  assert.equal(DEFAULTS.viewSwitchLabels, false);
  assert.equal(DEFAULTS.lineNumbers, false);
});

test("標題列的篩選捷徑顯示名稱：預設關閉，只接受布林值", () => {
  assert.equal(DEFAULTS.viewShortcutNames, false);
  assert.equal(sanitize({}).settings.viewShortcutNames, false);
  assert.deepEqual(sanitize({ viewShortcutNames: true }), { settings: { ...DEFAULTS, viewShortcutNames: true }, problems: 0 });
  const bad = sanitize({ viewShortcutNames: "yes" });
  assert.equal(bad.settings.viewShortcutNames, false);
  assert.equal(bad.problems, 1);
});

test("Wiki 頁面的通知有自己的開關；舊版關掉「新指派或有更新時通知」的，Wiki 的也維持關著", () => {
  assert.equal(DEFAULTS.wikiNotify, true);
  assert.equal(sanitize({ adoNotify: false }).settings.wikiNotify, false);
  assert.equal(sanitize({ adoNotify: true }).settings.wikiNotify, true);
  assert.equal(sanitize({ adoNotify: false, wikiNotify: true }).settings.wikiNotify, true);
  assert.equal(sanitize({ adoNotify: true, wikiNotify: false }).settings.adoNotify, true);
});
