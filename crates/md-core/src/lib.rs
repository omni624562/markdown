//! 文件渲染核心：Markdown、純文字與 JSON 轉成 HTML，並擷取大綱與字數統計。
//!
//! 這個 crate 不依賴任何平台 API，同時供 WebAssembly 前端與 CLI 使用。
//! 原始 HTML 一律不輸出（只有成對、不帶屬性的 `<u>`、`<mark>`、`<sup>`、`<sub>`、`<ins>` 與 `<br>`
//! 會換成對應的格式），危險的 URL（如 `javascript:`）也會被過濾，因此渲染結果可以直接放進頁面。

mod html;
mod json;
mod markdown;
mod raw_html;
mod spacing;
mod stats;
mod table;

/// 匯出 Word 等需要直接走訪語法樹的地方用（和渲染同一個版本的 comrak）。
pub use comrak;
use html::escape_html;
pub use json::format_json;
pub use markdown::{details_text, html_tables_to_markdown, image_urls, with_document};
pub use spacing::{add_spacing, spacing_positions};
pub use stats::{count_text, Stats};
pub use table::{format_all_tables, format_table};

/// 文件類型。
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
#[cfg_attr(feature = "serde", derive(serde::Serialize, serde::Deserialize))]
#[cfg_attr(feature = "serde", serde(rename_all = "lowercase"))]
pub enum DocKind {
    #[default]
    Markdown,
    Text,
    Json,
}

impl DocKind {
    /// 依副檔名判斷類型；不認得的副檔名一律當成純文字。
    pub fn from_file_name(name: &str) -> Self {
        let ext = name.rsplit_once('.').map(|(_, e)| e.to_ascii_lowercase());
        match ext.as_deref() {
            Some("md" | "markdown" | "mdown" | "mkd") => Self::Markdown,
            Some("json" | "jsonc" | "geojson" | "webmanifest") => Self::Json,
            _ => Self::Text,
        }
    }
}

/// 渲染選項。
#[derive(Debug, Clone, Default)]
pub struct RenderOptions {
    pub kind: DocKind,
    /// 在區塊元素加上 `data-sourcepos`，前端用它做編輯器與預覽的捲動同步。
    pub sourcepos: bool,
    /// （Markdown）把單一換行視為 `<br>`。
    pub hardbreaks: bool,
    /// 只要大綱與統計、不需要 HTML 時（例如預覽沒有顯示），省下產生 HTML 的時間。
    /// JSON 仍會解析以回報語法錯誤。
    pub skip_html: bool,
}

/// 文件中的一個標題，用於大綱（目錄）。
#[derive(Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "serde", derive(serde::Serialize))]
pub struct Heading {
    pub level: u8,
    pub text: String,
    /// 與渲染出的 HTML `id` 屬性一致的錨點。
    pub id: String,
    /// 標題在原始文件中的起始行（從 1 開始）。
    pub line: usize,
}

/// 解析錯誤與其位置（行、欄皆從 1 開始）。
#[derive(Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "serde", derive(serde::Serialize))]
pub struct SourceError {
    pub message: String,
    pub line: usize,
    pub column: usize,
}

/// 單次渲染的完整結果。
#[derive(Debug, Clone)]
pub struct Rendered {
    pub html: String,
    pub headings: Vec<Heading>,
    pub stats: Stats,
    /// 文件無法解析時（例如 JSON 語法錯誤）的錯誤資訊；此時 `html` 為空。
    pub error: Option<SourceError>,
}

impl Rendered {
    /// 文件標題：取第一個一級標題，沒有的話取第一個標題。
    pub fn title(&self) -> Option<&str> {
        self.headings
            .iter()
            .find(|h| h.level == 1)
            .or_else(|| self.headings.first())
            .map(|h| h.text.as_str())
    }
}

/// 渲染文件，回傳 HTML 片段、大綱與統計。
pub fn render(text: &str, opts: &RenderOptions) -> Rendered {
    match opts.kind {
        DocKind::Markdown => markdown::render(text, opts),
        DocKind::Json => json::render(text),
        DocKind::Text => render_text(text, opts),
    }
}

fn render_text(text: &str, opts: &RenderOptions) -> Rendered {
    if opts.skip_html {
        return Rendered {
            html: String::new(),
            headings: Vec::new(),
            stats: count_text(text),
            error: None,
        };
    }
    let mut html = String::from("<pre class=\"plain-text\"");
    if opts.sourcepos && !text.is_empty() {
        // 整份文字視為單一區塊，捲動同步會在其中依行數比例內插。
        let body = text.strip_suffix('\n').unwrap_or(text);
        let lines = body.split('\n').count();
        let last_len = body.rsplit('\n').next().map_or(0, str::len);
        html.push_str(&format!(
            " data-sourcepos=\"1:1-{lines}:{}\"",
            last_len.max(1)
        ));
    }
    html.push('>');
    html.push_str(&escape_html(text));
    html.push_str("</pre>\n");
    Rendered {
        html,
        headings: Vec::new(),
        stats: count_text(text),
        error: None,
    }
}

/// 匯出時套用的獨立頁面樣式。
pub const DEFAULT_CSS: &str = include_str!("document.css");

/// 匯出獨立 HTML 文件的選項。
#[derive(Debug, Clone, Copy, Default)]
pub struct DocumentOptions<'a> {
    /// 取代內建樣式的 CSS。
    pub css: Option<&'a str>,
    /// 文件沒有標題時使用的頁面標題（例如檔名）。
    pub title: Option<&'a str>,
}

/// 產生可直接開啟的完整 HTML 文件。
pub fn render_document(text: &str, opts: &RenderOptions, doc: &DocumentOptions) -> String {
    let rendered = render(text, opts);
    let title = escape_html(rendered.title().or(doc.title).unwrap_or("Untitled"));
    let body = match &rendered.error {
        Some(e) => format!(
            "<p>無法解析（第 {} 行，第 {} 欄）：{}</p>\n<pre class=\"plain-text\">{}</pre>\n",
            e.line,
            e.column,
            escape_html(&e.message),
            escape_html(text)
        ),
        None => rendered.html,
    };
    let mut out = String::with_capacity(body.len() + DEFAULT_CSS.len() + 256);
    out.push_str("<!doctype html>\n<html lang=\"zh-Hant-TW\">\n<head>\n<meta charset=\"utf-8\">\n");
    out.push_str("<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\n");
    out.push_str("<title>");
    out.push_str(&title);
    out.push_str("</title>\n<style>\n");
    out.push_str(doc.css.unwrap_or(DEFAULT_CSS));
    out.push_str("</style>\n</head>\n<body>\n<article class=\"markdown-body\">\n");
    out.push_str(&body);
    out.push_str("</article>\n</body>\n</html>\n");
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn r(md: &str) -> Rendered {
        render(md, &RenderOptions::default())
    }

    #[test]
    fn renders_gfm_extensions() {
        let out = r("~~刪除~~\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n- [x] 完成\n- [ ] 未完成\n");
        assert!(out.html.contains("<del>刪除</del>"));
        assert!(out.html.contains("<table>"));
        assert!(out.html.contains("type=\"checkbox\""));
    }

    #[test]
    fn only_double_tilde_is_strikethrough() {
        // 中文常用 `~` 寫區間：同一段（或相鄰兩行）出現兩次也不是刪除線。
        let out = r("QA 功能測試：3/15~4/9\nQA 壓力測試：4/12~5/7\n");
        assert!(!out.html.contains("<del>"), "{}", out.html);
        assert!(out.html.contains("3/15~4/9"), "{}", out.html);
        assert!(out.html.contains("4/12~5/7"), "{}", out.html);
        let out = r("名額 10~20 人、預算 3~5 萬\n");
        assert!(!out.html.contains("<del>"), "{}", out.html);
        assert!(out.html.contains("10~20 人、預算 3~5 萬"), "{}", out.html);
        // 單一個波浪號包著的格式照樣保留，只是不加刪除線。
        let out = r("~**粗體**~\n");
        assert!(out.html.contains("~<strong>粗體</strong>~"), "{}", out.html);
        // 兩個波浪號照樣是刪除線，也可以和單一個並存。
        let out = r("~~取消~~，區間 1~2、3~4\n");
        assert!(out.html.contains("<del>取消</del>"), "{}", out.html);
        assert!(out.html.contains("1~2、3~4"), "{}", out.html);
        // 清單、表格、引言裡也一樣。
        let out = r("> 期間 1/2~1/5、2/1~2/3\n\n| 期間 |\n|---|\n| 1~2 與 3~4 |\n");
        assert!(!out.html.contains("<del>"), "{}", out.html);
        // 有 front matter 時行號照樣對得上。
        let out = r("---\ntitle: 測試\n---\n\n區間 1~2、3~4，~~刪除~~\n");
        assert!(out.html.contains("1~2、3~4"), "{}", out.html);
        assert!(out.html.contains("<del>刪除</del>"), "{}", out.html);
    }

    #[test]
    fn cjk_friendly_emphasis() {
        let out = r("這是**粗體**文字");
        assert!(out.html.contains("<strong>粗體</strong>"), "{}", out.html);
    }

    #[test]
    fn strips_raw_html_by_default() {
        let out = r("<script>alert(1)</script>\n\n[x](javascript:alert(1))");
        assert!(!out.html.contains("<script>"));
        assert!(!out.html.contains("javascript:"));
    }

    #[test]
    fn renders_wikilinks_safely() {
        let out = r("見 [[會議記錄]] 與 [[週報#進度|本週]]，[[javascript:alert(1)]]");
        assert!(
            out.html.contains("data-wikilink=\"true\">會議記錄</a>"),
            "{}",
            out.html
        );
        assert!(out.html.contains(">本週</a>"), "{}", out.html);
        assert!(
            out.html.contains("<a href=\"\" data-wikilink"),
            "{}",
            out.html
        );
    }

    #[test]
    fn wikilink_embeds_stay_as_text() {
        let out = r("![[圖片.png]] 與 [[筆記]]");
        assert!(out.html.contains("![[圖片.png]]"), "{}", out.html);
        assert!(
            out.html.contains("data-wikilink=\"true\">筆記</a>"),
            "{}",
            out.html
        );
    }

    #[test]
    fn formatting_tags_are_allowed_without_raw_html() {
        let out =
            r("<u>底線</u>、<mark>重點</mark>、m<sup>2</sup>、H<sub>2</sub>O、第一行<br>第二行");
        assert!(out.html.contains("<u>底線</u>"), "{}", out.html);
        assert!(out.html.contains("<mark>重點</mark>"));
        assert!(out.html.contains("m<sup>2</sup>"));
        assert!(out.html.contains("H<sub>2</sub>O"));
        assert!(out.html.contains("第一行<br />"));
        assert!(!out.html.contains("raw HTML omitted"));
        // 巢狀與格式混用
        let out = r("**<u>粗體底線</u>** <mark>外<sup>內</sup>層</mark>");
        assert!(out.html.contains("<strong><u>粗體底線</u></strong>"));
        assert!(out.html.contains("<mark>外<sup>內</sup>層</mark>"));
    }

    #[test]
    fn details_blocks_render_safely() {
        let out = r(
            "<details>\n<summary>技術追溯 A&B &amp; C</summary>\n\n- 第一點\n\n</details>\n\n後面",
        );
        assert!(
            out.html.contains(
                "<details class=\"md-details\">\n<summary>技術追溯 A&amp;B &amp; C</summary>"
            ),
            "{}",
            out.html
        );
        assert!(out.html.contains("<li>第一點</li>"), "{}", out.html);
        assert!(out.html.contains("</details>"), "{}", out.html);
        assert!(r("<details open>\n<summary>x</summary>")
            .html
            .contains("<details class=\"md-details\" open>"));
        // 屬性、標題裡的標籤、夾帶的其他 HTML 一律拿掉；只留 open。
        for src in [
            "<details onclick=\"x\">\n<summary>x</summary>",
            "<details>\n<summary><img src=x onerror=alert(1)></summary>",
            "<details>\n<div onclick=\"x\">x</div>",
            "<summary style=\"x\">y</summary>",
            "<details><summary>a</summary><script>alert(1)</script>\n</details>",
        ] {
            let html = r(src).html;
            // 夾帶的 HTML 區塊整理後照樣輸出（見 raw_html.rs），但事件、樣式、圖片的 onerror、script 都拿掉。
            for bad in ["onerror", "onclick", "style=", "<img", "<script"] {
                assert!(!html.contains(bad), "{src}: {html}");
            }
        }
    }

    #[test]
    fn details_in_common_layouts() {
        // TFS、GitHub 常見的寫法：同一行、標題有粗體、標籤和內容之間沒有空行、縮排。
        for src in [
            "<details><summary>技術細節（可略過）</summary>\n\n- 第一點\n\n</details>",
            "<details>\n<summary><b>技術細節（可略過）</b></summary>\n\n- 第一點\n</details>",
            "<details>\n<summary>技術細節（可略過）</summary>\n- 第一點\n- 第二點\n</details>",
            "<details>\n  <summary>技術細節（可略過）</summary>\n\n- 第一點\n\n</details>",
            "<details><summary>技術細節（可略過）</summary>\n- 第一點\n</details>\n\n後面",
            "<DETAILS>\n<SUMMARY>技術細節（可略過）</SUMMARY>\n\n- 第一點\n\n</DETAILS>",
        ] {
            let html = r(src).html;
            assert!(
                html.contains(
                    "<details class=\"md-details\">\n<summary>技術細節（可略過）</summary>"
                ),
                "{src}: {html}"
            );
            assert!(html.contains("<li>第一點</li>"), "{src}: {html}");
            assert_eq!(
                html.matches("<details").count(),
                html.matches("</details>").count(),
                "{src}: {html}"
            );
            assert!(!html.contains("raw HTML omitted"), "{src}: {html}");
        }
        // 巢狀
        let html = r("<details><summary>外</summary>\n\n<details><summary>內</summary>\n\n內容\n\n</details>\n</details>").html;
        assert_eq!(html.matches("<details class").count(), 2, "{html}");
        assert_eq!(html.matches("</details>").count(), 2, "{html}");
        assert!(html.contains("<p>內容</p>"), "{html}");
    }

    #[test]
    fn unsafe_or_unbalanced_tags_stay_hidden() {
        for src in [
            "<u style=\"color:red\">x</u>",
            "<u onclick=alert(1)>x</u>",
            "<u>沒有結尾",
            "<u>交錯<mark></u></mark>",
        ] {
            let out = r(src);
            assert!(!out.html.contains("style="), "{src}: {}", out.html);
            assert!(!out.html.contains("onclick"), "{src}: {}", out.html);
            assert_eq!(
                out.html.matches("<u>").count(),
                out.html.matches("</u>").count(),
                "{src}: {}",
                out.html
            );
            assert_eq!(
                out.html.matches("<mark>").count(),
                out.html.matches("</mark>").count(),
                "{src}: {}",
                out.html
            );
        }
        // 開頭標籤沒有結尾時，不能影響後面的段落
        let out = r("<u>第一段\n\n第二段");
        assert!(!out.html.contains("<u>"));
        // 區塊層級的 HTML 整理成安全的 HTML 輸出（見 raw_html.rs），事件、危險的樣式拿掉
        let html = r("<div onclick=\"x\">\n<u>x</u>\n</div>").html;
        assert!(
            html.contains("<div><u>x</u></div>") || html.contains("<div>\n<u>x</u>\n</div>"),
            "{html}"
        );
        assert!(!html.contains("onclick"), "{html}");
    }

    #[test]
    fn html_tables_render_and_blank_lines_do_not_split_them() {
        let html = r("# 修訂紀錄\n\n<table>\n<thead>\n<tr><th style=\"text-align: center;\">修訂時間</th></tr>\n</thead>\n\n<tbody>\n<tr><td>王小明</td></tr>\n</tbody>\n</table>\n\n後面的段落").html;
        assert_eq!(html.matches("<table>").count(), 1, "{html}");
        assert!(
            html.contains("<th style=\"text-align: center\">修訂時間</th>"),
            "{html}"
        );
        assert!(html.contains("<td>王小明</td>"), "{html}");
        assert!(html.contains("<p>後面的段落</p>"), "{html}");
        assert!(!html.contains("raw HTML omitted"), "{html}");
    }

    #[test]
    fn inline_images_render_safely() {
        let html = r("## 2.7. 資料流程圖\n\n<img src=\"media/資料流程圖.png\" style=\"width:6.88194in;height:3.5in\" />\n> 說明").html;
        assert!(html.contains("<img src=\"media/資料流程圖.png\""), "{html}");
        assert!(html.contains("width: 6.88194in"), "{html}");
        let html = r("文字 <img src=\"a.png\" onerror=\"alert(1)\"> 文字").html;
        assert!(html.contains("<img src=\"a.png\">"), "{html}");
        assert!(!html.contains("onerror"), "{html}");
        let html = r("文字 <img src=\"javascript:alert(1)\"> 文字").html;
        assert!(!html.contains("javascript"), "{html}");
    }

    #[test]
    fn html_tables_become_markdown_tables_for_word_export() {
        let md = "# 修訂紀錄\n\n<table>\n<thead>\n<tr><th>時間</th><th>紀錄</th></tr>\n</thead>\n\n<tbody>\n<tr><td>2026/07/21</td><td>初版</td></tr>\n</tbody>\n</table>\n\n後面的段落\n\n<div>不是表格</div>\n";
        let out = html_tables_to_markdown(md);
        assert!(
            out.contains("| 時間 | 紀錄 |\n| --- | --- |\n| 2026/07/21 | 初版 |"),
            "{out}"
        );
        assert!(!out.contains("<table>"), "{out}");
        assert!(
            out.contains("# 修訂紀錄")
                && out.contains("後面的段落")
                && out.contains("<div>不是表格</div>"),
            "{out}"
        );
        assert!(
            r(&out).html.contains("<td>初版</td>"),
            "轉出來的是看得懂的表格"
        );
    }

    #[test]
    fn styled_inline_tags_are_kept_safely() {
        let html = r("請注意 <span style=\"color: red; position: fixed\">**紅字**</span>、<font color=\"#c00\">重點</font> 與 <a href=\"https://ado.test/wiki\">連結</a>。").html;
        assert!(
            html.contains("<span style=\"color: red\"><strong>紅字</strong></span>"),
            "{html}"
        );
        assert!(html.contains("<font color=\"#c00\">重點</font>"), "{html}");
        assert!(
            html.contains("<a href=\"https://ado.test/wiki\" rel=\"noopener noreferrer\">連結</a>"),
            "{html}"
        );
        assert!(!html.contains("position"), "{html}");
        // 危險的、沒有成對的照舊不輸出。
        for src in [
            "<span onclick=\"alert(1)\">x</span>",
            "<a href=\"javascript:alert(1)\">x</a>",
            "<span style=\"background: url(https://ado.test/x.png)\">x</span>",
            "<span style=\"color: red\">沒有結尾",
            "<script>alert(1)</script>",
        ] {
            let html = r(src).html;
            for bad in ["onclick", "javascript", "url(", "<script"] {
                assert!(!html.contains(bad), "{src}: {html}");
            }
            assert_eq!(
                html.matches("<span").count(),
                html.matches("</span>").count(),
                "{src}: {html}"
            );
        }
    }

    #[test]
    fn inline_anchors_are_kept_for_toc_links() {
        let html = r("<a id=\"資源配置\"></a>\n\n## 1.4. 資源配置").html;
        assert!(html.contains("<a id=\"資源配置\""), "{html}");
        assert!(!html.contains("raw HTML omitted"), "{html}");
        // 帶 href 或事件的不是錨點：照舊不輸出
        let html = r("<a href=\"javascript:alert(1)\" id=\"x\"></a> 文字").html;
        assert!(!html.contains("javascript"), "{html}");
        let html = r("<a id=\"x\" onclick=\"alert(1)\"></a> 文字").html;
        assert!(!html.contains("onclick"), "{html}");
    }

    #[test]
    fn heading_ids_match_rendered_html() {
        let out = r("# 你好 World\n\n## 重複\n\n## 重複\n");
        let ids: Vec<_> = out.headings.iter().map(|h| h.id.as_str()).collect();
        assert_eq!(ids, ["你好-world", "重複", "重複-1"]);
        for id in ids {
            assert!(
                out.html.contains(&format!("id=\"{id}\"")),
                "{id} missing in {}",
                out.html
            );
        }
        assert_eq!(out.headings[1].line, 3);
        assert_eq!(out.title(), Some("你好 World"));
    }

    #[test]
    fn front_matter_is_hidden() {
        let out = r("---\ntitle: 測試\n---\n\n內文\n");
        assert!(!out.html.contains("title:"));
        assert_eq!(out.stats.cjk_chars, 2);
    }

    #[test]
    fn sourcepos_is_optional() {
        assert!(!r("段落").html.contains("data-sourcepos"));
        let opts = RenderOptions {
            sourcepos: true,
            ..Default::default()
        };
        assert!(render("段落", &opts)
            .html
            .contains("data-sourcepos=\"1:1-1:6\""));
    }

    #[test]
    fn skip_html_keeps_outline_and_stats() {
        let text = "# 標題\n\n內文 hello\n";
        let full = render(text, &RenderOptions::default());
        let fast = render(
            text,
            &RenderOptions {
                skip_html: true,
                ..Default::default()
            },
        );
        assert!(fast.html.is_empty() && !full.html.is_empty());
        assert_eq!(fast.headings, full.headings);
        assert_eq!(fast.stats, full.stats);
        let json = render(
            "{",
            &RenderOptions {
                kind: DocKind::Json,
                skip_html: true,
                ..Default::default()
            },
        );
        assert!(json.error.is_some());
    }

    #[test]
    fn plain_text_separates_blocks() {
        let out = r("hello\n\nworld\n");
        assert_eq!(out.stats.latin_words, 2);
    }

    #[test]
    fn document_escapes_title() {
        let doc = render_document(
            "# 1 < 2 & \"x\"\n",
            &RenderOptions::default(),
            &DocumentOptions::default(),
        );
        assert!(doc.contains("<title>1 &lt; 2 &amp; &quot;x&quot;</title>"));
        assert!(doc.starts_with("<!doctype html>"));
    }

    #[test]
    fn plain_text_is_escaped_and_preformatted() {
        let opts = RenderOptions {
            kind: DocKind::Text,
            sourcepos: true,
            ..Default::default()
        };
        let out = render("第一行 <tag>\n第二行\n", &opts);
        assert_eq!(
            out.html,
            "<pre class=\"plain-text\" data-sourcepos=\"1:1-2:9\">第一行 &lt;tag&gt;\n第二行\n</pre>\n"
        );
        assert_eq!(out.stats.cjk_chars, 6);
    }

    #[test]
    fn non_markdown_documents_use_fallback_title() {
        let opts = RenderOptions {
            kind: DocKind::Json,
            ..Default::default()
        };
        let doc = render_document(
            "[1]",
            &opts,
            &DocumentOptions {
                title: Some("資料"),
                ..Default::default()
            },
        );
        assert!(doc.contains("<title>資料</title>"));
        assert!(doc.contains("json-tree"));
    }

    #[test]
    fn renders_math_but_not_prices() {
        let out = r("$E=mc^2$，價格 $5 與 $10");
        assert!(out
            .html
            .contains(r#"<span data-math-style="inline">E=mc^2</span>"#));
        assert!(out.html.contains("價格 $5 與 $10"));
    }

    #[test]
    fn kind_from_file_name() {
        assert_eq!(DocKind::from_file_name("a/筆記.MD"), DocKind::Markdown);
        assert_eq!(DocKind::from_file_name("data.json"), DocKind::Json);
        assert_eq!(DocKind::from_file_name("readme.txt"), DocKind::Text);
        assert_eq!(DocKind::from_file_name("LICENSE"), DocKind::Text);
    }

    #[test]
    fn lists_image_urls() {
        assert_eq!(
            image_urls(
                "![a](圖1.png) ![b](<x y.png>) ![c](圖1.png) ![d](圖 1.png)\n\n`![d](no.png)`"
            ),
            ["圖1.png", "x y.png"]
        );
    }
}
