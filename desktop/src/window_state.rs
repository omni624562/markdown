//! 記住主視窗的大小、位置與是否最大化：關閉時存到設定資料夾的 `window.json`，下次開啟時照樣還原。
//! 第一次開啟（還沒有紀錄）照 tauri.conf.json 的設定：最大化。
//!
//! 存的是「一般大小」時的位置與大小（實體像素）與當時螢幕的縮放比例；最大化時關閉，下次開啟一樣最大化，
//! 按「還原」回到上次的一般大小。
//! 還原時那個位置的螢幕縮放比例和當時不同（筆電 200%、外接螢幕 100%，接上或拔掉後主螢幕換了）：
//! 大小照比例換算，看起來一樣大；比螢幕還大就縮到螢幕裡。
//! 上次的位置已經不在任何螢幕上（例如拔掉了外接螢幕）時不採用，改用預設的大小並置中。

use std::fs;
use std::path::PathBuf;

use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, PhysicalPosition, PhysicalSize, Window, WindowEvent};

/// 視窗至少要有這麼大一塊（標題列那一帶）落在某個螢幕裡，才算看得到、拖得動。
const VISIBLE_W: i32 = 120;
const VISIBLE_H: i32 = 40;
/// 比這個還小的紀錄不採用（寫壞的檔案、最小化時量到的大小）。
const MIN_W: u32 = 320;
const MIN_H: u32 = 240;

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Debug)]
pub struct WindowState {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub maximized: bool,
    /// 記下大小時視窗所在螢幕的縮放比例（1.0 是 100%）。舊版存的檔案沒有這一項（0：不知道，不換算）。
    #[serde(default)]
    pub scale: f64,
}

/// 螢幕的位置與大小（實體像素）與縮放比例。
#[derive(Clone, Copy, Debug)]
pub struct Screen {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub scale: f64,
}

/// 還原時實際要用的位置與大小（實體像素）。
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct Placement {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

impl WindowState {
    /// 這個位置在目前接著的螢幕上看得到（視窗最上面那一條和某個螢幕重疊夠大）。
    pub fn fits(&self, screens: &[Screen]) -> bool {
        if self.width < MIN_W || self.height < MIN_H {
            return false;
        }
        let (left, top) = (i64::from(self.x), i64::from(self.y));
        let right = left + i64::from(self.width);
        let bottom = top + i64::from(VISIBLE_H);
        screens.iter().any(|s| {
            let (sl, st) = (i64::from(s.x), i64::from(s.y));
            let (sr, sb) = (sl + i64::from(s.width), st + i64::from(s.height));
            right.min(sr) - left.max(sl) >= i64::from(VISIBLE_W)
                && bottom.min(sb) - top.max(st) >= i64::from(VISIBLE_H)
        })
    }
}

impl WindowState {
    /// 標題列那一條落在哪個螢幕（重疊最寬的那一個）。
    fn screen<'a>(&self, screens: &'a [Screen]) -> Option<&'a Screen> {
        let (left, right) = (i64::from(self.x), i64::from(self.x) + i64::from(self.width));
        let (top, bottom) = (i64::from(self.y), i64::from(self.y) + i64::from(VISIBLE_H));
        screens
            .iter()
            .filter_map(|s| {
                let (sl, st) = (i64::from(s.x), i64::from(s.y));
                let (sr, sb) = (sl + i64::from(s.width), st + i64::from(s.height));
                let w = right.min(sr) - left.max(sl);
                let h = bottom.min(sb) - top.max(st);
                (w >= i64::from(VISIBLE_W) && h >= i64::from(VISIBLE_H)).then_some((w, s))
            })
            .max_by_key(|(w, _)| *w)
            .map(|(_, s)| s)
    }

    /// 還原時要用的位置與大小；上次的位置已經不在任何螢幕上時是 `None`。
    ///
    /// - 那個螢幕的縮放比例和記下來的不同：大小照比例換算（200% 記的 2400×1600，到 100% 的螢幕是 1200×800）。
    /// - 比螢幕還大：縮到螢幕的大小。
    /// - 換算過或縮過的視窗整個移進螢幕裡；大小沒動的照原本的位置（使用者自己擺的，超出一點也照舊）。
    pub fn placement(&self, screens: &[Screen]) -> Option<Placement> {
        if !self.fits(screens) {
            return None;
        }
        let screen = self.screen(screens)?;
        let ratio = if self.scale > 0.0 && screen.scale > 0.0 {
            screen.scale / self.scale
        } else {
            1.0
        };
        let scaled = |v: u32| (f64::from(v) * ratio).round().max(1.0) as u32;
        let (wanted_w, wanted_h) = if (ratio - 1.0).abs() > 0.01 {
            (scaled(self.width), scaled(self.height))
        } else {
            (self.width, self.height)
        };
        let width = wanted_w.clamp(MIN_W.min(screen.width), screen.width);
        let height = wanted_h.clamp(MIN_H.min(screen.height), screen.height);
        if (width, height) == (self.width, self.height) {
            return Some(Placement {
                x: self.x,
                y: self.y,
                width,
                height,
            });
        }
        let inside = |pos: i32, size: u32, start: i32, len: u32| {
            let max = i64::from(start) + i64::from(len) - i64::from(size);
            i64::from(pos).clamp(i64::from(start), max.max(i64::from(start))) as i32
        };
        Some(Placement {
            x: inside(self.x, width, screen.x, screen.width),
            y: inside(self.y, height, screen.y, screen.height),
            width,
            height,
        })
    }
}

/// 執行期間記著的最新狀態（視窗移動、調整大小時更新；關閉時寫進檔案）。
#[derive(Default)]
pub struct Remembered(Mutex<Option<WindowState>>);

fn path(app: &AppHandle) -> Option<PathBuf> {
    app.path()
        .app_config_dir()
        .ok()
        .map(|d| d.join("window.json"))
}

/// 上次關閉時存的狀態；沒有紀錄或讀不了時是 `None`。
pub fn load(app: &AppHandle) -> Option<WindowState> {
    let text = fs::read_to_string(path(app)?).ok()?;
    serde_json::from_str(&text).ok()
}

/// 把記著的狀態寫進檔案（視窗關閉、程式結束時）。
pub fn save(app: &AppHandle) {
    let Some(state) = *app.state::<Remembered>().0.lock() else {
        return;
    };
    let Some(path) = path(app) else { return };
    let Ok(json) = serde_json::to_string(&state) else {
        return;
    };
    if let Some(dir) = path.parent() {
        let _ = fs::create_dir_all(dir);
    }
    let _ = crate::files::write_atomic(&path, json.as_bytes());
}

/// 視窗剛建立（還沒顯示）時套用上次的狀態。回傳是否要最大化（顯示之前由呼叫的人處理）。
pub fn restore(window: &Window, state: WindowState) -> bool {
    let screens: Vec<Screen> = window
        .available_monitors()
        .unwrap_or_default()
        .iter()
        .map(|m| Screen {
            x: m.position().x,
            y: m.position().y,
            width: m.size().width,
            height: m.size().height,
            scale: m.scale_factor(),
        })
        .collect();
    if let Some(p) = state.placement(&screens) {
        // 先移到那個螢幕再設大小：跨到縮放比例不同的螢幕時系統會自己把視窗放大縮小一次，
        // 大小要在那之後設才算數；位置再設一次，蓋掉系統調整時可能動到的位置。
        let _ = window.set_position(PhysicalPosition::new(p.x, p.y));
        let _ = window.set_size(PhysicalSize::new(p.width, p.height));
        let _ = window.set_position(PhysicalPosition::new(p.x, p.y));
        *window.state::<Remembered>().0.lock() = Some(WindowState {
            x: p.x,
            y: p.y,
            width: p.width,
            height: p.height,
            maximized: state.maximized,
            scale: window.scale_factor().unwrap_or(state.scale),
        });
    }
    state.maximized
}

/// 視窗移動、調整大小時記下來；關閉時存檔。`fullscreen_was_maximized` 是進入全螢幕（簡報）之前是不是最大化。
pub fn track(window: &Window, event: &WindowEvent, fullscreen_was_maximized: bool) {
    match event {
        WindowEvent::Moved(_) | WindowEvent::Resized(_) => {
            // 最小化時位置是螢幕外面的假座標，不記。
            if window.is_minimized().unwrap_or(false) {
                return;
            }
            let fullscreen = window.is_fullscreen().unwrap_or(false);
            let maximized = if fullscreen {
                fullscreen_was_maximized
            } else {
                window.is_maximized().unwrap_or(false)
            };
            let remembered = window.state::<Remembered>();
            let mut slot = remembered.0.lock();
            if fullscreen || maximized {
                // 一般大小留著上次的，只記「最大化」。還沒有任何紀錄時先不記（還原後才知道一般大小）。
                if let Some(s) = slot.as_mut() {
                    s.maximized = maximized;
                } else {
                    // 還沒有一般大小可以記（第一次開啟就是最大化）：只存「最大化」，大小留 0，
                    // 下次開啟時不採用這個大小（`fits` 不通過），還原後是設定檔的預設大小。
                    *slot = Some(WindowState {
                        x: 0,
                        y: 0,
                        width: 0,
                        height: 0,
                        maximized,
                        scale: 0.0,
                    });
                }
                return;
            }
            if let (Ok(p), Ok(sz)) = (window.outer_position(), window.inner_size()) {
                if sz.width >= MIN_W && sz.height >= MIN_H {
                    *slot = Some(WindowState {
                        x: p.x,
                        y: p.y,
                        width: sz.width,
                        height: sz.height,
                        maximized: false,
                        scale: window.scale_factor().unwrap_or(0.0),
                    });
                }
            }
        }
        WindowEvent::CloseRequested { .. } => save(window.app_handle()),
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const MAIN: Screen = Screen {
        x: 0,
        y: 0,
        width: 1920,
        height: 1080,
        scale: 1.0,
    };
    /// 接在左邊的第二個螢幕（座標是負的）。
    const LEFT: Screen = Screen {
        x: -1920,
        y: 0,
        width: 1920,
        height: 1080,
        scale: 1.0,
    };

    fn at(x: i32, y: i32) -> WindowState {
        WindowState {
            x,
            y,
            width: 1280,
            height: 820,
            maximized: false,
            scale: 1.0,
        }
    }

    #[test]
    fn a_window_on_screen_fits() {
        assert!(at(100, 80).fits(&[MAIN]));
        // 大部分超出右邊，但還有夠寬的一段標題列在螢幕裡。
        assert!(at(1700, 80).fits(&[MAIN]));
        assert!(at(-1500, 200).fits(&[MAIN, LEFT]));
    }

    #[test]
    fn a_window_off_every_screen_does_not_fit() {
        // 上次在左邊的螢幕，現在只剩主螢幕。
        assert!(!at(-1500, 200).fits(&[MAIN]));
        // 只剩一點點在螢幕裡、標題列在螢幕上方或下方外面。
        assert!(!at(1850, 80).fits(&[MAIN]));
        assert!(!at(100, -60).fits(&[MAIN]));
        assert!(!at(100, 1070).fits(&[MAIN]));
        assert!(!at(100, 80).fits(&[]));
    }

    #[test]
    fn tiny_or_broken_sizes_do_not_fit() {
        let mut s = at(100, 80);
        s.width = 100;
        assert!(!s.fits(&[MAIN]));
        let mut s = at(100, 80);
        s.height = 0;
        assert!(!s.fits(&[MAIN]));
    }

    #[test]
    fn state_round_trips_through_json() {
        let s = WindowState {
            x: -40,
            y: 12,
            width: 1400,
            height: 900,
            maximized: true,
            scale: 1.5,
        };
        let json = serde_json::to_string(&s).unwrap();
        assert_eq!(serde_json::from_str::<WindowState>(&json).unwrap(), s);
        assert!(serde_json::from_str::<WindowState>("{\"x\":1}").is_err());
        // 舊版存的檔案沒有縮放比例：照樣讀得進來，當成不知道（不換算）。
        let old = "{\"x\":10,\"y\":20,\"width\":1400,\"height\":900,\"maximized\":false}";
        let old: WindowState = serde_json::from_str(old).unwrap();
        assert_eq!(old.scale, 0.0);
        assert_eq!(
            old.placement(&[MAIN]),
            Some(Placement {
                x: 10,
                y: 20,
                width: 1400,
                height: 900
            })
        );
    }

    /// 4K 的筆電螢幕（200%）。
    const HIDPI: Screen = Screen {
        x: 0,
        y: 0,
        width: 3840,
        height: 2160,
        scale: 2.0,
    };

    fn saved(x: i32, y: i32, width: u32, height: u32, scale: f64) -> WindowState {
        WindowState {
            x,
            y,
            width,
            height,
            maximized: false,
            scale,
        }
    }

    fn place(x: i32, y: i32, width: u32, height: u32) -> Option<Placement> {
        Some(Placement {
            x,
            y,
            width,
            height,
        })
    }

    #[test]
    fn same_scale_restores_exactly() {
        assert_eq!(at(100, 80).placement(&[MAIN]), place(100, 80, 1280, 820));
        // 超出右邊一些（使用者自己擺的）：照舊，不硬拉回來。
        assert_eq!(at(1700, 80).placement(&[MAIN]), place(1700, 80, 1280, 820));
        assert_eq!(at(-1500, 200).placement(&[MAIN]), None);
    }

    #[test]
    fn a_different_scale_keeps_the_apparent_size() {
        // 在 200% 的螢幕記的 2400×1600，現在那個位置是 100% 的螢幕：看起來一樣大是 1200×800。
        assert_eq!(
            saved(200, 100, 2400, 1600, 2.0).placement(&[MAIN]),
            place(200, 100, 1200, 800)
        );
        // 反過來：100% 記的 1200×800，到 200% 的螢幕是 2400×1600，不會變成很小一個。
        assert_eq!(
            saved(200, 100, 1200, 800, 1.0).placement(&[HIDPI]),
            place(200, 100, 2400, 1600)
        );
        // 150% → 100%。
        assert_eq!(
            saved(0, 0, 1800, 1200, 1.5).placement(&[MAIN]),
            place(0, 0, 1200, 800)
        );
    }

    #[test]
    fn never_larger_than_the_screen_and_moved_inside() {
        // 舊版在 4K 螢幕存的大小（不知道比例），現在是 1920×1080：縮到螢幕裡。
        assert_eq!(
            saved(300, 200, 3000, 1800, 0.0).placement(&[MAIN]),
            place(0, 0, 1920, 1080)
        );
        // 換算後變大、放不下原本的位置：整個移進螢幕。
        assert_eq!(
            saved(1500, 600, 1200, 800, 1.0).placement(&[HIDPI]),
            place(1440, 560, 2400, 1600)
        );
        // 換算後變很小：至少是最小的大小。
        assert_eq!(
            saved(100, 100, 400, 300, 2.0).placement(&[MAIN]),
            place(100, 100, 320, 240)
        );
        // 在左邊的螢幕（座標是負的）也一樣留在那個螢幕裡。
        assert_eq!(
            saved(-1900, 50, 3000, 2400, 2.0).placement(&[MAIN, LEFT]),
            place(-1900, 0, 1500, 1080)
        );
    }

    #[test]
    fn picks_the_screen_under_the_title_bar() {
        // 橫跨兩個螢幕：標題列在哪邊比較多就算哪一個（照那個螢幕的比例換算）。
        let right = Screen {
            x: 3840,
            y: 0,
            width: 1920,
            height: 1080,
            scale: 1.0,
        };
        let s = saved(3000, 100, 1600, 1000, 2.0);
        // 3000..4600：左邊的螢幕佔 840，右邊佔 760 → 左邊（200%，不換算）。
        assert_eq!(s.placement(&[HIDPI, right]), place(3000, 100, 1600, 1000));
        let s = saved(3400, 100, 1600, 1000, 2.0);
        // 3400..5000：左邊 440，右邊 1160 → 右邊（100%）：800×500，移進右邊的螢幕。
        assert_eq!(s.placement(&[HIDPI, right]), place(3840, 100, 800, 500));
    }
}
