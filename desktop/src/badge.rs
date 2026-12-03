//! 沒看過的通知數：縮小或縮到系統匣時也看得到。
//!
//! - 工作列圖示上的數字（Windows）：疊在圖示右下角的小圖，1–9 顯示數字，超過顯示「9+」，0 就拿掉。
//! - 系統匣的圖示加一個紅點，提示文字與右鍵選單寫出有幾則（見 `tray::set_notices`）。
//!
//! 小圖都用程式畫（紅底圓形與點陣數字），不帶圖檔與字型。畫圖的函式是純函式；數字由前端在變動時送來
//! （`set_notice_badge`，和標題列鈴鐺上的數字同一個來源）。

use tauri::AppHandle;

/// 疊在工作列圖示上的小圖的邊長（像素）。Windows 會依螢幕的縮放比例縮小（100% 時是 16）。
pub const BADGE_SIZE: u32 = 32;

/// 紅底（和介面上的紅色一致）與白字。
const RED: [u8; 3] = [0xD9, 0x2D, 0x3A];
const WHITE: [u8; 3] = [0xFF, 0xFF, 0xFF];

/// 5×7 的點陣字：1–9 與「+」，每一列的 5 個位元由左到右。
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

/// 小圖上寫的字：0 沒有，1–9 是數字，超過是「9+」。
pub fn badge_text(count: u32) -> Option<String> {
    match count {
        0 => None,
        1..=9 => Some(count.to_string()),
        _ => Some("9+".into()),
    }
}

fn glyph(c: char) -> Option<&'static [u8; 7]> {
    match c {
        '1'..='9' => GLYPHS.get(c as usize - '1' as usize),
        '+' => GLYPHS.get(9),
        _ => None,
    }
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

/// 疊在工作列圖示上的小圖（`BADGE_SIZE` 見方的 RGBA）：紅底圓形與白色的數字；0 時沒有（把小圖拿掉）。
pub fn badge_rgba(count: u32) -> Option<Vec<u8>> {
    let text = badge_text(count)?;
    let size = BADGE_SIZE;
    let mut rgba = vec![0u8; (size * size * 4) as usize];
    let half = size as f32 / 2.0;
    disc(&mut rgba, size, size, half, half, half, RED);
    // 一個字放大 3 倍（15×21），兩個字（9+）放大 2 倍、中間空 2 個像素（22×14）：都在圓裡面。
    let glyphs: Vec<&[u8; 7]> = text.chars().filter_map(glyph).collect();
    let n = glyphs.len() as u32;
    let scale = if n == 1 { 3 } else { 2 };
    let gap = 2;
    let total = n * GLYPH_W * scale + (n - 1) * gap;
    let left = (size - total) / 2;
    let top = (size - GLYPH_H * scale) / 2;
    for (k, rows) in glyphs.iter().enumerate() {
        let x0 = left + k as u32 * (GLYPH_W * scale + gap);
        for (row, bits) in rows.iter().enumerate() {
            for col in 0..GLYPH_W {
                if bits & (1 << (GLYPH_W - 1 - col)) == 0 {
                    continue;
                }
                for dy in 0..scale {
                    for dx in 0..scale {
                        let x = x0 + col * scale + dx;
                        let y = top + row as u32 * scale + dy;
                        let i = ((y * size + x) * 4) as usize;
                        rgba[i..i + 4].copy_from_slice(&[WHITE[0], WHITE[1], WHITE[2], 0xFF]);
                    }
                }
            }
        }
    }
    Some(rgba)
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

/// 工作列圖示上的數字：只有 Windows 有（Tauri 的 `set_overlay_icon`），其他平台不做事。
fn set_overlay(app: &AppHandle, count: u32) {
    let icon =
        badge_rgba(count).map(|rgba| tauri::image::Image::new_owned(rgba, BADGE_SIZE, BADGE_SIZE));
    #[cfg(windows)]
    {
        use tauri::Manager;
        if let Some(window) = app.get_window("main") {
            let _ = window.set_overlay_icon(icon);
        }
    }
    #[cfg(not(windows))]
    let _ = (app, icon);
}

/// 沒看過的通知有幾則（前端在數字變動時呼叫）：更新工作列圖示上的數字與系統匣（紅點、提示文字、選單）。
/// 不歸在任何整合功能底下：Azure DevOps 關掉之後還要能把數字清掉。
#[tauri::command]
pub fn set_notice_badge(app: AppHandle, count: u32, summary: Option<String>) {
    let summary = clean_summary(summary.as_deref().unwrap_or(""));
    set_overlay(&app, count);
    crate::tray::set_notices(&app, count, &summary);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pixel(rgba: &[u8], width: u32, x: u32, y: u32) -> [u8; 4] {
        let i = ((y * width + x) * 4) as usize;
        [rgba[i], rgba[i + 1], rgba[i + 2], rgba[i + 3]]
    }

    fn white_pixels(rgba: &[u8]) -> usize {
        rgba.chunks(4)
            .filter(|p| p == &[0xFF, 0xFF, 0xFF, 0xFF])
            .count()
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
    fn draws_a_red_disc_with_white_digits() {
        // 0：沒有小圖（拿掉）。
        assert_eq!(badge_rgba(0), None);
        for count in 1..=12 {
            let rgba = badge_rgba(count).unwrap();
            assert_eq!(rgba.len(), (BADGE_SIZE * BADGE_SIZE * 4) as usize);
            // 四個角是透明的（圓形），圓的邊上是紅的，數字是白的。
            for (x, y) in [(0, 0), (31, 0), (0, 31), (31, 31)] {
                assert_eq!(pixel(&rgba, BADGE_SIZE, x, y)[3], 0, "{count} 的角落");
            }
            assert_eq!(pixel(&rgba, BADGE_SIZE, 16, 1), [0xD9, 0x2D, 0x3A, 0xFF]);
            assert_eq!(pixel(&rgba, BADGE_SIZE, 2, 16), [0xD9, 0x2D, 0x3A, 0xFF]);
            assert!(white_pixels(&rgba) > 40, "{count} 有畫出數字");
            // 只有紅、白（與邊緣半透明的紅）：沒有別的顏色。
            assert!(rgba
                .chunks(4)
                .all(|p| p[3] == 0 || p[..3] == RED || p[..3] == WHITE));
        }
        // 每個數字畫出來都不一樣；9 和 10（9+）不一樣，10 以上都一樣。
        let all: Vec<Vec<u8>> = (1..=10).map(|n| badge_rgba(n).unwrap()).collect();
        for a in 0..all.len() {
            for b in a + 1..all.len() {
                assert_ne!(all[a], all[b], "{} 和 {}", a + 1, b + 1);
            }
        }
        assert_eq!(badge_rgba(10), badge_rgba(99));
        // 「1」放大 3 倍：10 個點 × 9 個像素；「9+」放大 2 倍：（15 + 9）個點 × 4 個像素。
        assert_eq!(white_pixels(&badge_rgba(1).unwrap()), 10 * 9);
        assert_eq!(white_pixels(&badge_rgba(10).unwrap()), (15 + 9) * 4);
    }

    #[test]
    fn digits_stay_inside_the_disc() {
        // 白色的像素都在圓裡面（離圓心不超過半徑），不會畫到透明的地方。
        for count in 1..=10 {
            let rgba = badge_rgba(count).unwrap();
            for y in 0..BADGE_SIZE {
                for x in 0..BADGE_SIZE {
                    if pixel(&rgba, BADGE_SIZE, x, y) == [0xFF, 0xFF, 0xFF, 0xFF] {
                        let dx = x as f32 + 0.5 - 16.0;
                        let dy = y as f32 + 0.5 - 16.0;
                        assert!((dx * dx + dy * dy).sqrt() < 15.0, "{count}: ({x}, {y})");
                    }
                }
            }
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
}
