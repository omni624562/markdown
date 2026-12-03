//! 沒看過的通知數：縮小或縮到系統匣時也看得到。
//!
//! - 工作列圖示上的數字（Windows）：疊在圖示右下角的小圖，1–9 顯示數字，超過顯示「9+」，0 就拿掉。
//! - 系統匣的圖示加一個紅點，提示文字與右鍵選單寫出有幾則（見 `tray::set_notices`）。
//!
//! 工作列上的小圖是紅底圓形加白色的數字，依視窗所在螢幕的縮放比例畫成剛好的大小（100% 是 16 像素，
//! 見 `overlay_size`），換到縮放比例不同的螢幕時重畫（`on_window_event`）。
//!
//! 數字的字形分兩段：
//! - **只有 Windows 會執行**：用 GDI 以系統字型（Segoe UI 粗體，沒有時由系統挑一個無襯線字型）
//!   把白字畫在黑底的記憶體點陣圖上（見 `gdi` 模組），放大 `SUPERSAMPLE` 倍畫再縮小，得到邊緣平滑的灰階遮罩。
//! - 其他平台（與 GDI 失敗時）：用內建的 5×7 點陣字做遮罩，只是備用，單元測試在 Linux 上跑的是這一份。
//!
//! 之後的部分是各平台共用的純函式：把遮罩縮小、照字實際的外框置中、確認字在圓裡不碰邊（太大就把字縮小重畫，
//! `fit_text`），再疊到紅色圓上（`compose`）。數字由前端在變動時送來（`set_notice_badge`，和標題列鈴鐺上的數字
//! 同一個來源）。

use std::sync::atomic::{AtomicU32, Ordering};

use tauri::{AppHandle, Manager, Window, WindowEvent};

/// 縮放比例 100% 時工作列上小圖的邊長（像素）。
const BASE_SIZE: f64 = 16.0;

/// 紅底（和介面上的紅色一致）與白字。
const RED: [u8; 3] = [0xD9, 0x2D, 0x3A];
const WHITE: [u8; 3] = [0xFF, 0xFF, 0xFF];

/// 字的大小（em，像素）是小圖邊長的幾倍：一個數字與比較窄的「9+」。
/// Segoe UI 的數字高度大約是 0.7 em，所以一個數字約佔圓的 56%，「9+」約 46%。
const EM_ONE: f32 = 0.8;
const EM_TWO: f32 = 0.66;
/// 「9+」的字距收緊多少（em 的比例）。
const TRACKING_TWO: f32 = -0.06;
/// 字放不進圓裡時每次縮小的比例與最多試幾次。
const SHRINK: f32 = 0.9;
const MAX_TRIES: usize = 6;
/// 系統字型放大幾倍畫，再平均縮小（不受字型的 gasp 表或系統「平滑字型邊緣」設定影響，一定是平滑的灰階）。
#[cfg_attr(not(windows), allow(dead_code))]
const SUPERSAMPLE: u32 = 4;

/// 最後畫上去的通知數：換到縮放比例不同的螢幕時用它重畫。
static LAST_COUNT: AtomicU32 = AtomicU32::new(0);

/// 5×7 的點陣字：1–9 與「+」，每一列的 5 個位元由左到右（備用的字形）。
const GLYPHS: [[u8; 7]; 10] = [
    [
        0b00100, 0b01100, 0b00100, 0b00100, 0b00100, 0b00100, 0b01110,
    ],
    [
        0b01110, 0b10001, 0b00001, 0b00010, 0b00100, 0b01000, 0b11111,
    ],
    [
        0b11110, 0b00001, 0b00001, 0b01110, 0b00001, 0b00001, 0b11110,
    ],
    [
        0b00010, 0b00110, 0b01010, 0b10010, 0b11111, 0b00010, 0b00010,
    ],
    [
        0b11111, 0b10000, 0b11110, 0b00001, 0b00001, 0b10001, 0b01110,
    ],
    [
        0b00110, 0b01000, 0b10000, 0b11110, 0b10001, 0b10001, 0b01110,
    ],
    [
        0b11111, 0b00001, 0b00010, 0b00100, 0b01000, 0b01000, 0b01000,
    ],
    [
        0b01110, 0b10001, 0b10001, 0b01110, 0b10001, 0b10001, 0b01110,
    ],
    [
        0b01110, 0b10001, 0b10001, 0b01111, 0b00001, 0b00010, 0b01100,
    ],
    [
        0b00000, 0b00100, 0b00100, 0b11111, 0b00100, 0b00100, 0b00000,
    ],
];
const GLYPH_W: u32 = 5;
const GLYPH_H: u32 = 7;

/// 工作列上小圖實際的邊長：縮放比例 100% 是 16、125% 是 20、150% 是 24、200% 是 32，其他照比例四捨五入。
pub fn overlay_size(scale: f64) -> u32 {
    if !scale.is_finite() || scale <= 0.0 {
        return BASE_SIZE as u32;
    }
    (BASE_SIZE * scale).round().clamp(BASE_SIZE, 256.0) as u32
}

/// 小圖上寫的字：0 沒有，1–9 是數字，超過是「9+」。
pub fn badge_text(count: u32) -> Option<String> {
    match count {
        0 => None,
        1..=9 => Some(count.to_string()),
        _ => Some("9+".into()),
    }
}

/// 灰階的字形遮罩：0 是沒有字，255 是整個像素都是字。
#[derive(Clone, Debug, PartialEq)]
pub struct Mask {
    pub width: u32,
    pub height: u32,
    pub data: Vec<u8>,
}

impl Mask {
    fn blank(width: u32, height: u32) -> Mask {
        Mask {
            width,
            height,
            data: vec![0; (width * height) as usize],
        }
    }

    fn get(&self, x: u32, y: u32) -> u8 {
        self.data[(y * self.width + x) as usize]
    }

    /// 由 32 位元的點陣圖（BGRA，白字畫在黑底上）取亮度當遮罩：取三個顏色裡最亮的，邊緣萬一帶了彩色也不會變淡。
    #[cfg_attr(not(windows), allow(dead_code))]
    pub fn from_bgra(width: u32, height: u32, bgra: &[u8]) -> Mask {
        let (pixels, _) = bgra.as_chunks::<4>();
        let data = pixels
            .iter()
            .take((width * height) as usize)
            .map(|p| p[0].max(p[1]).max(p[2]))
            .collect();
        Mask {
            width,
            height,
            data,
        }
    }

    /// 每 `factor`×`factor` 個像素平均成一個（放大畫的字縮回來，邊緣就是平滑的灰階）。
    #[cfg_attr(not(windows), allow(dead_code))]
    pub fn downsample(&self, factor: u32) -> Mask {
        let factor = factor.max(1);
        let width = self.width.div_ceil(factor);
        let height = self.height.div_ceil(factor);
        let mut out = Mask::blank(width, height);
        let area = factor * factor;
        for y in 0..height {
            for x in 0..width {
                let mut sum = 0u32;
                for sy in y * factor..((y + 1) * factor).min(self.height) {
                    for sx in x * factor..((x + 1) * factor).min(self.width) {
                        sum += self.get(sx, sy) as u32;
                    }
                }
                out.data[(y * width + x) as usize] = ((sum + area / 2) / area) as u8;
            }
        }
        out
    }

    /// 字實際的外框（左、上、右、下；右與下不含）：只看有墨的像素，不看行高，所以垂直置中時不受字型的上下留白影響。
    pub fn ink_bounds(&self) -> Option<(u32, u32, u32, u32)> {
        let mut bounds: Option<(u32, u32, u32, u32)> = None;
        for y in 0..self.height {
            for x in 0..self.width {
                if self.get(x, y) == 0 {
                    continue;
                }
                bounds = Some(match bounds {
                    None => (x, y, x + 1, y + 1),
                    Some((x0, y0, x1, y1)) => (x0.min(x), y0.min(y), x1.max(x + 1), y1.max(y + 1)),
                });
            }
        }
        bounds
    }
}

/// 遮罩放到 `size` 見方的小圖上要移多少（整數像素，字才不會因為半格的位移變糊）：字的外框中心對準圓心。
fn placement(size: u32, mask: &Mask) -> Option<(i32, i32)> {
    let (x0, y0, x1, y1) = mask.ink_bounds()?;
    let dx = ((size as f32 - (x0 + x1) as f32) / 2.0).round() as i32;
    let dy = ((size as f32 - (y0 + y1) as f32) / 2.0).round() as i32;
    Some((dx, dy))
}

/// 字離圓的邊至少要留多少像素（16 像素的小圖留 1 個）。
fn margin(size: u32) -> f32 {
    (size as f32 / 16.0).max(1.0)
}

/// 遮罩置中之後，每個有墨的像素（以像素中心算）都在圓裡、離邊至少 `margin`。沒有字的遮罩不算放得下。
pub fn fits(size: u32, mask: &Mask) -> bool {
    let Some((dx, dy)) = placement(size, mask) else {
        return false;
    };
    let half = size as f32 / 2.0;
    let limit = half - margin(size);
    for y in 0..mask.height {
        for x in 0..mask.width {
            if mask.get(x, y) == 0 {
                continue;
            }
            let px = x as i32 + dx;
            let py = y as i32 + dy;
            if px < 0 || py < 0 || px >= size as i32 || py >= size as i32 {
                return false;
            }
            let ox = px as f32 + 0.5 - half;
            let oy = py as f32 + 0.5 - half;
            if (ox * ox + oy * oy).sqrt() > limit {
                return false;
            }
        }
    }
    true
}

/// 依字數挑字的大小，用 `render(字, em, 字距)` 畫成遮罩；放不進圓裡就縮小一點重畫。
/// `render` 失敗或畫不出任何墨（字型裡沒有這些字）時回傳 `None`，呼叫的一方改用備用的字形。
fn fit_text(
    size: u32,
    text: &str,
    mut render: impl FnMut(&str, f32, f32) -> Option<Mask>,
) -> Option<Mask> {
    let two = text.chars().count() > 1;
    let mut em = size as f32 * if two { EM_TWO } else { EM_ONE };
    let tracking = if two { TRACKING_TWO } else { 0.0 };
    let mut last = None;
    for _ in 0..MAX_TRIES {
        let mask = render(text, em, em * tracking)?;
        mask.ink_bounds()?;
        if fits(size, &mask) {
            return Some(mask);
        }
        last = Some(mask);
        em *= SHRINK;
    }
    last
}

fn glyph(c: char) -> Option<&'static [u8; 7]> {
    match c {
        '1'..='9' => GLYPHS.get(c as usize - '1' as usize),
        '+' => GLYPHS.get(9),
        _ => None,
    }
}

/// 備用的字形（非 Windows，或 GDI 畫不出來時）：5×7 的點陣字放大成整數倍，數字高度約 0.7 em。字距參數不用。
fn pixel_text(text: &str, em: f32, _tracking: f32) -> Option<Mask> {
    let glyphs: Vec<&[u8; 7]> = text.chars().map(glyph).collect::<Option<_>>()?;
    let n = glyphs.len() as u32;
    if n == 0 {
        return None;
    }
    let scale = ((em * 0.7 / GLYPH_H as f32).round() as u32).max(1);
    let gap = scale;
    let mut mask = Mask::blank(n * GLYPH_W * scale + (n - 1) * gap, GLYPH_H * scale);
    for (k, rows) in glyphs.iter().enumerate() {
        let x0 = k as u32 * (GLYPH_W * scale + gap);
        for (row, bits) in rows.iter().enumerate() {
            for col in 0..GLYPH_W {
                if bits & (1 << (GLYPH_W - 1 - col)) == 0 {
                    continue;
                }
                for dy in 0..scale {
                    for dx in 0..scale {
                        let x = x0 + col * scale + dx;
                        let y = row as u32 * scale + dy;
                        mask.data[(y * mask.width + x) as usize] = 0xFF;
                    }
                }
            }
        }
    }
    Some(mask)
}

/// 系統字型畫的字（只有 Windows）：放大 `SUPERSAMPLE` 倍用 GDI 畫，再平均縮小。
#[cfg(windows)]
fn system_text(size: u32, text: &str) -> Option<Mask> {
    let ss = SUPERSAMPLE as f32;
    fit_text(size, text, |text, em, tracking| {
        let em = (em * ss).round() as i32;
        let extra = (tracking * ss).round() as i32;
        gdi::render(text, em, extra).map(|m| m.downsample(SUPERSAMPLE))
    })
}

/// 非 Windows 沒有 GDI：一律用備用的字形。
#[cfg(not(windows))]
fn system_text(_size: u32, _text: &str) -> Option<Mask> {
    None
}

/// 圓（圓心 `cx`、`cy`，半徑 `r`）蓋住 (`x`, `y`) 這個像素的比例（0–1）：每個像素取 4×4 個點，邊緣才不會有鋸齒。
fn coverage(x: u32, y: u32, cx: f32, cy: f32, r: f32) -> f32 {
    let mut hit = 0u32;
    for sy in 0..4 {
        for sx in 0..4 {
            let px = x as f32 + (sx as f32 + 0.5) / 4.0 - cx;
            let py = y as f32 + (sy as f32 + 0.5) / 4.0 - cy;
            if px * px + py * py <= r * r {
                hit += 1;
            }
        }
    }
    hit as f32 / 16.0
}

/// 把顏色以 `alpha`（0–1）疊到一個 RGBA 像素上（一般的「蓋上去」）。
fn blend(pixel: &mut [u8], color: [u8; 3], alpha: f32) {
    if alpha <= 0.0 {
        return;
    }
    let below = pixel[3] as f32 / 255.0;
    let out = alpha + below * (1.0 - alpha);
    for i in 0..3 {
        let v = (color[i] as f32 * alpha + pixel[i] as f32 * below * (1.0 - alpha)) / out;
        pixel[i] = v.round().clamp(0.0, 255.0) as u8;
    }
    pixel[3] = (out * 255.0).round().clamp(0.0, 255.0) as u8;
}

/// 在 RGBA 圖上畫一個實心圓。
fn disc(rgba: &mut [u8], width: u32, height: u32, cx: f32, cy: f32, r: f32, color: [u8; 3]) {
    let x0 = (cx - r).floor().max(0.0) as u32;
    let y0 = (cy - r).floor().max(0.0) as u32;
    let x1 = ((cx + r).ceil().max(0.0) as u32).min(width);
    let y1 = ((cy + r).ceil().max(0.0) as u32).min(height);
    for y in y0..y1 {
        for x in x0..x1 {
            let i = ((y * width + x) * 4) as usize;
            blend(&mut rgba[i..i + 4], color, coverage(x, y, cx, cy, r));
        }
    }
}

/// 把字形遮罩疊到紅色圓上：`size` 見方的 RGBA，紅底圓形佔滿整張，字的外框中心對準圓心，遮罩的灰階就是白色的不透明度。
/// 超出圖外的部分不畫。
pub fn compose(size: u32, mask: &Mask) -> Vec<u8> {
    let mut rgba = vec![0u8; (size * size * 4) as usize];
    let half = size as f32 / 2.0;
    disc(&mut rgba, size, size, half, half, half, RED);
    let Some((dx, dy)) = placement(size, mask) else {
        return rgba;
    };
    for y in 0..mask.height {
        for x in 0..mask.width {
            let value = mask.get(x, y);
            let (px, py) = (x as i32 + dx, y as i32 + dy);
            if value == 0 || px < 0 || py < 0 || px >= size as i32 || py >= size as i32 {
                continue;
            }
            let i = ((py as u32 * size + px as u32) * 4) as usize;
            if rgba[i + 3] == 0 {
                continue;
            }
            // 顏色由紅往白混，不透明度維持圓原本的：字被圓切齊，圓外透明的地方不會冒出白點。
            let t = value as f32 / 255.0;
            for c in 0..3 {
                let v = rgba[i + c] as f32 * (1.0 - t) + WHITE[c] as f32 * t;
                rgba[i + c] = v.round().clamp(0.0, 255.0) as u8;
            }
        }
    }
    rgba
}

/// 疊在工作列圖示上的小圖（`size` 見方的 RGBA）：紅底圓形與白色的數字；0 時沒有（把小圖拿掉）。
/// Windows 上用系統字型（GDI）畫字，其他平台或 GDI 失敗時用備用的點陣字。
pub fn badge_rgba(count: u32, size: u32) -> Option<Vec<u8>> {
    let text = badge_text(count)?;
    let mask = system_text(size, &text).or_else(|| fit_text(size, &text, pixel_text))?;
    Some(compose(size, &mask))
}

/// 系統匣的圖示加上紅點：在原圖（RGBA）的右上角畫一個有白邊的紅色圓點，其他地方不變。
/// 資料的長度和大小對不起來時原樣回傳。
pub fn with_dot(rgba: &[u8], width: u32, height: u32) -> Vec<u8> {
    let mut out = rgba.to_vec();
    if width == 0 || height == 0 || out.len() != (width as usize) * (height as usize) * 4 {
        return out;
    }
    let size = width.min(height) as f32;
    // 系統匣的圖示只有 16–32 像素：紅點要夠大才看得到（直徑是圖示的一半，含白邊）。
    let outer = size * 0.25;
    let ring = (size * 0.06).max(1.0);
    let cx = width as f32 - outer;
    let cy = outer;
    disc(&mut out, width, height, cx, cy, outer, WHITE);
    disc(&mut out, width, height, cx, cy, outer - ring, RED);
    out
}

/// 提示文字裡的摘要（「今天到期 2、已過期 1」）：去掉控制字元，太長就截掉（Windows 的提示文字最多一百多個字）。
pub fn clean_summary(summary: &str) -> String {
    let text: String = summary.chars().filter(|c| !c.is_control()).collect();
    let text = text.trim();
    if text.chars().count() <= 80 {
        return text.to_string();
    }
    let cut: String = text.chars().take(79).collect();
    format!("{cut}…")
}

/// 依視窗目前的縮放比例畫小圖並設定到工作列圖示上：只有 Windows 有（Tauri 的 `set_overlay_icon`），其他平台只畫不設定。
fn apply(window: &Window, count: u32, scale: f64) {
    let size = overlay_size(scale);
    let icon = badge_rgba(count, size).map(|rgba| tauri::image::Image::new_owned(rgba, size, size));
    #[cfg(windows)]
    let _ = window.set_overlay_icon(icon);
    #[cfg(not(windows))]
    let _ = (window, icon);
}

/// 工作列圖示上的數字：記下數字，依主視窗目前的縮放比例畫。
fn set_overlay(app: &AppHandle, count: u32) {
    LAST_COUNT.store(count, Ordering::Relaxed);
    if let Some(window) = app.get_window("main") {
        let scale = window.scale_factor().unwrap_or(1.0);
        apply(&window, count, scale);
    }
}

/// 重畫工作列圖示上的數字之前要等多久：關到系統匣再打開時，工作列按鈕是視窗出現之後才由 Windows 另外建立的，
/// 太早設定會落在舊的（已經拿掉的）按鈕上，所以馬上設一次，隔一下再補一次。
const REAPPLY_DELAY: std::time::Duration = std::time::Duration::from_millis(600);

/// 這個視窗事件之後要不要重畫工作列圖示上的數字：換了縮放比例（換螢幕）時用新的比例畫；
/// 視窗拿到焦點時（從系統匣、通知打開，或縮小後還原）照目前的比例補畫，因為關到系統匣時工作列按鈕連同數字一起被拿掉了。
pub fn redraw_scale(event: &WindowEvent, current: impl FnOnce() -> f64) -> Option<f64> {
    match event {
        WindowEvent::ScaleFactorChanged { scale_factor, .. } => Some(*scale_factor),
        WindowEvent::Focused(true) => Some(current()),
        _ => None,
    }
}

/// 主視窗的事件：換到縮放比例不同的螢幕時用新的大小重畫工作列圖示上的數字；重新出現、拿到焦點時補畫。
pub fn on_window_event(window: &Window, event: &WindowEvent) {
    let count = LAST_COUNT.load(Ordering::Relaxed);
    if count == 0 {
        return;
    }
    let Some(scale) = redraw_scale(event, || window.scale_factor().unwrap_or(1.0)) else {
        return;
    };
    apply(window, count, scale);
    if matches!(event, WindowEvent::Focused(true)) {
        let window = window.clone();
        std::thread::spawn(move || {
            std::thread::sleep(REAPPLY_DELAY);
            // 這段時間裡數字變了（例如全部標示為已讀）就照新的；已經是 0 時 set_notice_badge 那邊清過了。
            let count = LAST_COUNT.load(Ordering::Relaxed);
            if count > 0 {
                apply(&window, count, window.scale_factor().unwrap_or(1.0));
            }
        });
    }
}

/// 沒看過的通知有幾則（前端在數字變動時呼叫）：更新工作列圖示上的數字與系統匣（紅點、提示文字、選單）。
/// 不歸在任何整合功能底下：Azure DevOps 關掉之後還要能把數字清掉。
/// `items` 是沒看過的前幾則（系統匣選單的「通知」子選單列出來）；`jump` 時也列在工作列圖示的右鍵選單（jumplist.rs）。
#[tauri::command]
pub fn set_notice_badge(
    app: AppHandle,
    count: u32,
    summary: Option<String>,
    items: Option<Vec<crate::tray::NoticeMenuItem>>,
    jump: Option<bool>,
) {
    let summary = clean_summary(summary.as_deref().unwrap_or(""));
    let items = items.unwrap_or_default();
    set_overlay(&app, count);
    crate::tray::set_notices(&app, count, &summary, &items);
    let jump_items = if jump.unwrap_or(false) {
        items
            .iter()
            .map(|i| (i.key.clone(), crate::tray::short_label(&i.label)))
            .collect()
    } else {
        Vec::new()
    };
    crate::jumplist::set_notices(jump_items);
}

/// 用 GDI 以系統字型畫字。**只有 Windows 會編譯與執行**，Linux 上的單元測試不會跑到這裡。
#[cfg(windows)]
mod gdi {
    use super::Mask;
    use std::ptr::null_mut;
    use windows_sys::Win32::Foundation::RECT;
    use windows_sys::Win32::Graphics::Gdi::{
        CreateCompatibleDC, CreateDIBSection, CreateFontW, DeleteDC, DeleteObject, DrawTextW,
        GdiFlush, SelectObject, SetBkMode, SetTextCharacterExtra, SetTextColor,
        ANTIALIASED_QUALITY, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, CLIP_DEFAULT_PRECIS,
        DEFAULT_CHARSET, DEFAULT_PITCH, DIB_RGB_COLORS, DT_CENTER, DT_NOPREFIX, DT_SINGLELINE,
        DT_VCENTER, FF_SWISS, FW_BOLD, OUT_TT_PRECIS, TRANSPARENT,
    };

    /// 把 `text` 用 Segoe UI 粗體（`em` 像素，字距多加 `extra` 像素，可以是負的）以白色畫在黑底的
    /// 32 位元記憶體點陣圖上，取亮度當遮罩。沒有 Segoe UI 時由系統的字型對應挑一個無襯線的 TrueType 字型。
    /// 反鋸齒用 `ANTIALIASED_QUALITY`（灰階，不是 ClearType 的彩色邊）。任何一步失敗都回傳 `None`。
    pub fn render(text: &str, em: i32, extra: i32) -> Option<Mask> {
        if em <= 0 {
            return None;
        }
        let wide: Vec<u16> = text.encode_utf16().collect();
        let face: Vec<u16> = "Segoe UI".encode_utf16().chain(Some(0)).collect();
        // 畫布寬 3 em、高 2 em：「9+」也不會被切到；位置之後照實際的外框重新置中，這裡只要大致在中間。
        let (width, height) = (em * 3, em * 2);
        // SAFETY：DC、點陣圖與字型都在這個函式裡建立、選入、還原與刪除；點陣圖的記憶體在刪除前才讀，
        // 長度就是建立時的寬 × 高 × 4（32 位元、由上往下）。
        unsafe {
            let dc = CreateCompatibleDC(null_mut());
            if dc.is_null() {
                return None;
            }
            let mut info: BITMAPINFO = std::mem::zeroed();
            info.bmiHeader.biSize = std::mem::size_of::<BITMAPINFOHEADER>() as u32;
            info.bmiHeader.biWidth = width;
            info.bmiHeader.biHeight = -height;
            info.bmiHeader.biPlanes = 1;
            info.bmiHeader.biBitCount = 32;
            info.bmiHeader.biCompression = BI_RGB;
            let mut bits = null_mut();
            let bitmap = CreateDIBSection(dc, &info, DIB_RGB_COLORS, &mut bits, null_mut(), 0);
            let font = CreateFontW(
                -em,
                0,
                0,
                0,
                FW_BOLD as i32,
                0,
                0,
                0,
                DEFAULT_CHARSET as u32,
                OUT_TT_PRECIS as u32,
                CLIP_DEFAULT_PRECIS as u32,
                ANTIALIASED_QUALITY as u32,
                (DEFAULT_PITCH | FF_SWISS) as u32,
                face.as_ptr(),
            );
            let mut mask = None;
            if !bitmap.is_null() && !bits.is_null() && !font.is_null() {
                let old_bitmap = SelectObject(dc, bitmap);
                let old_font = SelectObject(dc, font);
                let pixels =
                    std::slice::from_raw_parts_mut(bits as *mut u8, (width * height * 4) as usize);
                pixels.fill(0);
                SetBkMode(dc, TRANSPARENT as i32);
                SetTextColor(dc, 0x00FF_FFFF);
                SetTextCharacterExtra(dc, extra);
                let mut rect = RECT {
                    left: 0,
                    top: 0,
                    right: width,
                    bottom: height,
                };
                let drawn = DrawTextW(
                    dc,
                    wide.as_ptr(),
                    wide.len() as i32,
                    &mut rect,
                    DT_SINGLELINE | DT_CENTER | DT_VCENTER | DT_NOPREFIX,
                );
                GdiFlush();
                if drawn != 0 {
                    mask = Some(Mask::from_bgra(width as u32, height as u32, pixels));
                }
                SelectObject(dc, old_font);
                SelectObject(dc, old_bitmap);
            }
            if !font.is_null() {
                DeleteObject(font);
            }
            if !bitmap.is_null() {
                DeleteObject(bitmap);
            }
            DeleteDC(dc);
            mask
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pixel(rgba: &[u8], width: u32, x: u32, y: u32) -> [u8; 4] {
        let i = ((y * width + x) * 4) as usize;
        [rgba[i], rgba[i + 1], rgba[i + 2], rgba[i + 3]]
    }

    /// 比紅底亮（混了白色）的像素：綠色的值比紅底的高。
    fn is_ink(p: [u8; 4]) -> bool {
        p[3] > 0 && p[1] > RED[1]
    }

    /// 一張 `w`×`h` 的遮罩，(x0, y0) 起 `iw`×`ih` 的方塊是 `value`。
    fn block(w: u32, h: u32, x0: u32, y0: u32, iw: u32, ih: u32, value: u8) -> Mask {
        let mut m = Mask::blank(w, h);
        for y in y0..y0 + ih {
            for x in x0..x0 + iw {
                m.data[(y * w + x) as usize] = value;
            }
        }
        m
    }

    #[test]
    fn size_follows_the_display_scale() {
        assert_eq!(overlay_size(1.0), 16);
        assert_eq!(overlay_size(1.25), 20);
        assert_eq!(overlay_size(1.5), 24);
        assert_eq!(overlay_size(1.75), 28);
        assert_eq!(overlay_size(2.0), 32);
        assert_eq!(overlay_size(2.5), 40);
        assert_eq!(overlay_size(3.0), 48);
        // 175% 以外的比例照比例四捨五入：1.1 → 17.6 → 18。
        assert_eq!(overlay_size(1.1), 18);
        // 讀不到或怪異的值：當成 100%。
        assert_eq!(overlay_size(0.0), 16);
        assert_eq!(overlay_size(f64::NAN), 16);
        assert_eq!(overlay_size(0.5), 16);
    }

    #[test]
    fn badge_shows_the_count_up_to_nine() {
        assert_eq!(badge_text(0), None);
        assert_eq!(badge_text(1).as_deref(), Some("1"));
        assert_eq!(badge_text(9).as_deref(), Some("9"));
        assert_eq!(badge_text(10).as_deref(), Some("9+"));
        assert_eq!(badge_text(250).as_deref(), Some("9+"));
    }

    #[test]
    fn reads_brightness_from_bgra() {
        let bgra = [0, 0, 0, 0, 255, 255, 255, 0, 10, 200, 30, 0, 9, 9, 9, 9];
        let m = Mask::from_bgra(2, 2, &bgra);
        assert_eq!(m.data, vec![0, 255, 200, 9]);
    }

    #[test]
    fn downsamples_to_smooth_gray() {
        // 8×4 的圖：左邊 4×4 全白、右邊 4×4 只有一半是白的 → 縮 4 倍是 255 與 128。
        let mut m = block(8, 4, 0, 0, 4, 4, 255);
        for y in 0..2 {
            for x in 4..8 {
                m.data[(y * 8 + x) as usize] = 255;
            }
        }
        let small = m.downsample(4);
        assert_eq!((small.width, small.height), (2, 1));
        assert_eq!(small.data, vec![255, 128]);
        // 除不盡時多出來的一格照算（外面當成黑的）。
        assert_eq!(block(5, 5, 0, 0, 5, 5, 255).downsample(4).width, 2);
    }

    #[test]
    fn finds_the_ink_bounds() {
        assert_eq!(Mask::blank(4, 4).ink_bounds(), None);
        assert_eq!(
            block(10, 12, 2, 7, 3, 4, 9).ink_bounds(),
            Some((2, 7, 5, 11))
        );
    }

    #[test]
    fn composes_the_mask_centered_on_a_red_disc() {
        for size in [16u32, 20, 24, 32] {
            // 字的墨在遮罩的右下角（像字型的行高底下留白）：疊上去之後還是在正中間。
            let side = size / 2;
            let mut mask = block(size * 3, size * 2, size * 2, size, side, side, 255);
            // 一圈半透明的邊（反鋸齒）。
            for x in size * 2..size * 2 + side {
                mask.data[((size - 1) * mask.width + x) as usize] = 128;
            }
            let rgba = compose(size, &mask);
            assert_eq!(rgba.len(), (size * size * 4) as usize);
            for (x, y) in [(0, 0), (size - 1, 0), (0, size - 1), (size - 1, size - 1)] {
                assert_eq!(pixel(&rgba, size, x, y)[3], 0, "{size} 的角落");
            }
            assert_eq!(pixel(&rgba, size, size / 2, 1), [0xD9, 0x2D, 0x3A, 0xFF]);
            assert_eq!(
                pixel(&rgba, size, size / 2, size / 2),
                [0xFF, 0xFF, 0xFF, 0xFF]
            );
            // 半透明的那一列是紅白之間的顏色（灰階保留下來，邊緣平滑）。
            let ink: Vec<(u32, u32)> = (0..size)
                .flat_map(|y| (0..size).map(move |x| (x, y)))
                .filter(|&(x, y)| is_ink(pixel(&rgba, size, x, y)))
                .collect();
            let top = ink.iter().map(|p| p.1).min().unwrap();
            let p = pixel(&rgba, size, size / 2, top);
            assert!(p[1] > RED[1] && p[1] < 0xFF, "{size}: {p:?}");
            // 上下左右留的空一樣多（差不到一個像素）。
            let bottom = size - 1 - ink.iter().map(|p| p.1).max().unwrap();
            let left = ink.iter().map(|p| p.0).min().unwrap();
            let right = size - 1 - ink.iter().map(|p| p.0).max().unwrap();
            assert!(top.abs_diff(bottom) <= 1, "{size}: {top} {bottom}");
            assert!(left.abs_diff(right) <= 1, "{size}: {left} {right}");
        }
        // 沒有字的遮罩：只有紅色圓。
        let empty = compose(16, &Mask::blank(4, 4));
        assert!(empty.chunks(4).all(|p| p[3] == 0 || p[..3] == RED));
    }

    #[test]
    fn checks_that_text_fits_inside_the_disc() {
        // 16 像素：離圓心 7 像素以內才算（留 1 個像素的邊）。
        assert!(fits(16, &block(30, 30, 3, 3, 8, 8, 255)));
        assert!(!fits(16, &block(30, 30, 3, 3, 12, 12, 255)));
        assert!(!fits(16, &block(30, 30, 0, 0, 30, 2, 255)));
        assert!(!fits(16, &Mask::blank(4, 4)));
    }

    #[test]
    fn shrinks_text_until_it_fits() {
        // 假的字型：畫出 em 見方的方塊。太大的先縮小，直到放進圓裡。
        let mut tried = Vec::new();
        let mask = fit_text(32, "9+", |_, em, tracking| {
            assert!(tracking < 0.0, "「9+」的字距收緊");
            tried.push(em);
            let side = em.round() as u32;
            Some(block(side + 4, side + 4, 2, 2, side, side, 255))
        })
        .unwrap();
        assert!(tried.len() > 1);
        assert!(tried.windows(2).all(|w| w[1] < w[0]));
        assert!(fits(32, &mask));
        // 一個數字比「9+」的字大。
        let mut first = 0.0;
        fit_text(32, "7", |_, em, tracking| {
            assert_eq!(tracking, 0.0);
            first = em;
            None
        });
        assert!(first > 32.0 * EM_TWO);
        // 畫不出來或畫不出墨：交給備用的字形。
        assert_eq!(fit_text(16, "1", |_, _, _| None), None);
        assert_eq!(fit_text(16, "1", |_, _, _| Some(Mask::blank(8, 8))), None);
    }

    #[test]
    fn draws_a_red_disc_with_white_digits() {
        // 0：沒有小圖（拿掉）。
        assert_eq!(badge_rgba(0, 16), None);
        for size in [16u32, 20, 24, 28, 32, 48] {
            let half = size as f32 / 2.0;
            for count in 1..=12 {
                let rgba = badge_rgba(count, size).unwrap();
                assert_eq!(rgba.len(), (size * size * 4) as usize);
                // 四個角是透明的（圓形），圓的邊上是紅的。
                for (x, y) in [(0, 0), (size - 1, 0), (0, size - 1), (size - 1, size - 1)] {
                    assert_eq!(pixel(&rgba, size, x, y)[3], 0, "{size}/{count} 的角落");
                }
                assert_eq!(pixel(&rgba, size, size / 2, 0)[..3], RED);
                assert_eq!(pixel(&rgba, size, 1, size / 2)[..3], RED);
                // 字都在圓裡、離邊至少留一點。
                let mut white = 0;
                for y in 0..size {
                    for x in 0..size {
                        if is_ink(pixel(&rgba, size, x, y)) {
                            white += 1;
                            let dx = x as f32 + 0.5 - half;
                            let dy = y as f32 + 0.5 - half;
                            let d = (dx * dx + dy * dy).sqrt();
                            assert!(d <= half - margin(size), "{size}/{count}: ({x}, {y})");
                        }
                    }
                }
                assert!(white >= 10, "{size}/{count} 有畫出數字");
            }
            // 每個數字畫出來都不一樣；9 和 10（9+）不一樣，10 以上都一樣。
            let all: Vec<Vec<u8>> = (1..=10).map(|n| badge_rgba(n, size).unwrap()).collect();
            for a in 0..all.len() {
                for b in a + 1..all.len() {
                    assert_ne!(all[a], all[b], "{size}: {} 和 {}", a + 1, b + 1);
                }
            }
            assert_eq!(badge_rgba(10, size), badge_rgba(99, size));
        }
    }

    #[test]
    fn adds_a_red_dot_to_the_tray_icon() {
        // 藍色的方形圖示：右上角多一個白邊的紅點，其他地方不變，大小不變。
        let blue = [0x20, 0x60, 0xC0, 0xFF];
        for size in [16u32, 32, 64] {
            let base: Vec<u8> = blue.repeat((size * size) as usize);
            let dotted = with_dot(&base, size, size);
            assert_eq!(dotted.len(), base.len());
            assert_ne!(dotted, base);
            let r = size as f32 * 0.25;
            let (cx, cy) = ((size as f32 - r) as u32, r as u32);
            assert_eq!(pixel(&dotted, size, cx, cy), [0xD9, 0x2D, 0x3A, 0xFF]);
            // 左半邊與下半邊都沒動。
            for y in 0..size {
                for x in 0..size {
                    if x < size * 3 / 8 || y > size * 5 / 8 {
                        assert_eq!(pixel(&dotted, size, x, y), blue, "{size}: ({x}, {y})");
                    }
                }
            }
            // 紅點夠大：全紅的像素（不算邊緣半透明的）至少佔圖示的百分之五。
            let red = dotted.chunks(4).filter(|p| p[..3] == RED).count();
            assert!(red as f32 >= (size * size) as f32 * 0.05, "{size}: {red}");
        }
        // 透明的圖示：紅點那裡變成不透明，其他地方還是透明。
        let clear = vec![0u8; 32 * 32 * 4];
        let dotted = with_dot(&clear, 32, 32);
        assert_eq!(pixel(&dotted, 32, 22, 10), [0xD9, 0x2D, 0x3A, 0xFF]);
        assert_eq!(pixel(&dotted, 32, 2, 30), [0, 0, 0, 0]);
        // 大小對不起來的資料：原樣回傳，不會出錯。
        assert_eq!(with_dot(&[1, 2, 3], 4, 4), vec![1, 2, 3]);
        assert_eq!(with_dot(&[], 0, 0), Vec::<u8>::new());
    }

    #[test]
    fn cleans_the_tooltip_summary() {
        assert_eq!(
            clean_summary(" 今天到期 2、已過期 1 "),
            "今天到期 2、已過期 1"
        );
        assert_eq!(clean_summary("甲\n乙\u{0}"), "甲乙");
        let long = "很".repeat(200);
        let cut = clean_summary(&long);
        assert_eq!(cut.chars().count(), 80);
        assert!(cut.ends_with('…'));
    }

    #[test]
    fn redraws_when_the_window_comes_back() {
        // 從系統匣打開、還原時：照視窗目前的比例補畫。
        assert_eq!(
            redraw_scale(&WindowEvent::Focused(true), || 1.25),
            Some(1.25)
        );
        assert_eq!(redraw_scale(&WindowEvent::Focused(false), || 1.0), None);
        assert_eq!(
            redraw_scale(
                &WindowEvent::Moved(tauri::PhysicalPosition::new(0, 0)),
                || 1.0
            ),
            None
        );
    }
}
