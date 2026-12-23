/**
 * Excel 內建檢視的編輯（目前開啟的資料夾裡的 .xlsx、工作項目的 .xlsx 附件）：按兩下儲存格或按 F2 修改，直接打字取代內容，
 * Delete 清空；Enter、Tab 確定並移到下一格，Esc 取消；Ctrl+Z 復原；Ctrl+S 或「儲存」存回原本的檔案（附件是換掉原本的附件）。
 *
 * 只改文字與數字：有公式的格子不能改（顯示公式）；格式、欄都不做。存檔只改有編輯的格子，
 * 其他內容原樣保留（見 `sheet-write.ts`）。還沒存就關分頁時先問。
 *
 * 插入、刪除列（「列」按鈕、列號上按右鍵）：直接改記在記憶體裡的活頁簿（見 `sheet-rows.ts`），存檔時一起存。
 */
import { desktop } from "../desktop.ts";
import { bytesToBase64 } from "../files.ts";
import { sha256 } from "../sha256.ts";
import { t } from "../i18n.ts";
import type { Sheet } from "../office-read.ts";
import { listAt } from "../sheet-cond.ts";
import { choose } from "../ui/choice.ts";
import { icon } from "../ui/icons.ts";
import { type MenuEntry, setupMenu } from "../ui/menu.ts";
import { announce, toast } from "../ui/toast.ts";
import { reportError } from "./git-actions.ts";
import { guardItemClose, unsavedChanged } from "./item-tabs.ts";
import { SHEET_SAVE_EVENT } from "./sheet-zoom.ts";

/** 編輯的狀態（放在讀好的內容上：切到別的分頁再回來還在）。 */
export interface SheetEditState {
  /** 改過、還沒存的格子：工作表的索引 → `列,欄` → 輸入的文字。 */
  pending: Map<number, Map<string, string>>;
  /** 可以復原的編輯（最新的在最後）。 */
  undo: { sheet: number; row: number; col: number; before: string; after: string; number: boolean; group?: number; rows?: RowsSnapshot }[];
  /** 最後一次讀到或存好的檔案內容與它的 SHA-256（存檔時比對磁碟上的檔案有沒有被改過）。 */
  base: ArrayBuffer;
  hash?: string;
  /** 插入、刪除過列（`base` 已經不是檔案原本的內容），還沒存。 */
  rowsChanged?: boolean;
}

/** 插入、刪除列之前的狀態（復原時回到這裡）。 */
interface RowsSnapshot {
  base: ArrayBuffer;
  pending: Map<number, Map<string, string>>;
  rowsChanged: boolean;
}

export function newEditState(data: ArrayBuffer): SheetEditState {
  return { pending: new Map(), undo: [], base: data };
}

export interface SheetEditHost {
  /** 表格的捲動區（`.office-sheet`）與工具列。 */
  view: HTMLElement;
  tools: HTMLElement;
  sheets: Sheet[];
  /** 目前的工作表。 */
  index(): number;
  picked(): { row: number; col: number } | null;
  pick(row: number, col: number): void;
  /** 選到的格子換了（點一下、方向鍵）時呼叫 `fn`。 */
  onPick(fn: () => void): void;
  /** 重畫目前的工作表（貼上的範圍超出畫好的表格時），捲動位置與選到的格子不變。 */
  redraw(): void;
  state: SheetEditState;
  /** 存到哪裡（本機檔案或工作項目的附件）與分頁的 key、顯示的名稱。 */
  saver: SheetSaver;
  key: string;
  name: string;
  /** 格子的內容改了（輸入、貼上、復原、插入或刪除列）。 */
  changed(): void;
}

/** 改好的活頁簿存到哪裡：本機檔案（`fileSaver`）或工作項目的附件（app/attachment-sheet.ts）。 */
export interface SheetSaver {
  /** 存好時回傳 true；使用者取消（例如不覆蓋別人的修改）時回傳 false。`state.base` 是開啟或上次存好時的內容。 */
  save(bytes: Uint8Array, state: { base: ArrayBuffer; hash?: string }): Promise<boolean>;
  /** 一開啟就進入修改（附件清單按「修改內容」開的 Word 附件；用過一次就清掉）。 */
  start?: boolean;
}

/** 存回目前開啟的資料夾裡的檔案：開啟之後在別的地方被改過（例如在 Excel 裡存過）時先問要不要覆蓋。 */
export function fileSaver(path: string, name: string): SheetSaver {
  return {
    async save(bytes, state) {
      const d = desktop!;
      state.hash ??= await sha256(state.base);
      const encoded = bytesToBase64(bytes);
      let result = await d.saveSheet(path, encoded, state.hash);
      if (result.kind === "conflict") {
        const choice = await choose(t("「{name}」在其他地方改過了", { name }), t("開啟之後，這個檔案在 oMarker 以外的地方被修改過（例如在 Excel 裡存過）。覆蓋的話那些修改會不見。"), [
          { id: "overwrite", label: t("仍然覆蓋"), danger: true },
          { id: "cancel", label: t("取消"), primary: true },
        ]);
        if (choice !== "overwrite") return false;
        result = await d.saveSheet(path, encoded, state.hash, true);
      }
      if (result.kind !== "saved") return false;
      state.hash = result.hash;
      return true;
    },
  };
}

const writer = () => import("../sheet-write.ts");


export function setupSheetEdit(host: SheetEditHost): void {
  const { view, tools, sheets, state } = host;
  // 用到才載入寫入的程式（含 JSZip），先開始載入，按下去的時候就好了。
  const loading = writer();
  loading.catch(reportError);
  view.dataset.editable = "true";
  view.tabIndex = 0;

  const dirty = () => !!state.rowsChanged || [...state.pending.values()].some((m) => m.size > 0);
  const save = document.createElement("button");
  save.type = "button";
  save.className = "btn btn-small sheet-save";
  save.title = t("把改過的儲存格存回檔案（Ctrl+S）");
  const update = () => {
    host.changed();
    const n = [...state.pending.values()].reduce((sum, m) => sum + m.size, 0);
    save.disabled = !dirty();
    // 有還沒存的格子時按鈕上寫幾格（橘色），存好後變灰。
    save.classList.toggle("sheet-dirty", dirty());
    save.replaceChildren(icon("save"), document.createTextNode(n ? t("儲存（{n} 格）", { n }) : t("儲存")));
    // 結束 oMarker 前要不要先問（見 app/item-tabs.ts）。
    unsavedChanged();
  };
  save.addEventListener("click", () => void saveNow().catch(reportError));
  // 插入、刪除列（和 Excel 的「插入 → 插入工作表列」一樣）：選到的格子所在的列。
  const rowsButton = document.createElement("button");
  rowsButton.type = "button";
  rowsButton.className = "btn btn-small sheet-rows";
  rowsButton.id = `sheet-rows-${Math.random().toString(36).slice(2)}`;
  rowsButton.append(icon("rows-3"), document.createTextNode(t("列")));
  rowsButton.title = t("插入、刪除列");
  setupMenu(rowsButton, null, () => rowEntries());
  tools.append(rowsButton, save);
  update();

  guardItemClose(host.key, {
    dirty,
    confirm: async () => {
      const choice = await choose(t("儲存「{name}」的變更？", { name: host.name }), t("有還沒存的儲存格，不存的話這些變更會不見。"), [
        { id: "save", label: t("儲存"), primary: true },
        { id: "discard", label: t("不儲存"), danger: true },
        { id: "cancel", label: t("取消") },
      ]);
      if (choice === "save") return saveNow();
      return choice === "discard";
    },
  });

  const cellAt = (row: number, col: number) =>
    view.querySelectorAll<HTMLTableRowElement>("table.sheet-grid tbody tr")[row]?.querySelector<HTMLElement>(`td[data-c="${col}"]`) ?? null;

  /** 一格改成新的文字：更新資料與畫面，記下還沒存。 */
  async function apply(sheetIndex: number, row: number, col: number, text: string, record = true, group?: number): Promise<void> {
    const sheet = sheets[sheetIndex];
    const { displayText } = await loading;
    const before = sheet.rows[row]?.[col] ?? "";
    const pendingBefore = state.pending.get(sheetIndex)?.get(`${row},${col}`);
    const shown = displayText(text, sheet.kinds[sheet.styles[row]?.[col] ?? 0]);
    if (record) state.undo.push({ sheet: sheetIndex, row, col, before: pendingBefore ?? before, after: text, number: !!sheet.numbers[row]?.[col], group });
    while (sheet.rows.length <= row) sheet.rows.push([]);
    sheet.rows[row][col] = shown.text;
    // 設定格式化改用顯示的文字算。
    sheet.raw?.delete(`${row},${col}`);
    if (shown.number) (sheet.numbers[row] ??= [])[col] = true;
    else if (sheet.numbers[row]) sheet.numbers[row][col] = false;
    if (sheet.colors[row]) sheet.colors[row][col] = undefined;
    const pending = state.pending.get(sheetIndex) ?? new Map<string, string>();
    pending.set(`${row},${col}`, text);
    state.pending.set(sheetIndex, pending);
    if (sheetIndex === host.index()) {
      const td = cellAt(row, col);
      const box = td?.querySelector<HTMLElement>(".sheet-cell");
      if (td && box) {
        box.replaceChildren(document.createTextNode(shown.text));
        td.classList.toggle("num", shown.number);
        td.style.color = "";
      }
    }
    update();
    // 設定格式化跟著新的值變（例如大於 100 變紅色）。
    const table = sheetIndex === host.index() ? view.querySelector<HTMLTableElement>("table.sheet-grid") : null;
    if (sheet.cond?.length && table) {
      const { repaintConditions } = await import("../office-read.ts");
      repaintConditions(table, sheet);
    }
  }

  // ---------- 編輯框 ----------
  // 選到的格子上一直放著一個看不見的輸入框，焦點在它上面：直接打字（包括用輸入法打中文）就打進去、開始編輯，
  // 和 Excel 一樣取代格子的內容。按兩下、F2 則是帶著原本的內容編輯。
  const sink = document.createElement("textarea");
  sink.className = "sheet-editor idle";
  sink.setAttribute("aria-label", t("編輯儲存格"));
  sink.spellcheck = false;
  sink.rows = 1;
  /** 輸入框在哪一格、那一格原本的 position；`editing` 是正在編輯（看得到）。 */
  let at: { row: number; col: number; td: HTMLElement; restore: string } | null = null;
  let editing = false;

  // ---------- 下拉清單（資料驗證）----------
  // 選到有清單的格子時右邊出現 ▾（和 Excel 一樣），點一下或按 Alt+↓ 列出可以選的值。
  const listButton = document.createElement("button");
  listButton.type = "button";
  listButton.className = "sheet-list-btn";
  listButton.id = `sheet-list-btn-${Math.random().toString(36).slice(2)}`;
  listButton.append(icon("chevron-down"));
  listButton.setAttribute("aria-label", t("從清單選擇"));
  listButton.title = t("從清單選擇（Alt+↓）");
  listButton.tabIndex = -1;
  const listRule = () => (at ? listAt(sheets[host.index()].lists, at.row, at.col) : undefined);
  const cellText = (row: number, col: number) => state.pending.get(host.index())?.get(`${row},${col}`) ?? sheets[host.index()].rows[row]?.[col] ?? "";
  setupMenu(listButton, null, () => {
    const rule = listRule();
    if (!at || !rule) return [];
    const { row, col } = at;
    const sheetIndex = host.index();
    const current = cellText(row, col);
    return rule.values.map((value) => ({
      label: value,
      checked: () => value === current,
      run: () => {
        sink.focus({ preventScroll: true });
        if (value === current || formulaOnly(row, col)) return;
        void apply(sheetIndex, row, col, value).catch(reportError);
      },
    }));
  });

  function detach(): void {
    listButton.remove();
    if (!at) return;
    at.td.classList.remove("sheet-editing");
    at.td.style.position = at.restore;
    at = null;
  }

  /** 輸入框移到選到的格子（還沒開始編輯）。 */
  function attach(): void {
    const p = host.picked();
    const td = p ? cellAt(p.row, p.col) : null;
    if (!p || !td) return;
    if (editing) finish(true);
    if (at?.td !== td) {
      detach();
      const restore = td.style.position;
      if (getComputedStyle(td).position === "static") td.style.position = "relative";
      at = { row: p.row, col: p.col, td, restore };
      td.append(sink);
      if (listRule()) td.append(listButton);
    }
    sink.value = "";
    sink.classList.add("idle");
    // 正在用滑鼠選取格子裡的文字時不搶焦點（不然選取會不見、不能複製）。
    if (!window.getSelection()?.toString()) sink.focus({ preventScroll: true });
  }
  host.onPick(attach);

  /** 編輯框跟著內容長大（和 Excel 一樣往右、往下；最寬 600px，超過時換行）。 */
  function fit(): void {
    sink.style.width = "";
    sink.style.height = "";
    sink.style.overflowY = "";
    if (!editing) return;
    // 量的時候不要有捲軸（會吃掉寬度、多換一行）；內容超過最高的高度時才捲動。
    sink.style.overflowY = "hidden";
    const base = sink.offsetWidth;
    sink.style.whiteSpace = "pre";
    // 加上左右的框線與一點餘裕（scrollWidth 不含框線）。
    const wide = Math.min(600, Math.max(base, sink.scrollWidth + 24));
    sink.style.whiteSpace = "";
    sink.style.width = `${wide}px`;
    const high = Math.max(sink.offsetHeight, sink.scrollHeight + 4);
    sink.style.height = `${Math.min(300, high)}px`;
    if (high > 300) sink.style.overflowY = "auto";
  }

  /** 這一格是公式：說明，不能編輯。 */
  function formulaOnly(row: number, col: number): boolean {
    const formula = sheets[host.index()].formulas.get(`${row},${col}`);
    if (formula === undefined) return false;
    toast(formula ? t("這一格是公式（={formula}），內建檢視不能改公式", { formula }) : t("這一格是公式，內建檢視不能改公式"));
    return true;
  }

  /** 開始編輯：`keep` 時帶著原本的內容（按兩下、F2），不然是剛打進去的字（直接打字）。 */
  function begin(keep: boolean): boolean {
    if (!at || editing) return editing;
    if (formulaOnly(at.row, at.col)) {
      sink.value = "";
      return false;
    }
    editing = true;
    at.td.classList.add("sheet-editing");
    sink.classList.remove("idle");
    if (keep) {
      sink.value = state.pending.get(host.index())?.get(`${at.row},${at.col}`) ?? sheets[host.index()].rows[at.row]?.[at.col] ?? "";
      sink.focus({ preventScroll: true });
      sink.setSelectionRange(sink.value.length, sink.value.length);
    }
    fit();
    return true;
  }

  function startEdit(): void {
    attach();
    begin(true);
  }

  /** 結束編輯：`keep` 時寫進去；`move` 是確定後移到哪一格（列、欄的位移）。 */
  function finish(keep: boolean, move?: [number, number]): void {
    if (!at || !editing) return;
    editing = false;
    const { row, col } = at;
    const text = sink.value;
    sink.classList.add("idle");
    sink.value = "";
    fit();
    at.td.classList.remove("sheet-editing");
    const sheetIndex = host.index();
    const current = state.pending.get(sheetIndex)?.get(`${row},${col}`) ?? sheets[sheetIndex].rows[row]?.[col] ?? "";
    // 有清單、檔案設定成只能選清單裡的值：輸入別的值時不寫進去（和 Excel 一樣擋下來）。
    const rule = listAt(sheets[sheetIndex].lists, row, col);
    if (keep && text !== current && text !== "" && rule?.strict && !rule.values.includes(text)) {
      toast(t("這一格只能選清單裡的值：{values}", { values: rule.values.slice(0, 8).join(t("、")) + (rule.values.length > 8 ? "…" : "") }), { tone: "error" });
      return;
    }
    const done = keep && text !== current ? apply(sheetIndex, row, col, text) : Promise.resolve();
    void done.catch(reportError);
    if (move) void done.then(() => moveTo(Math.max(0, row + move[0]), Math.max(0, col + move[1]), move[0]));
  }

  /** 一次最多貼上幾格（太多時畫面會卡住很久）。 */
  const MAX_PASTE = 20_000;

  /** 從選到的格子開始貼上剪貼簿裡的表格：公式的格子跳過；一次復原。 */
  async function paste(text: string): Promise<void> {
    if (!at) return;
    const { parseClipboardTable } = await loading;
    const table = parseClipboardTable(text);
    const cells = table.reduce((n, r) => n + r.length, 0);
    if (!cells) return;
    if (cells > MAX_PASTE) {
      toast(t("一次最多貼上 {max} 格（剪貼簿裡有 {n} 格）", { max: MAX_PASTE, n: cells }), { tone: "error" });
      return;
    }
    const sheetIndex = host.index();
    const sheet = sheets[sheetIndex];
    const { row, col } = at;
    const group = (state.undo.at(-1)?.group ?? 0) + 1;
    let formulas = 0;
    let outside = false;
    for (const [r, values] of table.entries()) {
      for (const [c, value] of values.entries()) {
        const [y, x] = [row + r, col + c];
        if (sheet.formulas.has(`${y},${x}`)) {
          formulas++;
          continue;
        }
        const current = state.pending.get(sheetIndex)?.get(`${y},${x}`) ?? sheet.rows[y]?.[x] ?? "";
        if (value === current) continue;
        if (!cellAt(y, x)) outside = true;
        await apply(sheetIndex, y, x, value, true, group);
      }
    }
    // 貼到畫好的表格外面：重畫才看得到。
    if (outside) host.redraw();
    if (formulas) toast(t("有 {n} 格是公式，沒有貼上", { n: formulas }));
    if (cells > 1) announce(t("已貼上 {rows} 列 {cols} 欄", { rows: table.length, cols: Math.max(...table.map((r) => r.length)) }));
  }

  function moveTo(row: number, col: number, step = 0): void {
    // 篩選掉的列（藏起來的）跳過。
    const rows = view.querySelectorAll<HTMLTableRowElement>("table.sheet-grid tbody tr");
    while (step && rows[row]?.hidden && row + step >= 0 && row + step < rows.length) row += step;
    if (rows[row]?.hidden) return;
    host.pick(row, col);
    cellAt(row, col)?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }

  /** 「列」選單：選到的格子所在的列（還沒選時說明要先點一下）。 */
  function rowEntries(): MenuEntry[] {
    const p = host.picked();
    if (!p) return [{ label: t("先點一下儲存格，再選要插入、刪除哪一列"), run: () => announce(t("先點一下儲存格，再選要插入、刪除哪一列")) }];
    const n = p.row + 1;
    return [
      { label: t("在第 {n} 列上方插入一列", { n }), icon: "between-horizontal-start", run: () => void shiftRows(p.row, 1).catch(reportError) },
      { label: t("在第 {n} 列下方插入一列", { n }), icon: "between-horizontal-end", run: () => void shiftRows(p.row + 1, 1).catch(reportError) },
      "-",
      { label: t("刪除第 {n} 列", { n }), icon: "trash", danger: true, run: () => void shiftRows(p.row, -1).catch(reportError) },
    ];
  }

  // 列號上按右鍵：選那一列，打開同一個選單（捷徑；「列」按鈕是看得到的入口）。
  view.addEventListener("contextmenu", (e) => {
    const th = (e.target as Element).closest?.<HTMLElement>("tbody th");
    if (!th || editing) return;
    e.preventDefault();
    const tr = th.parentElement as HTMLTableRowElement;
    host.pick([...tr.parentElement!.children].indexOf(tr), host.picked()?.col ?? 0);
    const point = new DOMRect(e.clientX, e.clientY, 0, 0);
    const open = () => void import("./activity-bar.ts").then(({ floatingMenu }) => floatingMenu("sheet-rows-anchor", rowEntries()).open(point)).catch(reportError);
    // Linux 在按下右鍵時就觸發 contextmenu：等放開再開，免得放開時被當成點在選單外。
    if (e.buttons & 2) window.addEventListener("pointerup", () => setTimeout(open), { once: true });
    else open();
  });

  /** 從第 `row` 列（從 0 開始）插入（`count` 正）或刪除（負）列：還沒存的格子先寫進去，再移動整張工作表。 */
  async function shiftRows(row: number, count: number): Promise<void> {
    finish(true);
    const sheetIndex = host.index();
    const col = host.picked()?.col ?? 0;
    // 存檔時要比對檔案原本的內容（見 fileSaver），改掉 `base` 之前先算好。
    state.hash ??= await sha256(state.base);
    const snapshot: RowsSnapshot = { base: state.base, pending: new Map([...state.pending].map(([i, m]) => [i, new Map(m)])), rowsChanged: !!state.rowsChanged };
    const { writeSheetEdits } = await loading;
    const written = [...state.pending.values()].some((m) => m.size) ? await writeSheetEdits(state.base, pendingEdits()) : state.base;
    const { shiftSheetRows } = await import("../sheet-rows.ts");
    const bytes = await shiftSheetRows(written, sheets[sheetIndex].path, { at: row + 1, count });
    await reload(bytes.slice().buffer);
    state.pending.clear();
    state.rowsChanged = true;
    state.undo.push({ sheet: sheetIndex, row, col, before: "", after: "", number: false, rows: snapshot });
    update();
    moveTo(row, col);
    announce(count > 0 ? t("已在第 {n} 列插入一列", { n: row + 1 }) : t("已刪除第 {n} 列", { n: row + 1 }));
  }

  /** 換成新的活頁簿內容：重新讀取、重畫（捲動位置不變）。 */
  async function reload(data: ArrayBuffer): Promise<void> {
    const { readXlsx } = await import("../office-read.ts");
    const fresh = await readXlsx(data);
    sheets.splice(0, sheets.length, ...fresh);
    state.base = data;
    host.redraw();
  }

  /** 復原上一次的修改（貼上的一整塊一次復原）。 */
  async function undo(): Promise<void> {
    const group = state.undo.at(-1)?.group;
    do await undoOne();
    while (group !== undefined && state.undo.at(-1)?.group === group);
  }

  async function undoOne(): Promise<void> {
    const last = state.undo.pop();
    if (!last) return;
    if (last.rows) {
      // 插入、刪除列：回到之前的活頁簿與還沒存的格子。
      finish(false);
      await reload(last.rows.base);
      state.pending = last.rows.pending;
      for (const [i, cells] of state.pending) {
        const { displayText } = await loading;
        for (const [key, text] of cells) {
          const [row, col] = key.split(",").map(Number);
          const sheet = sheets[i];
          (sheet.rows[row] ??= [])[col] = displayText(text, sheet.kinds[sheet.styles[row]?.[col] ?? 0]).text;
        }
      }
      state.rowsChanged = last.rows.rowsChanged;
      host.redraw();
      update();
      if (last.sheet === host.index()) moveTo(last.row, last.col);
      return;
    }
    await apply(last.sheet, last.row, last.col, last.before, false);
    // 回到原本的內容：不算還沒存。
    const sheet = sheets[last.sheet];
    if (!state.undo.some((u) => u.sheet === last.sheet && u.row === last.row && u.col === last.col)) {
      state.pending.get(last.sheet)?.delete(`${last.row},${last.col}`);
      if (sheet.numbers[last.row]) sheet.numbers[last.row][last.col] = last.number;
      update();
    }
    if (last.sheet === host.index()) moveTo(last.row, last.col);
  }

  // 直接打字、用輸入法打字：開始編輯（打進去的字就是新的內容）。
  sink.addEventListener("compositionstart", () => {
    if (!editing && !begin(false)) sink.blur();
  });
  sink.addEventListener("input", () => {
    if (!editing) begin(false);
    else fit();
  });
  sink.addEventListener("blur", () => finish(true));
  // 貼上（Ctrl+V）：沒在編輯時，從選到的格子開始填（Excel 複製的範圍是一整塊）；編輯中照一般的文字貼上。
  sink.addEventListener("paste", (e) => {
    if (editing || !at) return;
    e.preventDefault();
    void paste(e.clipboardData?.getData("text/plain") ?? "").catch(reportError);
  });
  sink.addEventListener("keydown", (e) => {
    if (e.isComposing || e.keyCode === 229) return;
    const mod = e.ctrlKey || e.metaKey;
    if (editing) {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        finish(false);
      } else if (e.key === "Enter" && e.altKey) {
        // Alt+Enter：格子裡換行（和 Excel 一樣）。
        e.preventDefault();
        sink.setRangeText("\n", sink.selectionStart, sink.selectionEnd, "end");
      } else if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        e.stopPropagation();
        finish(true, e.key === "Enter" ? (e.shiftKey ? [-1, 0] : [1, 0]) : e.shiftKey ? [0, -1] : [0, 1]);
      }
      return;
    }
    if (!at) return;
    const moves: Record<string, [number, number]> = {
      ArrowUp: [-1, 0],
      ArrowDown: [1, 0],
      ArrowLeft: [0, -1],
      ArrowRight: [0, 1],
      Enter: e.shiftKey ? [-1, 0] : [1, 0],
      Tab: e.shiftKey ? [0, -1] : [0, 1],
    };
    if (mod && !e.altKey && e.key.toLowerCase() === "z") {
      e.preventDefault();
      void undo().catch(reportError);
    } else if (mod && !e.altKey && e.key.toLowerCase() === "c") {
      // 複製選到的格子的內容。
      e.preventDefault();
      void navigator.clipboard.writeText(sheets[host.index()].rows[at.row]?.[at.col] ?? "").catch(reportError);
    } else if (moves[e.key] && !mod && !e.altKey) {
      e.preventDefault();
      moveTo(Math.max(0, at.row + moves[e.key][0]), Math.max(0, at.col + moves[e.key][1]), moves[e.key][0]);
    } else if (e.key === "F2") {
      e.preventDefault();
      startEdit();
    } else if (e.key === "ArrowDown" && e.altKey && listButton.isConnected) {
      e.preventDefault();
      listButton.click();
    } else if ((e.key === "Delete" || e.key === "Backspace") && !mod) {
      e.preventDefault();
      if (formulaOnly(at.row, at.col)) return;
      if (sheets[host.index()].rows[at.row]?.[at.col]) void apply(host.index(), at.row, at.col, "").catch(reportError);
    }
  });

  view.addEventListener("dblclick", (e) => {
    const td = cellAtPoint(e);
    if (!td || (e.target as Element).closest(".sheet-comment, .sheet-resize-col, .sheet-resize-row, .sheet-list-btn") || editing) return;
    e.preventDefault();
    const tr = td.parentElement as HTMLTableRowElement;
    host.pick([...tr.parentElement!.children].indexOf(tr), Number(td.dataset.c));
    startEdit();
  });
  view.addEventListener(SHEET_SAVE_EVENT, () => void saveNow().catch(reportError));

  /** 還沒存的格子，照工作表整理成 `writeSheetEdits` 要的格式。 */
  function pendingEdits() {
    return [...state.pending].map(([i, cells]) => ({
      path: sheets[i].path,
      kinds: sheets[i].kinds,
      cells: [...cells].map(([key, text]) => {
        const [row, col] = key.split(",").map(Number);
        return { row, col, text, style: sheets[i].styles[row]?.[col] ?? 0 };
      }),
    }));
  }

  /** 存回檔案；存好（或沒有要存的）時回傳 true。 */
  async function saveNow(): Promise<boolean> {
    finish(true);
    if (!desktop || !dirty()) return true;
    const { writeSheetEdits } = await loading;
    const bytes = await writeSheetEdits(state.base, pendingEdits());
    const data = bytes.slice().buffer;
    // 寫出來的檔案先讀讀看，讀不到就不存（不要弄壞使用者的檔案）。
    const { readXlsx } = await import("../office-read.ts");
    await readXlsx(data);
    if (!(await host.saver.save(bytes, state))) return false;
    state.base = data;
    state.pending.clear();
    state.rowsChanged = false;
    state.undo = [];
    update();
    announce(t("已存檔：{name}", { name: host.name }));
    return true;
  }
}

/**
 * 滑鼠點到的儲存格。沒設定換行的長文字會延伸到右邊的空格子上（`td.spill`，蓋在那些格子上面），
 * 點延伸出去的部分時其實是點那些空格子（和 Excel 一樣），不是有文字的那一格。
 */
export function cellAtPoint(e: MouseEvent): HTMLElement | null {
  const hit = (e.target as Element).closest?.<HTMLElement>("tbody td[data-c]") ?? null;
  if (!hit?.classList.contains("spill") || e.clientX <= hit.getBoundingClientRect().right) return hit;
  for (const under of document.elementsFromPoint(e.clientX, e.clientY)) {
    if (under !== hit && under.matches("td[data-c]") && under.parentElement === hit.parentElement) return under as HTMLElement;
  }
  return hit;
}
