/** 「3 分鐘認識 oMarker」的內容：依目前的狀態挑段落（不碰畫面，單元測試用得到）。 */

export interface GuideState {
  desktop: boolean;
  /** 已經連上 Azure DevOps。 */
  ado: boolean;
}

/**
 * 依狀態留下需要的段落（`<!-- if:desktop -->…<!-- end -->`、`if:ado`、`if:no-ado`），
 * 再替每一段（`## `）編上號碼：拿掉段落後號碼還是連續的。
 */
export function guideText(template: string, state: GuideState): string {
  const on: Record<string, boolean> = { desktop: state.desktop, ado: state.desktop && state.ado, "no-ado": state.desktop && !state.ado };
  let n = 0;
  return template
    .replace(/<!-- if:([a-z-]+) -->\n([\s\S]*?)<!-- end -->\n/g, (_, key: string, body: string) => (on[key] ? body : ""))
    .replace(/^## /gm, () => `## ${++n}. `);
}
