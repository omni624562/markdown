/**
 * 「認識畫面」：用導覽（ui/tour.ts）一步一步標出主要的地方：圖示列、搜尋框、左右側欄的開關、通知、☰。
 * 從「開始使用」清單、「☰ → 說明 → 開始使用」或指令面板開始；不會一啟動就擋在畫面前面。
 */
import { t } from "../i18n.ts";
import { type TourStep, startTour } from "../ui/tour.ts";
import { markStep } from "./getting-started.ts";

function steps(): TourStep[] {
  return [
    {
      target: ".activity-bar",
      title: t("圖示列"),
      text: t("檔案、搜尋、原始碼控制，連上 Azure DevOps 之後還有工作項目、Sprint 進度、Wiki，都從這裡切換。"),
    },
    {
      target: "#title-search",
      title: t("搜尋框"),
      text: t("找檔案、找指令都從這裡開始；輸入 > 只找指令。"),
    },
    {
      target: ".top-actions",
      title: t("左右兩邊的側邊欄"),
      text: t("打開或收起左、右兩邊的側邊欄；畫面不夠寬時可以先收起來。"),
    },
    {
      target: "#top-notifications",
      title: t("通知"),
      text: t("工作項目的目標日期快到等提醒會出現在這裡。"),
    },
    {
      target: "#main-menu",
      title: t("所有功能"),
      text: t("專案、Git、外觀、設定與說明都在這裡；想再看一次這個導覽，從「說明 → 開始使用」打開。"),
    },
  ];
}

/** 開始「認識畫面」；結束時 `done(finished)`（做完或略過）。 */
export function startScreenTour(done?: (finished: boolean) => void): void {
  // 走完或略過都算看過（「開始使用」清單的那一項打勾，不再催）。
  startTour(steps(), (finished) => {
    markStep("tour");
    done?.(finished);
  });
}
