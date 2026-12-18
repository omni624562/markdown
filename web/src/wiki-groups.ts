/**
 * Wiki 面板可以同時勾好幾個 Wiki（每個 Wiki 一組樹狀目錄）：要顯示哪幾個、選單裡的順序。不碰畫面，方便測試。
 */

/**
 * 要顯示的 Wiki（id，照存下來的順序）：已經不在清單裡的拿掉；`extra` 是要標出的頁面所在的 Wiki
 * （例如從連結打開別的 Wiki 的頁面），沒勾的話先加在最後面；一個都沒有時顯示第一個。
 */
export function pickWikis(all: readonly { id: string }[], saved: readonly string[], extra: string | null = null): string[] {
  const ids = new Set(all.map((w) => w.id));
  const picked = [...new Set(saved)].filter((id) => ids.has(id));
  if (extra && ids.has(extra) && !picked.includes(extra)) picked.push(extra);
  if (!picked.length && all.length) picked.push(all[0].id);
  return picked;
}

/** 選單裡的順序：勾著的排在最上面（照顯示的順序），其他的照原本的順序。 */
export function pickerOrder<T extends { id: string }>(all: readonly T[], picked: readonly string[]): T[] {
  const rank = (w: T) => {
    const i = picked.indexOf(w.id);
    return i < 0 ? picked.length : i;
  };
  return all
    .map((w, i) => ({ w, i }))
    .sort((a, b) => rank(a.w) - rank(b.w) || a.i - b.i)
    .map((x) => x.w);
}

/** 選單與組名上的名稱：專案 Wiki 的名稱本來就是「專案.wiki」，不用再寫專案。 */
export function needsProject(w: { name: string; project: string }): boolean {
  return !w.name.toLowerCase().startsWith(w.project.toLowerCase());
}
