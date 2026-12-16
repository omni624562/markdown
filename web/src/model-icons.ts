/**
 * 助理用的模型圖示：雲端是 Claude 的標誌；地端是 Gemma 時用 Gemma 的標誌（依模型名稱），
 * 其他模型用伺服器的圖示，也可以在設定裡自己選一張圖片。
 */
import { type ModelBrand, MODEL_SVGS } from "./model-icons-data.ts";
import type { LocalIcon } from "./settings.ts";
import { icon } from "./ui/icons.ts";

/** 實際要畫的圖示：模型的標誌、伺服器，或自己選的圖片。 */
export type ResolvedIcon = ModelBrand | "server" | "custom";

/** 依模型名稱判斷要不要用 Gemma 的標誌（例如 `gemma-4-31b`）；其他模型用伺服器的圖示。 */
export function detectBrand(name: string): "gemma" | "server" {
  return name.toLowerCase().includes("gemma") ? "gemma" : "server";
}

/** 地端模型實際用的圖示：設定是「自動」時依名稱判斷；選了自訂圖片卻沒有圖片時也照名稱。 */
export function localIcon(setting: LocalIcon, name: string, image: string): ResolvedIcon {
  if (setting === "custom") return image ? "custom" : detectBrand(name);
  return setting === "auto" ? detectBrand(name) : setting;
}

let nextId = 0;

/** 畫出圖示（`size` 是像素）。 */
export function modelIcon(kind: ResolvedIcon, image = "", size = 18): Element {
  if (kind === "server") {
    const el = icon("server");
    el.setAttribute("width", String(size));
    el.setAttribute("height", String(size));
    el.classList.add("model-icon");
    return el;
  }
  if (kind === "custom") {
    const img = document.createElement("img");
    img.className = "model-icon model-icon-image";
    img.src = image;
    img.alt = "";
    img.width = size;
    img.height = size;
    img.draggable = false;
    return img;
  }
  // 同一頁有好幾個同樣的圖示時，漸層的 id 不能重複（不然後面的會用到前面那個、或消失）。
  const id = `model-icon-${nextId++}-`;
  const tpl = document.createElement("template");
  tpl.innerHTML = MODEL_SVGS[kind].replaceAll("@@", id);
  const svg = tpl.content.firstElementChild as SVGElement;
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.classList.add("model-icon");
  svg.dataset.brand = kind;
  return svg;
}

/** 選單、設定裡顯示的名稱。 */
export const BRAND_LABELS: Record<ModelBrand, string> = {
  claude: "Claude",
  gemma: "Gemma",
};
