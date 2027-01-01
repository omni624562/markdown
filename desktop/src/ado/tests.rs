use super::*;
use serde_json::json;

/// 模擬一台 TFS：只有 /tfs/DefaultCollection 一個集合，connectionData 只接受預覽版號。
fn fake_tfs() -> String {
    use std::io::{Read, Write};
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            let Ok(mut stream) = stream else { return };
            let mut buf = [0u8; 4096];
            let n = stream.read(&mut buf).unwrap_or(0);
            let req = String::from_utf8_lossy(&buf[..n]);
            let target = req.split(' ').nth(1).unwrap_or("");
            let (status, body) = match target {
                t if t.contains("/_apis/connectionData?api-version=5.0-preview") => (
                    "200 OK",
                    r#"{"authenticatedUser":{"providerDisplayName":"王小明"}}"#,
                ),
                t if t.contains("/_apis/connectionData") => ("400 Bad Request", "{}"),
                "/tfs/_apis/projectCollections?api-version=5.0" => {
                    ("200 OK", r#"{"value":[{"name":"DefaultCollection"}]}"#)
                }
                "/tfs/DefaultCollection/_apis/projects?$top=1&api-version=5.0" => {
                    ("200 OK", r#"{"value":[]}"#)
                }
                _ => ("404 Not Found", "{}"),
            };
            let _ = write!(
                stream,
                "HTTP/1.1 {status}\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}",
                body.len()
            );
        }
    });
    base
}

#[test]
fn connects_to_the_only_collection_when_given_the_server_url() {
    let host = fake_tfs();
    let a = connect_at(&format!("{host}/tfs"), "pat").unwrap();
    assert_eq!(a.url, format!("{host}/tfs/DefaultCollection"));
    assert_eq!(a.name, "王小明");
    // 只輸入主機名稱：自動試 /tfs。
    let tries = candidates(&host).unwrap();
    let ok = tries
        .iter()
        .find_map(|b| connect_at(b, "pat").ok())
        .unwrap();
    assert_eq!(ok.url, format!("{host}/tfs/DefaultCollection"));
}

#[test]
fn explains_not_found_after_trying_every_url() {
    let tries = vec!["https://tfs/a".to_string(), "https://tfs".to_string()];
    let e = connect_error(
        &tries,
        vec!["連線失敗：找不到（404），請確認網址".into(); 2],
    );
    assert!(e.contains("https://tfs/a、https://tfs"));
    assert!(e.contains("DefaultCollection"));
    // 有其他錯誤（例如權杖不對）時優先顯示，不要被 404 蓋掉。
    let e = connect_error(
        &tries,
        vec![
            "連線失敗：個人存取權杖無效或已過期".into(),
            "連線失敗：找不到（404），請確認網址".into(),
        ],
    );
    assert_eq!(e, "連線失敗：個人存取權杖無效或已過期");
}

#[test]
fn finds_collection_url_from_pasted_links() {
    assert_eq!(
        candidates("https://tfs.corp.com/tfs/DefaultCollection/").unwrap(),
        [
            "https://tfs.corp.com/tfs/DefaultCollection",
            "https://tfs.corp.com/tfs"
        ]
    );
    assert_eq!(
        candidates("https://dev.azure.com/org/專案/_git/repo?path=/a").unwrap(),
        [
            "https://dev.azure.com/org/專案",
            "https://dev.azure.com/org"
        ]
    );
    assert_eq!(
        candidates("http://tfs:8080").unwrap(),
        ["http://tfs:8080", "http://tfs:8080/tfs"]
    );
    // 網際網路上的伺服器不能用 HTTP（權杖會以明文傳出去）。
    assert!(candidates("http://tfs.example.com/tfs").is_err());
    assert!(candidates("tfs.corp.com").is_err());
}

#[test]
fn base_match_does_not_cross_sibling_paths() {
    let base = "https://tfs.corp.com/tfs/DefaultCollection";
    assert!(starts_with_base(
        "https://TFS.corp.com/tfs/defaultcollection/P/_git/r",
        base
    ));
    assert!(!starts_with_base(
        "https://tfs.corp.com/tfs/DefaultCollection2/P/_git/r",
        base
    ));
    assert!(!starts_with_base(
        "https://evil.com/tfs/DefaultCollection",
        base
    ));
}

#[test]
fn finds_project_and_repo_in_remote() {
    let base = "https://tfs.corp.com/tfs/DC";
    assert_eq!(
        project_and_repo(
            "https://ming@tfs.corp.com/tfs/DC/%E7%94%A2%E5%93%81/_git/web",
            base
        ),
        Some(("%E7%94%A2%E5%93%81".into(), "web".into()))
    );
    assert_eq!(
        project_and_repo("https://other.com/tfs/DC/P/_git/r", base),
        None
    );
    assert_eq!(
        project_and_repo("https://tfs.corp.com/tfs/DC/P", base),
        None
    );
}

#[test]
fn changing_the_server_is_confirmed() {
    // 第一次設定（之前沒有連過）不用問。
    assert_eq!(
        server_change_question(None, "https://ado.test/tfs/DefaultCollection"),
        None
    );
    // 同一台伺服器只換集合（或重新輸入權杖）不用問。
    assert_eq!(
        server_change_question(
            Some("https://ado.test/tfs/DefaultCollection"),
            "https://ADO.test/tfs/Contoso"
        ),
        None
    );
    // 換到別台伺服器（含不同的連接埠、http 與 https）要問，並顯示前後兩台伺服器。
    let q = server_change_question(
        Some("https://ado.test/tfs/DefaultCollection"),
        "https://user:secret@tfs.evil.test:8443/tfs/DefaultCollection",
    )
    .unwrap();
    assert_eq!(q.title, "更換 Azure DevOps 伺服器");
    assert!(q.message.contains("「https://ado.test」"), "{}", q.message);
    assert!(
        q.message.contains("「https://tfs.evil.test:8443」"),
        "{}",
        q.message
    );
    assert!(!q.message.contains("secret"), "{}", q.message);
    assert!(server_change_question(
        Some("https://ado.test/tfs/DefaultCollection"),
        "http://ado.test/tfs/DefaultCollection"
    )
    .is_some());
    assert!(server_change_question(
        Some("https://ado.test/tfs/DefaultCollection"),
        "https://ado.test.evil.test/tfs/DefaultCollection"
    )
    .is_some());
}

#[test]
fn same_server_compares_scheme_host_and_port() {
    let base = "https://tfs.corp.com/tfs/DC";
    assert!(same_server("https://TFS.corp.com/tfs/Other/_git/r", base));
    assert!(!same_server("http://tfs.corp.com/tfs/DC/_git/r", base));
    assert!(!same_server("https://tfs.corp.com:8443/tfs/DC", base));
    assert!(!same_server("https://tfs.corp.com.evil.com/tfs/DC", base));
}

#[test]
fn reads_wiki_revisions() {
    let v = serde_json::json!({ "value": [
        { "commitId": "b2", "comment": " 更新 安裝.md \n", "author": { "name": "王小明", "date": "2026-10-28T02:42:00Z" } },
        { "commitId": "a1", "author": { "name": "陳大文" } },
        { "comment": "沒有 id 的略過" }
    ] });
    assert_eq!(
        revisions_of(&v),
        vec![
            WikiRevision {
                id: "b2".into(),
                author: "王小明".into(),
                date: "2026-10-28T02:42:00Z".into(),
                comment: "更新 安裝.md".into()
            },
            WikiRevision {
                id: "a1".into(),
                author: "陳大文".into(),
                date: String::new(),
                comment: String::new()
            },
        ]
    );
}

#[test]
fn reads_work_item_parents() {
    let new = serde_json::json!({ "id": 5, "fields": { "System.Parent": 2 } });
    assert_eq!(parent_field(&new), Some((5, 2)));
    assert_eq!(
        parent_field(&serde_json::json!({ "id": 5, "fields": {} })),
        None
    );
    let old = serde_json::json!({ "id": 7, "relations": [
        { "rel": "System.LinkTypes.Related", "url": "https://tfs/DC/_apis/wit/workItems/3" },
        { "rel": "System.LinkTypes.Hierarchy-Reverse", "url": "https://tfs/DC/_apis/wit/workItems/4" }
    ] });
    assert_eq!(parent_relation(&old), Some((7, 4)));
    assert_eq!(parent_relation(&serde_json::json!({ "id": 7 })), None);
}

#[test]
fn finds_parents_with_a_link_query() {
    let q = parents_wiql(&[7, 9]);
    assert!(q.contains("[Source].[System.Id] IN (7, 9)"), "{q}");
    assert!(q.contains("'System.LinkTypes.Hierarchy-Reverse'"), "{q}");
    assert!(q.ends_with("MODE (MustContain)"), "{q}");
    // 第一層的列（只有 target）是項目本身；別種連結不算。
    let res = serde_json::json!({ "workItemRelations": [
        { "rel": null, "source": null, "target": { "id": 7 } },
        { "rel": "System.LinkTypes.Hierarchy-Reverse", "source": { "id": 7 }, "target": { "id": 4 } },
        { "rel": "System.LinkTypes.Related", "source": { "id": 9 }, "target": { "id": 3 } },
        { "rel": "System.LinkTypes.Hierarchy-Reverse", "source": { "id": 9 }, "target": { "id": 4 } }
    ] });
    assert_eq!(parent_link_rows(&res), vec![(7, 4), (9, 4)]);
    assert_eq!(parent_link_rows(&serde_json::json!({})), vec![]);
}

#[test]
fn names_wiki_attachments_safely() {
    assert_eq!(attachment_name("截圖 1", "png", 42), "1-42.png");
    assert_eq!(attachment_name("", "jpg", 7), "image-7.jpg");
    assert_eq!(attachment_name("../a b", "png", 1), "a-b-1.png");
    assert_eq!(
        attachment_name("screen_shot-2", "gif", 3),
        "screen_shot-2-3.gif"
    );
}

#[test]
fn reads_latest_wiki_author() {
    let v = serde_json::json!({ "count": 1, "value": [
        { "commitId": "abc", "author": { "name": "王小明", "email": "a@b", "date": "2026-10-28T02:42:00Z" } }
    ] });
    assert_eq!(
        latest_author(&v),
        (Some("王小明".into()), Some("2026-10-28T02:42:00Z".into()))
    );
    assert_eq!(
        latest_author(&serde_json::json!({ "value": [] })),
        (None, None)
    );
    assert_eq!(latest_author(&serde_json::json!({})), (None, None));
}

#[test]
fn builds_create_ops() {
    let item = NewWorkItem {
        project: "P".into(),
        kind: "Bug".into(),
        title: " 登入失敗 ".into(),
        description: Some("<p>步驟</p>".into()),
        assign_to_me: true,
        parent: Some(42),
        ..Default::default()
    };
    let ops = create_ops(&item, "me@corp", "https://tfs/DC/");
    assert_eq!(ops[0]["value"], "登入失敗");
    assert_eq!(ops[1]["path"], "/fields/Microsoft.VSTS.TCM.ReproSteps");
    assert_eq!(ops[2]["value"], "me@corp");
    assert_eq!(
        ops[3]["value"]["url"],
        "https://tfs/DC/_apis/wit/workItems/42"
    );
    let task = NewWorkItem {
        kind: "Task".into(),
        title: "x".into(),
        description: Some("<p>a</p>".into()),
        ..Default::default()
    };
    let ops = create_ops(&task, "me", "https://tfs/DC");
    assert_eq!(ops.len(), 2);
    assert_eq!(ops[1]["path"], "/fields/System.Description");
}

#[test]
fn create_ops_prefer_the_chosen_assignee() {
    // 從團隊成員清單選的帳號優先，不看「指派給我」。
    let item = NewWorkItem {
        kind: "Task".into(),
        title: "x".into(),
        assign_to_me: true,
        assigned_to: Some(" CORP\\00012345 ".into()),
        ..Default::default()
    };
    let ops = create_ops(&item, "00012345", "https://tfs/DC");
    assert_eq!(ops[1]["path"], "/fields/System.AssignedTo");
    assert_eq!(ops[1]["value"], "CORP\\00012345");
    // 空白的等於沒選：照「指派給我」。
    let blank = NewWorkItem {
        assigned_to: Some("  ".into()),
        ..item
    };
    assert_eq!(
        create_ops(&blank, "王小明", "https://tfs/DC")[1]["value"],
        "王小明"
    );
}

#[test]
fn assign_me_uses_name_when_account_has_no_domain() {
    let mut a = Account {
        url: "https://tfs.corp.com/tfs/DC".into(),
        name: " 吳建宏 ".into(),
        account: Some("CORP\\00012345".into()),
    };
    assert_eq!(assign_me(&a), "CORP\\00012345");
    a.account = Some("ming@corp.com".into());
    assert_eq!(assign_me(&a), "ming@corp.com");
    // 只有帳號本身（員工編號）：伺服器認不得，改用顯示名稱。
    a.account = Some("00012345".into());
    assert_eq!(assign_me(&a), "吳建宏");
    a.account = None;
    assert_eq!(assign_me(&a), "吳建宏");
}

#[test]
fn encodes_project_names_in_urls() {
    assert_eq!(encode_segment("My Project"), "My%20Project");
    assert_eq!(encode_segment("專案.wiki"), "%E5%B0%88%E6%A1%88.wiki");
}

#[test]
fn identity_uses_account_or_domain_login() {
    let mut a = Account {
        url: "https://tfs.corp.com/tfs/DefaultCollection".into(),
        name: "王小明".into(),
        account: Some("CORP\\ming".into()),
    };
    assert_eq!(identity_of(&a).unwrap().email, "ming@corp");
    a.account = Some("ming@corp.com".into());
    assert_eq!(identity_of(&a).unwrap().email, "ming@corp.com");
    a.account = None;
    assert_eq!(identity_of(&a).unwrap().email, "王小明@tfs.corp.com");
}

#[test]
fn reads_user_from_connection_data() {
    let data = json!({"authenticatedUser": {"providerDisplayName": "王小明",
        "properties": {"Account": {"$type": "System.String", "$value": "CORP\\ming"}}}});
    assert_eq!(
        user_of(&data),
        Some(("王小明".into(), Some("CORP\\ming".into())))
    );
    let anon = json!({"authenticatedUser": {"providerDisplayName": "Anonymous"}});
    assert_eq!(user_of(&anon), None);
}

#[test]
fn lists_repos_and_project_wikis() {
    let base = "https://tfs.corp.com/tfs/DC";
    let repos = json!({"value": [
        {"name": "web", "remoteUrl": "https://tfs.corp.com/tfs/DC/產品/_git/web", "project": {"name": "產品"}},
        {"name": "old", "remoteUrl": "x", "isDisabled": true, "project": {"name": "產品"}}
    ]});
    let wikis = json!({"value": [
        {"name": "產品.wiki", "type": "projectWiki", "projectId": "p1", "remoteUrl": "https://tfs.corp.com/tfs/DC/產品/_wiki/wikis/產品.wiki"},
        {"name": "docs", "type": "codeWiki", "projectId": "p1"}
    ]});
    let projects = json!({"value": [{"id": "p1", "name": "產品"}]});
    let list = repos_from(base, &repos, &wikis, &projects);
    assert_eq!(list.len(), 2);
    assert_eq!(list[0].name, "web");
    assert!(list[1].wiki);
    assert_eq!(
        list[1].clone_url,
        "https://tfs.corp.com/tfs/DC/%E7%94%A2%E5%93%81/_git/%E7%94%A2%E5%93%81.wiki"
    );
}

#[test]
fn marks_empty_repos_that_have_no_branch_yet() {
    let base = "https://ado.test/tfs/DC";
    let repos = json!({"value": [
        {"name": "web", "remoteUrl": "https://ado.test/tfs/DC/產品/_git/web", "project": {"name": "產品"},
         "defaultBranch": "refs/heads/main"},
        {"name": "新的", "remoteUrl": "https://ado.test/tfs/DC/產品/_git/新的", "project": {"name": "產品"}}
    ]});
    let list = repos_from(base, &repos, &Value::Null, &Value::Null);
    let empty: Vec<_> = list.iter().map(|r| (r.name.as_str(), r.empty)).collect();
    assert_eq!(empty, [("web", false), ("新的", true)]);
}

#[test]
fn builds_the_request_to_create_a_repo_with_the_project_id() {
    assert_eq!(
        create_repo_body("週報", "p1"),
        json!({"name": "週報", "project": {"id": "p1"}})
    );
}

#[test]
fn push_url_drops_the_account_in_the_server_address() {
    assert_eq!(
        push_url(" https://contoso@ado.test/contoso/產品/_git/web "),
        "https://ado.test/contoso/產品/_git/web"
    );
    assert_eq!(
        push_url("https://ado.test/tfs/DC/產品/_git/web"),
        "https://ado.test/tfs/DC/產品/_git/web"
    );
}

#[test]
fn asks_before_replacing_another_origin_only() {
    let target = "https://ado.test/tfs/DC/產品/_git/web";
    // 沒有遠端，或原本就是同一個儲存庫（大小寫、帳號、結尾的斜線不同也算）：不用問。
    assert!(publish_question("產品", "web", "web", None, target).is_none());
    assert!(publish_question(
        "產品",
        "web",
        "web",
        Some("https://me@ADO.test/tfs/DC/產品/_git/web/"),
        target
    )
    .is_none());
    // 原本連到別的地方：要問。
    assert!(publish_question(
        "產品",
        "web",
        "web",
        Some("https://github.com/wang-xiaoming/web.git"),
        target
    )
    .is_some());
}

#[test]
fn lists_wikis_and_page_trees() {
    let wikis = json!({"value": [
        {"id": "w2", "name": "docs", "type": "codeWiki", "projectId": "p1", "repositoryId": "r2",
         "mappedPath": "/docs", "versions": [{"version": "main"}]},
        {"id": "w1", "name": "產品.wiki", "type": "projectWiki", "projectId": "p1", "repositoryId": "r1",
         "mappedPath": "/", "versions": [{"version": "wikiMaster"}], "remoteUrl": "https://tfs/DC/x"},
        {"id": "w3", "name": "壞的", "projectId": "p1"}
    ]});
    let projects = json!({"value": [{"id": "p1", "name": "產品"}]});
    let list = wikis_from(&wikis, &projects);
    assert_eq!(list.len(), 2);
    assert_eq!((list[0].id.as_str(), list[0].code), ("w1", false));
    assert_eq!(list[0].project, "產品");
    assert_eq!(list[1].mapped_path, "/docs");
    assert_eq!(list[1].version.as_deref(), Some("main"));
    let tree = json!({"path": "/", "subPages": [
        {"path": "/首頁", "subPages": []},
        {"path": "/產品", "subPages": [{"path": "/產品/安裝", "id": 12}]}
    ]});
    let pages = page_tree(&tree);
    assert_eq!(pages.len(), 2);
    assert_eq!(pages[1].children[0].path, "/產品/安裝");
    assert_eq!(pages[1].children[0].id, Some(12));
    assert_eq!(pages[0].id, None);
    // 依伺服器上的順序排（和網頁版目錄一樣）；沒有順序的排在後面。
    let ordered = json!({"path": "/", "subPages": [
        {"path": "/C"}, {"path": "/B", "order": 1}, {"path": "/A", "order": 0}
    ]});
    let names: Vec<_> = page_tree(&ordered).into_iter().map(|p| p.path).collect();
    assert_eq!(names, ["/A", "/B", "/C"]);
    assert_eq!(
        wiki_moves_path("p 1", "w1"),
        "/p%201/_apis/wiki/wikis/w1/pagemoves"
    );
    assert_eq!(
        page_move_body("/產品", "/產品", Some(2)),
        json!({"path": "/產品", "newPath": "/產品", "newOrder": 2})
    );
    assert_eq!(
        page_move_body("/A", "/B/A", None),
        json!({"path": "/A", "newPath": "/B/A"})
    );
    assert_eq!(
        wiki_page_by_id_path("p 1", "w1", 1081),
        "/p%201/_apis/wiki/wikis/w1/pages/1081"
    );
    assert_eq!(
        wiki_pages_path("p1", "w1", "/A B", Some("main")),
        "/p1/_apis/wiki/wikis/w1/pages?path=%2FA%20B&versionDescriptor.version=main"
    );
    assert_eq!(image_mime("/.attachments/a.PNG"), Some("image/png"));
    assert_eq!(image_mime("/.attachments/a.svg"), None);
}

#[test]
fn builds_wiql_for_each_search() {
    let mine = WorkItemFilter::default();
    assert!(wiql_for("", &mine, &[])
        .unwrap()
        .contains("[System.AssignedTo] = @Me"));
    assert!(wiql_for("", &mine, &[]).unwrap().contains("'已關閉'"));
    // 編號：剛好是它、以它開頭的，或標題裡有這個數字。
    let by_id = wiql_for("#123", &mine, &[]).unwrap();
    assert!(
        by_id.contains("([System.Id] = 123 OR ([System.Id] >= 1230 AND [System.Id] <= 1239) OR ")
    );
    assert!(by_id.contains("OR [System.Title] CONTAINS '123')"));
    let all = WorkItemFilter {
        person: "".into(),
        state: "all".into(),
        kinds: vec!["Bug".into()],
        projects: vec!["產品".into()],
        ..Default::default()
    };
    let q = wiql_for("登入 bug", &all, CONTENT_FIELDS[0]).unwrap();
    assert!(!q.contains("@Me") && !q.contains("[System.State]"));
    assert!(q.contains("[System.WorkItemType] IN ('Bug')"));
    assert!(q.contains("[System.TeamProject] IN ('產品')"));
    // 每個詞各自要出現在標題或內容裡，順序不拘。
    assert!(
        q.contains("([System.Title] CONTAINS '登入' OR [System.Description] CONTAINS WORDS '登入'")
    );
    assert!(q.contains(
        ") AND ([System.Title] CONTAINS 'bug' OR [System.Description] CONTAINS WORDS 'bug'"
    ));
    assert!(!q.contains("'登入 bug'"));
    assert!(q.contains("[Microsoft.VSTS.Common.AcceptanceCriteria] CONTAINS WORDS"));
    let closed = WorkItemFilter {
        person: " ".into(),
        state: "closed".into(),
        ..Default::default()
    };
    assert!(wiql_for("", &closed, &[])
        .unwrap()
        .contains("[System.State] IN ("));
    let none = WorkItemFilter {
        state: "all".into(),
        ..closed
    };
    assert!(wiql_for("", &none, &[])
        .unwrap()
        .contains("WHERE [System.Id] > 0"));
    assert!(wiql_for("it's", &mine, &[]).unwrap().contains("'it''s'"));
    // 依人與區域。
    let by = WorkItemFilter {
        role: "created".into(),
        person: "王小明".into(),
        areas: vec![" 產品\\前端 ".into(), "".into()],
        ..Default::default()
    };
    let q = wiql_for("", &by, &[]).unwrap();
    assert!(q.contains("[System.CreatedBy] CONTAINS '王小明'"));
    assert!(!q.contains("AssignedTo"));
    assert!(q.contains("([System.AreaPath] UNDER '產品\\前端')"));
    // 幾個人（我的成員）：符合其中一個就算，不看 person；重複與空白的名字略過。
    let team = WorkItemFilter {
        people: vec![
            "王小明".into(),
            " 李大同 ".into(),
            "".into(),
            "王小明".into(),
        ],
        ..Default::default()
    };
    let q = wiql_for("", &team, &[]).unwrap();
    assert!(
        q.contains(
            "([System.AssignedTo] CONTAINS '王小明' OR [System.AssignedTo] CONTAINS '李大同')"
        ),
        "{q}"
    );
    assert!(!q.contains("@Me"));
    // 多選：類型、專案用 IN，區域用 OR；重複與空白的值略過。
    let many = WorkItemFilter {
        kinds: vec!["Bug".into(), "Task".into(), "Bug".into()],
        projects: vec!["A".into(), " ".into(), "B".into()],
        areas: vec!["A\\前端".into(), "B".into()],
        ..Default::default()
    };
    let q = wiql_for("", &many, &[]).unwrap();
    assert!(q.contains("[System.WorkItemType] IN ('Bug', 'Task')"));
    assert!(q.contains("[System.TeamProject] IN ('A', 'B')"));
    assert!(q.contains("([System.AreaPath] UNDER 'A\\前端' OR [System.AreaPath] UNDER 'B')"));
    let me = WorkItemFilter {
        role: "created".into(),
        ..Default::default()
    };
    assert!(wiql_for("", &me, &[])
        .unwrap()
        .contains("[System.CreatedBy] = @Me"));
    // 指定狀態：用 IN 列出來，不再套「進行中」的條件。
    let picked = WorkItemFilter {
        states: vec!["New".into(), "Active".into(), "New".into()],
        ..Default::default()
    };
    let q = wiql_for("", &picked, &[]).unwrap();
    assert!(q.contains("[System.State] IN ('New', 'Active')"));
    assert!(!q.contains("NOT IN"));
}

#[test]
fn lists_states_for_the_filter_in_workflow_order() {
    // 新版：類型定義有 states（含分類）；舊版只有狀態轉換。
    let agile = json!({
        "name": "User Story",
        "states": [
            {"name": "New", "category": "Proposed"},
            {"name": "Active", "category": "InProgress"},
            {"name": "Resolved", "category": "Resolved"},
            {"name": "Closed", "category": "Completed"},
            {"name": "Removed", "category": "Removed"}
        ]
    });
    let old = json!({
        "name": "Task",
        "transitions": {"": [{"to": "To Do"}], "To Do": [{"to": "Doing"}], "Doing": [{"to": "Done"}]}
    });
    assert_eq!(
        type_states(&old),
        vec![
            (0, "To Do".to_string()),
            (1, "Doing".to_string()),
            (3, "Done".to_string())
        ]
    );
    let mut all = type_states(&agile);
    all.extend(type_states(&old));
    // 同名的只列一次（不分大小寫）。
    all.push((1, "active".into()));
    let merged = merge_states(all);
    let names: Vec<&str> = merged.iter().map(|s| s.name.as_str()).collect();
    assert_eq!(
        names,
        ["New", "To Do", "Active", "Doing", "Resolved", "Closed", "Done", "Removed"]
    );
    let closed: Vec<&str> = merged
        .iter()
        .filter(|s| s.closed)
        .map(|s| s.name.as_str())
        .collect();
    assert_eq!(closed, ["Closed", "Done", "Removed"]);
    assert_eq!(
        merged.iter().map(|s| s.stage).collect::<Vec<_>>(),
        [0, 0, 1, 1, 2, 3, 3, 4]
    );
}

#[test]
fn groups_states_by_project_and_kind() {
    let types = json!({"value": [
        {"name": "Task", "states": [{"name": "New", "category": "Proposed"}, {"name": "Done", "category": "Completed"}]},
        {"name": "Test Case", "states": [{"name": "Design", "category": "Proposed"}]},
        {"name": "Bug", "transitions": {"": [{"to": "Active"}], "Active": [{"to": "Closed"}]}},
        {"name": "Empty"}
    ]});
    let sets = kind_states("Contoso", &types);
    // 測試、程式碼檢閱等類型不列；沒有狀態的類型也不列。
    let kinds: Vec<(&str, &str)> = sets
        .iter()
        .map(|s| (s.project.as_str(), s.kind.as_str()))
        .collect();
    assert_eq!(kinds, [("Contoso", "Task"), ("Contoso", "Bug")]);
    let bug: Vec<&str> = sets[1].states.iter().map(|s| s.name.as_str()).collect();
    assert_eq!(bug, ["Active", "Closed"]);
    assert!(sets[0].states[1].closed);
}

#[test]
fn builds_children_query_with_the_same_filter() {
    let f = WorkItemFilter {
        person: "".into(),
        state: "all".into(),
        projects: vec!["Contoso".into()],
        areas: vec!["Contoso\\Billing".into()],
        ..Default::default()
    };
    let q = children_wiql(&[1200002, 42], "", &f, &[]);
    assert!(q.starts_with(
        "SELECT [System.Id] FROM WorkItemLinks WHERE [Source].[System.Id] IN (1200002, 42)"
    ));
    assert!(q.contains("[System.Links.LinkType] = 'System.LinkTypes.Hierarchy-Forward'"));
    // 篩選條件套在子項目（Target）上。
    assert!(q.contains("[Target].[System.TeamProject] IN ('Contoso')"));
    assert!(q.contains("([Target].[System.AreaPath] UNDER 'Contoso\\Billing')"));
    assert!(!q.contains("[Target].[System.State]"), "全部狀態不加條件");
    assert!(q.ends_with("MODE (MustContain)"));
    let mine = children_wiql(&[1], "登入", &WorkItemFilter::default(), CONTENT_FIELDS[1]);
    assert!(mine.contains("[Target].[System.AssignedTo] = @Me"));
    assert!(mine.contains("[Target].[System.State] NOT IN ("));
    assert!(mine.contains("([Target].[System.Title] CONTAINS '登入' OR [Target].[System.Description] CONTAINS WORDS '登入')"));
}

#[test]
fn reads_child_links_from_link_query() {
    let res = json!({"workItemRelations": [
        {"rel": null, "source": null, "target": {"id": 1200002}},
        {"rel": "System.LinkTypes.Hierarchy-Forward", "source": {"id": 1200002}, "target": {"id": 1200011}},
        {"rel": "System.LinkTypes.Hierarchy-Forward", "source": {"id": 1200002}, "target": {"id": 1200010}},
        {"rel": "System.LinkTypes.Related", "source": {"id": 1200002}, "target": {"id": 5}}
    ]});
    assert_eq!(
        child_links(&res),
        vec![(1200011, 1200002), (1200010, 1200002)]
    );
    assert!(child_links(&json!({})).is_empty());
}

#[test]
fn flattens_areas_and_members() {
    let tree = json!({"name": "產品", "children": [
        {"name": "前端", "children": [{"name": "登入"}]},
        {"name": "後端"}
    ]});
    assert_eq!(
        area_paths(&tree),
        ["產品\\前端", "產品\\前端\\登入", "產品\\後端"]
    );
    let members = json!({"value": [
        {"identity": {"displayName": "王小明"}},
        {"displayName": "Amy Lin"},
        {"identity": {"displayName": "[產品]\\Contributors", "isContainer": true}},
        {"identity": {"displayName": " "}}
    ]});
    assert_eq!(member_names(&members), ["王小明", "Amy Lin"]);
}

#[test]
fn searches_wikis() {
    assert_eq!(
        search_base("https://dev.azure.com/acme"),
        "https://almsearch.dev.azure.com/acme"
    );
    assert_eq!(
        search_base("https://acme.visualstudio.com/DefaultCollection"),
        "https://acme.almsearch.visualstudio.com/DefaultCollection"
    );
    assert_eq!(search_base("https://tfs/DC"), "https://tfs/DC");
    let v = json!({"results": [
        {"path": "/產品/安裝-說明.md", "hits": [{"fieldReferenceName": "fileName", "highlights": ["x"]},
            {"fieldReferenceName": "content", "highlights": ["先<highlighthit>安裝</highlighthit>工具"]}]},
        {"path": "/首頁.md"}
    ]});
    let hits = wiki_hits(&v);
    assert_eq!(hits.len(), 2);
    assert_eq!(hits[0].snippet, "先<highlighthit>安裝</highlighthit>工具");
    assert_eq!(hits[1].snippet, "");
}

#[test]
fn reads_text_files() {
    assert_eq!(
        text_of("\u{feff}# 標題".as_bytes().to_vec()).unwrap(),
        "# 標題"
    );
    assert!(text_of(vec![0x89, b'P', b'N', b'G', 0, 0]).is_err());
    assert_eq!(text_of(vec![b'a', 0xff, b'b']).unwrap(), "a\u{fffd}b");
}

#[test]
fn builds_work_item_change() {
    let change = WorkItemChange {
        state: Some("Resolved".into()),
        assign_to_me: true,
        comment: Some("<p>好了</p>".into()),
        rev: Some(7),
        ..Default::default()
    };
    let ops = change_ops(&change, "CORP\\ming");
    assert_eq!(ops.len(), 4);
    assert_eq!(ops[0], json!({"op": "test", "path": "/rev", "value": 7}));
    assert_eq!(ops[1]["path"], "/fields/System.State");
    assert_eq!(ops[2]["value"], "CORP\\ming");
    assert_eq!(ops[3]["path"], "/fields/System.History");
    let empty = WorkItemChange {
        comment: Some("  ".into()),
        ..Default::default()
    };
    assert!(change_ops(&empty, "x").is_empty());
}

#[test]
fn builds_work_item_field_changes() {
    let change = WorkItemChange {
        title: Some("  新標題 ".into()),
        priority: Some(1),
        iteration: Some("P\\Sprint 3".into()),
        tags: Some(vec![
            "UAT".into(),
            " uat ".into(),
            "a;b".into(),
            "".into(),
            "AI 聊天".into(),
        ]),
        rev: Some(3),
        ..Default::default()
    };
    assert!(check_change(&change).is_ok());
    let ops = change_ops(&change, "me");
    assert_eq!(ops[0]["op"], "test");
    assert_eq!(
        ops[1],
        json!({"op": "add", "path": "/fields/System.Title", "value": "新標題"})
    );
    assert_eq!(
        ops[2],
        json!({"op": "add", "path": "/fields/Microsoft.VSTS.Common.Priority", "value": 1})
    );
    assert_eq!(
        ops[3],
        json!({"op": "add", "path": "/fields/System.IterationPath", "value": "P\\Sprint 3"})
    );
    assert_eq!(
        ops[4],
        json!({"op": "add", "path": "/fields/System.Tags", "value": "UAT; a b; AI 聊天"})
    );
    // 日期：設定完成日期、清除開始日期；格式不對的不送出。
    let dates = WorkItemChange {
        finish_date: Some("2026-12-03T16:00:00.000Z".into()),
        start_date: Some(String::new()),
        ..Default::default()
    };
    assert!(check_change(&dates).is_ok());
    let ops = change_ops(&dates, "me");
    assert!(ops
        .contains(&json!({"op": "remove", "path": "/fields/Microsoft.VSTS.Scheduling.StartDate"})));
    assert!(ops.contains(&json!({"op": "add", "path": "/fields/Microsoft.VSTS.Scheduling.FinishDate", "value": "2026-12-03T16:00:00.000Z"})));
    assert!(!ops
        .iter()
        .any(|o| o["path"] == "/fields/Microsoft.VSTS.Scheduling.TargetDate"));
    let bad = WorkItemChange {
        finish_date: Some("12/4".into()),
        ..Default::default()
    };
    assert!(check_change(&bad).is_err());
    // 空的標籤清單：清除所有標籤。
    let clear = WorkItemChange {
        tags: Some(vec![]),
        ..Default::default()
    };
    assert_eq!(change_ops(&clear, "me")[0]["value"], "");
    // 標題不可以是空的或太長；優先順序只能是 1～4。
    let blank = WorkItemChange {
        title: Some("  ".into()),
        ..Default::default()
    };
    assert!(check_change(&blank).is_err());
    let long = WorkItemChange {
        title: Some("字".repeat(MAX_TITLE + 1)),
        ..Default::default()
    };
    assert!(check_change(&long).is_err());
    let ok = WorkItemChange {
        title: Some("字".repeat(MAX_TITLE)),
        ..Default::default()
    };
    assert!(check_change(&ok).is_ok());
    for p in [0, 5] {
        assert!(check_change(&WorkItemChange {
            priority: Some(p),
            ..Default::default()
        })
        .is_err());
    }
}

#[test]
fn builds_long_text_field_changes() {
    let change = WorkItemChange {
        description: Some(" <p>說明</p> ".into()),
        acceptance_criteria: Some("".into()),
        repro_steps: Some("<ol><li>步驟</li></ol>".into()),
        ..Default::default()
    };
    let ops = change_ops(&change, "me");
    assert_eq!(
        ops[0],
        json!({"op": "add", "path": "/fields/System.Description", "value": "<p>說明</p>"})
    );
    // 空字串：清除欄位。
    assert_eq!(
        ops[1],
        json!({"op": "add", "path": "/fields/Microsoft.VSTS.Common.AcceptanceCriteria", "value": ""})
    );
    assert_eq!(ops[2]["path"], "/fields/Microsoft.VSTS.TCM.ReproSteps");
    assert!(change_ops(&WorkItemChange::default(), "me").is_empty());
}

#[test]
fn flattens_iterations() {
    let v = json!({
        "name": "P",
        "children": [
            {"name": "Release 1", "children": [
                {"name": "Sprint 1", "attributes": {"startDate": "2026-10-01T00:00:00Z", "finishDate": "2026-10-14T00:00:00Z"}},
            ]},
            {"name": "Backlog"},
        ]
    });
    let list = iteration_list(&v);
    let paths: Vec<&str> = list.iter().map(|i| i.path.as_str()).collect();
    assert_eq!(
        paths,
        ["P", "P\\Release 1", "P\\Release 1\\Sprint 1", "P\\Backlog"]
    );
    assert_eq!(list[2].start.as_deref(), Some("2026-10-01T00:00:00Z"));
    assert_eq!(list[2].finish.as_deref(), Some("2026-10-14T00:00:00Z"));
    assert_eq!(list[1].start, None);
}

#[test]
fn reads_states_from_transitions() {
    let v = json!({"transitions": {"": [{"to": "New"}], "New": [{"to": "Active"}], "Active": [{"to": "Resolved"}, {"to": "New"}]}});
    let states = states_from_transitions(&v);
    assert_eq!(states, ["New", "Active", "Resolved"]);
}

#[test]
fn orders_states_by_workflow_not_alphabetically() {
    // TFS 2019 的 Task（Agile）：JSON 物件讀進來是依字母排的，要照流程排回來。
    let v = json!({"transitions": {
        "": [{"to": "New"}],
        "Active": [{"to": "Closed"}, {"to": "New"}, {"to": "Removed"}, {"to": "Resolved"}],
        "Closed": [{"to": "Active"}],
        "New": [{"to": "Active"}, {"to": "Closed"}, {"to": "Removed"}],
        "Removed": [{"to": "New"}],
        "Resolved": [{"to": "Active"}, {"to": "Closed"}]
    }});
    assert_eq!(
        states_from_transitions(&v),
        ["New", "Active", "Resolved", "Closed", "Removed"]
    );
    // 新版 API 有分類：依分類排。
    let v = json!({"value": [
        {"name": "Closed", "category": "Completed"},
        {"name": "Removed", "category": "Removed"},
        {"name": "Active", "category": "InProgress"},
        {"name": "New", "category": "Proposed"},
        {"name": "Resolved", "category": "Resolved"}
    ]});
    assert_eq!(
        states_by_category(&v),
        ["New", "Active", "Resolved", "Closed", "Removed"]
    );
}

#[test]
fn reads_work_item_relations() {
    let v = json!({"relations": [
        {"rel": "System.LinkTypes.Hierarchy-Reverse", "url": "https://tfs/DC/_apis/wit/workItems/10", "attributes": {"name": "Parent"}},
        {"rel": "System.LinkTypes.Hierarchy-Forward", "url": "https://tfs/DC/_apis/wit/workItems/11", "attributes": {"name": "Child"}},
        {"rel": "System.LinkTypes.Hierarchy-Forward", "url": "https://tfs/DC/_apis/wit/workItems/11", "attributes": {"name": "Child"}},
        {"rel": "Microsoft.VSTS.Common.TestedBy-Forward", "url": "https://tfs/DC/_apis/wit/workitems/12", "attributes": {"name": "Tested By"}},
        {"rel": "AttachedFile", "url": "https://tfs/DC/_apis/wit/attachments/abc", "attributes": {"name": "a.png"}},
        {"rel": "ArtifactLink", "url": "vstfs:///Git/Commit/x", "attributes": {"name": "Fixed in Commit"}},
        {"rel": "System.LinkTypes.Related", "url": "https://tfs/DC/_apis/wit/workItems/13"}
    ]});
    assert_eq!(
        relation_links(&v),
        vec![
            ("parent", "Parent".to_string(), 10),
            ("child", "Child".to_string(), 11),
            ("other", "Tested By".to_string(), 12),
            ("related", "System.LinkTypes.Related".to_string(), 13),
        ]
    );
    assert!(relation_links(&json!({})).is_empty());
}

#[test]
fn classifies_ping() {
    let ok = r#"{"authenticatedUser":{"providerDisplayName":"王小明"}}"#;
    assert_eq!(ping_of(200, ok).status, "ok");
    assert_eq!(ping_of(200, ok).name.as_deref(), Some("王小明"));
    assert_eq!(ping_of(200, "<html>login</html>").status, "auth");
    assert_eq!(
        ping_of(
            200,
            r#"{"authenticatedUser":{"providerDisplayName":"Anonymous"}}"#
        )
        .status,
        "auth"
    );
    assert_eq!(ping_of(401, "").status, "auth");
    assert_eq!(ping_of(500, "").status, "error");
}

#[test]
fn reads_comments_oldest_first() {
    let v = json!({"comments": [
        {"text": "<p>第二則</p>", "createdBy": {"displayName": "B"}, "createdDate": "2026-10-02T00:00:00Z"},
        {"text": "  ", "createdBy": {"displayName": "空"}, "createdDate": "2026-10-03T00:00:00Z"},
        {"text": "<p>第一則</p>", "createdBy": {"displayName": "A"}, "createdDate": "2026-10-01T00:00:00Z"}
    ]});
    let c = comments_of(&v, false);
    assert_eq!(c.len(), 2);
    assert_eq!((c[0].author.as_str(), c[1].author.as_str()), ("A", "B"));
    assert_eq!(c[0].id, None);
}

#[test]
fn editable_comments_keep_their_id_and_skip_deleted_ones() {
    let v = json!({"comments": [
        {"id": 7, "text": "<p>留著</p>", "createdBy": {"displayName": "A"}, "createdDate": "2026-10-01T00:00:00Z"},
        {"id": 8, "isDeleted": true, "text": "<p>刪掉了</p>", "createdBy": {"displayName": "A"}, "createdDate": "2026-10-02T00:00:00Z"}
    ]});
    let c = comments_of(&v, true);
    assert_eq!(c.len(), 1);
    assert_eq!(c[0].id, Some(7));
}

#[test]
fn reads_tfs_2019_comments() {
    // 5.0-preview.2 的留言用 revisedBy／revisedDate，不是 createdBy／createdDate。
    let v = json!({"totalCount": 2, "comments": [
        {"revision": 5, "text": "<div>已正常顯示</div>", "revisedBy": {"displayName": "怡君", "uniqueName": "DOMAIN\\u1"}, "revisedDate": "2026-10-29T03:00:00Z"},
        {"revision": 3, "text": "<div>請協助確認</div>", "revisedBy": {"displayName": "周雅婷"}, "revisedDate": "2026-10-28T03:00:00Z"}
    ]});
    let c = comments_of(&v, false);
    assert_eq!(
        c.iter()
            .map(|c| (c.author.as_str(), c.created.as_deref()))
            .collect::<Vec<_>>(),
        [
            ("周雅婷", Some("2026-10-28T03:00:00Z")),
            ("怡君", Some("2026-10-29T03:00:00Z"))
        ]
    );
}

#[test]
fn reads_work_item_fields() {
    let v = json!({"id": 42, "fields": {
        "System.Title": "修正登入", "System.State": "Active", "System.WorkItemType": "Bug",
        "System.TeamProject": "產品", "System.AssignedTo": {"displayName": "王小明"},
        "Microsoft.VSTS.TCM.ReproSteps": "<div>步驟</div>", "Microsoft.VSTS.TCM.SystemInfo": "<div>Chrome</div>",
        "System.Reason": "Fixed",
        "System.Tags": "前端; 登入 ;", "Microsoft.VSTS.Common.Priority": 2,
        "System.AreaPath": "產品\\前端"
    }});
    let d = detail_of("https://tfs/DC", &v).unwrap();
    assert_eq!(d.tags, ["前端", "登入"]);
    assert_eq!(d.item.priority, Some(2));
    assert_eq!(d.item.area.as_deref(), Some("產品\\前端"));
    assert_eq!(d.iteration, None);
    assert_eq!(d.item.title, "修正登入");
    assert_eq!(d.item.assigned_to.as_deref(), Some("王小明"));
    assert_eq!(d.details.as_deref(), Some("<div>步驟</div>"));
    assert_eq!(d.system_info.as_deref(), Some("<div>Chrome</div>"));
    assert_eq!(d.reason.as_deref(), Some("Fixed"));
    assert_eq!(
        d.item.web_url,
        "https://tfs/DC/%E7%94%A2%E5%93%81/_workitems/edit/42"
    );
    assert_eq!(
        person(Some(&json!("王小明 <CORP\\ming>"))).as_deref(),
        Some("王小明")
    );
}

#[test]
fn list_items_carry_the_area() {
    // 清單（依區域分組）也要知道區域：一起讀 System.AreaPath。
    assert!(FIELDS.split(',').any(|f| f == "System.AreaPath"));
    let v = json!({"id": 7, "fields": {
        "System.Title": "監控告警規則", "System.State": "Active", "System.WorkItemType": "Task",
        "System.TeamProject": "產品", "System.AreaPath": "產品\\Portal\\監控"
    }});
    let w = item_of("https://tfs/DC", &v).unwrap();
    assert_eq!(w.area.as_deref(), Some("產品\\Portal\\監控"));
    let json = serde_json::to_value(&w).unwrap();
    assert_eq!(json["area"], "產品\\Portal\\監控");
    // 沒有區域（或空白）時是 null。
    let bare = json!({"id": 8, "fields": {"System.Title": "x", "System.AreaPath": " "}});
    assert_eq!(item_of("https://tfs/DC", &bare).unwrap().area, None);
    // 詳細內容的區域只出現一次（和清單共用同一個欄位），JSON 的樣子不變。
    let d = detail_of("https://tfs/DC", &v).unwrap();
    let text = serde_json::to_string(&d).unwrap();
    assert_eq!(text.matches("\"area\":").count(), 1, "{text}");
    assert_eq!(
        serde_json::to_value(&d).unwrap()["area"],
        "產品\\Portal\\監控"
    );
}

#[test]
fn reads_work_item_attachments_newest_first() {
    let v = json!({"relations": [
        {"rel": "AttachedFile", "url": "https://tfs/DC/_apis/wit/attachments/a1", "attributes": {"name": "舊.md", "resourceSize": 512, "resourceCreatedDate": "2026-10-05T06:38:00Z"}},
        {"rel": "System.LinkTypes.Hierarchy-Reverse", "url": "https://tfs/DC/_apis/wit/workItems/7"},
        {"rel": "AttachedFile", "url": "https://tfs/DC/_apis/wit/attachments/b2", "attributes": {"name": " 新.png ", "resourceSize": 2048, "resourceCreatedDate": "2026-10-29T03:00:00Z", "comment": "截圖"}},
        {"rel": "AttachedFile", "url": "https://tfs/DC/_apis/wit/attachments/c3", "attributes": {}}
    ]});
    let list = attachments_of(&v);
    assert_eq!(
        list.iter().map(|a| a.name.as_str()).collect::<Vec<_>>(),
        ["新.png", "舊.md", "c3"]
    );
    assert_eq!(list[0].size, Some(2048));
    assert_eq!(list[0].comment.as_deref(), Some("截圖"));
    assert_eq!(list[2].created, None);
}

#[test]
fn attachment_names_are_safe() {
    assert_eq!(safe_file_name("..\\..\\evil.md"), ".._.._evil.md");
    assert_eq!(safe_file_name("a/b:c?.txt"), "a_b_c_.txt");
    assert_eq!(safe_file_name("報告.md. "), "報告.md");
    assert_eq!(safe_file_name("CON.txt"), "_CON.txt");
    assert_eq!(safe_file_name("com1"), "_com1");
    assert_eq!(safe_file_name("company.txt"), "company.txt");
    assert_eq!(safe_file_name("   "), tr!("附件"));
    assert!(safe_file_name(&"字".repeat(300)).chars().count() <= 150);
}

#[test]
fn only_allowed_attachment_types_open_directly() {
    for name in [
        "規格書.pdf",
        "截圖.PNG",
        "照片.jpeg",
        "說明.md",
        "紀錄.log",
        "報表.xlsx",
        "簡報.pptx",
        "舊版.doc",
        "舊版.XLS",
        "x.pdf.",
        "x.pdf. . ",
        "x.exe.pdf",
    ] {
        assert!(opens_directly(name), "{name} 應該可以直接開啟");
    }
    for name in [
        // ZIP 改在 oMarker 的分頁裡列出內容（見 zip_view），不再交給預設的程式（檔案總管）。
        "原始檔.zip",
        // 會自己執行、安裝或交給其他程式解讀的類型（原本的封鎖清單漏掉的也一樣）。
        "setup.EXE",
        "run.bat. ",
        "x.ps1",
        "x.js",
        "x.rdp",
        "x.RDP",
        "x.rdp.",
        "x.rdp . .",
        "x.msc",
        "x.library-ms",
        "x.searchConnector-ms",
        "x.xll",
        "x.diagcab",
        "x.py",
        "x.pyw",
        "x.docm",
        "x.xlsm",
        "x.pptm",
        "x.appinstaller",
        "x.wsc",
        "x.sct",
        "x.ocx",
        "x.theme",
        "x.website",
        "x.mde",
        "x.html",
        "x.svg",
        // 最後一個副檔名才算。
        "a.pdf.exe",
        "x.pdf .exe",
        // 替代資料流、路徑、控制字元：存成檔案後不一定是看到的樣子。
        "x.pdf:evil.exe",
        "x.pdf::$DATA",
        "x.exe:y.pdf",
        "x.exe::$DATA.pdf",
        "..\\x.pdf",
        "a/x.pdf",
        "x\npdf.pdf",
        "x.pd\u{0}f",
        // 沒有副檔名、副檔名不是剛好那幾個字。
        "noext",
        "README",
        "",
        "...",
        "x. pdf",
        "x.ｐｄｆ",
    ] {
        assert!(!opens_directly(name), "{name:?} 不應該直接開啟");
    }
    assert_eq!(attachment_ext("規格書.PDF").as_deref(), Some("pdf"));
    assert_eq!(attachment_ext("x.rdp. ").as_deref(), Some("rdp"));
    assert_eq!(attachment_ext("x.pdf:evil.exe"), None);
    assert_eq!(attachment_ext("noext"), None);
    // 實際存檔的檔名和檢查的檔名副檔名一樣（結尾的點和空白、保留名稱都處理掉了）。
    for name in ["規格書.pdf. ", "CON.pdf", "a<b>.docx"] {
        assert!(opens_directly(name) && opens_directly(&safe_file_name(name)));
        assert_eq!(attachment_ext(name), attachment_ext(&safe_file_name(name)));
    }
}

#[test]
fn lists_teams_with_the_default_first() {
    let v = json!({"value": [
        {"id": "B", "name": "前端"},
        {"id": "a1", "name": "Portal"},
        {"id": "C", "name": "後端"}
    ]});
    let teams = teams_of(&v, Some("A1"), &["c".to_string()]);
    let names: Vec<&str> = teams.iter().map(|t| t.name.as_str()).collect();
    assert_eq!(names, ["Portal", "前端", "後端"]);
    assert!(teams[0].default);
    // 自己所屬的團隊（編號大小寫不分）。
    let mine: Vec<&str> = teams
        .iter()
        .filter(|t| t.mine)
        .map(|t| t.name.as_str())
        .collect();
    assert_eq!(mine, ["後端"]);
}

#[test]
fn orders_team_iterations_by_start_date() {
    let v = json!({"value": [
        {"id": "2", "name": "Sprint 102", "path": "P\\Sprint 102", "attributes": {"startDate": "2026-10-26T00:00:00Z", "finishDate": "2026-11-06T00:00:00Z", "timeFrame": "current"}},
        {"id": "x", "name": "未排定", "path": "P\\未排定", "attributes": {}},
        {"id": "1", "name": "Sprint 101", "path": "P\\Sprint 101", "attributes": {"startDate": "2026-10-12T00:00:00Z", "timeFrame": "past"}}
    ]});
    let list = team_iterations_of(&v);
    let names: Vec<&str> = list.iter().map(|i| i.name.as_str()).collect();
    assert_eq!(names, ["Sprint 101", "Sprint 102", "未排定"]);
    assert!(list[1].current && !list[0].current);
}

#[test]
fn change_assigns_someone_and_sets_hours() {
    let change = WorkItemChange {
        assigned_to: Some("CORP\\hua".into()),
        remaining: Some(3.5),
        completed: Some(0.0),
        ..Default::default()
    };
    let ops = change_ops(&change, "CORP\\ming");
    let fields: Vec<(String, Value)> = ops
        .iter()
        .map(|op| {
            (
                op["path"].as_str().unwrap().to_string(),
                op["value"].clone(),
            )
        })
        .collect();
    assert!(fields.contains(&("/fields/System.AssignedTo".into(), json!("CORP\\hua"))));
    assert!(fields.contains(&(
        "/fields/Microsoft.VSTS.Scheduling.RemainingWork".into(),
        json!(3.5)
    )));
    assert!(fields.contains(&(
        "/fields/Microsoft.VSTS.Scheduling.CompletedWork".into(),
        json!(0.0)
    )));
    // 空字串是取消指派。
    let none = WorkItemChange {
        assigned_to: Some(String::new()),
        ..Default::default()
    };
    assert_eq!(change_ops(&none, "me")[0]["value"], "");
    // 工時不能是負的。
    let bad = WorkItemChange {
        remaining: Some(-1.0),
        ..Default::default()
    };
    assert!(check_change(&bad).is_err());
}

#[test]
fn reads_team_members_from_old_and_new_servers() {
    // 5.0 以後包在 identity 裡；4.1 直接是身分。停用的帳號不列出，重複的只留一個。
    let v = json!({ "value": [
        { "identity": { "displayName": "王小明", "uniqueName": "CORP\\ming" } },
        { "displayName": "李大同", "uniqueName": "CORP\\tong" },
        { "identity": { "displayName": "已離職", "uniqueName": "CORP\\gone", "inactive": true } },
        { "identity": { "displayName": "王小明", "uniqueName": "corp\\MING" } }
    ]});
    let list = team_members_of(&v);
    let names: Vec<&str> = list.iter().map(|m| m.name.as_str()).collect();
    assert_eq!(names.len(), 2);
    assert!(names.contains(&"王小明") && names.contains(&"李大同"));
    // 有身分編號時帶回來（留言 @ 人用），沒有時是空字串。
    let v = json!({ "value": [{ "identity": { "id": "a1b2", "displayName": "王小明", "uniqueName": "CORP\\ming" } }]});
    assert_eq!(team_members_of(&v)[0].id, "a1b2");
    assert_eq!(list[0].id, "");
}

#[test]
fn reads_people_from_identity_search() {
    // 網域帳號寫成「網域\帳號」；沒有伺服器身分（localId 是空的）的不列出；重複的只留一個。
    let v = json!({ "results": [{ "queryToken": "王", "identities": [
        { "localId": "id-1", "displayName": "王小明", "scopeName": "CORP", "samAccountName": "ming" },
        { "localId": null, "displayName": "沒登入過", "scopeName": "CORP", "samAccountName": "never" },
        { "localId": "", "displayName": "也沒登入過" },
        { "localId": "id-2", "displayName": "Wang Da", "signInAddress": "da@corp.test" },
        { "localId": "ID-1", "displayName": "王小明", "scopeName": "CORP", "samAccountName": "ming" }
    ]}]});
    let list = picked_people(&v);
    assert_eq!(
        list,
        vec![
            TeamMember {
                name: "王小明".into(),
                unique: "CORP\\ming".into(),
                id: "id-1".into(),
                image: String::new(),
            },
            TeamMember {
                name: "Wang Da".into(),
                unique: "da@corp.test".into(),
                id: "id-2".into(),
                image: String::new(),
            },
        ]
    );
    assert!(picked_people(&json!({})).is_empty());
}

#[test]
fn finds_mail_by_display_name() {
    // 名稱要完全一樣；先用 mail，沒有時用像信箱的登入帳號；網域帳號不算信箱。
    let res = |ids: Value| json!({ "results": [{ "identities": ids }] });
    let v = res(json!([
        { "displayName": "王小明二號", "mail": "ming2@contoso.test" },
        { "displayName": "王小明", "scopeName": "CORP", "samAccountName": "ming", "mail": "ming@contoso.test" },
        { "displayName": "王小明", "mail": "MING@contoso.test" }
    ]));
    assert_eq!(mail_of(&v, "王小明").as_deref(), Some("ming@contoso.test"));
    let sign_in =
        res(json!([{ "displayName": "Li Da", "signInAddress": "li@contoso.test", "mail": "" }]));
    assert_eq!(
        mail_of(&sign_in, "li da").as_deref(),
        Some("li@contoso.test")
    );
    // 同名但信箱不同：不猜。
    let two = res(json!([
        { "displayName": "李大同", "mail": "datong@contoso.test" },
        { "displayName": "李大同", "mail": "datong2@contoso.test" }
    ]));
    assert_eq!(mail_of(&two, "李大同"), None);
    // 只有網域帳號、找不到這個人。
    let domain = res(json!([{ "displayName": "李大同", "signInAddress": "CORP\\datong" }]));
    assert_eq!(mail_of(&domain, "李大同"), None);
    assert_eq!(mail_of(&json!({}), "李大同"), None);
}

#[test]
fn new_task_goes_into_the_sprint_with_hours() {
    let task = NewWorkItem {
        kind: "Task".into(),
        title: "寫測試".into(),
        iteration: Some("產品\\Sprint 102".into()),
        remaining: Some(4.0),
        parent: Some(7),
        ..Default::default()
    };
    let ops = create_ops(&task, "me", "https://tfs/DC");
    let paths: Vec<&str> = ops.iter().map(|o| o["path"].as_str().unwrap()).collect();
    assert!(paths.contains(&"/fields/System.IterationPath"));
    assert!(paths.contains(&"/fields/Microsoft.VSTS.Scheduling.RemainingWork"));
    assert_eq!(
        ops.iter()
            .find(|o| o["path"] == "/fields/System.IterationPath")
            .unwrap()["value"],
        "產品\\Sprint 102"
    );
}

#[test]
fn new_item_with_area_priority_tags_activity_and_estimate() {
    let task = NewWorkItem {
        kind: "Task".into(),
        title: "首頁圖片改用延遲載入".into(),
        area: Some("產品\\前端".into()),
        priority: Some(1),
        tags: vec![" 效能 ".into(), "".into(), "前端".into()],
        activity: Some("Development".into()),
        original_estimate: Some(4.0),
        ..Default::default()
    };
    let ops = create_ops(&task, "me", "https://tfs/DC");
    let value = |path: &str| {
        ops.iter()
            .find(|o| o["path"] == path)
            .map(|o| o["value"].clone())
    };
    assert_eq!(value("/fields/System.AreaPath").unwrap(), "產品\\前端");
    assert_eq!(value("/fields/Microsoft.VSTS.Common.Priority").unwrap(), 1);
    assert_eq!(value("/fields/System.Tags").unwrap(), "效能; 前端");
    assert_eq!(
        value("/fields/Microsoft.VSTS.Common.Activity").unwrap(),
        "Development"
    );
    assert_eq!(
        value("/fields/Microsoft.VSTS.Scheduling.OriginalEstimate").unwrap(),
        4.0
    );
    // 剩餘工時沒填：和原始估計一樣。
    assert_eq!(
        value("/fields/Microsoft.VSTS.Scheduling.RemainingWork").unwrap(),
        4.0
    );
    // 不合理的優先順序不送。
    let odd = NewWorkItem {
        priority: Some(9),
        ..Default::default()
    };
    assert!(create_ops(&odd, "me", "https://tfs/DC")
        .iter()
        .all(|o| o["path"] != "/fields/Microsoft.VSTS.Common.Priority"));
}

#[test]
fn type_fields_for_the_create_dialog() {
    let task = serde_json::json!({ "fields": [
        { "referenceName": "System.Title" },
        { "referenceName": "Microsoft.VSTS.Common.Priority" },
        { "referenceName": "Microsoft.VSTS.Common.Activity", "allowedValues": ["Design", "Development"] },
        { "referenceName": "Microsoft.VSTS.Scheduling.OriginalEstimate" },
    ]});
    let f = type_fields(&task, None);
    assert!(f.priority && f.estimate);
    assert_eq!(f.activity.unwrap(), vec!["Design", "Development"]);
    // 另外讀到的可選值優先。
    let f = type_fields(&task, Some(vec!["Testing".into()]));
    assert_eq!(f.activity.unwrap(), vec!["Testing"]);
    // 沒有可選值：用預設的。
    let old = serde_json::json!({ "fieldInstances": [{ "referenceName": "Microsoft.VSTS.Common.Activity" }] });
    assert!(type_fields(&old, Some(vec![]))
        .activity
        .unwrap()
        .contains(&"Development".to_string()));
    // 沒有活動欄位（例如 Bug）：None。
    let bug =
        serde_json::json!({ "fields": [{ "referenceName": "Microsoft.VSTS.Common.Priority" }] });
    assert_eq!(
        type_fields(&bug, None),
        TypeFields {
            priority: true,
            estimate: false,
            activity: None
        }
    );
    assert_eq!(
        allowed_values(&serde_json::json!({ "allowedValues": ["Design", " "] })),
        vec!["Design"]
    );
}

#[test]
fn diagnostics_remove_people_titles_and_server_name() {
    let mut v = serde_json::json!({
        "authenticatedUser": { "providerDisplayName": "王小明" },
        "value": [{
            "id": 42,
            "url": "https://tfs.corp.local/tfs/Coll/_apis/wit/workItems/42",
            "fields": {
                "System.Title": "修正登入",
                "System.State": "Active",
                "System.AssignedTo": { "displayName": "王小明", "uniqueName": "corp\\ming" },
                "System.Description": "<p>聯絡 ming.wang@corp.com</p>",
                "System.Tags": "寄給 ming.wang@corp.com"
            }
        }]
    });
    diagnose::anonymize(&mut v, "https://tfs.corp.local/tfs/Coll");
    let text = v.to_string();
    for secret in [
        "王小明",
        "修正登入",
        "ming.wang",
        "corp.com",
        "tfs.corp.local",
        "corp\\\\ming",
    ] {
        assert!(!text.contains(secret), "還留著「{secret}」：{text}");
    }
    let fields = &v["value"][0]["fields"];
    assert_eq!(fields["System.State"], "Active", "狀態等結構照留");
    assert_eq!(v["value"][0]["id"], 42);
    assert!(v["value"][0]["url"]
        .as_str()
        .unwrap()
        .starts_with("https://tfs.example/tfs/Coll/"));
    assert!(
        fields["System.Title"].as_str().unwrap().contains('4'),
        "標題只留長度"
    );
}

#[test]
fn diagnostics_keep_only_known_work_item_fields() {
    let mut v = serde_json::json!({
        "value": [{
            "id": 42,
            "url": "https://TFS.Corp.Local/tfs/Coll/_apis/wit/workItems/42",
            "fields": {
                "System.Id": 42,
                "System.WorkItemType": "Bug",
                "System.State": "Active",
                "System.CreatedDate": "2026-01-02T03:04:05Z",
                "System.AreaPath": "產品\\前端",
                "System.IterationPath": "產品\\Sprint 5",
                "System.TeamProject": "產品",
                "System.Tags": "客戶回報; 登入",
                "Microsoft.VSTS.TCM.SystemInfo": "王小明的電腦",
                "Custom.Customer": "Contoso 銀行",
                "Custom.Owner": { "displayName": "李大同", "descriptor": "aad.abc" },
                "Microsoft.VSTS.Common.ClosedBy": { "displayName": "陳美玲", "uniqueName": "corp\\meiling" },
                "Microsoft.VSTS.Scheduling.RemainingWork": 3.5
            },
            "relations": [{
                "rel": "AttachedFile",
                "url": "https://tfs.corp.local/tfs/Coll/_apis/wit/attachments/abc",
                "attributes": { "name": "客戶名單.xlsx", "comment": "張志豪提供", "resourceSize": 1234 }
            }]
        }],
        "teams": [{ "id": "t1", "name": "產品團隊", "description": "負責 Contoso 銀行的專案" }],
        "pages": [{ "id": 7, "path": "/產品/客戶名單" }],
        "states": [{ "name": "Active", "category": "InProgress" }]
    });
    diagnose::anonymize(&mut v, "https://tfs.corp.local/tfs/Coll");
    let text = v.to_string();
    for secret in [
        "前端",
        "Sprint 5",
        "客戶回報",
        "王小明",
        "Contoso",
        "李大同",
        "陳美玲",
        "meiling",
        "客戶名單",
        "張志豪",
        "tfs.corp.local",
        "TFS.Corp.Local",
    ] {
        assert!(!text.contains(secret), "還留著「{secret}」：{text}");
    }
    let item = &v["value"][0];
    let fields = &item["fields"];
    // 看得出結構的照留。
    assert_eq!(fields["System.Id"], 42);
    assert_eq!(fields["System.WorkItemType"], "Bug");
    assert_eq!(fields["System.State"], "Active");
    assert_eq!(fields["System.CreatedDate"], "2026-01-02T03:04:05Z");
    assert_eq!(fields["Microsoft.VSTS.Scheduling.RemainingWork"], 3.5);
    assert_eq!(item["relations"][0]["rel"], "AttachedFile");
    assert_eq!(item["relations"][0]["attributes"]["resourceSize"], 1234);
    assert!(item["url"]
        .as_str()
        .unwrap()
        .starts_with("https://tfs.example/"));
    assert_eq!(
        v["states"][0]["name"], "Active",
        "狀態的名稱是結構，不是公司的資料"
    );
    assert_eq!(v["teams"][0]["id"], "t1");
}

#[test]
fn api_version_maps_to_server_release() {
    assert!(diagnose::server_of("5.0").contains("2019"));
    assert!(diagnose::server_of("6.0").contains("2020"));
    assert!(diagnose::server_of("4.1").contains("2018"));
    assert!(diagnose::server_of("2.0").contains("2017"));
}

#[test]
fn wiki_file_paths_become_page_paths() {
    // 專案 Wiki：`-` 是空白、`%2D` 是 `-`；附件、.order、不是 .md 的不算。
    assert_eq!(
        page_of_git_path("/產品/安裝-說明.md", "/").as_deref(),
        Some("/產品/安裝 說明")
    );
    assert_eq!(
        page_of_git_path("/A%2DB/C%3A.md", "/").as_deref(),
        Some("/A-B/C:")
    );
    assert_eq!(page_of_git_path("/產品.MD", "/").as_deref(), Some("/產品"));
    assert_eq!(page_of_git_path("/.attachments/圖.png", "/"), None);
    assert_eq!(page_of_git_path("/產品/.order", "/"), None);
    assert_eq!(page_of_git_path("/.order", "/"), None);
    // 程式碼 Wiki：只看 Wiki 所在的資料夾（不分大小寫），路徑從那裡算起。
    assert_eq!(
        page_of_git_path("/Docs/Guide/Start.md", "/docs").as_deref(),
        Some("/Guide/Start")
    );
    assert_eq!(page_of_git_path("/src/readme.md", "/docs"), None);
    assert_eq!(page_of_git_path("/docs.md", "/docs"), None);
}

#[test]
fn lists_wiki_page_files_from_repository_items() {
    // 資料夾、附件、.order 不算；頁面路徑依 Wiki 的規則轉換，帶著內容的編號。
    let v = json!({ "value": [
        { "path": "/", "isFolder": true, "gitObjectType": "tree", "objectId": "t0" },
        { "path": "/產品", "isFolder": true, "gitObjectType": "tree", "objectId": "t1" },
        { "path": "/產品.md", "gitObjectType": "blob", "objectId": "b1" },
        { "path": "/產品/安裝-說明.md", "gitObjectType": "blob", "objectId": "b2" },
        { "path": "/產品/.order", "gitObjectType": "blob", "objectId": "b3" },
        { "path": "/.attachments/圖.png", "gitObjectType": "blob", "objectId": "b4" },
        { "path": "/沒有編號.md", "gitObjectType": "blob" }
    ]});
    assert_eq!(
        wiki_page_files(&v, "/"),
        vec![
            (
                "/產品".to_string(),
                "/產品.md".to_string(),
                "b1".to_string()
            ),
            (
                "/產品/安裝 說明".to_string(),
                "/產品/安裝-說明.md".to_string(),
                "b2".to_string()
            ),
        ]
    );
    // 程式碼 Wiki：只看 Wiki 所在的資料夾。
    let code = json!({ "value": [
        { "path": "/docs/Start.md", "gitObjectType": "blob", "objectId": "c1" },
        { "path": "/src/readme.md", "gitObjectType": "blob", "objectId": "c2" }
    ]});
    assert_eq!(
        wiki_page_files(&code, "/docs"),
        vec![(
            "/Start".to_string(),
            "/docs/Start.md".to_string(),
            "c1".to_string()
        )]
    );
}

#[test]
fn reads_changed_wiki_pages_of_a_commit() {
    let v = json!({ "changes": [
        { "item": { "path": "/產品", "gitObjectType": "tree" }, "changeType": "edit" },
        { "item": { "path": "/產品/安裝.md", "gitObjectType": "blob" }, "changeType": "edit" },
        { "item": { "path": "/產品/新頁面.md", "gitObjectType": "blob" }, "changeType": "add" },
        { "item": { "path": "/舊頁面.md", "gitObjectType": "blob" }, "changeType": "delete" },
        { "item": { "path": "/改名後.md", "gitObjectType": "blob" }, "changeType": "edit, rename" },
        { "item": { "path": "/產品/.order", "gitObjectType": "blob" }, "changeType": "edit" },
        { "item": { "path": "/產品/安裝.md" }, "changeType": "edit" }
    ]});
    assert_eq!(
        changed_pages(&v, "/"),
        vec![
            ("/產品/安裝".to_string(), "edit".to_string()),
            ("/產品/新頁面".to_string(), "add".to_string()),
            ("/舊頁面".to_string(), "delete".to_string()),
            ("/改名後".to_string(), "rename".to_string()),
        ]
    );
    assert!(changed_pages(&json!({}), "/").is_empty());
}

#[test]
fn builds_link_ops() {
    let rel = |rel: &str, id: u64| json!({"rel": rel, "url": format!("https://tfs/DC/_apis/wit/workItems/{id}")});
    let relations = vec![
        rel("System.LinkTypes.Hierarchy-Reverse", 10),
        rel("System.LinkTypes.Related", 20),
        json!({"rel": "AttachedFile", "url": "https://tfs/DC/_apis/wit/attachments/x"}),
        rel("System.LinkTypes.Hierarchy-Forward", 30),
    ];
    // 換上層：拿掉原本的上層，加新的；移除相關 #20；加子項目 #31（#30 已經有了不重複加）。
    let change = WorkItemChange {
        parent: Some(11),
        links_add: vec![
            LinkChange {
                kind: "child".into(),
                id: 31,
            },
            LinkChange {
                kind: "child".into(),
                id: 30,
            },
        ],
        links_remove: vec![LinkChange {
            kind: "related".into(),
            id: 20,
        }],
        ..Default::default()
    };
    let ops = link_ops(&change, &relations, "https://tfs/DC/", 42).unwrap();
    assert_eq!(
        ops[0],
        json!({"op": "remove", "path": "/relations/1"}),
        "由後往前移除"
    );
    assert_eq!(ops[1], json!({"op": "remove", "path": "/relations/0"}));
    assert_eq!(ops[2]["value"]["rel"], "System.LinkTypes.Hierarchy-Reverse");
    assert_eq!(
        ops[2]["value"]["url"],
        "https://tfs/DC/_apis/wit/workItems/11"
    );
    assert_eq!(
        ops[3]["value"]["url"],
        "https://tfs/DC/_apis/wit/workItems/31"
    );
    assert_eq!(ops.len(), 4);
    // 移除上層（0）：只有移除。
    let none = WorkItemChange {
        parent: Some(0),
        ..Default::default()
    };
    assert_eq!(
        link_ops(&none, &relations, "https://tfs/DC", 42).unwrap(),
        vec![json!({"op": "remove", "path": "/relations/0"})]
    );
    // 連到自己、看不懂的種類：不接受。
    let me = WorkItemChange {
        parent: Some(42),
        ..Default::default()
    };
    assert!(link_ops(&me, &relations, "https://tfs/DC", 42).is_err());
    let odd = WorkItemChange {
        links_add: vec![LinkChange {
            kind: "cousin".into(),
            id: 1,
        }],
        ..Default::default()
    };
    assert!(link_ops(&odd, &relations, "https://tfs/DC", 42).is_err());
}

#[test]
fn attaches_uploaded_files_from_this_server_only() {
    let change = WorkItemChange {
        attachments: Some(vec![
            "https://tfs.corp.com/tfs/DC/_apis/wit/attachments/1a2b?fileName=log.txt".into(),
        ]),
        ..Default::default()
    };
    assert!(check_attachments(&change, "https://tfs.corp.com/tfs/DC/").is_ok());
    let ops = change_ops(&change, "me");
    assert_eq!(ops.len(), 1);
    assert_eq!(ops[0]["path"], "/relations/-");
    assert_eq!(ops[0]["value"]["rel"], "AttachedFile");
    // 別台伺服器、或不是附件的網址：不接受。
    for url in [
        "https://evil.example/tfs/DC/_apis/wit/attachments/1",
        "https://tfs.corp.com/tfs/DC/_apis/git/repositories/x",
        "https://tfs.corp.com/tfs/DCX/_apis/wit/attachments/1",
    ] {
        let bad = WorkItemChange {
            attachments: Some(vec![url.into()]),
            ..Default::default()
        };
        assert!(
            check_attachments(&bad, "https://tfs.corp.com/tfs/DC").is_err(),
            "{url}"
        );
    }
}

#[test]
fn replaces_an_attachment_by_removing_the_old_one() {
    let relations = vec![
        json!({"rel": "System.LinkTypes.Related", "url": "https://tfs/DC/_apis/wit/workItems/7"}),
        json!({"rel": "AttachedFile", "url": "https://tfs/DC/_apis/wit/attachments/AAA", "attributes": {"name": "報表.xlsx"}}),
        json!({"rel": "AttachedFile", "url": "https://tfs/DC/_apis/wit/attachments/bbb", "attributes": {"name": "其他.xlsx"}}),
    ];
    let change = WorkItemChange {
        attachments: Some(vec!["https://tfs/DC/_apis/wit/attachments/ccc".into()]),
        attachments_remove: vec![
            "https://tfs/DC/_apis/wit/attachments/aaa?fileName=%E5%A0%B1.xlsx".into(),
        ],
        links_remove: vec![LinkChange {
            kind: "related".into(),
            id: 7,
        }],
        ..Default::default()
    };
    // 比對網址不分大小寫、不看參數；和其他移除的關聯一起由後往前。
    assert_eq!(
        link_ops(&change, &relations, "https://tfs/DC", 42).unwrap(),
        vec![
            json!({"op": "remove", "path": "/relations/1"}),
            json!({"op": "remove", "path": "/relations/0"}),
        ]
    );
    // 原本的附件已經不在：不更新。
    let gone = WorkItemChange {
        attachments_remove: vec!["https://tfs/DC/_apis/wit/attachments/zzz".into()],
        ..Default::default()
    };
    assert!(link_ops(&gone, &relations, "https://tfs/DC", 42).is_err());
}

#[test]
fn keeps_the_comment_of_a_replaced_attachment() {
    let relations = vec![
        json!({"rel": "AttachedFile", "url": "https://tfs/DC/_apis/wit/attachments/AAA", "attributes": {"name": "報表.xlsx", "comment": "第二版測試結果"}}),
        json!({"rel": "AttachedFile", "url": "https://tfs/DC/_apis/wit/attachments/bbb", "attributes": {"name": "其他.xlsx"}}),
    ];
    let change = WorkItemChange {
        attachments: Some(vec![
            "https://tfs/DC/_apis/wit/attachments/new1".into(),
            "https://tfs/DC/_apis/wit/attachments/new2".into(),
        ]),
        attachments_remove: vec![
            "https://tfs/DC/_apis/wit/attachments/aaa?fileName=x".into(),
            "https://tfs/DC/_apis/wit/attachments/bbb".into(),
        ],
        ..Default::default()
    };
    let mut ops = change_ops(&change, "me");
    carry_attachment_comments(&mut ops, &change, &relations);
    assert_eq!(
        ops[0]["value"]["url"],
        "https://tfs/DC/_apis/wit/attachments/new1"
    );
    assert_eq!(
        ops[0]["value"]["attributes"],
        json!({"comment": "第二版測試結果"})
    );
    // 原本沒有註解：不加。
    assert!(ops[1]["value"].get("attributes").is_none());
}

#[test]
fn reads_work_item_history() {
    let res = json!({"value": [
        // 建立：系統欄位以外的都列出來。
        {"rev": 1, "revisedBy": {"displayName": "王小明"}, "fields": {
            "System.Rev": {"newValue": 1},
            "System.ChangedDate": {"newValue": "2026-10-01T01:00:00Z"},
            "System.ChangedBy": {"newValue": "王小明 <CORP\\ming>"},
            "System.State": {"newValue": "New"},
            "System.Title": {"newValue": "登入失敗"},
            "System.Description": {"newValue": "<p>很長的說明</p>"}
        }},
        // 只改了系統欄位：略過。
        {"rev": 2, "fields": {"System.Rev": {"oldValue": 1, "newValue": 2}, "System.Watermark": {"oldValue": 5, "newValue": 6}}},
        // 改狀態、指派，加留言、加關聯、移除附件。
        {"rev": 3, "revisedBy": {"displayName": "李大同"}, "revisedDate": "9999-01-01T00:00:00Z", "fields": {
            "System.ChangedDate": {"oldValue": "2026-10-01T01:00:00Z", "newValue": "2026-10-02T03:00:00Z"},
            "System.AssignedTo": {"oldValue": {"displayName": "王小明"}, "newValue": "李大同 <CORP\\tong>"},
            "System.State": {"oldValue": "New", "newValue": "Active"},
            "Microsoft.VSTS.Scheduling.RemainingWork": {"oldValue": 4.0, "newValue": 2.5},
            "System.History": {"newValue": "<p>開始處理</p>"}
        }, "relations": {
            "added": [{"rel": "System.LinkTypes.Hierarchy-Reverse", "url": "https://tfs/DC/_apis/wit/workItems/42", "attributes": {"name": "Parent"}}],
            "removed": [{"rel": "AttachedFile", "url": "https://tfs/DC/_apis/wit/attachments/x", "attributes": {"name": "log.txt"}}]
        }}
    ]});
    let list = work_item_revisions(&res);
    assert_eq!(list.len(), 2, "只改了系統欄位的那次略過");
    // 最新的在前。
    let latest = &list[0];
    assert_eq!(latest.rev, 3);
    assert_eq!(latest.author, "李大同");
    assert_eq!(latest.date.as_deref(), Some("2026-10-02T03:00:00Z"));
    assert_eq!(
        latest
            .fields
            .iter()
            .map(|f| f.field.as_str())
            .collect::<Vec<_>>(),
        [
            "System.State",
            "System.AssignedTo",
            "Microsoft.VSTS.Scheduling.RemainingWork"
        ],
        "常看的欄位排前面"
    );
    assert_eq!(latest.fields[1].old.as_deref(), Some("王小明"));
    assert_eq!(
        latest.fields[1].new.as_deref(),
        Some("李大同"),
        "人只留名字"
    );
    assert_eq!(latest.fields[2].new.as_deref(), Some("2.5"));
    assert_eq!(latest.comment.as_deref(), Some("<p>開始處理</p>"));
    assert_eq!(
        latest.added,
        vec![RevisionLink {
            kind: "parent",
            id: Some(42),
            name: "Parent".into(),
            url: None,
        }]
    );
    assert_eq!(
        latest.removed,
        vec![RevisionLink {
            kind: "attachment",
            id: None,
            name: "log.txt".into(),
            url: Some("https://tfs/DC/_apis/wit/attachments/x".into()),
        }]
    );
    let created = &list[1];
    assert_eq!(created.author, "王小明");
    let desc = created
        .fields
        .iter()
        .find(|f| f.field == "System.Description")
        .unwrap();
    assert!(desc.long && desc.new.is_none(), "長文字只標出有修改");
    assert!(work_item_revisions(&json!({})).is_empty());
}

#[test]
fn deletes_work_items_to_the_recycle_bin_only() {
    let url = work_item_delete_url("https://ado.test/tfs/DefaultCollection", 1001);
    assert_eq!(
        url,
        format!("https://ado.test/tfs/DefaultCollection/_apis/wit/workitems/1001?api-version={API_VERSION}")
    );
    // 永久刪除（跳過回收筒）要帶 destroy=true：一定不能出現。
    assert!(!url.contains("destroy"));
}

#[test]
fn restores_work_items_from_the_recycle_bin() {
    assert_eq!(
        work_item_restore_url("https://ado.test/tfs/DefaultCollection", "產品 團隊", 1001),
        format!("https://ado.test/tfs/DefaultCollection/%E7%94%A2%E5%93%81%20%E5%9C%98%E9%9A%8A/_apis/wit/recyclebin/1001?api-version={API_VERSION}")
    );
}

#[test]
fn work_item_detail_reads_planning_fields() {
    let v = json!({"id": 1002, "rev": 7, "fields": {
        "System.Title": "串接登入 API", "System.State": "Closed", "System.WorkItemType": "Task",
        "System.TeamProject": "產品",
        "Microsoft.VSTS.Common.Activity": "Development",
        "Microsoft.VSTS.Scheduling.OriginalEstimate": 4,
        "Microsoft.VSTS.Scheduling.CompletedWork": 1.560278,
        "Microsoft.VSTS.Scheduling.RemainingWork": 0,
        "Microsoft.VSTS.Build.IntegrationBuild": "20261203.4"
    }});
    let d = detail_of("https://ado.test/c", &v).unwrap();
    assert_eq!(d.activity.as_deref(), Some("Development"));
    assert_eq!(d.original_estimate, Some(4.0));
    assert_eq!(d.integration_build.as_deref(), Some("20261203.4"));
    // 剩餘、已完成工時和清單共用同一個欄位；0 也是有填。
    assert_eq!(
        (d.item.remaining, d.item.completed),
        (Some(0.0), Some(1.560278))
    );
    let out = serde_json::to_value(&d).unwrap();
    assert_eq!(out["activity"], "Development");
    assert_eq!(out["originalEstimate"], 4.0);
    assert_eq!(out["completed"], 1.560278);
    assert_eq!(out["remaining"], 0.0);
    assert_eq!(out["integrationBuild"], "20261203.4");
    // 這個類型沒有這些欄位（例如 Epic）、沒有填或是空白：都是 null，前端不顯示。
    let bare = json!({"id": 201, "fields": {
        "System.Title": "登入與註冊", "System.WorkItemType": "Epic", "System.TeamProject": "產品",
        "Microsoft.VSTS.Common.Activity": " ", "Microsoft.VSTS.Build.IntegrationBuild": ""
    }});
    let d = detail_of("https://ado.test/c", &bare).unwrap();
    assert_eq!(
        (d.activity, d.original_estimate, d.integration_build),
        (None, None, None)
    );
    assert_eq!((d.item.remaining, d.item.completed), (None, None));
    let out = serde_json::to_value(detail_of("https://ado.test/c", &bare).unwrap()).unwrap();
    assert!(out["activity"].is_null() && out["originalEstimate"].is_null());
    assert!(out["integrationBuild"].is_null());
}

#[test]
fn work_items_carry_hours_when_the_process_has_them() {
    let v = json!({"id": 1002, "fields": {
        "System.Title": "串接登入 API", "System.State": "Active", "System.WorkItemType": "Task",
        "System.TeamProject": "產品",
        "Microsoft.VSTS.Scheduling.RemainingWork": 4.5, "Microsoft.VSTS.Scheduling.CompletedWork": 2
    }});
    let w = item_of("https://ado.test/c", &v).unwrap();
    assert_eq!((w.remaining, w.completed), (Some(4.5), Some(2.0)));
    let out = serde_json::to_value(&w).unwrap();
    assert_eq!(out["remaining"], 4.5);
    // 沒有工時（Basic 流程、User Story）：不輸出這兩個欄位。
    let bare =
        json!({"id": 201, "fields": {"System.Title": "登入與註冊", "System.TeamProject": "產品"}});
    let out = serde_json::to_value(item_of("https://ado.test/c", &bare).unwrap()).unwrap();
    assert!(out.get("remaining").is_none() && out.get("completed").is_none());
    // 欄位從多到少：最後一組只剩基本欄位（流程範本沒有工時、優先順序時用）。
    let sets = field_sets();
    assert!(sets[0].contains(REMAINING) && sets[0].contains(COMPLETED));
    assert!(sets[1].contains(REMAINING) && !sets[1].contains(COMPLETED));
    assert_eq!(sets[4], FIELDS);
    // 目標日期排在工時前面：沒有工時的流程範本（Scrum、Basic）也讀得到目標日期。
    assert!(sets[2].contains(TARGET_DATE) && !sets[2].contains(REMAINING));
    assert!(!sets[3].contains(TARGET_DATE));
}

#[test]
fn work_items_carry_the_target_date() {
    let v = json!({"id": 7, "fields": {
        "System.Title": "部署到正式環境", "System.State": "Active", "System.WorkItemType": "Task",
        "System.TeamProject": "產品", "Microsoft.VSTS.Scheduling.TargetDate": "2026-12-04T14:00:00Z"
    }});
    let w = item_of("https://ado.test/c", &v).unwrap();
    assert_eq!(w.target_date.as_deref(), Some("2026-12-04T14:00:00Z"));
    assert_eq!(
        serde_json::to_value(&w).unwrap()["targetDate"],
        "2026-12-04T14:00:00Z"
    );
    let bare = json!({"id": 8, "fields": {"System.Title": "寫文件", "System.TeamProject": "產品"}});
    let out = serde_json::to_value(item_of("https://ado.test/c", &bare).unwrap()).unwrap();
    assert!(out.get("targetDate").is_none());
}

#[test]
fn builds_the_due_query() {
    let q = due_wiql("2026-12-08").unwrap();
    // 只查指派給我、還沒結束的（和清單同一組「結束」狀態），有目標日期、在指定的日期以前。
    assert!(q.contains("[System.AssignedTo] = @Me"));
    assert!(q.contains("[System.State] NOT IN ('Closed', 'Done', 'Removed'"));
    assert!(q.contains("'已關閉'"));
    assert!(q.contains("[Microsoft.VSTS.Scheduling.TargetDate] <> ''"));
    assert!(q.contains("[Microsoft.VSTS.Scheduling.TargetDate] <= '2026-12-08'"));
    assert!(q.ends_with("ORDER BY [Microsoft.VSTS.Scheduling.TargetDate] ASC"));
    assert!(!q.contains("CreatedBy"));
    // 不是日期的不查（也不會被塞進別的條件）。
    assert_eq!(due_wiql("2026-12-08' OR 1=1"), None);
    assert_eq!(due_wiql("2026-12-8"), None);
    assert_eq!(due_wiql(""), None);
}

#[test]
fn builds_the_sprint_query() {
    let q = sprint_wiql("產品", "產品\\Sprint 24", &[]);
    // 整個團隊的（不限指派給誰、不限狀態），反覆項目剛好是這個 Sprint 的。
    assert_eq!(
        q,
        "SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = '產品' AND [System.IterationPath] = '產品\\Sprint 24' ORDER BY [System.Id] ASC"
    );
    assert!(!q.contains("AssignedTo"));
    // 名稱裡的單引號不會跑出字串。
    assert!(sprint_wiql("O'Neil", "x", &[]).contains("'O''Neil'"));
    // 選了區域：只查那些區域（含子區域）。
    let areas = [
        "產品\\前端".to_string(),
        "產品\\後端".to_string(),
        " ".to_string(),
    ];
    assert_eq!(
        sprint_wiql("產品", "產品\\Sprint 24", &areas),
        "SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = '產品' AND [System.IterationPath] = '產品\\Sprint 24' AND ([System.AreaPath] UNDER '產品\\前端' OR [System.AreaPath] UNDER '產品\\後端') ORDER BY [System.Id] ASC"
    );
}

#[test]
fn reads_the_backlog_order() {
    let of = |fields: Value| rank_of(&json!({"id": 7, "fields": fields}));
    assert_eq!(
        of(json!({"Microsoft.VSTS.Common.StackRank": 1000000002.5})),
        Some((7, 1000000002.5))
    );
    // Scrum 範本的欄位；整數也可以。
    assert_eq!(
        of(json!({"Microsoft.VSTS.Common.BacklogPriority": 12})),
        Some((7, 12.0))
    );
    assert_eq!(of(json!({"System.Title": "還沒排過順序"})), None);
}

#[test]
fn moving_an_item_only_changes_what_it_must() {
    let plan = |order: &[(u64, Option<f64>)], moved| plan_ranks(order, moved);
    // 中間、最前面、最後面：只改移動的那一個。
    let moved = (9, Some(500.0));
    assert_eq!(
        plan(&[(1, Some(10.0)), moved, (2, Some(20.0))], 9),
        Ok(vec![(9, 15.0)])
    );
    assert_eq!(plan(&[moved, (1, Some(10.0))], 9), Ok(vec![(9, 9.0)]));
    assert_eq!(plan(&[moved, (1, Some(1.0))], 9), Ok(vec![(9, 0.5)]));
    assert_eq!(plan(&[(1, Some(10.0)), moved], 9), Ok(vec![(9, 11.0)]));
    // 後面的還沒有順序：接在有順序的後面就好。
    assert_eq!(
        plan(&[(1, Some(10.0)), moved, (2, None)], 9),
        Ok(vec![(9, 11.0)])
    );
    // 放到還沒有順序的後面：前面那幾個也要給順序。
    assert_eq!(
        plan(&[(1, Some(10.0)), (2, None), (9, None), (3, None)], 9),
        Ok(vec![(2, 11.0), (9, 12.0)])
    );
    // 都還沒有順序。
    assert_eq!(
        plan(&[(1, None), (9, None), (2, None)], 9),
        Ok(vec![(1, 1_000_001_000.0), (9, 1_000_002_000.0)])
    );
    // 別人改過先後、有順序的跑到沒有順序的後面、中間放不下：不動。
    assert!(plan(&[(1, Some(20.0)), moved, (2, Some(10.0))], 9).is_err());
    assert!(plan(&[(1, None), moved, (2, Some(10.0))], 9).is_err());
    assert!(plan(&[(1, Some(10.0)), moved, (2, Some(10.0))], 9).is_err());
    assert!(plan(&[(1, Some(10.0))], 9).is_err());
}

#[test]
fn changing_the_order_touches_only_the_rank_field() {
    let field = "Microsoft.VSTS.Common.StackRank";
    assert_eq!(
        rank_ops(field, Some(15.0), Some(3)),
        json!([
            {"op": "test", "path": "/rev", "value": 3},
            {"op": "add", "path": "/fields/Microsoft.VSTS.Common.StackRank", "value": 15.0},
        ])
    );
    // 復原成還沒排過順序。
    assert_eq!(
        rank_ops(field, None, None),
        json!([{"op": "remove", "path": "/fields/Microsoft.VSTS.Common.StackRank"}])
    );
}

type Backlog = std::sync::Arc<Mutex<Vec<(u64, Option<f64>)>>>;

/// 模擬伺服器上的三個項目：讀取、寫入順序（只收順序的欄位），寫第 `fail` 個時拒絕。
fn fake_backlog(fail: u64) -> (String, Backlog) {
    use std::io::{Read, Write};
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    let items = std::sync::Arc::new(Mutex::new(vec![(1, Some(10.0)), (2, None), (3, None)]));
    let shared = items.clone();
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            let Ok(mut stream) = stream else { return };
            let mut req = String::new();
            let mut buf = [0u8; 4096];
            // 標頭和內容可能分兩次送到。
            loop {
                let n = stream.read(&mut buf).unwrap_or(0);
                req.push_str(&String::from_utf8_lossy(&buf[..n]));
                if n == 0 || req.starts_with("GET") || req.ends_with(']') {
                    break;
                }
            }
            let mut items = shared.lock();
            let (status, body) = if req.starts_with("GET") {
                let list: Vec<Value> = items
                    .iter()
                    .map(|(id, r)| json!({"id": id, "rev": 1, "fields": r.map_or(json!({}), |r| json!({"Microsoft.VSTS.Common.StackRank": r}))}))
                    .collect();
                ("200 OK", json!({ "value": list }).to_string())
            } else {
                let id: u64 = req
                    .split("/workitems/")
                    .nth(1)
                    .and_then(|r| r.split('?').next())
                    .and_then(|id| id.parse().ok())
                    .unwrap();
                let ops: Value =
                    serde_json::from_str(&req[req.find("\r\n\r\n").unwrap()..]).unwrap();
                if id == fail {
                    ("403 Forbidden", "{}".to_string())
                } else {
                    let item = items.iter_mut().find(|i| i.0 == id).unwrap();
                    item.1 = ops[1]["value"].as_f64();
                    ("200 OK", "{}".to_string())
                }
            };
            let _ = write!(
                stream,
                "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            );
        }
    });
    (base, items)
}

#[test]
fn a_failed_move_puts_everything_back() {
    // 2 不動、3 移到最後：2 先給順序，寫 3 被拒絕時 2 放回還沒排過的樣子。
    let (base, items) = fake_backlog(3);
    assert!(reorder(&base, "pat", &[1, 2, 3], 3).is_err());
    assert_eq!(*items.lock(), [(1, Some(10.0)), (2, None), (3, None)]);
    let (base, items) = fake_backlog(0);
    let changes = reorder(&base, "pat", &[3, 1, 2], 3).unwrap();
    assert_eq!(
        changes,
        [RankChange {
            id: 3,
            before: None,
            after: 9.0
        }]
    );
    assert_eq!(*items.lock(), [(1, Some(10.0)), (2, None), (3, Some(9.0))]);
}

#[test]
fn filter_kinds_merges_projects_in_order_without_duplicates() {
    let new_state = json!([{"name": "New", "category": "Proposed"}]);
    let contoso = json!({"value": [
        {"name": "Bug", "states": new_state},
        {"name": "Task", "states": new_state},
        {"name": "Test Case", "states": new_state}
    ]});
    let product = json!({"value": [
        {"name": "Task", "states": new_state},
        {"name": "Epic", "states": new_state}
    ]});
    let (kinds, sets) = filter_kinds(&[("Contoso", contoso), ("產品", product)]);
    // 兩個專案的類型合在一起：不分大小寫排序、同名只留一個，測試類型不列。
    assert_eq!(kinds, vec!["Bug", "Epic", "Task"]);
    let projects: Vec<(&str, &str)> = sets
        .iter()
        .map(|s| (s.project.as_str(), s.kind.as_str()))
        .collect();
    assert_eq!(
        projects,
        vec![
            ("Contoso", "Bug"),
            ("Contoso", "Task"),
            ("產品", "Task"),
            ("產品", "Epic")
        ]
    );
}

#[test]
fn comment_api_versions_follow_what_the_server_accepted_last_time() {
    assert_eq!(comment_versions(None).len(), 2);
    assert!(comment_versions(None)[0].1);
    assert_eq!(comment_versions(Some(true)), &[(COMMENTS_API, true)]);
    assert_eq!(comment_versions(Some(false)), &[(COMMENTS_API_OLD, false)]);
}

#[test]
fn filters_by_sprint_including_items_not_in_any_sprint() {
    let f = WorkItemFilter {
        projects: vec!["Contoso".into()],
        iterations: vec![
            "Contoso\\Sprint 47".into(),
            "Contoso".into(),
            "Contoso\\Sprint 47".into(),
        ],
        ..Default::default()
    };
    let q = wiql_for("", &f, &[]).unwrap();
    // 剛好在那個 Sprint（不含底下的），專案本身的路徑是「沒有排進 Sprint」；重複的只算一次。
    assert!(
        q.contains("[System.IterationPath] IN ('Contoso\\Sprint 47', 'Contoso')"),
        "{q}"
    );
    assert!(!q.contains("IterationPath] UNDER"), "{q}");
    let children = children_wiql(&[1], "", &f, &[]);
    assert!(children.contains("[Target].[System.IterationPath] IN ("));
    // 沒選 Sprint：不加條件。
    let none = wiql_for("", &WorkItemFilter::default(), &[]).unwrap();
    assert!(!none.contains("IterationPath"));
}

#[test]
fn reads_the_revision_from_new_and_old_servers() {
    assert_eq!(
        rev_of(&json!({"id": 1, "rev": 7, "fields": {"System.Rev": 7}})),
        Some(7)
    );
    assert_eq!(
        rev_of(&json!({"id": 1, "fields": {"System.Rev": 5}})),
        Some(5)
    );
    assert_eq!(rev_of(&json!({"id": 1})), None);
}

#[test]
fn type_dates_lists_the_date_fields_the_type_has() {
    let v = json!({"fields": [
        {"referenceName": "System.Title"},
        {"referenceName": "Microsoft.VSTS.Scheduling.TargetDate"},
        {"referenceName": "Microsoft.VSTS.Scheduling.StartDate"},
    ]});
    assert_eq!(type_dates(&v), ["startDate", "targetDate"]);
    // 舊版伺服器：fieldInstances。
    let old =
        json!({"fieldInstances": [{"referenceName": "Microsoft.VSTS.Scheduling.FinishDate"}]});
    assert_eq!(type_dates(&old), ["finishDate"]);
    assert!(type_dates(&json!({})).is_empty());
}

#[test]
fn project_tags_sorted_without_duplicates() {
    let v = serde_json::json!({ "count": 5, "value": [
        { "id": "1", "name": "前端" },
        { "id": "2", "name": "UAT" },
        { "id": "3", "name": "uat" },
        { "id": "4", "name": "  " },
        { "id": "5", "name": "Accessibility" },
    ]});
    assert_eq!(tag_names(&v), ["Accessibility", "UAT", "前端"]);
    assert!(tag_names(&serde_json::json!({})).is_empty());
}

#[test]
fn trim_temp_keeps_newest_and_the_one_just_written() {
    use std::time::{Duration, SystemTime};
    let base = std::env::temp_dir().join(format!("md-ado-trim-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&base);
    let at = SystemTime::now() - Duration::from_secs(3600);
    // 五份，各 10 位元組，第 i 份的時間是 at + i 分鐘。
    let dirs: Vec<_> = (0..5)
        .map(|i| {
            let dir = base.join(format!("d{i}"));
            std::fs::create_dir_all(&dir).unwrap();
            let file = dir.join("報價單.pdf");
            std::fs::write(&file, [0u8; 10]).unwrap();
            std::fs::File::options()
                .write(true)
                .open(&file)
                .unwrap()
                .set_modified(at + Duration::from_secs(60 * i))
                .unwrap();
            dir
        })
        .collect();
    // 最多三份：留下最新的三份。
    super::files::trim_temp(&base, &dirs[4], 3, u64::MAX);
    let left = |dirs: &[std::path::PathBuf]| dirs.iter().map(|d| d.exists()).collect::<Vec<_>>();
    assert_eq!(left(&dirs), [false, false, true, true, true]);
    // 總共最多 25 位元組：剛寫的那份（即使比較舊）一定留著，其他的再從新的開始留。
    super::files::trim_temp(&base, &dirs[2], usize::MAX, 25);
    assert_eq!(left(&dirs), [false, false, true, false, true]);
    std::fs::remove_dir_all(&base).unwrap();
}

#[test]
fn mentioned_query_and_ids() {
    assert!(MENTIONED_WIQL.contains("@RecentMentions"));
    assert!(MENTIONED_WIQL.contains("ORDER BY [System.ChangedDate] DESC"));
    let res =
        serde_json::json!({ "workItems": [{ "id": 7 }, { "id": 3 }, { "x": 1 }, { "id": 9 }] });
    assert_eq!(wiql_ids(&res, 2), vec![7, 3]);
    assert_eq!(wiql_ids(&serde_json::json!({}), 5), Vec::<u64>::new());
}

#[test]
fn id_prefix_ranges_cover_longer_ids() {
    assert_eq!(
        id_prefix_ranges("1982"),
        vec![(19820, 19829), (198200, 198299), (1982000, 1982999)]
    );
    assert!(id_prefix_ranges("12").is_empty(), "兩位數以下不找");
    assert!(id_prefix_ranges("0123").is_empty());
    // 不超過 32 位元整數。
    assert_eq!(
        id_prefix_ranges("214748364"),
        vec![(2147483640, 2147483647)]
    );
}

#[test]
fn ranks_id_matches_exact_then_prefix_then_title() {
    let item = |id: u64, title: &str| {
        item_of(
            "https://ado.test/c",
            &json!({"id": id, "fields": {"System.Title": title}}),
        )
        .unwrap()
    };
    let mut items = vec![
        item(7, "Sprint 1982 回顧"),
        item(19825, "B"),
        item(1982, "A"),
        item(198201, "C"),
    ];
    rank_id_matches(&mut items, "1982");
    let ids: Vec<u64> = items.iter().map(|w| w.id).collect();
    assert_eq!(ids, vec![1982, 19825, 198201, 7]);
}

#[test]
fn avatars_of_people() {
    use super::workitems::{comment_avatars, person_image};
    // 新版：_links.avatar；舊版：imageUrl；沒有網址或不是 http(s) 的略過。
    let p = json!({"displayName": "王小明", "imageUrl": "https://ado.test/old",
        "_links": {"avatar": {"href": "https://ado.test/_apis/GraphProfile/MemberAvatars/a1"}}});
    assert_eq!(
        person_image(Some(&p)),
        Some((
            "王小明".into(),
            "https://ado.test/_apis/GraphProfile/MemberAvatars/a1".into()
        ))
    );
    let p = json!({"displayName": "李大同", "imageUrl": "https://ado.test/_api/_common/identityImage?id=b2"});
    assert_eq!(
        person_image(Some(&p)).unwrap().1,
        "https://ado.test/_api/_common/identityImage?id=b2"
    );
    assert_eq!(person_image(Some(&json!({"displayName": "陳美玲"}))), None);
    assert_eq!(
        person_image(Some(
            &json!({"displayName": "陳美玲", "imageUrl": "javascript:x"})
        )),
        None
    );
    let c = json!({"comments": [
        {"createdBy": {"displayName": "王小明", "imageUrl": "https://ado.test/a"}},
        {"revisedBy": {"displayName": "李大同", "imageUrl": "https://ado.test/b"}}
    ]});
    assert_eq!(comment_avatars(&c).len(), 2);
    let v = json!({"id": 7, "fields": {
        "System.Title": "大頭貼", "System.State": "New", "System.WorkItemType": "Task",
        "System.AssignedTo": {"displayName": "王小明", "imageUrl": "https://ado.test/a"},
        "System.CreatedBy": {"displayName": "李大同"}
    }});
    let d = detail_of("https://ado.test", &v).unwrap();
    assert_eq!(d.avatars.len(), 1);
    assert_eq!(d.avatars["王小明"], "https://ado.test/a");
}

#[test]
fn blank_descriptions() {
    assert!(blank_html(""));
    assert!(blank_html("<div><br></div>"));
    assert!(blank_html("<p>&nbsp;</p>\n<div> </div>"));
    assert!(!blank_html("<div>結帳流程改版的目標</div>"));
    assert!(!blank_html("<p><img src=\"https://ado.test/a.png\"></p>"));
    assert!(!blank_html("說明"));
}

#[test]
fn removing_by_position_requires_the_version_that_was_read() {
    let remove = serde_json::json!({ "op": "remove", "path": "/relations/1" });
    let add = serde_json::json!({ "op": "add", "path": "/relations/-", "value": {} });
    let test = |rev: u64| serde_json::json!({ "op": "test", "path": "/rev", "value": rev });
    let run = |ops: Vec<Value>, rev| {
        let mut ops = ops;
        require_same_rev(&mut ops, rev);
        ops
    };
    assert_eq!(
        run(vec![remove.clone()], Some(7)),
        [test(7), remove.clone()]
    );
    // 已經檢查開啟時的版本：不再加。
    let checked = vec![test(5), remove.clone()];
    assert_eq!(run(checked.clone(), Some(7)), checked);
    // 只加入、或讀不到版本時照舊。
    assert_eq!(run(vec![add.clone()], Some(7)), [add]);
    assert_eq!(run(vec![remove.clone()], None), [remove]);
}

/// Wiki 的頁面檔案清單（頁面路徑、儲存庫裡的路徑、內容編號）。
fn wiki_files(pages: &[(&str, &str)]) -> Vec<(String, String, String)> {
    pages
        .iter()
        .map(|(page, git)| (page.to_string(), git.to_string(), "0".to_string()))
        .collect()
}

#[test]
fn wiki_download_names_each_page_after_its_title() {
    let files = wiki_files(&[
        ("/產品", "/產品.md"),
        ("/產品/安裝說明", "/產品/安裝說明.md"),
        ("/產品/安裝說明/Windows 版", "/產品/安裝說明/Windows-版.md"),
        ("/產品/安裝說明/常見問題?", "/產品/安裝說明/常見問題%3F.md"),
        (
            "/產品/規格/architecture.md",
            "/產品/規格/architecture.md.md",
        ),
        ("/產品說明", "/產品說明.md"),
        ("/其他", "/其他.md"),
    ]);
    let plan = plan_download(&files, "/產品");
    let got: Vec<(&str, &str)> = plan
        .iter()
        .map(|p| (p.page.as_str(), p.file.as_str()))
        .collect();
    assert_eq!(
        got,
        vec![
            // 這一頁自己放在最上層，子頁面在旁邊；再下一層放在和上層同名的資料夾裡。
            ("/產品", "產品.md"),
            ("/產品/安裝說明", "安裝說明.md"),
            ("/產品/安裝說明/Windows 版", "安裝說明/Windows 版.md"),
            // Windows 不能用的字元換掉。
            ("/產品/安裝說明/常見問題?", "安裝說明/常見問題_.md"),
            // 名稱本來就以 .md 結尾：不再加一次；上層沒有自己的內容（只有資料夾）也照樣建立資料夾。
            ("/產品/規格/architecture.md", "規格/architecture.md"),
        ]
    );
    assert_eq!(plan[2].git, "/產品/安裝說明/Windows-版.md");
    // 名稱開頭一樣的別頁（/產品說明）不算在底下；大小寫不同也找得到。
    assert_eq!(plan_download(&files, "/其他/").len(), 1);
    assert_eq!(
        plan_download(&wiki_files(&[("/API/Guide", "/API/Guide.md")]), "/api").len(),
        1
    );
    assert!(plan_download(&files, "/沒有這一頁").is_empty());
    // 樹狀目錄給的名稱和檔名對不上（`-` 和空白）時也找得到；對得上的時候不會多抓別頁。
    let mixed = wiki_files(&[
        ("/order api/安裝", "/order-api/安裝.md"),
        ("/order-api", "/order%2Dapi.md"),
    ]);
    assert_eq!(plan_download(&mixed, "/order-api").len(), 1);
    assert_eq!(plan_download(&mixed, "/order api").len(), 1);
    assert_eq!(plan_download(&mixed[..1], "/order-api")[0].file, "安裝.md");
}

#[test]
fn wiki_download_keeps_names_apart() {
    // 子頁面和這一頁同名、兩頁只差在不能用的字元、只差大小寫：加編號，不會互相蓋掉。
    let files = wiki_files(&[
        ("/產品", "/產品.md"),
        ("/產品/產品", "/產品/產品.md"),
        ("/產品/A?", "/產品/A%3F.md"),
        ("/產品/A*", "/產品/A%2A.md"),
        ("/產品/readme", "/產品/readme.md"),
        ("/產品/README", "/產品/README.md"),
        ("/產品/A?/一", "/產品/A%3F/一.md"),
        ("/產品/A*/一", "/產品/A%2A/一.md"),
    ]);
    let plan = plan_download(&files, "/產品");
    let mut names: Vec<String> = plan.iter().map(|p| p.file.to_lowercase()).collect();
    names.sort();
    let total = names.len();
    names.dedup();
    assert_eq!(names.len(), total, "{plan:?}");
    let file_of = |page: &str| {
        plan.iter()
            .find(|p| p.page == page)
            .map(|p| p.file.clone())
            .unwrap()
    };
    assert_eq!(file_of("/產品"), "產品.md");
    assert_eq!(file_of("/產品/產品"), "產品 (2).md");
    // 兩個上層各有自己的資料夾。
    assert_ne!(
        file_of("/產品/A?/一").rsplit_once('/').unwrap().0,
        file_of("/產品/A*/一").rsplit_once('/').unwrap().0
    );
}

#[test]
fn wiki_download_points_attachments_at_the_local_copy() {
    let text = "![圖](/.attachments/image-1.png)\n\
        ![圖 =300x](/.attachments/%E6%88%AA%E5%9C%96%20(1).png =300x)\n\
        [規格](/.attachments/spec.pdf) 和 [別頁](/產品/安裝說明)\n\
        <img src=\"/.attachments/image-1.png\" width=\"200\">\n\
        [ref]: /.attachments/ref.png\n\
        ![外部](https://ado.test/.attachments/x.png)";
    let (out, names) = relink_attachments(text, "../.attachments/");
    assert_eq!(
        out,
        "![圖](../.attachments/image-1.png)\n\
        ![圖 =300x](../.attachments/%E6%88%AA%E5%9C%96%20(1).png =300x)\n\
        [規格](../.attachments/spec.pdf) 和 [別頁](/產品/安裝說明)\n\
        <img src=\"../.attachments/image-1.png\" width=\"200\">\n\
        [ref]: ../.attachments/ref.png\n\
        ![外部](https://ado.test/.attachments/x.png)"
    );
    // 檔名已解碼、同一個只算一次。
    assert_eq!(
        names,
        vec!["image-1.png", "截圖 (1).png", "spec.pdf", "ref.png"]
            .into_iter()
            .map(String::from)
            .collect::<Vec<_>>()
    );
}

#[test]
fn wiki_download_only_saves_plainly_named_attachments() {
    assert!(plain_attachment("image-1.png"));
    assert!(plain_attachment("截圖 (1).png"));
    // 資料夾、往上層、Windows 不能用的名稱：不下載。
    for bad in [
        "", "a/b.png", "..", "../x.png", "a\\b.png", "a:b.png", ".order",
    ] {
        assert!(!plain_attachment(bad), "{bad}");
    }
    assert_eq!(attachments_prefix("產品.md"), ".attachments/");
    assert_eq!(
        attachments_prefix("安裝說明/Windows 版.md"),
        "../.attachments/"
    );
    assert_eq!(attachments_prefix("a/b/c.md"), "../../.attachments/");
}

/// 模擬 Wiki 的 Git 儲存庫：`items?path=…&download=true` 回傳 `files` 裡的內容，其他 404。
fn fake_wiki_repo(files: Vec<(&'static str, &'static str, Vec<u8>)>) -> String {
    use std::io::{Read, Write};
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            let Ok(mut stream) = stream else { return };
            let mut buf = [0u8; 4096];
            let n = stream.read(&mut buf).unwrap_or(0);
            let req = String::from_utf8_lossy(&buf[..n]).into_owned();
            let target = req.split(' ').nth(1).unwrap_or("");
            let path = target
                .split_once("path=")
                .map(|(_, rest)| rest.split('&').next().unwrap_or(""))
                .map(crate::dav::decode_percent)
                .unwrap_or_default();
            match files.iter().find(|(p, _, _)| *p == path) {
                Some((_, mime, body)) => {
                    let _ = write!(
                        stream,
                        "HTTP/1.1 200 OK\r\ncontent-type: {mime}\r\ncontent-length: {}\r\nconnection: close\r\n\r\n",
                        body.len()
                    );
                    let _ = stream.write_all(body);
                }
                None => {
                    let _ = write!(
                        stream,
                        "HTTP/1.1 404 Not Found\r\ncontent-length: 2\r\nconnection: close\r\n\r\n{{}}"
                    );
                }
            }
        }
    });
    base
}

#[test]
fn wiki_download_writes_pages_and_their_attachments() {
    use std::sync::atomic::AtomicBool;
    let png = vec![0x89, b'P', b'N', b'G', 0, 1, 2, 3];
    let base = fake_wiki_repo(vec![
        (
            "/產品.md",
            "text/plain",
            "# 產品\n\n![圖](/.attachments/image-1.png)\n".into(),
        ),
        (
            "/產品/安裝-說明.md",
            "text/plain",
            "步驟：![步驟](/.attachments/image-1.png) [規格](/.attachments/沒有這個.pdf)\n".into(),
        ),
        (
            "/產品/安裝-說明/Windows.md",
            "text/plain",
            "![圖](/.attachments/image-1.png)\n".into(),
        ),
        ("/.attachments/image-1.png", "image/png", png.clone()),
    ]);
    let repo = WikiRepo {
        base,
        version: String::new(),
        pat: "pat".into(),
        mapped: "/".into(),
    };
    let files = wiki_files(&[
        ("/產品", "/產品.md"),
        ("/產品/安裝 說明", "/產品/安裝-說明.md"),
        ("/產品/安裝 說明/Windows", "/產品/安裝-說明/Windows.md"),
        ("/產品/讀不到", "/產品/讀不到.md"),
    ]);
    let plan = plan_download(&files, "/產品");
    let existing: std::collections::HashSet<String> =
        ["/.attachments/image-1.png".to_string()].into();
    let tmp = std::env::temp_dir().join(format!("omarker-wiki-download-{}", std::process::id()));
    let _ = fs::remove_dir_all(&tmp);
    fs::create_dir_all(&tmp).unwrap();
    let dir = tmp.join("產品");
    fs::create_dir(&dir).unwrap();
    let seen = Mutex::new(vec![]);
    let progress = |done: usize, total: usize| seen.lock().push((done, total));
    let go = AtomicBool::new(false);
    let folder = Target::Folder(dir.clone());
    let done = run(&progress, &go, &repo, &plan, &existing, &folder).unwrap();
    assert_eq!(
        done,
        Some(WikiDownload {
            path: crate::files::path_string(&dir),
            pages: 3,
            attachments: 1,
            // 讀不到的那一頁、儲存庫裡沒有的附件：照實回報，其他的照樣存下來。
            failed_pages: 1,
            failed_attachments: 1,
        })
    );
    assert_eq!(
        fs::read_to_string(dir.join("產品.md")).unwrap(),
        "# 產品\n\n![圖](.attachments/image-1.png)\n"
    );
    // 子頁面放在這一頁旁邊，附件的資料夾也在同一層。
    assert_eq!(
        fs::read_to_string(dir.join("安裝 說明.md")).unwrap(),
        "步驟：![步驟](.attachments/image-1.png) [規格](.attachments/沒有這個.pdf)\n"
    );
    // 再下一層放在和上層頁面同名的資料夾裡：連結往上一層找。
    assert_eq!(
        fs::read_to_string(dir.join("安裝 說明").join("Windows.md")).unwrap(),
        "![圖](../.attachments/image-1.png)\n"
    );
    assert_eq!(
        fs::read(dir.join(".attachments").join("image-1.png")).unwrap(),
        png
    );
    assert!(!dir.join("讀不到.md").exists());
    assert_eq!(seen.lock().first(), Some(&(0, 4)));
    assert_eq!(seen.lock().last(), Some(&(5, 5)));

    // 只有一頁：存成使用者選的檔案，附件放在旁邊的 .attachments。
    let single = tmp.join("我的檔名.md");
    let one = plan_download(&files[..1], "/產品");
    let file = Target::File(single.clone());
    let done = run(&|_, _| {}, &go, &repo, &one, &existing, &file)
        .unwrap()
        .unwrap();
    assert_eq!((done.pages, done.attachments, done.failed_pages), (1, 1, 0));
    assert_eq!(done.path, crate::files::path_string(&single));
    assert_eq!(
        fs::read_to_string(&single).unwrap(),
        "# 產品\n\n![圖](.attachments/image-1.png)\n"
    );
    assert!(tmp.join(".attachments").join("image-1.png").exists());

    // 每一頁都讀不到：回報錯誤，剛建立的資料夾不留著。
    let empty = tmp.join("空的");
    fs::create_dir(&empty).unwrap();
    let none = plan_download(&files[3..], "/產品/讀不到");
    let e = run(
        &|_, _| {},
        &go,
        &repo,
        &none,
        &existing,
        &Target::Folder(empty.clone()),
    )
    .unwrap_err();
    assert!(e.contains("404"), "{e}");
    assert!(!empty.exists());

    // 按了取消：停下來，剛建立的資料夾不留著，也不當成錯誤。
    let stopped = tmp.join("取消");
    fs::create_dir(&stopped).unwrap();
    let stop = AtomicBool::new(true);
    let done = run(
        &|_, _| {},
        &stop,
        &repo,
        &plan,
        &existing,
        &Target::Folder(stopped.clone()),
    );
    assert_eq!(done, Ok(None));
    assert!(!stopped.exists());
    let _ = fs::remove_dir_all(&tmp);
}

#[test]
fn clearing_tags_falls_back_to_removing_the_field() {
    use super::workitems::{clear_tags_ops, tags_match};
    // 伺服器回應裡還有標籤：沒有清掉。
    let still = serde_json::json!({ "rev": 7, "fields": { "System.Tags": "待確認; 前端" } });
    assert!(!tags_match(&still, &[]));
    // 沒有這個欄位、空字串、只有空白、回應讀不出來：都算清掉了（不要多送一次）。
    for saved in [
        serde_json::json!({ "rev": 8, "fields": {} }),
        serde_json::json!({ "rev": 8, "fields": { "System.Tags": "" } }),
        serde_json::json!({ "rev": 8, "fields": { "System.Tags": "  " } }),
        Value::Null,
    ] {
        assert!(tags_match(&saved, &[]), "{saved}");
    }
    // 再送一次用「移除欄位」，帶著剛才回應的修訂版本。
    assert_eq!(
        clear_tags_ops(&still),
        serde_json::json!([
            { "op": "test", "path": "/rev", "value": 7 },
            { "op": "remove", "path": "/fields/System.Tags" },
        ])
    );
    assert_eq!(
        clear_tags_ops(&Value::Null),
        serde_json::json!([{ "op": "remove", "path": "/fields/System.Tags" }])
    );
}

#[test]
fn tag_changes_are_checked_against_the_response_and_retried() {
    use super::workitems::{settle_tags, tags_match};
    use std::cell::RefCell;
    let tags = |v: &[&str]| v.iter().map(|t| (*t).to_string()).collect::<Vec<_>>();
    let item =
        |rev: u64, t: &str| serde_json::json!({ "rev": rev, "fields": { "System.Tags": t } });
    // 比對不分大小寫、順序、空白；回應讀不出來時當成一樣。
    assert!(tags_match(&item(1, "前端;  UAT"), &tags(&["uat", "前端"])));
    assert!(!tags_match(&item(1, "前端; UAT"), &tags(&["前端"])));
    assert!(tags_match(
        &serde_json::json!({ "rev": 1, "fields": {} }),
        &[]
    ));
    assert!(tags_match(&Value::Null, &tags(&["前端"])));

    // 伺服器照著改了：不多送。
    let sent = RefCell::new(vec![]);
    let record = |ops: &Value, reply: Value| {
        sent.borrow_mut().push(ops.clone());
        Ok(reply)
    };
    assert_eq!(
        settle_tags(&tags(&["前端"]), item(5, "前端"), |ops| record(
            ops,
            Value::Null
        )),
        Ok(())
    );
    assert!(sent.borrow().is_empty());

    // 「add」只加不減的伺服器（移除一個沒有效果）：改用 replace 就好了。
    let done = settle_tags(&tags(&["前端"]), item(5, "待確認; 前端"), |ops| {
        record(ops, item(6, "前端"))
    });
    assert_eq!(done, Ok(()));
    assert_eq!(
        *sent.borrow(),
        vec![serde_json::json!([
            { "op": "test", "path": "/rev", "value": 5 },
            { "op": "replace", "path": "/fields/System.Tags", "value": "前端" },
        ])]
    );

    // replace 也沒用：先移除整個欄位，再把要留的加回去。
    sent.borrow_mut().clear();
    let done = settle_tags(&tags(&["前端"]), item(5, "待確認; 前端"), |ops| {
        let op = ops.as_array().unwrap().last().unwrap()["op"]
            .as_str()
            .unwrap()
            .to_string();
        record(
            ops,
            match op.as_str() {
                "replace" => item(6, "待確認; 前端"),
                "remove" => serde_json::json!({ "rev": 7, "fields": {} }),
                _ => item(8, "前端"),
            },
        )
    });
    assert_eq!(done, Ok(()));
    let ops: Vec<String> = sent
        .borrow()
        .iter()
        .map(|o| {
            o.as_array().unwrap().last().unwrap()["op"]
                .as_str()
                .unwrap()
                .to_string()
        })
        .collect();
    assert_eq!(ops, ["replace", "remove", "add"]);
    assert_eq!(
        sent.borrow()[2][0],
        serde_json::json!({ "op": "test", "path": "/rev", "value": 7 })
    );

    // 清空：用「移除欄位」再送一次；還在就回報錯誤。
    sent.borrow_mut().clear();
    assert_eq!(
        settle_tags(&[], item(5, "前端"), |ops| record(
            ops,
            serde_json::json!({ "rev": 6, "fields": {} })
        )),
        Ok(())
    );
    assert_eq!(sent.borrow()[0][1]["op"], "remove");
    assert!(settle_tags(&[], item(5, "前端"), |ops| record(ops, item(6, "前端"))).is_err());
    // 怎麼送都不變：回報錯誤，不當成已經改好。
    assert!(
        settle_tags(&tags(&["前端"]), item(5, "待確認; 前端"), |ops| {
            record(ops, item(6, "待確認; 前端"))
        })
        .is_err()
    );
    // 換寫法時伺服器拒絕 replace：接著試移除再加回去。
    let done = settle_tags(&tags(&["前端"]), item(5, "待確認; 前端"), |ops| match ops
        .as_array()
        .unwrap()
        .last()
        .unwrap()["op"]
        .as_str()
        .unwrap()
    {
        "replace" => Err("不接受".to_string()),
        "remove" => Ok(serde_json::json!({ "rev": 6, "fields": {} })),
        _ => Ok(item(7, "前端")),
    });
    assert_eq!(done, Ok(()));
}

#[test]
fn server_url_with_credentials_is_refused() {
    for url in [
        "https://ming:secret@ado.test/c",
        "https://token@ado.test/c/_git/repo",
        "http://ming:secret@tfs/tfs",
    ] {
        assert!(candidates(url).is_err(), "{url}");
    }
    // 路徑裡的 @ 不算。
    assert!(candidates("https://ado.test/c/team@home").is_ok());
}
