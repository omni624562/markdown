use super::*;

/// 從（不壓縮的）ZIP 取出一個檔案。
fn entry(zip: &[u8], name: &str) -> String {
    let mut i = 0;
    while i + 30 <= zip.len() && zip[i..i + 4] == *b"PK\x03\x04" {
        let u16_at = |at: usize| usize::from(u16::from_le_bytes([zip[at], zip[at + 1]]));
        let size = u32::from_le_bytes(zip[i + 18..i + 22].try_into().unwrap()) as usize;
        let name_len = u16_at(i + 26);
        let start = i + 30 + name_len + u16_at(i + 28);
        if &zip[i + 30..i + 30 + name_len] == name.as_bytes() {
            return String::from_utf8_lossy(&zip[start..start + size]).into_owned();
        }
        i = start + size;
    }
    panic!("找不到 {name}");
}

fn export(markdown: &str, images: &HashMap<String, Image>) -> Vec<u8> {
    export_with_math(markdown, images, &HashMap::new())
}

fn export_with_math(
    markdown: &str,
    images: &HashMap<String, Image>,
    math: &HashMap<String, String>,
) -> Vec<u8> {
    let missing = |alt: &str| format!("［圖片：{alt}］");
    markdown_to_docx(
        markdown,
        &Options {
            title: "測試 & <文件>",
            images,
            missing_image: &missing,
            math,
        },
    )
}

fn document(markdown: &str) -> String {
    entry(&export(markdown, &HashMap::new()), "word/document.xml")
}

#[test]
fn package_has_the_required_parts() {
    let zip = export("# 標題\n\n內容", &HashMap::new());
    for part in [
        "[Content_Types].xml",
        "_rels/.rels",
        "word/document.xml",
        "word/styles.xml",
        "word/numbering.xml",
        "word/_rels/document.xml.rels",
    ] {
        entry(&zip, part);
    }
    assert!(
        entry(&zip, "docProps/core.xml").contains("<dc:title>測試 &amp; &lt;文件&gt;</dc:title>")
    );
}

#[test]
fn headings_get_bookmarks_and_internal_links() {
    let doc = document("# 第一章\n\n[跳到第一章](#第一章) [外部](https://example.com/?a=1&b=2)");
    assert!(doc.contains(r#"<w:pStyle w:val="Heading1"/>"#));
    assert!(doc.contains(r#"<w:bookmarkStart w:id="1" w:name="_h1"/>"#));
    assert!(doc.contains(r#"<w:hyperlink w:anchor="_h1">"#));
    assert!(doc.contains(r#"<w:hyperlink r:id="rId3">"#));
    let zip = export("[外部](https://example.com/?a=1&b=2)", &HashMap::new());
    assert!(entry(&zip, "word/_rels/document.xml.rels")
        .contains(r#"Target="https://example.com/?a=1&amp;b=2" TargetMode="External""#));
}

#[test]
fn links_to_chinese_file_names_do_not_break_export() {
    for url in [
        "規格書說明.md",
        "文件/規格書.md",
        "abc規格書.md",
        "a規格書說明.md",
        "ab規格書說明.md",
    ] {
        let doc = document(&format!("[規格]({url}) 結尾"));
        assert!(doc.contains("規格"), "{url}");
        assert!(doc.contains("結尾"), "{url}");
        assert!(!doc.contains("<w:hyperlink"), "{url}：只有網址才做成連結");
    }
    assert!(document("[甲](MAILTO:ming@ado.test)").contains("<w:hyperlink r:id="));
    assert!(document("[甲](HTTP://ado.test/規格)").contains("<w:hyperlink r:id="));
}

#[test]
fn inline_formatting() {
    let doc = document(
        "**粗**、*斜*、~~刪~~、`code`、<u>底線</u>、<mark>螢光</mark>、x<sup>2</sup>、$E=mc^2$",
    );
    for part in [
        "<w:b/>",
        "<w:i/>",
        "<w:strike/>",
        "Consolas",
        r#"<w:u w:val="single"/>"#,
        r#"<w:highlight w:val="yellow"/>"#,
        r#"<w:vertAlign w:val="superscript"/>"#,
        ">E=mc^2<",
    ] {
        assert!(doc.contains(part), "{part}");
    }
}

#[test]
fn soft_breaks_join_chinese_lines() {
    let doc = document("第一行\n第二行\n\nfirst\nsecond");
    let between = |a: &str, b: &str| {
        let i = doc.find(a).unwrap();
        let j = doc.find(b).unwrap();
        doc[i..j].contains(r#"<w:t xml:space="preserve"> </w:t>"#)
    };
    assert!(!between("第一行", "第二行"));
    assert!(between("first", "second"));
}

#[test]
fn lists_tasks_and_numbering() {
    let zip = export(
        "1. 一\n2. 二\n   - 子項目\n\n3) 另一個清單\n\n- [x] 完成\n- [ ] 待辦",
        &HashMap::new(),
    );
    let doc = entry(&zip, "word/document.xml");
    assert!(doc.contains(r#"<w:numPr><w:ilvl w:val="0"/><w:numId w:val="2"/></w:numPr>"#));
    assert!(doc.contains(r#"<w:numPr><w:ilvl w:val="1"/><w:numId w:val="1"/></w:numPr>"#));
    assert!(doc.contains(r#"<w:numId w:val="3"/>"#));
    assert!(doc.contains("☑ ") && doc.contains("☐ "));
    let numbering = entry(&zip, "word/numbering.xml");
    assert!(numbering.contains(r#"<w:num w:numId="3"><w:abstractNumId w:val="1"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="3"/>"#));
}

#[test]
fn quotes_code_tables_and_rules() {
    let doc = document(
        "> 引言\n\n```\nfn main() {}\n\n```\n\n| 名稱 | 數量 |\n|:-:|--:|\n| 蘋果 | 3 |\n\n---",
    );
    assert!(doc.contains(r#"<w:left w:val="single" w:sz="12""#));
    assert!(doc.contains(r#"<w:ind w:left="360"/>"#));
    assert!(doc.contains(r#"w:fill="F6F8FA""#) && doc.contains(">fn main() {}<"));
    assert!(doc.contains("<w:tbl>") && doc.contains("<w:tblHeader/>"));
    assert!(doc.contains(r#"<w:jc w:val="center"/>"#) && doc.contains(r#"<w:jc w:val="right"/>"#));
    assert!(doc.contains(r#"<w:bottom w:val="single" w:sz="6""#));
}

#[test]
fn images_are_embedded_or_described() {
    let mut images = HashMap::new();
    images.insert(
        "圖/a.png".to_owned(),
        Image {
            data: vec![1, 2, 3],
            kind: ImageKind::Png,
            width: 1200,
            height: 800,
        },
    );
    let zip = export(
        "![架構圖](圖/a.png) ![小圖|300](圖/a.png) ![沒有](b.png)",
        &images,
    );
    let doc = entry(&zip, "word/document.xml");
    // 寬 1200 → 縮到 600（EMU = 像素 × 9525）
    assert!(doc.contains(r#"<wp:extent cx="5715000" cy="3810000"/>"#));
    assert!(doc.contains(r#"<wp:extent cx="2857500" cy="1905000"/>"#));
    assert!(doc.contains("［圖片：沒有］"));
    // 同一張圖只放一次
    assert_eq!(entry(&zip, "word/media/image1.png").len(), 3);
    assert_eq!(
        entry(&zip, "word/_rels/document.xml.rels")
            .matches("media/")
            .count(),
        1
    );
}

#[test]
fn alt_sizes() {
    assert_eq!(sized_alt("圖|400"), ("圖", Some(400), None));
    assert_eq!(sized_alt("圖 | 400x300"), ("圖", Some(400), Some(300)));
    assert_eq!(sized_alt("a|b"), ("a|b", None, None));
    assert_eq!(sized_alt("圖|12345"), ("圖|12345", None, None));
    assert_eq!(fit_image(300, 200), (300, 200));
    assert_eq!(fit_image(1200, 800), (600, 400));
}

#[test]
fn footnotes_and_alerts() {
    let doc = document("正文[^1]\n\n[^1]: 註腳內容\n\n> [!NOTE]\n> 提示內容");
    assert!(
        doc.contains(r#"<w:vertAlign w:val="superscript"/></w:rPr><w:t xml:space="preserve">1<"#)
    );
    assert!(doc.contains("註腳內容"));
    assert!(doc.contains(">Note<") && doc.contains("提示內容"));
}

#[test]
fn html_tables_are_exported_as_tables() {
    let doc = document("# 修訂紀錄\n\n<table>\n<thead>\n<tr><th>修訂時間</th><th>修訂紀錄</th></tr>\n</thead>\n<tbody>\n<tr><td>2026/07/21</td><td>初版</td></tr>\n</tbody>\n</table>\n\n後面的段落\n");
    assert!(
        doc.contains("<w:tbl>") && doc.contains("修訂時間") && doc.contains("初版"),
        "{doc}"
    );
    assert!(doc.contains("後面的段落"));
    assert!(!doc.contains("&lt;table"), "{doc}");
}

#[test]
fn deeply_nested_documents_keep_their_text() {
    // 匯出在 2 MB 堆疊的背景執行緒裡做（和桌面版一樣）。
    let export = |markdown: String| {
        std::thread::Builder::new()
            .stack_size(2 << 20)
            .spawn(move || document(&markdown))
            .unwrap()
            .join()
            .unwrap()
    };
    assert!(export(format!("{} 最裡面", ">".repeat(5000))).contains("最裡面"));
    let nested = (0..400).fold("最裡面".to_owned(), |s, i| {
        if i % 2 == 0 {
            format!("*{s}*")
        } else {
            format!("**{s}**")
        }
    });
    assert!(export(nested).contains("最裡面"));
    // 一般的層數照舊。
    assert!(export("> > > 三層 **粗**".into()).contains("<w:b/>"));
}

#[test]
fn a_ragged_html_table_does_not_explode() {
    let n = 3000;
    let html = format!(
        "<table>{}<tr>{}</tr></table>\n\n結尾",
        "<tr><td>a</td></tr>".repeat(n),
        "<td>b</td>".repeat(n)
    );
    let doc = document(&html);
    assert!(doc.contains("結尾"));
    assert!(doc.len() < 10_000_000, "{}", doc.len());
}

#[test]
fn details_keep_their_summary() {
    let doc = document(
        "<details><summary>安裝步驟 &amp; 注意事項</summary>\n\n先下載\n\n</details>\n\n<details>\n<summary>同一塊</summary>\n接著的**內容**\n</details>\n\n<div>其他 HTML</div>",
    );
    // 標題是一行粗體字，內容照常輸出。
    assert!(doc.contains(
        r#"<w:rPr><w:b/></w:rPr><w:t xml:space="preserve">安裝步驟 &amp; 注意事項</w:t>"#
    ));
    assert!(doc.contains(">先下載<"));
    assert!(doc.contains(r#"<w:rPr><w:b/></w:rPr><w:t xml:space="preserve">同一塊</w:t>"#));
    assert!(doc.contains(">接著的<") && doc.contains(">內容<"));
    // 標籤本身、其他 HTML 區塊不輸出。
    assert!(!doc.contains("details") && !doc.contains("其他 HTML"));
}

#[test]
fn alerts_use_their_own_color() {
    let doc = document("> [!WARNING]\n> 先備份\n\n> 一般引言");
    // 標題是粗體、提示的顏色；左邊的框線也是。
    assert!(doc.contains(r#"<w:b/><w:color w:val="9A6700"/>"#));
    assert!(doc.contains(r#"<w:left w:val="single" w:sz="12" w:space="8" w:color="9A6700"/>"#));
    // 一般的引言還是灰色的框線。
    assert!(doc.contains(r#"<w:left w:val="single" w:sz="12" w:space="8" w:color="D0D0D0"/>"#));
}

#[test]
fn formulas_become_word_equations() {
    let inline = "<m:oMath><m:r><m:t>E</m:t></m:r></m:oMath>";
    let block = "<m:oMath><m:f><m:num/><m:den/></m:f></m:oMath>";
    let math = HashMap::from([
        (math_key("E = mc^2", false), inline.to_string()),
        (math_key("\\frac{a}{b}", true), block.to_string()),
        (math_key("壞的", false), "<w:p>不是方程式</w:p>".to_string()),
    ]);
    let doc = entry(
        &export_with_math(
            "質能 $E = mc^2$ 與\n\n$$\n\\frac{a}{b}\n$$\n\n沒換的 $x_1$、$壞的$",
            &HashMap::new(),
            &math,
        ),
        "word/document.xml",
    );
    assert!(doc.contains(r#"xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math""#));
    // 行內的直接放在段落裡，獨立一行的包成置中的方程式段落。
    assert!(doc.contains(&format!("</w:r>{inline}<w:r>")));
    assert!(doc.contains(&format!("<m:oMathPara>{block}</m:oMathPara>")));
    assert!(!doc.contains("E = mc^2") && !doc.contains("frac"));
    // 沒有換好的、內容不是方程式的：保留 TeX 原文。
    assert!(doc.contains(">x_1<") && doc.contains(">壞的<") && !doc.contains("不是方程式"));
}
