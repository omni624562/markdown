//! 調整 Backlog 的順序（Sprint 進度裡拖曳）：只改順序的欄位（StackRank／BacklogPriority），
//! 各版本的伺服器都一樣。寫入前重新讀一次目前的順序，被別人改過就不動。

use super::*;

/// 順序改了的工作項目（復原時送回來）。
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct RankChange {
    pub(super) id: u64,
    /// 原本的順序；沒有排過是 None。
    pub(super) before: Option<f64>,
    pub(super) after: f64,
}

struct Current {
    id: u64,
    rev: Option<u64>,
    /// 用哪個欄位、順序。
    rank: Option<(&'static str, f64)>,
}

fn stale() -> String {
    tr!("順序剛剛被別人改過了，沒有移動。請看過新的順序再試一次")
}

/// 目前的順序，照 `ids` 的先後；兩個欄位的讀法和 `backlog_ranks` 一樣。
fn read_current(base: &str, pat: &str, ids: &[u64]) -> Result<Vec<Current>, String> {
    let read = |fields: &str| -> Result<Vec<Current>, String> {
        let mut found = std::collections::HashMap::new();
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
            for v in values(&res) {
                let Some(id) = v.get("id").and_then(Value::as_u64) else {
                    continue;
                };
                let rank = RANK_FIELDS.iter().find_map(|name| {
                    let rank = v.get("fields")?.get(name)?.as_f64()?;
                    Some((*name, rank))
                });
                let rev = v.get("rev").and_then(Value::as_u64);
                found.insert(id, Current { id, rev, rank });
            }
        }
        // 有項目不見了（刪除、沒有權限）：畫面上的順序是舊的。
        ids.iter()
            .map(|id| found.remove(id).ok_or_else(stale))
            .collect()
    };
    read(&RANK_FIELDS.join(",")).or_else(|first| {
        read(RANK_FIELDS[0])
            .or_else(|_| read(RANK_FIELDS[1]))
            .map_err(|_| first)
    })
}

/// 把 `moved` 放到 `order`（移動之後的先後）裡的位置，要改哪些項目的順序。
///
/// 通常只有 `moved` 自己：放在前後兩個的中間。沒有排過順序的項目都排在最後面，
/// 放到它們後面時，前面那幾個也要給順序才排得出來。
pub(super) fn plan_ranks(
    order: &[(u64, Option<f64>)],
    moved: u64,
) -> Result<Vec<(u64, f64)>, String> {
    let at = order
        .iter()
        .position(|(id, _)| *id == moved)
        .ok_or_else(stale)?;
    // 其他的項目要還是畫面上的先後：有順序的由小到大，沒有的在最後。
    let others: Vec<f64> = order
        .iter()
        .filter(|(id, _)| *id != moved)
        .map(|(_, r)| r.unwrap_or(f64::INFINITY))
        .collect();
    if others.windows(2).any(|w| w[0] > w[1]) {
        return Err(stale());
    }
    let ranked = |r: &(u64, Option<f64>)| r.1;
    let last = order[..at].iter().rposition(|r| r.1.is_some());
    let low = last.and_then(|i| order[i].1);
    let high = order[at + 1..].iter().find_map(ranked);
    let ids = &order[last.map_or(0, |i| i + 1)..=at];
    let count = ids.len() as f64;
    let (start, step) = match (low, high) {
        (Some(l), Some(h)) => (l, (h - l) / (count + 1.0)),
        (Some(l), None) => (l, 1.0),
        // 放到最前面：不要變成負的（0 以下的順序有些版本不接受）。
        (None, Some(h)) if h > count + 1.0 => (h - count - 1.0, 1.0),
        (None, Some(h)) if h > 0.0 => (0.0, h / (count + 1.0)),
        (None, Some(h)) => (h - count - 1.0, 1.0),
        // 都還沒有順序：和伺服器給新項目的數字差不多大，不會跳到整個 Backlog 的最前面。
        (None, None) => (1_000_000_000.0, 1000.0),
    };
    let changes: Vec<(u64, f64)> = ids
        .iter()
        .enumerate()
        .map(|(i, (id, _))| (*id, start + step * (i as f64 + 1.0)))
        .collect();
    // 前後兩個一樣大（或近到放不下）：排不進去。
    let mut previous = low.unwrap_or(f64::NEG_INFINITY);
    for (_, rank) in &changes {
        if *rank <= previous || high.is_some_and(|h| *rank >= h) {
            return Err(tr!(
                "前後兩個項目的順序值一樣，中間放不下。請在 Azure DevOps 網頁上移動一次，再回來調整"
            ));
        }
        previous = *rank;
    }
    Ok(changes)
}

/// 改一個工作項目順序的 JSON Patch：只動順序的欄位，而且讀了之後沒有被改過才寫。
pub(super) fn rank_ops(field: &str, rank: Option<f64>, rev: Option<u64>) -> Value {
    let path = format!("/fields/{field}");
    let mut ops = vec![];
    if let Some(rev) = rev {
        ops.push(serde_json::json!({ "op": "test", "path": "/rev", "value": rev }));
    }
    ops.push(match rank {
        Some(rank) => serde_json::json!({ "op": "add", "path": path, "value": rank }),
        None => serde_json::json!({ "op": "remove", "path": path }),
    });
    Value::Array(ops)
}

/// 把改過的順序放回去；順序又被改過的（不是我們寫的那個值）不動。回傳放回去幾個。
fn put_back(base: &str, pat: &str, changes: &[RankChange]) -> Result<usize, String> {
    let ids: Vec<u64> = changes.iter().map(|c| c.id).collect();
    let mut done = 0;
    for (now, change) in read_current(base, pat, &ids)?.iter().zip(changes) {
        let Some((field, rank)) = now.rank else {
            continue;
        };
        if rank == change.after {
            patch_item(base, pat, now.id, &rank_ops(field, change.before, now.rev))?;
            done += 1;
        }
    }
    Ok(done)
}

/// 做完移動：`order` 是移動之後的先後。中途失敗時把已經改的放回去。
pub(super) fn reorder(
    base: &str,
    pat: &str,
    order: &[u64],
    moved: u64,
) -> Result<Vec<RankChange>, String> {
    let current = read_current(base, pat, order)?;
    let ranks: Vec<_> = current
        .iter()
        .map(|c| (c.id, c.rank.map(|r| r.1)))
        .collect();
    // 專案用哪個欄位：看其他項目；都還沒有順序時先試第一個，伺服器沒有這個欄位再試另一個。
    let known = current.iter().find_map(|c| c.rank.map(|r| r.0));
    let mut field = known.unwrap_or(RANK_FIELDS[0]);
    let mut done: Vec<RankChange> = vec![];
    for (id, after) in plan_ranks(&ranks, moved)? {
        let Some(item) = current.iter().find(|c| c.id == id) else {
            continue;
        };
        let write = |field| patch_item(base, pat, id, &rank_ops(field, Some(after), item.rev));
        let mut res = write(field);
        if res.is_err() && known.is_none() && done.is_empty() && write(RANK_FIELDS[1]).is_ok() {
            field = RANK_FIELDS[1];
            res = Ok(());
        }
        if let Err(e) = res {
            let _ = put_back(base, pat, &done);
            return Err(e);
        }
        let before = item.rank.map(|r| r.1);
        done.push(RankChange { id, before, after });
    }
    Ok(done)
}

/// 調整 Backlog 的順序：把 `moved` 移到 `order`（移動之後，同一層的先後）裡的位置。
#[tauri::command]
pub async fn ado_reorder(
    app: AppHandle,
    order: Vec<u64>,
    moved: u64,
) -> Result<Vec<RankChange>, String> {
    let (a, pat) = require(&app)?;
    crate::io::blocking_for(TIMEOUT, move || reorder(&a.url, &pat, &order, moved)).await
}

/// 復原剛才的移動。
#[tauri::command]
pub async fn ado_reorder_undo(app: AppHandle, changes: Vec<RankChange>) -> Result<(), String> {
    let (a, pat) = require(&app)?;
    crate::io::blocking_for(TIMEOUT, move || {
        if put_back(&a.url, &pat, &changes)? == changes.len() {
            Ok(())
        } else {
            Err(tr!("順序在移動之後又被改過了，沒有復原"))
        }
    })
    .await
}
