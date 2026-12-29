/**
 * 檔案樹記得上次列出的內容：打開專案（啟動時、換專案）先照記得的畫出來，不用等磁碟或遠端主機回應；
 * 實際列出的結果到了再換上。每個專案各記一份（最上層和展開過的資料夾），存在本機。
 */
import { desktop, type Entry } from "../desktop.ts";
import * as storage from "../storage.ts";
import { app } from "./context.ts";

/** 每個專案最多記幾個資料夾、每個資料夾最多記幾項。 */
const DIRS = 150;
const ENTRIES = 500;
/** 最多記幾個專案（最近開的）。 */
const PROJECTS = 8;
const KEY = "tree-memory";

type Saved = { root: string; dirs: Record<string, Entry[]> }[];
let all: Saved | null = null;
let timer = 0;

function load(): Saved {
  if (all) return all;
  try {
    const saved = JSON.parse(storage.load(KEY) ?? "[]") as Saved;
    all = Array.isArray(saved) ? saved.filter((p) => p && typeof p.root === "string" && p.dirs && typeof p.dirs === "object") : [];
  } catch {
    all = [];
  }
  return all;
}

function save(): void {
  window.clearTimeout(timer);
  timer = window.setTimeout(() => {
    // 太大存不下時少記幾個舊的專案。
    for (let keep = load().length; keep > 0 && !storage.save(KEY, JSON.stringify(load().slice(0, keep))); keep--);
  }, 800);
}

const rootPath = () => app.workspaceRoot?.path ?? null;

/** 上次列出的 `dir`（目前這個專案的）；沒記過是 null。 */
export function knownListing(dir: string): Entry[] | null {
  const root = rootPath();
  const list: unknown = root ? load().find((p) => p.root === root)?.dirs[dir] : null;
  // 存壞了、或別的版本存的格式不一樣：當成沒記過（照常列出資料夾）。
  if (!Array.isArray(list) || !list.every((e) => e && typeof e.name === "string" && typeof e.path === "string" && typeof e.isDir === "boolean")) return null;
  return list as Entry[];
}

/** 列出資料夾，並記下來。 */
export async function listAndRemember(dir: string): Promise<Entry[]> {
  const root = rootPath();
  const entries = await desktop!.listDir(dir);
  // 讀的途中換了專案：不記。
  if (!root || root !== rootPath()) return entries;
  const list = load();
  const project = list.find((p) => p.root === root) ?? { root, dirs: {} };
  delete project.dirs[dir];
  project.dirs[dir] = entries.slice(0, ENTRIES).map((e) => ({ name: e.name, path: e.path, isDir: e.isDir }));
  const names = Object.keys(project.dirs);
  // 太多時丟掉最早記的（最上層留著）。
  for (const old of names.filter((d) => d !== root).slice(0, Math.max(0, names.length - DIRS))) delete project.dirs[old];
  all = [project, ...list.filter((p) => p !== project)].slice(0, PROJECTS);
  save();
  return entries;
}
