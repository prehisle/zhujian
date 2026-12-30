//! 从别的软件导入(docs/import-plan.md §3 / §4,#157):看一眼、写进去、撤回,各一个入口。
//!
//! 认字在前端(`src/import-parse.ts`),交过来的每一条**这里全部重新核一遍**;一整批一个事务,
//! 要么全进要么一条不进。写进去的就是普通的随记、卡片和标签:发的 op 与手工新建 / 归类 / 归档
//! 走出来的同形,没有新词汇。
//!
//! ⛔ 每条的写入顺序别换:建条目 → 挂标签 → 完成时刻 → 归档。新行不许生来就带完成 / 归档时刻
//! (0017 / 0030 的触发器),归档以后整行冻结。

use std::collections::{HashMap, HashSet};

use rusqlite::{Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use time::{format_description::well_known::Rfc3339, OffsetDateTime};
use ulid::Ulid;

use crate::board::{self, gate};
use crate::clock::Clock;
use crate::{frindex, notes, oplog, replay, repo, task};

/// 一次最多几条。一趟攥着一把写锁,这么多约一秒;再多由前端分几趟交(规格 §3)。
pub const MAX_ITEMS: usize = 5000;
/// 正文加标签名一共多少字节。
const MAX_BYTES: usize = 8 * 1024 * 1024;
/// 一共挂几次标签(每次一枚 op;光有字节数挡不住「一条挂几万个一个字的标签」)。
const MAX_LINKS: usize = 20_000;

/// 要导入的一条。时刻是 RFC3339。
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct NewItem {
    pub content: String,
    pub tags: Vec<String>,
    pub due_on: Option<String>,
    pub priority: Option<i64>,
    /// 原来没写的由前端照先后填好:几趟写的也是一份,先后得一起算。
    pub created_at: String,
    pub done: bool,
    pub done_at: Option<String>,
}

/// [`check`] 的答复:都是传进来那串的下标 / 原样的名字。
#[derive(Debug, PartialEq, Serialize)]
pub struct Check {
    /// 已经有一模一样的(导入时会跳过)。
    pub existing: Vec<usize>,
    /// 超过单条上限的。
    pub too_long: Vec<usize>,
    /// 名字超过上限的标签:带着它的也写不进去,由前端连那几条一起算「太长」。
    pub long_tags: Vec<String>,
    /// 还没有的标签名(只差大小写的算一枚)。
    pub new_tags: Vec<String>,
    /// 一趟写得下多少:条数、字节、挂标签的次数。
    pub max_items: usize,
    pub max_bytes: usize,
    pub max_links: usize,
}

/// [`import`] 的答复。`topics` = 这次新建的标签;两样都交给 [`undo`] 用。
#[derive(Debug, PartialEq, Serialize)]
pub struct Imported {
    pub ids: Vec<String>,
    pub topics: Vec<String>,
    pub skipped: usize,
}

/// [`undo`] 的答复:进了回收站几条、删掉几个标签。
#[derive(Debug, PartialEq, Serialize)]
pub struct Undone {
    pub items: usize,
    pub topics: usize,
}

/// 只读:先告诉他哪几条会跳过、会新建哪几个标签。真写的时候在事务里重算,这里只是预告。
pub fn check(conn: &Connection, contents: &[String], tags: &[String]) -> Result<Check, String> {
    let have = already_here(conn, contents.iter().map(|c| c.trim()), &[])?;
    let at = |f: &dyn Fn(&str) -> bool| -> Vec<usize> {
        (0..contents.len()).filter(|&i| f(contents[i].trim())).collect()
    };
    let (mut seen, mut new_tags) = (HashSet::new(), Vec::new());
    for t in tags {
        if seen.insert(t.trim().to_ascii_lowercase())
            && repo::topic_id_for_reuse(conn, t.trim()).map_err(|e| e.to_string())?.is_none()
        {
            new_tags.push(t.clone());
        }
    }
    Ok(Check {
        existing: at(&|c| have.contains(c)),
        too_long: at(&|c| repo::ensure_content_fits(c).is_err()),
        long_tags: tags.iter().filter(|t| repo::ensure_content_fits(t.trim()).is_err()).cloned().collect(),
        new_tags,
        max_items: MAX_ITEMS,
        max_bytes: MAX_BYTES,
        max_links: MAX_LINKS,
    })
}

/// 这些正文里哪几句已经有了:两边都去掉首尾空白后一字不差;跟不在回收站里的比(归档册、长文也算)。
/// `except` = 不拿来比的那几条。
fn already_here<'a>(
    conn: &Connection,
    wanted: impl Iterator<Item = &'a str>,
    except: &[String],
) -> Result<HashSet<&'a str>, String> {
    let wanted: HashSet<&str> = wanted.collect();
    let except: HashSet<&str> = except.iter().map(String::as_str).collect();
    let sql = format!("SELECT i.content, i.id FROM items i WHERE NOT ({})", repo::TRASH_WHERE);
    let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
    let mut rows = stmt.query([]).map_err(|e| e.to_string())?;
    let mut have = HashSet::new();
    while let Some(r) = rows.next().map_err(|e| e.to_string())? {
        let content = r.get_ref(0).and_then(|v| v.as_str().map_err(Into::into)).map_err(|e| e.to_string())?;
        if let Some(w) = wanted.get(content.trim()) {
            let id = r.get_ref(1).and_then(|v| v.as_str().map_err(Into::into)).map_err(|e| e.to_string())?;
            if !except.contains(id) {
                have.insert(*w);
            }
        }
    }
    Ok(have)
}

/// 核过的一条。
struct Row<'a> {
    content: &'a str,
    tags: Vec<&'a str>,
    due_on: Option<&'a str>,
    priority: Option<i64>,
    created_at: String,
    done: bool,
    done_at: Option<String>,
}

fn moment(raw: &str) -> Result<OffsetDateTime, String> {
    OffsetDateTime::parse(raw, &Rfc3339).map_err(|_| format!("时刻的写法不对:{raw}"))
}

/// 整批先核完再开写。前端已经挑拣过一遍,走到这儿还不对的一律拒掉整批。
fn verify<'a>(items: &'a [NewItem], to_board: bool, now: OffsetDateTime) -> Result<Vec<Row<'a>>, String> {
    if items.is_empty() {
        return Err("没有要导入的条目".to_string());
    }
    if items.len() > MAX_ITEMS {
        return Err(format!("一次最多导入 {MAX_ITEMS} 条,这里有 {} 条,分几次导", items.len()));
    }
    let (mut bytes, mut links) = (0, 0);
    let mut rows = Vec::with_capacity(items.len());
    for (i, it) in items.iter().enumerate() {
        let content = it.content.trim();
        if content.is_empty() {
            return Err(format!("第 {} 条是空的", i + 1));
        }
        repo::ensure_content_fits(content)?;
        bytes += content.len();
        let mut tags = Vec::with_capacity(it.tags.len());
        for t in &it.tags {
            let t = t.trim();
            if t.is_empty() {
                return Err(format!("第 {} 条有一个标签没有名字", i + 1));
            }
            repo::ensure_content_fits(t)?;
            bytes += t.len();
            tags.push(t);
        }
        links += tags.len();
        if !to_board && (it.due_on.is_some() || it.priority.is_some() || it.done) {
            return Err("随记没有截止日期、优先级和完成".to_string());
        }
        if let Some(d) = &it.due_on {
            if !replay::is_canonical_date(d) {
                return Err(format!("截止日期的写法不对:{d}"));
            }
        }
        if let Some(p) = it.priority {
            if !(1..=3).contains(&p) {
                return Err(format!("优先级只能是 1/2/3(低/中/高)或不设,收到 {p}"));
            }
        }
        if it.done_at.is_some() && !it.done {
            return Err(format!("第 {} 条没做完,却写着完成时刻", i + 1));
        }
        let done_at = match &it.done_at {
            Some(raw) => Some(moment(raw)?).filter(|t| *t <= now),
            None => None,
        };
        rows.push(Row {
            content,
            tags,
            due_on: it.due_on.as_deref(),
            priority: it.priority,
            // 写着将来的按此刻。
            created_at: repo::format_iso_millis(moment(&it.created_at)?.min(now)),
            done: it.done,
            done_at: done_at.map(repo::format_iso_millis),
        });
    }
    if bytes > MAX_BYTES {
        return Err(format!("一次最多导入 {} MB 的字,分几次导", MAX_BYTES / 1024 / 1024));
    }
    if links > MAX_LINKS {
        return Err(format!("一次最多挂 {MAX_LINKS} 次标签,这里有 {links} 次,分几次导"));
    }
    Ok(rows)
}

/// 写进去。`board` = 放到哪块看板,`None` = 随记。做完的生在完成列、当场归档(随记不收做完的)。
/// `earlier` = 同一份分几趟写时,前几趟写进去的号:一份里自己重复的不跳,所以比「已经有了」时不算它们。
pub fn import(
    conn: &mut Connection,
    clock: &mut Clock,
    board: Option<&str>,
    items: &[NewItem],
    earlier: &[String],
    facts: &gate::RuntimeFacts,
) -> Result<Imported, String> {
    let now = OffsetDateTime::now_utc();
    let rows = verify(items, board.is_some(), now)?;
    let now = repo::format_iso_millis(now);

    let tx = conn.transaction().map_err(|e| e.to_string())?;
    let have = already_here(&tx, rows.iter().map(|r| r.content), earlier)?;
    let fresh: Vec<&Row> = rows.iter().filter(|r| !have.contains(r.content)).collect();

    // 每条落哪一列;同一列要的键一次算好,免得每条都去查一次列首。
    let columns = columns_for(&tx, board, &fresh, facts)?;
    let mut keys: HashMap<&str, std::vec::IntoIter<String>> = HashMap::new();
    if board.is_some() {
        for c in &columns {
            if !keys.contains_key(c.as_str()) {
                let n = columns.iter().filter(|x| *x == c).count();
                keys.insert(c, keys_at_front(&tx, c, n)?.into_iter());
            }
        }
    }

    let mut out = Imported { ids: Vec::with_capacity(fresh.len()), topics: Vec::new(), skipped: rows.len() - fresh.len() };
    let mut known: HashMap<&str, String> = HashMap::new();
    for (r, column) in fresh.iter().zip(&columns) {
        let id = Ulid::new().to_string();
        let key = keys.get_mut(column.as_str()).map(|k| k.next().expect("每条都算过一枚键"));
        repo::insert_item_row(&tx, &id, r.content, column, &r.created_at, r.due_on, r.priority, key.as_deref())
            .map_err(|e| e.to_string())?;
        oplog::item_create(&tx, clock, &id)?;

        let mut linked: Vec<String> = Vec::new();
        for name in &r.tags {
            let topic = match known.get(name) {
                Some(t) => t.clone(),
                None => {
                    let t = topic_named(&tx, clock, name, &mut out.topics)?;
                    known.insert(name, t.clone());
                    t
                }
            };
            // 两个只差大小写的名字是同一枚。
            if linked.contains(&topic) {
                continue;
            }
            repo::link_item_topic(&tx, &id, &topic).map_err(|e| e.to_string())?;
            oplog::link_add(&tx, clock, &id, &topic)?;
            linked.push(topic);
        }

        if r.done {
            let n = repo::seal_imported(&tx, &id, r.done_at.as_deref(), &now).map_err(|e| e.to_string())?;
            if n != 1 {
                return Err(format!("归档写入失败(条目 {id},影响 {n} 行),已回滚"));
            }
            if r.done_at.is_some() {
                oplog::item_set(&tx, clock, &id, &["done_at"])?;
            }
            oplog::item_set(&tx, clock, &id, &["sealed_at"])?;
        }
        out.ids.push(id);
    }
    tx.commit().map_err(|e| e.to_string())?;
    Ok(out)
}

/// 每条落哪一列。看板 = 那块看板的落点,做完的 = 它的完成列;随记 = 有标签「已归类」、没有「未归类」。
fn columns_for(
    tx: &Connection,
    board: Option<&str>,
    rows: &[&Row],
    facts: &gate::RuntimeFacts,
) -> Result<Vec<String>, String> {
    let Some(b) = board else {
        return Ok(rows.iter().map(|r| if r.tags.is_empty() { "inbox" } else { "filed" }.to_string()).collect());
    };
    let landing = task::landing_target(tx, Some(b))?;
    gate::ensure_card_may_land(tx, &landing, facts)?;
    let done = if rows.iter().any(|r| r.done) {
        let d = board::done_of(tx, b)?.ok_or_else(|| "这块看板没有完成列".to_string())?;
        gate::ensure_card_may_land(tx, &d, facts)?;
        d
    } else {
        String::new()
    };
    Ok(rows.iter().map(|r| if r.done { done.clone() } else { landing.clone() }).collect())
}

/// 列首连着的 `n` 枚键,按先后给:整批插在列首、自己原来的先后不变。
fn keys_at_front(tx: &Connection, column: &str, n: usize) -> Result<Vec<String>, String> {
    let mut keys: Vec<String> = Vec::with_capacity(n);
    for _ in 0..n {
        let k = match keys.last() {
            None => repo::front_key(tx, column, "").map_err(|e| e.to_string())?,
            Some(next) => frindex::key_between(None, Some(next))?,
        };
        keys.push(k);
    }
    keys.reverse();
    Ok(keys)
}

/// 同名的复用(只差大小写也算),没有才建;新建的记进 `made`。
fn topic_named(tx: &Connection, clock: &mut Clock, name: &str, made: &mut Vec<String>) -> Result<String, String> {
    if let Some(t) = repo::topic_id_for_reuse(tx, name).map_err(|e| e.to_string())? {
        return Ok(t);
    }
    let t = repo::insert_topic(tx, name).map_err(|e| e.to_string())?;
    oplog::topic_create(tx, clock, &t)?;
    notes::assign_new_topic_position(tx, clock, &t)?;
    made.push(t.clone());
    Ok(t)
}

/// 撤回一批:现在还在的全进回收站(他改过、转过、归档过的也一起),已经在回收站的、不在了的跳过。
/// 这次新建的标签,建好以后没人动过、挂着它的又全是这一批的才删。
pub fn undo(
    conn: &mut Connection,
    clock: &mut Clock,
    ids: &[String],
    topics: &[String],
) -> Result<Undone, String> {
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    let mut out = Undone { items: 0, topics: 0 };
    for id in ids {
        let state: Option<(bool, bool)> = tx
            .query_row("SELECT archived_at IS NOT NULL, sealed_at IS NOT NULL FROM items WHERE id = ?1", [id], |r| {
                Ok((r.get(0)?, r.get(1)?))
            })
            .optional()
            .map_err(|e| e.to_string())?;
        let Some((archived, sealed)) = state else { continue };
        // 两样都有的(两台各改各的合出来的)算归档册里的,不算已在回收站。
        if archived && !sealed {
            continue;
        }
        if sealed {
            let n = repo::unseal_task(&tx, id).map_err(|e| e.to_string())?;
            if n != 1 {
                return Err(format!("取消归档失败(条目 {id},影响 {n} 行),已回滚"));
            }
            oplog::item_set(&tx, clock, id, &["sealed_at", "position"])?;
        }
        if !archived {
            // 各自只认自己那种列(删掉的列也认)⇒ 恰有一句命中。
            let n = repo::archive_task(&tx, id).map_err(|e| e.to_string())?
                + repo::archive_idea(&tx, id).map_err(|e| e.to_string())?;
            if n != 1 {
                return Err(format!("移进回收站失败(条目 {id},影响 {n} 行),已回滚"));
            }
            oplog::item_set(&tx, clock, id, &["archived_at"])?;
        }
        out.items += 1;
    }

    let batch: HashSet<&str> = ids.iter().map(String::as_str).collect();
    for t in topics {
        // 改名、并进别的标签都会动 updated_at;上色、定类型不动它,各自看那一格。
        let untouched: Option<bool> = tx
            .query_row(
                "SELECT updated_at = created_at AND color IS NULL AND kind IS NULL FROM topics WHERE id = ?1",
                [t],
                |r| r.get(0),
            )
            .optional()
            .map_err(|e| e.to_string())?;
        let theirs = repo::topic_item_ids(&tx, t).map_err(|e| e.to_string())?;
        if untouched != Some(true) || theirs.iter().any(|i| !batch.contains(i.as_str())) {
            continue;
        }
        let n = repo::delete_topic(&tx, t).map_err(|e| e.to_string())?;
        if n != 1 {
            return Err(format!("删除标签失败(影响 {n} 行),已回滚"));
        }
        oplog::topic_tombstone(&tx, clock, t)?;
        out.topics += 1;
    }
    tx.commit().map_err(|e| e.to_string())?;
    Ok(out)
}

#[cfg(test)]
mod tests;
