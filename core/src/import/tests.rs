//! 导入的单测。每只都只经公开入口造状态;「另一台得到什么」一律真回放一遍,不靠推。

use super::*;
use crate::board::gate::DETACHED;
use crate::db;
use crate::oplog::ops_for;
use crate::replay::{apply_remote_op, RemoteOp};
use serde_json::Value;
use std::sync::atomic::{AtomicU32, Ordering};

static COUNTER: AtomicU32 = AtomicU32::new(0);

type Db = (Connection, Clock);

fn fresh() -> Db {
    let n = COUNTER.fetch_add(1, Ordering::SeqCst);
    let path = crate::test_temp::dir().join(format!("ys-nb-import-{}-{}.sqlite3", std::process::id(), n));
    let _ = std::fs::remove_file(&path);
    let conn = db::open(&path).expect("open migrated db");
    let clock = Clock::load(&conn).expect("load clock");
    (conn, clock)
}

fn it(content: &str) -> NewItem {
    NewItem { content: content.to_string(), created_at: "2026-01-02T03:04:05Z".into(), ..Default::default() }
}
fn tagged(content: &str, tags: &[&str]) -> NewItem {
    NewItem { tags: tags.iter().map(|t| t.to_string()).collect(), ..it(content) }
}
fn done(content: &str, at: Option<&str>) -> NewItem {
    NewItem { done: true, done_at: at.map(str::to_string), ..it(content) }
}

/// 放进「任务」那块看板 / 随记。
fn to_board(d: &mut Db, items: &[NewItem]) -> Result<Imported, String> {
    import(&mut d.0, &mut d.1, Some("tasks"), items, &[], &DETACHED)
}
fn to_notes(d: &mut Db, items: &[NewItem]) -> Result<Imported, String> {
    import(&mut d.0, &mut d.1, None, items, &[], &DETACHED)
}

fn one(c: &Connection, sql: &str, id: &str) -> String {
    c.query_row(sql, [id], |r| r.get::<_, Option<String>>(0)).unwrap().unwrap_or_else(|| "∅".into())
}
fn col(c: &Connection, field: &str, id: &str) -> String {
    one(c, &format!("SELECT {field} FROM items WHERE id = ?1"), id)
}
fn count(c: &Connection, sql: &str) -> i64 {
    c.query_row(sql, [], |r| r.get(0)).unwrap()
}
/// 这一条发过的 op:create / 改了哪个字段。
fn said(c: &Connection, id: &str) -> Vec<String> {
    ops_for(c, "item", id)
        .into_iter()
        .map(|o| o.payload.get("field").and_then(Value::as_str).map_or(o.kind, str::to_string))
        .collect()
}

/// 把一台的日志原样喂给另一台(已经见过的它自己跳过)。
fn feed(to: &mut Db, from: &Db) {
    let ops: Vec<RemoteOp> = from
        .0
        .prepare("SELECT op_id, hlc, entity, entity_id, kind, payload, origin_seq FROM oplog ORDER BY hlc")
        .unwrap()
        .query_map([], |r| {
            Ok(RemoteOp {
                op_id: r.get(0)?,
                hlc: r.get(1)?,
                entity: r.get(2)?,
                entity_id: r.get(3)?,
                kind: r.get(4)?,
                payload: serde_json::from_str(&r.get::<_, String>(5)?).unwrap(),
                origin_seq: r.get(6)?,
            })
        })
        .unwrap()
        .collect::<rusqlite::Result<_>>()
        .unwrap();
    for op in &ops {
        apply_remote_op(&mut to.0, &mut to.1, op).unwrap_or_else(|e| panic!("对端不收 {op:?}:{e}"));
    }
}
/// 两台该一样的东西(updated_at 是各自的簿记,不比)。
fn dump(c: &Connection) -> Vec<String> {
    let mut out = Vec::new();
    for sql in [
        "SELECT id||'|'||content||'|'||stage||'|'||created_at||'|'||quote(archived_at)||'|'||quote(due_on)||'|'||quote(priority) \
         ||'|'||quote(position)||'|'||quote(sealed_at)||'|'||quote(born_stage)||'|'||quote(done_at)||'|'||quote(born_device) FROM items ORDER BY id",
        "SELECT id||'|'||title||'|'||created_at||'|'||quote(position)||'|'||quote(color)||'|'||quote(kind) FROM topics ORDER BY id",
        "SELECT item_id||'|'||topic_id FROM item_topic ORDER BY 1",
    ] {
        let mut stmt = c.prepare(sql).unwrap();
        out.extend(stmt.query_map([], |r| r.get::<_, String>(0)).unwrap().map(Result::unwrap));
    }
    out
}

// ---- 写进去 ------------------------------------------------------------------------

#[test]
fn notes_keep_their_time() {
    let mut d = fresh();
    let items = [
        NewItem { created_at: "2026-03-04T05:06:07+08:00".into(), ..it("  老的一条\n") },
        it("第一行"),
        tagged("第二行", &["家"]),
        NewItem { created_at: "2999-01-01T00:00:00Z".into(), ..it("写着将来的") },
    ];
    let before = repo::format_iso_millis(OffsetDateTime::now_utc());
    let got = to_notes(&mut d, &items).unwrap();
    assert_eq!((got.ids.len(), got.topics.len(), got.skipped), (4, 1, 0));
    let c = &d.0;
    assert_eq!(col(c, "content", &got.ids[0]), "老的一条", "首尾空白去掉");
    assert_eq!(col(c, "created_at", &got.ids[0]), "2026-03-03T21:06:07.000Z");
    assert_eq!(col(c, "created_at", &got.ids[1]), "2026-01-02T03:04:05.000Z", "定宽的毫秒");
    let clamped = col(c, "created_at", &got.ids[3]);
    assert!(before <= clamped && clamped <= repo::format_iso_millis(OffsetDateTime::now_utc()), "写着将来的按此刻:{clamped}");
    assert_eq!(col(c, "stage", &got.ids[1]), "inbox");
    assert_eq!(col(c, "stage", &got.ids[2]), "filed");
    assert_eq!(said(c, &got.ids[0]), ["create"]);
    assert_eq!(said(c, &got.ids[2]), ["create"], "生来就是已归类,不多发一枚改列的");
    assert_eq!(repo::topic_item_ids(c, &got.topics[0]).unwrap(), [got.ids[2].clone()]);
}

#[test]
fn what_is_already_here_is_skipped_and_the_preview_says_so() {
    let mut d = fresh();
    notes::capture(&mut d.0, &mut d.1, " 买奶\n").unwrap();
    notes::capture_doc(&mut d.0, &mut d.1, "长文").unwrap();
    let t = task::create(&mut d.0, &mut d.1, "归档了的", None, None, None, None, &DETACHED).unwrap();
    task::complete(&mut d.0, &mut d.1, &t, &DETACHED).unwrap();
    task::seal(&mut d.0, &mut d.1, &t).unwrap();
    let bin = notes::capture(&mut d.0, &mut d.1, "丢掉的").unwrap();
    notes::archive(&mut d.0, &mut d.1, &bin).unwrap();
    notes::create_topic(&mut d.0, &mut d.1, "Work").unwrap();

    let words = ["买奶", "长文 ", "归档了的", "丢掉的", "新的", "新的", "买奶粉"].map(str::to_string);
    let seen = check(&d.0, &words, &["work", "家", "Home", "home"].map(str::to_string)).unwrap();
    assert_eq!(seen.existing, [0, 1, 2]);
    assert_eq!(seen.new_tags, ["家", "Home"], "只差大小写的写进去是一枚");
    assert_eq!((seen.max_items, seen.max_bytes, seen.max_links), (MAX_ITEMS, MAX_BYTES, MAX_LINKS));
    assert!(seen.too_long.is_empty() && seen.long_tags.is_empty());
    let long = "长".repeat(repo::MAX_CONTENT_BYTES / 3 + 1);
    let seen = check(&d.0, &["短".into(), long.clone()], &["短".into(), long.clone()]).unwrap();
    assert_eq!((seen.too_long, seen.long_tags), (vec![1], vec![long]));

    let items: Vec<NewItem> = words.iter().map(|w| it(w)).collect();
    let got = to_notes(&mut d, &items).unwrap();
    assert_eq!((got.ids.len(), got.skipped), (4, 3), "同一批里自己重复的不跳");
    let again = to_notes(&mut d, &items).unwrap();
    assert_eq!((again.ids.len(), again.skipped), (0, 7));
}

/// 一份分两趟写:前一趟写进去的不算「已经有了」,库里原来就有的照样跳。
#[test]
fn a_file_written_in_two_goes_keeps_its_own_repeats() {
    let mut d = fresh();
    notes::capture(&mut d.0, &mut d.1, "老的").unwrap();
    let mut go = |items: &[NewItem], earlier: &[String]| import(&mut d.0, &mut d.1, None, items, earlier, &DETACHED).unwrap();
    let one = go(&[it("买奶")], &[]);
    let two = go(&[it("买奶"), it("老的")], &one.ids);
    assert_eq!((two.ids.len(), two.skipped), (1, 1));
    let again = go(&[it("买奶")], &one.ids);
    assert_eq!((again.ids.len(), again.skipped), (0, 1), "名单外还有一条一样的,就是有了");
}

#[test]
fn cards_land_at_the_front_in_their_own_order() {
    let mut d = fresh();
    let old = task::create(&mut d.0, &mut d.1, "本来就有的", None, None, None, None, &DETACHED).unwrap();
    let mut items: Vec<NewItem> = (0..200).map(|i| it(&format!("第 {i} 张"))).collect();
    items[7].due_on = Some("2028-02-29".into());
    items[7].priority = Some(2);
    let got = to_board(&mut d, &items).unwrap();
    let mut want = got.ids.clone();
    want.push(old);
    assert_eq!(repo::column_task_ids(&d.0, "todo").unwrap(), want);
    let born = &ops_for(&d.0, "item", &got.ids[7])[0].payload;
    assert_eq!((born["due_on"].as_str(), born["priority"].as_i64()), (Some("2028-02-29"), Some(2)));
    assert_eq!(born["position"].as_str(), Some(col(&d.0, "position", &got.ids[7]).as_str()));
    assert_eq!(said(&d.0, &got.ids[7]), ["create"]);
}

#[test]
fn finished_ones_are_archived_with_the_day_they_were_finished() {
    let mut d = fresh();
    let mut late = done("晚做完的", Some("2026-05-02T00:30:00+08:00"));
    late.tags = vec!["家".into()];
    let items = [it("没做完的"), done("早做完的", Some("2026-05-01T12:00:00Z")), late, done("没写哪天", None), done("写着将来", Some("2999-01-01T00:00:00Z"))];
    let got = to_board(&mut d, &items).unwrap();
    assert_eq!(repo::column_task_ids(&d.0, "todo").unwrap(), [got.ids[0].clone()]);
    assert!(repo::column_task_ids(&d.0, "done").unwrap().is_empty(), "不留在看板上");
    let book: Vec<String> = repo::sealed_tasks(&d.0).unwrap().into_iter().map(|t| t.content).collect();
    assert_eq!(book[2..], ["晚做完的", "早做完的"], "没写的按归档那天、排最前:{book:?}");
    assert_eq!(col(&d.0, "done_at", &got.ids[2]), "2026-05-01T16:30:00.000Z");
    assert_eq!(col(&d.0, "done_at", &got.ids[3]), "∅");
    assert_eq!(col(&d.0, "done_at", &got.ids[4]), "∅");
    assert_eq!(said(&d.0, &got.ids[2]), ["create", "done_at", "sealed_at"]);
    assert_eq!(said(&d.0, &got.ids[3]), ["create", "sealed_at"]);
    // 键各不相同,取消归档回得去。
    task::unseal(&mut d.0, &mut d.1, &got.ids[1]).unwrap();
    task::unseal(&mut d.0, &mut d.1, &got.ids[2]).unwrap();
    assert_eq!(repo::column_task_ids(&d.0, "done").unwrap(), [got.ids[1].clone(), got.ids[2].clone()]);
}

#[test]
fn a_board_of_ones_own_and_one_without_a_done_column() {
    let mut d = fresh();
    let full = board::create_board(&mut d.0, &mut d.1, "采购", &["要买", "买到了"], Some(1), &DETACHED).unwrap();
    let plain = board::create_board(&mut d.0, &mut d.1, "书单", &["想看", "在看"], None, &DETACHED).unwrap();
    let put = |d: &mut Db, b: &str, items: &[NewItem]| import(&mut d.0, &mut d.1, Some(b), items, &[], &DETACHED);
    let got = put(&mut d, &full, &[it("锅"), done("碗", None)]).unwrap();
    assert_eq!(board::board_of(&d.0, &col(&d.0, "stage", &got.ids[0])).unwrap(), Some(full.clone()));
    assert_eq!(col(&d.0, "stage", &got.ids[1]), board::done_of(&d.0, &full).unwrap().unwrap());
    assert_eq!(put(&mut d, &plain, &[it("三体"), done("活着", None)]).unwrap_err(), "这块看板没有完成列");
    assert_eq!(count(&d.0, "SELECT COUNT(*) FROM items"), 2, "整批都没进");
    assert_eq!(put(&mut d, &plain, &[it("三体")]).unwrap().ids.len(), 1);
    assert_eq!(put(&mut d, "没这块", &[it("x")]).unwrap_err(), "这块看板不存在或已删除");
}

/// 空间里还有没升级的设备(落卡闸关着)⇒ 自己加的列一张都不收,落点列、完成列各问一次;自带的列和随记照常。
#[test]
fn columns_of_ones_own_wait_for_every_device_to_upgrade() {
    let mut d = fresh();
    let mine = board::create_board(&mut d.0, &mut d.1, "采购", &["要买", "买到了"], Some(1), &DETACHED).unwrap();
    let last = board::create_column(&mut d.0, &mut d.1, "收尾", None, &DETACHED).unwrap();
    board::set_board_done(&mut d.0, &mut d.1, "tasks", Some(&last)).unwrap();
    for (k, v) in [("account_id", "01ACCOUNT00000000000000000"), ("k_acc", &"ab".repeat(32)), ("device_key", &"cd".repeat(32)), ("server_url", "wss://sync.example.test")] {
        crate::sync::transport::meta_put(&d.0, k, v).unwrap();
    }
    let shut = gate::explain(&d.0, &DETACHED).unwrap().reason().expect("前提:闸此刻是关的");
    assert_eq!(import(&mut d.0, &mut d.1, Some(&mine), &[it("锅")], &[], &DETACHED).unwrap_err(), shut);
    assert_eq!(to_board(&mut d, &[it("没做完的"), done("做完的", None)]).unwrap_err(), shut);
    assert_eq!(count(&d.0, "SELECT COUNT(*) FROM items"), 0, "整批都没进");
    assert_eq!(to_board(&mut d, &[it("没做完的")]).unwrap().ids.len(), 1);
    assert_eq!(to_notes(&mut d, &[it("随记")]).unwrap().ids.len(), 1);
}

#[test]
fn tags_are_reused_by_name_and_made_once() {
    let mut d = fresh();
    let work = notes::create_topic(&mut d.0, &mut d.1, "Work").unwrap();
    let got = to_notes(&mut d, &[tagged("甲", &["work", " 家 "]), tagged("乙", &["家"]), tagged("丙", &["Work", "WORK"])]).unwrap();
    assert_eq!(got.topics.len(), 1);
    let home = &got.topics[0];
    assert_eq!(one(&d.0, "SELECT title FROM topics WHERE id = ?1", home), "家");
    assert_eq!(repo::topic_item_ids(&d.0, &work).unwrap().len(), 2);
    assert_eq!(repo::topic_item_ids(&d.0, home).unwrap().len(), 2);
    assert_eq!(count(&d.0, "SELECT COUNT(*) FROM oplog WHERE kind = 'link_add'"), 4, "两个写法同一枚的只挂一次");
    let made: Vec<String> = ops_for(&d.0, "topic", home).into_iter().map(|o| o.kind).collect();
    assert_eq!(made, ["create", "set_field"], "排序键要有 op 背书");
}

#[test]
fn one_bad_line_and_nothing_goes_in() {
    let mut d = fresh();
    notes::capture(&mut d.0, &mut d.1, "本来的").unwrap();
    let before = (dump(&d.0), count(&d.0, "SELECT COUNT(*) FROM oplog"));
    let long = "长".repeat(repo::MAX_CONTENT_BYTES / 3 + 1);
    let bad: Vec<(bool, NewItem, &str)> = vec![
        (true, it("  \n"), "第 2 条是空的"),
        (true, it(&long), "内容太长"),
        (true, tagged("a", &[" "]), "第 2 条有一个标签没有名字"),
        (true, tagged("a", &[&long]), "内容太长"),
        (true, NewItem { due_on: Some("2026-02-30".into()), ..it("a") }, "截止日期的写法不对"),
        (true, NewItem { due_on: Some("2026-2-3".into()), ..it("a") }, "截止日期的写法不对"),
        (true, NewItem { priority: Some(4), ..it("a") }, "优先级只能是"),
        (true, NewItem { created_at: "2026-01-02".into(), ..it("a") }, "时刻的写法不对"),
        (true, NewItem { done_at: Some("昨天".into()), done: true, ..it("a") }, "时刻的写法不对"),
        (true, NewItem { done_at: Some("2026-01-02T00:00:00Z".into()), ..it("a") }, "没做完,却写着完成时刻"),
        (false, NewItem { due_on: Some("2026-02-03".into()), ..it("a") }, "随记没有截止日期"),
        (false, NewItem { priority: Some(1), ..it("a") }, "随记没有截止日期"),
        (false, done("a", None), "随记没有截止日期"),
    ];
    for (on_board, item, why) in bad {
        let items = [it("好的一条"), item];
        let err = if on_board { to_board(&mut d, &items) } else { to_notes(&mut d, &items) }.unwrap_err();
        assert!(err.contains(why), "该说「{why}」,说的是「{err}」");
        assert_eq!((dump(&d.0), count(&d.0, "SELECT COUNT(*) FROM oplog")), before, "{why}");
    }
    assert_eq!(to_notes(&mut d, &[]).unwrap_err(), "没有要导入的条目");
}

#[test]
fn a_batch_has_a_ceiling() {
    let mut d = fresh();
    let many: Vec<NewItem> = (0..=MAX_ITEMS).map(|i| it(&i.to_string())).collect();
    assert!(to_notes(&mut d, &many).unwrap_err().starts_with("一次最多导入 5000 条,这里有 5001 条"));
    let big = "a".repeat(repo::MAX_CONTENT_BYTES);
    let heavy: Vec<NewItem> = (0..41).map(|_| it(&big)).collect();
    assert!(to_notes(&mut d, &heavy).unwrap_err().starts_with("一次最多导入 8 MB"));
    assert!(to_notes(&mut d, &[tagged("a", &[big.as_str(); 41])]).unwrap_err().starts_with("一次最多导入 8 MB"), "标签名也算在里头");
    let names: Vec<String> = (0..5).map(|i| i.to_string()).collect();
    let names: Vec<&str> = names.iter().map(String::as_str).collect();
    let linked: Vec<NewItem> = (0..4001).map(|i| tagged(&i.to_string(), &names)).collect();
    assert!(to_notes(&mut d, &linked).unwrap_err().starts_with("一次最多挂 20000 次标签,这里有 20005 次"));
    assert_eq!(count(&d.0, "SELECT COUNT(*) FROM items"), 0);
}

#[test]
fn the_other_device_ends_up_the_same() {
    let (mut a, mut b) = (fresh(), fresh());
    notes::create_topic(&mut a.0, &mut a.1, "家").unwrap();
    let notes = to_notes(&mut a, &[tagged("甲", &["家", "新的"]), it("乙")]).unwrap();
    let mut late = done("丁", Some("2026-05-02T00:30:00+08:00"));
    late.tags = vec!["家".into()];
    let cards = to_board(&mut a, &[NewItem { due_on: Some("2027-01-02".into()), priority: Some(3), ..it("丙") }, late, done("戊", None)]).unwrap();
    feed(&mut b, &a);
    assert_eq!(dump(&a.0), dump(&b.0));
    assert_eq!(count(&b.0, "SELECT COUNT(*) FROM items WHERE sealed_at IS NOT NULL"), 2);

    assert_eq!(undo(&mut a.0, &mut a.1, &cards.ids, &cards.topics).unwrap(), Undone { items: 3, topics: 0 });
    assert_eq!(undo(&mut a.0, &mut a.1, &notes.ids, &notes.topics).unwrap(), Undone { items: 2, topics: 1 });
    feed(&mut b, &a);
    assert_eq!(dump(&a.0), dump(&b.0));
    assert_eq!(count(&b.0, "SELECT COUNT(*) FROM items WHERE archived_at IS NULL OR sealed_at IS NOT NULL"), 0);
}

// ---- 撤回 --------------------------------------------------------------------------

#[test]
fn undo_takes_back_whatever_is_still_there() {
    let mut d = fresh();
    let words = ["没动过", "改过", "转成卡片", "长文", "他自己归档的", "已在回收站", "已销毁", "转卡片又转回来"];
    let got = to_notes(&mut d, &words.map(it)).unwrap();
    let id = |w: &str| got.ids[words.iter().position(|x| *x == w).unwrap()].clone();
    let (c, k) = (&mut d.0, &mut d.1);
    notes::edit(c, k, &id("改过"), "改过了的").unwrap();
    for w in ["转成卡片", "他自己归档的", "转卡片又转回来"] {
        notes::promote_to_task(c, k, &id(w), w, None, &DETACHED).unwrap();
    }
    notes::revert_task_to_inbox(c, k, &id("转卡片又转回来")).unwrap();
    notes::set_doc(c, k, &id("长文"), true).unwrap();
    task::complete(c, k, &id("他自己归档的"), &DETACHED).unwrap();
    task::seal(c, k, &id("他自己归档的")).unwrap();
    for w in ["已在回收站", "已销毁"] {
        notes::archive(c, k, &id(w)).unwrap();
    }
    notes::purge(c, k, &id("已销毁")).unwrap();
    let mine = notes::capture(c, k, "不是这一批的").unwrap();
    let was_in_bin = said(c, &id("已在回收站"));

    assert_eq!(undo(c, k, &got.ids, &got.topics).unwrap(), Undone { items: 6, topics: 0 });
    assert_eq!(count(c, "SELECT COUNT(*) FROM items WHERE archived_at IS NOT NULL AND sealed_at IS NULL"), 7);
    assert_eq!(col(c, "archived_at", &mine), "∅");
    assert_eq!(col(c, "content", &id("改过")), "改过了的", "他改的留着");
    assert_eq!(said(c, &id("已在回收站")), was_in_bin, "跳过的不发 op");
    let mine_sealed = said(c, &id("他自己归档的"));
    assert_eq!(mine_sealed[mine_sealed.len() - 4..], ["sealed_at", "sealed_at", "position", "archived_at"], "归档、取消归档、进回收站");
    // 再点一次:什么都不剩,也不报错。
    assert_eq!(undo(c, k, &got.ids, &got.topics).unwrap(), Undone { items: 0, topics: 0 });
    // 还原得回来。
    task::restore(c, k, &id("他自己归档的")).unwrap();
    notes::restore(c, k, &id("没动过")).unwrap();
}

#[test]
fn undo_reaches_cards_on_a_deleted_board_and_rows_on_both_axes() {
    let (mut a, mut b) = (fresh(), fresh());
    let gone = board::create_board(&mut a.0, &mut a.1, "采购", &["要买", "买到了"], Some(1), &DETACHED).unwrap();
    feed(&mut b, &a);
    let got = import(&mut a.0, &mut a.1, Some(&gone), &[it("锅")], &[], &DETACHED).unwrap();
    let both = to_board(&mut a, &[it("两头改的")]).unwrap();
    // 另一台还没收到这批就把那块看板删了;收到以后把「两头改的」丢进回收站,同时这台把它归档。
    board::delete_board(&mut b.0, &mut b.1, &gone).unwrap();
    feed(&mut b, &a);
    task::archive(&mut b.0, &mut b.1, &both.ids[0]).unwrap();
    task::complete(&mut a.0, &mut a.1, &both.ids[0], &DETACHED).unwrap();
    task::seal(&mut a.0, &mut a.1, &both.ids[0]).unwrap();
    feed(&mut a, &b);
    assert!(!board::board_live(&a.0, &gone).unwrap());
    assert_ne!(col(&a.0, "archived_at", &both.ids[0]), "∅");
    assert_ne!(col(&a.0, "sealed_at", &both.ids[0]), "∅");

    assert_eq!(undo(&mut a.0, &mut a.1, &got.ids, &[]).unwrap(), Undone { items: 1, topics: 0 });
    assert_eq!(undo(&mut a.0, &mut a.1, &both.ids, &[]).unwrap(), Undone { items: 1, topics: 0 });
    assert_eq!(col(&a.0, "sealed_at", &both.ids[0]), "∅", "归档册里的那条真到了回收站");
    assert_eq!(count(&a.0, "SELECT COUNT(*) FROM items WHERE archived_at IS NOT NULL AND sealed_at IS NULL"), 2);
}

#[test]
fn undo_deletes_only_tags_nobody_else_touched() {
    let mut d = fresh();
    let names = ["没人动", "改了名", "并进来过", "上了色", "定了类型", "别的也挂着", "回收站里的也挂着", "自己删了"];
    let got = to_notes(&mut d, &[tagged("甲", &names)]).unwrap();
    assert_eq!(got.topics.len(), names.len());
    let id = |w: &str| got.topics[names.iter().position(|x| *x == w).unwrap()].clone();
    let (c, k) = (&mut d.0, &mut d.1);
    notes::rename_topic(c, k, &id("改了名"), "新名字").unwrap();
    let other = notes::create_topic(c, k, "别处来的").unwrap();
    notes::merge_topics(c, k, &[other], &id("并进来过"), None).unwrap();
    notes::set_topic_color(c, k, &id("上了色"), Some("#3f7a99".into())).unwrap();
    notes::set_topic_kind(c, k, &id("定了类型"), Some("人名".into())).unwrap();
    let live = notes::capture(c, k, "乙").unwrap();
    notes::file_to_topic(c, k, &live, Some(&id("别的也挂着")), None).unwrap();
    let bin = notes::capture(c, k, "丙").unwrap();
    notes::file_to_topic(c, k, &bin, Some(&id("回收站里的也挂着")), None).unwrap();
    notes::archive(c, k, &bin).unwrap();
    notes::delete_topic(c, k, &id("自己删了")).unwrap();

    assert_eq!(undo(c, k, &got.ids, &got.topics).unwrap(), Undone { items: 1, topics: 1 });
    let left: Vec<bool> = got.topics.iter().map(|t| repo::topic_exists(c, t).unwrap()).collect();
    assert_eq!(left, [false, true, true, true, true, true, true, false]);
    assert_eq!(ops_for(c, "topic", &id("没人动")).last().unwrap().kind, "tombstone");
}
