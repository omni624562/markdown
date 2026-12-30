//! 工作項目：查詢、篩選、詳細內容、改狀態、留言、新增，以及內容裡的圖片。

use super::*;

#[derive(Serialize, Debug, PartialEq, Clone)]
#[serde(rename_all = "camelCase")]
pub struct WorkItem {
    pub(super) id: u64,
    pub(super) title: String,
    pub(super) state: String,
    pub(super) kind: String,
    pub(super) project: String,
    /// 指派給誰（清單上看所有人的工作項目時顯示）。
    pub(super) assigned_to: Option<String>,
    pub(super) changed: Option<String>,
    /// 優先順序（1 最高）；流程範本沒有這個欄位時是空的。
    pub(super) priority: Option<u64>,
    /// 區域（例如「產品\前端」）：清單「依區域分組」與內容上方的專案與區域都用這個。
    pub(super) area: Option<String>,
    pub(super) web_url: String,
    /// 剩餘、已完成工時（Task 才有；流程範本沒有這些欄位時是空的）：清單與子項目的進度用。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) remaining: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) completed: Option<f64>,
    /// 目標日期（Target Date，ISO 8601）：清單上的「今天到期」「過期 2 天」與到期提醒用；沒有填或流程範本沒有時是空的。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) target_date: Option<String>,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WorkItemDetail {
    #[serde(flatten)]
    pub(super) item: WorkItem,
    pub(super) created_by: Option<String>,
    /// 狀態的原因（例如 Fixed、Moved to the backlog）。
    pub(super) reason: Option<String>,
    /// 反覆項目（例如「產品\Sprint 3」）；區域在 `item` 裡（清單也要用）。
    pub(super) iteration: Option<String>,
    /// 開始、完成、目標日期（ISO 8601；流程範本沒有這些欄位或沒有填時是 None）。
    pub(super) start_date: Option<String>,
    pub(super) finish_date: Option<String>,
    pub(super) target_date: Option<String>,
    /// 規劃資訊（網頁右側「Planning」那一區）：活動（例如 Development）、原始估計（小時）、整合的組建。
    /// 剩餘、已完成工時在 `item` 裡。這個類型沒有這些欄位或沒有填時是 None。
    pub(super) activity: Option<String>,
    pub(super) original_estimate: Option<f64>,
    pub(super) integration_build: Option<String>,
    pub(super) tags: Vec<String>,
    /// 說明（HTML，前端轉成 Markdown 顯示）。
    pub(super) description: Option<String>,
    /// 驗收條件或重現步驟（HTML）。
    pub(super) details: Option<String>,
    /// 系統資訊（Bug 的環境說明，HTML）。
    pub(super) system_info: Option<String>,
    /// 留言（舊到新）；伺服器不支援或讀不到時是空的。
    pub(super) comments: Vec<WorkItemComment>,
    /// 修訂版本（改狀態、指派時用來確認這段時間沒有被別人改過）。
    pub(super) rev: Option<u64>,
    /// 相關的工作項目（上層、子項目、相關、前置、後續…）；讀不到時是空的。
    pub(super) relations: Vec<WorkItemRelation>,
    /// 附件（上傳到工作項目的檔案）。
    pub(super) attachments: Vec<WorkItemAttachment>,
    /// 看得到的人（建立者、指派給、最後修改、留言的人）的大頭貼網址，以顯示名稱為鍵。
    pub(super) avatars: std::collections::BTreeMap<String, String>,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WorkItemAttachment {
    pub(super) name: String,
    /// 伺服器上的附件網址（`…/_apis/wit/attachments/<id>`）。
    pub(super) url: String,
    /// 大小（位元組）；舊的附件可能沒有。
    pub(super) size: Option<u64>,
    /// 上傳時間。
    pub(super) created: Option<String>,
    /// 上傳時填的說明。
    pub(super) comment: Option<String>,
}

/// 關聯裡的附件（`AttachedFile`），依上傳時間排列（新的在前面）。
pub(super) fn attachments_of(v: &Value) -> Vec<WorkItemAttachment> {
    let mut list: Vec<WorkItemAttachment> = v
        .get("relations")
        .and_then(Value::as_array)
        .map_or(&[][..], Vec::as_slice)
        .iter()
        .filter(|r| str_of(r, "rel") == Some("AttachedFile"))
        .filter_map(|r| {
            let url = str_of(r, "url")?.to_string();
            let attr = r.get("attributes");
            let text = |key: &str| {
                attr.and_then(|a| str_of(a, key))
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(str::to_string)
            };
            let name = text("name")
                .unwrap_or_else(|| url.rsplit('/').next().unwrap_or_default().to_string());
            Some(WorkItemAttachment {
                name,
                size: attr
                    .and_then(|a| a.get("resourceSize"))
                    .and_then(Value::as_u64),
                created: text("resourceCreatedDate").or_else(|| text("authorizedDate")),
                comment: text("comment"),
                url,
            })
        })
        .collect();
    list.sort_by(|a, b| b.created.cmp(&a.created));
    list
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WorkItemRelation {
    /// `parent`、`child`、`related`、`predecessor`、`successor` 或 `other`。
    pub(super) link: &'static str,
    /// 伺服器上的連結名稱（例如 Parent、Tested By），`other` 時顯示。
    pub(super) link_name: String,
    #[serde(flatten)]
    pub(super) item: WorkItem,
}

/// 最多列出幾個相關的工作項目（一次查詢的上限是 200）。
pub(super) const MAX_RELATIONS: usize = 200;

/// 關聯裡連到其他工作項目的部分：(種類, 名稱, 編號)；附件、超連結、認可、PR 等略過。
pub(super) fn relation_links(v: &Value) -> Vec<(&'static str, String, u64)> {
    let mut seen = std::collections::HashSet::new();
    v.get("relations")
        .and_then(Value::as_array)
        .map_or(&[][..], Vec::as_slice)
        .iter()
        .filter_map(|r| {
            let rel = str_of(r, "rel")?;
            let id = relation_target(r)?;
            let link = match rel {
                "System.LinkTypes.Hierarchy-Reverse" => "parent",
                "System.LinkTypes.Hierarchy-Forward" => "child",
                "System.LinkTypes.Related" => "related",
                "System.LinkTypes.Dependency-Reverse" => "predecessor",
                "System.LinkTypes.Dependency-Forward" => "successor",
                _ => "other",
            };
            let name = r
                .get("attributes")
                .and_then(|a| str_of(a, "name"))
                .unwrap_or(rel)
                .to_string();
            seen.insert((link, id)).then_some((link, name, id))
        })
        .take(MAX_RELATIONS)
        .collect()
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WorkItemComment {
    /// 留言的編號（伺服器支援編輯、刪除留言時才有；TFS 2019 沒有）。
    pub(super) id: Option<u64>,
    pub(super) author: String,
    pub(super) created: Option<String>,
    /// HTML。
    pub(super) text: String,
}

/// 指派給我、還沒結束的工作項目；中英文的流程範本都有對應的「結束」狀態名稱。
pub(super) const CLOSED_STATES: &[&str] = &[
    "Closed",
    "Done",
    "Removed",
    "Completed",
    "Cut",
    "Inactive",
    // 中文的流程範本（不是介面文字）。
    "已關閉", // i18n-ignore
    "已完成", // i18n-ignore
    "已移除", // i18n-ignore
    "已刪除", // i18n-ignore
    "關閉",   // i18n-ignore
    "完成",   // i18n-ignore
];
pub(super) const FIELDS: &str = "System.Id,System.Title,System.State,System.WorkItemType,System.TeamProject,System.AssignedTo,System.ChangedDate,System.AreaPath";
/// 優先順序欄位（清單排序用）；自訂的流程範本可能沒有。
pub(super) const PRIORITY: &str = "Microsoft.VSTS.Common.Priority";
pub(super) const REMAINING: &str = "Microsoft.VSTS.Scheduling.RemainingWork";
pub(super) const START_DATE: &str = "Microsoft.VSTS.Scheduling.StartDate";
pub(super) const FINISH_DATE: &str = "Microsoft.VSTS.Scheduling.FinishDate";
pub(super) const TARGET_DATE: &str = "Microsoft.VSTS.Scheduling.TargetDate";
pub(super) const COMPLETED: &str = "Microsoft.VSTS.Scheduling.CompletedWork";
pub(super) const ORIGINAL_ESTIMATE: &str = "Microsoft.VSTS.Scheduling.OriginalEstimate";
pub(super) const ACTIVITY: &str = "Microsoft.VSTS.Common.Activity";
pub(super) const INTEGRATION_BUILD: &str = "Microsoft.VSTS.Build.IntegrationBuild";

/// 讀清單時要的欄位，從多到少：流程範本沒有某個欄位時伺服器整個回錯誤（例如 Scrum 沒有已完成工時、
/// Basic 沒有工時），就改用下一組。
pub(super) fn field_sets() -> [String; 5] {
    [
        format!("{FIELDS},{PRIORITY},{TARGET_DATE},{REMAINING},{COMPLETED}"),
        format!("{FIELDS},{PRIORITY},{TARGET_DATE},{REMAINING}"),
        format!("{FIELDS},{PRIORITY},{TARGET_DATE}"),
        format!("{FIELDS},{PRIORITY}"),
        FIELDS.to_string(),
    ]
}

/// 上次讀得到的那一組（`field_sets` 的位置）：之後從這一組開始，不必每次先試一次會失敗的。
static FIELD_SET: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);

pub(super) fn wiql_string(s: &str) -> String {
    format!("'{}'", s.replace('\'', "''"))
}

/// 工作項目清單的篩選條件（前端的篩選列）。
#[derive(Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase", default)]
pub struct WorkItemFilter {
    /// 依 `assigned`（指派給）或 `created`（建立者）篩選人。
    pub role: String,
    /// `@me`（我）、空字串（不限）或名字（部分符合即可）。
    pub person: String,
    /// 指定的幾個人（名字，部分符合即可；例如「我的成員」）：符合其中一個就算。有值時不看 `person`。
    pub people: Vec<String>,
    /// `open`（還沒結束）、`closed`（已結束）或 `all`。`states` 有值時不看這個。
    pub state: String,
    /// 指定的狀態（例如 `New`、`Active`）；空的是照 `state`。
    pub states: Vec<String>,
    /// 類型（空的是不限）。
    pub kinds: Vec<String>,
    /// 專案（空的是不限）。
    pub projects: Vec<String>,
    /// 區域路徑（例如 `產品\前端`），包含底下的區域；空的是不限。
    pub areas: Vec<String>,
    /// 反覆項目（Sprint）路徑（例如 `產品\Sprint 47`），只算剛好在那個 Sprint 的；空的是不限。
    /// 專案本身的路徑（例如 `產品`）是「沒有排進 Sprint」。
    pub iterations: Vec<String>,
}

impl Default for WorkItemFilter {
    fn default() -> Self {
        WorkItemFilter {
            role: "assigned".into(),
            person: "@me".into(),
            people: vec![],
            state: "open".into(),
            states: vec![],
            kinds: vec![],
            projects: vec![],
            areas: vec![],
            iterations: vec![],
        }
    }
}

/// 多選的條件：去掉空白、重複的值，轉成 WIQL 的 `IN (...)` 清單；沒有值時是 None（不限）。
fn any_of(values: &[String]) -> Option<String> {
    let mut seen: Vec<&str> = vec![];
    for v in values.iter().map(|v| v.trim()).filter(|v| !v.is_empty()) {
        if !seen.contains(&v) {
            seen.push(v);
        }
    }
    (!seen.is_empty()).then(|| {
        seen.iter()
            .map(|v| wiql_string(v))
            .collect::<Vec<_>>()
            .join(", ")
    })
}

/// 搜尋內容時一併搜尋的長文字欄位（全文搜尋）。伺服器沒有全文索引、或流程範本沒有某個欄位時
/// 查詢會失敗，所以依序退回較少的欄位，最後只搜尋標題。
pub(super) const CONTENT_FIELDS: [&[&str]; 3] = [
    &[
        "System.Description",
        "Microsoft.VSTS.TCM.ReproSteps",
        "Microsoft.VSTS.Common.AcceptanceCriteria",
    ],
    &["System.Description"],
    &[],
];

/// 搜尋文字是工作項目編號（`123`、`#123`）時回傳編號。
fn id_search(search: &str) -> Option<u64> {
    let q = search.trim().trim_start_matches('#');
    if q.is_empty() || !q.chars().all(|c| c.is_ascii_digit()) {
        return None;
    }
    q.parse().ok()
}

/// 搜尋文字與篩選條件（WIQL 的 WHERE 條件，用 AND 連起來）。`p` 是欄位前綴：一般查詢是空字串，
/// 連結查詢裡篩選子項目時是 `[Target].`。
fn conditions(search: &str, f: &WorkItemFilter, content: &[&str], p: &str) -> Vec<String> {
    let q = search.trim().trim_start_matches('#');
    let mut cond: Vec<String> = vec![];
    let role = if f.role == "created" {
        "System.CreatedBy"
    } else {
        "System.AssignedTo"
    };
    let mut people: Vec<&str> = vec![];
    for name in f.people.iter().map(|n| n.trim()).filter(|n| !n.is_empty()) {
        if !people.contains(&name) {
            people.push(name);
        }
    }
    if people.is_empty() {
        match f.person.trim() {
            "" => {}
            "@me" => cond.push(format!("{p}[{role}] = @Me")),
            name => cond.push(format!("{p}[{role}] CONTAINS {}", wiql_string(name))),
        }
    } else {
        // 幾個人裡的任何一個（名字部分符合）。
        let any: Vec<String> = people
            .iter()
            .map(|n| format!("{p}[{role}] CONTAINS {}", wiql_string(n)))
            .collect();
        cond.push(format!("({})", any.join(" OR ")));
    }
    let closed: Vec<String> = CLOSED_STATES.iter().map(|s| wiql_string(s)).collect();
    if let Some(states) = any_of(&f.states) {
        cond.push(format!("{p}[System.State] IN ({states})"));
    } else {
        match f.state.as_str() {
            "open" => cond.push(format!("{p}[System.State] NOT IN ({})", closed.join(", "))),
            "closed" => cond.push(format!("{p}[System.State] IN ({})", closed.join(", "))),
            _ => {}
        }
    }
    if let Some(kinds) = any_of(&f.kinds) {
        cond.push(format!("{p}[System.WorkItemType] IN ({kinds})"));
    }
    if let Some(projects) = any_of(&f.projects) {
        cond.push(format!("{p}[System.TeamProject] IN ({projects})"));
    }
    let areas: Vec<String> = f
        .areas
        .iter()
        .map(|a| a.trim())
        .filter(|a| !a.is_empty())
        .map(|a| format!("{p}[System.AreaPath] UNDER {}", wiql_string(a)))
        .collect();
    if !areas.is_empty() {
        cond.push(format!("({})", areas.join(" OR ")));
    }
    // 用「等於」不用 UNDER：專案本身的路徑代表「沒有排進 Sprint」，UNDER 會把整個專案都算進去。
    if let Some(iterations) = any_of(&f.iterations) {
        cond.push(format!("{p}[System.IterationPath] IN ({iterations})"));
    }
    cond.extend(text_conditions(q, content, p));
    cond
}

/// 搜尋文字的條件。
/// - 數字（`1982`、`#1982`）：編號剛好是它、編號以它開頭（三位數以上才找，見 [`id_prefix_ranges`]），或標題裡有這個數字。
/// - 其他：用空白分成幾個詞，每個詞都要出現在標題（部分符合）或內容裡，順序不拘（「預覽 hash」找得到「預覽指紋與附件 hash」）。
fn text_conditions(q: &str, content: &[&str], p: &str) -> Vec<String> {
    if q.is_empty() {
        return vec![];
    }
    if let Some(id) = id_search(q) {
        let mut any = vec![format!("{p}[System.Id] = {id}")];
        for (from, to) in id_prefix_ranges(q) {
            any.push(format!(
                "({p}[System.Id] >= {from} AND {p}[System.Id] <= {to})"
            ));
        }
        any.push(format!("{p}[System.Title] CONTAINS {}", wiql_string(q)));
        return vec![format!("({})", any.join(" OR "))];
    }
    q.split_whitespace()
        .map(|word| {
            let mut any = vec![format!("{p}[System.Title] CONTAINS {}", wiql_string(word))];
            for field in content {
                any.push(format!("{p}[{field}] CONTAINS WORDS {}", wiql_string(word)));
            }
            format!("({})", any.join(" OR "))
        })
        .collect()
}

/// 編號以 `digits` 開頭的範圍（多一到三位數，例如 `1982` → 19820–19829、198200–198299、1982000–1982999）。
/// 少於三位數不找（範圍太大，找到的大多不相干）；工作項目的編號不會超過 32 位元的整數。
pub(super) fn id_prefix_ranges(digits: &str) -> Vec<(u64, u64)> {
    let Ok(n) = digits.parse::<u64>() else {
        return vec![];
    };
    if digits.len() < 3 || digits.starts_with('0') {
        return vec![];
    }
    let mut out = vec![];
    let mut scale = 1u64;
    for _ in 0..3 {
        scale *= 10;
        let from = n * scale;
        let to = from + scale - 1;
        if from > i32::MAX as u64 {
            break;
        }
        out.push((from, to.min(i32::MAX as u64)));
    }
    out
}

/// 用編號搜尋時的排列：編號剛好是它的最前面，接著是編號以它開頭的，最後是標題裡有這個數字的（各自照原本的順序）。
pub(super) fn rank_id_matches(items: &mut [WorkItem], digits: &str) {
    items.sort_by_key(|w| {
        let id = w.id.to_string();
        if id == digits {
            0
        } else if id.starts_with(digits) {
            1
        } else {
            2
        }
    });
}

/// 依搜尋文字與篩選條件產生 WIQL。
pub(super) fn wiql_for(search: &str, f: &WorkItemFilter, content: &[&str]) -> Option<String> {
    let mut cond = conditions(search, f, content, "");
    if cond.is_empty() {
        cond.push("[System.Id] > 0".into());
    }
    Some(format!(
        "SELECT [System.Id] FROM WorkItems WHERE {} ORDER BY [System.ChangedDate] DESC",
        cond.join(" AND ")
    ))
}

/// 上層項目底下、符合搜尋文字與篩選條件的子項目（連結查詢）。
pub(super) fn children_wiql(
    parents: &[u64],
    search: &str,
    f: &WorkItemFilter,
    content: &[&str],
) -> String {
    let ids = parents
        .iter()
        .map(u64::to_string)
        .collect::<Vec<_>>()
        .join(", ");
    let mut cond = vec![
        format!("[Source].[System.Id] IN ({ids})"),
        format!("[System.Links.LinkType] = {}", wiql_string(CHILD_LINK)),
    ];
    cond.extend(conditions(search, f, content, "[Target]."));
    format!(
        "SELECT [System.Id] FROM WorkItemLinks WHERE {} MODE (MustContain)",
        cond.join(" AND ")
    )
}

/// 上層 → 子項目的連結類型。
const CHILD_LINK: &str = "System.LinkTypes.Hierarchy-Forward";

/// 連結查詢的結果：(子項目, 上層)。第一層（只有 target、沒有 source）的列是上層項目本身，略過。
pub(super) fn child_links(res: &Value) -> Vec<(u64, u64)> {
    res.get("workItemRelations")
        .and_then(Value::as_array)
        .map(|list| {
            list.iter()
                .filter(|r| r.get("rel").and_then(Value::as_str) == Some(CHILD_LINK))
                .filter_map(|r| {
                    let parent = r.get("source")?.get("id")?.as_u64()?;
                    let child = r.get("target")?.get("id")?.as_u64()?;
                    Some((child, parent))
                })
                .collect()
        })
        .unwrap_or_default()
}

pub(super) fn work_item_url(base: &str, project: &str, id: u64) -> String {
    format!("{base}/{}/_workitems/edit/{id}", encode_segment(project))
}

pub(super) fn field<'a>(item: &'a Value, name: &str) -> Option<&'a Value> {
    item.get("fields")?.get(name)
}

pub(super) fn field_str(item: &Value, name: &str) -> String {
    field(item, name)
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string()
}

pub(super) fn item_of(base: &str, v: &Value) -> Option<WorkItem> {
    let id = v.get("id").and_then(Value::as_u64)?;
    let project = field_str(v, "System.TeamProject");
    Some(WorkItem {
        id,
        title: field_str(v, "System.Title"),
        state: field_str(v, "System.State"),
        kind: field_str(v, "System.WorkItemType"),
        web_url: work_item_url(base, &project, id),
        project,
        assigned_to: person(field(v, "System.AssignedTo")),
        changed: field(v, "System.ChangedDate")
            .and_then(Value::as_str)
            .map(str::to_string),
        priority: field(v, PRIORITY).and_then(Value::as_u64),
        area: Some(field_str(v, "System.AreaPath")).filter(|a| !a.trim().is_empty()),
        remaining: field(v, REMAINING).and_then(Value::as_f64),
        completed: field(v, COMPLETED).and_then(Value::as_f64),
        target_date: field(v, TARGET_DATE)
            .and_then(Value::as_str)
            .filter(|d| !d.trim().is_empty())
            .map(str::to_string),
    })
}

/// 指派對象：新版是物件（取 displayName），舊版是「名字 <網域\帳號>」字串。
/// 人員欄位的大頭貼網址（`_links.avatar.href`，沒有時用 `imageUrl`）與顯示名稱。
pub(super) fn person_image(v: Option<&Value>) -> Option<(String, String)> {
    let v = v?;
    let name = str_of(v, "displayName")?.trim();
    let url = v
        .get("_links")
        .and_then(|l| l.get("avatar"))
        .and_then(|a| str_of(a, "href"))
        .or_else(|| str_of(v, "imageUrl"))?
        .trim();
    (!name.is_empty() && (url.starts_with("https://") || url.starts_with("http://")))
        .then(|| (name.to_string(), url.to_string()))
}

/// 留言的人的大頭貼（`comments_of` 列出的那些）。
pub(super) fn comment_avatars(v: &Value) -> Vec<(String, String)> {
    v.get("comments")
        .and_then(Value::as_array)
        .map_or(&[][..], Vec::as_slice)
        .iter()
        .filter_map(|c| {
            person_image(c.get("createdBy")).or_else(|| person_image(c.get("revisedBy")))
        })
        .collect()
}

pub(super) fn person(v: Option<&Value>) -> Option<String> {
    let v = v?;
    let name = match v {
        Value::Object(_) => str_of(v, "displayName")?.to_string(),
        Value::String(s) => s.split(" <").next().unwrap_or(s).to_string(),
        _ => return None,
    };
    Some(name).filter(|n| !n.trim().is_empty())
}

/// 工作項目清單（最多 100 個）：搜尋文字空白時是「指派給我、還沒結束的」。
#[tauri::command]
pub async fn ado_work_items(
    app: AppHandle,
    search: String,
    filter: Option<WorkItemFilter>,
) -> Result<Vec<WorkItem>, String> {
    let (a, pat) = require(&app)?;
    let filter = filter.unwrap_or_default();
    crate::io::blocking_for(TIMEOUT, move || {
        let base = a.url;
        // 打的是編號：那一個不管篩選條件都要列出來（放最前面），也找編號以它開頭、標題裡有這個數字的。
        let exact = id_search(&search).filter(|id| *id <= i32::MAX as u64);
        let mut ids: Vec<u64> = {
            let mut last = String::new();
            let mut found = None;
            // 有搜尋文字時先試全文搜尋內容，失敗（伺服器不支援）再退回較少的欄位。
            let levels: &[&[&str]] = if search.trim().is_empty() {
                &[&[]]
            } else {
                &CONTENT_FIELDS
            };
            for content in levels {
                let query = wiql_for(&search, &filter, content).unwrap_or_default();
                match post(
                    &base,
                    &pat,
                    "/_apis/wit/wiql?$top=100",
                    &serde_json::json!({ "query": query }),
                    &tr!("查詢工作項目"),
                ) {
                    Ok(res) => {
                        found = Some(res);
                        break;
                    }
                    // 權杖或權限的問題換欄位也沒用。
                    Err(e) if e.contains("401") || e.contains("403") => return Err(e),
                    Err(e) => last = e,
                }
            }
            // 打的是編號：查不到其他的（例如伺服器不接受這個查詢）也照樣開那一個。
            let res = match found {
                Some(res) => res,
                None if exact.is_some() => Value::Null,
                None => return Err(last),
            };
            res.get("workItems")
                .and_then(Value::as_array)
                .map(|list| {
                    list.iter()
                        .filter_map(|w| w.get("id").and_then(Value::as_u64))
                        .take(100)
                        .collect()
                })
                .unwrap_or_default()
        };
        if let Some(id) = exact {
            ids.retain(|x| *x != id);
            ids.insert(0, id);
            ids.truncate(100);
        }
        if ids.is_empty() {
            return Ok(vec![]);
        }
        let mut items = fetch_work_items(&base, &pat, &ids)?;
        if exact.is_some() {
            rank_id_matches(&mut items, search.trim().trim_start_matches('#'));
        }
        Ok(items)
    })
    .await
}

/// 到期提醒的查詢：指派給我、還沒結束（和清單的「還沒結束」同一組狀態）、有目標日期、目標日期在 `before`
/// （`YYYY-MM-DD`）以前的工作項目，目標日期早的在前面。`before` 不是日期時回傳 None。
///
/// WIQL 的日期只比到「天」，而且用的是伺服器（或帳號設定）的時區：前端傳來的 `before` 已經多留了緩衝，
/// 讀回來之後再用電腦的當地日期精確地分今天、明天、過期。
pub(super) fn due_wiql(before: &str) -> Option<String> {
    let b = before.as_bytes();
    let date = b.len() == 10
        && b.iter().enumerate().all(|(i, c)| match i {
            4 | 7 => *c == b'-',
            _ => c.is_ascii_digit(),
        });
    if !date {
        return None;
    }
    let mut cond = conditions("", &WorkItemFilter::default(), &[], "");
    cond.push(format!("[{TARGET_DATE}] <> ''"));
    cond.push(format!("[{TARGET_DATE}] <= {}", wiql_string(before)));
    Some(format!(
        "SELECT [System.Id] FROM WorkItems WHERE {} ORDER BY [{TARGET_DATE}] ASC",
        cond.join(" AND ")
    ))
}

/// 目標日期到了或快到的工作項目（指派給我、還沒結束；最多 200 個）：一次查出來，不一張一張讀。
#[tauri::command]
pub async fn ado_work_items_due(app: AppHandle, before: String) -> Result<Vec<WorkItem>, String> {
    let (a, pat) = require(&app)?;
    let query = due_wiql(before.trim()).ok_or_else(|| tr!("日期格式不對"))?;
    crate::io::blocking_for(TIMEOUT, move || {
        let res = post(
            &a.url,
            &pat,
            "/_apis/wit/wiql?$top=200",
            &serde_json::json!({ "query": query }),
            &tr!("查詢工作項目"),
        )?;
        let ids: Vec<u64> = res
            .get("workItems")
            .and_then(Value::as_array)
            .map(|list| {
                list.iter()
                    .filter_map(|w| w.get("id").and_then(Value::as_u64))
                    .take(200)
                    .collect()
            })
            .unwrap_or_default();
        if ids.is_empty() {
            return Ok(vec![]);
        }
        fetch_work_items(&a.url, &pat, &ids)
    })
    .await
}

/// 最近 30 天在討論裡 @提到我的工作項目（`@RecentMentions`，Azure DevOps Server 2019 起才有），最近改的在前面。
pub(super) const MENTIONED_WIQL: &str = "SELECT [System.Id] FROM WorkItems WHERE [System.Id] IN (@RecentMentions) ORDER BY [System.ChangedDate] DESC";

/// 「今天」總覽的「提到我」：最多 50 個。舊版伺服器不認得 `@RecentMentions` 時回傳錯誤，由前端說明。
#[tauri::command]
pub async fn ado_work_items_mentioned(app: AppHandle) -> Result<Vec<WorkItem>, String> {
    let (a, pat) = require(&app)?;
    crate::io::blocking_for(TIMEOUT, move || {
        let res = post(
            &a.url,
            &pat,
            "/_apis/wit/wiql?$top=50",
            &serde_json::json!({ "query": MENTIONED_WIQL }),
            &tr!("查詢工作項目"),
        )?;
        let ids = wiql_ids(&res, 50);
        if ids.is_empty() {
            return Ok(vec![]);
        }
        fetch_work_items(&a.url, &pat, &ids)
    })
    .await
}

/// WIQL 查詢結果裡的工作項目編號（照查詢的排序，最多 `limit` 個）。
pub(super) fn wiql_ids(res: &Value, limit: usize) -> Vec<u64> {
    res.get("workItems")
        .and_then(Value::as_array)
        .map(|list| {
            list.iter()
                .filter_map(|w| w.get("id").and_then(Value::as_u64))
                .take(limit)
                .collect()
        })
        .unwrap_or_default()
}

/// 讀取工作項目的摘要，保持 `ids` 的順序（查詢的排序）；讀不到的略過。
pub(super) fn fetch_work_items(
    base: &str,
    pat: &str,
    ids: &[u64],
) -> Result<Vec<WorkItem>, String> {
    let list: Vec<String> = ids.iter().map(u64::to_string).collect();
    let fetch = |fields: &str| {
        get(
            base,
            pat,
            &format!(
                "/_apis/wit/workitems?ids={}&fields={fields}&errorPolicy=omit",
                list.join(",")
            ),
            &tr!("讀取工作項目"),
        )
    };
    // 連優先順序、工時一起讀；流程範本沒有這些欄位（伺服器回錯誤）時少讀幾個。
    use std::sync::atomic::Ordering;
    let sets = field_sets();
    let mut level = FIELD_SET.load(Ordering::Relaxed).min(sets.len() - 1);
    let res = loop {
        match fetch(&sets[level]) {
            Ok(res) => {
                FIELD_SET.store(level, Ordering::Relaxed);
                break res;
            }
            Err(e) if e.contains("401") || e.contains("403") || level + 1 == sets.len() => {
                return Err(e)
            }
            Err(_) => level += 1,
        }
    };
    let mut items: Vec<WorkItem> = values(&res)
        .iter()
        .filter_map(|v| item_of(base, v))
        .collect();
    // 保持查詢的排序（最近更新的在前面）。
    items.sort_by_key(|w| ids.iter().position(|id| *id == w.id).unwrap_or(usize::MAX));
    Ok(items)
}

/// 依編號讀取工作項目（文件裡連結旁的狀態標籤用）；最多 200 個，讀不到的（刪除、沒權限）略過。
#[tauri::command]
pub async fn ado_work_items_by_ids(app: AppHandle, ids: Vec<u64>) -> Result<Vec<WorkItem>, String> {
    let (a, pat) = require(&app)?;
    let mut ids = ids;
    ids.sort_unstable();
    ids.dedup();
    ids.truncate(200);
    if ids.is_empty() {
        return Ok(vec![]);
    }
    crate::io::blocking_for(TIMEOUT, move || {
        let list: Vec<String> = ids.iter().map(u64::to_string).collect();
        let res = get(
            &a.url,
            &pat,
            &format!(
                "/_apis/wit/workitems?ids={}&fields={FIELDS}&errorPolicy=omit",
                list.join(",")
            ),
            &tr!("讀取工作項目"),
        )?;
        Ok(values(&res)
            .iter()
            .filter_map(|v| item_of(&a.url, v))
            .collect())
    })
    .await
}

/// 工作項目的上層項目（例如 Task 屬於哪個 User Story）：`links` 是 (項目, 上層)，`parents` 是上層項目本身（分組標題用）。
#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WorkItemParents {
    pub(super) links: Vec<(u64, u64)>,
    pub(super) parents: Vec<WorkItem>,
}

/// 新版伺服器有 `System.Parent` 欄位。
pub(super) fn parent_field(v: &Value) -> Option<(u64, u64)> {
    Some((v.get("id")?.as_u64()?, field(v, "System.Parent")?.as_u64()?))
}

/// 舊版（TFS 2019 以前）沒有那個欄位，從關聯裡找「上層」。
pub(super) fn parent_relation(v: &Value) -> Option<(u64, u64)> {
    let id = v.get("id")?.as_u64()?;
    let parent = relation_links(v)
        .into_iter()
        .find(|(link, ..)| *link == "parent")?
        .2;
    Some((id, parent))
}

/// 依清單上的工作項目讀出上層項目（「依上層項目分組」用）；最多 200 個。
#[tauri::command]
pub async fn ado_work_item_parents(
    app: AppHandle,
    ids: Vec<u64>,
) -> Result<WorkItemParents, String> {
    let (a, pat) = require(&app)?;
    let mut ids = ids;
    ids.sort_unstable();
    ids.dedup();
    ids.truncate(200);
    if ids.is_empty() {
        return Ok(WorkItemParents {
            links: vec![],
            parents: vec![],
        });
    }
    crate::io::blocking_for(TIMEOUT, move || {
        let links = parent_links(&a.url, &pat, &ids)?;
        let mut parent_ids: Vec<u64> = links.iter().map(|(_, p)| *p).collect();
        parent_ids.sort_unstable();
        parent_ids.dedup();
        let parents = if parent_ids.is_empty() {
            vec![]
        } else {
            fetch_work_items(&a.url, &pat, &parent_ids)?
        };
        Ok(WorkItemParents { links, parents })
    })
    .await
}

/// 伺服器沒有 `System.Parent` 欄位（舊版）：記下來，之後不再先試一次會失敗的。
static NO_PARENT_FIELD: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// 子項目 → 上層的連結類型。
const PARENT_LINK: &str = "System.LinkTypes.Hierarchy-Reverse";

/// 舊版伺服器連同關聯一次讀幾個工作項目：關聯要連所有欄位一起帶回來，一次讀太多回應太大、也太慢。
const RELATION_CHUNK: usize = 25;

/// 用連結查詢找這些工作項目的上層（只回傳編號，一次查完、回應很小）。
pub(super) fn parents_wiql(ids: &[u64]) -> String {
    let list = ids
        .iter()
        .map(u64::to_string)
        .collect::<Vec<_>>()
        .join(", ");
    format!(
        "SELECT [System.Id] FROM WorkItemLinks WHERE [Source].[System.Id] IN ({list}) \
         AND [System.Links.LinkType] = '{PARENT_LINK}' MODE (MustContain)"
    )
}

/// 連結查詢的結果：(項目, 上層)。只有 target、沒有 source 的列是項目本身，略過。
pub(super) fn parent_link_rows(res: &Value) -> Vec<(u64, u64)> {
    res.get("workItemRelations")
        .and_then(Value::as_array)
        .map(|list| {
            list.iter()
                .filter(|r| r.get("rel").and_then(Value::as_str) == Some(PARENT_LINK))
                .filter_map(|r| {
                    let child = r.get("source")?.get("id")?.as_u64()?;
                    let parent = r.get("target")?.get("id")?.as_u64()?;
                    Some((child, parent))
                })
                .collect()
        })
        .unwrap_or_default()
}

/// 這些工作項目（最多 200 個）各自的上層：(項目, 上層)。
///
/// 新版伺服器直接讀 `System.Parent` 欄位。沒有這個欄位的舊版改用連結查詢（只回傳編號）；
/// 連結查詢也不行時才連同關聯讀回來，而且分批讀：一次讀一百個，每一個都帶所有欄位，回應太大會讀不完，
/// 清單就排不成樹。
fn parent_links(base: &str, pat: &str, ids: &[u64]) -> Result<Vec<(u64, u64)>, String> {
    use std::sync::atomic::Ordering;
    let what = tr!("讀取上層項目");
    let denied = |e: &str| e.contains("401") || e.contains("403");
    if !NO_PARENT_FIELD.load(Ordering::Relaxed) {
        let list = ids.iter().map(u64::to_string).collect::<Vec<_>>().join(",");
        match get(
            base,
            pat,
            &format!(
                "/_apis/wit/workitems?ids={list}&fields=System.Id,System.Parent&errorPolicy=omit"
            ),
            &what,
        ) {
            Ok(res) => return Ok(values(&res).iter().filter_map(parent_field).collect()),
            Err(e) if denied(&e) => return Err(e),
            Err(_) => {}
        }
    }
    match post(
        base,
        pat,
        "/_apis/wit/wiql",
        &serde_json::json!({ "query": parents_wiql(ids) }),
        &what,
    ) {
        Ok(res) => {
            NO_PARENT_FIELD.store(true, Ordering::Relaxed);
            return Ok(parent_link_rows(&res));
        }
        Err(e) if denied(&e) => return Err(e),
        Err(_) => {}
    }
    let mut links = vec![];
    for chunk in ids.chunks(RELATION_CHUNK) {
        let list = chunk
            .iter()
            .map(u64::to_string)
            .collect::<Vec<_>>()
            .join(",");
        let res = get(
            base,
            pat,
            &format!("/_apis/wit/workitems?ids={list}&$expand=relations&errorPolicy=omit"),
            &what,
        )?;
        links.extend(values(&res).iter().filter_map(parent_relation));
    }
    NO_PARENT_FIELD.store(true, Ordering::Relaxed);
    Ok(links)
}

/// Sprint 進度最多讀幾個工作項目（一個團隊一個 Sprint 很少超過）。
const SPRINT_LIMIT: usize = 600;

/// 一個 Sprint 的工作項目：專案裡反覆項目剛好是這個 Sprint 的（和清單的 Sprint 篩選一樣，不含底下的反覆項目）；
/// 有選區域時只查那些區域（含子區域），一個大專案好幾個團隊共用 Sprint 時才不會超過上限。
pub(super) fn sprint_wiql(project: &str, iteration: &str, areas: &[String]) -> String {
    let areas: Vec<String> = areas
        .iter()
        .map(|a| a.trim())
        .filter(|a| !a.is_empty())
        .map(|a| format!("[System.AreaPath] UNDER {}", wiql_string(a)))
        .collect();
    let area = if areas.is_empty() {
        String::new()
    } else {
        format!(" AND ({})", areas.join(" OR "))
    };
    format!(
        "SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = {} AND [System.IterationPath] = {}{area} ORDER BY [System.Id] ASC",
        wiql_string(project),
        wiql_string(iteration)
    )
}

/// Sprint 進度：Sprint 裡的工作項目、各自的上層（`links` 是 (項目, 上層)），
/// 與不在這個 Sprint 裡的上層項目本身；超過上限時 `truncated` 是 true。
#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SprintItems {
    pub(super) items: Vec<WorkItem>,
    pub(super) links: Vec<(u64, u64)>,
    pub(super) parents: Vec<WorkItem>,
    pub(super) truncated: bool,
    /// 說明是空的工作項目（Sprint 裡的、上層與再上一層）：Bug 看說明或重現步驟，寫了一個就算有。
    /// 讀不到（伺服器沒有這些欄位、讀取失敗）時是 None，畫面上就不顯示這一項。
    pub(super) empty_description: Option<Vec<u64>>,
    /// Backlog 的順序（工作項目, 順序；小的在前），和 Azure DevOps 網頁的 Sprint「Backlog」頁面一樣。
    /// 沒有順序的不在裡面；讀不到時是 None，畫面照完成多少排。
    pub(super) ranks: Option<Vec<(u64, f64)>>,
}

/// Sprint 進度用：一個 Sprint 裡所有的工作項目（不只指派給我的，最多 600 個），連同上層項目。
#[tauri::command]
pub async fn ado_sprint_items(
    app: AppHandle,
    project: String,
    iteration: String,
    areas: Option<Vec<String>>,
) -> Result<SprintItems, String> {
    let areas = areas.unwrap_or_default();
    let (a, pat) = require(&app)?;
    crate::io::blocking_for(TIMEOUT, move || {
        let res = post(
            &a.url,
            &pat,
            &format!("/_apis/wit/wiql?$top={}", SPRINT_LIMIT + 1),
            &serde_json::json!({ "query": sprint_wiql(&project, &iteration, &areas) }),
            &tr!("讀取 Sprint 的工作項目"),
        )?;
        let mut ids: Vec<u64> = res
            .get("workItems")
            .and_then(Value::as_array)
            .map(|list| {
                list.iter()
                    .filter_map(|w| w.get("id").and_then(Value::as_u64))
                    .collect()
            })
            .unwrap_or_default();
        let truncated = ids.len() > SPRINT_LIMIT;
        ids.truncate(SPRINT_LIMIT);
        let mut items = vec![];
        let mut links = vec![];
        for chunk in ids.chunks(200) {
            items.extend(fetch_work_items(&a.url, &pat, chunk)?);
            links.extend(parent_links(&a.url, &pat, chunk)?);
        }
        let mut outside: Vec<u64> = links
            .iter()
            .map(|(_, p)| *p)
            .filter(|p| !ids.contains(p))
            .collect();
        outside.sort_unstable();
        outside.dedup();
        // 不在 Sprint 裡的上層（例如 Story）再往上一層（例如 Feature）：畫面上標出它屬於哪個 Feature，
        // 也一起檢查說明。
        let mut up = vec![];
        for chunk in outside.chunks(200) {
            up.extend(parent_links(&a.url, &pat, chunk)?);
        }
        let mut more: Vec<u64> = up
            .iter()
            .map(|(_, p)| *p)
            .filter(|p| !ids.contains(p) && !outside.contains(p))
            .collect();
        more.sort_unstable();
        more.dedup();
        links.extend(up);
        outside.extend(more);
        let mut parents = vec![];
        for chunk in outside.chunks(200) {
            parents.extend(fetch_work_items(&a.url, &pat, chunk)?);
        }
        let all: Vec<u64> = ids.iter().chain(outside.iter()).copied().collect();
        // 兩個都是另外讀的欄位，一起送出。
        let (empty_description, ranks) = std::thread::scope(|s| {
            let ranks = s.spawn(|| backlog_ranks(&a.url, &pat, &all));
            (
                empty_descriptions(&a.url, &pat, &all),
                ranks.join().unwrap_or(None),
            )
        });
        Ok(SprintItems {
            items,
            links,
            parents,
            truncated,
            empty_description,
            ranks,
        })
    })
    .await
}

/// Backlog 順序的欄位：Agile、CMMI 範本是 StackRank，Scrum 範本是 BacklogPriority。
pub(super) const RANK_FIELDS: [&str; 2] = [
    "Microsoft.VSTS.Common.StackRank",
    "Microsoft.VSTS.Common.BacklogPriority",
];

/// 工作項目在 Backlog 上的順序。兩個欄位先一起讀，伺服器少了其中一個（回錯誤）時一個一個試。
fn backlog_ranks(base: &str, pat: &str, ids: &[u64]) -> Option<Vec<(u64, f64)>> {
    let read = |fields: &str| -> Result<Vec<(u64, f64)>, String> {
        let mut ranks = vec![];
        for chunk in ids.chunks(200) {
            let list: Vec<String> = chunk.iter().map(u64::to_string).collect();
            let res = get(
                base,
                pat,
                &format!(
                    "/_apis/wit/workitems?ids={}&fields=System.Id,{fields}&errorPolicy=omit",
                    list.join(",")
                ),
                &tr!("讀取工作項目"),
            )?;
            ranks.extend(values(&res).iter().filter_map(rank_of));
        }
        Ok(ranks)
    };
    read(&RANK_FIELDS.join(","))
        .or_else(|_| read(RANK_FIELDS[0]))
        .or_else(|_| read(RANK_FIELDS[1]))
        .ok()
}

/// (工作項目, 順序)；沒有排過順序的是 None。
pub(super) fn rank_of(v: &Value) -> Option<(u64, f64)> {
    let id = v.get("id")?.as_u64()?;
    let fields = v.get("fields")?;
    let rank = RANK_FIELDS
        .iter()
        .find_map(|name| fields.get(name).and_then(Value::as_f64))?;
    Some((id, rank))
}

/// 說明是空的工作項目。先連重現步驟一起讀；流程範本沒有這個欄位（伺服器回錯誤）時只讀說明。
/// 只回傳編號，不把說明的內容送到畫面（600 件的 HTML 很大）。
fn empty_descriptions(base: &str, pat: &str, ids: &[u64]) -> Option<Vec<u64>> {
    let read = |fields: &str| -> Result<Vec<u64>, String> {
        let mut empty = vec![];
        for chunk in ids.chunks(200) {
            let list: Vec<String> = chunk.iter().map(u64::to_string).collect();
            let res = get(
                base,
                pat,
                &format!(
                    "/_apis/wit/workitems?ids={}&fields={fields}&errorPolicy=omit",
                    list.join(",")
                ),
                &tr!("讀取工作項目"),
            )?;
            for v in values(&res) {
                let Some(id) = v.get("id").and_then(Value::as_u64) else {
                    continue;
                };
                let f = v.get("fields");
                let text = |name: &str| {
                    f.and_then(|f| f.get(name))
                        .and_then(Value::as_str)
                        .unwrap_or("")
                };
                if blank_html(text("System.Description"))
                    && blank_html(text("Microsoft.VSTS.TCM.ReproSteps"))
                {
                    empty.push(id);
                }
            }
        }
        Ok(empty)
    };
    read("System.Id,System.Description,Microsoft.VSTS.TCM.ReproSteps")
        .or_else(|_| read("System.Id,System.Description"))
        .ok()
}

/// 說明的 HTML 沒有內容：拿掉標籤、空白（含 `&nbsp;`）之後什麼都沒有。有圖片算有內容。
pub(super) fn blank_html(html: &str) -> bool {
    if html.to_ascii_lowercase().contains("<img") {
        return false;
    }
    let mut text = String::new();
    let mut in_tag = false;
    for c in html.chars() {
        match c {
            '<' => in_tag = true,
            '>' if in_tag => in_tag = false,
            _ if !in_tag => text.push(c),
            _ => {}
        }
    }
    text.replace("&nbsp;", " ")
        .replace("&#160;", " ")
        .chars()
        .all(|c| c.is_whitespace() || c == '\u{200b}')
}

/// 上層項目底下的子項目：`links` 是 (子項目, 上層)，`items` 是子項目本身。
#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WorkItemChildren {
    pub(super) links: Vec<(u64, u64)>,
    pub(super) items: Vec<WorkItem>,
}

/// 子項目最多讀幾個（每個上層的子項目通常不多，這是避免一次讀太多的保險）。
const CHILDREN_LIMIT: usize = 400;

/// 「依上層項目分組」：上層項目底下、符合篩選條件的子項目。清單只取最近更新的 100 個，
/// 比較早更新的子項目不在清單上，組裡的數量就會比上層項目實際的子項目少；用這個補齊。
#[tauri::command]
pub async fn ado_work_item_children(
    app: AppHandle,
    parents: Vec<u64>,
    search: String,
    filter: Option<WorkItemFilter>,
) -> Result<WorkItemChildren, String> {
    let (a, pat) = require(&app)?;
    let filter = filter.unwrap_or_default();
    let mut parents = parents;
    parents.sort_unstable();
    parents.dedup();
    parents.truncate(200);
    let empty = WorkItemChildren {
        links: vec![],
        items: vec![],
    };
    if parents.is_empty() || id_search(&search).is_some() {
        return Ok(empty);
    }
    crate::io::blocking_for(TIMEOUT, move || {
        let levels: &[&[&str]] = if search.trim().is_empty() {
            &[&[]]
        } else {
            &CONTENT_FIELDS
        };
        let mut last = String::new();
        let mut found = None;
        for content in levels {
            let query = children_wiql(&parents, &search, &filter, content);
            match post(
                &a.url,
                &pat,
                "/_apis/wit/wiql",
                &serde_json::json!({ "query": query }),
                &tr!("讀取子項目"),
            ) {
                Ok(res) => {
                    found = Some(res);
                    break;
                }
                Err(e) if e.contains("401") || e.contains("403") => return Err(e),
                Err(e) => last = e,
            }
        }
        let mut links = child_links(&found.ok_or(last)?);
        links.truncate(CHILDREN_LIMIT);
        let ids: Vec<u64> = links.iter().map(|(child, _)| *child).collect();
        let mut items = vec![];
        for chunk in ids.chunks(200) {
            items.extend(fetch_work_items(&a.url, &pat, chunk)?);
        }
        Ok(WorkItemChildren { links, items })
    })
    .await
}

/// 一個工作項目的內容。
/// 篩選列的選項：專案、工作項目類型，與每個專案、類型的狀態。
#[derive(Serialize, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct WorkItemFilterOptions {
    pub(super) projects: Vec<String>,
    pub(super) kinds: Vec<String>,
    pub(super) state_sets: Vec<KindStates>,
}

/// 狀態篩選的一個選項：名稱、是不是「已結束」（和清單「進行中」的條件用同一份名單），
/// 與在流程裡的階段（提議 0 → 進行中 1 → 已解決 2 → 已完成 3 → 已移除 4，幾個類型合併時依這個排）。
#[derive(Serialize, Debug, Clone, PartialEq)]
pub struct StateOption {
    pub(super) name: String,
    pub(super) closed: bool,
    pub(super) stage: u8,
}

/// 一個專案裡一個工作項目類型的狀態：狀態篩選只列選的專案、類型用得到的狀態。
#[derive(Serialize, Debug, Clone, PartialEq)]
pub struct KindStates {
    pub(super) project: String,
    pub(super) kind: String,
    pub(super) states: Vec<StateOption>,
}

/// 各專案的類型清單（`workitemtypes` 的回應）→ 篩選用的類型（去重、不分大小寫排序）與每個類型的狀態。
pub(super) fn filter_kinds(types: &[(&str, Value)]) -> (Vec<String>, Vec<KindStates>) {
    let mut kinds: Vec<String> = vec![];
    let mut state_sets: Vec<KindStates> = vec![];
    for (project, res) in types {
        for k in values(res).iter().filter_map(|t| str_of(t, "name")) {
            if !HIDDEN_KINDS.contains(&k) && !kinds.iter().any(|x| x == k) {
                kinds.push(k.to_string());
            }
        }
        state_sets.extend(kind_states(project, res));
    }
    kinds.sort_by_key(|k| k.to_lowercase());
    (kinds, state_sets)
}

/// 專案的工作項目類型清單（`workitemtypes` 的回應）→ 每個類型的狀態；略過不會出現在清單的類型。
pub(super) fn kind_states(project: &str, types: &Value) -> Vec<KindStates> {
    values(types)
        .iter()
        .filter_map(|t| {
            let kind = str_of(t, "name")?;
            if HIDDEN_KINDS.contains(&kind) {
                return None;
            }
            let states = merge_states(type_states(t));
            (!states.is_empty()).then(|| KindStates {
                project: project.to_string(),
                kind: kind.to_string(),
                states,
            })
        })
        .collect()
}

/// 「已結束」的狀態（`CLOSED_STATES`，不分大小寫，和 WIQL 一樣）。
fn is_closed_state(name: &str) -> bool {
    CLOSED_STATES.iter().any(|c| c.eq_ignore_ascii_case(name))
}

/// 一個工作項目類型定義的狀態與階段：新版的類型有 `states`（名稱與分類），舊版從狀態轉換整理。
pub(super) fn type_states(t: &Value) -> Vec<(u8, String)> {
    let listed: Vec<(u8, String)> = t
        .get("states")
        .and_then(Value::as_array)
        .map_or(&[][..], Vec::as_slice)
        .iter()
        .filter_map(|s| {
            let name = str_of(s, "name")?.to_string();
            let stage =
                str_of(s, "category").map_or_else(|| stage_of_name(&name), stage_of_category);
            Some((stage, name))
        })
        .collect();
    if !listed.is_empty() {
        return listed;
    }
    states_from_transitions(t)
        .into_iter()
        .map(|n| (stage_of_name(&n), n))
        .collect()
}

/// 幾個類型的狀態合成一份：同名的（不分大小寫）只列一次，依流程的階段排（同一階段照出現的順序）。
pub(super) fn merge_states(all: Vec<(u8, String)>) -> Vec<StateOption> {
    let mut out: Vec<(u8, String)> = vec![];
    for (stage, name) in all {
        if !out.iter().any(|(_, n)| n.eq_ignore_ascii_case(&name)) {
            out.push((stage, name));
        }
    }
    out.sort_by_key(|(stage, _)| *stage);
    out.into_iter()
        .map(|(stage, name)| StateOption {
            closed: is_closed_state(&name),
            name,
            stage,
        })
        .collect()
}

/// 不會出現在一般清單的類型（測試、程式碼檢閱、意見反應等）。
pub(super) const HIDDEN_KINDS: &[&str] = &[
    "Code Review Request",
    "Code Review Response",
    "Feedback Request",
    "Feedback Response",
    "Shared Steps",
    "Shared Parameter",
    "Test Case",
    "Test Plan",
    "Test Suite",
];

#[tauri::command]
pub async fn ado_work_item_filters(app: AppHandle) -> Result<WorkItemFilterOptions, String> {
    let (a, pat) = require(&app)?;
    crate::io::blocking_for(TIMEOUT, move || {
        let res = get(&a.url, &pat, "/_apis/projects?$top=1000", &tr!("讀取專案"))?;
        let mut projects: Vec<String> = values(&res)
            .iter()
            .filter_map(|p| str_of(p, "name").map(str::to_string))
            .collect();
        projects.sort_by_key(|p| p.to_lowercase());
        // 每個專案的類型各讀一次：一次 6 個平行送（和 wiki.rs 讀提交一樣），不是一個等一個；
        // 讀不到的專案略過，順序照專案清單。
        let picked: Vec<&String> = projects.iter().take(20).collect();
        let mut types: Vec<Option<Value>> = vec![None; picked.len()];
        for (chunk_index, chunk) in picked.chunks(6).enumerate() {
            std::thread::scope(|s| {
                let handles: Vec<_> = chunk
                    .iter()
                    .map(|p| {
                        let path = format!("/{}/_apis/wit/workitemtypes", encode_segment(p));
                        let (url, pat) = (&a.url, &pat);
                        s.spawn(move || get(url, pat, &path, &tr!("讀取工作項目類型")).ok())
                    })
                    .collect();
                for (i, h) in handles.into_iter().enumerate() {
                    types[chunk_index * 6 + i] = h.join().ok().flatten();
                }
            });
        }
        let found: Vec<(&str, Value)> = picked
            .into_iter()
            .zip(types)
            .filter_map(|(p, t)| Some((p.as_str(), t?)))
            .collect();
        let (kinds, state_sets) = filter_kinds(&found);
        Ok(WorkItemFilterOptions {
            projects,
            kinds,
            state_sets,
        })
    })
    .await
}

/// 一個專案（或所有專案）可以篩選的區域與人。
#[derive(Serialize, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WorkItemScopeOptions {
    /// 區域路徑（不含專案本身），依樹狀順序。
    pub(super) areas: Vec<String>,
    /// 團隊成員的顯示名稱。
    pub(super) people: Vec<String>,
    /// 這個專案每個類型的狀態（篩選選項只讀前 20 個專案，選了其他專案時從這裡補）。
    pub(super) state_sets: Vec<KindStates>,
}

pub(super) const MAX_AREAS: usize = 500;
pub(super) const MAX_TEAMS: usize = 20;

/// 把區域樹攤平成路徑（`產品\前端\登入`）；最上層是專案本身，不列出。
pub(super) fn area_paths(root: &Value) -> Vec<String> {
    fn walk(node: &Value, path: &str, out: &mut Vec<String>) {
        for child in node
            .get("children")
            .and_then(Value::as_array)
            .map(Vec::as_slice)
            .unwrap_or_default()
        {
            if out.len() >= MAX_AREAS {
                return;
            }
            let Some(name) = str_of(child, "name") else {
                continue;
            };
            let p = format!("{path}\\{name}");
            out.push(p.clone());
            walk(child, &p, out);
        }
    }
    let mut out = vec![];
    if let Some(name) = str_of(root, "name") {
        walk(root, name, &mut out);
    }
    out
}

/// 反覆項目（Sprint）：路徑與起訖日期（沒有設定日期時是空的）。
#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Iteration {
    pub(super) path: String,
    pub(super) start: Option<String>,
    pub(super) finish: Option<String>,
}

/// 把反覆項目樹攤平成路徑（`產品\Sprint 3`），第一個是專案本身（不屬於任何 Sprint）。
pub(super) fn iteration_list(root: &Value) -> Vec<Iteration> {
    fn date(node: &Value, key: &str) -> Option<String> {
        node.get("attributes")
            .and_then(|a| str_of(a, key))
            .map(str::to_string)
    }
    fn walk(node: &Value, path: &str, out: &mut Vec<Iteration>) {
        for child in node
            .get("children")
            .and_then(Value::as_array)
            .map(Vec::as_slice)
            .unwrap_or_default()
        {
            if out.len() >= MAX_AREAS {
                return;
            }
            let Some(name) = str_of(child, "name") else {
                continue;
            };
            let p = format!("{path}\\{name}");
            out.push(Iteration {
                path: p.clone(),
                start: date(child, "startDate"),
                finish: date(child, "finishDate"),
            });
            walk(child, &p, out);
        }
    }
    let mut out = vec![];
    if let Some(name) = str_of(root, "name") {
        out.push(Iteration {
            path: name.to_string(),
            start: None,
            finish: None,
        });
        walk(root, name, &mut out);
    }
    out
}

/// 專案的反覆項目（Sprint）：編輯工作項目時選擇。
#[tauri::command]
pub async fn ado_iterations(app: AppHandle, project: String) -> Result<Vec<Iteration>, String> {
    let (a, pat) = require(&app)?;
    crate::io::blocking_for(TIMEOUT, move || {
        let path = format!(
            "/{}/_apis/wit/classificationnodes/iterations?$depth=10",
            encode_segment(&project)
        );
        Ok(iteration_list(&get(
            &a.url,
            &pat,
            &path,
            &tr!("讀取 Sprint 清單"),
        )?))
    })
    .await
}

/// 團隊成員的名字：新版在 `identity` 裡，舊版直接是成員；群組不列出。
pub(super) fn member_names(res: &Value) -> Vec<String> {
    values(res)
        .iter()
        .map(|m| m.get("identity").unwrap_or(m))
        .filter(|m| m.get("isContainer").and_then(Value::as_bool) != Some(true))
        .filter_map(|m| str_of(m, "displayName"))
        .map(str::trim)
        .filter(|n| !n.is_empty())
        .map(str::to_string)
        .collect()
}

/// 篩選列的區域與人：有選專案時讀那個專案的區域與團隊成員；沒選時只讀前幾個專案的成員。
#[tauri::command]
pub async fn ado_work_item_scope(
    app: AppHandle,
    project: Option<String>,
) -> Result<WorkItemScopeOptions, String> {
    let (a, pat) = require(&app)?;
    let project = project.filter(|p| !p.trim().is_empty());
    crate::io::blocking_for(TIMEOUT, move || {
        let mut areas = vec![];
        let mut state_sets = vec![];
        let projects: Vec<String> = match &project {
            Some(p) => {
                let path = format!(
                    "/{}/_apis/wit/classificationnodes/areas?$depth=10",
                    encode_segment(p)
                );
                areas = area_paths(&get(&a.url, &pat, &path, &tr!("讀取區域"))?);
                // 讀不到類型（權限不足）時，狀態篩選照全部專案的狀態列。
                let path = format!("/{}/_apis/wit/workitemtypes", encode_segment(p));
                if let Ok(res) = get(&a.url, &pat, &path, &tr!("讀取工作項目類型")) {
                    state_sets = kind_states(p, &res);
                }
                vec![p.clone()]
            }
            None => {
                let res = get(&a.url, &pat, "/_apis/projects?$top=10", &tr!("讀取專案"))?;
                values(&res)
                    .iter()
                    .filter_map(|p| str_of(p, "name").map(str::to_string))
                    .collect()
            }
        };
        let mut seen = std::collections::HashSet::new();
        let mut people: Vec<String> = vec![];
        let mut teams = 0;
        // 讀不到成員（權限不足、舊版伺服器）時只是沒有建議名字，仍可自己輸入。
        'projects: for p in &projects {
            let path = format!("/_apis/projects/{}/teams?$top=100", encode_segment(p));
            let Ok(res) = get(&a.url, &pat, &path, &tr!("讀取團隊")) else {
                continue;
            };
            for team in values(&res) {
                if teams >= MAX_TEAMS {
                    break 'projects;
                }
                let Some(id) = str_of(team, "id") else {
                    continue;
                };
                teams += 1;
                let path = format!(
                    "/_apis/projects/{}/teams/{}/members?$top=1000",
                    encode_segment(p),
                    encode_segment(id)
                );
                if let Ok(res) = get(&a.url, &pat, &path, &tr!("讀取團隊成員")) {
                    for name in member_names(&res) {
                        if seen.insert(name.clone()) {
                            people.push(name);
                        }
                    }
                }
            }
        }
        people.sort_by_key(|n| n.to_lowercase());
        Ok(WorkItemScopeOptions {
            areas,
            people,
            state_sets,
        })
    })
    .await
}

/// 工作項目目前的修訂版本（只讀這一個欄位，很便宜）：切換分頁回來時，和上次讀到的比，沒變就不必重讀整份。
#[tauri::command]
pub async fn ado_work_item_rev(app: AppHandle, id: u64) -> Result<Option<u64>, String> {
    let (a, pat) = require(&app)?;
    crate::io::blocking_for(TIMEOUT, move || {
        let v = get(
            &a.url,
            &pat,
            &format!("/_apis/wit/workitems/{id}?fields=System.Rev"),
            &tr!("讀取工作項目"),
        )?;
        Ok(rev_of(&v))
    })
    .await
}

/// 回應裡的修訂版本：在最上層的 `rev`，舊版伺服器只放在欄位 `System.Rev`。
pub(super) fn rev_of(v: &Value) -> Option<u64> {
    v.get("rev")
        .and_then(Value::as_u64)
        .or_else(|| field(v, "System.Rev").and_then(Value::as_u64))
}

#[tauri::command]
pub async fn ado_work_item(app: AppHandle, id: u64) -> Result<WorkItemDetail, String> {
    let (a, pat) = require(&app)?;
    crate::io::blocking_for(TIMEOUT, move || {
        let v = get(
            &a.url,
            &pat,
            &format!("/_apis/wit/workitems/{id}?$expand=relations"),
            &tr!("讀取工作項目"),
        )?;
        let mut d =
            detail_of(&a.url, &v).ok_or_else(|| tr!("讀取工作項目失敗：回應的格式不正確"))?;
        // 相關工作項目的標題、狀態要另外查；讀不到不影響其他內容。
        let links = relation_links(&v);
        if !links.is_empty() {
            let mut ids: Vec<u64> = links.iter().map(|(_, _, id)| *id).collect();
            ids.sort_unstable();
            ids.dedup();
            // 和清單一樣連工時一起讀（子項目的進度用）。
            if let Ok(items) = fetch_work_items(&a.url, &pat, &ids) {
                d.relations = links
                    .into_iter()
                    .filter_map(|(link, link_name, id)| {
                        let item = items.iter().find(|w| w.id == id)?.clone();
                        Some(WorkItemRelation {
                            link,
                            link_name,
                            item,
                        })
                    })
                    .collect();
            }
        }
        // 留言是另外的 API；讀不到不影響其他內容。先用可以編輯、刪除的版本（Azure DevOps Server 2020 起），
        // 舊版伺服器（TFS 2019）退回只能讀的版本。
        let path = format!(
            "/{}/_apis/wit/workItems/{id}/comments",
            encode_segment(&d.item.project)
        );
        // 這台伺服器哪個版本讀得到，第一次試過就記住：舊版伺服器不必每開一個項目都先吃一次 404。
        let known = COMMENTS_EDITABLE
            .lock()
            .as_ref()
            .filter(|(url, _)| *url == a.url)
            .map(|(_, editable)| *editable);
        for (version, editable) in comment_versions(known) {
            if let Ok(c) = get_version(&a.url, &pat, &path, Some(version), &tr!("讀取留言")) {
                d.comments = comments_of(&c, *editable);
                d.avatars.extend(comment_avatars(&c));
                *COMMENTS_EDITABLE.lock() = Some((a.url.clone(), *editable));
                break;
            }
        }
        Ok(d)
    })
    .await
}

/// 可以編輯、刪除留言的 API 版本（Azure DevOps Server 2020 起）。
pub(super) const COMMENTS_API: &str = "5.1-preview.3";
/// 只能讀的舊版（TFS 2019）。
pub(super) const COMMENTS_API_OLD: &str = "5.0-preview.2";

/// 上次哪台伺服器（網址）的留言用的是可以編輯的版本（true）或舊版（false）。
static COMMENTS_EDITABLE: Mutex<Option<(String, bool)>> = Mutex::new(None);

/// 要依序試的留言 API：`known` 是這台伺服器上次成功的版本（可以編輯與否），知道了就只試那一個。
pub(super) fn comment_versions(known: Option<bool>) -> &'static [(&'static str, bool)] {
    match known {
        Some(true) => &[(COMMENTS_API, true)],
        Some(false) => &[(COMMENTS_API_OLD, false)],
        None => &[(COMMENTS_API, true), (COMMENTS_API_OLD, false)],
    }
}

/// `editable`：用的是可以編輯、刪除的 API（留言帶編號）。
pub(super) fn comments_of(v: &Value, editable: bool) -> Vec<WorkItemComment> {
    let mut list: Vec<WorkItemComment> = v
        .get("comments")
        .and_then(Value::as_array)
        .map_or(&[][..], Vec::as_slice)
        .iter()
        // 刪除的留言（5.1 起可能還會列出來，標成 isDeleted）不顯示。
        .filter(|c| c.get("isDeleted").and_then(Value::as_bool) != Some(true))
        .filter_map(|c| {
            let text = str_of(c, "text")?.trim().to_string();
            // 5.1 起是 createdBy／createdDate；TFS 2019（5.0-preview.2）是 revisedBy／revisedDate。
            (!text.is_empty()).then(|| WorkItemComment {
                id: editable
                    .then(|| c.get("id").and_then(Value::as_u64))
                    .flatten(),
                author: person(c.get("createdBy"))
                    .or_else(|| person(c.get("revisedBy")))
                    .unwrap_or_default(),
                created: str_of(c, "createdDate")
                    .or_else(|| str_of(c, "revisedDate"))
                    .map(str::to_string),
                text,
            })
        })
        .collect();
    list.sort_by(|a, b| a.created.cmp(&b.created));
    list
}

/// 改一則留言（只能改自己的；伺服器會檢查）。`html` 是新的內容。
#[tauri::command]
pub async fn ado_comment_update(
    app: AppHandle,
    project: String,
    id: u64,
    comment_id: u64,
    html: String,
) -> Result<(), String> {
    if html.trim().is_empty() {
        return Err(tr!("留言不能是空的"));
    }
    let (a, pat) = require(&app)?;
    crate::io::blocking_for(TIMEOUT, move || {
        let res = crate::update::agent()
            .patch(&comment_url(&a.url, &project, id, comment_id))
            .header("Authorization", &basic(&pat))
            .header("Accept", "application/json")
            .header("Content-Type", "application/json")
            .send(&serde_json::json!({ "text": html }).to_string());
        read(res, &tr!("修改留言"))
            .map(|_| ())
            .map_err(comment_error)
    })
    .await
}

/// 刪除一則留言（只能刪自己的；伺服器會檢查）。
#[tauri::command]
pub async fn ado_comment_delete(
    app: AppHandle,
    project: String,
    id: u64,
    comment_id: u64,
) -> Result<(), String> {
    let (a, pat) = require(&app)?;
    crate::io::blocking_for(TIMEOUT, move || {
        let res = crate::update::agent()
            .delete(&comment_url(&a.url, &project, id, comment_id))
            .header("Authorization", &basic(&pat))
            .header("Accept", "application/json")
            .call();
        match res {
            // 成功時沒有內容（204）。
            Ok(_) => Ok(()),
            res => read(res, &tr!("刪除留言"))
                .map(|_| ())
                .map_err(comment_error),
        }
    })
    .await
}

/// 刪除工作項目：移到回收筒（不帶 `destroy=true`，不是永久刪除），網頁版的回收筒可以還原。
/// 底下的子項目不會一起刪除。沒有「刪除和還原工作項目」權限時伺服器回 403。
#[tauri::command]
pub async fn ado_work_item_delete(app: AppHandle, id: u64) -> Result<(), String> {
    let (a, pat) = require(&app)?;
    crate::io::blocking_for(TIMEOUT, move || {
        let res = crate::update::agent()
            .delete(&work_item_delete_url(&a.url, id))
            .header("Authorization", &basic(&pat))
            .header("Accept", "application/json")
            .call();
        match res {
            // 回應的內容是回收筒裡的那一筆，不需要讀。
            Ok(_) => Ok(()),
            Err(ureq::Error::StatusCode(403)) => Err(tr!(
                "你沒有刪除這個工作項目的權限（需要「刪除和還原工作項目」權限，請找專案管理員）"
            )),
            res => read(res, &tr!("刪除工作項目")).map(|_| ()),
        }
    })
    .await
}

/// 從回收筒還原工作項目（刪除後的「復原」）。沒有「刪除和還原工作項目」權限時伺服器回 403。
#[tauri::command]
pub async fn ado_work_item_restore(app: AppHandle, project: String, id: u64) -> Result<(), String> {
    let (a, pat) = require(&app)?;
    crate::io::blocking_for(TIMEOUT, move || {
        let res = crate::update::agent()
            .patch(&work_item_restore_url(&a.url, &project, id))
            .header("Authorization", &basic(&pat))
            .header("Accept", "application/json")
            .header("Content-Type", "application/json")
            .send(&serde_json::json!({ "IsDeleted": false }).to_string());
        match res {
            Err(ureq::Error::StatusCode(403)) => Err(tr!(
                "你沒有還原這個工作項目的權限（需要「刪除和還原工作項目」權限，請找專案管理員）"
            )),
            res => read(res, &tr!("還原工作項目")).map(|_| ()),
        }
    })
    .await
}

/// 回收筒裡的工作項目的網址（還原用）。
pub(super) fn work_item_restore_url(base: &str, project: &str, id: u64) -> String {
    format!(
        "{base}/{}/_apis/wit/recyclebin/{id}?api-version={API_VERSION}",
        encode_segment(project)
    )
}

/// 刪除工作項目的網址：只移到回收筒，一定不帶 `destroy`。
pub(super) fn work_item_delete_url(base: &str, id: u64) -> String {
    format!("{base}/_apis/wit/workitems/{id}?api-version={API_VERSION}")
}

fn comment_url(base: &str, project: &str, id: u64, comment_id: u64) -> String {
    format!(
        "{base}/{}/_apis/wit/workItems/{id}/comments/{comment_id}?api-version={COMMENTS_API}",
        encode_segment(project)
    )
}

/// 舊版伺服器沒有這個 API（404）時，說明原因。
fn comment_error(e: String) -> String {
    if super::is_not_found(&e) {
        tr!("這個伺服器不支援修改或刪除留言（需要 Azure DevOps Server 2020 以上）")
    } else {
        e
    }
}

// ---- 工作項目：上傳附件 -------------------------------------------------------------

/// 上傳檔案成工作項目的附件（還沒掛到工作項目上），回傳附件的網址：之後用 `attachments` 掛上去，
/// 或放進說明、留言的圖片。原始位元組放在請求本文，專案與檔名放在標頭（百分比編碼）。
#[tauri::command]
pub async fn ado_attachment_upload(
    app: AppHandle,
    request: tauri::ipc::Request<'_>,
) -> Result<String, String> {
    let header = |key: &str| {
        request
            .headers()
            .get(key)
            .and_then(|v| v.to_str().ok())
            .map(crate::dav::decode_percent)
            .filter(|v| !v.trim().is_empty())
            .ok_or_else(|| tr!("上傳的資料不正確"))
    };
    let project = header("x-project")?;
    let name = header("x-name")?;
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err(tr!("上傳的資料不正確"));
    };
    if bytes.len() > MAX_ATTACHMENT {
        return Err(tr!(
            "「{name}」超過 60 MB，Azure DevOps 不接受這麼大的附件",
            name = name
        ));
    }
    let bytes = bytes.clone();
    let (a, pat) = require(&app)?;
    crate::io::blocking_for(TIMEOUT, move || {
        let what = tr!("上傳附件");
        let res = crate::update::agent()
            .post(&format!(
                "{}/{}/_apis/wit/attachments?fileName={}&api-version={API_VERSION}",
                a.url,
                encode_segment(&project),
                encode_segment(&name)
            ))
            .header("Authorization", &basic(&pat))
            .header("Accept", "application/json")
            .header("Content-Type", "application/octet-stream")
            .send(&bytes[..]);
        let v = read(res, &what)?;
        str_of(&v, "url")
            .map(str::to_string)
            .ok_or_else(|| tr!("上傳附件失敗：回應的格式不正確"))
    })
    .await
}

// ---- 工作項目：修改記錄 -------------------------------------------------------------

/// 修改記錄裡一個改了的欄位。長文字欄位（說明、驗收條件等 HTML）只標出有修改，不帶內容。
#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FieldChange {
    /// 欄位的參考名稱（例如 `System.State`）；前端換成看得懂的名稱。
    pub(super) field: String,
    pub(super) old: Option<String>,
    pub(super) new: Option<String>,
    pub(super) long: bool,
}

/// 修改記錄裡加入或移除的關聯：工作項目（`id`）或附件、超連結（`name`）。
#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RevisionLink {
    /// `parent`、`child`、`related`、`predecessor`、`successor`、`attachment`、`hyperlink` 或 `other`。
    pub(super) kind: &'static str,
    pub(super) id: Option<u64>,
    pub(super) name: String,
    /// 附件的網址（比較同一個附件的新舊版本用）；其他關聯沒有。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) url: Option<String>,
}

/// 修改記錄的一筆：誰、什麼時候、改了哪些欄位、留言、加了或移除哪些關聯。
#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WorkItemRevision {
    pub(super) rev: u64,
    pub(super) author: String,
    pub(super) date: Option<String>,
    pub(super) fields: Vec<FieldChange>,
    /// 這次加的留言（HTML）。
    pub(super) comment: Option<String>,
    pub(super) added: Vec<RevisionLink>,
    pub(super) removed: Vec<RevisionLink>,
}

/// 每次修改都會變、看了沒有意義的欄位。
const NOISE_FIELDS: &[&str] = &[
    "System.Rev",
    "System.Id",
    "System.AuthorizedDate",
    "System.RevisedDate",
    "System.ChangedDate",
    "System.ChangedBy",
    "System.AuthorizedAs",
    "System.PersonId",
    "System.Watermark",
    "System.CommentCount",
    "System.AreaId",
    "System.IterationId",
    "System.NodeName",
    "System.TeamProject",
    "System.History",
    "System.CreatedDate",
    "System.BoardColumnDone",
    "System.ExternalLinkCount",
    "System.HyperLinkCount",
    "System.AttachedFileCount",
    "System.RelatedLinkCount",
    "System.RemoteLinkCount",
    "System.Parent",
    "Microsoft.VSTS.Common.StateChangeDate",
];

/// 人的欄位：值是「名字 <網域\帳號>」或物件，只留名字。
const IDENTITY_FIELDS: &[&str] = &[
    "System.AssignedTo",
    "System.CreatedBy",
    "Microsoft.VSTS.Common.ActivatedBy",
    "Microsoft.VSTS.Common.ResolvedBy",
    "Microsoft.VSTS.Common.ClosedBy",
];

/// 長文字（HTML）欄位：只標出有修改。
const LONG_FIELDS: &[&str] = &[
    "System.Description",
    "Microsoft.VSTS.Common.AcceptanceCriteria",
    "Microsoft.VSTS.TCM.ReproSteps",
    "Microsoft.VSTS.TCM.SystemInfo",
    "Microsoft.VSTS.TCM.Steps",
];

fn change_value(field: &str, v: Option<&Value>) -> Option<String> {
    let v = v?;
    if IDENTITY_FIELDS.contains(&field) || v.is_object() {
        return person(Some(v));
    }
    match v {
        Value::String(s) => Some(s.clone()).filter(|s| !s.is_empty()),
        Value::Number(n) => Some(n.to_string()),
        Value::Bool(b) => Some(b.to_string()),
        _ => None,
    }
}

fn revision_link(r: &Value) -> Option<RevisionLink> {
    let rel = str_of(r, "rel")?;
    let url = str_of(r, "url").unwrap_or_default();
    let name = r
        .get("attributes")
        .and_then(|a| str_of(a, "name"))
        .unwrap_or_default()
        .to_string();
    let id = url
        .to_ascii_lowercase()
        .rfind("/workitems/")
        .and_then(|at| url[at + "/workitems/".len()..].parse().ok());
    let kind = match rel {
        "System.LinkTypes.Hierarchy-Reverse" => "parent",
        "System.LinkTypes.Hierarchy-Forward" => "child",
        "System.LinkTypes.Related" => "related",
        "System.LinkTypes.Dependency-Reverse" => "predecessor",
        "System.LinkTypes.Dependency-Forward" => "successor",
        "AttachedFile" => "attachment",
        "Hyperlink" => "hyperlink",
        _ => "other",
    };
    let name = if name.is_empty() && kind == "hyperlink" {
        url.to_string()
    } else if name.is_empty() {
        rel.to_string()
    } else {
        name
    };
    let url = (kind == "attachment" && !url.is_empty()).then(|| url.to_string());
    Some(RevisionLink {
        kind,
        id,
        name,
        url,
    })
}

/// `wit/workItems/{id}/updates` 的回應整理成修改記錄（最新的在前）；只改了系統欄位的那幾次略過。
pub(super) fn work_item_revisions(res: &Value) -> Vec<WorkItemRevision> {
    let mut out: Vec<WorkItemRevision> = values(res)
        .iter()
        .filter_map(|u| {
            let fields = u.get("fields").and_then(Value::as_object);
            let comment = fields
                .and_then(|f| f.get("System.History"))
                .and_then(|h| h.get("newValue"))
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|c| !c.is_empty())
                .map(str::to_string);
            let mut changes: Vec<FieldChange> = fields
                .map(|f| {
                    f.iter()
                        .filter(|(name, _)| !NOISE_FIELDS.contains(&name.as_str()))
                        .filter_map(|(name, change)| {
                            let long = LONG_FIELDS.contains(&name.as_str());
                            let old = change_value(name, change.get("oldValue"));
                            let new = change_value(name, change.get("newValue"));
                            if old == new {
                                return None;
                            }
                            Some(if long {
                                FieldChange {
                                    field: name.clone(),
                                    old: None,
                                    new: None,
                                    long,
                                }
                            } else {
                                FieldChange {
                                    field: name.clone(),
                                    old,
                                    new,
                                    long,
                                }
                            })
                        })
                        .collect()
                })
                .unwrap_or_default();
            changes.sort_by_key(|c| field_order(&c.field));
            let links = |key: &str| -> Vec<RevisionLink> {
                u.pointer(&format!("/relations/{key}"))
                    .and_then(Value::as_array)
                    .map(|list| list.iter().filter_map(revision_link).collect())
                    .unwrap_or_default()
            };
            let added = links("added");
            let removed = links("removed");
            if changes.is_empty() && comment.is_none() && added.is_empty() && removed.is_empty() {
                return None;
            }
            let author = fields
                .and_then(|f| f.get("System.ChangedBy"))
                .and_then(|c| person(c.get("newValue")))
                .or_else(|| person(u.get("revisedBy")))
                .unwrap_or_default();
            // 修改的時間是那次的 ChangedDate；revisedDate 是下一次修改的時間（最新一筆是 9999 年）。
            let date = fields
                .and_then(|f| f.get("System.ChangedDate"))
                .and_then(|c| c.get("newValue"))
                .and_then(Value::as_str)
                .map(str::to_string)
                .or_else(|| {
                    str_of(u, "revisedDate")
                        .filter(|d| !d.starts_with("9999"))
                        .map(str::to_string)
                });
            Some(WorkItemRevision {
                rev: u.get("rev").and_then(Value::as_u64).unwrap_or_default(),
                author,
                date,
                fields: changes,
                comment,
                added,
                removed,
            })
        })
        .collect();
    out.reverse();
    out
}

/// 常看的欄位排前面（標題、狀態、指派…），其他照名稱。
fn field_order(field: &str) -> (usize, String) {
    const FIRST: &[&str] = &[
        "System.Title",
        "System.State",
        "System.Reason",
        "System.AssignedTo",
        "System.IterationPath",
        "System.AreaPath",
        "Microsoft.VSTS.Common.Priority",
        "Microsoft.VSTS.Scheduling.RemainingWork",
        "Microsoft.VSTS.Scheduling.CompletedWork",
        "System.Tags",
    ];
    let at = FIRST
        .iter()
        .position(|f| *f == field)
        .unwrap_or(FIRST.len());
    (at, field.to_string())
}

/// 工作項目的修改記錄（最新的在前，最多 200 次修改）。
#[tauri::command]
pub async fn ado_work_item_history(
    app: AppHandle,
    id: u64,
) -> Result<Vec<WorkItemRevision>, String> {
    let (a, pat) = require(&app)?;
    crate::io::blocking_for(TIMEOUT, move || {
        let res = get(
            &a.url,
            &pat,
            &format!("/_apis/wit/workItems/{id}/updates?$top=200"),
            &tr!("讀取修改紀錄"),
        )?;
        Ok(work_item_revisions(&res))
    })
    .await
}

// ---- 工作項目：改狀態、指派給我、留言 ---------------------------------------------

/// 這個類型的工作項目可以設定的狀態（依流程的順序）。
#[tauri::command]
pub async fn ado_work_item_states(
    app: AppHandle,
    project: String,
    kind: String,
) -> Result<Vec<String>, String> {
    let (a, pat) = require(&app)?;
    crate::io::blocking_for(TIMEOUT, move || {
        let what = tr!("讀取工作項目的狀態");
        let base = format!(
            "/{}/_apis/wit/workitemtypes/{}",
            encode_segment(&project),
            encode_segment(&kind)
        );
        // 狀態清單是 2018 起的預覽版 API；舊版伺服器改從類型定義的狀態轉換整理出來。
        if let Ok(v) = get_version(
            &a.url,
            &pat,
            &format!("{base}/states"),
            Some("4.1-preview.1"),
            &what,
        ) {
            let states = states_by_category(&v);
            if !states.is_empty() {
                return Ok(states);
            }
        }
        let v = get(&a.url, &pat, &base, &what)?;
        Ok(states_from_transitions(&v))
    })
    .await
}

/// 這個類型的工作項目有哪些日期欄位（`startDate`、`finishDate`、`targetDate`）：沒填的日期也能在 oMarker 新增。
#[tauri::command]
pub async fn ado_work_item_type_dates(
    app: AppHandle,
    project: String,
    kind: String,
) -> Result<Vec<String>, String> {
    let (a, pat) = require(&app)?;
    crate::io::blocking_for(TIMEOUT, move || {
        let v = get(
            &a.url,
            &pat,
            &format!(
                "/{}/_apis/wit/workitemtypes/{}",
                encode_segment(&project),
                encode_segment(&kind)
            ),
            &tr!("讀取工作項目類型"),
        )?;
        Ok(type_dates(&v))
    })
    .await
}

/// 建立工作項目時可以填的欄位：這個類型有沒有優先順序、原始估計，活動可以選哪些（沒有活動欄位時是 None）。
#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TypeFields {
    pub priority: bool,
    pub estimate: bool,
    pub activity: Option<Vec<String>>,
}

/// 類型定義裡的欄位名稱（`fields` 或舊版的 `fieldInstances`）。
fn type_field_names(v: &Value) -> Vec<&str> {
    ["fields", "fieldInstances"]
        .iter()
        .filter_map(|k| v.get(*k).and_then(Value::as_array))
        .flatten()
        .filter_map(|f| f.get("referenceName").and_then(Value::as_str))
        .collect()
}

/// 類型定義裡某個欄位列出的可選值（新版伺服器才有）。
fn allowed_in_type(v: &Value, field: &str) -> Vec<String> {
    ["fields", "fieldInstances"]
        .iter()
        .filter_map(|k| v.get(*k).and_then(Value::as_array))
        .flatten()
        .filter(|f| {
            f.get("referenceName")
                .and_then(Value::as_str)
                .is_some_and(|n| n.eq_ignore_ascii_case(field))
        })
        .filter_map(|f| f.get("allowedValues").and_then(Value::as_array))
        .flatten()
        .filter_map(|x| x.as_str().map(str::to_string))
        .collect()
}

/// 可選值的清單（`allowedValues` 是字串陣列）。
pub(super) fn allowed_values(v: &Value) -> Vec<String> {
    v.get("allowedValues")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|x| x.as_str().map(str::to_string))
        .filter(|x| !x.trim().is_empty())
        .collect()
}

/// Agile、Scrum 流程範本預設的活動（伺服器沒列出可選值時用）。
const DEFAULT_ACTIVITIES: [&str; 6] = [
    "Deployment",
    "Design",
    "Development",
    "Documentation",
    "Requirements",
    "Testing",
];

pub(super) fn type_fields(v: &Value, activities: Option<Vec<String>>) -> TypeFields {
    let names = type_field_names(v);
    let has = |field: &str| names.iter().any(|n| n.eq_ignore_ascii_case(field));
    TypeFields {
        priority: has(PRIORITY),
        estimate: has(ORIGINAL_ESTIMATE),
        activity: has(ACTIVITY).then(|| {
            activities
                .filter(|a| !a.is_empty())
                .or_else(|| Some(allowed_in_type(v, ACTIVITY)).filter(|a| !a.is_empty()))
                .unwrap_or_else(|| DEFAULT_ACTIVITIES.iter().map(|a| a.to_string()).collect())
        }),
    }
}

/// 建立工作項目的對話框用：這個類型有哪些欄位、活動可以選哪些。
#[tauri::command]
pub async fn ado_work_item_type_fields(
    app: AppHandle,
    project: String,
    kind: String,
) -> Result<TypeFields, String> {
    let (a, pat) = require(&app)?;
    crate::io::blocking_for(TIMEOUT, move || {
        let path = format!(
            "/{}/_apis/wit/workitemtypes/{}",
            encode_segment(&project),
            encode_segment(&kind)
        );
        let v = get(&a.url, &pat, &path, &tr!("讀取工作項目類型"))?;
        // 活動的可選值另外讀（舊版伺服器讀不到時用類型定義裡的或預設的）。
        let activities = type_field_names(&v)
            .iter()
            .any(|n| n.eq_ignore_ascii_case(ACTIVITY))
            .then(|| {
                get(
                    &a.url,
                    &pat,
                    &format!("{path}/fields/{ACTIVITY}?$expand=allowedValues"),
                    &tr!("讀取工作項目類型"),
                )
                .ok()
                .map(|f| allowed_values(&f))
            })
            .flatten();
        Ok(type_fields(&v, activities))
    })
    .await
}

/// 專案裡已經有的標籤（`_apis/wit/tags` 的 `value[].name`），不分大小寫去掉重複，依名稱排序。
pub(super) fn tag_names(v: &Value) -> Vec<String> {
    let mut names: Vec<String> = values(v)
        .iter()
        .filter_map(|t| str_of(t, "name"))
        .map(str::trim)
        .filter(|t| !t.is_empty())
        .map(str::to_string)
        .collect();
    names.sort_by_key(|t| t.to_lowercase());
    names.dedup_by(|a, b| a.eq_ignore_ascii_case(b));
    names
}

/// 建立工作項目、新增標籤時挑選用：專案裡已經有的標籤。
/// 標籤的 API 只有預覽版；舊版伺服器沒有這個 API 時回傳空的清單（照樣可以自己輸入）。
#[tauri::command]
pub async fn ado_project_tags(app: AppHandle, project: String) -> Result<Vec<String>, String> {
    let (a, pat) = require(&app)?;
    crate::io::blocking_for(TIMEOUT, move || {
        let path = format!("/{}/_apis/wit/tags", encode_segment(&project));
        let res = ["6.0-preview", "5.0-preview"]
            .iter()
            .find_map(|v| get_version(&a.url, &pat, &path, Some(v), &tr!("讀取標籤")).ok());
        Ok(res.map(|v| tag_names(&v)).unwrap_or_default())
    })
    .await
}

/// 類型定義裡的日期欄位（`fields` 或舊版的 `fieldInstances`），依開始、完成、目標的順序。
pub(super) fn type_dates(v: &Value) -> Vec<String> {
    let names: Vec<&str> = ["fields", "fieldInstances"]
        .iter()
        .filter_map(|k| v.get(*k).and_then(Value::as_array))
        .flatten()
        .filter_map(|f| f.get("referenceName").and_then(Value::as_str))
        .collect();
    [
        (START_DATE, "startDate"),
        (FINISH_DATE, "finishDate"),
        (TARGET_DATE, "targetDate"),
    ]
    .into_iter()
    .filter(|(field, _)| names.iter().any(|n| n.eq_ignore_ascii_case(field)))
    .map(|(_, key)| key.to_string())
    .collect()
}

/// 狀態在流程裡的階段（狀態選單依這個排）：提議、進行中、已解決、已完成、已移除。
fn stage_of_category(category: &str) -> u8 {
    match category {
        "Proposed" => 0,
        "InProgress" => 1,
        "Resolved" => 2,
        "Completed" => 3,
        "Removed" => 4,
        _ => 1,
    }
}

/// 從名稱猜階段（舊版伺服器沒有分類）；認不得的當成進行中。
fn stage_of_name(name: &str) -> u8 {
    // 常見流程範本的狀態名稱（英文與中文），不是介面文字。
    match name.to_lowercase().as_str() {
        "new" | "to do" | "proposed" | "design" | "approved" | "新增" | "待辦" => 0, // i18n-ignore
        "resolved" | "已解決" => 2,                                                  // i18n-ignore
        "closed" | "done" | "completed" | "已關閉" | "已完成" | "完成" => 3,         // i18n-ignore
        "removed" | "cut" | "已移除" | "已刪除" => 4,                                // i18n-ignore
        _ => 1,
    }
}

/// 新版 API 的狀態清單：依分類（提議 → 進行中 → 已解決 → 已完成 → 已移除）排，同一類照伺服器的順序。
pub(super) fn states_by_category(v: &Value) -> Vec<String> {
    let mut list: Vec<(u8, String)> = values(v)
        .iter()
        .filter_map(|s| {
            let name = str_of(s, "name")?.to_string();
            let stage =
                str_of(s, "category").map_or_else(|| stage_of_name(&name), stage_of_category);
            Some((stage, name))
        })
        .collect();
    list.sort_by_key(|(stage, _)| *stage);
    list.into_iter().map(|(_, n)| n).collect()
}

/// 類型定義裡的狀態轉換（`{"": [{"to": "New"}], "New": [{"to": "Active"}], ...}`）出現過的所有狀態，
/// 依流程排：從起始狀態（`""` 轉過去的）沿著轉換走，再依名稱猜的階段排（JSON 物件的順序不可靠）。
pub(super) fn states_from_transitions(v: &Value) -> Vec<String> {
    let Some(map) = v.get("transitions").and_then(Value::as_object) else {
        return vec![];
    };
    let next = |from: &str| -> Vec<String> {
        map.get(from)
            .and_then(Value::as_array)
            .map_or(&[][..], Vec::as_slice)
            .iter()
            .filter_map(|t| str_of(t, "to"))
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .collect()
    };
    let mut out: Vec<String> = vec![];
    let mut queue: std::collections::VecDeque<String> = next("").into();
    while let Some(s) = queue.pop_front() {
        if out.contains(&s) {
            continue;
        }
        queue.extend(next(&s));
        out.push(s);
    }
    // 起始狀態走不到的（不完整的定義）也列出來。
    let mut rest: Vec<String> = map.keys().filter(|k| !k.is_empty()).cloned().collect();
    for list in map.values() {
        for t in list.as_array().map_or(&[][..], Vec::as_slice) {
            rest.extend(
                str_of(t, "to")
                    .filter(|s| !s.is_empty())
                    .map(str::to_string),
            );
        }
    }
    rest.sort();
    for s in rest {
        if !out.contains(&s) {
            out.push(s);
        }
    }
    out.sort_by_key(|s| stage_of_name(s));
    out
}

#[derive(Deserialize, Debug, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct WorkItemChange {
    pub state: Option<String>,
    pub assign_to_me: bool,
    /// 留言（HTML），加到討論裡。
    pub comment: Option<String>,
    /// 開啟時的修訂版本：伺服器上的版本不同（被別人改過）時不更新。
    pub rev: Option<u64>,
    /// 標題（不可以是空的）。
    pub title: Option<String>,
    /// 優先順序（1 最高，到 4）。
    pub priority: Option<u8>,
    /// 反覆項目（Sprint）的路徑，例如 `產品\Sprint 3`。
    pub iteration: Option<String>,
    /// 標籤；空的清單表示清除所有標籤。
    pub tags: Option<Vec<String>>,
    /// 說明（HTML）；空字串表示清除。
    pub description: Option<String>,
    /// 驗收條件（HTML，User Story、Feature 等）；空字串表示清除。
    pub acceptance_criteria: Option<String>,
    /// 重現步驟（HTML，Bug）；空字串表示清除。
    pub repro_steps: Option<String>,
    /// 指派給誰（帳號，例如 `網域\帳號` 或信箱）；空字串表示取消指派。
    pub assigned_to: Option<String>,
    /// 剩餘工時（小時）。
    pub remaining: Option<f64>,
    /// 已完成工時（小時）。
    pub completed: Option<f64>,
    /// 開始、完成、目標日期（ISO 8601）；空字串表示清除。
    pub start_date: Option<String>,
    pub finish_date: Option<String>,
    pub target_date: Option<String>,
    /// 設定上層（換掉原本的上層）；0 表示移除上層。
    pub parent: Option<u64>,
    /// 加入的關聯（子項目、相關、前置、後續…）。
    pub links_add: Vec<LinkChange>,
    /// 移除的關聯。
    pub links_remove: Vec<LinkChange>,
    /// 加入附件：先用 `ado_attachment_upload` 上傳，這裡是回傳的網址。
    pub attachments: Option<Vec<String>>,
    /// 拿掉的附件（網址）：在 oMarker 裡改好的 Excel 附件上傳成新的附件後，拿掉原本的那一個。
    /// 已經不在工作項目上（被別人換掉或刪除）時不更新。
    pub attachments_remove: Vec<String>,
}

/// 比對附件網址用：不分大小寫、不看 `?fileName=` 這類參數。
fn attachment_key(url: &str) -> String {
    url.split(['?', '#'])
        .next()
        .unwrap_or_default()
        .trim_end_matches('/')
        .to_ascii_lowercase()
}

/// 加入或移除的一個關聯：種類（`parent`、`child`、`related`、`predecessor`、`successor`）與對方的編號。
#[derive(Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LinkChange {
    pub kind: String,
    pub id: u64,
}

/// 關聯種類對應的連結類型。
pub(super) fn link_rel(kind: &str) -> Option<&'static str> {
    Some(match kind {
        "parent" => "System.LinkTypes.Hierarchy-Reverse",
        "child" => "System.LinkTypes.Hierarchy-Forward",
        "related" => "System.LinkTypes.Related",
        "predecessor" => "System.LinkTypes.Dependency-Reverse",
        "successor" => "System.LinkTypes.Dependency-Forward",
        _ => return None,
    })
}

/// 關聯指到的工作項目編號（`.../_apis/wit/workItems/42`）。
fn relation_target(r: &Value) -> Option<u64> {
    let url = str_of(r, "url")?;
    let at = url.to_ascii_lowercase().rfind("/workitems/")?;
    url[at + "/workitems/".len()..].parse().ok()
}

/// 關聯與附件是用「第幾個」移除的：讀完之後、送出之前別人剛好也改了，位置就會跑掉而移除錯的。
/// 要移除東西、又還沒有檢查修訂版本時，加上「版本要和剛才讀到的一樣」。
pub(super) fn require_same_rev(ops: &mut Vec<Value>, rev: Option<u64>) {
    let tested = ops
        .iter()
        .any(|op| op["op"] == "test" && op["path"] == "/rev");
    if let (false, true, Some(rev)) = (tested, ops.iter().any(|op| op["op"] == "remove"), rev) {
        ops.insert(
            0,
            serde_json::json!({ "op": "test", "path": "/rev", "value": rev }),
        );
    }
}

/// 改關聯的 JSON Patch：先移除（由後往前，前面的位置才不會跑掉），再加入（加在最後）。
/// `relations` 是工作項目目前的關聯（移除時要知道位置；已經有的關聯不重複加）。
pub(super) fn link_ops(
    change: &WorkItemChange,
    relations: &[Value],
    base: &str,
    id: u64,
) -> Result<Vec<Value>, String> {
    let mut adds: Vec<(&'static str, u64)> = vec![];
    if let Some(p) = change.parent.filter(|p| *p != 0) {
        adds.push(("System.LinkTypes.Hierarchy-Reverse", p));
    }
    for l in &change.links_add {
        let rel =
            link_rel(&l.kind).ok_or_else(|| tr!("看不懂的關聯種類：{kind}", kind = l.kind))?;
        adds.push((rel, l.id));
    }
    let mut removes: Vec<(&'static str, u64)> = vec![];
    for l in &change.links_remove {
        let rel =
            link_rel(&l.kind).ok_or_else(|| tr!("看不懂的關聯種類：{kind}", kind = l.kind))?;
        removes.push((rel, l.id));
    }
    if adds.iter().any(|(_, target)| *target == id) {
        return Err(tr!("不能把工作項目連到自己"));
    }
    let attachment_at = |url: &str| {
        let key = attachment_key(url);
        relations.iter().position(|r| {
            str_of(r, "rel") == Some("AttachedFile")
                && str_of(r, "url").is_some_and(|u| attachment_key(u) == key)
        })
    };
    if change
        .attachments_remove
        .iter()
        .any(|url| attachment_at(url).is_none())
    {
        return Err(tr!(
            "原本的附件已經不在這個工作項目上了（可能被別人換掉或刪除）"
        ));
    }
    let removed_attachments: Vec<usize> = change
        .attachments_remove
        .iter()
        .filter_map(|url| attachment_at(url))
        .collect();
    let mut indexes: Vec<usize> = relations
        .iter()
        .enumerate()
        .filter(|(i, r)| {
            let rel = str_of(r, "rel").unwrap_or_default();
            let target = relation_target(r);
            // 換上層：原本的上層（不管是哪一個）都拿掉。
            (change.parent.is_some() && rel == "System.LinkTypes.Hierarchy-Reverse")
                || removed_attachments.contains(i)
                || removes
                    .iter()
                    .any(|(want, t)| *want == rel && Some(*t) == target)
        })
        .map(|(i, _)| i)
        .collect();
    indexes.sort_unstable_by(|a, b| b.cmp(a));
    let mut ops: Vec<Value> = indexes
        .iter()
        .map(|i| serde_json::json!({ "op": "remove", "path": format!("/relations/{i}") }))
        .collect();
    let kept = |rel: &str, target: u64| {
        relations.iter().enumerate().any(|(i, r)| {
            !indexes.contains(&i)
                && str_of(r, "rel") == Some(rel)
                && relation_target(r) == Some(target)
        })
    };
    let mut seen: Vec<(&str, u64)> = vec![];
    for (rel, target) in adds {
        if kept(rel, target) || seen.contains(&(rel, target)) {
            continue;
        }
        seen.push((rel, target));
        ops.push(serde_json::json!({
            "op": "add",
            "path": "/relations/-",
            "value": {
                "rel": rel,
                "url": format!("{}/_apis/wit/workItems/{target}", base.trim_end_matches('/')),
            },
        }));
    }
    Ok(ops)
}

/// 換掉附件時（`attachments_remove` 的第 n 個換成 `attachments` 的第 n 個）：原本附件的註解帶到新的附件上。
pub(super) fn carry_attachment_comments(
    ops: &mut [Value],
    change: &WorkItemChange,
    relations: &[Value],
) {
    let added = change.attachments.as_deref().unwrap_or_default();
    for (old, new) in change.attachments_remove.iter().zip(added) {
        let key = attachment_key(old);
        let Some(comment) = relations
            .iter()
            .find(|r| {
                str_of(r, "rel") == Some("AttachedFile")
                    && str_of(r, "url").is_some_and(|u| attachment_key(u) == key)
            })
            .and_then(|r| r.get("attributes"))
            .and_then(|a| str_of(a, "comment"))
            .filter(|c| !c.trim().is_empty())
        else {
            continue;
        };
        if let Some(op) = ops.iter_mut().find(|op| {
            op["op"] == "add"
                && op["value"]["rel"] == "AttachedFile"
                && op["value"]["url"].as_str() == Some(new.as_str())
        }) {
            op["value"]["attributes"] = serde_json::json!({ "comment": comment });
        }
    }
}

/// 附件一次最多多大（Azure DevOps 預設的上限是 60 MB）。
pub(super) const MAX_ATTACHMENT: usize = 60 * 1024 * 1024;

/// 加入的附件必須是這台伺服器的工作項目附件（不能把任意網址掛成附件）。
pub(super) fn check_attachments(change: &WorkItemChange, base: &str) -> Result<(), String> {
    let base = base.trim_end_matches('/').to_ascii_lowercase();
    for url in change.attachments.iter().flatten() {
        let lower = url.to_ascii_lowercase();
        if !lower.starts_with(&format!("{base}/")) || !lower.contains("/_apis/wit/attachments/") {
            return Err(tr!("附件的網址不正確"));
        }
    }
    Ok(())
}

/// 標題最多幾個字（Azure DevOps 的限制）。
pub(super) const MAX_TITLE: usize = 255;

/// 檢查要更新的欄位：標題不可以是空的或太長、優先順序只能是 1～4。
pub(super) fn check_change(change: &WorkItemChange) -> Result<(), String> {
    if let Some(title) = &change.title {
        if title.trim().is_empty() {
            return Err(tr!("請輸入標題"));
        }
        if title.trim().chars().count() > MAX_TITLE {
            return Err(tr!("標題最多 {n} 個字", n = MAX_TITLE));
        }
    }
    if change.priority.is_some_and(|p| !(1..=4).contains(&p)) {
        return Err(tr!("優先順序要是 1 到 4"));
    }
    if [change.remaining, change.completed]
        .into_iter()
        .flatten()
        .any(|h| !h.is_finite() || h < 0.0)
    {
        return Err(tr!("工時要是 0 或正數"));
    }
    let bad_date =
        |d: &str| !d.trim().is_empty() && chrono::DateTime::parse_from_rfc3339(d.trim()).is_err();
    if [&change.start_date, &change.finish_date, &change.target_date]
        .into_iter()
        .flatten()
        .any(|d| bad_date(d))
    {
        return Err(tr!("日期的格式不對"));
    }
    Ok(())
}

/// 標籤欄位的值：去掉空白、分號（標籤之間用分號隔開）與重複的（不分大小寫）。
pub(super) fn tags_value(tags: &[String]) -> String {
    let mut out: Vec<String> = vec![];
    for tag in tags {
        let tag = tag.replace(';', " ");
        let tag = tag.trim();
        if !tag.is_empty() && !out.iter().any(|t| t.to_lowercase() == tag.to_lowercase()) {
            out.push(tag.to_string());
        }
    }
    out.join("; ")
}

/// 更新工作項目要送出的 JSON Patch。`me` 是登入的帳號（指派給我用）。
pub(super) fn change_ops(change: &WorkItemChange, me: &str) -> Vec<Value> {
    let mut ops = vec![];
    if let Some(rev) = change.rev {
        ops.push(serde_json::json!({ "op": "test", "path": "/rev", "value": rev }));
    }
    if let Some(title) = change
        .title
        .as_deref()
        .map(str::trim)
        .filter(|t| !t.is_empty())
    {
        ops.push(
            serde_json::json!({ "op": "add", "path": "/fields/System.Title", "value": title }),
        );
    }
    if let Some(priority) = change.priority {
        ops.push(serde_json::json!({ "op": "add", "path": "/fields/Microsoft.VSTS.Common.Priority", "value": priority }));
    }
    if let Some(iteration) = change
        .iteration
        .as_deref()
        .map(str::trim)
        .filter(|i| !i.is_empty())
    {
        ops.push(serde_json::json!({ "op": "add", "path": "/fields/System.IterationPath", "value": iteration }));
    }
    if let Some(tags) = &change.tags {
        // 空字串就是清除所有標籤。
        ops.push(serde_json::json!({ "op": "add", "path": "/fields/System.Tags", "value": tags_value(tags) }));
    }
    // 長文字欄位（HTML）：空字串就是清除。
    for (field, value) in [
        ("System.Description", &change.description),
        (
            "Microsoft.VSTS.Common.AcceptanceCriteria",
            &change.acceptance_criteria,
        ),
        ("Microsoft.VSTS.TCM.ReproSteps", &change.repro_steps),
    ] {
        if let Some(html) = value {
            ops.push(serde_json::json!({ "op": "add", "path": format!("/fields/{field}"), "value": html.trim() }));
        }
    }
    if let Some(state) = change.state.as_deref().filter(|s| !s.is_empty()) {
        ops.push(
            serde_json::json!({ "op": "add", "path": "/fields/System.State", "value": state }),
        );
    }
    if change.assign_to_me {
        ops.push(
            serde_json::json!({ "op": "add", "path": "/fields/System.AssignedTo", "value": me }),
        );
    } else if let Some(who) = change.assigned_to.as_deref().map(str::trim) {
        // 空的就是取消指派。
        ops.push(
            serde_json::json!({ "op": "add", "path": "/fields/System.AssignedTo", "value": who }),
        );
    }
    for url in change.attachments.iter().flatten() {
        ops.push(serde_json::json!({
            "op": "add",
            "path": "/relations/-",
            "value": { "rel": "AttachedFile", "url": url },
        }));
    }
    for (field, hours) in [
        ("Microsoft.VSTS.Scheduling.RemainingWork", change.remaining),
        ("Microsoft.VSTS.Scheduling.CompletedWork", change.completed),
    ] {
        if let Some(h) = hours {
            ops.push(
                serde_json::json!({ "op": "add", "path": format!("/fields/{field}"), "value": h }),
            );
        }
    }
    for (field, date) in [
        (START_DATE, &change.start_date),
        (FINISH_DATE, &change.finish_date),
        (TARGET_DATE, &change.target_date),
    ] {
        match date.as_deref().map(str::trim) {
            Some("") => {
                ops.push(serde_json::json!({ "op": "remove", "path": format!("/fields/{field}") }))
            }
            Some(d) => ops.push(
                serde_json::json!({ "op": "add", "path": format!("/fields/{field}"), "value": d }),
            ),
            None => {}
        }
    }
    if let Some(comment) = change.comment.as_deref().filter(|c| !c.trim().is_empty()) {
        // System.History 就是工作項目的討論（所有版本的伺服器都支援）。
        ops.push(
            serde_json::json!({ "op": "add", "path": "/fields/System.History", "value": comment }),
        );
    }
    ops
}

/// 改狀態、指派給我、留言、標題、優先順序、Sprint、標籤、說明、驗收條件、重現步驟（可以一起）。
#[tauri::command]
pub async fn ado_work_item_update(
    app: AppHandle,
    id: u64,
    change: WorkItemChange,
) -> Result<(), String> {
    let (a, pat) = require(&app)?;
    check_change(&change)?;
    check_attachments(&change, &a.url)?;
    crate::io::blocking_for(TIMEOUT, move || {
        let me = assign_me(&a);
        let mut ops = change_ops(&change, &me);
        if change.parent.is_some()
            || !change.links_add.is_empty()
            || !change.links_remove.is_empty()
            || !change.attachments_remove.is_empty()
        {
            // 移除關聯要知道它在第幾個；也順便避免重複加入一樣的關聯。
            let current = get(
                &a.url,
                &pat,
                &format!("/_apis/wit/workitems/{id}?$expand=relations"),
                &tr!("讀取工作項目"),
            )?;
            let relations = current
                .get("relations")
                .and_then(Value::as_array)
                .map_or(&[][..], Vec::as_slice);
            ops.extend(link_ops(&change, relations, &a.url, id)?);
            carry_attachment_comments(&mut ops, &change, relations);
            require_same_rev(&mut ops, current.get("rev").and_then(Value::as_u64));
        }
        if ops.iter().all(|op| op["op"] == "test") {
            return Ok(());
        }
        let saved = patch_item_response(&a.url, &pat, id, &Value::Array(ops))?;
        // 改了標籤：看回應，伺服器上的標籤要和送出去的一樣。有些伺服器收到「add」只會加不會減（移除其中一個
        // 沒有效果）、收到空字串不會清掉，回應卻是成功——換別的寫法再送，還是不對就照實說，不要當成已經改好了。
        if let Some(tags) = &change.tags {
            settle_tags(tags, saved, |ops| {
                patch_item_response(&a.url, &pat, id, ops)
            })?;
        }
        Ok(())
    })
    .await
}

/// 回應裡的標籤（小寫、排序過，方便比對）；回應讀不出來時是 None。
fn tags_in(saved: &Value) -> Option<Vec<String>> {
    let fields = saved.get("fields")?;
    let mut tags: Vec<String> = str_of(fields, "System.Tags")
        .unwrap_or_default()
        .split(';')
        .map(|t| t.trim().to_lowercase())
        .filter(|t| !t.is_empty())
        .collect();
    tags.sort();
    tags.dedup();
    Some(tags)
}

/// 回應裡的標籤和想要的一樣（不分大小寫、順序）；回應讀不出來時沒辦法確認，當成一樣。
pub(super) fn tags_match(saved: &Value, want: &[String]) -> bool {
    let Some(have) = tags_in(saved) else {
        return true;
    };
    let mut want: Vec<String> = tags_value(want)
        .split(';')
        .map(|t| t.trim().to_lowercase())
        .filter(|t| !t.is_empty())
        .collect();
    want.sort();
    have == want
}

/// 把標籤設成 `tags` 的 JSON Patch（`op` 是 "add" 或 "replace"；`saved` 是上一次的回應，帶著最新的修訂版本）。
pub(super) fn set_tags_ops(saved: &Value, tags: &[String], op: &str) -> Value {
    let mut ops = vec![];
    if let Some(rev) = saved.get("rev").and_then(Value::as_u64) {
        ops.push(serde_json::json!({ "op": "test", "path": "/rev", "value": rev }));
    }
    ops.push(
        serde_json::json!({ "op": op, "path": "/fields/System.Tags", "value": tags_value(tags) }),
    );
    Value::Array(ops)
}

/// 送出更新後確認標籤真的變成 `tags`（`saved` 是剛才更新的回應）；不一樣就換寫法再送：
/// 先用「replace」（要清空時用「移除欄位」），還是不對就先移除整個欄位、再把要留的加回去。
/// 都試過還是不對才回報錯誤。`send` 送出一個 JSON Patch、回傳伺服器回應的工作項目。
pub(super) fn settle_tags(
    tags: &[String],
    saved: Value,
    send: impl Fn(&Value) -> Result<Value, String>,
) -> Result<(), String> {
    if tags_match(&saved, tags) {
        return Ok(());
    }
    let empty = tags_value(tags).is_empty();
    let failed = || tr!("伺服器沒有照著更新標籤，請到 Azure DevOps 網頁上修改");
    // 換寫法的那一次被伺服器拒絕（例如不接受 replace）不算失敗，接著試下一種。
    let first = if empty {
        send(&clear_tags_ops(&saved))
    } else {
        send(&set_tags_ops(&saved, tags, "replace"))
    };
    let after = match first {
        Ok(v) if tags_match(&v, tags) => return Ok(()),
        Ok(v) if !v.is_null() => v,
        _ => saved,
    };
    if empty {
        return Err(failed());
    }
    let cleared = send(&clear_tags_ops(&after)).map_err(|_| failed())?;
    let last = send(&set_tags_ops(&cleared, tags, "add")).map_err(|_| failed())?;
    if tags_match(&last, tags) {
        Ok(())
    } else {
        Err(failed())
    }
}

/// 用「移除欄位」清掉標籤的 JSON Patch（`saved` 是剛才更新的回應，帶著最新的修訂版本）。
pub(super) fn clear_tags_ops(saved: &Value) -> Value {
    let mut ops = vec![];
    if let Some(rev) = saved.get("rev").and_then(Value::as_u64) {
        ops.push(serde_json::json!({ "op": "test", "path": "/rev", "value": rev }));
    }
    ops.push(serde_json::json!({ "op": "remove", "path": "/fields/System.Tags" }));
    Value::Array(ops)
}

/// 送出一個工作項目的 JSON Patch，錯誤換成看得懂的說明。
pub(super) fn patch_item(base: &str, pat: &str, id: u64, ops: &Value) -> Result<(), String> {
    patch_item_response(base, pat, id, ops).map(|_| ())
}

/// 同 [`patch_item`]，回傳伺服器回應的工作項目（更新後的欄位與修訂版本；讀不出來時是 Null）。
pub(super) fn patch_item_response(
    base: &str,
    pat: &str,
    id: u64,
    ops: &Value,
) -> Result<Value, String> {
    let res = crate::update::agent()
        .patch(&format!(
            "{base}/_apis/wit/workitems/{id}?api-version={API_VERSION}"
        ))
        .config()
        .http_status_as_error(false)
        .build()
        .header("Authorization", &basic(pat))
        .header("Accept", "application/json")
        .header("Content-Type", "application/json-patch+json")
        .send(&ops.to_string());
    let mut r = res.map_err(|e| {
        tr!(
            "更新工作項目失敗：連不到 Azure DevOps 伺服器，請確認網路或 VPN 連線（{e}）",
            e = e
        )
    })?;
    let code = r.status().as_u16();
    let text = r.body_mut().read_to_string().unwrap_or_default();
    if code < 400 {
        return Ok(serde_json::from_str(&text).unwrap_or(Value::Null));
    }
    let message = serde_json::from_str::<Value>(&text)
        .ok()
        .and_then(|v| str_of(&v, "message").map(str::to_string))
        .unwrap_or_default();
    Err(match code {
        401 => tr!(
            "更新工作項目失敗：個人存取權杖無效或已過期，或權杖沒有「工作項目：讀取與寫入」的權限"
        ),
        403 => tr!("更新工作項目失敗：沒有權限修改這個工作項目"),
        // 修訂版本不同：開啟之後被別人改過了。
        409 | 412 => tr!("這個工作項目在你開啟之後被別人改過了，請重新整理後再試一次"),
        _ if message.is_empty() => tr!("更新工作項目失敗：伺服器回應 {code}", code = code),
        _ => tr!("更新工作項目失敗：{message}", message = message),
    })
}

#[derive(Deserialize, Debug, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct NewWorkItem {
    pub project: String,
    pub kind: String,
    pub title: String,
    /// 內容（HTML）；Bug 放在「重現步驟」，其他類型放在「描述」。
    pub description: Option<String>,
    pub assign_to_me: bool,
    /// 指派給誰（團隊成員清單裡的帳號）；有給時不看 `assign_to_me`。
    pub assigned_to: Option<String>,
    /// 上層工作項目的編號。
    pub parent: Option<u64>,
    /// 放進哪個反覆項目（Sprint）的路徑；沒給時由伺服器決定（通常是專案的根）。
    pub iteration: Option<String>,
    /// 剩餘工時（小時）；沒給時用原始估計。
    pub remaining: Option<f64>,
    /// 優先順序（1～4）。
    pub priority: Option<u8>,
    /// 區域路徑。
    pub area: Option<String>,
    pub tags: Vec<String>,
    /// 活動（例如 Development；Task 才有）。
    pub activity: Option<String>,
    /// 原始估計（小時；Task 才有）。
    pub original_estimate: Option<f64>,
}

/// 「指派給我」送出的身分。帳號是「網域\帳號」或信箱時用帳號；有些伺服器的登入資訊只有帳號本身
/// （例如員工編號 00012345），直接送出會被拒絕（unknown identity），這時改用顯示名稱，伺服器會用名稱找到人。
pub(super) fn assign_me(a: &Account) -> String {
    match a.account.as_deref().map(str::trim) {
        Some(acc) if acc.contains('\\') || acc.contains('@') => acc.to_string(),
        _ => a.name.trim().to_string(),
    }
}

/// 建立工作項目要送出的 JSON Patch。`me` 是登入的帳號，`base` 是集合的網址（上層連結用）。
pub(super) fn create_ops(item: &NewWorkItem, me: &str, base: &str) -> Vec<Value> {
    let mut ops = vec![
        serde_json::json!({ "op": "add", "path": "/fields/System.Title", "value": item.title.trim() }),
    ];
    if let Some(html) = item.description.as_deref().filter(|d| !d.trim().is_empty()) {
        let field = if item.kind.eq_ignore_ascii_case("Bug") {
            "Microsoft.VSTS.TCM.ReproSteps"
        } else {
            "System.Description"
        };
        ops.push(
            serde_json::json!({ "op": "add", "path": format!("/fields/{field}"), "value": html }),
        );
    }
    let who = item
        .assigned_to
        .as_deref()
        .map(str::trim)
        .filter(|w| !w.is_empty())
        .or(item.assign_to_me.then_some(me));
    if let Some(who) = who {
        ops.push(
            serde_json::json!({ "op": "add", "path": "/fields/System.AssignedTo", "value": who }),
        );
    }
    if let Some(iteration) = item
        .iteration
        .as_deref()
        .map(str::trim)
        .filter(|i| !i.is_empty())
    {
        ops.push(serde_json::json!({ "op": "add", "path": "/fields/System.IterationPath", "value": iteration }));
    }
    if let Some(area) = item
        .area
        .as_deref()
        .map(str::trim)
        .filter(|a| !a.is_empty())
    {
        ops.push(
            serde_json::json!({ "op": "add", "path": "/fields/System.AreaPath", "value": area }),
        );
    }
    if let Some(p) = item.priority.filter(|p| (1..=4).contains(p)) {
        ops.push(
            serde_json::json!({ "op": "add", "path": format!("/fields/{PRIORITY}"), "value": p }),
        );
    }
    let tags: Vec<&str> = item
        .tags
        .iter()
        .map(|t| t.trim())
        .filter(|t| !t.is_empty())
        .collect();
    if !tags.is_empty() {
        ops.push(serde_json::json!({ "op": "add", "path": "/fields/System.Tags", "value": tags.join("; ") }));
    }
    if let Some(activity) = item
        .activity
        .as_deref()
        .map(str::trim)
        .filter(|a| !a.is_empty())
    {
        ops.push(serde_json::json!({ "op": "add", "path": format!("/fields/{ACTIVITY}"), "value": activity }));
    }
    let hours = |h: Option<f64>| h.filter(|h| h.is_finite() && *h >= 0.0);
    let estimate = hours(item.original_estimate);
    if let Some(h) = estimate {
        ops.push(serde_json::json!({ "op": "add", "path": format!("/fields/{ORIGINAL_ESTIMATE}"), "value": h }));
    }
    // 剩餘工時沒填時和原始估計一樣（網頁版也是這樣用的）。
    if let Some(h) = hours(item.remaining).or(estimate) {
        ops.push(
            serde_json::json!({ "op": "add", "path": format!("/fields/{REMAINING}"), "value": h }),
        );
    }
    if let Some(parent) = item.parent {
        ops.push(serde_json::json!({
            "op": "add",
            "path": "/relations/-",
            "value": {
                "rel": "System.LinkTypes.Hierarchy-Reverse",
                "url": format!("{}/_apis/wit/workItems/{parent}", base.trim_end_matches('/')),
            }
        }));
    }
    ops
}

/// 建立工作項目，回傳新的工作項目。
#[tauri::command]
pub async fn ado_work_item_create(app: AppHandle, item: NewWorkItem) -> Result<WorkItem, String> {
    let (a, pat) = require(&app)?;
    if item.title.trim().is_empty() {
        return Err(tr!("請輸入標題"));
    }
    crate::io::blocking_for(TIMEOUT, move || {
        let me = assign_me(&a);
        let ops = create_ops(&item, &me, &a.url);
        let res = crate::update::agent()
            .post(&format!(
                "{}/{}/_apis/wit/workitems/${}?api-version={API_VERSION}",
                a.url,
                encode_segment(&item.project),
                encode_segment(&item.kind)
            ))
            .config()
            .http_status_as_error(false)
            .build()
            .header("Authorization", &basic(&pat))
            .header("Accept", "application/json")
            .header("Content-Type", "application/json-patch+json")
            .send(&Value::Array(ops).to_string());
        let mut r = res.map_err(|e| {
            tr!(
                "建立工作項目失敗：連不到 Azure DevOps 伺服器，請確認網路或 VPN 連線（{e}）",
                e = e
            )
        })?;
        let code = r.status().as_u16();
        let text = r.body_mut().read_to_string().unwrap_or_default();
        let v = serde_json::from_str::<Value>(&text).ok();
        if code < 400 {
            return v
                .as_ref()
                .and_then(|v| item_of(&a.url, v))
                .ok_or_else(|| tr!("建立工作項目失敗：伺服器的回應不是預期的格式"));
        }
        let message = v
            .as_ref()
            .and_then(|v| str_of(v, "message").map(str::to_string))
            .unwrap_or_default();
        Err(match code {
            401 => tr!("建立工作項目失敗：個人存取權杖無效或已過期，或權杖沒有「工作項目：讀取與寫入」的權限"),
            403 => tr!("建立工作項目失敗：沒有權限在這個專案建立工作項目"),
            _ if message.is_empty() => tr!("建立工作項目失敗：伺服器回應 {code}", code = code),
            _ => tr!("建立工作項目失敗：{message}", message = message),
        })
    })
    .await
}

/// 工作項目內文裡的圖片：附件要用權杖才能讀，網頁元件自己載不到。
/// 只讀取連線中那台伺服器上的網址，不跟隨轉址（權杖不會被送到別的地方），回傳 data: 網址。
#[tauri::command]
pub async fn ado_image(app: AppHandle, url: String) -> Result<String, String> {
    let (a, pat) = require(&app)?;
    let lower = url.to_ascii_lowercase();
    if !(lower.starts_with("https://") || lower.starts_with("http://"))
        || !same_server(&url, &a.url)
    {
        return Err(tr!("只能讀取 Azure DevOps 伺服器上的圖片"));
    }
    crate::io::blocking_for(TIMEOUT, move || {
        let mut res = crate::update::agent()
            .get(&url)
            .config()
            .max_redirects(0)
            .build()
            .header("Authorization", &basic(&pat))
            .call()
            .map_err(|e| tr!("無法讀取圖片：{e}", e = e))?;
        let mime = res
            .headers()
            .get("content-type")
            .and_then(|v| v.to_str().ok())
            .unwrap_or_default()
            .split(';')
            .next()
            .unwrap_or_default()
            .trim()
            .to_ascii_lowercase();
        if !mime.starts_with("image/") || mime == "image/svg+xml" {
            return Err(tr!("無法讀取圖片：不是圖片"));
        }
        let bytes = res
            .body_mut()
            .with_config()
            .limit(10 * 1024 * 1024)
            .read_to_vec()
            .map_err(|e| tr!("無法讀取圖片：{e}", e = e))?;
        Ok(data_url(&mime, bytes))
    })
    .await
}
