//! Markdown（GFM）渲染。

use comrak::html::{format_node_default, ChildRendering, Context};
use comrak::nodes::{AstNode, NodeValue};
use comrak::{parse_document, Anchorizer, Arena, Node, Options};
use std::fmt::{self, Write};

use crate::{count_text, Heading, RenderOptions, Rendered};

pub(crate) fn comrak_options(opts: &RenderOptions) -> Options<'static> {
    let mut o = Options::default();
    let ext = &mut o.extension;
    ext.strikethrough = true;
    ext.table = true;
    ext.autolink = true;
    ext.tasklist = true;
    ext.footnotes = true;
    ext.alerts = true;
    ext.header_id_prefix = Some(String::new());
    ext.front_matter_delimiter = Some("---".into());
    // 讓 `**粗體**緊接中文` 這類寫法也能正確辨識強調。
    ext.cjk_friendly_emphasis = true;
    // `$…$` 與 `$$…$$` 數學公式，輸出帶 `data-math-style` 的元素，由前端的 KaTeX 外掛渲染。
    ext.math_dollars = true;
    // `[[文件]]`、`[[文件#標題|顯示文字]]` 連到資料夾中的其他文件（Obsidian 的寫法），由前端找出對應的檔案。
    ext.wikilinks_title_after_pipe = true;
    // `![[圖片.png]]`（Obsidian 的嵌入寫法）照原文顯示，不當成連結；comrak 0.57 起預設會把它解析成連結並拿掉「!」。
    ext.wikilinks_ignore_embeds = true;

    o.render.sourcepos = opts.sourcepos;
    o.render.hardbreaks = opts.hardbreaks;
    o.render.github_pre_lang = false;
    o.render.tasklist_classes = true;
    o
}

/// 一行是不是圍欄的開頭（最多縮排三格的 ``` 或 ~~~）：回傳圍欄的字元與長度。
fn fence_open(line: &str) -> Option<(u8, usize)> {
    let rest = line.trim_start_matches(' ');
    if line.len() - rest.len() > 3 {
        return None;
    }
    let ch = *rest.as_bytes().first()?;
    if ch != b'`' && ch != b'~' {
        return None;
    }
    let len = rest.bytes().take_while(|&b| b == ch).count();
    // 反引號的圍欄，後面的說明文字裡不能再有反引號。
    (len >= 3 && !(ch == b'`' && rest[len..].contains('`'))).then_some((ch, len))
}

/// `:::` 開頭的那一行（最多縮排三格）後面剩下的字；不是就回傳 None。
fn colon_line(line: &str) -> Option<&str> {
    let rest = line.trim_start_matches(' ');
    (line.len() - rest.len() <= 3)
        .then(|| rest.strip_prefix(":::"))
        .flatten()
        .map(str::trim)
}

/// Azure DevOps Wiki 的 `::: mermaid` … `:::` 當成 ```mermaid 的程式碼區塊（本機的 Markdown 檔、
/// 從 Wiki 的儲存庫複製下來的頁面也畫得出圖）。只把三個冒號換成三個反引號（裡面有反引號時用 `~~~`），
/// 每一行的長度不變，行號與位置都對得上；寫在其他程式碼區塊裡面的、沒有結尾的照原樣。
pub(crate) fn colon_mermaid(markdown: &str) -> std::borrow::Cow<'_, str> {
    use std::borrow::Cow;
    if !markdown.contains(":::") {
        return Cow::Borrowed(markdown);
    }
    let lines: Vec<&str> = markdown.split('\n').collect();
    // 要換的行：(行號, 換成哪個字元)。
    let mut swaps: Vec<(usize, char)> = Vec::new();
    let mut i = 0;
    while i < lines.len() {
        let line = lines[i].trim_end_matches('\r');
        if let Some((ch, len)) = fence_open(line) {
            // 一般的程式碼區塊：跳到結尾（沒有結尾就到文件最後）。
            i += 1;
            while i < lines.len() {
                let rest = lines[i].trim_end_matches('\r').trim_start_matches(' ');
                let run = rest.bytes().take_while(|&b| b == ch).count();
                i += 1;
                if run >= len && rest[run..].trim().is_empty() {
                    break;
                }
            }
            continue;
        }
        if colon_line(line).is_some_and(|rest| rest.eq_ignore_ascii_case("mermaid")) {
            let close = (i + 1..lines.len())
                .find(|&j| colon_line(lines[j].trim_end_matches('\r')) == Some(""));
            if let Some(close) = close {
                let body = &lines[i + 1..close];
                let has = |fence: &str| body.iter().any(|l| l.trim_start().starts_with(fence));
                let ch = if !has("```") {
                    Some('`')
                } else if !has("~~~") {
                    Some('~')
                } else {
                    None
                };
                if let Some(ch) = ch {
                    swaps.push((i, ch));
                    swaps.push((close, ch));
                }
                i = close + 1;
                continue;
            }
        }
        i += 1;
    }
    if swaps.is_empty() {
        return Cow::Borrowed(markdown);
    }
    let mut out = String::with_capacity(markdown.len());
    let mut next = swaps.iter().peekable();
    for (n, line) in lines.iter().enumerate() {
        if n > 0 {
            out.push('\n');
        }
        match next.peek() {
            Some(&&(at, ch)) if at == n => {
                next.next();
                let fence: String = std::iter::repeat_n(ch, 3).collect();
                // 「Mermaid」也寫成小寫：預覽只認 language-mermaid。
                out.push_str(&line.replacen(":::", &fence, 1).to_ascii_lowercase());
            }
            _ => out.push_str(line),
        }
    }
    Cow::Owned(out)
}

/// 把 Markdown 渲染成 HTML 片段，並附上大綱與統計。
pub(crate) fn render(markdown: &str, opts: &RenderOptions) -> Rendered {
    let markdown = &*colon_mermaid(markdown);
    let options = comrak_options(opts);
    let arena = Arena::new();
    let root = parse_document(&arena, markdown, &options);
    single_tilde_is_text(&arena, root, markdown);
    allow_formatting_tags(&arena, root);

    let headings = collect_headings(root);
    let stats = count_text(&plain_text(root));

    let mut html = String::new();
    if !opts.skip_html {
        html.reserve(markdown.len() * 3 / 2);
        comrak::html::format_document_with_formatter(
            root,
            &options,
            &mut html,
            &comrak::options::Plugins::default(),
            format_node,
            (),
        )
        .expect("writing to a String cannot fail");
    }

    Rendered {
        html,
        headings,
        stats,
        error: None,
    }
}

/// 解析 Markdown（和渲染相同的設定，含允許的文字格式標籤），把文件的根節點交給 `f`。
pub fn with_document<R>(markdown: &str, f: impl for<'a> FnOnce(Node<'a>) -> R) -> R {
    let markdown = &*colon_mermaid(markdown);
    let options = comrak_options(&RenderOptions::default());
    let arena = Arena::new();
    let root = parse_document(&arena, markdown, &options);
    single_tilde_is_text(&arena, root, markdown);
    allow_formatting_tags(&arena, root);
    f(root)
}

/// 文件裡直接寫的 HTML 表格（`<table>…</table>` 區塊）換成 Markdown 的表格，其他內容照原樣。
/// 匯出 Word 用：Word 的轉換只認得 Markdown 的表格。
pub fn html_tables_to_markdown(markdown: &str) -> String {
    // 連續的 HTML 區塊（中間只隔空行）合成一段：(開始行, 結束行, 內容)，行號從 1 開始。
    let groups: Vec<(usize, usize, String)> = with_document(markdown, |root| {
        let mut groups: Vec<(usize, usize, String)> = Vec::new();
        let mut open = false;
        for node in root.children() {
            let data = node.data();
            match data.value {
                NodeValue::HtmlBlock(ref b) if details_parts(&b.literal).is_none() => {
                    let (start, end) = (data.sourcepos.start.line, data.sourcepos.end.line);
                    match groups.last_mut().filter(|_| open) {
                        Some(g) => {
                            g.1 = end;
                            g.2.push('\n');
                            g.2.push_str(&b.literal);
                        }
                        None => groups.push((start, end, b.literal.clone())),
                    }
                    open = true;
                }
                _ => open = false,
            }
        }
        groups
    });
    let mut lines: Vec<String> = markdown.lines().map(str::to_string).collect();
    for (start, end, html) in groups.into_iter().rev() {
        let Some(table) = crate::raw_html::table_to_markdown(&crate::raw_html::clean(&html)) else {
            continue;
        };
        if start == 0 || end > lines.len() || start > end {
            continue;
        }
        // HTML 區塊的最後一行可能是空行（區塊以空行結束）：留一行空行和後面的內容分開。
        lines.splice(start - 1..end, [String::new(), table, String::new()]);
    }
    lines.join("\n")
}

/// 文件中的圖片網址（照文件裡寫的，依出現順序、不重複）。
pub fn image_urls(markdown: &str) -> Vec<String> {
    with_document(markdown, |root| {
        let mut out: Vec<String> = Vec::new();
        for node in root.descendants() {
            if let NodeValue::Image(ref link) = node.data().value {
                if !out.contains(&link.url) {
                    out.push(link.url.clone());
                }
            }
        }
        out
    })
}

/// 輸出 HTML：可收合區塊（`<details>`、`<summary>…</summary>`、`</details>`）另外處理；
/// 其他 HTML 區塊整理成安全的 HTML（見 raw_html.rs）。
fn format_node<'a>(
    context: &mut Context<()>,
    node: Node<'a>,
    entering: bool,
) -> Result<ChildRendering, fmt::Error> {
    if let NodeValue::HtmlBlock(ref block) = node.data().value {
        if let Some(parts) = details_parts(&block.literal) {
            if entering {
                context.cr()?;
                context.write_str(&parts.head)?;
                if !parts.body.trim().is_empty() {
                    let body = render_fragment(parts.body, context.options);
                    context.write_str(&body)?;
                }
                context.write_str(&parts.tail)?;
                context.cr()?;
            }
            return Ok(ChildRendering::HTML);
        }
        // 其他 HTML 區塊：連續的幾塊（中間只隔空行，例如表格裡有空行時會被拆開）合在一起，整理成安全的 HTML 再輸出。
        if entering && !follows_raw_html(node) {
            let mut literal = block.literal.clone();
            let mut next = node.next_sibling();
            while let Some(n) = next.filter(|n| is_raw_html(n)) {
                if let NodeValue::HtmlBlock(ref b) = n.data().value {
                    literal.push('\n');
                    literal.push_str(&b.literal);
                }
                next = n.next_sibling();
            }
            // 包一層，預覽捲動同步用得到原文的行號。
            context.cr()?;
            if context.options.render.sourcepos {
                let start = node.data().sourcepos.start;
                let end = next
                    .and_then(|n| n.previous_sibling())
                    .unwrap_or(node)
                    .data()
                    .sourcepos
                    .end;
                write!(
                    context,
                    "<div class=\"md-html\" data-sourcepos=\"{}:{}-{}:{}\">",
                    start.line, start.column, end.line, end.column
                )?;
            } else {
                context.write_str("<div class=\"md-html\">")?;
            }
            context.write_str(&crate::raw_html::clean(&literal))?;
            context.write_str("</div>")?;
            context.cr()?;
        }
        return Ok(ChildRendering::HTML);
    }
    // 段落裡的錨點 `<a id="…"></a>`（目錄的連結跳到這裡）：整理後輸出；緊接著的 `</a>` 已經一起輸出了。
    if let NodeValue::HtmlInline(ref literal) = node.data().value {
        // 段落裡的圖片 `<img src="media/圖.png" style="width:6in">`（Word 轉出來的文件常見）：整理後輸出。
        if is_img_tag(literal) {
            if entering {
                context.write_str(&crate::raw_html::clean(literal))?;
            }
            return Ok(ChildRendering::HTML);
        }
        if entering && is_anchor_open(literal) {
            let close = node.next_sibling().filter(
                |n| matches!(n.data().value, NodeValue::HtmlInline(ref l) if is_anchor_close(l)),
            );
            if close.is_some() {
                context.write_str(&crate::raw_html::clean(&format!("{literal}</a>")))?;
                return Ok(ChildRendering::HTML);
            }
        }
        if is_anchor_close(literal)
            && node.previous_sibling().is_some_and(
                |n| matches!(n.data().value, NodeValue::HtmlInline(ref l) if is_anchor_open(l)),
            )
        {
            return Ok(ChildRendering::HTML);
        }
    }
    format_node_default(context, node, entering)
}

/// 一個完整的 `<img …>` 標籤。
fn is_img_tag(literal: &str) -> bool {
    let t = literal.trim();
    t.len() > 5
        // 不能直接切前 4 個位元組：`<?中文?>` 會切在字的中間而出錯。
        && t.get(..4).is_some_and(|p| p.eq_ignore_ascii_case("<img"))
        && t[4..].starts_with(|c: char| c.is_whitespace() || c == '/')
        && t.ends_with('>')
}

/// 只有 `id`／`name` 的 `<a …>`（沒有 href，只是讓連結跳到這裡的錨點）。
fn is_anchor_open(literal: &str) -> bool {
    let lower = literal.trim().to_ascii_lowercase();
    lower.starts_with("<a ")
        && lower.ends_with('>')
        && !lower.contains("href")
        && (lower.contains("id=") || lower.contains("name="))
}

fn is_anchor_close(literal: &str) -> bool {
    literal.trim().eq_ignore_ascii_case("</a>")
}

/// 不是可收合區塊的 HTML 區塊。
fn is_raw_html<'a>(node: Node<'a>) -> bool {
    matches!(node.data().value, NodeValue::HtmlBlock(ref b) if details_parts(&b.literal).is_none())
}

/// 前一塊也是 HTML 區塊：已經和前一塊一起輸出了。
fn follows_raw_html<'a>(node: Node<'a>) -> bool {
    node.previous_sibling().is_some_and(is_raw_html)
}

/// 區塊裡夾帶的 Markdown（標籤和內容之間沒有空行時，整段會被當成同一個 HTML 區塊）：照一般規則渲染。
fn render_fragment(markdown: &str, options: &Options) -> String {
    let mut options = options.clone();
    // 行號是片段裡的，對不到原文件，不輸出。
    options.render.sourcepos = false;
    let arena = Arena::new();
    let root = parse_document(&arena, markdown, &options);
    single_tilde_is_text(&arena, root, markdown);
    allow_formatting_tags(&arena, root);
    let mut html = String::new();
    let _ = comrak::html::format_document_with_formatter(
        root,
        &options,
        &mut html,
        &comrak::options::Plugins::default(),
        format_node,
        (),
    );
    html
}

/// 可收合區塊的 HTML 區塊拆成：開頭的標籤（整理過、安全的 HTML）、中間夾帶的 Markdown、結尾的 `</details>`。
pub(crate) struct DetailsParts<'s> {
    pub head: String,
    pub body: &'s str,
    pub tail: String,
}

/// 可收合區塊（`<details><summary>標題</summary>`）的標題和同一塊裡接在後面的 Markdown 內容；
/// 不是可收合區塊的 HTML 回傳 None。匯出 Word 用：Word 沒有可收合的區塊，標題當成一行粗體字。
pub fn details_text(literal: &str) -> Option<(Vec<String>, String)> {
    let parts = details_parts(literal)?;
    let mut titles = Vec::new();
    let mut rest = parts.head.as_str();
    while let Some(start) = rest.find("<summary>") {
        let after = &rest[start + "<summary>".len()..];
        let Some(end) = after.find("</summary>") else {
            break;
        };
        // 標題已經整理成跳脫過的純文字：換回原本的字。
        titles.push(
            after[..end]
                .replace("&lt;", "<")
                .replace("&gt;", ">")
                .replace("&quot;", "\"")
                .replace("&#39;", "'")
                .replace("&amp;", "&"),
        );
        rest = &after[end..];
    }
    Some((titles, parts.body.trim().to_string()))
}

/// HTML 區塊以可收合區塊的標籤開頭時拆開；否則回傳 None（照舊不輸出）。
/// 認得的標籤：`<details>`（屬性只保留 `open`）、`<summary>…</summary>`（只留純文字）、`</details>`，
/// 可以寫在同一行或分行；標籤後面、結尾 `</details>` 前面的內容照 Markdown 渲染。
pub(crate) fn details_parts(literal: &str) -> Option<DetailsParts<'_>> {
    let mut head = String::new();
    let mut rest = literal;
    loop {
        let trimmed = rest.trim_start();
        match take_tag(trimmed) {
            Some((html, after)) => {
                head.push_str(&html);
                head.push('\n');
                rest = after;
            }
            None => break,
        }
    }
    if head.is_empty() {
        return None;
    }
    // 結尾連續的 `</details>`。
    let mut tail = String::new();
    let mut body = rest;
    loop {
        let trimmed = body.trim_end();
        let lower = trimmed.to_ascii_lowercase();
        if !lower.ends_with("</details>") {
            break;
        }
        body = &trimmed[..trimmed.len() - "</details>".len()];
        tail.push_str("</details>\n");
    }
    Some(DetailsParts { head, body, tail })
}

/// 開頭一個可收合區塊的標籤：回傳整理過的 HTML 與剩下的文字。
fn take_tag(s: &str) -> Option<(String, &str)> {
    let lower = s.to_ascii_lowercase();
    let starts_tag = |name: &str| {
        lower.starts_with(name)
            && matches!(
                lower.as_bytes().get(name.len()),
                Some(b'>' | b' ' | b'\t' | b'\n' | b'\r' | b'/')
            )
    };
    if lower.starts_with("</details>") {
        return Some(("</details>".into(), &s["</details>".len()..]));
    }
    if starts_tag("<details") {
        let gt = s.find('>')?;
        let attrs = &lower["<details".len()..gt];
        if attrs.contains('<') {
            return None;
        }
        let open = attrs
            .split(|c: char| c.is_whitespace() || c == '/')
            .any(|a| a == "open" || a.starts_with("open="));
        let html = if open {
            "<details class=\"md-details\" open>"
        } else {
            "<details class=\"md-details\">"
        };
        return Some((html.into(), &s[gt + 1..]));
    }
    if starts_tag("<summary") {
        let gt = s.find('>')?;
        let close = lower[gt..].find("</summary>")? + gt;
        let text = summary_text(&s[gt + 1..close]);
        let html = format!(
            "<summary>{}</summary>",
            if text.is_empty() {
                "Details".into()
            } else {
                text
            }
        );
        return Some((html, &s[close + "</summary>".len()..]));
    }
    None
}

/// 標題只留純文字：拿掉標籤、合併空白，跳脫 `<`、`>` 與不是字元參照的 `&`。
fn summary_text(inner: &str) -> String {
    let mut text = String::with_capacity(inner.len());
    let mut in_tag = false;
    for c in inner.chars() {
        match c {
            '<' => in_tag = true,
            '>' if in_tag => in_tag = false,
            _ if !in_tag => text.push(c),
            _ => {}
        }
    }
    let text = text.split_whitespace().collect::<Vec<_>>().join(" ");
    escape_amp(&text).replace('<', "&lt;").replace('>', "&gt;")
}

/// 把不是字元參照（`&amp;`、`&#123;`、`&#x1F;`）的 `&` 跳脫，`"` 也一併跳脫。
fn escape_amp(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for (i, c) in text.char_indices() {
        match c {
            '&' => {
                let rest = &text[i + 1..];
                let entity = rest.find(';').is_some_and(|end| {
                    let name = &rest[..end];
                    let digits = name.strip_prefix("#x").or_else(|| name.strip_prefix("#X"));
                    !name.is_empty()
                        && end <= 32
                        && match (digits, name.strip_prefix('#')) {
                            (Some(hex), _) => {
                                !hex.is_empty() && hex.bytes().all(|b| b.is_ascii_hexdigit())
                            }
                            (None, Some(dec)) => {
                                !dec.is_empty() && dec.bytes().all(|b| b.is_ascii_digit())
                            }
                            (None, None) => name.bytes().all(|b| b.is_ascii_alphanumeric()),
                        }
                });
                out.push_str(if entity { "&" } else { "&amp;" });
            }
            '"' => out.push_str("&quot;"),
            _ => out.push(c),
        }
    }
    out
}

/// 允許的行內 HTML 標籤（不能帶屬性）與對應的節點。
fn formatting_tag(name: &str) -> Option<NodeValue> {
    Some(match name {
        "u" => NodeValue::Underline,
        "mark" => NodeValue::Highlight,
        "sup" => NodeValue::Superscript,
        "sub" => NodeValue::Subscript,
        "ins" => NodeValue::Insert,
        _ => return None,
    })
}

/// `<u>`、`</mark>` 這種不帶屬性的標籤：回傳（是否為結尾標籤, 名稱）。
fn parse_tag(literal: &str) -> Option<(bool, String)> {
    let inner = literal.trim().strip_prefix('<')?.strip_suffix('>')?;
    let (closing, name) = match inner.strip_prefix('/') {
        Some(n) => (true, n),
        None => (false, inner),
    };
    let name = name.trim_end().to_ascii_lowercase();
    if name.is_empty() || !name.bytes().all(|b| b.is_ascii_alphabetic()) {
        return None;
    }
    Some((closing, name))
}

/// 原始 HTML 一律不輸出，但常用的文字格式例外：成對的 `<u>`（底線）、`<mark>`（螢光標記）、
/// `<sup>`（上標）、`<sub>`（下標）、`<ins>`，以及 `<br>`。
/// 做法是把它們換成 comrak 本身的格式節點，所以仍然不輸出任何原始 HTML，危險連結的過濾也照舊。
/// 只配對同一層裡成對的標籤：沒有結尾的開頭標籤不會讓後面整份文件都變成底線。
/// 只有兩個波浪號 `~~文字~~` 才是刪除線；單一個 `~文字~`（GFM 也算刪除線）還原成文字。
/// 中文常用 `~` 寫區間（`3/15~4/9`、`10~20 人`），同一段裡出現兩次就會被誤當成刪除線；
/// 編輯器的語法標示、工具列的「刪除線」、Azure DevOps Wiki 也都只認 `~~`。
/// 用節點在原文的位置判斷開頭是一個還是兩個波浪號。
fn single_tilde_is_text<'a>(arena: &'a Arena<'a>, root: Node<'a>, markdown: &str) {
    let lines: Vec<&str> = markdown.split('\n').collect();
    let single: Vec<Node<'a>> = root
        .descendants()
        .filter(|n| matches!(n.data().value, NodeValue::Strikethrough(_)))
        .filter(|n| {
            let start = n.data().sourcepos.start;
            let line = lines
                .get(start.line.saturating_sub(1))
                .copied()
                .unwrap_or("");
            let rest = line
                .as_bytes()
                .get(start.column.saturating_sub(1)..)
                .unwrap_or(&[]);
            // 位置對不上（不該發生）時當成 `~~`，維持原本的刪除線。
            rest.first() == Some(&b'~') && rest.get(1) != Some(&b'~')
        })
        .collect();
    for node in single {
        let (start, end) = {
            let pos = node.data().sourcepos;
            (pos.start, pos.end)
        };
        let tilde = |at| -> Node<'a> {
            arena.alloc(AstNode::from(comrak::nodes::Ast::new(
                NodeValue::Text("~".into()),
                at,
            )))
        };
        node.insert_before(tilde(start));
        while let Some(child) = node.first_child() {
            node.insert_before(child);
        }
        node.insert_before(tilde(end));
        node.detach();
    }
}

fn allow_formatting_tags<'a>(arena: &'a Arena<'a>, root: Node<'a>) {
    let parents: Vec<Node<'a>> = root
        .descendants()
        .filter(|n| {
            n.children()
                .any(|c| matches!(c.data().value, NodeValue::HtmlInline(_)))
        })
        .collect();
    for parent in parents {
        let mut open: Vec<(String, Node<'a>)> = Vec::new();
        let mut pairs: Vec<(Node<'a>, Node<'a>, NodeValue)> = Vec::new();
        for child in parent.children() {
            let tag = match child.data().value {
                NodeValue::HtmlInline(ref literal) => parse_tag(literal),
                _ => None,
            };
            let Some((closing, name)) = tag else { continue };
            if !closing && matches!(name.as_str(), "br") {
                child.data_mut().value = NodeValue::LineBreak;
            } else if !closing {
                if formatting_tag(&name).is_some() {
                    open.push((name, child));
                }
            } else if open.last().is_some_and(|(n, _)| *n == name) {
                let (_, start) = open.pop().unwrap();
                pairs.push((start, child, formatting_tag(&name).unwrap()));
            }
        }
        // 內層的配對先處理；外層包起來時，內層已經是一個節點。
        for (start, end, value) in pairs {
            let mut ast = comrak::nodes::Ast::new(value, start.data().sourcepos.start);
            ast.sourcepos.end = end.data().sourcepos.end;
            let wrapper: Node<'a> = arena.alloc(AstNode::from(ast));
            start.insert_before(wrapper);
            while let Some(next) = start.next_sibling() {
                if next.same_node(end) {
                    break;
                }
                wrapper.append(next);
            }
            start.detach();
            end.detach();
        }
        allow_styled_tags(parent);
    }
}

/// 可以帶屬性的行內標籤（`<span style="color: red">`、`<font color="red">`、`<a href="…">`…）。
const STYLED_TAGS: &[&str] = &[
    "span", "font", "a", "small", "kbd", "code", "strong", "b", "em", "i", "s", "del",
];

/// 行內 HTML 標籤的名稱與是不是結尾標籤（可以帶屬性）。
fn inline_tag(literal: &str) -> Option<(bool, String)> {
    let inner = literal.trim().strip_prefix('<')?.strip_suffix('>')?;
    let (closing, rest) = match inner.strip_prefix('/') {
        Some(r) => (true, r),
        None => (false, inner),
    };
    let name: String = rest
        .chars()
        .take_while(char::is_ascii_alphanumeric)
        .collect::<String>()
        .to_ascii_lowercase();
    (!name.is_empty() && !rest.trim_end().ends_with('/')).then_some((closing, name))
}

/// 段落裡成對的行內標籤（[`STYLED_TAGS`]）：開頭的標籤整理成安全的寫法（只留允許的屬性，見 raw_html.rs）
/// 再輸出，中間的 Markdown 照常處理。沒有成對的、不在清單裡的照舊不輸出。
fn allow_styled_tags<'a>(parent: Node<'a>) {
    let mut open: Vec<(String, Node<'a>)> = Vec::new();
    let mut pairs: Vec<(Node<'a>, Node<'a>, String)> = Vec::new();
    for child in parent.children() {
        let tag = match child.data().value {
            NodeValue::HtmlInline(ref literal) => inline_tag(literal),
            _ => None,
        };
        let Some((closing, name)) = tag else { continue };
        if !STYLED_TAGS.contains(&name.as_str()) {
            continue;
        }
        if !closing {
            open.push((name, child));
        } else if open.last().is_some_and(|(n, _)| *n == name) {
            let (_, start) = open.pop().unwrap();
            pairs.push((start, child, name));
        }
    }
    for (start, end, name) in pairs {
        let literal = match start.data().value {
            NodeValue::HtmlInline(ref l) => l.clone(),
            _ => continue,
        };
        let close = format!("</{name}>");
        let cleaned = crate::raw_html::clean(&format!("{literal}{close}"));
        // 整理後還是同一個標籤才輸出（被拿掉的就照舊不輸出）。
        let Some(head) = cleaned
            .strip_suffix(&close)
            .filter(|h| h.starts_with(&format!("<{name}")))
        else {
            continue;
        };
        start.data_mut().value = NodeValue::Raw(head.to_string());
        end.data_mut().value = NodeValue::Raw(close);
    }
}

/// 依文件順序收集標題。錨點的產生方式與 comrak 渲染 HTML 時相同，
/// 因此大綱連結一定對得上預覽中的 `id`。
fn collect_headings<'a>(root: Node<'a>) -> Vec<Heading> {
    let mut anchorizer = Anchorizer::new();
    root.descendants()
        .filter_map(|node| {
            let data = node.data();
            let NodeValue::Heading(ref h) = data.value else {
                return None;
            };
            let text = node.collect_text();
            Some(Heading {
                level: h.level,
                id: anchorizer.anchorize(&text),
                text: text.trim().to_string(),
                line: data.sourcepos.start.line,
            })
        })
        .collect()
}

/// 取出文件中讀者實際會看到的文字，區塊之間以換行分隔，供字數統計使用。
fn plain_text<'a>(root: Node<'a>) -> String {
    fn walk<'a>(node: Node<'a>, out: &mut String) {
        match node.data().value {
            NodeValue::FrontMatter(_) | NodeValue::HtmlBlock(_) | NodeValue::HtmlInline(_) => {}
            NodeValue::Text(ref t) => out.push_str(t),
            NodeValue::Code(ref c) => out.push_str(&c.literal),
            NodeValue::CodeBlock(ref c) => out.push_str(&c.literal),
            NodeValue::SoftBreak | NodeValue::LineBreak => out.push(' '),
            ref value => {
                let is_block = value.block();
                for child in node.children() {
                    walk(child, out);
                }
                if is_block {
                    out.push('\n');
                }
            }
        }
    }
    let mut out = String::new();
    walk(root, &mut out);
    out
}

#[cfg(test)]
mod tests {
    use super::{colon_mermaid, is_img_tag, render};
    use crate::RenderOptions;

    #[test]
    fn colon_mermaid_becomes_a_code_block() {
        let text = "# 架構\n\n::: mermaid\ngraph TB\n  a[\"前端\"] --> b[\"後端\"]\n\n    subgraph s[\"服務\"]\n    end\n:::\n\n結尾\n";
        let out = colon_mermaid(text);
        assert_eq!(out.len(), text.len(), "每一行的長度不變");
        assert_eq!(out.lines().count(), text.lines().count());
        assert!(out.contains("``` mermaid\ngraph TB"));
        let html = render(text, &RenderOptions::default()).html;
        assert!(html.contains("language-mermaid"), "{html}");
        assert!(
            html.contains("subgraph s"),
            "空行後面縮排的內容還在同一張圖裡：{html}"
        );
        assert!(!html.contains(":::"), "{html}");
        // 大小寫、沒有空格、縮排三格以內、CRLF。
        for open in [":::mermaid", "::: Mermaid  ", "   ::: mermaid"] {
            let html = render(
                &format!("{open}\r\ngraph TB\r\n:::\r\n"),
                &RenderOptions::default(),
            )
            .html;
            assert!(html.contains("language-mermaid"), "{open}: {html}");
        }
    }

    #[test]
    fn colon_mermaid_leaves_other_text_alone() {
        // 沒有結尾、寫在程式碼區塊裡面、不是 mermaid 的、縮排四格（本來就是程式碼）的：照原樣。
        for text in [
            "::: mermaid\ngraph TB\n",
            "```\n::: mermaid\ngraph TB\n:::\n```\n",
            "~~~~md\n::: mermaid\ngraph TB\n:::\n~~~~\n",
            "::: note\n內容\n:::\n",
            "    ::: mermaid\n    graph TB\n    :::\n",
            "時間 12:::30\n",
        ] {
            assert_eq!(colon_mermaid(text), text, "{text}");
        }
        // 圖裡面有 ``` 的用 ~~~。
        let out = colon_mermaid("::: mermaid\ngraph TB\n```\n:::\n");
        assert!(
            out.starts_with("~~~ mermaid\n") && out.ends_with("~~~\n"),
            "{out}"
        );
        // 中文、表情符號旁邊不會切壞。
        let text = "前言：：：\n::: mermaid\ngraph TB\n  甲[\"😀 入口\"]\n:::\n";
        assert!(render(text, &RenderOptions::default())
            .html
            .contains("language-mermaid"));
    }

    #[test]
    fn img_tag_check_handles_chinese() {
        assert!(is_img_tag("<img src=\"a.png\">"));
        assert!(is_img_tag("<IMG/src=a>"));
        // 切在中文字中間的不能出錯（預覽會整個變空白）。
        for literal in ["<?中文?>", "<中文字>", "<a中文>", "<!中文>", "<im中>"] {
            assert!(!is_img_tag(literal), "{literal}");
        }
    }
}
