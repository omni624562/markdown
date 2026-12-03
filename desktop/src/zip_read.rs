//! ZIP 壓縮檔的讀取：只讀檔尾的目錄列出內容，要看哪個檔案才解哪一個。
//!
//! 壓縮檔是別人給的，一律當成不可信的資料：
//!
//! - **路徑**（[`safe_parts`]）：項目名稱拆成一段一段，每一段都換成 Windows 也能用的安全檔名
//!   （控制字元、`:`、`<>"|?*` 換成 `_`，結尾的點與空白去掉，CON、NUL、COM1 這類保留名稱前面加 `_`）；
//!   開頭的 `/`、`\\主機\共用`、`C:` 都只會變成普通的資料夾名稱；有 `..` 的整個項目不收。
//!   符號連結的項目也不收（不會照著建立連結）。
//! - **大小**（[`extract`]）：不相信目錄裡寫的大小，邊解邊算，超過上限就停；解出來的量比壓縮的資料
//!   大太多倍（壓縮炸彈）也停。寫到檔案的（[`extract_to_file`]）停下來時把寫到一半的檔案刪掉。
//! - **數量**：目錄最多 [`MAX_ENTRIES`] 個項目，目錄本身最大 [`MAX_DIRECTORY_BYTES`]。
//! - **全部解壓縮**（[`extract_all`]）：只寫進指定的資料夾（每個檔案寫之前都解析實際位置再確認一次），
//!   不覆蓋已經有的檔案，總共最多 [`MAX_TOTAL_BYTES`]。
//! - 有密碼的壓縮檔不支援（[`ZipError::Encrypted`]）；只支援「不壓縮」與 Deflate 兩種壓縮方式。
//!
//! 檔名沒有標成 UTF-8 時（Windows 內建的壓縮常用 Big5）照 UTF-8、Big5、GB18030、Shift_JIS 的順序試，
//! 都不是時逐位元組轉成字元（不會失敗），見 [`decode_name`]。

use std::fs::{self, File, OpenOptions};
use std::io::{self, BufReader, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};

/// 一個壓縮檔最多幾個項目。
pub const MAX_ENTRIES: usize = 20_000;
/// 單一檔案解開後最大多大。
pub const MAX_FILE_BYTES: u64 = 200 * 1024 * 1024;
/// 「全部解壓縮」總共最多寫多少。
pub const MAX_TOTAL_BYTES: u64 = 1024 * 1024 * 1024;
/// 目錄（檔尾列出所有項目的那一段）最大多大。
const MAX_DIRECTORY_BYTES: u64 = 32 * 1024 * 1024;
/// 解出來的量超過壓縮資料的幾倍就當成壓縮炸彈（一般的文件、紀錄檔是幾倍到幾十倍）。
const MAX_RATIO: u64 = 200;
/// 解出來不到這麼多的不看倍數（小檔案倍數再高也佔不了多少空間）。
const RATIO_FROM: u64 = 8 * 1024 * 1024;
/// 路徑最多幾層。
const MAX_SEGMENTS: usize = 40;
/// 一次讀多少。
const CHUNK: usize = 64 * 1024;

const EOCD: [u8; 4] = [0x50, 0x4b, 0x05, 0x06];
const EOCD64: [u8; 4] = [0x50, 0x4b, 0x06, 0x06];
const LOCATOR64: [u8; 4] = [0x50, 0x4b, 0x06, 0x07];
const CENTRAL: [u8; 4] = [0x50, 0x4b, 0x01, 0x02];
const LOCAL: [u8; 4] = [0x50, 0x4b, 0x03, 0x04];

/// 讀不了、解不了的原因。
#[derive(Debug, PartialEq)]
pub enum ZipError {
    /// 不是 ZIP（找不到檔尾的目錄）。
    NotZip,
    /// 內容損壞（目錄或資料對不起來、檢查碼不符）。
    Broken,
    /// 有密碼。
    Encrypted,
    /// 項目太多（或目錄太大）。
    TooManyEntries,
    /// 這個檔案解開後超過上限（位元組）。
    TooBig(u64),
    /// 解出來的量比壓縮的資料大太多倍。
    Bomb,
    /// 「全部解壓縮」的總量超過上限（位元組）。
    TotalTooBig(u64),
    /// 用了不支援的壓縮方式或格式（分割成好幾個檔案的壓縮檔…）。
    Unsupported,
    /// 已取消。
    Cancelled,
    /// 讀寫檔案失敗（已經是給使用者看的訊息）。
    Io(String),
}

fn megabytes(bytes: u64) -> u64 {
    bytes / (1024 * 1024)
}

impl ZipError {
    /// 給使用者看的說明。
    pub fn text(&self) -> String {
        match self {
            Self::NotZip => tr!("這個檔案不是 ZIP 壓縮檔，或已經損壞"),
            Self::Broken => tr!("壓縮檔的內容損壞，讀不出來"),
            Self::Encrypted => tr!("這個壓縮檔有密碼，oMarker 不能直接看"),
            Self::TooManyEntries => tr!(
                "壓縮檔裡的項目太多（超過 {n} 個），oMarker 不直接列出",
                n = MAX_ENTRIES
            ),
            Self::TooBig(limit) => tr!(
                "解開後超過 {mb} MB，oMarker 不直接解開",
                mb = megabytes(*limit)
            ),
            Self::Bomb => tr!("解開後比壓縮的資料大太多倍（可能是壓縮炸彈），已經停下來"),
            Self::TotalTooBig(limit) => {
                tr!("解開後總共超過 {mb} MB，已經停下來", mb = megabytes(*limit))
            }
            Self::Unsupported => tr!("用了 oMarker 不支援的壓縮方式"),
            Self::Cancelled => tr!("已取消"),
            Self::Io(message) => message.clone(),
        }
    }
}

fn io_error(e: &io::Error, what: &str) -> ZipError {
    ZipError::Io(crate::io::describe(e, what))
}

fn read_failed(e: &io::Error) -> ZipError {
    io_error(e, &tr!("無法讀取壓縮檔"))
}

/// 壓縮檔裡的一個項目（路徑已經換成安全的寫法）。
#[derive(Debug, Clone, PartialEq)]
pub struct Entry {
    /// 路徑的每一段（至少一段）；可以直接接在資料夾後面。
    pub parts: Vec<String>,
    pub is_dir: bool,
    /// 目錄裡寫的解開後大小：只用來顯示，解的時候不相信它。
    pub size: u64,
    /// 修改時間（從 1970 年起的毫秒；壓縮檔裡記的是當地時間）。
    pub modified: Option<u64>,
    compressed: u64,
    offset: u64,
    method: u16,
    crc: u32,
}

impl Entry {
    /// 檔名（路徑的最後一段）。
    pub fn name(&self) -> &str {
        self.parts.last().map(String::as_str).unwrap_or_default()
    }

    /// 用 `/` 接起來的路徑。
    pub fn path(&self) -> String {
        self.parts.join("/")
    }
}

/// 讀出來的目錄。
#[derive(Debug, Default)]
pub struct Archive {
    /// 可以列出、可以解開的項目（順序和壓縮檔裡一樣；前端用第幾個來指定）。
    pub entries: Vec<Entry>,
    /// 沒有收的項目數：路徑不安全（有 `..`、太多層）或是符號連結。
    pub skipped: usize,
}

fn le16(b: &[u8], at: usize) -> Option<u16> {
    Some(u16::from_le_bytes(b.get(at..at + 2)?.try_into().ok()?))
}

fn le32(b: &[u8], at: usize) -> Option<u32> {
    Some(u32::from_le_bytes(b.get(at..at + 4)?.try_into().ok()?))
}

fn le64(b: &[u8], at: usize) -> Option<u64> {
    Some(u64::from_le_bytes(b.get(at..at + 8)?.try_into().ok()?))
}

/// 檔名的位元組轉成文字。`utf8`：項目標了「檔名是 UTF-8」。
/// 沒標的照 UTF-8（macOS 壓的常沒標）、Big5、GB18030、Shift_JIS 的順序試，第一個解得乾淨的就用；
/// 都不行時逐位元組轉成字元（Windows-1252），不會失敗、也不會有替代字元。
pub fn decode_name(raw: &[u8], utf8: bool) -> String {
    if utf8 {
        return String::from_utf8_lossy(raw).into_owned();
    }
    if let Ok(s) = std::str::from_utf8(raw) {
        return s.to_string();
    }
    for encoding in [
        encoding_rs::BIG5,
        encoding_rs::GB18030,
        encoding_rs::SHIFT_JIS,
    ] {
        if let Some(s) = encoding.decode_without_bom_handling_and_without_replacement(raw) {
            return s.into_owned();
        }
    }
    encoding_rs::WINDOWS_1252
        .decode_without_bom_handling(raw)
        .0
        .into_owned()
}

/// 路徑的一段換成安全的檔名：不能用的字元換成 `_`、去掉結尾的點與空白、保留名稱前面加 `_`、太長時截短。
fn safe_segment(segment: &str) -> String {
    let mut name = crate::ado::safe_file_name(segment);
    // `safe_file_name` 沒看到的保留名稱：`con .txt`（主檔名結尾有空白）、CONIN$、COM¹ 這類上標數字。
    let stem: String = name
        .split('.')
        .next()
        .unwrap_or_default()
        .trim_end_matches(' ')
        .to_lowercase();
    let superscript = stem.chars().count() == 4
        && (stem.starts_with("com") || stem.starts_with("lpt"))
        && stem.ends_with(['¹', '²', '³']);
    if crate::lexical::is_device_name(&name) || superscript {
        name.insert(0, '_');
    }
    name
}

/// 項目名稱拆成安全的路徑：`/` 與 `\` 都當分隔符號，空的段與 `.` 去掉（開頭的 `/`、`\\主機` 因此只是普通的
/// 資料夾名稱），每一段換成安全的檔名（[`safe_segment`]）。有 `..`（含 `.. `、`...` 這類 Windows 會當成
/// 上一層的寫法）、太多層或什麼都不剩時回傳 `None`：這個項目不收。
pub fn safe_parts(name: &str) -> Option<Vec<String>> {
    let mut parts = Vec::new();
    for segment in name.split(['/', '\\']) {
        let trimmed = segment.trim();
        if trimmed.is_empty() || trimmed == "." {
            continue;
        }
        // 只有點和空白的一段：Windows 去掉結尾的點與空白後就是 `..` 或空的。
        if trimmed.chars().all(|c| c == '.' || c == ' ') {
            return None;
        }
        parts.push(safe_segment(trimmed));
        if parts.len() > MAX_SEGMENTS {
            return None;
        }
    }
    (!parts.is_empty()).then_some(parts)
}

/// 壓縮檔裡記的日期時間（MS-DOS 格式，當地時間）換成從 1970 年起的毫秒；不合理的日期回傳 `None`。
fn dos_time(date: u16, time: u16) -> Option<u64> {
    use chrono::TimeZone;
    let day = chrono::NaiveDate::from_ymd_opt(
        1980 + i32::from(date >> 9),
        u32::from((date >> 5) & 0x0f),
        u32::from(date & 0x1f),
    )?;
    let at = day.and_hms_opt(
        u32::from(time >> 11),
        u32::from((time >> 5) & 0x3f),
        u32::from(time & 0x1f) * 2,
    )?;
    let local = chrono::Local.from_local_datetime(&at).earliest()?;
    u64::try_from(local.timestamp_millis()).ok()
}

/// 額外欄位裡的一項（`id`）。
fn extra_field(extra: &[u8], id: u16) -> Option<&[u8]> {
    let mut at = 0;
    while at + 4 <= extra.len() {
        let len = usize::from(le16(extra, at + 2)?);
        let body = extra.get(at + 4..at + 4 + len)?;
        if le16(extra, at)? == id {
            return Some(body);
        }
        at += 4 + len;
    }
    None
}

fn crc32(bytes: &[u8]) -> u32 {
    let mut crc = flate2::Crc::new();
    crc.update(bytes);
    crc.sum()
}

/// 目錄裡的一筆：回傳這一筆佔多少位元組，以及項目（不收的是 `None`）。
fn central_entry(cd: &[u8], p: usize) -> Result<(usize, Option<Entry>), ZipError> {
    let field = |v: Option<u32>| v.ok_or(ZipError::Broken);
    let short = |at: usize| le16(cd, p + at).ok_or(ZipError::Broken);
    let flags = short(8)?;
    let method = short(10)?;
    let (time, date) = (short(12)?, short(14)?);
    let crc = field(le32(cd, p + 16))?;
    let mut compressed = u64::from(field(le32(cd, p + 20))?);
    let mut size = u64::from(field(le32(cd, p + 24))?);
    let (name_len, extra_len, comment_len) = (
        usize::from(short(28)?),
        usize::from(short(30)?),
        usize::from(short(32)?),
    );
    let attributes = field(le32(cd, p + 38))?;
    let mut offset = u64::from(field(le32(cd, p + 42))?);
    let name_at = p + 46;
    let raw = cd
        .get(name_at..name_at + name_len)
        .ok_or(ZipError::Broken)?;
    let extra = cd
        .get(name_at + name_len..name_at + name_len + extra_len)
        .ok_or(ZipError::Broken)?;
    let used = 46 + name_len + extra_len + comment_len;
    if cd.len() < p + used {
        return Err(ZipError::Broken);
    }
    // ZIP64：32 位元放不下的值在額外欄位裡，依序是解開後大小、壓縮後大小、位置。
    if let Some(wide) = extra_field(extra, 0x0001) {
        let mut at = 0;
        for value in [&mut size, &mut compressed, &mut offset] {
            if *value == 0xffff_ffff {
                *value = le64(wide, at).ok_or(ZipError::Broken)?;
                at += 8;
            }
        }
    }
    // 有密碼（一般的加密或加強的加密）：整個壓縮檔都不支援。
    if flags & 0x0041 != 0 {
        return Err(ZipError::Encrypted);
    }
    // Info-ZIP 的 Unicode 檔名（原本的檔名是 Big5 之類時另外附的 UTF-8）：檢查碼要對得上原本的檔名。
    let unicode = extra_field(extra, 0x7075).and_then(|u| {
        let ok = u.first() == Some(&1) && le32(u, 1) == Some(crc32(raw));
        ok.then(|| std::str::from_utf8(&u[5..]).ok()).flatten()
    });
    let name = match unicode {
        Some(name) => name.to_string(),
        None => decode_name(raw, flags & 0x0800 != 0),
    };
    // Unix 的檔案類型在外部屬性的高 16 位元：符號連結不收。
    let symlink = (attributes >> 16) & 0o170_000 == 0o120_000;
    let is_dir = name.ends_with(['/', '\\']) || (attributes & 0x10 != 0 && size == 0);
    let entry = match safe_parts(&name) {
        Some(parts) if !symlink => Some(Entry {
            parts,
            is_dir,
            size,
            modified: dos_time(date, time),
            compressed,
            offset,
            method,
            crc,
        }),
        _ => None,
    };
    Ok((used, entry))
}

impl Archive {
    /// 讀檔尾的目錄。項目太多、有密碼、格式不對時回傳錯誤；不安全的項目略過並記數。
    pub fn read<R: Read + Seek>(r: &mut R) -> Result<Archive, ZipError> {
        let len = r.seek(SeekFrom::End(0)).map_err(|e| read_failed(&e))?;
        if len < 22 {
            return Err(ZipError::NotZip);
        }
        // 檔尾：「目錄結尾」記錄（22 位元組＋最多 65535 位元組的註解），前面可能有 ZIP64 的定位記錄（20 位元組）。
        let tail_len = len.min(22 + 0xffff + 20);
        let mut tail = vec![0u8; tail_len as usize];
        r.seek(SeekFrom::Start(len - tail_len))
            .and_then(|_| r.read_exact(&mut tail))
            .map_err(|e| read_failed(&e))?;
        let at = (0..=tail.len() - 22)
            .rev()
            .find(|&i| {
                tail[i..i + 4] == EOCD
                    && le16(&tail, i + 20).is_some_and(|c| i + 22 + usize::from(c) <= tail.len())
            })
            .ok_or(ZipError::NotZip)?;
        let disk = le16(&tail, at + 4).unwrap_or(0);
        let mut count = u64::from(le16(&tail, at + 10).unwrap_or(0));
        let mut cd_size = u64::from(le32(&tail, at + 12).unwrap_or(0));
        let mut cd_offset = u64::from(le32(&tail, at + 16).unwrap_or(0));
        if count == 0xffff || cd_size == 0xffff_ffff || cd_offset == 0xffff_ffff {
            if at >= 20 && tail[at - 20..at - 16] == LOCATOR64 {
                let wide_at = le64(&tail, at - 12).ok_or(ZipError::Broken)?;
                let mut wide = [0u8; 56];
                r.seek(SeekFrom::Start(wide_at))
                    .and_then(|_| r.read_exact(&mut wide))
                    .map_err(|_| ZipError::Broken)?;
                if wide[..4] != EOCD64 {
                    return Err(ZipError::Broken);
                }
                count = le64(&wide, 32).ok_or(ZipError::Broken)?;
                cd_size = le64(&wide, 40).ok_or(ZipError::Broken)?;
                cd_offset = le64(&wide, 48).ok_or(ZipError::Broken)?;
            }
        } else if disk != 0 {
            // 分割成好幾個檔案的壓縮檔。
            return Err(ZipError::Unsupported);
        }
        if count > MAX_ENTRIES as u64 || cd_size > MAX_DIRECTORY_BYTES {
            return Err(ZipError::TooManyEntries);
        }
        if cd_offset.checked_add(cd_size).is_none_or(|end| end > len) {
            return Err(ZipError::Broken);
        }
        let mut cd = vec![0u8; cd_size as usize];
        r.seek(SeekFrom::Start(cd_offset))
            .and_then(|_| r.read_exact(&mut cd))
            .map_err(|e| read_failed(&e))?;
        let mut archive = Archive::default();
        let (mut p, mut seen) = (0usize, 0u64);
        // 不相信檔尾寫的項目數：照目錄實際的內容一筆一筆讀。
        while cd.get(p..p + 4) == Some(&CENTRAL[..]) {
            seen += 1;
            if seen > MAX_ENTRIES as u64 {
                return Err(ZipError::TooManyEntries);
            }
            let (used, entry) = central_entry(&cd, p)?;
            match entry {
                Some(e) => archive.entries.push(e),
                None => archive.skipped += 1,
            }
            p += used;
        }
        // 目錄讀到一半就不是目錄了，或比檔尾寫的少：損壞。
        if seen < count || p != cd.len() {
            return Err(ZipError::Broken);
        }
        Ok(archive)
    }
}

/// 解壓縮的上限（測試時用小一點的）。
#[derive(Debug, Clone, Copy)]
pub struct Limits {
    /// 單一檔案解開後最大多大。
    pub file: u64,
    /// 全部解壓縮總共最多寫多少。
    pub total: u64,
    /// 解出來的量超過壓縮資料的幾倍就停。
    pub ratio: u64,
    /// 解出來不到這麼多的不看倍數。
    pub ratio_from: u64,
}

impl Default for Limits {
    fn default() -> Self {
        Limits {
            file: MAX_FILE_BYTES,
            total: MAX_TOTAL_BYTES,
            ratio: MAX_RATIO,
            ratio_from: RATIO_FROM,
        }
    }
}

impl Limits {
    /// 單一檔案的上限換成 `file`（例如文字檔只讀 2 MB）。
    pub fn up_to(file: u64) -> Self {
        Limits {
            file,
            ..Limits::default()
        }
    }
}

/// 把一個項目解到 `out`，回傳解出多少位元組。邊解邊算：超過 `limits.file`、倍數異常、被取消都馬上停；
/// 解完後檢查碼要對得上。
pub fn extract<R: Read + Seek, W: Write>(
    r: &mut R,
    entry: &Entry,
    out: &mut W,
    limits: &Limits,
    cancel: &AtomicBool,
) -> Result<u64, ZipError> {
    if entry.is_dir {
        return Err(ZipError::Broken);
    }
    let mut head = [0u8; 30];
    r.seek(SeekFrom::Start(entry.offset))
        .and_then(|_| r.read_exact(&mut head))
        .map_err(|_| ZipError::Broken)?;
    if head[..4] != LOCAL {
        return Err(ZipError::Broken);
    }
    // 檔案前面的那份標頭也標了有密碼：一樣不解。
    if le16(&head, 6).unwrap_or(0) & 0x0041 != 0 {
        return Err(ZipError::Encrypted);
    }
    let skip = i64::from(le16(&head, 26).unwrap_or(0)) + i64::from(le16(&head, 28).unwrap_or(0));
    r.seek(SeekFrom::Current(skip))
        .map_err(|_| ZipError::Broken)?;
    // 壓縮的資料最多就讀目錄寫的這麼多：解出來的量再和它比倍數。
    let data = BufReader::new(r.by_ref().take(entry.compressed));
    let mut reader: Box<dyn Read + '_> = match entry.method {
        0 => Box::new(data),
        8 => Box::new(flate2::bufread::DeflateDecoder::new(data)),
        _ => return Err(ZipError::Unsupported),
    };
    let mut crc = flate2::Crc::new();
    let mut buf = vec![0u8; CHUNK];
    let mut done = 0u64;
    loop {
        if cancel.load(Ordering::Relaxed) {
            return Err(ZipError::Cancelled);
        }
        let n = match reader.read(&mut buf) {
            Ok(0) => break,
            Ok(n) => n,
            Err(e) if e.kind() == io::ErrorKind::Interrupted => continue,
            Err(_) => return Err(ZipError::Broken),
        };
        done += n as u64;
        if done > limits.file {
            return Err(ZipError::TooBig(limits.file));
        }
        if done > limits.ratio_from && done / limits.ratio.max(1) > entry.compressed {
            return Err(ZipError::Bomb);
        }
        crc.update(&buf[..n]);
        out.write_all(&buf[..n])
            .map_err(|e| io_error(&e, &tr!("無法寫入檔案")))?;
    }
    if crc.sum() != entry.crc {
        return Err(ZipError::Broken);
    }
    Ok(done)
}

/// 把一個項目解進記憶體（文字檔、圖片；`limits.file` 要設小）。
pub fn extract_bytes<R: Read + Seek>(
    r: &mut R,
    entry: &Entry,
    limits: &Limits,
) -> Result<Vec<u8>, ZipError> {
    let mut out = Vec::new();
    extract(r, entry, &mut out, limits, &AtomicBool::new(false))?;
    Ok(out)
}

/// 把一個項目解到新檔案 `dest`（已經有同名的檔案時失敗，不覆蓋）；沒解完（太大、損壞、取消…）時刪掉寫到一半的檔案。
pub fn extract_to_file<R: Read + Seek>(
    r: &mut R,
    entry: &Entry,
    dest: &Path,
    limits: &Limits,
    cancel: &AtomicBool,
) -> Result<u64, ZipError> {
    let mut out = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(dest)
        .map_err(|e| io_error(&e, &tr!("無法寫入檔案")))?;
    let result = extract(r, entry, &mut out, limits, cancel).and_then(|n| {
        out.flush()
            .map(|_| n)
            .map_err(|e| io_error(&e, &tr!("無法寫入檔案")))
    });
    drop(out);
    if result.is_err() {
        let _ = fs::remove_file(dest);
    }
    result
}

/// 「全部解壓縮」的結果。
#[derive(Debug, Default)]
pub struct Extracted {
    /// 解出幾個檔案。
    pub files: usize,
    /// 總共寫了多少位元組。
    pub bytes: u64,
    /// 沒解出來的檔案（路徑與原因；只記前面幾個）與總數。
    pub failed: Vec<(String, String)>,
    pub failed_count: usize,
    /// 中途停下來的原因（總量超過上限、被取消）；停下來之後的檔案都沒有解。
    pub stopped: Option<ZipError>,
}

/// 記下幾個沒解出來的檔案給使用者看。
const MAX_FAILED_SHOWN: usize = 5;

/// 同名的檔案已經在了（壓縮檔裡有重複的名稱，或只差大小寫）：換成「名稱 (2).副檔名」。
fn numbered(dest: &Path, n: usize) -> PathBuf {
    let stem = dest.file_stem().unwrap_or_default().to_string_lossy();
    let name = match dest.extension() {
        Some(ext) => format!("{stem} ({n}).{}", ext.to_string_lossy()),
        None => format!("{stem} ({n})"),
    };
    dest.with_file_name(name)
}

/// `dir` 的實際位置（解析符號連結之後）還在 `root` 裡。
fn inside(root: &Path, dir: &Path) -> bool {
    dunce::canonicalize(dir).is_ok_and(|real| real.starts_with(root))
}

/// 把所有項目解到 `root`（要是剛建立、空的資料夾）。每個檔案寫之前都確認所在資料夾的實際位置還在 `root` 裡；
/// 不覆蓋已經有的檔案。單一檔案太大、損壞時刪掉那個檔案、記下來，繼續解其他的；總量超過 `limits.total`
/// 或被取消時整個停下來。`wrote` 在每個檔案解好之後呼叫（給它標上「從網際網路下載」）。
pub fn extract_all<R: Read + Seek>(
    r: &mut R,
    archive: &Archive,
    root: &Path,
    limits: &Limits,
    cancel: &AtomicBool,
    mut wrote: impl FnMut(&Path),
) -> Result<Extracted, ZipError> {
    let root =
        dunce::canonicalize(root).map_err(|e| io_error(&e, &tr!("無法讀取解壓縮的資料夾")))?;
    let mut out = Extracted::default();
    let fail = |out: &mut Extracted, entry: &Entry, reason: String| {
        out.failed_count += 1;
        if out.failed.len() < MAX_FAILED_SHOWN {
            out.failed.push((entry.path(), reason));
        }
    };
    for entry in &archive.entries {
        if cancel.load(Ordering::Relaxed) {
            out.stopped = Some(ZipError::Cancelled);
            break;
        }
        let (dir_parts, file) = if entry.is_dir {
            (&entry.parts[..], None)
        } else {
            match entry.parts.split_last() {
                Some((name, dirs)) => (dirs, Some(name)),
                None => continue,
            }
        };
        let dir = dir_parts.iter().fold(root.clone(), |d, p| d.join(p));
        // 建好資料夾之後再看一次實際位置：萬一中間有一層是連到別處的連結，就不寫。
        if fs::create_dir_all(&dir).is_err() || !inside(&root, &dir) {
            fail(&mut out, entry, tr!("無法建立資料夾"));
            continue;
        }
        let Some(name) = file else { continue };
        let left = limits.total.saturating_sub(out.bytes);
        let limit = Limits {
            file: limits.file.min(left),
            ..*limits
        };
        let mut result = Err(ZipError::Broken);
        let mut dest = dir.join(name);
        for n in 2..100 {
            // 解析過的資料夾＋安全的檔名：位置一定在 `root` 裡。只建立新檔案，不覆蓋。
            match OpenOptions::new().write(true).create_new(true).open(&dest) {
                Err(e) if e.kind() == io::ErrorKind::AlreadyExists => {
                    dest = numbered(&dir.join(name), n);
                }
                Err(e) => {
                    result = Err(io_error(&e, &tr!("無法寫入檔案")));
                    break;
                }
                Ok(mut f) => {
                    result = extract(r, entry, &mut f, &limit, cancel).and_then(|n| {
                        f.flush()
                            .map(|_| n)
                            .map_err(|e| io_error(&e, &tr!("無法寫入檔案")))
                    });
                    drop(f);
                    if result.is_err() {
                        let _ = fs::remove_file(&dest);
                    }
                    break;
                }
            }
        }
        match result {
            Ok(n) => {
                out.files += 1;
                out.bytes += n;
                wrote(&dest);
            }
            Err(ZipError::Cancelled) => {
                out.stopped = Some(ZipError::Cancelled);
                break;
            }
            // 剩下的額度不夠這個檔案：總量到上限了，整個停下來。
            Err(ZipError::TooBig(_)) if limit.file < limits.file => {
                out.stopped = Some(ZipError::TotalTooBig(limits.total));
                break;
            }
            Err(e) => fail(&mut out, entry, e.text()),
        }
    }
    Ok(out)
}

/// 從檔案讀目錄。
pub fn open(path: &Path) -> Result<(File, Archive), ZipError> {
    let mut file = File::open(path).map_err(|e| read_failed(&e))?;
    let archive = Archive::read(&mut file)?;
    Ok((file, archive))
}

/// 測試用：用程式產生 ZIP（可以指定原始的檔名位元組、旗標、屬性，以及故意寫錯的大小）。
#[cfg(test)]
pub(crate) mod testzip {
    use std::io::Write;

    #[derive(Clone)]
    pub struct Item {
        pub name: Vec<u8>,
        pub data: Vec<u8>,
        pub deflate: bool,
        pub flags: u16,
        /// 外部屬性（高 16 位元是 Unix 的檔案類型與權限）。
        pub attributes: u32,
        /// 目錄裡寫的解開後大小（None 是照實寫）。
        pub claimed: Option<u32>,
        /// 目錄裡寫的壓縮方式（None 是照實寫）。
        pub method: Option<u16>,
        /// 額外欄位。
        pub extra: Vec<u8>,
    }

    pub fn file(name: &str, data: &[u8]) -> Item {
        raw(name.as_bytes(), data).utf8()
    }

    pub fn raw(name: &[u8], data: &[u8]) -> Item {
        Item {
            name: name.to_vec(),
            data: data.to_vec(),
            deflate: true,
            flags: 0,
            attributes: 0,
            claimed: None,
            method: None,
            extra: vec![],
        }
    }

    pub fn dir(name: &str) -> Item {
        file(&format!("{name}/"), b"").stored()
    }

    impl Item {
        pub fn utf8(mut self) -> Self {
            self.flags |= 0x0800;
            self
        }
        pub fn stored(mut self) -> Self {
            self.deflate = false;
            self
        }
        pub fn encrypted(mut self) -> Self {
            self.flags |= 1;
            self
        }
        pub fn symlink(mut self) -> Self {
            self.attributes = 0o120_777 << 16;
            self
        }
        pub fn claiming(mut self, size: u32) -> Self {
            self.claimed = Some(size);
            self
        }
        pub fn method(mut self, method: u16) -> Self {
            self.method = Some(method);
            self
        }
        pub fn extra(mut self, extra: Vec<u8>) -> Self {
            self.extra = extra;
            self
        }
    }

    pub fn build(items: &[Item]) -> Vec<u8> {
        let mut out = Vec::new();
        let mut central = Vec::new();
        for item in items {
            let packed = if item.deflate {
                let mut enc =
                    flate2::write::DeflateEncoder::new(Vec::new(), flate2::Compression::default());
                enc.write_all(&item.data).unwrap();
                enc.finish().unwrap()
            } else {
                item.data.clone()
            };
            let method = item.method.unwrap_or(if item.deflate { 8 } else { 0 });
            let crc = super::crc32(&item.data);
            let size = item.claimed.unwrap_or(item.data.len() as u32);
            let offset = out.len() as u32;
            // 2020-03-04 05:06:08（當地時間）。
            let (time, date): (u16, u16) = ((5 << 11) | (6 << 5) | 4, (40 << 9) | (3 << 5) | 4);
            let mut head = Vec::new();
            head.extend_from_slice(&20u16.to_le_bytes());
            head.extend_from_slice(&item.flags.to_le_bytes());
            head.extend_from_slice(&method.to_le_bytes());
            head.extend_from_slice(&time.to_le_bytes());
            head.extend_from_slice(&date.to_le_bytes());
            head.extend_from_slice(&crc.to_le_bytes());
            head.extend_from_slice(&(packed.len() as u32).to_le_bytes());
            head.extend_from_slice(&size.to_le_bytes());
            head.extend_from_slice(&(item.name.len() as u16).to_le_bytes());
            out.extend_from_slice(&super::LOCAL);
            out.extend_from_slice(&head);
            out.extend_from_slice(&0u16.to_le_bytes());
            out.extend_from_slice(&item.name);
            out.extend_from_slice(&packed);
            central.extend_from_slice(&super::CENTRAL);
            // 製作的系統：Unix（3）。
            central.extend_from_slice(&((3u16 << 8) | 20).to_le_bytes());
            central.extend_from_slice(&head);
            central.extend_from_slice(&(item.extra.len() as u16).to_le_bytes());
            central.extend_from_slice(&0u16.to_le_bytes());
            central.extend_from_slice(&0u16.to_le_bytes());
            central.extend_from_slice(&0u16.to_le_bytes());
            central.extend_from_slice(&item.attributes.to_le_bytes());
            central.extend_from_slice(&offset.to_le_bytes());
            central.extend_from_slice(&item.name);
            central.extend_from_slice(&item.extra);
        }
        let cd_offset = out.len() as u32;
        out.extend_from_slice(&central);
        out.extend_from_slice(&super::EOCD);
        out.extend_from_slice(&[0; 4]);
        // 項目數寫不下 16 位元時寫 0xffff（不附 ZIP64 記錄；讀的時候照目錄實際的內容數）。
        let count = items.len().min(0xffff) as u16;
        out.extend_from_slice(&count.to_le_bytes());
        out.extend_from_slice(&count.to_le_bytes());
        out.extend_from_slice(&(central.len() as u32).to_le_bytes());
        out.extend_from_slice(&cd_offset.to_le_bytes());
        out.extend_from_slice(&0u16.to_le_bytes());
        out
    }
}

#[cfg(test)]
mod tests {
    use super::testzip::{build, dir as folder, file, raw};
    use super::*;
    use std::io::Cursor;

    fn read(bytes: &[u8]) -> Result<Archive, ZipError> {
        Archive::read(&mut Cursor::new(bytes))
    }

    fn paths(a: &Archive) -> Vec<String> {
        a.entries.iter().map(Entry::path).collect()
    }

    fn bytes_of(zip: &[u8], a: &Archive, path: &str) -> Result<Vec<u8>, ZipError> {
        let entry = a.entries.iter().find(|e| e.path() == path).expect(path);
        extract_bytes(&mut Cursor::new(zip), entry, &Limits::default())
    }

    /// 測試用的資料夾（每個測試一個）。
    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("md-zip-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    /// 資料夾底下所有的檔案（相對路徑，用 `/` 分隔，排序過）。
    fn tree(root: &Path) -> Vec<String> {
        fn walk(dir: &Path, root: &Path, out: &mut Vec<String>) {
            for e in fs::read_dir(dir).unwrap().map(Result::unwrap) {
                let path = e.path();
                if e.file_type().unwrap().is_dir() {
                    walk(&path, root, out);
                } else {
                    let rel = path.strip_prefix(root).unwrap();
                    out.push(rel.to_string_lossy().replace('\\', "/"));
                }
            }
        }
        let mut out = Vec::new();
        walk(root, root, &mut out);
        out.sort();
        out
    }

    #[test]
    fn lists_files_folders_and_chinese_names() {
        let zip = build(&[
            folder("截圖"),
            file("截圖/登入畫面.png", b"png"),
            file("測試報告.docx", &[7u8; 5000]),
            file("說明.txt", "測試環境的帳號請洽王小明。".as_bytes()).stored(),
        ]);
        let a = read(&zip).unwrap();
        assert_eq!(
            paths(&a),
            ["截圖", "截圖/登入畫面.png", "測試報告.docx", "說明.txt"]
        );
        assert!(a.entries[0].is_dir && !a.entries[1].is_dir);
        assert_eq!(a.entries[2].size, 5000);
        assert_eq!(a.entries[1].name(), "登入畫面.png");
        assert_eq!(a.skipped, 0);
        // 修改時間：壓縮檔裡記的當地時間。
        use chrono::TimeZone;
        let at = chrono::Local
            .with_ymd_and_hms(2020, 3, 4, 5, 6, 8)
            .earliest()
            .unwrap()
            .timestamp_millis() as u64;
        assert_eq!(a.entries[2].modified, Some(at));
        // 解出單一檔案：壓縮過的、沒壓縮的都可以。
        assert_eq!(bytes_of(&zip, &a, "測試報告.docx").unwrap(), [7u8; 5000]);
        assert_eq!(
            String::from_utf8(bytes_of(&zip, &a, "說明.txt").unwrap()).unwrap(),
            "測試環境的帳號請洽王小明。"
        );
        // 空的壓縮檔。
        let empty = read(&build(&[])).unwrap();
        assert!(empty.entries.is_empty() && empty.skipped == 0);
    }

    #[test]
    fn decodes_names_that_are_not_marked_utf8() {
        let big5 = |s: &str| encoding_rs::BIG5.encode(s).0.into_owned();
        let gbk = |s: &str| encoding_rs::GB18030.encode(s).0.into_owned();
        let sjis = |s: &str| encoding_rs::SHIFT_JIS.encode(s).0.into_owned();
        // Windows 內建的壓縮：Big5，沒有標 UTF-8。
        assert_eq!(
            decode_name(&big5("壓測報告/規格書.pdf"), false),
            "壓測報告/規格書.pdf"
        );
        // macOS 壓的：UTF-8 但沒標。
        assert_eq!(
            decode_name("測試報告.zip".as_bytes(), false),
            "測試報告.zip"
        );
        assert_eq!(decode_name(b"README.md", false), "README.md");
        // 標了 UTF-8 卻有壞位元組：換成替代字元，不會失敗。
        assert_eq!(decode_name(b"a\xff.txt", true), "a\u{fffd}.txt");
        // 不是 Big5 的其他編碼：有解得乾淨的就用。
        assert_eq!(decode_name(&sjis("テスト.txt"), false).chars().count(), 7);
        assert!(!decode_name(&gbk("测试报告.txt"), false).contains('\u{fffd}'));
        // 什麼編碼都不是：逐位元組轉成字元，不會失敗、沒有替代字元、長度不變。
        let odd = decode_name(b"\xff\xfe\x80\x81.bin", false);
        assert!(!odd.contains('\u{fffd}') && odd.ends_with(".bin"));
        assert_eq!(odd.chars().count(), 8);

        let zip = build(&[
            raw(&big5("壓測報告/"), b"").stored(),
            raw(&big5("壓測報告/第一輪結果.txt"), b"ok"),
            // Info-ZIP 的 Unicode 檔名欄位：檢查碼對得上原本的檔名時用它。
            raw(b"report-???.txt", b"x").extra({
                let name = "報告-王小明.txt".as_bytes();
                let mut body = vec![1u8];
                body.extend_from_slice(&crc32(b"report-???.txt").to_le_bytes());
                body.extend_from_slice(name);
                let mut extra = 0x7075u16.to_le_bytes().to_vec();
                extra.extend_from_slice(&(body.len() as u16).to_le_bytes());
                extra.extend_from_slice(&body);
                extra
            }),
        ]);
        let a = read(&zip).unwrap();
        assert_eq!(
            paths(&a),
            ["壓測報告", "壓測報告/第一輪結果.txt", "報告-王小明.txt"]
        );
        assert!(a.entries[0].is_dir);
        assert_eq!(
            bytes_of(&zip, &a, "壓測報告/第一輪結果.txt").unwrap(),
            b"ok"
        );
    }

    #[test]
    fn unsafe_paths_are_renamed_or_dropped() {
        let ok = |name: &str| safe_parts(name).map(|p| p.join("/"));
        // 一般的路徑；反斜線也是分隔符號。
        assert_eq!(ok("報告/截圖/a.png").as_deref(), Some("報告/截圖/a.png"));
        assert_eq!(ok(r"報告\截圖/a.png").as_deref(), Some("報告/截圖/a.png"));
        assert_eq!(ok("./報告//a.png").as_deref(), Some("報告/a.png"));
        // 上一層：整個項目不收（含 Windows 會當成 `..` 的寫法）。
        for bad in [
            "../機密.txt",
            "報告/../../機密.txt",
            r"..\..\Windows\win.ini",
            r"報告\..\..\a.txt",
            "報告/.. /a.txt",
            "報告/. ./a.txt",
            "報告/.../a.txt",
            "..",
            "",
            "/",
            r"\\",
            ". ",
        ] {
            assert_eq!(ok(bad), None, "{bad:?}");
        }
        // 絕對路徑、磁碟機代號、UNC、裝置路徑：只會變成普通的相對路徑。
        assert_eq!(ok("/etc/passwd").as_deref(), Some("etc/passwd"));
        assert_eq!(
            ok(r"C:\Users\me\啟動\a.bat").as_deref(),
            Some("C_/Users/me/啟動/a.bat")
        );
        assert_eq!(ok("C:a.txt").as_deref(), Some("C_a.txt"));
        assert_eq!(ok(r"\\tfs\共用\a.txt").as_deref(), Some("tfs/共用/a.txt"));
        assert_eq!(ok(r"\\?\C:\a.txt").as_deref(), Some("_/C_/a.txt"));
        assert_eq!(ok("//tfs/共用/a.txt").as_deref(), Some("tfs/共用/a.txt"));
        // NUL、控制字元、替代資料流、萬用字元：換成 `_`。
        assert_eq!(ok("a\0.txt").as_deref(), Some("a_.txt"));
        assert_eq!(ok("報告.pdf\0.exe").as_deref(), Some("報告.pdf_.exe"));
        assert_eq!(ok("a.txt:隱藏.exe").as_deref(), Some("a.txt_隱藏.exe"));
        assert_eq!(ok("a\n*?.txt").as_deref(), Some("a___.txt"));
        // Windows 的保留名稱：前面加 `_`（不分大小寫、有沒有副檔名都算）。
        for (name, safe) in [
            ("CON", "_CON"),
            ("nul.txt", "_nul.txt"),
            ("報告/COM1", "報告/_COM1"),
            ("lpt9.log", "_lpt9.log"),
            ("aux", "_aux"),
            ("PRN.pdf", "_PRN.pdf"),
            ("con .txt", "_con .txt"),
            ("CONIN$", "_CONIN$"),
            ("COM¹.txt", "_COM¹.txt"),
        ] {
            assert_eq!(ok(name).as_deref(), Some(safe), "{name}");
        }
        assert_eq!(ok("console.txt").as_deref(), Some("console.txt"));
        // 結尾的點與空白去掉（Windows 會去掉：`a.exe.` 其實是 `a.exe`）。
        assert_eq!(ok("報告. /a.txt. ").as_deref(), Some("報告/a.txt"));
        // 太多層不收；很長的檔名截短但留著副檔名。
        assert_eq!(ok(&"a/".repeat(MAX_SEGMENTS + 1)), None);
        let long = ok(&format!("{}.pdf", "長".repeat(300))).unwrap();
        assert!(long.chars().count() <= 150 && long.ends_with(".pdf"));
    }

    #[test]
    fn escaping_entries_never_write_outside_the_folder() {
        let dir = scratch("slip");
        let (root, outside) = (dir.join("解到這裡"), dir.join("外面.txt"));
        fs::create_dir_all(&root).unwrap();
        let zip = build(&[
            file("../外面.txt", b"x"),
            file("報告/../../外面.txt", b"x"),
            raw(r"..\..\外面.txt".as_bytes(), b"x"),
            file(&format!("{}", outside.display()), b"abs"),
            file(r"C:\Users\me\a.txt", b"drive"),
            file(r"\\tfs\共用\b.txt", b"unc"),
            file("a\0b.txt", b"nul"),
            file("NUL", b"device"),
            file("報告/正常.txt", b"ok"),
        ]);
        let a = read(&zip).unwrap();
        assert_eq!(a.skipped, 3, "有 `..` 的三個不收");
        let out = extract_all(
            &mut Cursor::new(&zip),
            &a,
            &root,
            &Limits::default(),
            &AtomicBool::new(false),
            |_| {},
        )
        .unwrap();
        assert_eq!(out.files, 6);
        assert_eq!(out.failed_count, 0);
        assert!(!outside.exists(), "沒有寫到資料夾外面");
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 1, "外面只有那個資料夾");
        let files = tree(&root);
        assert!(files.contains(&"報告/正常.txt".to_string()));
        assert!(files.contains(&"C_/Users/me/a.txt".to_string()));
        assert!(files.contains(&"tfs/共用/b.txt".to_string()));
        assert!(files.contains(&"a_b.txt".to_string()));
        assert!(files.contains(&"_NUL".to_string()));
        // 絕對路徑變成資料夾裡的相對路徑。
        assert!(files
            .iter()
            .any(|f| f.ends_with("外面.txt") && f.contains('/')));
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn symlink_entries_are_not_followed_or_created() {
        let dir = scratch("link");
        let root = dir.join("解到這裡");
        fs::create_dir_all(&root).unwrap();
        fs::create_dir_all(dir.join("外面")).unwrap();
        // 先放一個指到外面的連結，再放一個要寫進那個「資料夾」的檔案。
        let zip = build(&[
            file("捷徑", "../外面".as_bytes()).symlink(),
            file("捷徑/a.txt", b"x"),
            file("正常.txt", b"ok"),
        ]);
        let a = read(&zip).unwrap();
        assert_eq!(a.skipped, 1, "符號連結的項目不收");
        assert_eq!(paths(&a), ["捷徑/a.txt", "正常.txt"]);
        let out = extract_all(
            &mut Cursor::new(&zip),
            &a,
            &root,
            &Limits::default(),
            &AtomicBool::new(false),
            |_| {},
        )
        .unwrap();
        assert_eq!(out.files, 2);
        // 「捷徑」是一般的資料夾，不是連結；外面沒有多出檔案。
        assert!(fs::symlink_metadata(root.join("捷徑")).unwrap().is_dir());
        assert_eq!(fs::read_dir(dir.join("外面")).unwrap().count(), 0);

        // 目的資料夾裡本來就有連到外面的連結（不是壓縮檔建的）：解析實際位置後發現不在裡面，不寫。
        #[cfg(unix)]
        {
            let root2 = dir.join("第二次");
            fs::create_dir_all(&root2).unwrap();
            std::os::unix::fs::symlink(dir.join("外面"), root2.join("捷徑")).unwrap();
            let out = extract_all(
                &mut Cursor::new(&zip),
                &a,
                &root2,
                &Limits::default(),
                &AtomicBool::new(false),
                |_| {},
            )
            .unwrap();
            assert_eq!((out.files, out.failed_count), (1, 1));
            assert_eq!(out.failed[0].0, "捷徑/a.txt");
            assert_eq!(fs::read_dir(dir.join("外面")).unwrap().count(), 0);
        }
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn stops_at_the_size_limit_and_removes_the_partial_file() {
        let dir = scratch("limit");
        // 目錄裡謊稱只有 10 位元組，實際上是 300 KB。
        let zip = build(&[file("大檔.log", &vec![b'a'; 300_000]).claiming(10)]);
        let a = read(&zip).unwrap();
        assert_eq!(a.entries[0].size, 10);
        let small = Limits {
            file: 100_000,
            ..Limits::default()
        };
        let dest = dir.join("大檔.log");
        let cancel = AtomicBool::new(false);
        let result = extract_to_file(
            &mut Cursor::new(&zip),
            &a.entries[0],
            &dest,
            &small,
            &cancel,
        );
        assert_eq!(result, Err(ZipError::TooBig(100_000)));
        assert!(!dest.exists(), "寫到一半的檔案要刪掉");
        assert_eq!(
            extract_bytes(&mut Cursor::new(&zip), &a.entries[0], &small),
            Err(ZipError::TooBig(100_000))
        );
        // 上限夠大就解得出來（目錄寫錯的大小不影響）。
        assert_eq!(
            extract_to_file(
                &mut Cursor::new(&zip),
                &a.entries[0],
                &dest,
                &Limits::default(),
                &cancel
            ),
            Ok(300_000)
        );
        // 已經有同名的檔案：不覆蓋。
        assert!(matches!(
            extract_to_file(
                &mut Cursor::new(&zip),
                &a.entries[0],
                &dest,
                &Limits::default(),
                &cancel
            ),
            Err(ZipError::Io(_))
        ));
        assert_eq!(fs::metadata(&dest).unwrap().len(), 300_000);
        // 取消：馬上停，檔案刪掉。
        let other = dir.join("取消.log");
        assert_eq!(
            extract_to_file(
                &mut Cursor::new(&zip),
                &a.entries[0],
                &other,
                &Limits::default(),
                &AtomicBool::new(true)
            ),
            Err(ZipError::Cancelled)
        );
        assert!(!other.exists());
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn stops_compression_bombs_by_ratio() {
        // 2 MB 的零壓縮後只有兩千多位元組（約一千倍）。
        let zip = build(&[file("零.bin", &vec![0u8; 2 * 1024 * 1024])]);
        assert!(zip.len() < 10_000);
        let a = read(&zip).unwrap();
        let strict = Limits {
            ratio: 200,
            ratio_from: 64 * 1024,
            ..Limits::default()
        };
        assert_eq!(
            extract_bytes(&mut Cursor::new(&zip), &a.entries[0], &strict),
            Err(ZipError::Bomb)
        );
        // 預設的規則：小檔案（不到 8 MB）不看倍數。
        assert_eq!(
            extract_bytes(&mut Cursor::new(&zip), &a.entries[0], &Limits::default())
                .unwrap()
                .len(),
            2 * 1024 * 1024
        );
        // 一般的文字壓縮幾十倍：不會被擋。
        let text: String = (0..20_000u32)
            .map(|i| {
                format!(
                    "2026-01-02 03:{:02}:05 INFO 第 {} 筆 {:08x}\n",
                    i % 60,
                    i,
                    i.wrapping_mul(2_654_435_761)
                )
            })
            .collect();
        let zip = build(&[file("系統.log", text.as_bytes())]);
        let a = read(&zip).unwrap();
        assert!(extract_bytes(&mut Cursor::new(&zip), &a.entries[0], &strict).is_ok());
    }

    #[test]
    fn rejects_too_many_entries() {
        let items: Vec<_> = (0..=MAX_ENTRIES)
            .map(|i| file(&format!("{i}.txt"), b"").stored())
            .collect();
        assert_eq!(read(&build(&items)).unwrap_err(), ZipError::TooManyEntries);
        // 剛好到上限可以。
        let a = read(&build(&items[..MAX_ENTRIES])).unwrap();
        assert_eq!(a.entries.len(), MAX_ENTRIES);
        // 檔尾謊稱只有 1 個、目錄裡其實超過上限：照實際的數，一樣擋。
        let mut lying = build(&items);
        let at = lying.len() - 22;
        lying[at + 8..at + 12].copy_from_slice(&[1, 0, 1, 0]);
        assert_eq!(read(&lying).unwrap_err(), ZipError::TooManyEntries);
    }

    #[test]
    fn password_protected_archives_are_refused() {
        let zip = build(&[
            file("公開.txt", b"ok"),
            file("機密.txt", b"secret").encrypted(),
        ]);
        assert_eq!(read(&zip).unwrap_err(), ZipError::Encrypted);
        assert_eq!(
            ZipError::Encrypted.text(),
            "這個壓縮檔有密碼，oMarker 不能直接看"
        );
    }

    #[test]
    fn broken_archives_explain_instead_of_panicking() {
        // 不是 ZIP。
        assert_eq!(read(b"").unwrap_err(), ZipError::NotZip);
        assert_eq!(read(b"%PDF-1.7 not a zip").unwrap_err(), ZipError::NotZip);
        assert_eq!(read(&[0u8; 5000]).unwrap_err(), ZipError::NotZip);
        let good = build(&[
            file("a.txt", &[1u8; 3000]),
            file("b.txt", "內容".as_bytes()),
        ]);
        // 截掉後半（下載到一半）：找不到目錄。
        assert_eq!(read(&good[..good.len() / 2]).unwrap_err(), ZipError::NotZip);
        // 目錄的位置指到檔案外面。
        let mut bad = good.clone();
        let at = bad.len() - 22;
        bad[at + 16..at + 20].copy_from_slice(&u32::MAX.to_le_bytes()[..]);
        assert!(read(&bad).is_err());
        // 目錄的內容被改壞。
        let mut bad = good.clone();
        let cd = u32::from_le_bytes(good[at + 16..at + 20].try_into().unwrap()) as usize;
        bad[cd] = 0;
        assert_eq!(read(&bad).unwrap_err(), ZipError::Broken);
        // 資料被改壞：解的時候發現（解不開或檢查碼不符）。
        let a = read(&good).unwrap();
        let mut bad = good.clone();
        for b in &mut bad[40..60] {
            *b ^= 0x5a;
        }
        assert_eq!(bytes_of(&bad, &a, "a.txt").unwrap_err(), ZipError::Broken);
        // 檔案前面的標頭不見了。
        let mut bad = good.clone();
        bad[0] = 0;
        assert_eq!(bytes_of(&bad, &a, "a.txt").unwrap_err(), ZipError::Broken);
        // 隨便改每一個位元組都不會當掉。
        for i in (0..good.len()).step_by(7) {
            let mut fuzz = good.clone();
            fuzz[i] ^= 0xff;
            if let Ok(a) = read(&fuzz) {
                for e in a.entries.iter().filter(|e| !e.is_dir) {
                    let _ = extract_bytes(&mut Cursor::new(&fuzz), e, &Limits::default());
                }
            }
        }
        // 不支援的壓縮方式（例如 LZMA）：說明，不亂解。
        let zip = build(&[file("a.txt", b"x").method(14)]);
        let a = read(&zip).unwrap();
        assert_eq!(
            bytes_of(&zip, &a, "a.txt").unwrap_err(),
            ZipError::Unsupported
        );
    }

    #[test]
    fn extracts_everything_into_the_folder() {
        let dir = scratch("all");
        let root = dir.join("測試報告");
        fs::create_dir_all(&root).unwrap();
        let zip = build(&[
            folder("空的資料夾"),
            file("報告/第一輪.txt", b"one"),
            file("報告/第二輪.txt", b"two"),
            // 同一個名稱出現兩次：第二個改名，不覆蓋。
            file("報告/第一輪.txt", b"again"),
            file("說明.md", "# 說明".as_bytes()),
        ]);
        let a = read(&zip).unwrap();
        let mut marked = Vec::new();
        let out = extract_all(
            &mut Cursor::new(&zip),
            &a,
            &root,
            &Limits::default(),
            &AtomicBool::new(false),
            |p| marked.push(p.to_path_buf()),
        )
        .unwrap();
        assert_eq!(
            (out.files, out.bytes, out.failed_count),
            (4, 3 + 3 + 5 + 8, 0)
        );
        assert!(out.stopped.is_none());
        assert_eq!(marked.len(), 4, "每個解出來的檔案都通知一次");
        assert_eq!(
            tree(&root),
            [
                "報告/第一輪 (2).txt",
                "報告/第一輪.txt",
                "報告/第二輪.txt",
                "說明.md"
            ]
        );
        assert_eq!(fs::read(root.join("報告/第一輪.txt")).unwrap(), b"one");
        assert_eq!(
            fs::read(root.join("報告/第一輪 (2).txt")).unwrap(),
            b"again"
        );
        assert!(root.join("空的資料夾").is_dir());
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn extracting_everything_stops_at_the_total_limit() {
        let dir = scratch("total");
        let root = dir.join("解到這裡");
        fs::create_dir_all(&root).unwrap();
        let block = vec![b'x'; 40_000];
        let zip = build(&[
            file("1.bin", &block).stored(),
            file("太大.bin", &vec![b'y'; 70_000]).stored(),
            file("2.bin", &block).stored(),
            file("3.bin", &block).stored(),
            file("4.bin", &block).stored(),
        ]);
        let a = read(&zip).unwrap();
        let limits = Limits {
            file: 50_000,
            total: 100_000,
            ..Limits::default()
        };
        let out = extract_all(
            &mut Cursor::new(&zip),
            &a,
            &root,
            &limits,
            &AtomicBool::new(false),
            |_| {},
        )
        .unwrap();
        // 單一檔案太大：跳過那一個、繼續；總量到上限：整個停下來，寫到一半的刪掉。
        assert_eq!(out.files, 2);
        assert_eq!(out.bytes, 80_000);
        assert_eq!(out.failed_count, 1);
        assert_eq!(out.failed[0].0, "太大.bin");
        assert_eq!(out.stopped, Some(ZipError::TotalTooBig(100_000)));
        assert_eq!(tree(&root), ["1.bin", "2.bin"]);
        // 取消：不再解下一個。
        let root2 = dir.join("取消");
        fs::create_dir_all(&root2).unwrap();
        let out = extract_all(
            &mut Cursor::new(&zip),
            &a,
            &root2,
            &limits,
            &AtomicBool::new(true),
            |_| {},
        )
        .unwrap();
        assert_eq!(out.stopped, Some(ZipError::Cancelled));
        assert!(tree(&root2).is_empty());
        fs::remove_dir_all(&dir).unwrap();
    }
}
