//! 远端 op 回放 —— sync-plan P1「触发器回放豁免标志」:`apply_remote_op` 独立入口。
//!
//! 单机写路径(lib.rs 命令 → notes/task/images 编排)发射 op;本模块是它的镜像——
//! **应用别的设备发来的 op**,并落实删除墓碑 A 案的两条回放契约(sync-plan §3.5):
//!
//!   ① **tombstone 是实体存在性的不可逆事实,不是 LWW 里的一个字段值**:某实体一旦
//!      有 tombstone op,后续再高 HLC 的 create/set_field/image_add 也不复活它
//!      (delete-wins-sticky)。判定查 oplog——行已硬删,记忆在日志不在表。
//!   ② **父 tombstone 支配子 link/image**:收到 item/topic tombstone 靠本地 FK CASCADE
//!      清子物(与单机同一条共享 schema 知识);晚到的、指向已 tombstone 父的
//!      link_add/image_add 一律只记账、**绝不为子 op 重建父行**;级联后才到的
//!      child tombstone / link_remove 是幂等 no-op,不报同步错。
//!
//! 核心机械(顺序有讲究,codex 评审定稿):
//!
//!   * **每 op 一个保存点**:置回放标志(sync_replay_active 单行表,0022 的守护触发器
//!     WHEN 查它豁免)→ **先记账**(oplog::append_remote,保留远端 op_id/HLC)→ 分发
//!     应用 → observe 推 HLC 水位 → 清标志 → 放下保存点。任何 Err 只退这一枚,标志随它
//!     消失,不存在泄漏到正常写路径的窗口。单独调用时保存点就是一个事务;引擎把一趟里的
//!     许多枚包进同一个事务一起落盘(#158,`sync::engine` 的 `drain`)。
//!   * **先记账再应用**:全部判定(tombstone sticky / 字段 LWW / OR-set 存活)都查
//!     oplog,当前 op 必须已在场——否则 OR-set 重算看不到自己,两端必分叉。
//!   * **字段级 LWW**:某字段的赢家 = 该实体 create + 该字段全部 set_field 里 HLC 最大
//!     的那条(create 快照写下字段初值,必须参赛;HLC 全局唯一,无平局)。当前 op 已
//!     入账,故「应用与否」= 自己是不是唯一的 MAX。输家只记账(它仍是史实,也是将来
//!     判定的依据)——**读日志重建状态的人必须走同一套判定,不能把 op 流当「全部生效
//!     过」的流水账**。
//!   * **link 的 OR-set**:remove 的 payload 带 `observed`(发射时其本地日志里该 link
//!     的全部 add op_id);某 add 存活 ⟺ 它不被任何 remove 的 observed 覆盖;行状态 =
//!     「存活 add ≥ 1」。并发的、remove 没见过的 add 因此活下来——这就是「remove 只删
//!     它见过的 add」。0022 前发射的 remove 没有 observed 键——**遗留形态只随引导快照
//!     导入、不走帧**(帧入口拒缺 key),读法=「覆盖一切更低 HLC 的同关联 add」(单机
//!     史实总序=HLC 序,与 boot.rs 审计同口径;真机验收 2026-07-09 抓的误拒,codex 复审)。
//!   * **所有 oplog 判定都带 entity 谓词**(item/topic/image 的 id 都是 ULID,理论可
//!     碰撞;少了 entity 就是确定性串扰)。
//!
//! 调用方契约(sync-protocol §5.3 弱化形,由 sync::engine 兑现):**per-origin 按
//! origin_seq(== 该 origin 内的 HLC 序)升序、跨 origin 任意交错**,Err-挂起-重试
//! 兜住跨 origin 因果。活性论证:op 的因果依赖(编辑依赖 create、link 依赖两端行)
//! 恒指向更低 HLC 的 op(observe:能引用必先见过),每条队内按 HLC 升序放行,依赖链
//! 沿 HLC 严格递减、必终结于无依赖的 op——无环、必有进展,不会互锁。LWW/tombstone-
//! sticky/OR-set 判定全按日志全集重算,与到达序无关(codex 一轮已核:乱序但最终全到,
//! 终局与全局 HLC 升序喂入一致)。set_field/link 撞上「行缺失且无 tombstone」= 依赖
//! 尚未到达,fail-fast 拒收整条 op(事务回滚、不记账、不推水位),由引擎挂起该 origin
//! 队头、每有 op 落地对全部挂起头重试到不动点。
//!
//! 「图N」并发撞号(sync-plan §3.1 明示放宽的一处):有效编号 = 该条目全部 image_add
//! op 按 HLC 升序逐条分配的**纯函数**(原号空闲得原号,撞号者顺延 max+1;最早 add 之前
//! 的号全是 op 纪元前的遗产,视为已占用),行上的 seq 只是它的缓存,由
//! reconcile_item_images 在每条 image_add 回放时核对翻案。正文「见图N」只修正**本机
//! 背书的文本**(content 的 LWW 胜者出自本机、且图的 add 早于胜者),且走有 op 背书的
//! 正道(发真 set_field);别机文本的「图N」指写作者视野的图、按同一纯函数分配,全局
//! 自然一致。翻案发生时返回 RenumberedLocalImages——**P2 必须把它转成用户可见提示**。
//!
//! 刻意不做的:批量回放、水位向量、传输(P2);图片字节(走 P2 旁路,image_add 不建
//! 行,行等字节到达再建——**旁路建行前必须查该 image 的 tombstone,行的 seq 必须取
//! 建行时刻 reconcile_item_images 重算的有效编号**,这是留给 P2 的契约);对 LWW 终态
//! 做无 op 背书的「修补」(两端修补时机随到达序漂移,必不收敛——终态允许违反单机
//! 不变量,读层按 stage 谓词查询不受伤)。

use rusqlite::types::Value as SqlValue;
use rusqlite::{Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{HashMap, HashSet};

use crate::clock::{Clock, Hlc};
use crate::oplog;

/// 一条远端 op 的完整形态(oplog 行的镜像;P2 的传输层负责从密文帧解出它)。
/// P2-d 起随 `sync::engine::Msg::Ops` 走 CBOR 线上格式:字段名即线上键,改名 =
/// 协议破坏;payload 是 `serde_json::Value`,JSON 各形态经 CBOR 往返无损(有测)。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RemoteOp {
    pub op_id: String,
    pub hlc: String,
    pub entity: String,
    pub entity_id: String,
    pub kind: String,
    pub payload: Value,
    /// 源设备发射序号(0024 第三轴)。本层原样记账;「per-origin 连续、只喂
    /// watermark+1」是收端引擎(P2-c)的职责,不在每 op 里重复校验。
    pub origin_seq: i64,
}

/// op 校验器版本(epoch-plan §4 升级重验状态机的筛选轴):`validate_op_shape` /
/// apply 层状态型校验的判定规则**每次实质变更必须 +1**——quarantine 行记下隔离时的
/// 版本,engine 在重验时只对 `validator_ver < VALIDATOR_VER` 的行以新规则重跑,
/// 「升级修好了误判」的自助恢复路全靠它区分新旧规则。v1 = 严格纪元首版(2a 工序1:
/// 删三处 legacy 容忍 + born_stage:null 收编 + typed 分型);v2 = 0028 space 词汇
/// (空间名跨端同步:space/profile 单例寄存器 + name 值域,space-name-sync-plan §4.3);
/// v3 = 0030 item.done_at set_field 字段(完成时刻,存储可空 / 协议非空只增不清;
/// done-at 两版发布工序1:reader 先认识,详见迁移 0030 头注)。v4 = 0031 topic 新增
/// position(frindex 排序键,非空只增不清)/ kind(标签类型自由文本,可空可清)两个
/// set_field 字段(标签顺序可调 + 标签类型,详见迁移 0031 头注)。v5 = 0033 身份族:
/// `device` 多实例寄存器进词汇(device/set_field + entity_id 须为规范 device_id +
/// alias 值域)、item create 的 `born_device` 值域(26 位 ULID ∪ null,**缺键合法**——
/// 老端的历史 create op 永远长不出这个键,判严 = 把那台设备整条 op 流打进持久隔离,
/// identity-plan §3.5)、`born_device` 进「协议禁 set_field」那一臂。
/// v7 = 0037 看板列进词汇(`board_column` 的 create / set_field / tombstone 三臂 +
/// 严格 ULID 坐标 + 恰五键 create + title|position 白名单,board-columns-plan §3)。
///
/// ⚠ **v7 这一跳今天救不出任何一条隔离行,照样 bump**(§4.4 的纪律是「改了 shape 规则
/// 就 +1」,不是「有人要救才 +1」):v36 及更早的库里根本造不出 `board_column` op
/// (词汇表 CHECK 拦着),而对端更新时旧端落的是 `UnsupportedVocab` = **挂起不隔离**。
///
/// v8 = §4 的分型改判(B-c 第 2 段):`stage`/`born_stage` 的值域从「六值枚举」换成
/// 「六个种子 ∪ 26 位严格 ULID」,「这列在不在」下沉到 apply 层的 `DependencyMissing`。
/// ⭐ **这一跳才是真有隔离人口要救的那一条**,与 v7 的空跳不同:v7 的库遇到一枚
/// `stage` 为 ULID 的 op 归 `InvalidOp` = **per-origin 持久隔离**,升级到 v8 后
/// [`crate::sync::engine::Engine::reverify_quarantined`] 以新 shape 重跑那份 `op_blob`
/// —— 过了就清隔离、把 op 放回 pending 并发 `want{水位+1}` 追回隔离期间帧到即丢的后续帧。
/// ⚠ 别把「本轮之前谁也发不出 ULID stage」当成「这一跳没人要救」:一枚**畸形/恶意**的
/// ULID 形 stage 今天就能把某个 origin 打进隔离,而它升级后该被放出来(放出来之后归
/// `DependencyMissing` 挂起,不是再隔离一次)——这正是这条自助恢复路的设计意图。
///
/// ⭐ 另记:B-e 的 `BOARD_COLUMNS_CAP_GEN` 与本常量**不是一回事**(§5.5 (α))——
/// B-b / B-c / B-d 共用**同一枚** CAP_GEN,⛔ 别因为这里 bump 了就顺手清闩。
///
/// v9 = 0040 `item.color` set_field 字段进 shape 白名单(卡片颜色标记,详见迁移 0040 头注)。
/// **又一次空跳,照 §4.4「改了 shape 规则就 +1」照样 bump**(纪律是「改了规则」不是「有人要救」,
/// 同 v7):本轮之前任何版本都发不出 color op(没这个字段)⇒ 今天的库里不存在因它被隔离的行。
/// ⚠ **诚实说明这一跳救的不是隔离行**:color 在 v8 及更早端归 `UnsupportedVocab` = 内存挂起、
/// 不进 `sync_quarantine` ⇒ 它的自愈走的是「水位不过缺口 + 重连重喂」那条既有路,**不经**
/// [`crate::sync::engine::Engine::reverify_quarantined`]。bump 仍必要:凡 shape 判定放宽,
/// 因**别的**原因隔离过的行都可能因新规则重跑而获释,不 bump 就筛不出它们(sync-core-handbook
/// 「改了判定规则不 bump,升级救不出任何人」)。
///
/// v10 = 0041 `image × set_field`(配图软删标记 removed_at,image-trash-plan §3.2)进 shape:
/// 恰两键 + 字段白名单只有 removed_at + 值 RFC3339 ∪ null。**又一次空跳**(同 v7 / v9):
/// v9 及更早端对这枚 kind 落兜底臂 = `UnsupportedVocab` 挂起、不进隔离,今天的库里不存在因它
/// 被隔离的行;bump 照 §4.4「改了 shape 规则就 +1」。
///
/// v11 = 0042 `item.doc_at` set_field 字段进 shape 白名单(长文标记,值 RFC3339 ∪ null;详见迁移
/// 0042 头注)。**又一次空跳**(同 v9):v10 及更早端对这个字段落兜底臂 = `UnsupportedVocab`
/// 挂起、不进隔离;bump 照 §4.4「改了 shape 规则就 +1」。
///
/// v12 = 0043 多看板:`board × {create, set_field, tombstone}` 与 `board_column × create_in_board`
/// 进 shape(multiboard-plan §2.3)。**又一次空跳**(同 v9 / v10 / v11):v11 及更早端对这两类
/// 落兜底臂 = `UnsupportedVocab` 挂起、不进隔离(codex 设计审一轮核实);bump 照 §4.4。
pub(crate) const VALIDATOR_VER: i64 = 12;

/// typed poison 错误分型(epoch-plan §4):`validate_op_shape` 与 `apply_remote_op`
/// 返回**同一枚举**,分型在源头、不靠错误字符串事后分类。engine 按型分道:
/// UnsupportedVocab/DependencyMissing 挂起重试(既有自愈语义),InvalidOp 持久隔离
/// (quarantine,工序2 接线),LocalFault 原样冒泡(不隔离不挂起,会话层处置)。
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum OpError {
    /// 词汇表外的 entity/kind/field = 版本偏斜(对端较新),挂起 + UI 提示升级。
    UnsupportedVocab(String),
    /// 已知词汇下的形态/值域非法、身份自相矛盾,以及依赖本地日志的状态型非法
    /// (重复 create/重复 image_add/把库推进约束违例等)= 毒 op。
    InvalidOp(String),
    /// 跨 origin 因果依赖未到(行缺失且无墓碑):挂起、每有进展重试,崩溃即丢无害。
    DependencyMissing(String),
    /// 本地 IO/SQL 故障:与 op 内容无关,冒泡给会话层。
    LocalFault(String),
}

impl std::fmt::Display for OpError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            OpError::UnsupportedVocab(m)
            | OpError::InvalidOp(m)
            | OpError::DependencyMissing(m)
            | OpError::LocalFault(m) => f.write_str(m),
        }
    }
}

/// SQLite 错误的分型:约束违例是**数据驱动**的(op 内容把库推进非法态,如撞 CHECK/
/// UNIQUE)= InvalidOp;其余(IO/busy/损坏)与 op 内容无关 = LocalFault。
fn db_err(ctx: &str, e: rusqlite::Error) -> OpError {
    match &e {
        rusqlite::Error::SqliteFailure(f, _)
            if f.code == rusqlite::ErrorCode::ConstraintViolation =>
        {
            OpError::InvalidOp(format!("{ctx}:{e}"))
        }
        _ => OpError::LocalFault(format!("{ctx}:{e}")),
    }
}

/// 纯 SELECT / 簿记类失败与 op 内容无关,一律本地故障。
fn local(e: impl std::fmt::Display) -> OpError {
    OpError::LocalFault(e.to_string())
}

/// 应用结果。除 AlreadySeen 外,op 都已记入本地日志、水位已推进。
#[derive(Debug, PartialEq, Eq)]
pub enum Outcome {
    /// op 语义已落地(建行/改行/删行,或幂等地本就处于目标状态)。
    Applied,
    /// op_id 已在本地日志——重放/重传,整体跳过(当时已 observe 过,水位早已覆盖)。
    AlreadySeen,
    /// 字段级 LWW 输给已见过的更高 HLC 写,只记账不动行。
    LwwStale,
    /// 实体自身已有 tombstone,永不复活(契约①),只记账。
    SuppressedByTombstone,
    /// 父实体已 tombstone,子 op 只记账、绝不重建父行(契约②)。
    ParentGone,
    /// 「图N」并发撞号:这条远端 image_add 与本地已落行的图并发取到同号,HLC 大的
    /// 本地图已确定性顺延到新号(行 seq 已改)。P2 必须把它转成用户可见提示
    /// (sync-plan §3.1「正文引用同步修正**并提示**」的提示义务)。
    RenumberedLocalImages {
        /// 被顺延的本地图:(image_id, 旧「图N」, 新「图N」)。
        renumbered: Vec<(String, i64, i64)>,
        /// 正文「见图N」是否已同步修正(仅当 content 的 LWW 胜者文本出自本机)。
        content_rewritten: bool,
    },
}

/// 应用一条远端 op。见模块注释;错误 = 拒收整条 op(只退它自己,不记账不推水位),
/// 且按 [`OpError`] 分型(epoch-plan §4)。
pub fn apply_remote_op(
    conn: &mut Connection,
    clock: &mut Clock,
    op: &RemoteOp,
) -> Result<Outcome, OpError> {
    let hlc = Hlc::parse(&op.hlc).map_err(OpError::InvalidOp)?;
    // op-shape 单一真相源(与 boot 引导审计共用):畸形 op 早拒,不开事务(bedrock-fix §9)。
    // 词汇表校验并在其中(未知 entity/kind = UnsupportedVocab)。
    validate_op_shape(op)?;

    let tx = conn.savepoint().map_err(local)?;
    match logged_op_matches(&tx, op).map_err(local)? {
        Some(true) => return Ok(Outcome::AlreadySeen), // 没写过东西,drop 即退。
        Some(false) => {
            return Err(OpError::InvalidOp(format!(
                "op {} 已在日志但内容/坐标不同(分叉或数据损坏),拒收",
                op.op_id
            )));
        }
        None => {}
    }
    tx.prepare_cached("INSERT INTO sync_replay_active (flag) VALUES (1)")
        .and_then(|mut s| s.execute([]))
        .map_err(local)?;
    oplog::append_remote(
        &tx,
        &op.op_id,
        &op.hlc,
        &op.entity,
        &op.entity_id,
        &op.kind,
        &op.payload,
        op.origin_seq,
    )
    .map_err(|e| db_err(&format!("远端 op 入库失败({})", op.op_id), e))?;

    let outcome = match (op.entity.as_str(), op.kind.as_str()) {
        ("item", "create") => apply_item_create(&tx, op)?,
        ("item", "set_field") => apply_item_set_field(&tx, op)?,
        ("item", "tombstone") => apply_entity_tombstone(&tx, "items", &op.entity_id)?,
        ("topic", "create") => apply_topic_create(&tx, op)?,
        ("topic", "set_field") => apply_topic_set_field(&tx, op)?,
        ("topic", "tombstone") => apply_entity_tombstone(&tx, "topics", &op.entity_id)?,
        ("board_column", "create") => apply_board_column_create(&tx, op)?,
        ("board_column", "set_field") => apply_board_column_set_field(&tx, op)?,
        // ⛔ **刻意不走 `apply_entity_tombstone`**:列的墓碑是标志位不是删行(不变量 5)。
        ("board_column", "tombstone") => apply_board_column_tombstone(&tx, op)?,
        // 0043:非种子看板上的列的出生快照(五键 + board_id),multiboard-plan §2.2。
        ("board_column", "create_in_board") => apply_board_column_create(&tx, op)?,
        ("board", "create") => apply_board_create(&tx, op)?,
        ("board", "set_field") => apply_board_set_field(&tx, op)?,
        // ⛔ 同列:看板的墓碑是标志位不是删行。
        ("board", "tombstone") => apply_board_tombstone(&tx, op)?,
        ("link", _) => apply_link(&tx, op)?,
        ("image", "image_add") => apply_image_add(&tx, clock, op, &hlc)?,
        ("image", "image_tombstone") => apply_image_tombstone(&tx, op)?,
        ("image", "set_field") => apply_image_set_field(&tx, op)?,
        ("space", "set_field") => apply_space_set_field(&tx, op)?,
        ("device", "set_field") => apply_device_set_field(&tx, op)?,
        ("comment", "create") => apply_comment_create(&tx, op)?,
        // 留言销毁与 item/topic 同一条处置:DELETE 该行、行本就不在则幂等。
        ("comment", "tombstone") => apply_entity_tombstone(&tx, "item_comment", &op.entity_id)?,
        _ => unreachable!("词汇表已在入口校验"),
    };

    clock.observe(&tx, &hlc).map_err(local)?;
    tx.prepare_cached("DELETE FROM sync_replay_active")
        .and_then(|mut s| s.execute([]))
        .map_err(local)?;
    tx.commit().map_err(local)?;
    Ok(outcome)
}

// ---- 分发:item / topic ----------------------------------------------------------

/// item op 的 stage 坐标在 apply 层的**存在性**前置(board-columns-plan §4.2)。
///
/// shape 只判形态(它不许查库);「这列在不在」是状态,判在这里:
/// * **有行**(含已 tombstone 的 —— 不变量 5 下列行永不物理删除,tombstone 了的列仍是
///   合法归宿,§4.3 的只读收容区就住在那儿)→ 继续,余下的交给 FK 与那两只耦合触发器;
/// * **无行** → 跨 origin 因果依赖未到(对端刚建的列,它的 `board_column/create` 还在路上)
///   ⇒ `DependencyMissing`:引擎挂起、每有进展重试、崩溃即丢无害。
///
/// ⛔ **这一格不许归 `InvalidOp`**——那正是 §4.0 那条病根:合法的跨 origin 建列乱序会被
/// 打进 per-origin **持久隔离**(0027 头注:此后该 origin 的帧到即丢)。既有
/// [`apply_item_set_field`] 在父行未到时归的也是 `DependencyMissing`,本条与它同语义、
/// 不是新造(§4.2 引的就是这条判例)。
///
/// ⚠ **留在账上的可用性 M**(§4.2 记档不修):形态合法但永远不存在的 ULID 能把某个 origin
/// 的队头长期甚至永久挂住。现有上界封得住**资源**(每 origin ≤10,000 条 / 64 MiB、全局
/// ≤64 槽,超限丢整槽保水位),**封不住时间** ⇒ 数据安全 GO、可用性 M 级残留。
/// ⛔ 不许因此改回 `InvalidOp`。
fn require_stage_column(
    tx: &Connection,
    stage: &str,
    what: &str,
    item_id: &str,
) -> Result<(), OpError> {
    if row_exists(tx, "board_column", stage).map_err(local)? {
        return Ok(());
    }
    Err(OpError::DependencyMissing(format!(
        "回放依赖未到:item {item_id} 的 {what} 指向本机还没有的看板列 {stage}(引擎挂起重试,§4.2)"
    )))
}

/// item create:出生快照落行。updated_at = 快照 created_at(出生时刻两者相等,不伪造
/// 新鲜度);archived_at/sealed_at 生而 NULL(不在快照里,0014/0017 语义)。单机发射的
/// 快照 stage 恒 == born_stage(发射端出生时刻读行);**纪元压实基线的 create 是现值
/// 快照**(epoch-plan §2.3):stage = 压实时刻现值、born_stage = 史实(可 null =
/// pre-0018「未知不回填」)——`trg_item_born_stage_required` 在回放豁免下放行(0025)。
fn apply_item_create(tx: &Connection, op: &RemoteOp) -> Result<Outcome, OpError> {
    if has_tombstone(tx, "item", &op.entity_id).map_err(local)? {
        return Ok(Outcome::SuppressedByTombstone);
    }
    if row_exists(tx, "items", &op.entity_id).map_err(local)? {
        // create 每实体恰一条(op_id 幂等已挡重放);撞上已存在的行 = 状态型非法
        // (重复 create / 引导逻辑出错),不是可合并的冲突。
        return Err(OpError::InvalidOp(format!(
            "回放异常:item {} 的 create 撞上已存在的行",
            op.entity_id
        )));
    }
    let p = &op.payload;
    let inv = OpError::InvalidOp;
    let stage = str_field(p, "stage").map_err(inv)?;
    require_stage_column(tx, &stage, "create.stage", &op.entity_id)?;
    // ⚠ **born_stage 刻意不过这道闸**(§4.2 只给了 stage 的形,这一格是我判的,记在此):
    // 它不是外键、是「出生在哪一列」的**史实文本**(0025 起 `trg_item_born_stage_required`
    // 带回放豁免,回放路径上没有任何 DB 约束会因它悬空而失败),而**压实基线的 create 恰恰
    // 会让两者分道** —— stage = 压实时刻现值、born_stage = 史实(epoch-plan §2.3)⇒ 判严
    // 只会把一条无害的史实变成永久挂起。读它的只有 `idea_stats`(只数 born_stage='inbox'
    // 的已知出生行),悬空值在那儿既不计入也不报错。
    tx.prepare_cached(
        "INSERT INTO items (id, content, stage, created_at, updated_at, archived_at, \
                            due_on, priority, position, sealed_at, born_stage, born_device) \
         VALUES (?1, ?2, ?3, ?4, ?4, NULL, ?5, ?6, ?7, NULL, ?8, ?9)",
    )
    .map_err(local)?
    .execute((
        &op.entity_id,
        str_field(p, "content").map_err(inv)?,
        &stage,
        str_field(p, "created_at").map_err(inv)?,
        opt_str_field(p, "due_on").map_err(inv)?,
        opt_int_field(p, "priority").map_err(inv)?,
        opt_str_field(p, "position").map_err(inv)?,
        opt_str_field(p, "born_stage").map_err(inv)?,
        // 缺键 → None(0033):老端发的 create op 永远没有这个键,而 op 是不可改写的
        // 史实。「缺键 = 未知」是它唯一诚实的读法,也是不把老设备打进隔离的唯一读法。
        opt_str_field(p, "born_device").map_err(inv)?,
    ))
    .map_err(|e| db_err(&format!("回放 item create 失败({})", op.entity_id), e))?;
    Ok(Outcome::Applied)
}

/// item set_field:字段级 LWW。赢了 UPDATE 单字段并摸 updated_at(items 的 updated_at
/// 是**本地簿记**、不在同步白名单里,语义是「本行最后一次变化」——远端变更落地也算);
/// 输了只记账。值域(stage 枚举/due_on 格式/priority 1..3/position 形态)由表 CHECK
/// 把关,非法值 = 数据损坏,fail-fast 拒收。
fn apply_item_set_field(tx: &Connection, op: &RemoteOp) -> Result<Outcome, OpError> {
    if has_tombstone(tx, "item", &op.entity_id).map_err(local)? {
        return Ok(Outcome::SuppressedByTombstone);
    }
    if !row_exists(tx, "items", &op.entity_id).map_err(local)? {
        return Err(OpError::DependencyMissing(format!(
            "回放依赖未到:item {} 的 set_field 先于 create(引擎挂起重试,§5.3)",
            op.entity_id
        )));
    }
    let field = str_field(&op.payload, "field").map_err(OpError::InvalidOp)?;
    let value = item_field_value(&field, field_value(&op.payload).map_err(OpError::InvalidOp)?)
        .map_err(OpError::InvalidOp)?;
    // stage 的列前置(§4.2)。⭐ **放在 LWW 之前是刻意的**:这样「凡是被本机收下的 item
    // stage op —— 赢家还是输家 —— 它点名的列在本机必有行」才是条真不变量,而
    // `boot::audit_op_preconditions` 扫的正是 oplog 全量、**不分输赢**。判在 LWW 之后的话
    // 两边就是两把尺:一个输家 op 带着悬空列 id 在 live 这边落了账,同一份快照到 boot 那儿
    // 却被拒(memory `test-negative-control` 那条「boot 与 live 反向分歧」)。
    // 代价说清楚:一枚注定输掉的 stage op 也要等它的列到齐才落账 —— 多挂一会儿,换同口径。
    if field == "stage" {
        let target = str_field(&op.payload, "value").map_err(OpError::InvalidOp)?;
        require_stage_column(tx, &target, "set_field{stage}", &op.entity_id)?;
    }
    if !is_latest_field_write(tx, "item", &op.entity_id, &field, &op.hlc).map_err(local)? {
        return Ok(Outcome::LwwStale);
    }
    let sql = format!(
        "UPDATE items SET {field} = ?1, \
         updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?2"
    );
    let write = |c: &Connection| c.prepare_cached(&sql)?.execute((&value, &op.entity_id));
    // 0039(用户面 63):对端勾了一下方框,本机回放时**同样**不长那一版历史 —— 豁免绑的是
    // 「这次编辑只有几个勾变了」,与 op 从哪来无关,故两端的历史仍然各自完整、仍然对称。
    // ⛔ 别把它读成第二个「回放豁免」:0022 那条「item_revisions 是本地派生数据、回放照样
    // 长历史」的裁决没有被推翻,推翻的只是「勾选也算一次编辑」。
    // ⚠ 只有 content 这一个字段走得到判据 —— 别的字段 `is_checklist_toggle_only` 判不出
    // 文本变更(它比的是 items.content),故显式只在 content 臂上包。
    match (field.as_str(), &value) {
        ("content", SqlValue::Text(new_text)) => {
            crate::repo::without_history_if_checklist_toggle(tx, &op.entity_id, new_text, write)
        }
        // content 臂在 `item_field_value` 里只可能产出 Text —— 真落到这儿说明那份判定变了,
        // 照普通编辑写(**归档照常发生**,安全方向)。
        _ => write(tx),
    }
    .map_err(|e| db_err(&format!("回放 item set_field {field} 失败({})", op.entity_id), e))?;
    Ok(Outcome::Applied)
}

/// topic create:payload 只有 {title, created_at};updated_at 是**同步字段**(驱动
/// chip 顺序),出生约定 = created_at(与 repo::insert_topic 同一语义),此后的值走它
/// 自己的 set_field op。
fn apply_topic_create(tx: &Connection, op: &RemoteOp) -> Result<Outcome, OpError> {
    if has_tombstone(tx, "topic", &op.entity_id).map_err(local)? {
        return Ok(Outcome::SuppressedByTombstone);
    }
    if row_exists(tx, "topics", &op.entity_id).map_err(local)? {
        return Err(OpError::InvalidOp(format!(
            "回放异常:topic {} 的 create 撞上已存在的行",
            op.entity_id
        )));
    }
    tx.execute(
        "INSERT INTO topics (id, title, created_at, updated_at) VALUES (?1, ?2, ?3, ?3)",
        (
            &op.entity_id,
            str_field(&op.payload, "title").map_err(OpError::InvalidOp)?,
            str_field(&op.payload, "created_at").map_err(OpError::InvalidOp)?,
        ),
    )
    .map_err(|e| db_err(&format!("回放 topic create 失败({})", op.entity_id), e))?;
    Ok(Outcome::Applied)
}

/// topic set_field:白名单 title/updated_at/color(见 [`topic_field_value`]),都是同步
/// 字段——**严格写 payload 值,不摸任何别的列**(updated_at 若摸 now,两端必写出不同值,
/// 确定性分叉)。color 可空(NULL = 无色,允许清空)。
fn apply_topic_set_field(tx: &Connection, op: &RemoteOp) -> Result<Outcome, OpError> {
    if has_tombstone(tx, "topic", &op.entity_id).map_err(local)? {
        return Ok(Outcome::SuppressedByTombstone);
    }
    if !row_exists(tx, "topics", &op.entity_id).map_err(local)? {
        return Err(OpError::DependencyMissing(format!(
            "回放依赖未到:topic {} 的 set_field 先于 create(引擎挂起重试,§5.3)",
            op.entity_id
        )));
    }
    let field = str_field(&op.payload, "field").map_err(OpError::InvalidOp)?;
    let value = topic_field_value(&field, field_value(&op.payload).map_err(OpError::InvalidOp)?)
        .map_err(OpError::InvalidOp)?;
    if !is_latest_field_write(tx, "topic", &op.entity_id, &field, &op.hlc).map_err(local)? {
        return Ok(Outcome::LwwStale);
    }
    tx.execute(
        &format!("UPDATE topics SET {field} = ?1 WHERE id = ?2"),
        (value, &op.entity_id),
    )
    .map_err(|e| db_err(&format!("回放 topic set_field {field} 失败({})", op.entity_id), e))?;
    Ok(Outcome::Applied)
}

// ---- 分发:board_column(board-columns-plan §3 / §4.2;形近 topic,差别逐条写在下面) ----

/// 看板列 create:出生快照落行。payload 恰五键(shape 层钉死),`updated_at` 一类的
/// 本地簿记列这张表根本没有 —— 列只有 title / position 两个可改字段。
///
/// ⚠ **六个种子永远走不到这里**(plan §7.1a):`inbox`/`filed` 是真 schema-owned、
/// 四个 task 种子是 **schema-seeded implicit genesis**(不发 create,此后 title/position/
/// tombstone 全走普通 op)。shape 层要求 `entity_id` 是规范 ULID ⇒ 六个旧字面量当场出局。
///
/// ⭐ **自曝:头一句墓碑压制今天不可达**(plan §3 点名要「create 与 set_field 都要有墓碑
/// 压制前置」,照办了,但账要记在明处)。承重的是 §4.2 那条 —— `board_column/tombstone`
/// 在行不存在时归 `DependencyMissing` 且**整条事务连 oplog 记账一起回滚** ⇒ 墓碑 op 永远
/// 不会先于 create 进日志 ⇒ `has_tombstone ⟹ row_exists`,而下一句 `row_exists` 给出的是
/// **更响亮的 `InvalidOp`(身份分叉)**。⛔ 别据此顺手删掉它:它是 topic 那套的逐条同构,
/// 真删要先证明「墓碑先于 create 入日志」在四个入口(live / boot / epoch / 迁移直写)上
/// 都不可达。送 B-c 的审时点名让 codex 判这一格。
///
/// ⭐ **0043 起两种出生 op 共用本函数**(multiboard-plan §2.2,codex 二轮清单
/// `replay.rs:477`):五键 `create`(种子看板上的列,`board_id` NULL)与六键
/// `create_in_board`(非种子看板上的列)。后者多一道父依赖:看板行未到 ⇒
/// `DependencyMissing`(跨 origin 因果未到,挂起重试);看板已墓碑 ⇒ **照放行**(合法远端
/// 事实,这列生来就在收容区,plan §3a)。⛔ 别把角色指针那条「悬空许可」套到这里:出生
/// 归属必须有父行。
fn apply_board_column_create(tx: &Connection, op: &RemoteOp) -> Result<Outcome, OpError> {
    if has_tombstone(tx, "board_column", &op.entity_id).map_err(local)? {
        return Ok(Outcome::SuppressedByTombstone);
    }
    if row_exists(tx, "board_column", &op.entity_id).map_err(local)? {
        return Err(OpError::InvalidOp(format!(
            "回放异常:board_column {} 的出生 op 撞上已存在的行",
            op.entity_id
        )));
    }
    let p = &op.payload;
    let inv = OpError::InvalidOp;
    let board_id: Option<String> = match op.kind.as_str() {
        "create_in_board" => {
            let b = str_field(p, "board_id").map_err(inv)?;
            if !row_exists(tx, "board", &b).map_err(local)? {
                return Err(OpError::DependencyMissing(format!(
                    "回放依赖未到:board_column {} 的 create_in_board 指向的看板 {b} 还没到(引擎挂起重试)",
                    op.entity_id
                )));
            }
            Some(b)
        }
        _ => None,
    };
    tx.execute(
        "INSERT INTO board_column (id, title, kind, system, position, created_at, board_id) \
         VALUES (?1, ?2, ?3, 0, ?4, ?5, ?6)",
        (
            &op.entity_id,
            str_field(p, "title").map_err(inv)?,
            // shape 已把 kind 钉死成 'task'、system 钉死成 false(推导见 validate_op_shape
            // 那一臂):用户建得出的列只有 task 列。这里照 payload 写 kind、把 system 写死 0
            // —— 两者都进表级 `CHECK (system = 1 OR kind = 'task')` 与 ③ 的出生冻结。
            str_field(p, "kind").map_err(inv)?,
            str_field(p, "position").map_err(inv)?,
            str_field(p, "created_at").map_err(inv)?,
            board_id,
        ),
    )
    .map_err(|e| db_err(&format!("回放 board_column {} 失败({})", op.kind, op.entity_id), e))?;
    Ok(Outcome::Applied)
}

/// 看板列 set_field:白名单 **title | position**(shape 层限死),字段级 LWW 同 topic。
///
/// ⚠ **四个 task 种子没有 create**,故 [`is_latest_field_write`] 的参赛者只有 set_field ——
/// 那正是 implicit genesis 想要的语义(plan §7.1a);用户列的 create payload 里带着
/// title/position 初值,同一句 SQL 自然把它算成参赛者。**两类共用一条判据,不分支。**
///
/// ⚠ 行不存在 → `DependencyMissing`:这一格只对**用户列**成立 —— 六个种子的行是迁移种下的,
/// 恒在。⛔ 别在这儿给种子写「行不在就补一行」的兜底,那会把 schema 所有权让给回放。
///
/// # ⛔⛔ 这里**刻意没有**墓碑压制前置(480 推翻 plan §3 那条,理由是它真的不收敛)
///
/// §3 原文点名要「`create` 与 `set_field` 都要有墓碑压制前置」,依据是 topic 就这么做的。
/// **那个类比不成立**,差别恰在本案最核心的那条不变量上:
///
/// * topic 的 tombstone 会**物理 DELETE 行**(`apply_entity_tombstone`)⇒ 被压制的
///   set_field 没有任何可观测状态,两端都「没有这一行」,收敛;
/// * `board_column` 的 tombstone **只盖标志位、永不删行**(不变量 5)⇒ 被压制的 set_field
///   留下的是「title 停在墓碑到达那一刻的值」,而**那一刻由到达顺序决定**。
///
/// 480 的三端收敛 property test 当场把它打出来了(种子 7):同一个 `confirming` 列,
/// 一端 `title=待确认`(墓碑先到,改名被压制)、另一端 `title=列名0`(改名先到),
/// 墓碑 marker 两端还是相同的 —— **纯粹的到达序分叉**。
///
/// ⭐ 更硬的一条旁证:`board::audit_board_column_semantics` 的 ③④ 两格早就按
/// 「title/position == 自身日志里 HLC 最大的那枚 set_field」判,**根本不看墓碑**
/// ⇒ 留着压制的话,live 与 boot 是两把尺(479 在 LWW 排序那格踩到的同一个形)。
///
/// ⇒ 定形:**set_field 一律参与 LWW,不看墓碑**。终态是 op 集合的纯函数,与到达序无关。
/// 「已删的列改不了名」是**命令层**的事(`board::rename_column` 拒),不是协议层的事 ——
/// 同 §2.3 那张分类表第一行(本地命令前置,放行合法远端事实)。
/// ⚠ 代价照实记:并发「改名 + 删列」之后,那一列会带着新名字躺在收容区里。无害。
/// ⛔ 别据此把 `apply_board_column_create` 那句压制也顺手删了 —— 它是**另一回事**
/// (那一格今天不可达,因为墓碑在行不在时归 `DependencyMissing` 连日志一起回滚,见它的头注)。
fn apply_board_column_set_field(tx: &Connection, op: &RemoteOp) -> Result<Outcome, OpError> {
    if !row_exists(tx, "board_column", &op.entity_id).map_err(local)? {
        return Err(OpError::DependencyMissing(format!(
            "回放依赖未到:board_column {} 的 set_field 先于 create(引擎挂起重试,§5.3)",
            op.entity_id
        )));
    }
    let field = str_field(&op.payload, "field").map_err(OpError::InvalidOp)?;
    let value = board_column_field_value(&field, field_value(&op.payload).map_err(OpError::InvalidOp)?)
        .map_err(OpError::InvalidOp)?;
    if !is_latest_field_write(tx, "board_column", &op.entity_id, &field, &op.hlc).map_err(local)? {
        return Ok(Outcome::LwwStale);
    }
    tx.execute(
        &format!("UPDATE board_column SET {field} = ?1 WHERE id = ?2"),
        (value, &op.entity_id),
    )
    .map_err(|e| {
        db_err(&format!("回放 board_column set_field {field} 失败({})", op.entity_id), e)
    })?;
    Ok(Outcome::Applied)
}

/// 看板列 tombstone:**盖标志位,⛔ 不删行**(不变量 5 —— 回收站与成就归档里的条目仍指着
/// 它们出生/被删时所在的列,而「归档 = 史实,可查不可删」是铁律)。
///
/// ⛔ **不许复用通用的 [`apply_entity_tombstone`]**(plan §3,codex 四轮 H2):那只是
/// `DELETE FROM {table} WHERE id = ?1` 且「行本就不在 = 幂等,同样 Applied」,照抄会直接
/// 违背不变量 5,并造出这条死路 —— tombstone 先到 → 只有 oplog 墓碑、没有物化行 → 后到的
/// create 被 sticky 压制 → 引用该列的 item op **永远等不到 FK 行**。
///
/// ⛔ **这里不能用 [`has_tombstone`]**:op 是**先记 oplog 再分发**的
/// ([`apply_remote_op`]),它会看见**当前这枚 op 自己的墓碑**(plan §2.3)。判据只能读**行**。
///
/// 收敛规则 = **`winner = min(已有 marker, op.hlc)`**(plan §2.3 定形 2)。⚠ 这个「小」是
/// **HLC 全序的小,不是网络先到**(HLC 编码字典序即逻辑序,`clock.rs:10,35`)。两端各自删
/// 同一个空列是完全合法的用户操作,两枚 op 的 HLC 不同 —— 取 min 让两端确定性收敛到同一枚。
///
/// 写入顺序被授权表的 `op_id` 那一格钉死:**先有 op、再改行**(§2.3「④ 的形」)。本函数
/// 落在 [`apply_remote_op`] 的 oplog 记账**之后**,天然满足。
fn apply_board_column_tombstone(tx: &Connection, op: &RemoteOp) -> Result<Outcome, OpError> {
    let row: Option<(i64, Option<String>)> = tx
        .query_row(
            "SELECT system, tombstoned_at FROM board_column WHERE id = ?1",
            [&op.entity_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()
        .map_err(local)?;
    // plan §4.2:列不存在 ≠ 毒 op —— 这是**跨 origin 因果依赖未到**(对端刚建的列,它的
    // create 还没到),既有分型里有专门的一档。⛔ 别照通用 tombstone 那条「删 0 行也算
    // Applied」办,那会让后到的 create 被 sticky 压制、item op 永远等不到 FK 行。
    let Some((system, current)) = row else {
        return Err(OpError::DependencyMissing(format!(
            "回放依赖未到:board_column {} 的 tombstone 先于 create(引擎挂起重试,§5.3)",
            op.entity_id
        )));
    };
    // 系统列不可删(不变量 2)。⚠ 今天**不可达**:shape 层已拒 `inbox`/`filed` 这两个
    // entity_id,而「非保留 id 却 system=1」由 boot 的出生审计拒 ⇒ 能走到这儿的行恒 system=0。
    // 留着是因为 plan §2.3 定形 2 点名要「先查父行存在 + system=0」,且代价是同一次点查里
    // 多读一列;⛔ 但它是**响亮的损坏断言**,不是 fallback 分支。存储层 ② 是第三道。
    if system != 0 {
        return Err(OpError::InvalidOp(format!(
            "回放异常:board_column {} 是系统列却收到 tombstone(库损坏?系统列不可删)",
            op.entity_id
        )));
    }
    // 已有更小(或相等)的 marker ⇒ 本枚输掉这次合并,只记账不动行。
    // ⚠ 相等在 live 路径上不可达(HLC 全局唯一 + `logged_op_matches` 早已把重放挡在
    // `AlreadySeen`),折进 `<=` 是为了让判据只有一条;存储层 ④ 另有「等值一律 no-op」那臂
    // 兜幂等重试(七轮 M)。
    if current.as_deref().is_some_and(|cur| cur <= op.hlc.as_str()) {
        return Ok(Outcome::LwwStale);
    }
    // 登记授权行 → 改行 → ⑥(AFTER)当场消费它。⛔ 别把 DELETE 写在这儿:「事务提交了
    // 但忘删」那条路正是八轮用触发器消费堵死的(plan §2.3「授权行泄漏」)。
    tx.execute(
        "INSERT INTO sync_board_column_tombstone_apply \
             (column_id, op_id, from_hlc, to_hlc, mode) \
         VALUES (?1, ?2, ?3, ?4, 'apply_min')",
        (&op.entity_id, &op.op_id, &current, &op.hlc),
    )
    .map_err(|e| db_err(&format!("登记列墓碑授权失败({})", op.entity_id), e))?;
    tx.execute(
        "UPDATE board_column SET tombstoned_at = ?1 WHERE id = ?2",
        (&op.hlc, &op.entity_id),
    )
    .map_err(|e| db_err(&format!("回放 board_column tombstone 失败({})", op.entity_id), e))?;
    Ok(Outcome::Applied)
}

// ---- 分发:board(multiboard-plan §2.1 / §2.3;形照 board_column,差别逐条写在下面) ----

/// 看板 create:出生快照落行(恰三键,shape 层钉死)。种子 `'tasks'` 永远走不到这里
/// (implicit genesis,shape 层要求严格 ULID)。两根角色指针生为 NULL(= 最左非完成列 /
/// 没有完成列,plan §3),只由 set_field 承载。
///
/// 墓碑压制那句与 [`apply_board_column_create`] 同构、同样今天不可达(看板墓碑在行不在时
/// 归 `DependencyMissing` 连日志一起回滚 ⇒ 墓碑永不先于 create 入日志)。
fn apply_board_create(tx: &Connection, op: &RemoteOp) -> Result<Outcome, OpError> {
    if has_tombstone(tx, "board", &op.entity_id).map_err(local)? {
        return Ok(Outcome::SuppressedByTombstone);
    }
    if row_exists(tx, "board", &op.entity_id).map_err(local)? {
        return Err(OpError::InvalidOp(format!(
            "回放异常:board {} 的 create 撞上已存在的行",
            op.entity_id
        )));
    }
    let p = &op.payload;
    let inv = OpError::InvalidOp;
    tx.execute(
        "INSERT INTO board (id, title, position, created_at) VALUES (?1, ?2, ?3, ?4)",
        (
            &op.entity_id,
            str_field(p, "title").map_err(inv)?,
            str_field(p, "position").map_err(inv)?,
            str_field(p, "created_at").map_err(inv)?,
        ),
    )
    .map_err(|e| db_err(&format!("回放 board create 失败({})", op.entity_id), e))?;
    Ok(Outcome::Applied)
}

/// 看板 set_field:白名单 title | position | landing_column_id | done_column_id(shape 层限死),
/// 字段级 LWW;**不看墓碑**(同 [`apply_board_column_set_field`] 那条 480 定形:行不删 ⇒
/// 压制会造到达序分叉)。
///
/// 两根角色指针**不查它指向的列在不在**(plan §2.1:LWW 寄存器可悬空,悬空由读侧解析降级)。
/// ⚠ 种子 `'tasks'` 没有 create ⇒ [`is_latest_field_write`] 的参赛者只有 set_field,同种子列。
fn apply_board_set_field(tx: &Connection, op: &RemoteOp) -> Result<Outcome, OpError> {
    if !row_exists(tx, "board", &op.entity_id).map_err(local)? {
        return Err(OpError::DependencyMissing(format!(
            "回放依赖未到:board {} 的 set_field 先于 create(引擎挂起重试)",
            op.entity_id
        )));
    }
    let field = str_field(&op.payload, "field").map_err(OpError::InvalidOp)?;
    let value = board_field_value(&field, field_value(&op.payload).map_err(OpError::InvalidOp)?)
        .map_err(OpError::InvalidOp)?;
    if !is_latest_field_write(tx, "board", &op.entity_id, &field, &op.hlc).map_err(local)? {
        return Ok(Outcome::LwwStale);
    }
    tx.execute(&format!("UPDATE board SET {field} = ?1 WHERE id = ?2"), (value, &op.entity_id))
        .map_err(|e| db_err(&format!("回放 board set_field {field} 失败({})", op.entity_id), e))?;
    Ok(Outcome::Applied)
}

/// 看板 tombstone:**盖标志位,⛔ 不删行**(成就册与回收站里的卡经列仍指着它)。
/// 收敛规则同列:`winner = min(已有 marker, op.hlc)`(HLC 全序的小)。
///
/// ⭐ 与列同一套墓碑写者授权(0043 `sync_board_tombstone_apply`;codex 实现审一轮 M1 推翻
/// 原稿的降级):授权表守的是「改 marker 必须有具体那一枚 op 背书 + 普通 min / 压实 rebase
/// 的方向」,不是「先清空」。⇒ 先记 oplog(apply_remote_op 已做)→ 登记授权 → 改行 →
/// AFTER 触发器当场消费。
fn apply_board_tombstone(tx: &Connection, op: &RemoteOp) -> Result<Outcome, OpError> {
    let current: Option<Option<String>> = tx
        .query_row("SELECT tombstoned_at FROM board WHERE id = ?1", [&op.entity_id], |r| r.get(0))
        .optional()
        .map_err(local)?;
    let Some(current) = current else {
        return Err(OpError::DependencyMissing(format!(
            "回放依赖未到:board {} 的 tombstone 先于 create(引擎挂起重试)",
            op.entity_id
        )));
    };
    if current.as_deref().is_some_and(|cur| cur <= op.hlc.as_str()) {
        return Ok(Outcome::LwwStale);
    }
    tx.execute(
        "INSERT INTO sync_board_tombstone_apply (board_id, op_id, from_hlc, to_hlc, mode) \
         VALUES (?1, ?2, ?3, ?4, 'apply_min')",
        (&op.entity_id, &op.op_id, &current, &op.hlc),
    )
    .map_err(|e| db_err(&format!("登记看板墓碑授权失败({})", op.entity_id), e))?;
    tx.execute("UPDATE board SET tombstoned_at = ?1 WHERE id = ?2", (&op.hlc, &op.entity_id))
        .map_err(|e| db_err(&format!("回放 board tombstone 失败({})", op.entity_id), e))?;
    Ok(Outcome::Applied)
}

/// space profile 单例寄存器(space-name-sync-plan §3.3):**无 create、无 tombstone**,
/// 恰零或一行('profile')。无「行不存在→DependencyMissing」一说——寄存器没有出生
/// 事件,首条 set_field 就是 UPSERT;LWW 与 topic 同款字段级比较(参赛者只有 set_field,
/// 全日志 MAX(hlc) 是唯一赢家)。「行不存在∧本 op 非赢家」在诚实历史下不可达(非赢家
/// 意味着更晚的赢家 op 已在日志、其应用时已落行),若真出现是本地既有损坏,由 strict
/// battery 的双向审计拒,live 不在此加状态检查。
fn apply_space_set_field(tx: &Connection, op: &RemoteOp) -> Result<Outcome, OpError> {
    let field = str_field(&op.payload, "field").map_err(OpError::InvalidOp)?;
    // shape 层已限 field=="name";这里按白名单读值(String 或 null),与 topic 同构。
    let value: Option<String> = match field_value(&op.payload).map_err(OpError::InvalidOp)? {
        Value::String(s) => Some(s.clone()),
        Value::Null => None,
        other => {
            return Err(OpError::InvalidOp(format!("space 字段 {field} 期待字符串或 null:{other}")))
        }
    };
    if !is_latest_field_write(tx, "space", &op.entity_id, &field, &op.hlc).map_err(local)? {
        return Ok(Outcome::LwwStale);
    }
    tx.execute(
        "INSERT INTO space_profile (key, name) VALUES ('profile', ?1) \
         ON CONFLICT(key) DO UPDATE SET name = excluded.name",
        [&value],
    )
    .map_err(|e| db_err("回放 space set_field 失败", e))?;
    Ok(Outcome::Applied)
}

/// device profile **多实例**寄存器(identity-plan §2.1):除「一台设备一行、entity_id 是
/// 它的 device_id」外,与 [`apply_space_set_field`] 逐条同构——无 create、无 tombstone、
/// 首条 set_field 即 UPSERT、字段级 LWW 按 (entity, entity_id, field) 比。
///
/// entity_id 的规范形已由 shape 层(`validate_op_shape`)把关;这里不重复校验,让
/// `device_profile` 的 CHECK 当存储层背板——真漏到这一层是 bug,撞 CHECK 响亮失败。
fn apply_device_set_field(tx: &Connection, op: &RemoteOp) -> Result<Outcome, OpError> {
    let field = str_field(&op.payload, "field").map_err(OpError::InvalidOp)?;
    // shape 层已限 field=="alias";这里按白名单读值(String 或 null),与 space 同构。
    let value: Option<String> = match field_value(&op.payload).map_err(OpError::InvalidOp)? {
        Value::String(s) => Some(s.clone()),
        Value::Null => None,
        other => {
            return Err(OpError::InvalidOp(format!(
                "device 字段 {field} 期待字符串或 null:{other}"
            )))
        }
    };
    if !is_latest_field_write(tx, "device", &op.entity_id, &field, &op.hlc).map_err(local)? {
        return Ok(Outcome::LwwStale);
    }
    tx.execute(
        "INSERT INTO device_profile (device_id, alias) VALUES (?1, ?2) \
         ON CONFLICT(device_id) DO UPDATE SET alias = excluded.alias",
        (&op.entity_id, &value),
    )
    .map_err(|e| db_err("回放 device set_field 失败", e))?;
    Ok(Outcome::Applied)
}

// ---- 分发:comment(条目留言,identity-plan §4) ------------------------------------

/// comment create:落行。**四道判断的顺序是规格钉死的**(identity-plan §4.3 第 4 条,
/// 设计审二轮 M1),因为回放是「**先把当前 op 插进日志,再执行 apply**」:
///
/// 1. 解析 payload;
/// 2. **每 comment 至多一条 create**(照 `apply_image_add` 的 `add_count != 1`);
/// 3. 自身 tombstone → `SuppressedByTombstone`(sticky);
/// 4. 宿主 item 已死 → `ParentGone`;宿主行不在且无 tombstone → `DependencyMissing`。
///
/// ⚠ 第 2 步**必须在第 3 步之前**:反过来的话,墓碑在场时会先早返回,而那条重复的
/// create **已经落进日志了** —— 随后 boot 的 `audit_create_multiplicity` 会以「重复
/// create」拒掉整个库。
fn apply_comment_create(tx: &Connection, op: &RemoteOp) -> Result<Outcome, OpError> {
    let inv = OpError::InvalidOp;
    let p = &op.payload;
    let item_id = str_field(p, "item_id").map_err(inv)?;

    // ② 每实体恰一条 create(shape 层管形态,这里管日志里的**多重性**)。
    let create_count: i64 = tx
        .query_row(
            "SELECT COUNT(*) FROM oplog \
             WHERE entity = 'comment' AND entity_id = ?1 AND kind = 'create'",
            [&op.entity_id],
            |r| r.get(0),
        )
        .map_err(local)?;
    if create_count != 1 {
        return Err(inv(format!(
            "回放异常:comment {} 已有 create,重复的 create 拒收",
            op.entity_id
        )));
    }

    // ③ 自身墓碑 sticky:留言删了就是删了,迟到的 create 不复活它。
    if has_tombstone(tx, "comment", &op.entity_id).map_err(local)? {
        return Ok(Outcome::SuppressedByTombstone);
    }

    // ④ 宿主:已死 = 只记账(行由 FK CASCADE 清过,且本就不该重建);
    //    行不在又没有墓碑 = 因果未到,挂起重试(engine 既有自愈)。
    if has_tombstone(tx, "item", &item_id).map_err(local)? {
        return Ok(Outcome::ParentGone);
    }
    if !row_exists(tx, "items", &item_id).map_err(local)? {
        return Err(OpError::DependencyMissing(format!(
            "回放依赖未到:comment {} 的宿主 item {item_id} 行缺失且无 tombstone(引擎挂起重试,§5.3)",
            op.entity_id
        )));
    }

    if row_exists(tx, "item_comment", &op.entity_id).map_err(local)? {
        // op_id 幂等已挡重放;撞上已存在的行 = 状态型非法,不是可合并的冲突(照 item create)。
        return Err(inv(format!(
            "回放异常:comment {} 的 create 撞上已存在的行",
            op.entity_id
        )));
    }

    tx.execute(
        "INSERT INTO item_comment (id, item_id, content, created_at, born_device) \
         VALUES (?1, ?2, ?3, ?4, ?5)",
        (
            &op.entity_id,
            &item_id,
            str_field(p, "content").map_err(inv)?,
            str_field(p, "created_at").map_err(inv)?,
            // NULL = 作者未知,是规范表示(跨空间搬迁的留言,§4.5)。
            opt_str_field(p, "born_device").map_err(inv)?,
        ),
    )
    .map_err(|e| db_err(&format!("回放 comment create 失败({})", op.entity_id), e))?;
    Ok(Outcome::Applied)
}

/// item/topic tombstone:DELETE 该行(回放豁免下,删除守护/归档不可删让路;FK CASCADE
/// 清 link/image/counter/revisions——与单机彻底删除同一条共享 schema 知识)。行本就
/// 不在 = 幂等(本地已删过 / 已被父级联),同样 Applied:op 的语义「该实体已死」成立。
fn apply_entity_tombstone(tx: &Connection, table: &str, id: &str) -> Result<Outcome, OpError> {
    tx.prepare_cached(&format!("DELETE FROM {table} WHERE id = ?1"))
        .and_then(|mut s| s.execute([id]))
        .map_err(|e| db_err(&format!("回放 tombstone 失败({table} {id})"), e))?;
    Ok(Outcome::Applied)
}

// ---- 分发:link -------------------------------------------------------------------

/// link_add / link_remove 同一处置:记账已在主流程做完,这里按 OR-set 重算该 link 的
/// 存活性并把 item_topic 行同步过去。add 与 remove 谁先谁后、来几条,结果都由日志的
/// 纯函数判定,天然收敛。
fn apply_link(tx: &Connection, op: &RemoteOp) -> Result<Outcome, OpError> {
    let item_id = str_field(&op.payload, "item_id").map_err(OpError::InvalidOp)?;
    let topic_id = str_field(&op.payload, "topic_id").map_err(OpError::InvalidOp)?;
    // entity_id 与 payload 必须指同一个配对:日志按 entity_id 重算、行按 payload 增删,
    // 两者不一致就是「不由本 op 背书」的表状态,坏 op 一律拒收(codex 二轮抓的洞)。
    // validate_op_shape 已在入口拦过,这里是 apply 层的纵深防御(引导导入的日志绕过入口)。
    if op.entity_id != format!("{item_id}:{topic_id}") {
        return Err(OpError::InvalidOp(format!(
            "link op 的 entity_id 与 payload 不一致:{} vs {item_id}:{topic_id}",
            op.entity_id
        )));
    }
    // observed 必带且为字符串数组(严格纪元,epoch-plan §3.1):无 observed 的遗留
    // 形态已被纪元压实消灭,live 与 boot 同拒——形状在入口钉死求响亮(重算 SQL 已是
    // NOT EXISTS + `je.value = a.op_id`,NULL 元素永不相等、毒化不了判定——但引导导入
    // 的日志绕过本入口,这里是第二道防线)。
    if op.kind == "link_remove" {
        match op.payload.get("observed") {
            Some(Value::Array(a)) if a.iter().all(Value::is_string) => {}
            other => {
                return Err(OpError::InvalidOp(format!(
                    "link_remove 的 observed 必带且为字符串数组(严格纪元),收到:{other:?}"
                )))
            }
        }
    }
    // 契约②:父实体一旦 tombstone,子 op 只记账;级联后才到的 child op 幂等不报错。
    if has_tombstone(tx, "item", &item_id).map_err(local)?
        || has_tombstone(tx, "topic", &topic_id).map_err(local)?
    {
        return Ok(Outcome::ParentGone);
    }
    if !row_exists(tx, "items", &item_id).map_err(local)?
        || !row_exists(tx, "topics", &topic_id).map_err(local)?
    {
        return Err(OpError::DependencyMissing(format!(
            "回放依赖未到:link {} 的父实体行缺失且无 tombstone(引擎挂起重试,§5.3)",
            op.entity_id
        )));
    }
    // 存活 add = 不被任何 remove 的 observed 覆盖的 add(纯 OR-set)。无 observed 的
    // 遗留 remove 宽语义分支已随纪元切换删除(epoch-plan §3.1):严格形态下这种 op
    // 进不了日志(live 入口与 boot 审计同拒),压实把存量史实消灭——boot.rs 审计的
    // 重算与此同口径,两处必须一起改。
    let alive: i64 = tx
        .prepare_cached(
            "SELECT COUNT(*) FROM oplog a \
             WHERE a.entity = 'link' AND a.entity_id = ?1 AND a.kind = 'link_add' \
               AND NOT EXISTS ( \
                   SELECT 1 FROM oplog r, \
                        json_each(COALESCE(json_extract(r.payload, '$.observed'), '[]')) je \
                   WHERE r.entity = 'link' AND r.entity_id = ?1 AND r.kind = 'link_remove' \
                     AND je.value = a.op_id)",
        )
        .and_then(|mut s| s.query_row([&op.entity_id], |r| r.get(0)))
        .map_err(|e| local(format!("OR-set 存活重算失败({}):{e}", op.entity_id)))?;
    if alive > 0 {
        tx.prepare_cached("INSERT OR IGNORE INTO item_topic (item_id, topic_id) VALUES (?1, ?2)")
            .and_then(|mut s| s.execute((&item_id, &topic_id)))
    } else {
        tx.execute(
            "DELETE FROM item_topic WHERE item_id = ?1 AND topic_id = ?2",
            (&item_id, &topic_id),
        )
    }
    .map_err(|e| db_err(&format!("OR-set 行同步失败({})", op.entity_id), e))?;
    Ok(Outcome::Applied)
}

// ---- 分发:image ------------------------------------------------------------------

/// image_add:op 只带元数据,字节走 P2 旁路——**不建 item_image 行**;把这条 add 并进
/// 该条目的「图N」有效编号核对(reconcile_item_images):counter 水位推平;若与本地
/// 已落行的图并发撞号,HLC 大的本地图确定性顺延改号(0016「编号永不改指」在多写者下
/// 的唯一放宽,sync-plan §3.1),正文「见图N」跟着修正——**只改本机背书的文本**:
/// content 的 LWW 胜者 op 出自本机、且该图的 add 早于胜者(写正文时图已在场)才改;
/// 胜者出自别机时,那段文本的「图N」指写作者视野的图,其所指按同一纯函数分配、全局
/// 一致,本机代改反而会改错。图自身的 tombstone 已在场(乱序)也照做核对(编号用过
/// 就是用过),但标记为被压制——P2 字节到达时同样要查 tombstone,不为死图建行。
fn apply_image_add(
    tx: &Connection,
    clock: &mut Clock,
    op: &RemoteOp,
    hlc: &Hlc,
) -> Result<Outcome, OpError> {
    let inv = OpError::InvalidOp;
    let item_id = str_field(&op.payload, "item_id").map_err(inv)?;
    let seq = int_field(&op.payload, "seq").map_err(inv)?;
    if seq < 1 {
        return Err(inv(format!("image_add 的 seq 必须 ≥1,收到:{seq}")));
    }
    // 元数据形状随手钉死(白名单同 0016 的 mime CHECK):P2 字节旁路建行时要靠它们。
    // validate_op_shape 已在入口拦过;引导导入的日志绕过入口,这里是纵深防御。
    let mime = str_field(&op.payload, "mime").map_err(inv)?;
    if !matches!(mime.as_str(), "image/png" | "image/jpeg" | "image/webp" | "image/gif") {
        return Err(inv(format!("image_add 的 mime 不在白名单:{mime}")));
    }
    let declared_bytes = int_field(&op.payload, "bytes").map_err(inv)?;
    if declared_bytes < 1 {
        return Err(inv("image_add 的 bytes 必须 ≥1".to_string()));
    }
    // 声明值封顶(codex 三轮 Medium):收端攒块按声明值设限,声明本身无上限 = 仍是
    // 无界内存。与本地 attach 同一条协议级红线(images::MAX_IMAGE_BYTES)。
    if declared_bytes > crate::images::MAX_IMAGE_BYTES as i64 {
        return Err(inv(format!(
            "image_add 声明的 bytes {declared_bytes} 超过上限 {}",
            crate::images::MAX_IMAGE_BYTES
        )));
    }
    // sha256 必带(严格纪元,epoch-plan §3.1):0024 起发射恒带;无 hash 的遗留 op
    // 已被纪元压实消灭(压实对现存字节现算 sha)。64 位小写 hex 与发射端 oplog.rs 一致。
    let sha = str_field(&op.payload, "sha256").map_err(inv)?;
    if sha.len() != 64 || !sha.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f')) {
        return Err(inv(format!("image_add 的 sha256 形态非法:{sha}")));
    }
    // 该图已有 tombstone(乱序先到)时,其声称的宿主必须与本 add 一致——假 tombstone
    // (item_id 对不上)能把合法图永久压死且不进缺字节清单,是静默丢图(codex 二轮
    // #2);对称于 apply_image_tombstone 里「tombstone 对 add」的反向校验。
    let bad_ts: Option<String> = tx
        .query_row(
            "SELECT json_extract(payload, '$.item_id') FROM oplog \
             WHERE entity = 'image' AND entity_id = ?1 AND kind = 'image_tombstone' \
               AND json_extract(payload, '$.item_id') != ?2 LIMIT 1",
            (&op.entity_id, &item_id),
            |r| r.get(0),
        )
        .optional()
        .map_err(local)?;
    if let Some(bad) = bad_ts {
        return Err(inv(format!(
            "image_add 的宿主 {item_id} 与已在场 tombstone 声称的 {bad} 不一致,拒收"
        )));
    }
    // 同一图至多一条 add(item/topic create 的「每实体恰一条」同款):第二条 = 数据
    // 损坏,拒收——纯函数会把一个 image_id 当两张图分配,行缓存无从对齐(codex 抓的洞)。
    let add_count: i64 = tx
        .query_row(
            "SELECT COUNT(*) FROM oplog \
             WHERE entity = 'image' AND entity_id = ?1 AND kind = 'image_add'",
            [&op.entity_id],
            |r| r.get(0),
        )
        .map_err(local)?;
    if add_count != 1 {
        return Err(inv(format!(
            "回放异常:image {} 已有 image_add,重复的 add 拒收",
            op.entity_id
        )));
    }
    // 0041 因果序(与 boot `audit_op_preconditions` 的 set-before-add 同一把尺,codex 实现审一弹
    // H1):日志里已有这张图的 set_field 且 HLC 早于本 add = 因果倒置 —— 合法发射端见过 add 才
    // 删得了图,造不出这种序。唯一能让 set_field 先落账的是 legacy 分支(本机有行、无 add),
    // 之后再来一条同 id 的 add 只能是坏实现 / 恶意,live 不拒的话 boot 会拒同一份日志。
    if set_field_older_than_add(tx, &op.entity_id).map_err(local)? {
        return Err(inv(format!(
            "image {} 的 set_field 早于它的 image_add(因果倒置),拒收",
            op.entity_id
        )));
    }
    if has_tombstone(tx, "item", &item_id).map_err(local)? {
        return Ok(Outcome::ParentGone); // 父行已死,counter 行也已随 CASCADE 消失。
    }
    if !row_exists(tx, "items", &item_id).map_err(local)? {
        return Err(OpError::DependencyMissing(format!(
            "回放依赖未到:image {} 的宿主 item {item_id} 行缺失且无 tombstone(引擎挂起重试,§5.3)",
            op.entity_id
        )));
    }
    let renumbered = reconcile_item_images(tx, &item_id)?;
    if !renumbered.is_empty() {
        let content_rewritten =
            rewrite_local_content_refs(tx, clock, &item_id, hlc, &renumbered).map_err(local)?;
        return Ok(Outcome::RenumberedLocalImages {
            renumbered: renumbered
                .into_iter()
                .map(|r| (r.image_id, r.old_seq, r.new_seq))
                .collect(),
            content_rewritten,
        });
    }
    if has_tombstone(tx, "image", &op.entity_id).map_err(local)? {
        return Ok(Outcome::SuppressedByTombstone);
    }
    Ok(Outcome::Applied)
}

/// image_tombstone:删本地图行;行不在(字节从未到 / 已随父级联)= 幂等。payload 的
/// item_id 与日志里该图 add 的宿主不一致 = 两条 op 各说各话,数据损坏,拒收。
fn apply_image_tombstone(tx: &Connection, op: &RemoteOp) -> Result<Outcome, OpError> {
    let item_id = str_field(&op.payload, "item_id").map_err(OpError::InvalidOp)?;
    let add_item: Option<String> = tx
        .query_row(
            "SELECT json_extract(payload, '$.item_id') FROM oplog \
             WHERE entity = 'image' AND entity_id = ?1 AND kind = 'image_add' LIMIT 1",
            [&op.entity_id],
            |r| r.get::<_, Option<String>>(0),
        )
        .optional()
        .map_err(local)?
        .flatten();
    if let Some(add_item) = add_item {
        if add_item != item_id {
            return Err(OpError::InvalidOp(format!(
                "image_tombstone 的 item_id 与其 add 不一致:{item_id} vs {add_item}"
            )));
        }
    }
    tx.execute("DELETE FROM item_image WHERE id = ?1", [&op.entity_id])
        .map_err(|e| db_err(&format!("回放 image_tombstone 失败({})", op.entity_id), e))?;
    Ok(Outcome::Applied)
}

/// 配图 `removed_at` 的日志 LWW 赢家 —— **唯一正式子**(image-trash-plan §3.3;清单 14):
/// 参赛者 = 该图的 `image_add`(初值恒 NULL:removed_at 刻意不进 add payload)∪ 该图全部
/// `set_field(field = removed_at)`,HLC 最大者的值。无 set_field ⇒ 赢家 = NULL;没有 add 的
/// legacy 图(0020 前、随快照到达)参赛者只有 set_field,一条都没有 = 子查询无行 = NULL。
/// 返回一个**标量子查询**的 SQL 片段:`prefix` = `""`(本库)/ `"boot."`
/// (只读挂载的快照);`id_expr` = 图 id 的 SQL 表达式(`?1` / `t.id`)。消费者:建行
/// ([`apply_image_bytes`])、boot 语义审计(`boot::audit_image_removed`);回放判「本 op 是不是
/// 赢家」用同一份参赛者集合的 HLC 那一列([`image_removed_winner_hlc_expr`],codex 实现审一弹
/// M1:原先走通用 `is_latest_field_write`,参赛者少了 add,与这里是两把尺)。
pub(crate) fn image_removed_winner_expr(prefix: &str, id_expr: &str) -> String {
    image_removed_winner_col(prefix, id_expr, "value")
}

/// 同 [`image_removed_winner_expr`] 的参赛者集合,取赢家的 HLC(同库 HLC 唯一,不会并列)。
fn image_removed_winner_hlc_expr(id_expr: &str) -> String {
    image_removed_winner_col("", id_expr, "hlc")
}

fn image_removed_winner_col(prefix: &str, id_expr: &str, col: &str) -> String {
    format!(
        "(SELECT {col} FROM ( \
            SELECT hlc, NULL AS value FROM {prefix}oplog \
              WHERE entity = 'image' AND entity_id = {id_expr} AND kind = 'image_add' \
            UNION ALL \
            SELECT hlc, json_extract(payload, '$.value') AS value FROM {prefix}oplog \
              WHERE entity = 'image' AND entity_id = {id_expr} AND kind = 'set_field' \
                AND json_extract(payload, '$.field') = 'removed_at') \
          ORDER BY hlc DESC LIMIT 1)"
    )
}

/// 这张图的日志里有没有「set_field 的 HLC 不晚于它的 image_add」(因果倒置)。与 boot
/// `audit_op_preconditions` 的 set-before-add 计数同一个谓词;回放在 add 与 set_field **两种
/// 到达序**下都查(被判的那条已先记账),boot 收不下的日志 live 也不收(codex 实现审一弹 H1)。
fn set_field_older_than_add(tx: &Connection, image_id: &str) -> Result<bool, String> {
    tx.query_row(
        "SELECT EXISTS (SELECT 1 FROM oplog s JOIN oplog a \
             ON a.entity = 'image' AND a.entity_id = s.entity_id AND a.kind = 'image_add' \
           WHERE s.entity = 'image' AND s.entity_id = ?1 AND s.kind = 'set_field' AND a.hlc >= s.hlc)",
        [image_id],
        |r| r.get(0),
    )
    .map_err(|e| e.to_string())
}

/// image set_field(0041 软删标记):LWW 寄存器。判定顺序钉死(image-trash-plan §3.4 六序;
/// shape 已在入口过,op 已先记账):
/// 1. 图有 `image_tombstone` → `SuppressedByTombstone`(**先于**「有没有 add」:墓碑先到、add
///    未到是合法乱序,⛔ 不许挂起);
/// 2. 宿主:日志里这张图的 `image_add` 说了算;没有 add 而**本机有行** = 0020 前的 legacy 无背书图
///    (随引导快照到达,永远不会有 add),取行上的宿主;两样都没有 → `DependencyMissing`(add 在
///    路上;payload 刻意不带 item_id);
/// 3. 宿主有 item tombstone → `ParentGone`(与父墓碑后晚到的 image_add 同语义);
/// 4. 行未建(字节没到)→ `Applied` 只记账,建行那一刻由 [`image_removed_winner_expr`] 写入;
/// 5. 行在、本 op 是赢家 → UPDATE;6. 行在、不是赢家 → `LwwStale`。
///
/// ⚠ 第 2 序的 legacy 分支是实现时补的(规格 v3 写的是「无 add 一律挂起」):legacy 图在本机
/// 软删会发 set_field 却永远没有 add,照规格原样,引导过它快照的同伴会在这条 op 上**永久**挂起
/// 该 origin。与 item set_field「有行就收」(`audit_op_preconditions` 的孤儿判据)同口径。
///
/// ⓪ 在一切之前:add 已在日志而本条的 HLC 不晚于它 = 因果倒置,`InvalidOp`(合法发射端造不出;
/// boot 的 set-before-add 计数拒同一份日志,⛔ 别挪到第 1 序之后 —— 那样「墓碑在、序倒置」的
/// 日志 live 收、boot 拒,codex 实现审一弹 H1 的同一个不对称)。add 还没到时查不了,由
/// `apply_image_add` 在 add 落账时反过来查。
fn apply_image_set_field(tx: &Connection, op: &RemoteOp) -> Result<Outcome, OpError> {
    if set_field_older_than_add(tx, &op.entity_id).map_err(local)? {
        return Err(OpError::InvalidOp(format!(
            "image {} 的 set_field 不晚于它的 image_add(因果倒置),拒收",
            op.entity_id
        )));
    }
    if has_tombstone(tx, "image", &op.entity_id).map_err(local)? {
        return Ok(Outcome::SuppressedByTombstone);
    }
    let add_item: Option<String> = tx
        .query_row(
            "SELECT json_extract(payload, '$.item_id') FROM oplog \
             WHERE entity = 'image' AND entity_id = ?1 AND kind = 'image_add' LIMIT 1",
            [&op.entity_id],
            |r| r.get::<_, Option<String>>(0),
        )
        .optional()
        .map_err(local)?
        .flatten();
    let host = match add_item {
        Some(h) => Some(h),
        None => crate::repo::item_image_owner(tx, &op.entity_id).map_err(local)?,
    };
    let Some(item_id) = host else {
        return Err(OpError::DependencyMissing(format!(
            "回放依赖未到:image {} 的 set_field 先于 image_add(引擎挂起重试,§5.3)",
            op.entity_id
        )));
    };
    if has_tombstone(tx, "item", &item_id).map_err(local)? {
        return Ok(Outcome::ParentGone);
    }
    if !row_exists(tx, "item_image", &op.entity_id).map_err(local)? {
        return Ok(Outcome::Applied);
    }
    // 赢家判定走 §3.3 那份唯一正式子的 HLC 列(与建行 / boot 审计同一组参赛者)。
    let winner: Option<String> = tx
        .query_row(&format!("SELECT {}", image_removed_winner_hlc_expr("?1")), [&op.entity_id], |r| r.get(0))
        .map_err(local)?;
    if winner.as_deref() != Some(op.hlc.as_str()) {
        return Ok(Outcome::LwwStale);
    }
    // shape 已验:value 只可能是 null 或 RFC3339 字符串。
    let value: Option<&str> = field_value(&op.payload).map_err(OpError::InvalidOp)?.as_str();
    let n = tx
        .execute("UPDATE item_image SET removed_at = ?1 WHERE id = ?2", (value, &op.entity_id))
        .map_err(|e| db_err(&format!("回放 image set_field removed_at 失败({})", op.entity_id), e))?;
    if n != 1 {
        return Err(local(format!("回放 image set_field 影响 {n} 行({})", op.entity_id)));
    }
    Ok(Outcome::Applied)
}

/// 旁路字节到达的处置结果(§5.4;engine 据此维护缺字节清单)。
#[derive(Debug, PartialEq, Eq)]
pub enum BytesOutcome {
    /// 行已建,「图N」= 建行时刻的有效编号。
    Applied { seq: i64 },
    /// 图或宿主已 tombstone,字节丢弃(不为死图建行,72 契约)。
    Dropped,
    /// 行已在(重复拉取),幂等跳过。
    AlreadyPresent,
}

/// 图字节旁路到达,建 item_image 行——72 契约的 P2 兑现(sync-protocol §5.4):
/// 元数据以日志里该图的 image_add op 为准(engine 只对已应用的 add 拉字节,日志必有);
/// 验货长度必查、op 带 sha256 则 hash 必查(0024 起新发射都带;更早的 op 只经引导快照
/// 到达,不走旁路);查图与宿主的 tombstone(死图不建行);行 seq 取**建行时刻**
/// effective_seqs 重算的有效编号(不取 payload.seq——它可能已被撞号顺延);回放豁免
/// 事务内插行(快照终态可能违反单机耦合不变量;编号不变量若被破坏由 UNIQUE(item_id,
/// seq) 响亮兜底)。不发射 op、不 observe(该 op 早在 image_add 记账时入过水位);
/// created_at 是本地簿记 = 字节落地时刻。
pub fn apply_image_bytes(
    conn: &mut Connection,
    image_id: &str,
    data: &[u8],
) -> Result<BytesOutcome, String> {
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    let (item_id, mime, bytes, sha256): (String, String, i64, Option<String>) = tx
        .query_row(
            "SELECT json_extract(payload, '$.item_id'), json_extract(payload, '$.mime'), \
                    CAST(json_extract(payload, '$.bytes') AS INTEGER), \
                    json_extract(payload, '$.sha256') \
             FROM oplog WHERE entity = 'image' AND entity_id = ?1 AND kind = 'image_add'",
            [image_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .optional()
        .map_err(|e| e.to_string())?
        .ok_or_else(|| format!("字节到达但日志无 image_add(引擎只该对已应用的 add 拉字节):{image_id}"))?;
    if data.len() as i64 != bytes {
        return Err(format!(
            "图字节验货失败({image_id}):长度 {} != op 声明的 {bytes}",
            data.len()
        ));
    }
    // 防御性封顶:走 op 通道的 add 已在 apply_image_add 验过声明值,这里兜的是
    // 引导快照带进来的日志(P2-f 表级导入不过 apply_remote_op)。
    if data.len() > crate::images::MAX_IMAGE_BYTES {
        return Err(format!("图字节验货失败({image_id}):超过单图上限"));
    }
    if let Some(expect) = sha256 {
        use sha2::{Digest, Sha256};
        let got: String = Sha256::digest(data).iter().map(|b| format!("{b:02x}")).collect();
        if got != expect {
            return Err(format!("图字节验货失败({image_id}):sha256 不符"));
        }
    }
    if has_tombstone(&tx, "image", image_id)? || has_tombstone(&tx, "item", &item_id)? {
        return Ok(BytesOutcome::Dropped); // 事务无写,drop 即回滚。
    }
    if row_exists(&tx, "item_image", image_id)? {
        return Ok(BytesOutcome::AlreadyPresent);
    }
    if !row_exists(&tx, "items", &item_id)? {
        return Err(format!(
            "字节到达但宿主 item {item_id} 行缺失且无 tombstone(不该发生:add 应用时行必在):{image_id}"
        ));
    }
    let seq = effective_seqs(&tx, &item_id)
        .map_err(|e| e.to_string())?
        .and_then(|(map, _)| map.get(image_id).map(|(eff, _)| *eff))
        .ok_or_else(|| format!("「图N」分配表里没有 {image_id}(必是 bug:其 add 已在日志)"))?;
    // 0041:软删标记取**建行时刻**日志的 LWW 赢家,与 seq 取建行时刻 effective_seqs 同形,
    // 一条 INSERT 写完(image-trash-plan §3.4 第 4 序)。
    let removed_at: Option<String> = tx
        .query_row(&format!("SELECT {}", image_removed_winner_expr("", "?1")), [image_id], |r| {
            r.get(0)
        })
        .map_err(|e| e.to_string())?;
    tx.execute("INSERT INTO sync_replay_active (flag) VALUES (1)", [])
        .map_err(|e| e.to_string())?;
    let n = crate::repo::insert_item_image(&tx, image_id, &item_id, seq, data, &mime, removed_at.as_deref())
        .map_err(|e| format!("旁路建图行失败({image_id},图{seq}):{e}"))?;
    if n != 1 {
        return Err(format!("旁路建图行失败({image_id}):影响 {n} 行"));
    }
    tx.execute("DELETE FROM sync_replay_active", [])
        .map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(BytesOutcome::Applied { seq })
}

// ---- 「图N」有效编号:撞号顺延的纯函数(sync-plan §3.1 放宽条款的落实) --------------

/// 一张被顺延的本地图:行 seq 已从 old_seq 改到 new_seq。add_hlc 是它的 image_add op
/// 的时间戳,供正文修正过滤(正文写于该图存在之前时,「图N」不可能指它,不改)。
struct Renumber {
    image_id: String,
    old_seq: i64,
    new_seq: i64,
    add_hlc: String,
}

/// 「图N」有效编号的**分配段**(纯函数):对 `item_id` 的全部 image_add op 按 HLC 升序
/// 逐条分配,返回 image_id → (有效号, add_hlc) 与全组最大有效号;无 add op 返回 None。
/// reconcile_item_images(行核对与翻案)与 apply_image_bytes(字节到达建行)共用这
/// 唯一分配点,不许另写分配(codex 评审契约)。
pub(crate) fn effective_seqs(
    tx: &Connection,
    item_id: &str,
) -> Result<Option<(HashMap<String, (i64, String)>, i64)>, OpError> {
    let mut stmt = tx
        .prepare(
            "SELECT entity_id, hlc, CAST(json_extract(payload, '$.seq') AS INTEGER) \
             FROM oplog \
             WHERE entity = 'image' AND kind = 'image_add' \
               AND json_extract(payload, '$.item_id') = ?1 \
             ORDER BY hlc",
        )
        .map_err(local)?;
    let adds: Vec<(String, String, i64)> = stmt
        .query_map([item_id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .map_err(local)?
        .collect::<rusqlite::Result<_>>()
        .map_err(local)?;
    let Some(floor) = adds.iter().map(|a| a.2).min().map(|s| s - 1) else {
        return Ok(None);
    };

    let mut taken: HashSet<i64> = HashSet::new();
    let mut effective: HashMap<String, (i64, String)> = HashMap::new();
    let mut max_seen = floor;
    for (image_id, add_hlc, want) in adds {
        // 撞号顺延用 checked_add + 上限(codex 二审):两张图都声明近上限 seq 时,顺延不得
        // 越过 MAX_IMAGE_SEQ——live 与 boot 共用本函数,故同拒;不封则 counter 被抬过上限、
        // 下次 attach 的 +1 失败成本地 DoS。want 分支已由 validate_op_shape 封在 ≤ 上限。
        let eff = if want > floor && !taken.contains(&want) {
            want
        } else {
            max_seen
                .checked_add(1)
                .filter(|&s| s <= crate::images::MAX_IMAGE_SEQ)
                .ok_or_else(|| {
                    // 数据驱动的越界(op 集合把顺延推过上限)= InvalidOp,非本地故障。
                    OpError::InvalidOp(format!(
                        "「图N」有效编号超上限 {}(撞号顺延)",
                        crate::images::MAX_IMAGE_SEQ
                    ))
                })?
        };
        taken.insert(eff);
        max_seen = max_seen.max(eff);
        effective.insert(image_id, (eff, add_hlc));
    }
    Ok(Some((effective, max_seen)))
}

/// 「图N」有效编号核对:对 `item_id` 的**全部 image_add op**(本地发射 + 远端回放,
/// 日志里都有)按 HLC 升序逐条分配——原号空闲得原号,撞号者顺延到
/// max(floor, 已分配最大) + 1(HLC 大者顺延,恒得新号)。floor = 最早一条 add 的
/// payload.seq − 1:它之前的号全是 op 纪元(0020)前的遗产图/洞,一律视为已占用、
/// 永不再分配;任何 add 的 seq = 发射端当时 counter+1 ≥ 引导快照 counter+1 > 遗产
/// 上界,故 floor 永不误伤有 op 的图(引导快照带 counter 表,0023 起钉死
/// 「counter ≥ 一切已用编号」)。两端见到同一集合必得同一分配——**行上的 seq 只是
/// 本函数的缓存**,对不上的本地行(翻案,链式可多张)在回放豁免下改 seq 对齐,按
/// 新号降序改:顺延恒 new > old,降序时目标号必已腾空,不撞 UNIQUE(item_id, seq)。
/// counter 水位同步推到全组最大有效号。P2 的字节旁路建行、引导后的校验都必须走本
/// 函数,不许另写分配(codex 评审契约)。
fn reconcile_item_images(tx: &Connection, item_id: &str) -> Result<Vec<Renumber>, OpError> {
    let Some((effective, max_seen)) = effective_seqs(tx, item_id)? else {
        return Ok(vec![]); // 无 add op 无从核对(调用方刚记账过,不该发生)。
    };

    tx.execute(
        "INSERT INTO item_image_counter (item_id, last_seq) VALUES (?1, ?2) \
         ON CONFLICT(item_id) DO UPDATE SET last_seq = max(last_seq, excluded.last_seq)",
        (item_id, max_seen),
    )
    .map_err(|e| db_err(&format!("「图N」编号水位推平失败({item_id})"), e))?;

    // diff 本地已落行的图(无 add op 的遗产行不在 map:其号 ≤ floor,永不被分配)。
    let mut stmt = tx
        .prepare("SELECT id, seq FROM item_image WHERE item_id = ?1")
        .map_err(local)?;
    let rows: Vec<(String, i64)> = stmt
        .query_map([item_id], |r| Ok((r.get(0)?, r.get(1)?)))
        .map_err(local)?
        .collect::<rusqlite::Result<_>>()
        .map_err(local)?;
    let mut renumbered: Vec<Renumber> = rows
        .into_iter()
        .filter_map(|(id, row_seq)| {
            let (eff, add_hlc) = effective.get(&id)?;
            (*eff != row_seq).then(|| Renumber {
                image_id: id,
                old_seq: row_seq,
                new_seq: *eff,
                add_hlc: add_hlc.clone(),
            })
        })
        .collect();
    renumbered.sort_by(|a, b| b.new_seq.cmp(&a.new_seq));
    for r in &renumbered {
        tx.execute(
            "UPDATE item_image SET seq = ?1 WHERE id = ?2",
            (r.new_seq, &r.image_id),
        )
        .map_err(|e| {
            db_err(&format!("「图N」顺延改号失败({} {}→{})", r.image_id, r.old_seq, r.new_seq), e)
        })?;
    }
    Ok(renumbered)
}

/// 翻案后的正文修正(条件见 apply_image_add 抬头)。改写走**有 op 背书**的正道:
/// UPDATE 行(trg_item_archive_on_edit 照常把旧文归档进历史)+ 发射真正的 content
/// set_field——先 observe 当前远端 op(它可能是未来时间戳),取号必大于一切已见
/// (含 content 旧胜者),修正 op 稳赢 LWW,各端由它收敛,不靠各自猜。返回是否改写。
fn rewrite_local_content_refs(
    tx: &Connection,
    clock: &mut Clock,
    item_id: &str,
    current: &Hlc,
    renumbered: &[Renumber],
) -> Result<bool, String> {
    let winner_hlc: Option<String> = tx
        .query_row(
            "SELECT MAX(hlc) FROM oplog \
             WHERE entity = 'item' AND entity_id = ?1 \
               AND (kind = 'create' \
                    OR (kind = 'set_field' AND json_extract(payload, '$.field') = 'content'))",
            [item_id],
            |r| r.get(0),
        )
        .map_err(|e| e.to_string())?;
    let Some(winner_hlc) = winner_hlc else {
        return Ok(false); // 引导前的遗产条目(无 create op):文本无 op 背书,不代改。
    };
    if Hlc::parse(&winner_hlc)?.device_id != clock.device_id() {
        return Ok(false);
    }
    // 只改「写正文时已在场」的图(add 早于胜者文本):先写「见图1」后贴图的文本,
    // 其「图1」不指这张图,改了就是造谣(codex 抓的洞)。
    let map: HashMap<i64, i64> = renumbered
        .iter()
        .filter(|r| r.add_hlc < winner_hlc)
        .map(|r| (r.old_seq, r.new_seq))
        .collect();
    if map.is_empty() {
        return Ok(false);
    }
    let content: String = tx
        .query_row("SELECT content FROM items WHERE id = ?1", [item_id], |r| r.get(0))
        .map_err(|e| e.to_string())?;
    let Some(fixed) = rewrite_image_refs(&content, &map) else {
        return Ok(false);
    };
    tx.execute(
        "UPDATE items SET content = ?1, \
         updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?2",
        (&fixed, item_id),
    )
    .map_err(|e| format!("「图N」正文修正失败({item_id}):{e}"))?;
    clock.observe(tx, current)?;
    oplog::item_set(tx, clock, item_id, &["content"])?;
    Ok(true)
}

/// 「图N」扫描出的一段:原样文本,或一处「图<数字串>」命中(无数字时 n=None,
/// digits 为空串——「图」字本体不含在 Text 段里,由消费方自己重排)。
enum RefSeg<'a> {
    Text(&'a str),
    Ref { digits: &'a str, n: Option<i64> },
}

/// 「图N」引用的**唯一扫描器**:改写(回放翻案)与提取(移动预检)都从这里走,
/// 匹配语义只此一份(cross-space-move M3:不许各写一套解析)。语义对齐前端
/// item-images.ts 的 `图(\d+)`:「图」后的连续 ASCII 数字串按数值(「图03」≡图3),
/// 断在任何非数字处(「图30」≠「图3」)。
fn scan_image_refs(text: &str, mut f: impl FnMut(RefSeg<'_>)) {
    let mut rest = text;
    while let Some(at) = rest.find('图') {
        f(RefSeg::Text(&rest[..at]));
        let tail = &rest[at + '图'.len_utf8()..];
        let digits_len = tail.find(|c: char| !c.is_ascii_digit()).unwrap_or(tail.len());
        let digits = &tail[..digits_len];
        f(RefSeg::Ref { digits, n: digits.parse::<i64>().ok() });
        rest = &tail[digits_len..];
    }
    f(RefSeg::Text(rest));
}

/// 正文「图N」引用改写:单遍扫描,按映射表把旧号一次换成新号(3→4 与 4→5 并存时绝
/// 不串改;命中改写成规范形)。没有一处命中返回 None。
fn rewrite_image_refs(text: &str, map: &HashMap<i64, i64>) -> Option<String> {
    let mut out = String::with_capacity(text.len());
    let mut changed = false;
    scan_image_refs(text, |seg| match seg {
        RefSeg::Text(t) => out.push_str(t),
        RefSeg::Ref { digits, n } => {
            out.push('图');
            match n.and_then(|n| map.get(&n)) {
                Some(new_seq) => {
                    out.push_str(&new_seq.to_string());
                    changed = true;
                }
                None => out.push_str(digits),
            }
        }
    });
    changed.then_some(out)
}

/// 正文里被「图N」引用的编号集合(同一扫描器的提取投影)。跨空间移动的悬空引用
/// 预检用它(cross-space-move §2.3② M3)。
pub(crate) fn referenced_image_seqs(text: &str) -> HashSet<i64> {
    let mut seqs = HashSet::new();
    scan_image_refs(text, |seg| {
        if let RefSeg::Ref { n: Some(n), .. } = seg {
            seqs.insert(n);
        }
    });
    seqs
}

// ---- 判定(全部查 oplog,全部带 entity 谓词) ---------------------------------------

/// op_id 已在本地日志时,核对是否**同一枚 op**(六字段逐一相等;payload 按 Value 语义
/// 比)。None = op_id 不在日志。「重复/已见」的一切判定都必须走完整比对而不是只看
/// op_id——同 op_id 不同内容/坐标(坏客户端、克隆库改写日志)若被当幂等吞掉,两端
/// 水位都齐、hello/want 永不再修,是静默分叉(codex 四轮)。engine 与 apply_remote_op
/// 共用此单一判定。
pub(crate) fn logged_op_matches(conn: &Connection, op: &RemoteOp) -> Result<Option<bool>, String> {
    let row: Option<(String, String, String, String, String, i64)> = conn
        .prepare_cached(
            "SELECT hlc, entity, entity_id, kind, payload, origin_seq FROM oplog WHERE op_id = ?1",
        )
        .and_then(|mut s| {
            s.query_row([&op.op_id], |r| {
                Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?))
            })
        })
        .optional()
        .map_err(|e| e.to_string())?;
    Ok(row.map(|(hlc, entity, entity_id, kind, payload, origin_seq)| {
        let logged_payload: Value = serde_json::from_str(&payload).expect("oplog payload 必须是合法 JSON");
        hlc == op.hlc
            && entity == op.entity
            && entity_id == op.entity_id
            && kind == op.kind
            && origin_seq == op.origin_seq
            && logged_payload == op.payload
    }))
}

/// 实体是否已有 tombstone(契约①的记忆——行已硬删,记忆在日志)。
fn has_tombstone(conn: &Connection, entity: &str, entity_id: &str) -> Result<bool, String> {
    let kind = if entity == "image" { "image_tombstone" } else { "tombstone" };
    conn.prepare_cached(
        "SELECT 1 FROM oplog WHERE entity = ?1 AND entity_id = ?2 AND kind = ?3 LIMIT 1",
    )
    .and_then(|mut s| s.query_row((entity, entity_id, kind), |_| Ok(())))
    .optional()
    .map(|o| o.is_some())
    .map_err(|e| e.to_string())
}

/// 字段级 LWW:当前 op(已入账)是不是该字段的最后一笔写。参赛者 = create(快照写下
/// 字段初值)+ 该字段的全部 set_field;HLC 全局唯一,「最新」= 自己是唯一 MAX。
/// ⚠ 0043 起列有两种出生 op,`create_in_board` 同样是参赛者(codex 二轮清单 `replay.rs:1491`);
/// 别的实体没有这个 kind,多认一个对它们是空操作。
/// ⚠ image(0041)**不走这里**:它的参赛者集合在 [`image_removed_winner_expr`] 那一份正式子里。
fn is_latest_field_write(
    conn: &Connection,
    entity: &str,
    entity_id: &str,
    field: &str,
    hlc: &str,
) -> Result<bool, String> {
    let max: Option<String> = conn
        .prepare_cached(
            "SELECT MAX(hlc) FROM oplog \
             WHERE entity = ?1 AND entity_id = ?2 \
               AND (kind IN ('create', 'create_in_board') \
                    OR (kind = 'set_field' AND json_extract(payload, '$.field') = ?3))",
        )
        .and_then(|mut s| s.query_row((entity, entity_id, field), |r| r.get(0)))
        .map_err(|e| e.to_string())?;
    Ok(max.as_deref() == Some(hlc))
}

fn row_exists(conn: &Connection, table: &str, id: &str) -> Result<bool, String> {
    conn.prepare_cached(&format!("SELECT 1 FROM {table} WHERE id = ?1"))
        .and_then(|mut s| s.query_row([id], |_| Ok(())))
        .optional()
        .map(|o| o.is_some())
        .map_err(|e| e.to_string())
}

// ---- payload 读取(形状不对 = 拒收整条 op,fail-fast) ------------------------------

/// item 同步字段白名单 + 值类型(与 oplog::read_item_field 一一对应)。SQLite 弱类型,
/// 这里先把 JSON 类型钉死,值域(枚举/格式/范围)再由表 CHECK 把关。
fn item_field_value(field: &str, v: &Value) -> Result<SqlValue, String> {
    match field {
        // NOT NULL 文本字段。done_at 是「只增不清」的完成时刻:虽存储可空(NULL=未完成过),
        // 但 set_field 协议值恒非空——放这里拒 null,从协议层守「永不清除」(别落进下面可空臂,
        // 否则一条 set_field{value:null} 就能清空它,还会让前端 dayLabel 显示「NaN月NaN日」)。
        "content" | "stage" | "done_at" => match v {
            Value::String(s) => Ok(SqlValue::Text(s.clone())),
            other => Err(format!("item 字段 {field} 期待字符串,收到:{other}")),
        },
        // color(0040):格式 `#RRGGBB` 已由 shape 层 validate_color_value 验过,这里只转类型
        // ——与 position/due_on 同款分工(shape 验值域、apply 转 SqlValue)。doc_at(0042)同理。
        "due_on" | "archived_at" | "sealed_at" | "position" | "color" | "doc_at" => match v {
            Value::String(s) => Ok(SqlValue::Text(s.clone())),
            Value::Null => Ok(SqlValue::Null),
            other => Err(format!("item 字段 {field} 期待字符串或 null,收到:{other}")),
        },
        "priority" => match v {
            Value::Number(n) => n
                .as_i64()
                .map(SqlValue::Integer)
                .ok_or_else(|| format!("item 字段 priority 期待整数,收到:{n}")),
            Value::Null => Ok(SqlValue::Null),
            other => Err(format!("item 字段 priority 期待整数或 null,收到:{other}")),
        },
        other => Err(format!("item set_field 不认识的字段:{other}")),
    }
}

/// topic 同步字段白名单 + 值类型(与 oplog::topic_set 一一对应)。title/updated_at/position
/// 恒字符串(position 是 frindex 排序键,永不清);color/kind 可空(NULL = 无色 / 无类型,
/// 允许清空,与 item 的 due_on/priority 同款)。
fn topic_field_value(field: &str, v: &Value) -> Result<SqlValue, String> {
    match field {
        "title" | "updated_at" | "position" => match v {
            Value::String(s) => Ok(SqlValue::Text(s.clone())),
            other => Err(format!("topic 字段 {field} 期待字符串,收到:{other}")),
        },
        "color" | "kind" => match v {
            Value::String(s) => Ok(SqlValue::Text(s.clone())),
            Value::Null => Ok(SqlValue::Null),
            other => Err(format!("topic 字段 {field} 期待字符串或 null,收到:{other}")),
        },
        other => Err(format!("topic set_field 不认识的字段:{other}")),
    }
}

/// board_column 同步字段白名单 + 值域(board-columns-plan §3:**只有 title | position**)。
///
/// ⭐ **这一份同时是 shape 层与 apply 层的判据**(与 topic 那对刻意不同:那边 position 的
/// frindex 校验只写在 shape 里、apply 靠它跑过)。理由 = 清单 14 —— 同一条规则的第二份
/// 描述就是漂移源;这里是新写的,没有历史包袱,就一次写对。
fn board_column_field_value(field: &str, v: &Value) -> Result<SqlValue, String> {
    match field {
        // 与 topic.title 逐字同口径:非 null 的字符串即可。
        // ⚠ **诚实边界:不限长** —— topic.title 今天也没有长度闸,在这儿单开一把尺就是
        // 仓里第二把「标题多长算合法」的尺。真要限,两处一起限,那是另一笔。
        "title" => match v {
            Value::String(s) => Ok(SqlValue::Text(s.clone())),
            other => Err(format!("board_column 字段 title 期待字符串,收到:{other}")),
        },
        // position 是 frindex 排序键(同 topics.position,0031),**永不清**(拒 null),
        // 且走**完整** `frindex::validate` —— 不是 items 那种「首字母 + 全字母数字」的松
        // 形态。plan §2.1a:DDL 只写 `TEXT NOT NULL` 不够,而 §2.2 那句 base62 CHECK
        // **只覆盖 items、不覆盖 board_column**;松形态会放行 "z"/"a00" 等非规范键,一旦
        // 成为最大键就让后续 `key_between(last, None)` 永久失败。
        "position" => match v {
            Value::String(s) => {
                crate::frindex::validate(s).map(|()| SqlValue::Text(s.clone()))
            }
            Value::Null => {
                Err("board_column 字段 position 不接受 null(排序键永不清)".into())
            }
            other => Err(format!("board_column position 期待 frindex 键字符串,收到:{other}")),
        },
        other => Err(format!("board_column set_field 不认识的字段:{other}")),
    }
}

/// board 同步字段白名单 + 值域(multiboard-plan §2.3)。shape 层与 apply 层共用这一份(清单 14)。
fn board_field_value(field: &str, v: &Value) -> Result<SqlValue, String> {
    match field {
        // title / position 与 board_column 逐字同口径(那边的长注即本处理由)。
        "title" | "position" => board_column_field_value(field, v),
        // 角色指针:null(= 最左非完成列 / 没有完成列)∨ 一个**任务列**的坐标。
        // ⛔ 灵感种子 `inbox` / `filed` 拒(codex 一轮 L1):它们不在任何看板上。
        // 只验形态,不验「指向的列在不在、在不在本看板」—— 悬空是合法终态(plan §3)。
        "landing_column_id" | "done_column_id" => match v {
            Value::Null => Ok(SqlValue::Null),
            Value::String(s) if !crate::board::is_system_seed_column(s) && is_column_coordinate(s) => {
                Ok(SqlValue::Text(s.clone()))
            }
            other => Err(format!("board 字段 {field} 期待 null 或任务列坐标,收到:{other}")),
        },
        other => Err(format!("board set_field 不认识的字段:{other}")),
    }
}

/// board set_field 的形态校验;分型口径同 [`validate_board_column_field_shape`]。
fn validate_board_field_shape(field: &str, v: &Value) -> Result<(), OpError> {
    match field {
        "title" | "position" | "landing_column_id" | "done_column_id" => {
            board_field_value(field, v).map(|_| ()).map_err(OpError::InvalidOp)
        }
        "created_at" | "tombstoned_at" => Err(OpError::InvalidOp(format!(
            "board 字段 {field} 是出生/墓碑字段,协议禁 set_field"
        ))),
        other => Err(OpError::UnsupportedVocab(format!("board set_field 不认识的字段:{other}"))),
    }
}

/// 一块看板的坐标:种子 `'tasks'` ∨ 26 位严格 ULID(用户建的看板)。纯形态。
pub(crate) fn is_board_coordinate(id: &str) -> bool {
    id == crate::board::SEED_BOARD || sync_proto::is_ulid(id)
}

/// board_column set_field 的形态校验;分型口径同 [`validate_item_field_shape`]:
/// 已知词汇但禁 set = InvalidOp,未知字段 = UnsupportedVocab(版本偏斜,挂起等升级)。
fn validate_board_column_field_shape(field: &str, v: &Value) -> Result<(), OpError> {
    match field {
        "title" | "position" => {
            board_column_field_value(field, v).map(|_| ()).map_err(OpError::InvalidOp)
        }
        // 出生字段 + 墓碑 marker:已知词汇,**协议禁 set_field**(plan §2.1a)。
        // 改 `kind` 会让该列上全部条目的耦合约束当场反转(有 position 的行忽然要求 NULL);
        // 改 `system` 能把灵感列降级成可删;`tombstoned_at` 由 tombstone 那种 kind 盖,
        // 从 set_field 这条路进来就等于绕开了 §2.3 ④ 那整套授权。
        "kind" | "system" | "created_at" | "tombstoned_at" | "board_id" => Err(OpError::InvalidOp(format!(
            "board_column 字段 {field} 是出生/墓碑字段,协议禁 set_field"
        ))),
        other => Err(OpError::UnsupportedVocab(format!(
            "board_column set_field 不认识的字段:{other}"
        ))),
    }
}

/// board_column 的 `set_field` / `tombstone` 的 entity_id 值域(**纯形态,不查库**)。
///
/// 两类合法坐标:**四个 task 种子的旧字面量**(schema-seeded implicit genesis,可改名 /
/// 可排序 / 可删)∨ **26 位严格 ULID**(用户建的列)。
///
/// ⛔ `inbox`/`filed` 一律拒(plan §7.1b):否则「不可改名、不可删」这条不变量就只剩命令层,
/// 而命令层有 §2.3 那三条已证实的旁路(远端 op 不过命令层 / boot 直接 INSERT…SELECT /
/// epoch 基线直写 staging oplog)。⚠ 存储层 ② 那只不带豁免的守护是第二道,两道都要。
///
/// 分型 = **InvalidOp**:任何合法版本都不会发这种 op —— 不是版本偏斜,不该走挂起自愈。
fn validate_board_column_entity_id(op: &RemoteOp) -> Result<(), String> {
    let id = op.entity_id.as_str();
    if crate::board::is_system_seed_column(id) {
        return Err(format!(
            "board_column {id} 是系统列(灵感两列),永不接受任何 op(不变量 2)"
        ));
    }
    if is_column_coordinate(id) {
        return Ok(());
    }
    Err(format!(
        "board_column op 的 entity_id 既不是内置任务列、也不是 26 位严格 ULID:{id}"
    ))
}

/// 线上「一个看板列的坐标」的**形态**判据(纯形态,不查库)——六个种子的旧字面量
/// (schema-seeded,plan §7.1a)∨ 26 位**严格** ULID(用户建的列)。
///
/// ⭐ **两处必须同源,故只此一份**(plan §4.1;清单 14):`board_column` op 的 entity_id
/// 与 `items.stage` 的值域用的是同一把尺。松尺(`clock::is_canonical_ulid`,首字符上限
/// 没收紧)放行的列 id 会被严尺在 stage 上拒掉 ⇒ 造出「列建得出来、卡却拖不进去」的死态。
/// ⛔ 别在任一侧另写一份 `sync_proto::is_ulid(...)`。
///
/// 两侧唯一的差别不在形态而在**所有权**:`inbox`/`filed` 是合法的 stage(灵感卡就住在
/// 那儿),却永不接受任何 board_column op(不变量 2)⇒ 那一格由
/// [`validate_board_column_entity_id`] 在调用本函数**之前**单独拒,不进这里。
fn is_column_coordinate(id: &str) -> bool {
    crate::board::is_seed_column(id) || is_new_column_id(id)
}

/// 一个**新建**列的 id 形态:**26 位严格 ULID**(`sync_proto::is_ulid` —— 26 字符 +
/// Crockford + 首字符 ≤ `'7'`),⛔ **不是**松尺 `clock::is_canonical_ulid`。
///
/// ⭐ **两个消费者共用这一份**(清单 14):`validate_op_shape` 的 `board_column/create`
/// 那一臂(收端),与 `board::create_column`(本地发端 —— 它必须先自己过一遍同一把尺,
/// 否则发出去的 op 会在**对端**被判 `InvalidOp`,而那已经是 per-origin 持久隔离了)。
/// ⛔ 别在任一侧另写一份 `sync_proto::is_ulid(...)`。
pub(crate) fn is_new_column_id(id: &str) -> bool {
    sync_proto::is_ulid(id)
}

/// item set_field 的**形态 + 内在值域**校验(shape 层,boot+live 共用)。值域(stage 枚举 /
/// priority 1..3 / due_on 规范日历日)**必须放共享层、不能只放 boot** ——否则 live 会在 LWW
/// 输家上走 LwwStale 跳过、不撞列 CHECK 而收下,boot-only 审计却拒 = 反向分歧(codex 二审 1.3)。
/// content/archived_at/sealed_at 无 DB 级值域 CHECK,仅类型;done_at 走 RFC3339 值域
/// (validate_done_at_value:0030 头注承诺「防 NaN月NaN日」)。错误分型(epoch-plan §4):
/// **词汇表外的字段名 = UnsupportedVocab**(将来版本可能新增同步字段,旧端挂起等升级);
/// created_at/born_stage 是已知词汇但**协议禁 set**(出生/史实不可改写)= InvalidOp。
fn validate_item_field_shape(field: &str, v: &Value) -> Result<(), OpError> {
    let inv = OpError::InvalidOp;
    match field {
        "position" => validate_position_shape(v).map_err(inv),
        "stage" => validate_stage_value(v).map_err(inv),
        "priority" => validate_priority_value(v).map_err(inv),
        "due_on" => validate_due_on_value(v).map_err(inv),
        "done_at" => validate_done_at_value(v).map_err(inv),
        "color" => validate_color_value(v).map_err(inv),
        "doc_at" => validate_doc_at_value(v).map_err(inv),
        "content" | "archived_at" | "sealed_at" => {
            item_field_value(field, v).map(|_| ()).map_err(inv)
        }
        "created_at" | "born_stage" | "born_device" => {
            Err(inv(format!("item 字段 {field} 是出生/史实字段,协议禁 set_field")))
        }
        other => Err(OpError::UnsupportedVocab(format!("item set_field 不认识的字段:{other}"))),
    }
}

/// topic set_field 的形态校验(shape 层,boot+live 共用);分型口径同
/// [`validate_item_field_shape`]:created_at 已知但禁 set = InvalidOp,未知字段 =
/// UnsupportedVocab。
fn validate_topic_field_shape(field: &str, v: &Value) -> Result<(), OpError> {
    let inv = OpError::InvalidOp;
    match field {
        "title" | "updated_at" | "color" => topic_field_value(field, v).map(|_| ()).map_err(inv),
        // position 是 frindex 排序键(0031),**永不清**:拒 null(与 items.position 允许
        // 灵感态 NULL 不同——topic 没有「灵感态」),且**走完整 frindex::validate**(不是
        // items 那种「首字母 + 全字母数字」的松形态——codex 审 #3:松形态会放行 "z"/"a00"
        // 等非规范键,一旦成为最大键就让后续 key_between(last,None) 永久失败)。shape 层
        // (boot/live 单一真相源)与 topic_field_value 的非空臂同口径,不出反向分歧。
        "position" => match v {
            Value::String(s) => crate::frindex::validate(s).map_err(inv),
            Value::Null => Err(inv("topic 字段 position 不接受 null(排序键永不清)".into())),
            other => Err(inv(format!("topic position 期待 frindex 键字符串,收到:{other}"))),
        },
        // kind 是标签类型自由文本(0031):null(清类型)或规范短字符串(见 validate_topic_kind_value)。
        "kind" => validate_topic_kind_value(v).map_err(inv),
        "created_at" => Err(inv("topic 字段 created_at 是出生字段,协议禁 set_field".into())),
        other => Err(OpError::UnsupportedVocab(format!("topic set_field 不认识的字段:{other}"))),
    }
}

/// 标签类型 kind 的**线上规范**(0031):null(清类型),或满足 `value == value.trim()`
/// ∧ 非空 ∧ 原始 UTF-8 ≤ 100 字节 ∧ **不含控制字符(含 NUL)**的字符串(短标签:人名/
/// 项目名一类)。三处共用单一函数(本地命令 notes::set_topic_kind 入口先 trim 再进来、
/// 远端回放/审计本分支)——replay 只验证、绝不静默修改远端 payload(带首尾空白的远端值 =
/// 非规范 → 拒)。**禁 NUL/控制字符**(codex 复审 #3):`quote(kind)` 在指纹里对内嵌 NUL
/// 会截断(quote("a\0b")=="'a'"),放行 NUL 会让不同 kind 指纹相同、收敛/压实自验漏判分叉;
/// 短类型标签本无控制字符的合法用途,收窄值域即让 quote(kind) 在此值域上单射。
pub(crate) const TOPIC_KIND_MAX_BYTES: usize = 100;
pub(crate) fn validate_topic_kind_value(v: &Value) -> Result<(), String> {
    match v {
        Value::Null => Ok(()),
        Value::String(s) => {
            if s != s.trim() {
                return Err(format!("topic kind 带首尾空白(非规范):{s:?}"));
            }
            if s.is_empty() {
                return Err("topic kind 不得为空串(清类型用 null)".into());
            }
            if s.len() > TOPIC_KIND_MAX_BYTES {
                return Err(format!(
                    "topic kind 超长({} 字节 > 上限 {TOPIC_KIND_MAX_BYTES})",
                    s.len()
                ));
            }
            if s.chars().any(|c| c.is_control()) {
                return Err(format!("topic kind 不得含控制字符(含 NUL):{s:?}"));
            }
            Ok(())
        }
        other => Err(format!("topic kind 期待字符串或 null,收到:{other}")),
    }
}

/// 空间名的**线上规范**(space-name-sync-plan §3.1,codex 二轮 M2 钉死):null(显式
/// 清名),或满足 `value == value.trim()` ∧ 非空 ∧ 原始 UTF-8 ≤ 200 字节的字符串。
/// **三处共用的单一函数**:本地发射(spaces::set_space_name,入口先 trim 再进来)、
/// 存量补发(heal_legacy_space_name)、远端回放/审计(本分支)——replay 只验证、
/// 绝不静默修改远端 payload(带首尾空白的远端值=非规范→拒,不存在「validator 按
/// trim 后判合法、物化却存原串」的含糊)。
pub(crate) const SPACE_NAME_MAX_BYTES: usize = 200;

/// 设备别名的字节上限(identity-plan §7 第 4 条:照空间名口径)。别名是人读的短标签
/// (「娟娟的手机」「书房台式机」),200 字节远超真实需要,闸只挡「拿寄存器当存储用」。
pub(crate) const DEVICE_ALIAS_MAX_BYTES: usize = 200;
pub(crate) fn validate_space_name_value(v: &Value) -> Result<(), String> {
    match v {
        Value::Null => Ok(()),
        Value::String(s) => {
            if s != s.trim() {
                return Err(format!("space name 带首尾空白(非规范):{s:?}"));
            }
            if s.is_empty() {
                return Err("space name 不得为空串(清名用 null)".into());
            }
            if s.len() > SPACE_NAME_MAX_BYTES {
                return Err(format!(
                    "space name 超长({} 字节 > 上限 {SPACE_NAME_MAX_BYTES})",
                    s.len()
                ));
            }
            Ok(())
        }
        other => Err(format!("space name 期待字符串或 null:{other}")),
    }
}

/// space set_field 的形态校验(shape 层,boot+live 共用):field 白名单唯 "name";
/// 未知字段 = UnsupportedVocab(将来版本可能扩 profile 字段,旧端挂起等升级)。
fn validate_space_field_shape(field: &str, v: &Value) -> Result<(), OpError> {
    match field {
        "name" => validate_space_name_value(v).map_err(OpError::InvalidOp),
        other => Err(OpError::UnsupportedVocab(format!("space set_field 不认识的字段:{other}"))),
    }
}

/// 设备别名的线上规范形(identity-plan §7 第 4 条:照 space 名的口径走)。
/// null = 显式清名(规范表示);与 [`validate_space_name_value`] 逐条同构,只是话术不同
/// ——两者刻意不合并成一个泛型:日后别名若要收紧(比如禁换行)不该顺手改到空间名上。
pub(crate) fn validate_device_alias_value(v: &Value) -> Result<(), String> {
    match v {
        Value::Null => Ok(()),
        Value::String(s) => {
            if s != s.trim() {
                return Err(format!("device alias 带首尾空白(非规范):{s:?}"));
            }
            if s.is_empty() {
                return Err("device alias 不得为空串(清名用 null)".into());
            }
            if s.len() > DEVICE_ALIAS_MAX_BYTES {
                return Err(format!(
                    "device alias 超长({} 字节 > 上限 {DEVICE_ALIAS_MAX_BYTES})",
                    s.len()
                ));
            }
            Ok(())
        }
        other => Err(format!("device alias 期待字符串或 null:{other}")),
    }
}

/// device set_field 的形态校验(shape 层,boot+live 共用);分型口径同 space:
/// 未知字段 = UnsupportedVocab(将来版本可能扩 device profile 字段,旧端挂起等升级)。
fn validate_device_field_shape(field: &str, v: &Value) -> Result<(), OpError> {
    match field {
        "alias" => validate_device_alias_value(v).map_err(OpError::InvalidOp),
        other => Err(OpError::UnsupportedVocab(format!("device set_field 不认识的字段:{other}"))),
    }
}

/// item create 里 born_device 的值域(0033):26 位规范 ULID ∪ **null**。
/// null 承载两类真实史实——pre-0033 的存量行(「未知不回填」,同 born_stage: null 的
/// 判例)与压实基线对它们的合成。尺只此一把:[`crate::clock::is_canonical_device_id`]。
fn validate_device_id_value(v: &Value) -> Result<(), String> {
    match v {
        Value::Null => Ok(()),
        Value::String(s) if crate::clock::is_canonical_device_id(s) => Ok(()),
        other => Err(format!("item born_device 期待 26 位规范 ULID 或 null:{other}")),
    }
}

/// born_stage 值域(create 专用):**与 stage 同一把尺** ∪ `null`。null 是 pre-0018
/// 「未知不回填」史实的协议承载(epoch-plan §2.3 收编)——压实基线以它出生,live 也合法;
/// born_stage 不可 set_field 的规则不变、`idea_stats` 只数已知出生行,无副作用面。
///
/// ⛔ 三臂之一(plan §4.1):它必须与 [`validate_stage_value`] **同源**——0036 之后
/// 「出生在哪一列」同样是列身份,漏了这一臂,一枚出生在自定义列的 create 照样进隔离。
fn validate_born_stage_value(v: &Value) -> Result<(), String> {
    match v {
        Value::Null => Ok(()),
        other => validate_stage_value(other)
            .map_err(|_| format!("item born_stage 期待列 id 或 null:{other}")),
    }
}

/// done_at 值域(0030):完成时刻由 `repo::now_iso()` 以 time crate 的 Rfc3339 **格式化**产出,
/// 这里用**对称的 Rfc3339 解析**校验——format→parse 往返保证绝不误拒任何合法写入值(否则 v2
/// 发的 done_at 会被别端自相拒收、把同步搞分叉),同时拒空串/垃圾/非法日期,兑现头注「防
/// NaN月NaN日」。done_at **只增不清**:协议值恒非空字符串——null 落 `other` 臂被拒,守「永不清除」。
/// **定宽** ISO 毫秒串 `YYYY-MM-DDTHH:MM:SS.sssZ`(恰 24 字节)的规范判据。
/// 两个消费者共用一份(identity-plan §4.6.1 的 comment `created_at`;
/// board-columns-plan §3 的 board_column `created_at`),`what` 只换话术。
///
/// 判据 = **parse → 用同一个具名 formatter 重新格式化 → 逐字相等**,而**不是**
/// `parse RFC3339 && ends_with('Z')`:后者挡不住小数秒宽度,而宽度不定会破坏
/// 「按时间展示」的语义顺序(TEXT 序里 `.` 0x2E < `Z` 0x5A,`...:00Z` 会排在真实更晚的
/// `...:00.1Z` 前面)。同一条判据顺带拒掉带 offset 的写法(`+08:00` 重格式化成 `Z` 形
/// 即不等)与超毫秒精度(`.123456Z` → `.123Z` 不等)。
///
/// 唯一的格式定义在 [`crate::repo::format_iso_millis`],产出与校验共用它。
/// ⚠ board_column 这一路要它的理由与 comment **不同**:列的读序由 `(position, id)` 定、
/// 与 `created_at` 无关。这里图的是「六个种子那份写死在迁移里的 canonical 字面量」与
/// 用户列的出生时刻**同一种形态** —— 否则 `board::audit_seed_columns` 那格逐字比对与
/// 用户列的值就活在两套规范里。
fn validate_iso_millis(what: &str, s: &str) -> Result<(), String> {
    let t = time::OffsetDateTime::parse(s, &time::format_description::well_known::Rfc3339)
        .map_err(|e| format!("{what} 非合法 RFC3339 时间戳({s:?}):{e}"))?;
    if crate::repo::format_iso_millis(t) != s {
        return Err(format!(
            "{what} 必须是定宽规范串 YYYY-MM-DDTHH:MM:SS.sssZ(恰 24 字节,UTC),收到:{s:?}"
        ));
    }
    Ok(())
}

fn validate_comment_created_at(s: &str) -> Result<(), String> {
    validate_iso_millis("comment created_at", s)
}

/// 测试转发:让 comment 的行为锚能验「本地产出的值过的是同一把尺」。
#[cfg(test)]
pub(crate) fn validate_comment_created_at_for_test(s: &str) -> Result<(), String> {
    validate_comment_created_at(s)
}

/// color 值域(0040 items.color):`#RRGGBB` 或 null(= 无色)。
///
/// ⭐ **shape 层就验格式、不只验类型** —— 同步来的是不可信输入,而这个值最终进 CSS
/// (backlog 休眠账 7 的实测:`background:` 简写吃 `url()`、发得出网络信标)。与命令层
/// `task::set_color` 引用**同一个** [`crate::notes::is_hex_color`](清单 14:只许有一个
/// 正式子)。⚠ 与 `topic_field_value` 对 color 只判「字符串或 null」**刻意不同**:那是既有洞
/// (休眠账 7,2026-09-07 拍板先不动 —— 给**既有**字段加入口校验要背混版的账:旧端已放行的
/// 脏值、新端拒 = per-origin 持久隔离);`items.color` 是新字段、零存量、旧端压根发不出
/// ⇒ 第一天堵上零代价。topic 那半仍在账上。
///
/// ⭐ **归 InvalidOp 的理由是「结构畸形」,不是照抄**(首版自检清单 15 点名要答这一格):
/// `#RRGGBB` 是**真闭集** —— 合法版本的唯一写入口是命令层,那儿只认这一种形 ⇒ 别的形只可能
/// 来自损坏/手搓/实现 bug。epoch-plan §4「值域非法更像损坏」的理由对它成立(同 priority /
/// due_on / position,不同于已被 §4.0 改判的 stage)。
///
/// ⛔ **刻意只验格式,不验「必须是调色板里那几个色」** —— 调色板(前端 `CARD_COLORS`)是
/// **有意扩展**的(日后可能加色改色)。把成员资格钉进 shape 层 = 把它变成「已知字段的新值域」,
/// 将来加一个色就让旧端把合法 op 判成 InvalidOp、持久隔离,正是 board-columns §4.0 那个
/// 最贵的坑。清单 15 的修法方向:值域有意扩展的字段第一天就按等待型设计。
/// 库里出现调色板外的合法 hex 无害:前端照样渲染得出,颜色本就不进任何逻辑。
fn validate_color_value(v: &Value) -> Result<(), String> {
    match v {
        Value::String(s) if crate::notes::is_hex_color(s) => Ok(()),
        Value::String(s) => Err(format!("color 期待 #RRGGBB(6 位十六进制),收到:{s:?}")),
        Value::Null => Ok(()),
        other => Err(format!("color 期待 #RRGGBB 字符串或 null,收到:{other}")),
    }
}

/// image set_field 的形态校验(shape 层,boot+live 共用;0041)。字段白名单只有 `removed_at`;
/// 分型口径同 item:**词汇表外的字段名 = UnsupportedVocab**(将来版本可能加,旧端挂起等升级),
/// 已知字段值域非法 = InvalidOp。
fn validate_image_field_shape(field: &str, v: &Value) -> Result<(), OpError> {
    match field {
        "removed_at" => validate_removed_at_value(v).map_err(OpError::InvalidOp),
        other => Err(OpError::UnsupportedVocab(format!("image set_field 不认识的字段:{other}"))),
    }
}

/// `removed_at` 值域:合法 RFC3339 字符串(已删,值 = 删除时刻)或 null(在用)。全新字段、
/// 零存量、旧端发不出 ⇒ 第一天就严是免费的(0040 color 同理)。
fn validate_removed_at_value(v: &Value) -> Result<(), String> {
    match v {
        Value::Null => Ok(()),
        Value::String(s) => {
            time::OffsetDateTime::parse(s, &time::format_description::well_known::Rfc3339)
                .map(|_| ())
                .map_err(|e| format!("removed_at 非合法 RFC3339 时间戳({s:?}):{e}"))
        }
        other => Err(format!("removed_at 期待 RFC3339 字符串或 null:{other}")),
    }
}

/// `doc_at` 值域(0042):合法 RFC3339(成为长文的时刻)或 null(普通随记)。全新字段、零存量、
/// 旧端发不出 ⇒ 第一天就严是免费的(同 0040 color / 0041 removed_at)。归 InvalidOp 的理由是
/// 结构畸形:合法版本的唯一写入口是命令层 `notes::set_doc`,那儿只写 now 或 NULL。
fn validate_doc_at_value(v: &Value) -> Result<(), String> {
    match v {
        Value::Null => Ok(()),
        Value::String(s) => {
            time::OffsetDateTime::parse(s, &time::format_description::well_known::Rfc3339)
                .map(|_| ())
                .map_err(|e| format!("doc_at 非合法 RFC3339 时间戳({s:?}):{e}"))
        }
        other => Err(format!("doc_at 期待 RFC3339 字符串或 null:{other}")),
    }
}

fn validate_done_at_value(v: &Value) -> Result<(), String> {
    match v {
        Value::String(s) => {
            time::OffsetDateTime::parse(s, &time::format_description::well_known::Rfc3339)
                .map(|_| ())
                .map_err(|e| format!("done_at 非合法 RFC3339 时间戳({s:?}):{e}"))
        }
        other => Err(format!("done_at 期待 RFC3339 字符串(只增不清,不接受 null):{other}")),
    }
}

/// stage 值域(plan §4.1 的判定顺序,boot+live 共用)。
///
/// **0036 起 stage 不再是六值枚举,而是指向 `board_column` 一行的身份** ⇒ 0021 那条
/// `CHECK (stage IN (六值))` 已随整表重建消失,「live 回放撞枚举 CHECK」那一格改由
/// [`require_stage_column`] 的 `DependencyMissing` 前置承接。判定恰四格(对 JSON `Value`
/// 穷尽,codex 四轮):
///
/// | 值 | 判 | 为什么 |
/// |---|---|---|
/// | 非字符串 | `InvalidOp` | 类型损坏,⛔ 不许伪装成版本偏斜去走挂起自愈 |
/// | 六个种子的旧字面量 | `Ok` | schema-seeded,每台库里恒有行 |
/// | 26 位严格 ULID | `Ok` | 「这列在不在」是**状态**,交给 apply 层判 |
/// | 其余 | `InvalidOp` | 既不是种子也不是 ULID = 损坏 |
///
/// ⚠ **「语法合法但永远不存在的 ULID」会被放行**,这是 `DependencyMissing` 的定义边界、
/// 不可避免:shape 层不许查库,而形态合法的 ULID 可能是「对端刚建、create 未到」或
/// 「create 与 tombstone 乱序」——⛔ 这两种不能误杀。恶意伪造的那种由 pending 上界限
/// **资源**(§4.2 的残留 M:封得住资源、封不住时间),⛔ 不靠 shape 假装能识别它。
///
/// ⛔ **只降 `stage`/`born_stage` 这两个字段**(§4 定的边界):`priority`/`due_on`/
/// `position` 的值域非法仍是 `InvalidOp`——那三个不是「有意扩展的身份」,合法版本
/// 确实不该发出界的值。
fn validate_stage_value(v: &Value) -> Result<(), String> {
    match v {
        Value::String(s) if is_column_coordinate(s) => Ok(()),
        other => Err(format!("item stage 既不是内置列、也不是 26 位严格 ULID:{other}")),
    }
}

/// priority 值域(null 或 1/2/3;mirror 0021 列 CHECK)。
fn validate_priority_value(v: &Value) -> Result<(), String> {
    match v {
        Value::Null => Ok(()),
        Value::Number(n) if matches!(n.as_i64(), Some(1..=3)) => Ok(()),
        other => Err(format!("item priority 期待 1/2/3 或 null:{other}")),
    }
}

/// due_on 值域(null 或规范日历日 YYYY-MM-DD;mirror 0021 列 CHECK 的 date(x)=x)。
fn validate_due_on_value(v: &Value) -> Result<(), String> {
    match v {
        Value::Null => Ok(()),
        Value::String(s) if is_canonical_date(s) => Ok(()),
        other => Err(format!("item due_on 期待规范日历日 YYYY-MM-DD 或 null:{other}")),
    }
}

/// 严格 YYYY-MM-DD 真实公历日(至少与 SQLite `date(x)=x` 同严;更严只让 boot/live 一致地
/// 多拒、不生分歧)。诚实生产值都是命令层产的规范日,不会误伤。
pub(crate) fn is_canonical_date(s: &str) -> bool {
    let b = s.as_bytes();
    if b.len() != 10 || b[4] != b'-' || b[7] != b'-' {
        return false;
    }
    if b.iter().enumerate().any(|(i, &c)| i != 4 && i != 7 && !c.is_ascii_digit()) {
        return false;
    }
    let (Ok(year), Ok(month), Ok(day)) =
        (s[0..4].parse::<i32>(), s[5..7].parse::<u32>(), s[8..10].parse::<u32>())
    else {
        return false;
    };
    if !(1..=12).contains(&month) || day < 1 {
        return false;
    }
    let leap = year % 4 == 0 && (year % 100 != 0 || year % 400 == 0);
    let dim = match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 => {
            if leap {
                29
            } else {
                28
            }
        }
        _ => 0,
    };
    day <= dim
}

/// position 值形态(create + set_field 共用):null / 合法 frindex 键字符串。
/// **严格纪元(epoch-plan §3.1)**:0021 前的 legacy int 容忍已删——纪元压实把存量
/// int position op 消灭(基线 create 带现值 frindex 键),live 与 boot 同拒。字符串
/// 须镜像 0022 的 position **单列** CHECK:非空、首字符 ASCII 字母、全字符 ASCII
/// 字母数字。int / float / 负数 / bool / object / array 一律拒。
fn validate_position_shape(v: &Value) -> Result<(), String> {
    match v {
        Value::Null => Ok(()),
        Value::String(s) => {
            if !s.is_empty()
                && s.as_bytes()[0].is_ascii_alphabetic()
                && s.bytes().all(|b| b.is_ascii_alphanumeric())
            {
                Ok(())
            } else {
                Err(format!("item position 字符串不符 frindex 键形态(首字母 + 全字母数字):{s}"))
            }
        }
        other => Err(format!("item position 期待合法 frindex 键或 null(严格纪元):{other}")),
    }
}

/// 纯 op-shape 校验(bedrock-fix §9 核心):无状态依赖的结构不变量,live
/// `apply_remote_op` 与 boot 引导审计 `audit_op_shapes` **单一真相源**——闭合
/// 「引导审计口径比 replay 松→坏快照过审→诚实设备回放 Err→origin 永久挂起+静默分叉」。
/// **严格纪元(epoch-plan §3.1)**:此前刻意容忍的 3 处 legacy 形态(int position /
/// link_remove 缺 observed / image_add 缺 sha256)已删——纪元压实把存量松形态消灭,
/// 账本里不再存在任何合法的松形态,boot 与 live 无例外同口径。
/// **`born_stage: null` 是协议正式词汇**(epoch-plan §2.3):pre-0018 行的出生态是
/// 「未知不回填」的史实,压实基线以 null 承载;op 无 provenance,live 也合法。
/// 错误分型(§4):未知 entity/kind/field = UnsupportedVocab(版本偏斜),其余 InvalidOp。
pub(crate) fn validate_op_shape(op: &RemoteOp) -> Result<(), OpError> {
    let p = &op.payload;
    let inv = OpError::InvalidOp;
    match (op.entity.as_str(), op.kind.as_str()) {
        ("item", "create") => {
            str_field(p, "content").map_err(inv)?;
            str_field(p, "created_at").map_err(inv)?;
            // create payload 的硬列值域也要审(codex 二审 1.1):终态 ≠ create payload 时
            // (后续 set_field 覆盖),boot bulk-INSERT 终态合法过审,而 live 在 create 当场
            // 用非法初值插表撞 CHECK Err——非对称。故 create 与 set_field 同一套值域。
            validate_stage_value(p.get("stage").ok_or_else(|| inv("item create 缺 stage".into()))?)
                .map_err(inv)?;
            validate_born_stage_value(
                p.get("born_stage").ok_or_else(|| inv("item create 缺 born_stage".into()))?,
            )
            .map_err(inv)?;
            if let Some(v) = p.get("due_on") {
                validate_due_on_value(v).map_err(inv)?;
            }
            if let Some(v) = p.get("priority") {
                validate_priority_value(v).map_err(inv)?;
            }
            if let Some(pos) = p.get("position") {
                validate_position_shape(pos).map_err(inv)?;
            }
            // born_device(0033):**刻意不要求键在**——与上面 born_stage 的「必带」不同。
            // born_stage 诞生于 0018(早于同步存在),账本里不可能有缺它的 create op;
            // born_device 诞生于 0033,而 pre-0033 老端发的 create op 是**不可改写的史实**,
            // 永远长不出这个键。要求它必带 = 老端每条 create 都判 InvalidOp = 把那台设备的
            // op 流**持久隔离**(engine 的「毒 op」臂),而这不是版本偏斜能自愈的——升级
            // 也不会重写历史 op。故:缺键 = null = 未知,与压实基线承载 pre-0033 史实同款。
            if let Some(v) = p.get("born_device") {
                validate_device_id_value(v).map_err(inv)?;
            }
        }
        ("item", "set_field") => {
            let field = str_field(p, "field").map_err(inv)?;
            validate_item_field_shape(&field, field_value(p).map_err(inv)?)?;
        }
        ("topic", "create") => {
            str_field(p, "title").map_err(inv)?;
            str_field(p, "created_at").map_err(inv)?;
        }
        ("topic", "set_field") => {
            let field = str_field(p, "field").map_err(inv)?;
            validate_topic_field_shape(&field, field_value(p).map_err(inv)?)?;
        }
        ("item", "tombstone") | ("topic", "tombstone") => {}
        ("board_column", "create") => {
            // **用户建的列恒是 ULID**:六个种子一枚 create 都不发(plan §7.1a),故这道闸
            // 顺带把「seed id 的 create」整个挡在门外 —— §7.1b 那张表点名的
            // `audit_create_multiplicity` 禁令由它承重(六个旧字面量都不是 26 位 ULID),
            // ⛔ 别再去那儿写第二份(清单 14);boot 的 `audit_op_shapes` 全量扫描是第二道。
            //
            // ⛔ 用 `sync_proto::is_ulid`(**严**:26 字符 + Crockford + 首字符 ≤ '7'),
            // 不是 `clock::is_canonical_ulid`(**松**:首字符上限没收紧)。理由不是洁癖 ——
            // plan §4.1 给 `stage` 值域钉死的就是这把严尺,两处**必须同源**:松尺放行的
            // 列 id 会被严尺在 stage 上拒掉 ⇒ 造出「列建得出来、卡却拖不进去」的死态。
            if !is_new_column_id(&op.entity_id) {
                return Err(inv(format!(
                    "board_column create 的 entity_id 必须是 26 位严格 ULID(六个种子不发 create),收到:{}",
                    op.entity_id
                )));
            }
            // **恰五键**(照 comment 的判例):board_column 是新 entity,只有 v37+ 发得出,
            // 不存在「老端缺键」的兼容面,故可以严。代价同 identity-plan §4.12 第 1 条:
            // 日后连非语义元数据也不能直接追加,扩展必须走新 kind / 新 entity。
            let obj = p
                .as_object()
                .ok_or_else(|| inv("board_column create 的 payload 必须是对象".into()))?;
            const KEYS: [&str; 5] = ["title", "kind", "system", "position", "created_at"];
            if obj.len() != KEYS.len() || !KEYS.iter().all(|k| obj.contains_key(*k)) {
                return Err(inv(format!(
                    "board_column create 的 payload 必须恰含 {KEYS:?},收到:{:?}",
                    obj.keys().collect::<Vec<_>>()
                )));
            }
            board_column_field_value("title", p.get("title").expect("上一句已核键在")).map_err(inv)?;
            // ⭐ `kind` 恒 'task'、`system` 恒 false —— 这不是随手收紧,是**推导**:
            // 六个种子都不发 create ⇒ create 的 entity_id 恒非保留 id ⇒ `system` 恒 0
            // ⇒ 表级 `CHECK (system = 1 OR kind = 'task')` 逼出 `kind = 'task'`。
            // ⇒ 比 plan §2.3-2 那条「拦非保留 id 却 system=1」**更强**,且不留任何
            //   「shape 放行、apply 撞表 CHECK 归 InvalidOp」的反向分歧。
            // ⚠ 两个键**仍留在 payload 里**(照 §3 那张表):payload 形状是协议,今天砍掉
            //   将来要加就是一次协议变更;而将来若真有「system=1 的不可删 task 列」,它也是
            //   schema-seeded 的(同今天的 inbox/filed),照样不走 create。
            match p.get("kind") {
                Some(Value::String(s)) if s == "task" => {}
                other => {
                    return Err(inv(format!(
                        "board_column create 的 kind 只能是 'task'(用户建不出灵感列),收到:{other:?}"
                    )))
                }
            }
            match p.get("system") {
                Some(Value::Bool(false)) => {}
                other => {
                    return Err(inv(format!(
                        "board_column create 的 system 只能是 false(系统列由 schema 提供),收到:{other:?}"
                    )))
                }
            }
            board_column_field_value("position", p.get("position").expect("上一句已核键在"))
                .map_err(inv)?;
            validate_iso_millis("board_column created_at", &str_field(p, "created_at").map_err(inv)?)
                .map_err(inv)?;
        }
        ("board_column", "set_field") => {
            validate_board_column_entity_id(op).map_err(inv)?;
            let field = str_field(p, "field").map_err(inv)?;
            validate_board_column_field_shape(&field, field_value(p).map_err(inv)?)?;
        }
        ("board_column", "tombstone") => {
            validate_board_column_entity_id(op).map_err(inv)?;
            // 恰零键(同 comment tombstone);`tombstoned_at` 取的是 **op.hlc 原文**,
            // 不在 payload 里 —— ⛔ 别让它进 payload:那样同一枚墓碑就有了两个真相源。
            if !p.as_object().is_some_and(|o| o.is_empty()) {
                return Err(inv(format!(
                    "board_column tombstone 的 payload 必须是空对象,收到:{p}"
                )));
            }
        }
        ("board_column", "create_in_board") => {
            // 与五键 create 同一套校验,外加 board_id(multiboard-plan §2.3)。
            // ⛔ board_id 必须是严格 ULID、⛔ 不许 'tasks':种子看板上的列只有一种合法编码
            // (五键 create),两种编码并存会让 boot 的出生值背书与压实合成各说各话。
            if !is_new_column_id(&op.entity_id) {
                return Err(inv(format!(
                    "board_column create_in_board 的 entity_id 必须是 26 位严格 ULID,收到:{}",
                    op.entity_id
                )));
            }
            let obj = p
                .as_object()
                .ok_or_else(|| inv("board_column create_in_board 的 payload 必须是对象".into()))?;
            const KEYS: [&str; 6] = ["title", "kind", "system", "position", "created_at", "board_id"];
            if obj.len() != KEYS.len() || !KEYS.iter().all(|k| obj.contains_key(*k)) {
                return Err(inv(format!(
                    "board_column create_in_board 的 payload 必须恰含 {KEYS:?},收到:{:?}",
                    obj.keys().collect::<Vec<_>>()
                )));
            }
            board_column_field_value("title", p.get("title").expect("上一句已核键在")).map_err(inv)?;
            if p.get("kind") != Some(&Value::String("task".into())) {
                return Err(inv(format!(
                    "board_column create_in_board 的 kind 只能是 'task',收到:{:?}",
                    p.get("kind")
                )));
            }
            if p.get("system") != Some(&Value::Bool(false)) {
                return Err(inv(format!(
                    "board_column create_in_board 的 system 只能是 false,收到:{:?}",
                    p.get("system")
                )));
            }
            board_column_field_value("position", p.get("position").expect("上一句已核键在"))
                .map_err(inv)?;
            validate_iso_millis(
                "board_column created_at",
                &str_field(p, "created_at").map_err(inv)?,
            )
            .map_err(inv)?;
            match p.get("board_id") {
                Some(Value::String(b)) if sync_proto::is_ulid(b) => {}
                other => {
                    return Err(inv(format!(
                        "board_column create_in_board 的 board_id 必须是 26 位严格 ULID(种子看板的列走五键 create),收到:{other:?}"
                    )))
                }
            }
        }
        ("board", "create") => {
            if !sync_proto::is_ulid(&op.entity_id) {
                return Err(inv(format!(
                    "board create 的 entity_id 必须是 26 位严格 ULID(种子看板不发 create),收到:{}",
                    op.entity_id
                )));
            }
            let obj = p.as_object().ok_or_else(|| inv("board create 的 payload 必须是对象".into()))?;
            const KEYS: [&str; 3] = ["title", "position", "created_at"];
            if obj.len() != KEYS.len() || !KEYS.iter().all(|k| obj.contains_key(*k)) {
                return Err(inv(format!(
                    "board create 的 payload 必须恰含 {KEYS:?},收到:{:?}",
                    obj.keys().collect::<Vec<_>>()
                )));
            }
            board_field_value("title", p.get("title").expect("上一句已核键在")).map_err(inv)?;
            board_field_value("position", p.get("position").expect("上一句已核键在")).map_err(inv)?;
            validate_iso_millis("board created_at", &str_field(p, "created_at").map_err(inv)?)
                .map_err(inv)?;
        }
        ("board", "set_field") => {
            if !is_board_coordinate(&op.entity_id) {
                return Err(inv(format!(
                    "board op 的 entity_id 既不是种子看板、也不是 26 位严格 ULID:{}",
                    op.entity_id
                )));
            }
            let field = str_field(p, "field").map_err(inv)?;
            validate_board_field_shape(&field, field_value(p).map_err(inv)?)?;
        }
        ("board", "tombstone") => {
            // 种子看板永不可删(plan §1 不变量 5);存储层 0043 那只不带豁免的触发器是第二道。
            if !sync_proto::is_ulid(&op.entity_id) {
                return Err(inv(format!(
                    "board tombstone 的 entity_id 必须是 26 位严格 ULID(种子看板不可删),收到:{}",
                    op.entity_id
                )));
            }
            if !p.as_object().is_some_and(|o| o.is_empty()) {
                return Err(inv(format!("board tombstone 的 payload 必须是空对象,收到:{p}")));
            }
        }
        ("link", "link_add") | ("link", "link_remove") => {
            let item_id = str_field(p, "item_id").map_err(inv)?;
            let topic_id = str_field(p, "topic_id").map_err(inv)?;
            if op.entity_id != format!("{item_id}:{topic_id}") {
                return Err(inv(format!(
                    "link op 的 entity_id 与 payload 不一致:{} vs {item_id}:{topic_id}",
                    op.entity_id
                )));
            }
            if op.kind == "link_remove" {
                // observed 必带且为字符串数组(严格纪元):缺键的遗留形态已被压实消灭。
                match p.get("observed") {
                    Some(Value::Array(a)) if a.iter().all(Value::is_string) => {}
                    other => {
                        return Err(inv(format!(
                            "link_remove 的 observed 必带且为字符串数组(严格纪元),收到:{other:?}"
                        )))
                    }
                }
            }
        }
        ("image", "image_add") => {
            str_field(p, "item_id").map_err(inv)?;
            let seq = int_field(p, "seq").map_err(inv)?;
            if !(1..=crate::images::MAX_IMAGE_SEQ).contains(&seq) {
                return Err(inv(format!(
                    "image_add 的 seq 越界(1..={}):{seq}",
                    crate::images::MAX_IMAGE_SEQ
                )));
            }
            let mime = str_field(p, "mime").map_err(inv)?;
            if !matches!(mime.as_str(), "image/png" | "image/jpeg" | "image/webp" | "image/gif") {
                return Err(inv(format!("image_add 的 mime 不在白名单:{mime}")));
            }
            let bytes = int_field(p, "bytes").map_err(inv)?;
            if !(1..=crate::images::MAX_IMAGE_BYTES as i64).contains(&bytes) {
                return Err(inv(format!("image_add 的 bytes 越界:{bytes}")));
            }
            // sha256 必带且 64-hex(严格纪元):0024 起发射恒带,无 hash 的遗留 op
            // 已被压实消灭(压实对现存字节现算 sha)。
            match p.get("sha256") {
                Some(Value::String(s))
                    if s.len() == 64
                        && s.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f')) => {}
                other => {
                    return Err(inv(format!(
                        "image_add 的 sha256 必带且为 64 位小写 hex(严格纪元),收到:{other:?}"
                    )))
                }
            }
        }
        ("image", "image_tombstone") => {
            str_field(p, "item_id").map_err(inv)?;
        }
        ("image", "set_field") => {
            // 0041 软删标记(image-trash-plan §3.2):payload **恰两键** `{field, value}` —— 全新
            // kind、零存量,第一天就严(照 comment 的恰 N 键形;image 既有两臂不验键集)。
            if !p.as_object().is_some_and(|o| {
                o.len() == 2 && o.contains_key("field") && o.contains_key("value")
            }) {
                return Err(inv(format!("image set_field 的 payload 必须恰为 {{field, value}},收到:{p}")));
            }
            let field = str_field(p, "field").map_err(inv)?;
            validate_image_field_shape(&field, field_value(p).map_err(inv)?)?;
        }
        ("space", "set_field") => {
            // 单例寄存器:entity_id 恒为字面量 'profile'(space-name-sync-plan §3.1)。
            // 已知词汇下的坐标非法 = InvalidOp(不是版本偏斜——任何合法版本都不会发)。
            if op.entity_id != "profile" {
                return Err(inv(format!(
                    "space op 的 entity_id 必须是 'profile'(单例寄存器),收到:{}",
                    op.entity_id
                )));
            }
            let field = str_field(p, "field").map_err(inv)?;
            validate_space_field_shape(&field, field_value(p).map_err(inv)?)?;
        }
        ("device", "set_field") => {
            // 多实例寄存器(identity-plan §2.1):entity_id = 被命名设备的 device_id,必须
            // 是规范形(同 Hlc::parse 收紧 device 后缀的理由:别让畸形身份从松的那处进来)。
            // ⚠ 这道闸挡的是**非规范 id 白得一行**(1 字节的 / 超长的 / 带小写的),**不是
            // 行数**——一个已认证设备照样能发 N 条 device op、每条一个不同的合法 ULID,条条
            // 合法。`device_profile` 的行数**没有协议上界**,与 items/topics 同级(codex 301
            // 实现审 M3 证伪了此处原写的「记录数天然有界于账户设备数」)。
            // 已知词汇下的坐标非法 = InvalidOp,不是版本偏斜。
            if !crate::clock::is_canonical_device_id(&op.entity_id) {
                return Err(inv(format!(
                    "device op 的 entity_id 必须是 26 位规范 ULID(设备身份),收到:{}",
                    op.entity_id
                )));
            }
            let field = str_field(p, "field").map_err(inv)?;
            validate_device_field_shape(&field, field_value(p).map_err(inv)?)?;
        }
        ("comment", "create") => {
            // 值域逐键写死(identity-plan §4.6.1,设计审二轮 M3:原先只说「正文 200 KB +
            // 四键约 100 B」,而那个「约 100 B」没有依据——宿主缺失那条路根本不落表,FK
            // 替不了 item_id 限长)。补齐后单条 create 的 CBOR ≈ 205 KiB < 256 KiB 批帧预算。
            if !crate::clock::is_canonical_ulid(&op.entity_id) {
                return Err(inv(format!(
                    "comment op 的 entity_id 必须是 26 位规范 ULID,收到:{}",
                    op.entity_id
                )));
            }
            // **恰四键**:comment 是新 entity(只有 v35+ 发得出),不存在「老端缺键」的
            // 兼容面,故可以严。代价已记 §4.12 第 1 条:日后连非语义元数据也不能直接追加,
            // 扩展必须走新 kind / 新 entity。
            let obj = p.as_object().ok_or_else(|| inv("comment create 的 payload 必须是对象".into()))?;
            const KEYS: [&str; 4] = ["item_id", "content", "created_at", "born_device"];
            if obj.len() != KEYS.len() || !KEYS.iter().all(|k| obj.contains_key(*k)) {
                return Err(inv(format!(
                    "comment create 的 payload 必须恰含 {KEYS:?},收到:{:?}",
                    obj.keys().collect::<Vec<_>>()
                )));
            }
            let item_id = str_field(p, "item_id").map_err(inv)?;
            if !crate::clock::is_canonical_ulid(&item_id) {
                return Err(inv(format!(
                    "comment create 的 item_id 必须是 26 位规范 ULID,收到:{item_id}"
                )));
            }
            crate::repo::ensure_content_fits(&str_field(p, "content").map_err(inv)?).map_err(inv)?;
            validate_comment_created_at(&str_field(p, "created_at").map_err(inv)?).map_err(inv)?;
            match p.get("born_device") {
                Some(Value::Null) => {}
                Some(Value::String(s)) if crate::clock::is_canonical_ulid(s) => {}
                other => {
                    return Err(inv(format!(
                        "comment create 的 born_device 必须是 26 位规范 ULID 或 null(作者未知),收到:{other:?}"
                    )))
                }
            }
        }
        ("comment", "tombstone") => {
            if !crate::clock::is_canonical_ulid(&op.entity_id) {
                return Err(inv(format!(
                    "comment op 的 entity_id 必须是 26 位规范 ULID,收到:{}",
                    op.entity_id
                )));
            }
            // 恰零键(照 item/topic tombstone 的 payload,只是这里显式钉死)。
            if !p.as_object().is_some_and(|o| o.is_empty()) {
                return Err(inv(format!("comment tombstone 的 payload 必须是空对象,收到:{p}")));
            }
        }
        _ => {
            // 词汇表外 = 版本偏斜(对端较新):挂起等升级,不隔离(epoch-plan §4)。
            // 注:space 的 create/tombstone 也落到这里(寄存器无此词汇)——分不清
            // 「坏实现」与「更新的协议」,按 fail-safe 的挂起处置;存储层 0028 CHECK
            // 同拒,双保险。
            return Err(OpError::UnsupportedVocab(format!(
                "未知 op entity/kind:{}/{}",
                op.entity, op.kind
            )));
        }
    }
    Ok(())
}

fn field_value(p: &Value) -> Result<&Value, String> {
    p.get("value").ok_or_else(|| "payload 缺 value 键".to_string())
}

fn str_field(p: &Value, key: &str) -> Result<String, String> {
    match p.get(key) {
        Some(Value::String(s)) => Ok(s.clone()),
        other => Err(format!("payload 的 {key} 期待字符串,收到:{other:?}")),
    }
}

fn opt_str_field(p: &Value, key: &str) -> Result<Option<String>, String> {
    match p.get(key) {
        Some(Value::String(s)) => Ok(Some(s.clone())),
        Some(Value::Null) | None => Ok(None),
        other => Err(format!("payload 的 {key} 期待字符串或 null,收到:{other:?}")),
    }
}

fn opt_int_field(p: &Value, key: &str) -> Result<Option<i64>, String> {
    match p.get(key) {
        Some(Value::Number(n)) => n
            .as_i64()
            .map(Some)
            .ok_or_else(|| format!("payload 的 {key} 期待整数,收到:{n}")),
        Some(Value::Null) | None => Ok(None),
        other => Err(format!("payload 的 {key} 期待整数或 null,收到:{other:?}")),
    }
}

fn int_field(p: &Value, key: &str) -> Result<i64, String> {
    match p.get(key) {
        Some(Value::Number(n)) => n
            .as_i64()
            .ok_or_else(|| format!("payload 的 {key} 期待整数,收到:{n}")),
        other => Err(format!("payload 的 {key} 期待整数,收到:{other:?}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{db, images, notes, oplog, repo, task};
    use serde_json::json;
    use std::sync::atomic::{AtomicU32, Ordering};
    use ulid::Ulid;

    static COUNTER: AtomicU32 = AtomicU32::new(0);

    fn fresh() -> (Connection, Clock) {
        let n = COUNTER.fetch_add(1, Ordering::SeqCst);
        let path = crate::test_temp::dir()
            .join(format!("ys-nb-replay-{}-{}.sqlite3", std::process::id(), n));
        let _ = std::fs::remove_file(&path);
        let conn = db::open(&path).expect("open migrated db");
        let clock = Clock::load(&conn).expect("load clock");
        (conn, clock)
    }

    /// 一个库的全部 op,按 HLC 升序(= 回放喂入序)。
    fn all_ops(conn: &Connection) -> Vec<RemoteOp> {
        let mut stmt = conn
            .prepare(
                "SELECT op_id, hlc, entity, entity_id, kind, payload, origin_seq \
                 FROM oplog ORDER BY hlc",
            )
            .unwrap();
        let rows = stmt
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
            .unwrap();
        rows.collect::<rusqlite::Result<_>>().unwrap()
    }

    /// per-origin origin_seq 连续 1..max 无洞(0024 不变量;镜像收敛后两端都得成立)。
    fn assert_per_origin_seq_contiguous(conn: &Connection) {
        let holes: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM (SELECT COUNT(*) AS c, MIN(origin_seq) AS mn, \
                 MAX(origin_seq) AS mx FROM oplog GROUP BY origin) WHERE mn != 1 OR mx != c",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(holes, 0, "每个 origin 的 origin_seq 必须连续 1..max 无洞");
    }

    fn feed_all(conn: &mut Connection, clock: &mut Clock, ops: &[RemoteOp]) {
        for op in ops {
            apply_remote_op(conn, clock, op).expect("apply remote op");
        }
    }

    /// 手工「远端」时间戳:异设备号 + 指定墙钟。低位用 1970 纪元附近,高位用 2100 年。
    fn remote_hlc(wall_ms: u64, counter: u32) -> String {
        Hlc { wall_ms, counter, device_id: "RMTDEV0000000000000000000X".into() }.encode()
    }
    const FUTURE_MS: u64 = 4_102_444_800_000; // 2100-01-01,恒高于测试期的本地墙钟。

    /// 合成 image_add 的占位 sha256(op 通道上的 add 必带,形态合法即可;真字节比对
    /// 发生在 apply_image_bytes)。
    const TEST_SHA: &str = "0000000000000000000000000000000000000000000000000000000000000000";

    /// 合成 op 的 origin_seq 取号:进程内全局递增。只需满足库内 (origin, origin_seq)
    /// 唯一(UNIQUE 兜底);连续性是 P2-c 引擎的喂入契约、非 replay 层职责,测试合成
    /// op 不伪造它。
    static SYNTH_SEQ: std::sync::atomic::AtomicI64 = std::sync::atomic::AtomicI64::new(1);

    fn mk(hlc: &str, entity: &str, entity_id: &str, kind: &str, payload: Value) -> RemoteOp {
        RemoteOp {
            op_id: Ulid::new().to_string(),
            hlc: hlc.to_string(),
            entity: entity.into(),
            entity_id: entity_id.into(),
            kind: kind.into(),
            payload,
            origin_seq: SYNTH_SEQ.fetch_add(1, Ordering::SeqCst),
        }
    }

    fn oplog_rows(conn: &Connection) -> i64 {
        conn.query_row("SELECT COUNT(*) FROM oplog", [], |r| r.get(0)).unwrap()
    }

    // ---- space profile 单例寄存器(0028,space-name-sync-plan §3.3) ----

    fn profile_row(conn: &Connection) -> Option<Option<String>> {
        conn.query_row("SELECT name FROM space_profile WHERE key = 'profile'", [], |r| {
            r.get::<_, Option<String>>(0)
        })
        .optional()
        .unwrap()
    }

    #[test]
    fn space_set_field_upserts_and_lww_converges() {
        let (mut conn, mut clock) = fresh();
        // 首条 set_field 即 UPSERT(无 create,无 DependencyMissing 一说)。
        let op1 = mk(
            &remote_hlc(FUTURE_MS, 1),
            "space",
            "profile",
            "set_field",
            json!({"field": "name", "value": "家庭"}),
        );
        assert_eq!(apply_remote_op(&mut conn, &mut clock, &op1).unwrap(), Outcome::Applied);
        assert_eq!(profile_row(&conn), Some(Some("家庭".into())));
        // 更高 HLC 赢家改名。
        let op2 = mk(
            &remote_hlc(FUTURE_MS + 10, 0),
            "space",
            "profile",
            "set_field",
            json!({"field": "name", "value": "新家"}),
        );
        assert_eq!(apply_remote_op(&mut conn, &mut clock, &op2).unwrap(), Outcome::Applied);
        // 迟到的低 HLC 写:LwwStale 只记账不动行。
        let stale = mk(
            &remote_hlc(FUTURE_MS + 5, 0),
            "space",
            "profile",
            "set_field",
            json!({"field": "name", "value": "旧名"}),
        );
        assert_eq!(apply_remote_op(&mut conn, &mut clock, &stale).unwrap(), Outcome::LwwStale);
        assert_eq!(profile_row(&conn), Some(Some("新家".into())));
        // 显式清名(null)以最高 HLC 到来:行保留、name 落 NULL(规范表示)。
        let clear = mk(
            &remote_hlc(FUTURE_MS + 20, 0),
            "space",
            "profile",
            "set_field",
            json!({"field": "name", "value": null}),
        );
        assert_eq!(apply_remote_op(&mut conn, &mut clock, &clear).unwrap(), Outcome::Applied);
        assert_eq!(profile_row(&conn), Some(None), "清名 = 行在、name NULL");
    }

    #[test]
    fn topic_position_and_kind_set_field_replay_and_value_domain() {
        // 0031:topic position(非空 frindex 键,永不清)/ kind(自由文本,可空可清)两个
        // 新同步字段的回放落值 + 值域(live apply 与 shape gate 同口径)。
        let (mut conn, mut clock) = fresh();
        let tid = "01TOPICPOSKIND0000000000AA";
        let create = mk(
            &remote_hlc(FUTURE_MS, 1),
            "topic",
            tid,
            "create",
            json!({"title": "张三", "created_at": "2026-07-23T00:00:00Z"}),
        );
        assert_eq!(apply_remote_op(&mut conn, &mut clock, &create).unwrap(), Outcome::Applied);

        // position 合法键 → 落值。
        let pos = mk(
            &remote_hlc(FUTURE_MS + 1, 0),
            "topic",
            tid,
            "set_field",
            json!({"field": "position", "value": "a5"}),
        );
        assert_eq!(apply_remote_op(&mut conn, &mut clock, &pos).unwrap(), Outcome::Applied);
        let got: Option<String> =
            conn.query_row("SELECT position FROM topics WHERE id=?1", [tid], |r| r.get(0)).unwrap();
        assert_eq!(got.as_deref(), Some("a5"));

        // position = null 被拒(排序键永不清):shape gate + apply 同拒。
        let pos_null = mk(
            &remote_hlc(FUTURE_MS + 2, 0),
            "topic",
            tid,
            "set_field",
            json!({"field": "position", "value": null}),
        );
        assert!(matches!(validate_op_shape(&pos_null), Err(OpError::InvalidOp(_))));
        assert!(apply_remote_op(&mut conn, &mut clock, &pos_null).is_err());
        // position 垃圾键(含非法字符)被拒。
        let pos_bad = mk(
            &remote_hlc(FUTURE_MS + 3, 0),
            "topic",
            tid,
            "set_field",
            json!({"field": "position", "value": "a b"}),
        );
        assert!(matches!(validate_op_shape(&pos_bad), Err(OpError::InvalidOp(_))));

        // kind 合法字符串 → 落值。
        let kind = mk(
            &remote_hlc(FUTURE_MS + 4, 0),
            "topic",
            tid,
            "set_field",
            json!({"field": "kind", "value": "人名"}),
        );
        assert_eq!(apply_remote_op(&mut conn, &mut clock, &kind).unwrap(), Outcome::Applied);
        let k: Option<String> =
            conn.query_row("SELECT kind FROM topics WHERE id=?1", [tid], |r| r.get(0)).unwrap();
        assert_eq!(k.as_deref(), Some("人名"));

        // kind = null(清类型)以更高 HLC 到来 → 行在、kind NULL。
        let kind_clear = mk(
            &remote_hlc(FUTURE_MS + 5, 0),
            "topic",
            tid,
            "set_field",
            json!({"field": "kind", "value": null}),
        );
        assert_eq!(apply_remote_op(&mut conn, &mut clock, &kind_clear).unwrap(), Outcome::Applied);
        let k2: Option<String> =
            conn.query_row("SELECT kind FROM topics WHERE id=?1", [tid], |r| r.get(0)).unwrap();
        assert!(k2.is_none());

        // kind 带首尾空白(非规范)/ 超长 → shape gate 拒(replay 只验不改)。
        let kind_ws = mk(
            &remote_hlc(FUTURE_MS + 6, 0),
            "topic",
            tid,
            "set_field",
            json!({"field": "kind", "value": " 人名 "}),
        );
        assert!(matches!(validate_op_shape(&kind_ws), Err(OpError::InvalidOp(_))));
        let kind_long = mk(
            &remote_hlc(FUTURE_MS + 7, 0),
            "topic",
            tid,
            "set_field",
            json!({"field": "kind", "value": "字".repeat(50)}),
        );
        assert!(matches!(validate_op_shape(&kind_long), Err(OpError::InvalidOp(_))));
        // kind 含控制字符 / 内嵌 NUL → 拒(否则指纹里 quote(kind) 对 NUL 截断会漏判分叉)。
        let kind_nul = mk(
            &remote_hlc(FUTURE_MS + 8, 0),
            "topic",
            tid,
            "set_field",
            json!({"field": "kind", "value": "a\u{0}b"}),
        );
        assert!(matches!(validate_op_shape(&kind_nul), Err(OpError::InvalidOp(_))));
    }

    // ---- device profile 多实例寄存器 + 条目署名(0033,identity-plan §2/§3) ----

    fn device_row(conn: &Connection, device_id: &str) -> Option<Option<String>> {
        conn.query_row("SELECT alias FROM device_profile WHERE device_id = ?1", [device_id], |r| {
            r.get::<_, Option<String>>(0)
        })
        .optional()
        .unwrap()
    }

    /// **混版那一条**:pre-0033 的老端发的 item create,payload 里**没有** born_device
    /// 键——那是不可改写的史实,升级也长不出来。
    ///
    /// 必须按「缺键 = null = 未知」放行。若判成 InvalidOp,engine 会**持久隔离该
    /// origin**(engine.rs 的「毒 op」臂:此后帧到即丢),等于把老设备整条 op 流打死;
    /// 而 UnsupportedVocab 那条「挂起等升级」的自愈路在这里也用不上(要等的东西永远
    /// 不会来)。这是本批唯一一处刻意比规格**放松**的判据,回归锚就在这里。
    #[test]
    fn a_pre_0033_create_without_born_device_applies_as_unknown_not_poison() {
        let (mut conn, mut clock) = fresh();
        let id = Ulid::new().to_string();
        let legacy = mk(
            &remote_hlc(FUTURE_MS, 1),
            "item",
            &id,
            "create",
            // 0024~0032 的七键形态,一个字都不多。
            json!({
                "content": "老端记的",
                "stage": "inbox",
                "created_at": "2026-01-01T00:00:00Z",
                "born_stage": "inbox",
                "due_on": null,
                "priority": null,
                "position": null,
            }),
        );
        assert_eq!(
            apply_remote_op(&mut conn, &mut clock, &legacy).expect("老端的 create 必须能落地"),
            Outcome::Applied
        );
        let born: Option<String> = conn
            .query_row("SELECT born_device FROM items WHERE id = ?1", [&id], |r| r.get(0))
            .unwrap();
        assert_eq!(born, None, "缺键 = 未知,不猜也不伪造");
        // 显式 null 与缺键同义(压实基线承载 pre-0033 史实用的就是它)。
        let id2 = Ulid::new().to_string();
        let explicit = mk(
            &remote_hlc(FUTURE_MS, 2),
            "item",
            &id2,
            "create",
            json!({
                "content": "基线合成的", "stage": "inbox", "created_at": "t",
                "born_stage": null, "due_on": null, "priority": null, "position": null,
                "born_device": null,
            }),
        );
        assert_eq!(apply_remote_op(&mut conn, &mut clock, &explicit).unwrap(), Outcome::Applied);

        // **带值那一支必须真落列**(变异对照 ⑦ 补:此前只测了「缺键 = 未知」,
        // `apply_item_create` 把 born_device 写死成 None 也没人红 —— 引导走表级复制、
        // 压实直接写基线 op,两条路都不经过这里,回放是唯一走它的路)。
        let id3 = Ulid::new().to_string();
        let peer_dev = "01DEVPEERAAAAAAAAAAAAAAAAA";
        let signed = mk(
            &remote_hlc(FUTURE_MS, 3),
            "item",
            &id3,
            "create",
            json!({
                "content": "对端记的", "stage": "inbox", "created_at": "t",
                "born_stage": "inbox", "due_on": null, "priority": null, "position": null,
                "born_device": peer_dev,
            }),
        );
        assert_eq!(apply_remote_op(&mut conn, &mut clock, &signed).unwrap(), Outcome::Applied);
        let got: Option<String> = conn
            .query_row("SELECT born_device FROM items WHERE id = ?1", [&id3], |r| r.get(0))
            .unwrap();
        assert_eq!(got.as_deref(), Some(peer_dev), "回放来的署名必须原样落列");
    }

    /// 形态闸:born_device 是 26 位规范 ULID ∪ null,别的一律 InvalidOp;
    /// 且它是不可变列,协议**禁 set_field**(与 created_at / born_stage 同臂)。
    #[test]
    fn born_device_shape_and_set_field_ban() {
        let (mut conn, mut clock) = fresh();
        for bad in [json!("短"), json!("01lowercase000000000000000"), json!(7)] {
            let op = mk(
                &remote_hlc(FUTURE_MS, 3),
                "item",
                &Ulid::new().to_string(),
                "create",
                json!({
                    "content": "x", "stage": "inbox", "created_at": "t", "born_stage": "inbox",
                    "due_on": null, "priority": null, "position": null, "born_device": bad,
                }),
            );
            assert!(
                matches!(validate_op_shape(&op), Err(OpError::InvalidOp(_))),
                "非规范 born_device 必须拒:{op:?}"
            );
        }
        let id = repo::add_item(&conn, "本机的").unwrap();
        let set = mk(
            &remote_hlc(FUTURE_MS, 4),
            "item",
            &id,
            "set_field",
            json!({"field": "born_device", "value": "01AAAAAAAAAAAAAAAAAAAAAAAA"}),
        );
        let err = apply_remote_op(&mut conn, &mut clock, &set).unwrap_err();
        assert!(
            matches!(&err, OpError::InvalidOp(m) if m.contains("出生/史实字段")),
            "{err:?}"
        );
    }

    /// 0040 `item.color` 的 shape 层闸 + **混版分型**(首版自检清单 15 点名要答的那一格)。
    ///
    /// ① **格式**:`#RRGGBB` 或 null 才过,非法归 `InvalidOp`。归定罪型的理由是**结构畸形**
    ///    而非「照抄既有分型」:合法版本的唯一写入口是命令层 `task::set_color`,那儿只认这
    ///    一种形 ⇒ 别的形只可能来自损坏 / 手搓 / 实现 bug。⛔ 刻意**不**验「必须是调色板里
    ///    那几个色」——调色板是有意扩展的,把成员资格钉进 shape 层 = 将来加一个色就让旧端
    ///    把合法 op 判成 InvalidOp(board-columns §4.0 那个最贵的坑)。
    ///
    ///    ⚠ **必须直接断言 `validate_op_shape`**(同 device 那只测的教训):`items.color`
    ///    表层**刻意没有 CHECK**(格式的正式子在代码层),shape 层是这条路上**唯一**的一把
    ///    尺——它被拆掉,脏值直接落库。它同时还是快照审计(boot)那条路的入口,而那条路上
    ///    根本没有 live INSERT。
    ///
    /// ② **未知字段仍归 `UnsupportedVocab`** —— 这是「单版直发」成立的**全部前提**:存量
    ///    旧端收到 color op 走的就是这一臂(等待型 = 内存挂起、水位不动、升级即自愈零丢失),
    ///    而不是 `InvalidOp`(定罪型 = per-origin 持久隔离 + 后续帧到即丢)。⛔ 这一格若翻
    ///    成定罪型,0040 的发布策略整个要重来(得建发送端闸)。
    #[test]
    fn color_shape_gate_and_unknown_field_stays_waiting_type() {
        let (mut conn, mut clock) = fresh();
        let id = repo::add_item(&conn, "要上色的").unwrap();
        let color_op = |counter: u32, v: Value| {
            mk(
                &remote_hlc(FUTURE_MS, counter),
                "item",
                &id,
                "set_field",
                json!({ "field": "color", "value": v }),
            )
        };
        // 合法:六位 hex(大小写皆可)+ null(清色)。
        for good in [json!("#cc8b3c"), json!("#CC8B3C"), Value::Null] {
            let op = color_op(1, good.clone());
            validate_op_shape(&op).unwrap_or_else(|e| panic!("合法 color 必须过:{good:?} → {e:?}"));
        }
        // 非法:一律 InvalidOp(结构畸形),⛔ 不是 UnsupportedVocab。末位那个是 backlog
        // 休眠账 7 实测过的形 —— 值本身就是 url(),落到吃 url() 的 CSS 属性上会真发请求。
        for bad in [
            json!("blue"),
            json!("#12345"),
            json!("#1234567"),
            json!(""),
            json!("cc8b3c"),
            json!("#cc8b3g"),
            json!(3),
            json!(true),
            json!({ "hex": "#cc8b3c" }),
            json!("url(http://127.0.0.1/x.png)"),
        ] {
            let op = color_op(2, bad.clone());
            assert!(
                matches!(validate_op_shape(&op), Err(OpError::InvalidOp(_))),
                "非法 color 必须归 InvalidOp:{bad:?}"
            );
        }
        // 脏值一个都没落库(表层无 CHECK ⇒ 上面那道闸就是唯一的尺)。
        let op = color_op(3, json!("url(http://127.0.0.1/x.png)"));
        assert!(apply_remote_op(&mut conn, &mut clock, &op).is_err());
        let stored: Option<String> = conn
            .query_row("SELECT color FROM items WHERE id = ?1", [&id], |r| r.get(0))
            .unwrap();
        assert_eq!(stored, None, "被拒的 op 不许改库");
        // 合法值照常落库(下界:别让这只测被「什么都拒」背书成绿)。
        let ok = color_op(4, json!("#cc8b3c"));
        apply_remote_op(&mut conn, &mut clock, &ok).expect("合法 color 必须落库");
        let stored: Option<String> = conn
            .query_row("SELECT color FROM items WHERE id = ?1", [&id], |r| r.get(0))
            .unwrap();
        assert_eq!(stored.as_deref(), Some("#cc8b3c"));

        // ② 未知字段仍是等待型 —— 单版直发的前提。
        let unknown = mk(
            &remote_hlc(FUTURE_MS, 5),
            "item",
            &id,
            "set_field",
            json!({ "field": "no_such_field_v99", "value": "x" }),
        );
        assert!(
            matches!(validate_op_shape(&unknown), Err(OpError::UnsupportedVocab(_))),
            "未知字段必须归 UnsupportedVocab(挂起 + 升级即自愈)——0040 单版直发全靠这一格"
        );
    }

    /// 0042 `item.doc_at` 的 shape 闸:RFC3339 或 null 才过,别的一律 InvalidOp(结构畸形:
    /// 唯一写入口 `notes::set_doc` / `capture_doc` 只写 now 或 NULL)。`now_iso()` 的真实产出
    /// 必须被接受(format → parse 往返,防自相拒收)。表层无 CHECK ⇒ 这道闸是唯一的尺,
    /// 脏值不许落库;合法值照常落库(下界,别让「什么都拒」背书成绿)。
    #[test]
    fn doc_at_shape_gate_accepts_rfc3339_or_null_only() {
        let (mut conn, mut clock) = fresh();
        let id = repo::add_item(&conn, "要展开的").unwrap();
        let doc_op = |counter: u32, v: Value| {
            mk(&remote_hlc(FUTURE_MS, counter), "item", &id, "set_field", json!({ "field": "doc_at", "value": v }))
        };
        for good in [json!(crate::repo::now_iso()), json!("2026-10-28T10:00:00.000Z"), Value::Null] {
            validate_op_shape(&doc_op(1, good.clone()))
                .unwrap_or_else(|e| panic!("合法 doc_at 必须过:{good:?} → {e:?}"));
        }
        for bad in [json!(""), json!("garbage"), json!("2026-99-99"), json!(3), json!(true), json!({ "at": "x" })] {
            assert!(
                matches!(validate_op_shape(&doc_op(2, bad.clone())), Err(OpError::InvalidOp(_))),
                "非法 doc_at 必须归 InvalidOp:{bad:?}"
            );
        }
        assert!(apply_remote_op(&mut conn, &mut clock, &doc_op(3, json!("garbage"))).is_err());
        let stored: Option<String> =
            conn.query_row("SELECT doc_at FROM items WHERE id = ?1", [&id], |r| r.get(0)).unwrap();
        assert_eq!(stored, None, "被拒的 op 不许改库");
        let ts = "2026-10-28T10:00:00.000Z";
        apply_remote_op(&mut conn, &mut clock, &doc_op(4, json!(ts))).expect("合法 doc_at 必须落库");
        let stored: Option<String> =
            conn.query_row("SELECT doc_at FROM items WHERE id = ?1", [&id], |r| r.get(0)).unwrap();
        assert_eq!(stored.as_deref(), Some(ts));
    }

    /// 0042:`doc_at` 永不进 create 载荷(旧端 create 不查多余键、建行用显式列清单 ⇒ 多出的键
    /// 被静默丢、水位推进、永不重放)。新建长文 = create(随记)+ 一枚 set_field doc_at。
    #[test]
    fn capture_doc_never_puts_doc_at_into_create_payload() {
        let (mut r, mut rc) = fresh();
        let id = notes::capture_doc(&mut r, &mut rc, "# 一篇长文").unwrap();
        let ops: Vec<RemoteOp> = all_ops(&r).into_iter().filter(|o| o.entity_id == id).collect();
        let create = ops.iter().find(|o| o.kind == "create").expect("有一枚 create");
        assert!(create.payload.get("doc_at").is_none(), "create 载荷不许带 doc_at:{}", create.payload);
        let sets: Vec<&RemoteOp> =
            ops.iter().filter(|o| o.kind == "set_field" && o.payload["field"] == "doc_at").collect();
        assert_eq!(sets.len(), 1, "恰一枚 doc_at set_field");
        assert!(sets[0].hlc > create.hlc, "set 的 HLC 晚于 create,不被 LWW 反噬");
        assert!(sets[0].payload["value"].is_string(), "值是成为长文的时刻");
    }

    /// 0042 并发终态(longform-plan §1,codex 设计审 H1):A 展开成长文、B 同时转待办 —— 两枚
    /// op 不同字段、各自 LWW 都赢 ⇒ 两端(两种到达顺序)收敛成**同一个**「任务行带着非空
    /// doc_at」,主归属是任务(不在长文、不在随记)。回放不清 doc_at、不补发修复 op。之后撤回
    /// 随记(只改 stage 与任务属性,不碰 doc_at)⇒ 它确定性地重新出现在长文里。
    #[test]
    fn concurrent_expand_and_promote_converge_to_task_then_revert_reveals_doc() {
        let (mut base, mut bc) = fresh();
        let id = notes::capture(&mut base, &mut bc, "一条随记").unwrap();
        let ops0 = all_ops(&base);
        let (mut a, mut ac) = fresh();
        let (mut b, mut bcl) = fresh();
        feed_all(&mut a, &mut ac, &ops0);
        feed_all(&mut b, &mut bcl, &ops0);
        notes::set_doc(&mut a, &mut ac, &id, true).unwrap();
        notes::promote_to_task(&mut b, &mut bcl, &id, "一条随记", None, &crate::board::gate::DETACHED).unwrap();
        let (a_ops, b_ops) = (all_ops(&a), all_ops(&b));
        feed_all(&mut a, &mut ac, &b_ops); // A:先自己的展开,再收 B 的转待办
        feed_all(&mut b, &mut bcl, &a_ops); // B:先自己的转待办,再收 A 的展开
        assert_eq!(fingerprint(&a, ITEMS_FP), fingerprint(&b, ITEMS_FP), "两种到达顺序收敛到同一终态");
        // 两端的日志都恰为「合并前两份的并集」—— 谁都没为这个并发态补发修复 op(codex 实现审
        // 一弹 L:只数一端条数锁不住另一个到达方向,也排除不了「不改终态的额外 op」)。
        let ids = |ops: &[RemoteOp]| ops.iter().map(|o| o.op_id.clone()).collect::<std::collections::BTreeSet<_>>();
        let union: std::collections::BTreeSet<String> = ids(&a_ops).union(&ids(&b_ops)).cloned().collect();
        assert_eq!(ids(&all_ops(&a)), union, "A 的日志 = 并集");
        assert_eq!(ids(&all_ops(&b)), union, "B 的日志 = 并集");
        for (name, c) in [("A", &a), ("B", &b)] {
            let (stage, doc_at): (String, Option<String>) = c
                .query_row("SELECT stage, doc_at FROM items WHERE id = ?1", [&id], |r| Ok((r.get(0)?, r.get(1)?)))
                .unwrap();
            assert_eq!(stage, "todo", "{name}:stage 收敛为待办");
            assert!(doc_at.is_some(), "{name}:doc_at 保留(回放不清)");
            assert_eq!(repo::item_kind(c, &id).unwrap().as_deref(), Some("task"), "{name}:任务优先");
            assert!(repo::doc_items(c).unwrap().is_empty(), "{name}:不在长文");
            assert!(repo::live_ideas(c).unwrap().is_empty(), "{name}:不在随记");
            assert!(repo::list_tasks(c).unwrap().iter().any(|t| t.id == id), "{name}:在看板");
        }
        notes::revert_task_to_inbox(&mut a, &mut ac, &id).unwrap();
        assert_eq!(repo::item_kind(&a, &id).unwrap().as_deref(), Some("doc"), "撤回后重新是长文");
        assert_eq!(repo::doc_items(&a).unwrap().iter().map(|r| r.id.as_str()).collect::<Vec<_>>(), vec![id.as_str()]);
        feed_all(&mut b, &mut bcl, &all_ops(&a));
        assert_eq!(fingerprint(&a, ITEMS_FP), fingerprint(&b, ITEMS_FP), "撤回同步过去仍收敛");
    }

    /// 0042 标签成员资格不靠「有标签必为 filed」(codex 实现审二弹 M):长文 D 只挂 T;A 删 D
    /// 的最后一个标签 T(发 stage=inbox),B 同时给 D 挂 U(它眼里已是 filed,不发 stage)。两种
    /// 到达顺序都收敛成「stage=inbox、doc_at 非空、挂着 U」—— D 仍是长文,且必须出现在 U 的
    /// 长文桶里;收回随记后同一条进 U 的随记桶。
    #[test]
    fn tagged_doc_with_inbox_stage_still_listed_under_its_tag() {
        let (mut base, mut bc) = fresh();
        let t = notes::create_topic(&mut base, &mut bc, "T").unwrap();
        let u = notes::create_topic(&mut base, &mut bc, "U").unwrap();
        let d = notes::capture(&mut base, &mut bc, "一篇长文").unwrap();
        notes::file_to_topic(&mut base, &mut bc, &d, Some(t.as_str()), None).unwrap();
        notes::set_doc(&mut base, &mut bc, &d, true).unwrap();
        let ops0 = all_ops(&base);
        let (mut a, mut ac) = fresh();
        let (mut b, mut bcl) = fresh();
        feed_all(&mut a, &mut ac, &ops0);
        feed_all(&mut b, &mut bcl, &ops0);
        notes::remove_topic(&mut a, &mut ac, &d, &t).unwrap();
        notes::file_to_topic(&mut b, &mut bcl, &d, Some(u.as_str()), None).unwrap();
        let (a_ops, b_ops) = (all_ops(&a), all_ops(&b));
        feed_all(&mut a, &mut ac, &b_ops);
        feed_all(&mut b, &mut bcl, &a_ops);
        assert_eq!(fingerprint(&a, ITEMS_FP), fingerprint(&b, ITEMS_FP), "两种到达顺序收敛");
        assert_eq!(fingerprint(&a, LINKS_FP), fingerprint(&b, LINKS_FP), "链接收敛");
        let bucket = |c: &Connection, topic: &str| -> (Vec<String>, Vec<String>) {
            let tree = repo::all_topics_with_notes(c).unwrap();
            let tt = tree.iter().find(|x| x.id == topic).unwrap();
            (tt.notes.iter().map(|r| r.id.clone()).collect(), tt.docs.iter().map(|r| r.id.clone()).collect())
        };
        for (name, c) in [("A", &a), ("B", &b)] {
            let stage: String = c.query_row("SELECT stage FROM items WHERE id = ?1", [&d], |r| r.get(0)).unwrap();
            assert_eq!(stage, "inbox", "{name}:前提 —— stage 收敛成 inbox");
            assert_eq!(repo::item_kind(c, &d).unwrap().as_deref(), Some("doc"), "{name}:仍是长文");
            assert_eq!(bucket(c, &u), (vec![], vec![d.clone()]), "{name}:U 的长文桶里有 D");
            assert!(
                repo::topics_with_notes(c).unwrap().iter().any(|x| x.id == u),
                "{name}:只读浏览态也不许把 U 滤掉"
            );
        }
        notes::set_doc(&mut a, &mut ac, &d, false).unwrap();
        assert_eq!(bucket(&a, &u), (vec![d.clone()], vec![]), "收回随记后进 U 的随记桶");
    }

    /// device 寄存器的坐标 / 词汇 / 值域闸。entity_id 必须是规范 device_id——挡的是
    /// **非规范 id 白得一行**,不是行数(行数无协议上界,见 shape 层该臂的注释)。
    #[test]
    fn device_op_shape_gate_rejects_bad_coordinates_and_vocab() {
        let (mut conn, mut clock) = fresh();
        let dev = "01DEVAAAAAAAAAAAAAAAAAAAAA";
        let apply = |conn: &mut Connection, clock: &mut Clock, op: &RemoteOp| {
            apply_remote_op(conn, clock, op).unwrap_err()
        };
        // entity_id 不是规范 ULID:已知词汇下坐标非法 = InvalidOp(不是版本偏斜)。
        //
        // ⚠ 这里**必须直接断言 `validate_op_shape`**,不能只看 `apply_remote_op` 的错型
        // (变异对照 ⑤ 补):把 shape 层这道闸整只拆掉,live 路照样红 —— `device_profile`
        // 的 CHECK 会在 INSERT 时兜住,错型也照样是 InvalidOp,**两条路的可观测终局一模
        // 一样**。而 shape 层还是**快照审计**(`audit_op_shapes` / `scan_op_shapes`)的
        // 入口,那条路上没有 live INSERT,且 **attached 快照的 CHECK 是可被篡改的**
        // (boot.rs 全篇的前提:不信 attached DB 声称的 schema)。承重的是 shape 层。
        for bad in ["profile", "01lowercase000000000000000", "01SHORT"] {
            let op = mk(
                &remote_hlc(FUTURE_MS, 5),
                "device",
                bad,
                "set_field",
                json!({"field": "alias", "value": "甲"}),
            );
            assert!(
                matches!(validate_op_shape(&op), Err(OpError::InvalidOp(_))),
                "shape 层必须自己拒(快照审计路上没有存储层兜底):{bad}"
            );
            assert!(matches!(apply(&mut conn, &mut clock, &op), OpError::InvalidOp(_)), "{bad}");
        }
        // 未知 device 字段 = UnsupportedVocab(将来可能扩 profile 字段,旧端挂起等升级)。
        let bad_field = mk(
            &remote_hlc(FUTURE_MS, 6),
            "device",
            dev,
            "set_field",
            json!({"field": "color", "value": "x"}),
        );
        assert!(matches!(apply(&mut conn, &mut clock, &bad_field), OpError::UnsupportedVocab(_)));
        // 寄存器无 create/tombstone:词汇表外 = UnsupportedVocab(存储层 CHECK 双保险)。
        let create = mk(&remote_hlc(FUTURE_MS, 7), "device", dev, "create", json!({}));
        assert!(matches!(apply(&mut conn, &mut clock, &create), OpError::UnsupportedVocab(_)));
        // 线上规范:带首尾空白 / 空串 / 超 200 字节 = InvalidOp,replay 绝不代 trim。
        for bad in [json!(" 甲 "), json!(""), json!("长".repeat(70))] {
            let op = mk(
                &remote_hlc(FUTURE_MS, 8),
                "device",
                dev,
                "set_field",
                json!({"field": "alias", "value": bad}),
            );
            assert!(matches!(apply(&mut conn, &mut clock, &op), OpError::InvalidOp(_)));
        }
        // 全拒于 shape 层:零记账、零落行。
        assert_eq!(oplog_rows(&conn), 0);
        assert_eq!(device_row(&conn, dev), None);
    }

    /// 别名的 LWW 与显式清名:多实例互不干扰,晚的赢,null 是规范表示。
    #[test]
    fn device_alias_is_per_device_lww_with_explicit_clear() {
        let (mut conn, mut clock) = fresh();
        let a = "01DEVAAAAAAAAAAAAAAAAAAAAA";
        let b = "01DEVBBBBBBBBBBBBBBBBBBBBB";
        let set = |hlc_c: u32, dev: &str, v: Value| {
            mk(&remote_hlc(FUTURE_MS, hlc_c), "device", dev, "set_field", json!({"field": "alias", "value": v}))
        };
        for op in [set(1, a, json!("甲机")), set(2, b, json!("乙机"))] {
            assert_eq!(apply_remote_op(&mut conn, &mut clock, &op).unwrap(), Outcome::Applied);
        }
        assert_eq!(device_row(&conn, a), Some(Some("甲机".into())));
        assert_eq!(device_row(&conn, b), Some(Some("乙机".into())));
        // 更早的 op 输 LWW,且**不碰另一台**。
        let stale = set(0, a, json!("旧名"));
        assert_eq!(apply_remote_op(&mut conn, &mut clock, &stale).unwrap(), Outcome::LwwStale);
        assert_eq!(device_row(&conn, a), Some(Some("甲机".into())));
        // 清名:行留着、alias 落 NULL(规范表示,不是删行)。
        let clear = set(9, a, Value::Null);
        assert_eq!(apply_remote_op(&mut conn, &mut clock, &clear).unwrap(), Outcome::Applied);
        assert_eq!(device_row(&conn, a), Some(None), "显式清名 = 行在、alias NULL");
        assert_eq!(device_row(&conn, b), Some(Some("乙机".into())), "另一台纹丝不动");
    }

    #[test]
    fn space_op_shape_gate_rejects_bad_coordinates_and_vocab() {
        let (mut conn, mut clock) = fresh();
        let apply = |conn: &mut Connection, clock: &mut Clock, op: &RemoteOp| {
            apply_remote_op(conn, clock, op).unwrap_err()
        };
        // entity_id ≠ 'profile':已知词汇下坐标非法 = InvalidOp。
        let bad_id = mk(
            &remote_hlc(FUTURE_MS, 1),
            "space",
            "somewhere",
            "set_field",
            json!({"field": "name", "value": "x"}),
        );
        assert!(matches!(apply(&mut conn, &mut clock, &bad_id), OpError::InvalidOp(_)));
        // 未知 space 字段 = UnsupportedVocab(版本偏斜,挂起等升级)。
        let bad_field = mk(
            &remote_hlc(FUTURE_MS, 2),
            "space",
            "profile",
            "set_field",
            json!({"field": "icon", "value": "x"}),
        );
        assert!(matches!(apply(&mut conn, &mut clock, &bad_field), OpError::UnsupportedVocab(_)));
        // 寄存器无 create/tombstone:词汇表外 = UnsupportedVocab(存储层 CHECK 双保险)。
        let create = mk(&remote_hlc(FUTURE_MS, 3), "space", "profile", "create", json!({}));
        assert!(matches!(apply(&mut conn, &mut clock, &create), OpError::UnsupportedVocab(_)));
        // 线上规范(M2):带首尾空白 / 空串 / 超 200 字节 = InvalidOp,replay 绝不代 trim。
        for bad in [json!(" 家庭 "), json!(""), json!("长".repeat(70))] {
            let op = mk(
                &remote_hlc(FUTURE_MS, 4),
                "space",
                "profile",
                "set_field",
                json!({"field": "name", "value": bad}),
            );
            assert!(matches!(apply(&mut conn, &mut clock, &op), OpError::InvalidOp(_)));
        }
        // 全拒于 shape 层:零记账、零落行。
        assert_eq!(oplog_rows(&conn), 0);
        assert_eq!(profile_row(&conn), None);
    }

    #[test]
    fn local_rename_emits_op_and_mirror_replay_converges() {
        let (mut a, mut ca) = fresh();
        crate::spaces::set_space_name(&mut a, &mut ca, "甲空间").unwrap();
        // 幂等 no-op(同名重存)不发射——没写就没有 op。
        crate::spaces::set_space_name(&mut a, &mut ca, "甲空间").unwrap();
        assert_eq!(oplog_rows(&a), 1);
        crate::spaces::set_space_name(&mut a, &mut ca, "乙空间").unwrap();
        // 镜像库全量回放:名字收敛。
        let (mut b, mut cb) = fresh();
        feed_all(&mut b, &mut cb, &all_ops(&a));
        assert_eq!(profile_row(&b), Some(Some("乙空间".into())));
        assert_eq!(crate::spaces::space_name(&b).unwrap().as_deref(), Some("乙空间"));
    }

    fn flag_rows(conn: &Connection) -> i64 {
        conn.query_row("SELECT COUNT(*) FROM sync_replay_active", [], |r| r.get(0)).unwrap()
    }

    /// 一张表的确定性指纹(排除 items.updated_at——它是本地簿记,两端刻意不同)。
    fn fingerprint(conn: &Connection, sql: &str) -> Vec<String> {
        let mut stmt = conn.prepare(sql).unwrap();
        let rows = stmt.query_map([], |r| r.get::<_, String>(0)).unwrap();
        rows.collect::<rusqlite::Result<_>>().unwrap()
    }
    const ITEMS_FP: &str = "SELECT id||'|'||content||'|'||stage||'|'||created_at \
        ||'|'||COALESCE(archived_at,'∅')||'|'||COALESCE(due_on,'∅')||'|'||COALESCE(priority,'∅') \
        ||'|'||COALESCE(position,'∅')||'|'||COALESCE(sealed_at,'∅')||'|'||COALESCE(born_stage,'∅') \
        ||'|'||COALESCE(done_at,'∅')||'|'||COALESCE(born_device,'∅')||'|'||COALESCE(color,'∅') \
        ||'|'||COALESCE(doc_at,'∅') \
        FROM items ORDER BY id";
    const TOPICS_FP: &str = "SELECT id||'|'||title||'|'||created_at||'|'||updated_at \
        ||'|'||COALESCE(color,'∅')||'|'||COALESCE(position,'∅')||'|'||quote(kind) \
        FROM topics ORDER BY id";
    const LINKS_FP: &str =
        "SELECT item_id||'|'||topic_id FROM item_topic ORDER BY item_id, topic_id";
    const IMG_COUNTER_FP: &str =
        "SELECT item_id||'|'||last_seq FROM item_image_counter ORDER BY item_id";

    // done_at 值域:RFC3339 时间戳,且「只增不清」(协议值必非空)。now_iso() 以 time crate 的
    // Rfc3339 格式化,验证器用对称 Rfc3339 解析——往返保证接受一切合法写入值(防 v2 自相拒收),
    // 拒 null/空串/垃圾/非法日期(否则前端 dayLabel 见 NaN月NaN日)。(工序1 只认识、不发射。)
    #[test]
    fn done_at_set_field_validates_rfc3339_and_rejects_null() {
        // now_iso() 的真实产出必须被接受(format→parse 往返,防同步分叉)。
        assert!(validate_item_field_shape("done_at", &json!(crate::repo::now_iso())).is_ok());
        assert!(validate_item_field_shape("done_at", &json!("2026-07-20T10:00:00.000Z")).is_ok());
        // null / 空串 / 垃圾 / 非法日期全拒(InvalidOp)。
        for bad in [json!(null), json!(""), json!("garbage"), json!("2026-99-99")] {
            assert!(
                matches!(validate_item_field_shape("done_at", &bad), Err(OpError::InvalidOp(_))),
                "done_at 非法值应 InvalidOp:{bad}"
            );
        }
        // item_field_value(apply 侧类型强制)仍拒 JSON null。
        assert!(item_field_value("done_at", &json!(null)).is_err());
    }

    /// 工序1 最危险、此前未被执行的分支:收下别端(将来 v2)发的 done_at set_field。走通用
    /// apply_remote_op → validate_op_shape(RFC3339 值域)→ UPDATE。合法值落库、垃圾值拒收。
    #[test]
    fn apply_remote_done_at_set_field_lands_and_rejects_garbage() {
        let (mut r, mut rc) = fresh();
        let id = task::create(&mut r, &mut rc, "远端完成的活", None, None, None, None, &crate::board::gate::DETACHED).unwrap();
        task::transition(&mut r, &mut rc, &id, "done", &crate::board::gate::DETACHED).unwrap();
        let mut ops = all_ops(&r);
        let done_ts = "2026-07-20T10:00:00.000Z";
        ops.push(mk(
            &remote_hlc(FUTURE_MS, 1),
            "item",
            &id,
            "set_field",
            json!({ "field": "done_at", "value": done_ts }),
        ));

        let (mut l, mut lc) = fresh();
        feed_all(&mut l, &mut lc, &ops);
        let got: Option<String> =
            l.query_row("SELECT done_at FROM items WHERE id = ?1", [&id], |r| r.get(0)).unwrap();
        assert_eq!(got.as_deref(), Some(done_ts), "远端 done_at set_field 必须落值");

        // 垃圾 done_at:shape 层 RFC3339 值域拒(InvalidOp),不落库、原值不变。
        let bad = mk(
            &remote_hlc(FUTURE_MS, 2),
            "item",
            &id,
            "set_field",
            json!({ "field": "done_at", "value": "2026-99-99" }),
        );
        assert!(matches!(apply_remote_op(&mut l, &mut lc, &bad), Err(OpError::InvalidOp(_))));
        let still: Option<String> =
            l.query_row("SELECT done_at FROM items WHERE id = ?1", [&id], |r| r.get(0)).unwrap();
        assert_eq!(still.as_deref(), Some(done_ts), "垃圾 done_at 被拒后原值不变");
    }

    // ---- 端到端:远端真实历史 → 本地回放收敛 ---------------------------------------

    #[test]
    fn mirror_replaying_full_remote_history_converges_all_tables() {
        // 「远端设备」跑一整套真实单机命令(覆盖全部 op kind),把它的日志按 HLC 序喂给
        // 本地空库——四张同步表必须逐行相等。这就是「两端应用同一组 op 后状态一致」。
        let (mut r, mut rc) = fresh();
        let idea = notes::capture(&mut r, &mut rc, "远端灵感").unwrap();
        notes::edit(&mut r, &mut rc, &idea, "远端灵感(改)").unwrap();
        let topic = notes::create_topic(&mut r, &mut rc, "标签甲").unwrap();
        notes::file_to_topic(&mut r, &mut rc, &idea, Some(topic.as_str()), None).unwrap();
        notes::rename_topic(&mut r, &mut rc, &topic, "标签甲(新名)").unwrap();
        notes::set_topic_color(&mut r, &mut rc, &topic, Some("#3f7a99".into())).unwrap();
        let task_id = task::create(&mut r, &mut rc, "远端任务", Some("2026-07-10"), Some(2), Some(topic.as_str()), None, &crate::board::gate::DETACHED).unwrap();
        task::transition(&mut r, &mut rc, &task_id, "doing", &crate::board::gate::DETACHED).unwrap();
        task::set_due(&mut r, &mut rc, &task_id, None).unwrap();
        task::set_priority(&mut r, &mut rc, &task_id, Some(1)).unwrap();
        // 0040:这只测声称「覆盖全部 op kind」,color 也得真发一枚 —— 否则 ITEMS_FP 里
        // 那一格恒 NULL,投影加了也照不出(codex 实现审 L1)。
        task::set_color(&mut r, &mut rc, &task_id, Some("#4a8f52".into())).unwrap();
        let t2 = notes::create_topic(&mut r, &mut rc, "标签乙").unwrap();
        task::add_topic(&mut r, &mut rc, &task_id, &t2).unwrap();
        task::remove_topic(&mut r, &mut rc, &task_id, &topic).unwrap();
        let (img, _seq) = images::attach(&mut r, &mut rc, &task_id, &[1, 2, 3], "image/png").unwrap();
        images::remove(&mut r, &mut rc, &img).unwrap();
        let (_img2, _s2) = images::attach(&mut r, &mut rc, &task_id, &[4, 5], "image/png").unwrap();
        let done = task::create(&mut r, &mut rc, "干完归档", None, None, None, None, &crate::board::gate::DETACHED).unwrap();
        task::transition(&mut r, &mut rc, &done, "done", &crate::board::gate::DETACHED).unwrap();
        task::seal(&mut r, &mut rc, &done).unwrap();
        let trashed = task::create(&mut r, &mut rc, "进回收站再销毁", None, None, None, None, &crate::board::gate::DETACHED).unwrap();
        task::archive(&mut r, &mut rc, &trashed).unwrap();
        task::purge(&mut r, &mut rc, &trashed).unwrap();
        let gone = notes::capture(&mut r, &mut rc, "随手记随手扔").unwrap();
        notes::delete_inbox(&mut r, &mut rc, &gone).unwrap();
        // 0042:doc_at 也得真发 —— 新建一篇、再把一条随记展开又收回(两种值都过一遍)。
        notes::capture_doc(&mut r, &mut rc, "远端长文").unwrap();
        let folded = notes::capture(&mut r, &mut rc, "展开又收回").unwrap();
        notes::set_doc(&mut r, &mut rc, &folded, true).unwrap();
        notes::set_doc(&mut r, &mut rc, &folded, false).unwrap();

        let (mut l, mut lc) = fresh();
        feed_all(&mut l, &mut lc, &all_ops(&r));

        assert_eq!(fingerprint(&l, ITEMS_FP), fingerprint(&r, ITEMS_FP), "items 收敛");
        assert_eq!(fingerprint(&l, TOPICS_FP), fingerprint(&r, TOPICS_FP), "topics 收敛(含 updated_at 字节级相等)");
        assert_eq!(fingerprint(&l, LINKS_FP), fingerprint(&r, LINKS_FP), "item_topic 收敛");
        assert_eq!(fingerprint(&l, IMG_COUNTER_FP), fingerprint(&r, IMG_COUNTER_FP), "「图N」高水位收敛");
        // 图片字节走 P2 旁路:本地不建 item_image 行,但编号水位已推平。
        let local_imgs: i64 = l.query_row("SELECT COUNT(*) FROM item_image", [], |r| r.get(0)).unwrap();
        assert_eq!(local_imgs, 0, "image_add 只推水位不建行(字节未到)");
        assert_eq!(flag_rows(&l), 0, "回放标志绝不泄漏");
        // 0024 第三轴:发射端连续取号、回放端原样记账,两端日志 per-origin 都无洞
        // (这正是水位 = MAX(origin_seq) 派生不存的前提)。
        assert_per_origin_seq_contiguous(&r);
        assert_per_origin_seq_contiguous(&l);
    }

    // ---- 幂等 / LWW ------------------------------------------------------------------

    #[test]
    fn replay_is_idempotent_per_op_id() {
        let (mut r, mut rc) = fresh();
        notes::capture(&mut r, &mut rc, "一条").unwrap();
        let ops = all_ops(&r);

        let (mut l, mut lc) = fresh();
        assert_eq!(apply_remote_op(&mut l, &mut lc, &ops[0]).unwrap(), Outcome::Applied);
        let n = oplog_rows(&l);
        assert_eq!(apply_remote_op(&mut l, &mut lc, &ops[0]).unwrap(), Outcome::AlreadySeen);
        assert_eq!(oplog_rows(&l), n, "重放不重复记账");
    }

    #[test]
    fn lww_higher_hlc_wins_lower_stales_and_local_history_grows() {
        let (mut l, mut lc) = fresh();
        let id = notes::capture(&mut l, &mut lc, "本地原文").unwrap();

        // 更低 HLC 的远端编辑(1970 纪元):输给本地 create,只记账。
        let stale = mk(&remote_hlc(1_000, 0), "item", &id, "set_field",
            json!({"field": "content", "value": "旧世界的编辑"}));
        assert_eq!(apply_remote_op(&mut l, &mut lc, &stale).unwrap(), Outcome::LwwStale);
        let content: String =
            l.query_row("SELECT content FROM items WHERE id=?1", [&id], |r| r.get(0)).unwrap();
        assert_eq!(content, "本地原文", "stale 不动行");

        // 更高 HLC 的远端编辑:赢,行变,且本地触发器照常长出历史(archive_on_edit 不豁免)。
        let win = mk(&remote_hlc(FUTURE_MS, 0), "item", &id, "set_field",
            json!({"field": "content", "value": "远端胜"}));
        assert_eq!(apply_remote_op(&mut l, &mut lc, &win).unwrap(), Outcome::Applied);
        let content: String =
            l.query_row("SELECT content FROM items WHERE id=?1", [&id], |r| r.get(0)).unwrap();
        assert_eq!(content, "远端胜");
        let revs: i64 = l
            .query_row("SELECT COUNT(*) FROM item_revisions WHERE item_id=?1", [&id], |r| r.get(0))
            .unwrap();
        assert_eq!(revs, 1, "回放远端编辑,本地照样归档旧文(item_revisions 本地派生)");
        assert_eq!(flag_rows(&l), 0);
    }

    // ⭐ 用户面 63 的第三条写正文的路:对端勾了一下方框,本机回放时**同样**不长那一版
    // 历史。豁免绑的是「这次编辑只有几个勾变了」,与 op 从哪来无关 ⇒ 两端的历史仍然对称。
    // ⛔ 别把它读成第二个「回放豁免」:上面那支 `lww_higher_hlc_wins…` 钉的「回放远端**真
    // 编辑**照样归档」一个字没变,两支是一对。
    #[test]
    fn replaying_a_remote_checkbox_tick_does_not_grow_local_history() {
        let (mut l, mut lc) = fresh();
        let id = notes::capture(&mut l, &mut lc, "清单
- [ ] 甲").unwrap();

        let tick = mk(&remote_hlc(FUTURE_MS, 0), "item", &id, "set_field",
            json!({"field": "content", "value": "清单
- [x] 甲"}));
        assert_eq!(apply_remote_op(&mut l, &mut lc, &tick).unwrap(), Outcome::Applied);
        let content: String =
            l.query_row("SELECT content FROM items WHERE id=?1", [&id], |r| r.get(0)).unwrap();
        assert_eq!(content, "清单
- [x] 甲", "正文照常落地");
        let revs: i64 = l
            .query_row("SELECT COUNT(*) FROM item_revisions WHERE item_id=?1", [&id], |r| r.get(0))
            .unwrap();
        assert_eq!(revs, 0, "远端勾选同样不长历史");
        // ⭐ 旗收干净了:紧接着一次**真编辑**照常归档(⛔ 这一句是承重的 —— 只断言上面那个
        // 0,一个「旗立起来就再也不清」的实现照样全绿,而那会让此后所有编辑都不记历史)。
        let edit = mk(&remote_hlc(FUTURE_MS + 1_000, 0), "item", &id, "set_field",
            json!({"field": "content", "value": "清单
- [x] 乙"}));
        assert_eq!(apply_remote_op(&mut l, &mut lc, &edit).unwrap(), Outcome::Applied);
        let revs: i64 = l
            .query_row("SELECT COUNT(*) FROM item_revisions WHERE item_id=?1", [&id], |r| r.get(0))
            .unwrap();
        assert_eq!(revs, 1, "旗必须已经收掉:真编辑照常归档");
    }

    // ---- tombstone:删任意行 / sticky / 父子契约 ---------------------------------------

    #[test]
    fn tombstone_deletes_any_stage_and_cascades_children() {
        let (mut l, mut lc) = fresh();
        // filed 行(带标签):单机路径连硬删都不许(删除守护),远端 tombstone 必须能删。
        let idea = notes::capture(&mut l, &mut lc, "已归类").unwrap();
        let topic = notes::create_topic(&mut l, &mut lc, "标签").unwrap();
        notes::file_to_topic(&mut l, &mut lc, &idea, Some(topic.as_str()), None).unwrap();
        // sealed 行(带图):归档不可删守护同样让路。
        let sealed = task::create(&mut l, &mut lc, "已入册", None, None, None, None, &crate::board::gate::DETACHED).unwrap();
        task::transition(&mut l, &mut lc, &sealed, "done", &crate::board::gate::DETACHED).unwrap();
        task::seal(&mut l, &mut lc, &sealed).unwrap();
        // (图挂在 filed 那条上,顺便验 CASCADE。)
        images::attach(&mut l, &mut lc, &idea, &[9], "image/png").unwrap();

        for (n, id) in [&idea, &sealed].into_iter().enumerate() {
            let ts = mk(&remote_hlc(FUTURE_MS, n as u32), "item", id, "tombstone", json!({}));
            assert_eq!(apply_remote_op(&mut l, &mut lc, &ts).unwrap(), Outcome::Applied);
            assert!(!row_exists(&l, "items", id).unwrap(), "行已删({id})");
        }
        let (links, imgs, counters): (i64, i64, i64) = (
            l.query_row("SELECT COUNT(*) FROM item_topic", [], |r| r.get(0)).unwrap(),
            l.query_row("SELECT COUNT(*) FROM item_image", [], |r| r.get(0)).unwrap(),
            l.query_row("SELECT COUNT(*) FROM item_image_counter", [], |r| r.get(0)).unwrap(),
        );
        assert_eq!((links, imgs, counters), (0, 0, 0), "FK CASCADE 清空全部子物");
    }

    #[test]
    fn tombstone_is_sticky_nothing_resurrects() {
        let (mut r, mut rc) = fresh();
        let id = notes::capture(&mut r, &mut rc, "将死之行").unwrap();
        let ops = all_ops(&r);

        let (mut l, mut lc) = fresh();
        feed_all(&mut l, &mut lc, &ops);
        let ts = mk(&remote_hlc(FUTURE_MS, 0), "item", &id, "tombstone", json!({}));
        apply_remote_op(&mut l, &mut lc, &ts).unwrap();

        // 更高 HLC 的编辑不复活(契约①:tombstone 不是 LWW 字段值)。
        let edit = mk(&remote_hlc(FUTURE_MS, 9), "item", &id, "set_field",
            json!({"field": "content", "value": "诈尸"}));
        assert_eq!(apply_remote_op(&mut l, &mut lc, &edit).unwrap(), Outcome::SuppressedByTombstone);
        // 同实体再来一条 create(不同 op_id)也不复活。
        let re_create = mk(&remote_hlc(FUTURE_MS, 10), "item", &id, "create",
            json!({"content": "诈尸", "stage": "inbox", "created_at": "2026-07-07T00:00:00Z",
                   "born_stage": "inbox", "due_on": null, "priority": null, "position": null}));
        assert_eq!(apply_remote_op(&mut l, &mut lc, &re_create).unwrap(), Outcome::SuppressedByTombstone);
        assert!(!row_exists(&l, "items", &id).unwrap(), "行永不回来");
    }

    #[test]
    fn parent_tombstone_dominates_child_ops() {
        let (mut l, mut lc) = fresh();
        let item = notes::capture(&mut l, &mut lc, "父条目").unwrap();
        let topic = notes::create_topic(&mut l, &mut lc, "父标签").unwrap();

        let ts = mk(&remote_hlc(FUTURE_MS, 0), "item", &item, "tombstone", json!({}));
        apply_remote_op(&mut l, &mut lc, &ts).unwrap();

        // 晚到的、指向已死父的 link_add / image_add:只记账,绝不重建父行。
        let link_id = format!("{item}:{topic}");
        let add = mk(&remote_hlc(FUTURE_MS, 1), "link", &link_id, "link_add",
            json!({"item_id": item, "topic_id": topic}));
        assert_eq!(apply_remote_op(&mut l, &mut lc, &add).unwrap(), Outcome::ParentGone);
        let img_add = mk(&remote_hlc(FUTURE_MS, 2), "image", "01IMGDEAD0000000000000000X", "image_add",
            json!({"item_id": item, "seq": 1, "mime": "image/png", "bytes": 3, "sha256": TEST_SHA}));
        assert_eq!(apply_remote_op(&mut l, &mut lc, &img_add).unwrap(), Outcome::ParentGone);
        assert!(!row_exists(&l, "items", &item).unwrap(), "父行没有被子 op 重建");

        // 级联后才到的 child link_remove / image_tombstone:幂等,不报同步错。
        let rm = mk(&remote_hlc(FUTURE_MS, 3), "link", &link_id, "link_remove",
            json!({"item_id": item, "topic_id": topic, "observed": []}));
        assert_eq!(apply_remote_op(&mut l, &mut lc, &rm).unwrap(), Outcome::ParentGone);
        let img_ts = mk(&remote_hlc(FUTURE_MS, 4), "image", "01IMGDEAD0000000000000000X", "image_tombstone",
            json!({"item_id": item}));
        assert_eq!(apply_remote_op(&mut l, &mut lc, &img_ts).unwrap(), Outcome::Applied);
    }

    /// typed poison 分型在源头钉死(epoch-plan §4):依赖未到 = DependencyMissing(挂起
    /// 自愈);词汇表外 = UnsupportedVocab(版本偏斜,挂起等升级);已知词汇下的非法 =
    /// InvalidOp(毒 op,工序2 起持久隔离)。分型错位的代价:毒 op 被当版本偏斜永久
    /// 挂起空转,或依赖未到被隔离误杀——所以型别本身是行为契约,必须锚死。
    #[test]
    fn op_errors_are_typed_at_source() {
        let (mut l, mut lc) = fresh();
        // 依赖未到:set_field 先于 create(行缺失且无墓碑)。
        let orphan = mk(&remote_hlc(FUTURE_MS, 0), "item", "01NOSUCHITEM0000000000000X", "set_field",
            json!({"field": "content", "value": "无主"}));
        assert!(matches!(apply_remote_op(&mut l, &mut lc, &orphan),
            Err(OpError::DependencyMissing(_))), "行缺失无墓碑必须归型 DependencyMissing");
        // 词汇表外:未知 kind / 未知 set_field 字段(将来版本的新词汇,旧端挂起等升级)。
        let new_kind = mk(&remote_hlc(FUTURE_MS, 1), "item", "X", "brand_new_kind", json!({}));
        assert!(matches!(apply_remote_op(&mut l, &mut lc, &new_kind),
            Err(OpError::UnsupportedVocab(_))), "未知 kind 必须归型 UnsupportedVocab");
        let item = notes::capture(&mut l, &mut lc, "分型锚点").unwrap();
        let new_field = mk(&remote_hlc(FUTURE_MS, 2), "item", &item, "set_field",
            json!({"field": "brand_new_field", "value": 1}));
        assert!(matches!(apply_remote_op(&mut l, &mut lc, &new_field),
            Err(OpError::UnsupportedVocab(_))), "未知字段必须归型 UnsupportedVocab");
        // 毒 op:严格纪元删掉的三形态(int position / 缺 observed / 缺 sha256)与
        // 已知但禁 set 的史实字段,全部 InvalidOp。
        let int_pos = mk(&remote_hlc(FUTURE_MS, 3), "item", &item, "set_field",
            json!({"field": "position", "value": 7}));
        assert!(matches!(apply_remote_op(&mut l, &mut lc, &int_pos),
            Err(OpError::InvalidOp(_))), "int position(严格纪元)必须归型 InvalidOp");
        let no_sha = mk(&remote_hlc(FUTURE_MS, 4), "image", "01NOSHAIMG00000000000000X", "image_add",
            json!({"item_id": item, "seq": 1, "mime": "image/png", "bytes": 8}));
        assert!(matches!(apply_remote_op(&mut l, &mut lc, &no_sha),
            Err(OpError::InvalidOp(_))), "缺 sha256(严格纪元)必须归型 InvalidOp");
        let set_born = mk(&remote_hlc(FUTURE_MS, 5), "item", &item, "set_field",
            json!({"field": "born_stage", "value": "todo"}));
        assert!(matches!(apply_remote_op(&mut l, &mut lc, &set_born),
            Err(OpError::InvalidOp(_))), "set born_stage(史实禁改)必须归型 InvalidOp");
    }

    /// `born_stage: null` 是协议正式词汇(epoch-plan §2.3 收编):纪元压实基线的
    /// create 是现值快照——stage = 压实时刻现值(可 ≠ born_stage)、born_stage = 史实
    /// (pre-0018 行为 null,「未知不回填」)。live 回放必须落行(0025 的回放豁免放行
    /// 0018 出生守护),行上 born_stage 为 NULL、stage 为现值。
    #[test]
    fn create_with_null_born_stage_is_first_class() {
        let (mut l, mut lc) = fresh();
        let op = mk(&remote_hlc(FUTURE_MS, 0), "item", "01NULLBORNITEM0000000000X", "create",
            json!({"content": "压实基线行", "stage": "done", "created_at": "2026-01-01T00:00:00Z",
                   "born_stage": null, "due_on": null, "priority": null, "position": null}));
        assert_eq!(apply_remote_op(&mut l, &mut lc, &op).unwrap(), Outcome::Applied);
        let (stage, born): (String, Option<String>) = l
            .query_row(
                "SELECT stage, born_stage FROM items WHERE id = '01NULLBORNITEM0000000000X'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap();
        assert_eq!(stage, "done", "stage = 压实时刻现值");
        assert_eq!(born, None, "born_stage 保持 NULL(未知不回填,不造假史实)");
        // 值域仍然封死:null 之外只有 stage 六枚举。
        let bad = mk(&remote_hlc(FUTURE_MS, 1), "item", "01BADBORNITEM00000000000X", "create",
            json!({"content": "x", "stage": "inbox", "created_at": "t2",
                   "born_stage": 42, "due_on": null, "priority": null, "position": null}));
        assert!(matches!(apply_remote_op(&mut l, &mut lc, &bad), Err(OpError::InvalidOp(_))),
            "born_stage 非枚举非 null 必须拒");
    }

    // ---- 豁免只对回放,单机守护原样 -----------------------------------------------------

    #[test]
    fn sealed_guards_exempt_for_replay_but_hold_locally() {
        let (mut l, mut lc) = fresh();
        let id = task::create(&mut l, &mut lc, "并发归档场景", None, None, None, None, &crate::board::gate::DETACHED).unwrap();
        // 远端在它 done 时合法归档;本地此刻 stage 还是 todo(LWW 并发的常态)。
        // seal_only_done 若不豁免,这条合法 op 会被本地瞬时状态拒掉 → 两端分叉。
        let seal = mk(&remote_hlc(FUTURE_MS, 0), "item", &id, "set_field",
            json!({"field": "sealed_at", "value": "2026-07-07T08:00:00Z"}));
        assert_eq!(apply_remote_op(&mut l, &mut lc, &seal).unwrap(), Outcome::Applied);

        // sealed 行上更高 HLC 的远端编辑必须落地(sealed_frozen 豁免)。
        let edit = mk(&remote_hlc(FUTURE_MS, 1), "item", &id, "set_field",
            json!({"field": "content", "value": "归档后远端改的标题"}));
        assert_eq!(apply_remote_op(&mut l, &mut lc, &edit).unwrap(), Outcome::Applied);

        // 单机路径:同样的写在守护下照样 ABORT(标志表是空的)。
        assert!(l.execute("UPDATE items SET content='本地想改' WHERE id=?1", [&id]).is_err(),
            "sealed_frozen 对本地写照拦");
        assert!(l.execute("DELETE FROM items WHERE id=?1", [&id]).is_err(),
            "sealed_no_delete 对本地删照拦");
    }

    #[test]
    fn coupling_guards_exempt_midstate_but_hold_locally() {
        let (mut r, mut rc) = fresh();
        let id = notes::capture(&mut r, &mut rc, "远端转待办").unwrap();
        notes::promote_to_task(&mut r, &mut rc, &id, "远端转待办", None, &crate::board::gate::DETACHED).unwrap();
        let ops = all_ops(&r);
        // promote 发射 stage 在前、position 在后(oplog::item_set 按字段序取号)——
        // 逐 op 回放必然经过「stage=todo 而 position 仍 NULL」的中间态,0021 的表 CHECK
        // 会当场炸;0022 降级 + 豁免后必须走得通,终态与远端一致。
        let (mut l, mut lc) = fresh();
        feed_all(&mut l, &mut lc, &ops);
        assert_eq!(fingerprint(&l, ITEMS_FP), fingerprint(&r, ITEMS_FP), "终态收敛");

        // 单机路径的耦合守护原样:灵感态带 position / 任务态丢 position 都被拒。
        let (stage, position): (String, Option<String>) = l
            .query_row("SELECT stage, position FROM items WHERE id=?1", [&id], |row| {
                Ok((row.get(0)?, row.get(1)?))
            })
            .unwrap();
        assert_eq!((stage.as_str(), position.is_some()), ("todo", true));
        assert!(l.execute("UPDATE items SET position=NULL WHERE id=?1", [&id]).is_err(),
            "任务态丢排序键,本地照拦");
        assert!(
            l.execute(
                "INSERT INTO items (id, content, stage, created_at, updated_at, born_stage, due_on) \
                 VALUES ('X1', 'x', 'inbox', 't', 't', 'inbox', '2026-07-10')",
                []
            )
            .is_err(),
            "灵感态带 due,本地照拦"
        );
    }

    // ---- link 的 OR-set ---------------------------------------------------------------

    #[test]
    fn or_set_concurrent_add_survives_unseen_remove() {
        let (mut l, mut lc) = fresh();
        let item = notes::capture(&mut l, &mut lc, "条目").unwrap();
        let topic = notes::create_topic(&mut l, &mut lc, "标签").unwrap();
        // 本地打上标签(真实发射 link_add)。
        notes::file_to_topic(&mut l, &mut lc, &item, Some(topic.as_str()), None).unwrap();
        let link_id = format!("{item}:{topic}");

        // 远端并发 remove:它只见过自己那边的 add(observed 不含本地这枚)——本地 add 存活。
        let rm_blind = mk(&remote_hlc(FUTURE_MS, 0), "link", &link_id, "link_remove",
            json!({"item_id": item, "topic_id": topic, "observed": ["01FAKEREMOTEADD0000000000X"]}));
        assert_eq!(apply_remote_op(&mut l, &mut lc, &rm_blind).unwrap(), Outcome::Applied);
        let linked: i64 = l
            .query_row("SELECT COUNT(*) FROM item_topic WHERE item_id=?1", [&item], |r| r.get(0))
            .unwrap();
        assert_eq!(linked, 1, "remove 只删它见过的 add,并发 add 活下来");

        // 远端补收到本地 add 后再 remove(observed 覆盖它)——这次删掉。
        let local_add_id: String = l
            .query_row(
                "SELECT op_id FROM oplog WHERE entity='link' AND entity_id=?1 AND kind='link_add'",
                [&link_id],
                |r| r.get(0),
            )
            .unwrap();
        let rm_seen = mk(&remote_hlc(FUTURE_MS, 1), "link", &link_id, "link_remove",
            json!({"item_id": item, "topic_id": topic, "observed": [local_add_id]}));
        assert_eq!(apply_remote_op(&mut l, &mut lc, &rm_seen).unwrap(), Outcome::Applied);
        let linked: i64 = l
            .query_row("SELECT COUNT(*) FROM item_topic WHERE item_id=?1", [&item], |r| r.get(0))
            .unwrap();
        assert_eq!(linked, 0, "observed 覆盖全部 add 后,行删除");
    }

    #[test]
    fn or_set_remove_before_add_is_sticky_and_readd_lives() {
        // 远端库:打标签 → 去标签 → 再打(第二枚 add 是新 op_id,不被旧 remove 的
        // observed 覆盖)。本地乱序喂:remove 先于它 observed 的 add——最终 link 必须在。
        let (mut r, mut rc) = fresh();
        let item = notes::capture(&mut r, &mut rc, "条目").unwrap();
        let topic = notes::create_topic(&mut r, &mut rc, "标签").unwrap();
        notes::file_to_topic(&mut r, &mut rc, &item, Some(topic.as_str()), None).unwrap();
        r.execute("DELETE FROM item_topic WHERE item_id=?1", [&item]).unwrap();
        oplog::link_remove(&r, &mut rc, &item, &topic).unwrap();
        repo::link_item_topic(&r, &item, &topic).unwrap();
        oplog::link_add(&r, &mut rc, &item, &topic).unwrap();

        let mut ops = all_ops(&r);
        // 把该 link 的 remove 挪到它 observed 的第一枚 add 之前(创建类 op 保持最前)。
        let rm_at = ops.iter().position(|o| o.kind == "link_remove").unwrap();
        let add_at = ops.iter().position(|o| o.kind == "link_add").unwrap();
        assert!(add_at < rm_at);
        ops.swap(add_at, rm_at);

        let (mut l, mut lc) = fresh();
        feed_all(&mut l, &mut lc, &ops);
        // remove 先到:它 observed 的第一枚 add 后到即死;第二枚 add(remove 没见过)存活。
        let linked: i64 = l
            .query_row("SELECT COUNT(*) FROM item_topic WHERE item_id=?1", [&item], |r| r.get(0))
            .unwrap();
        assert_eq!(linked, 1, "去了又打回:第二枚 add 存活,link 在");
        assert_eq!(fingerprint(&l, LINKS_FP), fingerprint(&r, LINKS_FP), "乱序后仍与远端收敛");
    }

    // ---- 判定的 entity 隔离 / image / 水位 / 拒收 --------------------------------------

    #[test]
    fn entity_scope_prevents_ulid_crosstalk() {
        // 手工造同一枚 id 的 item 与 topic(真实 ULID 不会撞,判定查询若丢了 entity
        // 谓词,这里就串扰):topic 的 tombstone 绝不能压制同 id 的 item。
        let (mut l, mut lc) = fresh();
        let shared = "01SAMEIDSAMEIDSAMEIDSAMEIX";
        let c_item = mk(&remote_hlc(FUTURE_MS, 0), "item", shared, "create",
            json!({"content": "同号条目", "stage": "inbox", "created_at": "2026-07-07T00:00:00Z",
                   "born_stage": "inbox", "due_on": null, "priority": null, "position": null}));
        let c_topic = mk(&remote_hlc(FUTURE_MS, 1), "topic", shared, "create",
            json!({"title": "同号标签", "created_at": "2026-07-07T00:00:00Z"}));
        let ts_topic = mk(&remote_hlc(FUTURE_MS, 2), "topic", shared, "tombstone", json!({}));
        feed_all(&mut l, &mut lc, &[c_item, c_topic, ts_topic]);

        assert!(row_exists(&l, "items", shared).unwrap(), "item 不被同号 topic 的墓碑波及");
        assert!(!row_exists(&l, "topics", shared).unwrap());
        let edit = mk(&remote_hlc(FUTURE_MS, 3), "item", shared, "set_field",
            json!({"field": "content", "value": "还活着"}));
        assert_eq!(apply_remote_op(&mut l, &mut lc, &edit).unwrap(), Outcome::Applied);
    }

    #[test]
    fn image_add_pushes_seq_watermark_without_row() {
        let (mut l, mut lc) = fresh();
        let item = notes::capture(&mut l, &mut lc, "带图条目").unwrap();
        // 远端已用到「图3」(删过前两张):本地水位必须一步推到 3。
        let add = mk(&remote_hlc(FUTURE_MS, 0), "image", "01REMOTEIMG00000000000000X", "image_add",
            json!({"item_id": item, "seq": 3, "mime": "image/png", "bytes": 8, "sha256": TEST_SHA}));
        assert_eq!(apply_remote_op(&mut l, &mut lc, &add).unwrap(), Outcome::Applied);
        let (rows, last): (i64, i64) = (
            l.query_row("SELECT COUNT(*) FROM item_image", [], |r| r.get(0)).unwrap(),
            l.query_row("SELECT last_seq FROM item_image_counter WHERE item_id=?1", [&item], |r| r.get(0)).unwrap(),
        );
        assert_eq!((rows, last), (0, 3), "不建行,只推水位");
        // 本地随后取号从 4 起——「图N」跨端永不复用。
        let next = repo::next_image_seq(&l, &item).unwrap();
        assert_eq!(next, 4);
        // 低 seq 的旧 op 后到:水位不倒退(max 语义)。
        let add_old = mk(&remote_hlc(FUTURE_MS, 1), "image", "01REMOTEIMG00000000000001X", "image_add",
            json!({"item_id": item, "seq": 1, "mime": "image/png", "bytes": 8, "sha256": TEST_SHA}));
        apply_remote_op(&mut l, &mut lc, &add_old).unwrap();
        let last: i64 = l
            .query_row("SELECT last_seq FROM item_image_counter WHERE item_id=?1", [&item], |r| r.get(0))
            .unwrap();
        assert_eq!(last, 4, "包含本地取号在内的高水位不被旧 op 拉低");
    }

    #[test]
    fn observe_makes_local_ticks_dominate_replayed_hlc() {
        let (mut l, mut lc) = fresh();
        let c_item = mk(&remote_hlc(FUTURE_MS, 5), "item", "01OBSERVEITEM000000000000X", "create",
            json!({"content": "未来的 op", "stage": "inbox", "created_at": "2026-07-07T00:00:00Z",
                   "born_stage": "inbox", "due_on": null, "priority": null, "position": null}));
        apply_remote_op(&mut l, &mut lc, &c_item).unwrap();
        let next = lc.tick(&l).unwrap().encode();
        assert!(next.as_str() > remote_hlc(FUTURE_MS, 5).as_str(),
            "回放后本地取号严格支配一切已见({next})");
    }

    #[test]
    fn rejects_bad_ops_without_side_effects() {
        let (mut l, mut lc) = fresh();
        let n0 = oplog_rows(&l);

        // 非法词汇 / 非法 HLC / set_field 先于 create(无 tombstone)——全拒收。
        let bad_vocab = mk(&remote_hlc(FUTURE_MS, 0), "link", "a:b", "set_field", json!({}));
        assert!(apply_remote_op(&mut l, &mut lc, &bad_vocab).is_err());
        let mut bad_hlc = mk(&remote_hlc(FUTURE_MS, 1), "item", "X", "tombstone", json!({}));
        bad_hlc.hlc = "不是时间戳".into();
        assert!(apply_remote_op(&mut l, &mut lc, &bad_hlc).is_err());
        let orphan = mk(&remote_hlc(FUTURE_MS, 2), "item", "01NOSUCHITEM0000000000000X", "set_field",
            json!({"field": "content", "value": "无主"}));
        assert!(apply_remote_op(&mut l, &mut lc, &orphan).is_err(), "行缺失且无墓碑 = 依赖未到,Err 交引擎挂起");
        let bad_field = mk(&remote_hlc(FUTURE_MS, 3), "item", "01NOSUCHITEM0000000000000X", "create",
            json!({"content": "x", "stage": "inbox", "created_at": "t",
                   "born_stage": "inbox", "due_on": 7, "priority": null, "position": null}));
        assert!(apply_remote_op(&mut l, &mut lc, &bad_field).is_err(), "payload 类型不对 = 拒收");
        assert_eq!(oplog_rows(&l), n0, "拒收的 op 一概不记账(事务整体回滚)");

        // link 的形状洞(codex 二轮):entity_id 与 payload 不一致 / observed 含非字符串。
        let item = notes::capture(&mut l, &mut lc, "有主条目").unwrap();
        let topic = notes::create_topic(&mut l, &mut lc, "有主标签").unwrap();
        let n1 = oplog_rows(&l);
        let mismatched = mk(&remote_hlc(FUTURE_MS, 4), "link", "别的:配对", "link_add",
            json!({"item_id": item, "topic_id": topic}));
        assert!(apply_remote_op(&mut l, &mut lc, &mismatched).is_err(), "entity_id 与 payload 不一致 = 拒收");
        let null_observed = mk(&remote_hlc(FUTURE_MS, 5), "link", &format!("{item}:{topic}"), "link_remove",
            json!({"item_id": item, "topic_id": topic, "observed": [null]}));
        assert!(apply_remote_op(&mut l, &mut lc, &null_observed).is_err(),
            "observed 含 null = 拒收(否则 SQL 三值逻辑误杀全部 add)");
        let missing_observed = mk(&remote_hlc(FUTURE_MS, 7), "link", &format!("{item}:{topic}"), "link_remove",
            json!({"item_id": item, "topic_id": topic}));
        assert!(apply_remote_op(&mut l, &mut lc, &missing_observed).is_err(),
            "缺 observed = 拒收(post-70 发射恒带;遗留形态只随引导快照导入,codex 复审②)");
        let bad_mime = mk(&remote_hlc(FUTURE_MS, 6), "image", "01BADMIMEIMG0000000000000X", "image_add",
            json!({"item_id": item, "seq": 1, "mime": "text/html", "bytes": 8, "sha256": TEST_SHA}));
        assert!(apply_remote_op(&mut l, &mut lc, &bad_mime).is_err(), "mime 不在白名单 = 拒收");
        assert_eq!(oplog_rows(&l), n1, "坏 link/image op 不记账");

        assert_eq!(flag_rows(&l), 0, "Err 路径回滚,标志不泄漏");
    }

    // ---- 「图N」并发撞号:顺延纯函数 / 翻案 / 正文修正 ---------------------------------

    #[test]
    fn rewrite_image_refs_matches_whole_numbers_and_swaps_atomically() {
        let map: HashMap<i64, i64> = [(3, 5)].into();
        assert_eq!(
            rewrite_image_refs("见图3与图30,另见图03", &map).as_deref(),
            Some("见图5与图30,另见图5"),
            "整词命中(图03 按数值也是图3,改写成规范形),图30 不动"
        );
        // 3→4 与 4→5 并存:单遍替换,原文的图3 绝不被二次改到 5。
        let chain: HashMap<i64, i64> = [(3, 4), (4, 5)].into();
        assert_eq!(rewrite_image_refs("图3、图4、图5", &chain).as_deref(), Some("图4、图5、图5"));
        assert_eq!(rewrite_image_refs("无引用,图 与 图abc 不算", &map), None, "无命中返回 None");
    }

    #[test]
    fn referenced_image_seqs_agrees_with_rewrite_semantics() {
        // 提取器与改写器同一份匹配语义(cross-space-move M3):图03≡3、图30≠3、
        // 「图」后无数字不算、多处引用全收。
        let seqs = referenced_image_seqs("见图3与图30,另见图03;图 与 图abc 不算");
        assert_eq!(seqs, HashSet::from([3, 30]));
        assert!(referenced_image_seqs("纯文字").is_empty());
        // 与 rewrite 的命中判定一致:凡 rewrite 会改的号,提取器必报;不改的(30)也在
        // 集合里——预检语义是「引用了哪些号」,比改写更宽(引用存在即须被现存图覆盖)。
        let map: HashMap<i64, i64> = [(3, 5)].into();
        assert!(rewrite_image_refs("见图3与图30,另见图03", &map).is_some());
        assert!(seqs.contains(&3) && seqs.contains(&30));
    }

    #[test]
    fn image_seq_collision_remote_higher_defers_remote_and_local_row_stays() {
        // 本地先取到图1(hlc 小,保号);远端并发的图1(hlc 大)顺延——本地行不动,
        // counter 推到顺延号,本地随后取号从顺延号之后继续。
        let (mut l, mut lc) = fresh();
        let item = notes::capture(&mut l, &mut lc, "带图条目").unwrap();
        let (local_img, s) = images::attach(&mut l, &mut lc, &item, &[1], "image/png").unwrap();
        assert_eq!(s, 1);
        let add = mk(&remote_hlc(FUTURE_MS, 0), "image", "01REMOTEIMGA0000000000000X", "image_add",
            json!({"item_id": item, "seq": 1, "mime": "image/png", "bytes": 8, "sha256": TEST_SHA}));
        assert_eq!(apply_remote_op(&mut l, &mut lc, &add).unwrap(), Outcome::Applied,
            "顺延的是远端图(本地无行),不算本地翻案");
        let row_seq: i64 = l
            .query_row("SELECT seq FROM item_image WHERE id=?1", [&local_img], |r| r.get(0))
            .unwrap();
        assert_eq!(row_seq, 1, "保号方的行原样");
        let counter: i64 = l
            .query_row("SELECT last_seq FROM item_image_counter WHERE item_id=?1", [&item], |r| r.get(0))
            .unwrap();
        assert_eq!(counter, 2, "counter 覆盖远端图的顺延号");
        let (_i3, s3) = images::attach(&mut l, &mut lc, &item, &[2], "image/png").unwrap();
        assert_eq!(s3, 3, "本地随后取号跳过双方已用的一切编号");
    }

    #[test]
    fn image_seq_collision_local_higher_renumbers_row_and_rewrites_content() {
        // 远端图1 的 hlc 更小(它保号):本地图1 翻案顺延成图2,行 seq 改写(回放豁免、
        // 只许改 seq),本机背书的正文「见图1」同步修正为「见图2」,旧文进编辑历史,
        // 修正走真正的 content set_field op(各端由它收敛)。
        let (mut l, mut lc) = fresh();
        let item = notes::capture(&mut l, &mut lc, "初稿").unwrap();
        let (local_img, _) = images::attach(&mut l, &mut lc, &item, &[1], "image/png").unwrap();
        notes::edit(&mut l, &mut lc, &item, "详见图1,勿删").unwrap();
        let revs_before: i64 = l
            .query_row("SELECT COUNT(*) FROM item_revisions WHERE item_id=?1", [&item], |r| r.get(0))
            .unwrap();

        // 远端 add 的 hlc 用 1970 纪元:恒小于本地一切(并发离线取号的极端形态)。
        let add = mk(&remote_hlc(1_000, 0), "image", "01REMOTEIMGB0000000000000X", "image_add",
            json!({"item_id": item, "seq": 1, "mime": "image/png", "bytes": 8, "sha256": TEST_SHA}));
        let out = apply_remote_op(&mut l, &mut lc, &add).unwrap();
        assert_eq!(out, Outcome::RenumberedLocalImages {
            renumbered: vec![(local_img.clone(), 1, 2)],
            content_rewritten: true,
        });
        let (row_seq, content): (i64, String) = l
            .query_row(
                "SELECT i.seq, t.content FROM item_image i JOIN items t ON t.id = i.item_id \
                 WHERE i.id = ?1",
                [&local_img],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap();
        assert_eq!((row_seq, content.as_str()), (2, "详见图2,勿删"));
        let revs_after: i64 = l
            .query_row("SELECT COUNT(*) FROM item_revisions WHERE item_id=?1", [&item], |r| r.get(0))
            .unwrap();
        assert_eq!(revs_after, revs_before + 1, "修正 UPDATE 照常把旧文归档进历史");
        // 修正 op 真实入账,是 content 的新胜者(hlc 支配一切已见)。
        let fix_ops: i64 = l
            .query_row(
                "SELECT COUNT(*) FROM oplog WHERE entity='item' AND entity_id=?1 \
                 AND kind='set_field' AND json_extract(payload,'$.field')='content' \
                 AND json_extract(payload,'$.value')='详见图2,勿删'",
                [&item],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(fix_ops, 1, "正文修正必须有 op 背书");
        // 单机守护未松动:回放事务之外照样禁改图行。
        assert!(l.execute("UPDATE item_image SET seq = 9 WHERE id = ?1", [&local_img]).is_err(),
            "trg_item_image_immutable 对本地写照拦");
    }

    #[test]
    fn image_seq_chain_renumber_moves_multiple_rows_without_unique_clash() {
        // 链式翻案:本地图1、图2 在场,远端更早的图1 到达——本地图1 顶到 2、图2 顶到 3,
        // 降序改行不撞 UNIQUE(item_id, seq)。
        let (mut l, mut lc) = fresh();
        let item = notes::capture(&mut l, &mut lc, "链式").unwrap();
        let (img_a, _) = images::attach(&mut l, &mut lc, &item, &[1], "image/png").unwrap();
        let (img_b, _) = images::attach(&mut l, &mut lc, &item, &[2], "image/png").unwrap();
        let add = mk(&remote_hlc(1_000, 0), "image", "01REMOTEIMGC0000000000000X", "image_add",
            json!({"item_id": item, "seq": 1, "mime": "image/png", "bytes": 8, "sha256": TEST_SHA}));
        let out = apply_remote_op(&mut l, &mut lc, &add).unwrap();
        assert_eq!(out, Outcome::RenumberedLocalImages {
            renumbered: vec![(img_b.clone(), 2, 3), (img_a.clone(), 1, 2)],
            content_rewritten: false,
        });
        let seqs: Vec<i64> = {
            let mut stmt = l
                .prepare("SELECT seq FROM item_image WHERE item_id = ?1 ORDER BY seq")
                .unwrap();
            let rows = stmt.query_map([&item], |r| r.get(0)).unwrap();
            rows.collect::<rusqlite::Result<_>>().unwrap()
        };
        assert_eq!(seqs, vec![2, 3]);
        let counter: i64 = l
            .query_row("SELECT last_seq FROM item_image_counter WHERE item_id=?1", [&item], |r| r.get(0))
            .unwrap();
        assert_eq!(counter, 3);
    }

    #[test]
    fn content_from_another_device_is_never_rewritten() {
        // content 的 LWW 胜者出自别机:那段文本里的「图1」指写作者视野的图(按同一纯
        // 函数分配,全局一致),本机翻案时不代改。
        let (mut l, mut lc) = fresh();
        let item = notes::capture(&mut l, &mut lc, "本机初稿").unwrap();
        images::attach(&mut l, &mut lc, &item, &[1], "image/png").unwrap();
        let remote_edit = mk(&remote_hlc(FUTURE_MS, 0), "item", &item, "set_field",
            json!({"field": "content", "value": "远端说:见图1"}));
        assert_eq!(apply_remote_op(&mut l, &mut lc, &remote_edit).unwrap(), Outcome::Applied);

        let add = mk(&remote_hlc(1_000, 0), "image", "01REMOTEIMGD0000000000000X", "image_add",
            json!({"item_id": item, "seq": 1, "mime": "image/png", "bytes": 8, "sha256": TEST_SHA}));
        let out = apply_remote_op(&mut l, &mut lc, &add).unwrap();
        assert!(matches!(&out, Outcome::RenumberedLocalImages { content_rewritten: false, .. }),
            "翻案照做,文本不动:{out:?}");
        let content: String =
            l.query_row("SELECT content FROM items WHERE id=?1", [&item], |r| r.get(0)).unwrap();
        assert_eq!(content, "远端说:见图1");
    }

    #[test]
    fn content_written_before_the_image_existed_is_not_rewritten() {
        // 正文写于贴图之前(「见图1」是前瞻引用,写时那张图还不存在):图被顺延也不改
        // 这段文本——add 晚于 content 胜者,过滤条挡下(codex 抓的洞)。
        let (mut l, mut lc) = fresh();
        let item = notes::capture(&mut l, &mut lc, "先写:见图1").unwrap();
        let (local_img, _) = images::attach(&mut l, &mut lc, &item, &[1], "image/png").unwrap();
        let add = mk(&remote_hlc(1_000, 0), "image", "01REMOTEIMGE0000000000000X", "image_add",
            json!({"item_id": item, "seq": 1, "mime": "image/png", "bytes": 8, "sha256": TEST_SHA}));
        let out = apply_remote_op(&mut l, &mut lc, &add).unwrap();
        assert_eq!(out, Outcome::RenumberedLocalImages {
            renumbered: vec![(local_img, 1, 2)],
            content_rewritten: false,
        });
        let content: String =
            l.query_row("SELECT content FROM items WHERE id=?1", [&item], |r| r.get(0)).unwrap();
        assert_eq!(content, "先写:见图1", "前瞻引用保持原样,宁提示不改错");
    }

    #[test]
    fn duplicate_image_add_and_mismatched_tombstone_are_rejected() {
        let (mut l, mut lc) = fresh();
        let item = notes::capture(&mut l, &mut lc, "宿主").unwrap();
        let (local_img, _) = images::attach(&mut l, &mut lc, &item, &[1], "image/png").unwrap();
        let n0 = oplog_rows(&l);
        // 同一 image_id 的第二条 add(不同 op_id):纯函数会把它当两张图,拒收。
        let dup = mk(&remote_hlc(FUTURE_MS, 0), "image", &local_img, "image_add",
            json!({"item_id": item, "seq": 7, "mime": "image/png", "bytes": 8, "sha256": TEST_SHA}));
        assert!(apply_remote_op(&mut l, &mut lc, &dup).is_err());
        // tombstone 声称的宿主与 add 不一致:两条 op 各说各话,拒收。
        let bad_ts = mk(&remote_hlc(FUTURE_MS, 1), "image", &local_img, "image_tombstone",
            json!({"item_id": "01SOMEOTHERITEM0000000000X"}));
        assert!(apply_remote_op(&mut l, &mut lc, &bad_ts).is_err());
        assert_eq!(oplog_rows(&l), n0, "拒收的 op 不记账");
        assert_eq!(flag_rows(&l), 0);
    }

    #[test]
    fn replaying_same_op_id_with_different_content_is_rejected_not_already_seen() {
        // codex 四轮:AlreadySeen 的判定必须比完整 op——同 op_id 异内容当幂等吞掉
        // 就是静默分叉,这里要响亮拒收(引擎层同款判定另有冻结)。
        let (mut l, mut lc) = fresh();
        let real = mk(&remote_hlc(1_000, 0), "topic", "01TOPICSAMEID000000000000X", "create",
            json!({"title": "原始", "created_at": "2026-07-08T00:00:00Z"}));
        assert_eq!(apply_remote_op(&mut l, &mut lc, &real).unwrap(), Outcome::Applied);
        assert_eq!(apply_remote_op(&mut l, &mut lc, &real).unwrap(), Outcome::AlreadySeen,
            "逐字段全同 = 真重传,幂等");
        let mut tampered = real;
        tampered.payload = json!({"title": "被改写", "created_at": "2026-07-08T00:00:00Z"});
        assert!(apply_remote_op(&mut l, &mut lc, &tampered).is_err(),
            "同 op_id 异内容 = 拒收,不许装 AlreadySeen");
        let title: String = l
            .query_row("SELECT title FROM topics WHERE id = '01TOPICSAMEID000000000000X'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(title, "原始");
    }

    #[test]
    fn image_add_rejects_missing_sha_and_mismatched_preceding_tombstone() {
        // codex 二轮 #7:op 通道上的 add 必带合法 sha256(旧无 hash op 只该走引导快照);
        // codex 二轮 #2:乱序先到的 tombstone 若声称别的宿主,后到的合法 add 会被它
        // 永久压死且不进缺字节清单——两条 op 各说各话 = 拒收,不静默丢图。
        let (mut l, mut lc) = fresh();
        let item = notes::capture(&mut l, &mut lc, "宿主").unwrap();
        let n0 = oplog_rows(&l);
        let no_sha = mk(&remote_hlc(FUTURE_MS, 0), "image", "01IMGNOSHA000000000000000X", "image_add",
            json!({"item_id": item, "seq": 1, "mime": "image/png", "bytes": 8}));
        assert!(apply_remote_op(&mut l, &mut lc, &no_sha).is_err(), "缺 sha256 = 拒收");
        let bad_sha = mk(&remote_hlc(FUTURE_MS, 1), "image", "01IMGNOSHA000000000000000X", "image_add",
            json!({"item_id": item, "seq": 1, "mime": "image/png", "bytes": 8, "sha256": "ABC"}));
        assert!(apply_remote_op(&mut l, &mut lc, &bad_sha).is_err(), "sha256 形态非法 = 拒收");
        let huge = mk(&remote_hlc(FUTURE_MS, 9), "image", "01IMGHUGE0000000000000000X", "image_add",
            json!({"item_id": item, "seq": 1, "mime": "image/png",
                "bytes": (crate::images::MAX_IMAGE_BYTES as i64) + 1, "sha256": TEST_SHA}));
        assert!(apply_remote_op(&mut l, &mut lc, &huge).is_err(),
            "声明 bytes 超上限 = 拒收(否则收端按声明攒块仍是无界内存)");
        assert_eq!(oplog_rows(&l), n0, "拒收不记账");

        // tombstone 先到(声称宿主是别人)→ 合法 add 后到:宿主对不上,拒收整条 add
        // (而不是 SuppressedByTombstone 静默压死)。
        let img = "01IMGTSFIRST0000000000000X";
        let ts = mk(&remote_hlc(FUTURE_MS, 2), "image", img, "image_tombstone",
            json!({"item_id": "01SOMEOTHERITEM0000000000X"}));
        assert_eq!(apply_remote_op(&mut l, &mut lc, &ts).unwrap(), Outcome::Applied, "无 add 在场的墓碑幂等收下");
        let add = mk(&remote_hlc(FUTURE_MS, 3), "image", img, "image_add",
            json!({"item_id": item, "seq": 1, "mime": "image/png", "bytes": 8, "sha256": TEST_SHA}));
        assert!(apply_remote_op(&mut l, &mut lc, &add).is_err(), "宿主与先到墓碑不一致 = 拒收");
        assert_eq!(flag_rows(&l), 0);
    }

    #[test]
    fn image_bytes_verify_then_build_row_dropped_for_dead_and_idempotent() {
        // 旁路字节到达(§5.4/72 契约):远端 image_add 应用后行不建;字节到 → 验货
        // (长度+sha256)建行、seq 取重算值;重复到达幂等;墓碑图丢字节不建行。
        let (mut l, mut lc) = fresh();
        let item = notes::capture(&mut l, &mut lc, "旁路宿主").unwrap();
        let data = [9u8, 8, 7, 6];
        let sha: String = {
            use sha2::{Digest, Sha256};
            Sha256::digest(data).iter().map(|b| format!("{b:02x}")).collect()
        };
        let img = "01REMOTEBYTES000000000000X";
        let add = mk(&remote_hlc(1_000, 0), "image", img, "image_add",
            json!({"item_id": item, "seq": 1, "mime": "image/webp", "bytes": 4, "sha256": sha}));
        assert_eq!(apply_remote_op(&mut l, &mut lc, &add).unwrap(), Outcome::Applied);
        // 长度不符 / sha 不符:拒,不建行。
        assert!(apply_image_bytes(&mut l, img, &[9, 8, 7]).is_err(), "长度必验");
        assert!(apply_image_bytes(&mut l, img, &[0, 0, 0, 0]).is_err(), "sha256 必验");
        // 验货过:建行,seq = 重算有效号,mime 取自 op。
        assert_eq!(apply_image_bytes(&mut l, img, &data).unwrap(), BytesOutcome::Applied { seq: 1 });
        let (seq, mime, got): (i64, String, Vec<u8>) = l
            .query_row("SELECT seq, mime, data FROM item_image WHERE id = ?1", [img], |r| {
                Ok((r.get(0)?, r.get(1)?, r.get(2)?))
            })
            .unwrap();
        assert_eq!((seq, mime.as_str(), got.as_slice()), (1, "image/webp", &data[..]));
        assert_eq!(
            apply_image_bytes(&mut l, img, &data).unwrap(),
            BytesOutcome::AlreadyPresent,
            "重复拉取幂等"
        );
        assert_eq!(flag_rows(&l), 0, "豁免标志绝不泄漏");
        // 墓碑先到的图:字节到达只配 Dropped,永不建行(72 契约:不为死图建行)。
        let img2 = "01REMOTEBYTES000000000000Y";
        let add2 = mk(&remote_hlc(2_000, 0), "image", img2, "image_add",
            json!({"item_id": item, "seq": 2, "mime": "image/png", "bytes": 4, "sha256": sha}));
        assert_eq!(apply_remote_op(&mut l, &mut lc, &add2).unwrap(), Outcome::Applied);
        let ts2 = mk(&remote_hlc(2_001, 0), "image", img2, "image_tombstone",
            json!({"item_id": item}));
        assert_eq!(apply_remote_op(&mut l, &mut lc, &ts2).unwrap(), Outcome::Applied);
        assert_eq!(apply_image_bytes(&mut l, img2, &data).unwrap(), BytesOutcome::Dropped);
        let rows: i64 = l
            .query_row("SELECT COUNT(*) FROM item_image WHERE id = ?1", [img2], |r| r.get(0))
            .unwrap();
        assert_eq!(rows, 0);
    }

    // ---- 0041 配图软删标记(image × set_field,image-trash-plan §3.2–§3.4) ----

    fn removed_at_of(conn: &Connection, img: &str) -> Option<String> {
        conn.query_row("SELECT removed_at FROM item_image WHERE id = ?1", [img], |r| r.get(0))
            .unwrap()
    }

    fn img_set(hlc: &str, img: &str, value: Value) -> RemoteOp {
        mk(hlc, "image", img, "set_field", json!({"field": "removed_at", "value": value}))
    }

    #[test]
    fn image_set_field_shape_exact_keys_known_field_rfc3339() {
        // shape 只判形态(§3.2):恰两键、字段白名单只有 removed_at、值 RFC3339 ∪ null。
        // 直接量 validate_op_shape —— 别经 apply,免得被后面的依赖前置代答(清单 13)。
        let ok_ts = img_set("h", "01IMG", json!("2026-10-12T08:00:00Z"));
        assert!(validate_op_shape(&ok_ts).is_ok());
        let ok_null = img_set("h", "01IMG", Value::Null);
        assert!(validate_op_shape(&ok_null).is_ok(), "null = 还原,合法");
        let extra = mk("h", "image", "01IMG", "set_field",
            json!({"field": "removed_at", "value": null, "item_id": "x"}));
        assert!(matches!(validate_op_shape(&extra), Err(OpError::InvalidOp(_))), "多一键 = 畸形");
        let missing = mk("h", "image", "01IMG", "set_field", json!({"field": "removed_at"}));
        assert!(matches!(validate_op_shape(&missing), Err(OpError::InvalidOp(_))), "少 value 键 = 畸形");
        let future = mk("h", "image", "01IMG", "set_field", json!({"field": "caption", "value": "x"}));
        assert!(
            matches!(validate_op_shape(&future), Err(OpError::UnsupportedVocab(_))),
            "将来的字段 = 版本偏斜,挂起等升级,不许打进隔离"
        );
        for bad in [json!("2026-10-12"), json!("昨天"), json!(1), json!(true)] {
            let op = img_set("h", "01IMG", bad.clone());
            assert!(matches!(validate_op_shape(&op), Err(OpError::InvalidOp(_))), "值域非法:{bad}");
        }
    }

    /// 本机建一个宿主 + 一枚远端 image_add(行不建,72 契约),返回 (宿主, 图, 字节)。
    fn remote_image_pending(l: &mut Connection, lc: &mut Clock, img: &str, wall: u64) -> (String, Vec<u8>) {
        let item = notes::capture(l, lc, "软删宿主").unwrap();
        let data = vec![3u8, 1, 4, 1, 5];
        let sha: String = {
            use sha2::{Digest, Sha256};
            Sha256::digest(&data).iter().map(|b| format!("{b:02x}")).collect()
        };
        let add = mk(&remote_hlc(wall, 0), "image", img, "image_add",
            json!({"item_id": item, "seq": 1, "mime": "image/png", "bytes": data.len(), "sha256": sha}));
        assert_eq!(apply_remote_op(l, lc, &add).unwrap(), Outcome::Applied);
        (item, data)
    }

    #[test]
    fn image_set_field_before_bytes_only_logs_then_row_born_with_winner() {
        // §3.4 第 4 序:set_field 先于字节到 = 只记账;字节到齐建行时 removed_at 取日志赢家,
        // 一条 INSERT 写定。两条 set 乱序到:赢家按 HLC,不按到达序。
        let (mut l, mut lc) = fresh();
        let img = "01IMGSETBEFOREBYTES00000X";
        let (_, data) = remote_image_pending(&mut l, &mut lc, img, FUTURE_MS);
        let late = img_set(&remote_hlc(FUTURE_MS, 5), img, json!("2026-10-12T09:00:00Z"));
        let early = img_set(&remote_hlc(FUTURE_MS, 3), img, Value::Null);
        assert_eq!(apply_remote_op(&mut l, &mut lc, &late).unwrap(), Outcome::Applied, "行未建 = 只记账");
        assert_eq!(apply_remote_op(&mut l, &mut lc, &early).unwrap(), Outcome::Applied);
        assert_eq!(apply_image_bytes(&mut l, img, &data).unwrap(), BytesOutcome::Applied { seq: 1 });
        assert_eq!(removed_at_of(&l, img).as_deref(), Some("2026-10-12T09:00:00Z"), "建行取 HLC 赢家");
        assert_eq!(flag_rows(&l), 0, "豁免标志绝不泄漏");
    }

    #[test]
    fn image_set_field_lww_on_existing_row() {
        // §3.4 第 5 / 6 序:行在时赢家 UPDATE,输家 LwwStale 只记账。
        let (mut l, mut lc) = fresh();
        let img = "01IMGSETLWW0000000000000X";
        let (_, data) = remote_image_pending(&mut l, &mut lc, img, FUTURE_MS);
        apply_image_bytes(&mut l, img, &data).unwrap();
        assert_eq!(removed_at_of(&l, img), None);
        let del = img_set(&remote_hlc(FUTURE_MS, 4), img, json!("2026-10-12T10:00:00Z"));
        assert_eq!(apply_remote_op(&mut l, &mut lc, &del).unwrap(), Outcome::Applied);
        assert_eq!(removed_at_of(&l, img).as_deref(), Some("2026-10-12T10:00:00Z"));
        let stale = img_set(&remote_hlc(FUTURE_MS, 2), img, Value::Null);
        assert_eq!(apply_remote_op(&mut l, &mut lc, &stale).unwrap(), Outcome::LwwStale);
        assert_eq!(removed_at_of(&l, img).as_deref(), Some("2026-10-12T10:00:00Z"), "输家不改行");
        let restore = img_set(&remote_hlc(FUTURE_MS, 6), img, Value::Null);
        assert_eq!(apply_remote_op(&mut l, &mut lc, &restore).unwrap(), Outcome::Applied);
        assert_eq!(removed_at_of(&l, img), None, "还原 = 赢家 null");
    }

    #[test]
    fn image_set_field_dependency_order_tombstone_parent_missing() {
        // §3.4 第 1–3 序,每格只由那一句决定(清单 13)。
        let (mut l, mut lc) = fresh();
        // ① 墓碑先到、add 未到:Suppressed(先于「有没有 add」判,⛔ 不许挂起)。
        let ts_img = "01IMGSETTSFIRST000000000X";
        let ts = mk(&remote_hlc(FUTURE_MS, 1), "image", ts_img, "image_tombstone",
            json!({"item_id": "01HOSTUNKNOWN00000000000X"}));
        assert_eq!(apply_remote_op(&mut l, &mut lc, &ts).unwrap(), Outcome::Applied);
        let s1 = img_set(&remote_hlc(FUTURE_MS, 2), ts_img, json!("2026-10-12T08:00:00Z"));
        assert_eq!(apply_remote_op(&mut l, &mut lc, &s1).unwrap(), Outcome::SuppressedByTombstone);
        // ② 无 add、无行、无墓碑:DependencyMissing 且不记账。
        let n0 = oplog_rows(&l);
        let s2 = img_set(&remote_hlc(FUTURE_MS, 3), "01IMGSETNOADD00000000000X", Value::Null);
        assert!(matches!(apply_remote_op(&mut l, &mut lc, &s2), Err(OpError::DependencyMissing(_))));
        assert_eq!(oplog_rows(&l), n0, "挂起不记账");
        // ③ add 在、宿主已墓碑:ParentGone。
        let pg_img = "01IMGSETPARENTGONE00000X1";
        let (host, _) = remote_image_pending(&mut l, &mut lc, pg_img, FUTURE_MS + 10);
        let item_ts = mk(&remote_hlc(FUTURE_MS + 10, 1), "item", &host, "tombstone", json!({}));
        assert_eq!(apply_remote_op(&mut l, &mut lc, &item_ts).unwrap(), Outcome::Applied);
        let s3 = img_set(&remote_hlc(FUTURE_MS + 10, 2), pg_img, json!("2026-10-12T08:00:00Z"));
        assert_eq!(apply_remote_op(&mut l, &mut lc, &s3).unwrap(), Outcome::ParentGone);
    }

    #[test]
    fn image_set_field_on_legacy_row_without_add_takes_host_from_row() {
        // 第 2 序的 legacy 分支:0020 前的无背书图(行在、日志无 add)被对端软删 —— 宿主取行上的,
        // 照常 LWW 落行;⛔ 不许挂起(那张图永远不会有 add,挂起 = 该 origin 永久停住)。
        let (mut l, mut lc) = fresh();
        let item = notes::capture(&mut l, &mut lc, "老图宿主").unwrap();
        let img = "01IMGLEGACY0000000000000X";
        repo::next_image_seq(&l, &item).unwrap();
        repo::insert_item_image(&l, img, &item, 1, &[1u8, 2], "image/png", None).unwrap();
        let s = img_set(&remote_hlc(FUTURE_MS, 1), img, json!("2026-10-12T08:00:00Z"));
        assert_eq!(apply_remote_op(&mut l, &mut lc, &s).unwrap(), Outcome::Applied);
        assert_eq!(removed_at_of(&l, img).as_deref(), Some("2026-10-12T08:00:00Z"));
    }

    #[test]
    fn image_set_field_older_than_its_add_is_refused_in_both_arrival_orders() {
        // 因果倒置(set_field 的 HLC 不晚于同图的 image_add)合法发射端造不出;boot 的
        // set-before-add 计数拒这种日志 ⇒ live 两种到达序都得拒(codex 实现审一弹 H1)。
        // ① set 先落账(legacy 分支:本机有行、无 add)→ 再来同 id、HLC 更晚的 add:add 拒。
        let (mut l, mut lc) = fresh();
        let item = notes::capture(&mut l, &mut lc, "老图宿主").unwrap();
        let img = "01IMGINVERTA000000000000X";
        repo::next_image_seq(&l, &item).unwrap();
        repo::insert_item_image(&l, img, &item, 1, &[1u8, 2], "image/png", None).unwrap();
        let set = img_set(&remote_hlc(FUTURE_MS, 1), img, json!("2026-10-12T08:00:00Z"));
        assert_eq!(apply_remote_op(&mut l, &mut lc, &set).unwrap(), Outcome::Applied);
        let add = mk(&remote_hlc(FUTURE_MS, 2), "image", img, "image_add",
            json!({"item_id": item, "seq": 1, "mime": "image/png", "bytes": 2, "sha256": TEST_SHA}));
        assert!(matches!(apply_remote_op(&mut l, &mut lc, &add), Err(OpError::InvalidOp(_))), "add 晚于已落账的 set = 拒");
        // ② add 先到 → 再来 HLC 更早的 set(即使图已有墓碑,也先判序):set 拒。
        let img2 = "01IMGINVERTB000000000000X";
        let (_, _) = remote_image_pending(&mut l, &mut lc, img2, FUTURE_MS + 100);
        let ts = mk(&remote_hlc(FUTURE_MS + 100, 5), "image", img2, "image_tombstone", json!({"item_id": add_host(&l, img2)}));
        assert_eq!(apply_remote_op(&mut l, &mut lc, &ts).unwrap(), Outcome::Applied);
        let early = img_set(&remote_hlc(FUTURE_MS + 50, 0), img2, Value::Null);
        assert!(matches!(apply_remote_op(&mut l, &mut lc, &early), Err(OpError::InvalidOp(_))), "早于 add 的 set = 拒(墓碑不豁免)");
    }

    fn add_host(conn: &Connection, img: &str) -> String {
        conn.query_row(
            "SELECT json_extract(payload, '$.item_id') FROM oplog WHERE entity = 'image' AND entity_id = ?1 AND kind = 'image_add'",
            [img],
            |r| r.get(0),
        )
        .unwrap()
    }

    #[test]
    fn mirror_image_remove_restore_purge_converge_both_ends() {
        // 双库端到端:A 贴图、B 收齐;A 删(进回收站)、B 并发还原 → 互喂后按 HLC 收敛;
        // 再 A 彻底删除 → 墓碑 sticky,B 的行随之消失、晚到的还原压不回来。
        let (mut a, mut ac) = fresh();
        let item = notes::capture(&mut a, &mut ac, "两端回收站").unwrap();
        let (img, _) = images::attach(&mut a, &mut ac, &item, &[7u8, 7, 7], "image/png").unwrap();
        let (mut b, mut bc) = fresh();
        feed_all(&mut b, &mut bc, &all_ops(&a));
        let data: Vec<u8> = a
            .query_row("SELECT data FROM item_image WHERE id = ?1", [&img], |r| r.get(0))
            .unwrap();
        apply_image_bytes(&mut b, &img, &data).unwrap();
        let seen: std::collections::HashSet<String> = all_ops(&b).into_iter().map(|o| o.op_id).collect();
        let fresh_ops = |c: &Connection, seen: &std::collections::HashSet<String>| -> Vec<RemoteOp> {
            all_ops(c).into_iter().filter(|o| !seen.contains(&o.op_id)).collect()
        };
        images::remove(&mut a, &mut ac, &img).unwrap();
        images::remove(&mut b, &mut bc, &img).unwrap();
        images::restore(&mut b, &mut bc, &img).unwrap(); // B 的还原 HLC 更大(B 后写)
        let a_new = fresh_ops(&a, &seen);
        let b_new = fresh_ops(&b, &seen);
        feed_all(&mut a, &mut ac, &b_new);
        feed_all(&mut b, &mut bc, &a_new);
        assert_eq!(removed_at_of(&a, &img), removed_at_of(&b, &img), "两端收敛到同一个赢家");
        // A 彻底删除要求图在回收站里:先删(按收敛后的状态),再销毁。
        if removed_at_of(&a, &img).is_none() {
            images::remove(&mut a, &mut ac, &img).unwrap();
        }
        let seen2: std::collections::HashSet<String> = all_ops(&b).into_iter().map(|o| o.op_id).collect();
        images::purge(&mut a, &mut ac, &img).unwrap();
        images::restore(&mut b, &mut bc, &img).unwrap_or(()); // B 并发:还原(若此刻已在用则跳过)
        let a_new = fresh_ops(&a, &seen2);
        let b_new = fresh_ops(&b, &seen2);
        feed_all(&mut b, &mut bc, &a_new);
        feed_all(&mut a, &mut ac, &b_new);
        for (c, who) in [(&a, "A"), (&b, "B")] {
            let rows: i64 = c
                .query_row("SELECT COUNT(*) FROM item_image WHERE id = ?1", [&img], |r| r.get(0))
                .unwrap();
            assert_eq!(rows, 0, "{who}:墓碑 sticky,并发还原压不回来");
        }
        let next = images::attach(&mut a, &mut ac, &item, &[1u8], "image/png").unwrap().1;
        assert_eq!(next, 2, "编号不复用");
    }

    #[test]
    fn mirror_concurrent_image_seq_converges_both_ends() {
        // 双库端到端:同一条目两端离线各贴一张图,都取到图1。互喂全量 op 后:hlc 小者
        // 保号,hlc 大者(带行的那端自己)翻案成图2 并修正自己的正文,行编号分配、
        // counter、content 三者两端收敛。
        let (mut a, mut ac) = fresh();
        let item = notes::capture(&mut a, &mut ac, "两端同贴").unwrap();
        let (mut b, mut bc) = fresh();
        feed_all(&mut b, &mut bc, &all_ops(&a));

        let (img_a, sa) = images::attach(&mut a, &mut ac, &item, &[0xA], "image/png").unwrap();
        // 把 B 的时钟推到 A 的 add 之后(模拟 B 端墙钟偏快),使 B 的并发取号 hlc 更大
        // ——撞号裁决因此确定:A 保号,B 顺延。图号 counter 不动,B 照样取到 1。
        let a_add_hlc: String = a
            .query_row("SELECT hlc FROM oplog WHERE entity='image' AND entity_id=?1", [&img_a], |r| r.get(0))
            .unwrap();
        bc.observe(&b, &Hlc::parse(&a_add_hlc).unwrap()).unwrap();
        let (img_b, sb) = images::attach(&mut b, &mut bc, &item, &[0xB], "image/png").unwrap();
        assert_eq!((sa, sb), (1, 1), "两端离线并发,各自都取到图1");
        notes::edit(&mut b, &mut bc, &item, "B 端注:见图1").unwrap();

        // B 收 A 的全量:A 的 add(hlc 小)保号,B 自己的行翻案 1→2,正文跟着修正。
        feed_all(&mut b, &mut bc, &all_ops(&a));
        let (b_row, b_content): (i64, String) = b
            .query_row(
                "SELECT i.seq, t.content FROM item_image i JOIN items t ON t.id=i.item_id WHERE i.id=?1",
                [&img_b],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap();
        assert_eq!((b_row, b_content.as_str()), (2, "B 端注:见图2"));

        // A 收 B 的全量(含 B 的修正 op):A 的行保号,content 落 B 的修正文本。
        feed_all(&mut a, &mut ac, &all_ops(&b));
        let (a_row, a_content): (i64, String) = a
            .query_row(
                "SELECT i.seq, t.content FROM item_image i JOIN items t ON t.id=i.item_id WHERE i.id=?1",
                [&img_a],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap();
        assert_eq!((a_row, a_content.as_str()), (1, "B 端注:见图2"));
        assert_eq!(fingerprint(&a, IMG_COUNTER_FP), fingerprint(&b, IMG_COUNTER_FP), "「图N」水位收敛");
        assert_eq!(fingerprint(&a, ITEMS_FP), fingerprint(&b, ITEMS_FP), "items 收敛(含修正后的 content)");
        assert_eq!(flag_rows(&a) + flag_rows(&b), 0);
    }

    #[test]
    fn dirty_lww_end_state_does_not_break_local_editing() {
        // 并发合并的合法脏终态:stage 被 LWW 拉回灵感态,position 死值留在行上
        // (对端撤回 vs 本端拖动)。本地日常操作必须不被误拦。
        let (mut l, mut lc) = fresh();
        let id = task::create(&mut l, &mut lc, "并发拉扯的卡", None, None, None, None, &crate::board::gate::DETACHED).unwrap();
        let back = mk(&remote_hlc(FUTURE_MS, 0), "item", &id, "set_field",
            json!({"field": "stage", "value": "filed"}));
        assert_eq!(apply_remote_op(&mut l, &mut lc, &back).unwrap(), Outcome::Applied);
        let (stage, pos): (String, Option<String>) = l
            .query_row("SELECT stage, position FROM items WHERE id=?1", [&id], |row| {
                Ok((row.get(0)?, row.get(1)?))
            })
            .unwrap();
        assert_eq!((stage.as_str(), pos.is_some()), ("filed", true), "脏终态如预期:灵感态带 position 死值");

        // 本地编辑正文(不触耦合触发器)照常;编辑历史照长。
        notes::edit(&mut l, &mut lc, &id, "改个说法").unwrap();
        // 本地再转待办:显式写 stage+position,耦合满足,脏值被正常路径冲干净。
        notes::promote_to_task(&mut l, &mut lc, &id, "改个说法", None, &crate::board::gate::DETACHED).unwrap();
        let (stage, pos): (String, Option<String>) = l
            .query_row("SELECT stage, position FROM items WHERE id=?1", [&id], |row| {
                Ok((row.get(0)?, row.get(1)?))
            })
            .unwrap();
        assert_eq!((stage.as_str(), pos.is_some()), ("todo", true));
    }

    // ---- board_column 的三臂(board-columns-plan B-c 第 1 段) --------------------------

    /// 一枚合法的 `board_column/create` payload(恰五键)。
    fn column_create_payload(title: &str, position: &str) -> Value {
        json!({
            "title": title,
            "kind": "task",
            "system": false,
            "position": position,
            "created_at": "2026-08-24T10:00:00.000Z",
        })
    }

    fn column_row(conn: &Connection, id: &str) -> Option<(String, String, i64, String)> {
        conn.query_row(
            "SELECT title, kind, system, position FROM board_column WHERE id = ?1",
            [id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .optional()
        .unwrap()
    }

    fn marker(conn: &Connection, id: &str) -> Option<String> {
        conn.query_row("SELECT tombstoned_at FROM board_column WHERE id = ?1", [id], |r| r.get(0))
            .unwrap()
    }

    /// create 落行;第二枚 create(同坐标、不同 op_id)= **身份分叉**,持久隔离级。
    #[test]
    fn a_remote_column_create_lands_and_a_second_one_is_poison() {
        let (mut conn, mut clock) = fresh();
        let id = Ulid::new().to_string();
        let create = mk(
            &remote_hlc(FUTURE_MS, 1),
            "board_column",
            &id,
            "create",
            column_create_payload("复盘", "a6"),
        );
        assert_eq!(apply_remote_op(&mut conn, &mut clock, &create).unwrap(), Outcome::Applied);
        assert_eq!(
            column_row(&conn, &id),
            Some(("复盘".into(), "task".into(), 0, "a6".into())),
            "system 由 apply 写死 0(shape 已钉死 payload 恒 false)"
        );
        let dup = mk(
            &remote_hlc(FUTURE_MS, 2),
            "board_column",
            &id,
            "create",
            column_create_payload("复盘", "a6"),
        );
        assert!(matches!(
            apply_remote_op(&mut conn, &mut clock, &dup),
            Err(OpError::InvalidOp(_))
        ));
    }

    /// set_field:**先于 create 到 = `DependencyMissing`**(挂起重试,不是毒 op);
    /// 到齐后 LWW 与 topic 同款。
    #[test]
    fn column_set_field_waits_for_its_create_then_takes_the_latest_write() {
        let (mut conn, mut clock) = fresh();
        let id = Ulid::new().to_string();
        let rename = mk(
            &remote_hlc(FUTURE_MS, 5),
            "board_column",
            &id,
            "set_field",
            json!({"field": "title", "value": "改过的名"}),
        );
        assert!(matches!(
            apply_remote_op(&mut conn, &mut clock, &rename),
            Err(OpError::DependencyMissing(_))
        ));
        // ⚠ 失败即整体回滚,连 oplog 记账一起 —— 这条正是 `apply_board_column_create` 里
        //   那句墓碑压制「今天不可达」的承重理由(见该函数头注的自曝)。
        assert_eq!(
            conn.query_row(
                "SELECT COUNT(*) FROM oplog WHERE entity = 'board_column'",
                [],
                |r| r.get::<_, i64>(0)
            )
            .unwrap(),
            0
        );
        let create = mk(
            &remote_hlc(FUTURE_MS, 1),
            "board_column",
            &id,
            "create",
            column_create_payload("原名", "a6"),
        );
        apply_remote_op(&mut conn, &mut clock, &create).unwrap();
        assert_eq!(apply_remote_op(&mut conn, &mut clock, &rename).unwrap(), Outcome::Applied);
        assert_eq!(column_row(&conn, &id).unwrap().0, "改过的名");
        // 更低 HLC 的迟到写:LWW 输,行不动。
        let stale = mk(
            &remote_hlc(FUTURE_MS, 3),
            "board_column",
            &id,
            "set_field",
            json!({"field": "title", "value": "更早的名"}),
        );
        assert_eq!(apply_remote_op(&mut conn, &mut clock, &stale).unwrap(), Outcome::LwwStale);
        assert_eq!(column_row(&conn, &id).unwrap().0, "改过的名");
    }

    /// ⭐ 四个 task 种子是 **schema-seeded implicit genesis**:没有 create,`set_field`
    /// 照样落地(§7.1a)。⛔ 这一格漏了的话,「改名 / 拖顺序」在内置列上永远 DependencyMissing。
    #[test]
    fn the_four_task_seeds_take_set_field_without_any_create() {
        let (mut conn, mut clock) = fresh();
        for (i, id) in ["todo", "doing", "confirming", "done"].iter().enumerate() {
            let op = mk(
                &remote_hlc(FUTURE_MS, i as u32),
                "board_column",
                id,
                "set_field",
                json!({"field": "title", "value": format!("列{i}")}),
            );
            assert_eq!(apply_remote_op(&mut conn, &mut clock, &op).unwrap(), Outcome::Applied);
            assert_eq!(column_row(&conn, id).unwrap().0, format!("列{i}"));
        }
    }

    /// ⛔ 灵感那两列**永不接受任何 op**(不变量 2 是全局的,远端也不许违反,§7.1b)。
    /// 分型 = `InvalidOp`:任何合法版本都不会发,不是版本偏斜。
    #[test]
    fn the_two_idea_seeds_reject_every_op() {
        let (mut conn, mut clock) = fresh();
        for id in ["inbox", "filed"] {
            for (kind, payload) in [
                ("set_field", json!({"field": "title", "value": "改名"})),
                ("tombstone", json!({})),
            ] {
                let op = mk(&remote_hlc(FUTURE_MS, 7), "board_column", id, kind, payload);
                assert!(
                    matches!(apply_remote_op(&mut conn, &mut clock, &op), Err(OpError::InvalidOp(_))),
                    "{id}/{kind} 本该被 shape 层拒"
                );
            }
        }
    }

    /// tombstone:**行不在 = `DependencyMissing`**(§4.2 —— 跨 origin 因果依赖未到,
    /// ⛔ 不是毒 op、也⛔不是通用 tombstone 那条「删 0 行也算 Applied」);
    /// 行在则盖 marker、**不删行**;并发两枚取 **min**;墓碑后的改名被压制。
    #[test]
    fn column_tombstone_marks_the_row_and_converges_on_the_smaller_hlc() {
        let (mut conn, mut clock) = fresh();
        let id = Ulid::new().to_string();
        let late = mk(&remote_hlc(FUTURE_MS + 9, 0), "board_column", &id, "tombstone", json!({}));
        assert!(matches!(
            apply_remote_op(&mut conn, &mut clock, &late),
            Err(OpError::DependencyMissing(_))
        ));
        let create = mk(
            &remote_hlc(FUTURE_MS, 1),
            "board_column",
            &id,
            "create",
            column_create_payload("要删掉的列", "a6"),
        );
        apply_remote_op(&mut conn, &mut clock, &create).unwrap();
        assert_eq!(apply_remote_op(&mut conn, &mut clock, &late).unwrap(), Outcome::Applied);
        assert_eq!(marker(&conn, &id).as_deref(), Some(late.hlc.as_str()));
        assert!(column_row(&conn, &id).is_some(), "列是史实,只可 tombstone 不可删行(不变量 5)");

        // 另一端并发删同一个空列:**HLC 小的赢**(不是网络先到)。
        let early = mk(&remote_hlc(FUTURE_MS + 1, 0), "board_column", &id, "tombstone", json!({}));
        assert!(early.hlc < late.hlc);
        assert_eq!(apply_remote_op(&mut conn, &mut clock, &early).unwrap(), Outcome::Applied);
        assert_eq!(marker(&conn, &id).as_deref(), Some(early.hlc.as_str()));
        // 再来一枚更大的:输掉合并,行不动。
        let later = mk(&remote_hlc(FUTURE_MS + 99, 0), "board_column", &id, "tombstone", json!({}));
        assert_eq!(apply_remote_op(&mut conn, &mut clock, &later).unwrap(), Outcome::LwwStale);
        assert_eq!(marker(&conn, &id).as_deref(), Some(early.hlc.as_str()));
        // ⑥ 每次都当场消费掉授权行 —— 空表审计是它的兜底,不是清理工。
        crate::board::audit_tombstone_apply_empty(&conn).unwrap();

        // ⭐ 晚到的改名 op **照收**(480 推翻 §3 那条墓碑压制,理由见
        // `apply_board_column_set_field` 头注)。判据不是「已删的列该不该能改名」——
        // 而是「压制的话终态由到达序决定」:墓碑先到就压死、改名先到就改成了,两端分叉。
        // 「已删的列改不了名」由**命令层** `board::rename_column` 兑现,不由回放兑现。
        let rename = mk(
            &remote_hlc(FUTURE_MS + 999, 0),
            "board_column",
            &id,
            "set_field",
            json!({"field": "title", "value": "还想改"}),
        );
        assert_eq!(apply_remote_op(&mut conn, &mut clock, &rename).unwrap(), Outcome::Applied);
        assert_eq!(column_row(&conn, &id).unwrap().0, "还想改");
        // 而且它与 boot 那把尺现在是同一把:③④ 两格判的正是「title == 自身日志的 LWW 赢家」。
        crate::board::audit_board_column_semantics(&conn, "", "本地").unwrap();
    }

    /// shape 层的值域(**纯形态,不查库**)。每格只有被测那一句拒得掉 —— 走
    /// [`validate_op_shape`] **直接量**,不经 `apply_remote_op`(清单 13:那条路上还有
    /// 表 CHECK / FK / 父缺失几把尺,`InvalidOp` 这个形分不出是谁拒的)。
    #[test]
    fn column_op_shapes_are_pinned_field_by_field() {
        let ulid = Ulid::new().to_string();
        let ok = mk(
            &remote_hlc(FUTURE_MS, 1),
            "board_column",
            &ulid,
            "create",
            column_create_payload("正常", "a6"),
        );
        validate_op_shape(&ok).expect("基准样本必须过,否则下面每一格红的都不是它该红的理由");

        let bad = |entity_id: &str, kind: &str, payload: Value| {
            validate_op_shape(&mk(&remote_hlc(FUTURE_MS, 1), "board_column", entity_id, kind, payload))
                .expect_err("本该被拒")
        };
        // create 的坐标必须是**严格** ULID:首字符 > '7' 的松形态也要拒 —— 与 §4.1 给
        // stage 值域钉死的那把尺同源,两处不同源会造出「列建得出来、卡拖不进去」的死态。
        assert!(matches!(
            bad("ZZZZZZZZZZZZZZZZZZZZZZZZZZ", "create", column_create_payload("x", "a6")),
            OpError::InvalidOp(_)
        ));
        // 六个种子一枚 create 都不发(§7.1a)—— 这一格顺带承重了 §7.1b 点名的
        // 「seed id 禁 create」那条禁令。
        for seed in ["inbox", "todo"] {
            assert!(matches!(
                bad(seed, "create", column_create_payload("x", "a6")),
                OpError::InvalidOp(_)
            ));
        }
        // 恰五键:多一个、少一个都拒。
        let mut extra = column_create_payload("x", "a6");
        extra["额外"] = json!(1);
        assert!(matches!(bad(&ulid, "create", extra), OpError::InvalidOp(_)));
        let mut missing = column_create_payload("x", "a6");
        missing.as_object_mut().unwrap().remove("created_at");
        assert!(matches!(bad(&ulid, "create", missing), OpError::InvalidOp(_)));
        // kind 恒 'task'、system 恒 false(推导见 validate_op_shape 那一臂)。
        let mut idea = column_create_payload("x", "a6");
        idea["kind"] = json!("idea");
        assert!(matches!(bad(&ulid, "create", idea), OpError::InvalidOp(_)));
        let mut sys = column_create_payload("x", "a6");
        sys["system"] = json!(true);
        assert!(matches!(bad(&ulid, "create", sys), OpError::InvalidOp(_)));
        // position 走**完整** frindex::validate(不是 items 那种松形态)。
        let mut loose = column_create_payload("x", "a6");
        loose["position"] = json!("a00");
        assert!(matches!(bad(&ulid, "create", loose), OpError::InvalidOp(_)));
        // created_at 是定宽 24 字节规范串。
        let mut wide = column_create_payload("x", "a6");
        wide["created_at"] = json!("2026-08-24T10:00:00Z");
        assert!(matches!(bad(&ulid, "create", wide), OpError::InvalidOp(_)));
        // set_field 白名单只有 title | position;出生字段 = InvalidOp,未知字段 = 版本偏斜。
        assert!(matches!(
            bad(&ulid, "set_field", json!({"field": "kind", "value": "idea"})),
            OpError::InvalidOp(_)
        ));
        assert!(matches!(
            bad(&ulid, "set_field", json!({"field": "tombstoned_at", "value": "x"})),
            OpError::InvalidOp(_)
        ));
        assert!(matches!(
            bad(&ulid, "set_field", json!({"field": "颜色", "value": "红"})),
            OpError::UnsupportedVocab(_)
        ));
        // position 永不清。
        assert!(matches!(
            bad(&ulid, "set_field", json!({"field": "position", "value": Value::Null})),
            OpError::InvalidOp(_)
        ));
        // tombstone 恰零键。
        assert!(matches!(bad(&ulid, "tombstone", json!({"why": "手滑"})), OpError::InvalidOp(_)));
    }

    // ---- B-c 第 2 段:§4 的分型改判 --------------------------------------------------

    /// item create 的七/八键 payload。任务列要 position、灵感列必须没有(耦合触发器,
    /// 回放路径豁免,但单机路径认它)。
    fn item_create_payload(stage: &str, position: Option<&str>) -> Value {
        json!({
            "content": "一张卡",
            "stage": stage,
            "created_at": "2026-08-25T10:00:00Z",
            "born_stage": stage,
            "due_on": null,
            "priority": null,
            "position": position,
        })
    }

    fn stage_of(conn: &Connection, item: &str) -> String {
        conn.query_row("SELECT stage FROM items WHERE id = ?1", [item], |r| r.get(0)).unwrap()
    }

    /// 一枚 item op 塞进**三条臂**各自的形(§4.1 点名的那三处)。
    ///
    /// ⛔ **必须逐臂喂**,不许「反正它们都调 `validate_stage_value`」就只喂一臂:
    /// 漏接一臂正是 codex 二轮 H3 点名的那个洞(合法新列照样进隔离),而「谁真的调了它」
    /// 只有把值从三条臂各送一次才验得出来。
    fn stage_arms(v: &Value) -> [(&'static str, &'static str, Value); 3] {
        [
            ("set_field", "set_field{stage}", json!({"field": "stage", "value": v})),
            (
                "create",
                "create.stage",
                json!({"content": "x", "stage": v, "created_at": "t", "born_stage": "inbox",
                       "due_on": null, "priority": null, "position": null}),
            ),
            (
                "create",
                "create.born_stage",
                json!({"content": "x", "stage": "inbox", "created_at": "t", "born_stage": v,
                       "due_on": null, "priority": null, "position": null}),
            ),
        ]
    }

    fn shape_of_stage(kind: &str, payload: Value) -> Result<(), OpError> {
        validate_op_shape(&mk(
            &remote_hlc(FUTURE_MS, 1),
            "item",
            "01ITEMSTAGESHAPE000000000X",
            kind,
            payload,
        ))
    }

    /// §4.1 的四格判定,**三条臂逐臂过一遍**。
    #[test]
    fn stage_takes_seed_ids_and_strict_ulids_and_nothing_else() {
        let ulid = Ulid::new().to_string();
        // ① 六个种子的旧字面量 + 形态合法的 ULID:三臂全收。
        //    ⚠ 「这列在不在」**不在这一层判** —— 下面那个 ULID 谁也没建过,shape 照样放行,
        //    交给 apply 层的 `require_stage_column` 归 DependencyMissing(§4.1 的定义边界)。
        for good in [json!("inbox"), json!("filed"), json!("todo"), json!("done"), json!(ulid)] {
            for (kind, what, payload) in stage_arms(&good) {
                assert!(
                    shape_of_stage(kind, payload).is_ok(),
                    "{what} 应接受 {good}(§4.1 前三格)"
                );
            }
        }
        // ② 非字符串 / 既非种子亦非严格 ULID:三臂全拒,且**恒是 InvalidOp**——
        //    ⛔ 不许伪装成版本偏斜去走「挂起等升级」,那种值等不到任何升级。
        let bads = [
            json!(7),
            json!(true),
            json!({"stage": "todo"}),
            json!(""),
            json!("bogus"),
            // 小写 = 出了 Crockford 字符集。
            json!("01arbcdefghjkmnpqrstvwxyz0"),
            // 25 位 / 27 位:长度差一位。
            json!("0123456789ABCDEFGHJKMNPQR"),
            json!("0123456789ABCDEFGHJKMNPQRST"),
            // ⭐ **这一格是整只测的要害**(清单 13「数一数这条路上有几把尺」):26 位、
            //    全 Crockford,只有**首字符 > '7'** —— 松尺 `clock::is_canonical_ulid`
            //    放行它,严尺 `sync_proto::is_ulid` 拒。两把尺必须同源,否则
            //    `board_column/create` 建得出这么一枚列 id,而卡的 stage 却拖不进去 =
            //    死态(plan §4.1 钉死的就是这一条)。
            json!("80000000000000000000000000"),
        ];
        for bad in bads {
            for (kind, what, payload) in stage_arms(&bad) {
                assert!(
                    matches!(shape_of_stage(kind, payload), Err(OpError::InvalidOp(_))),
                    "{what} 必须以 InvalidOp 拒 {bad}"
                );
            }
        }
        // ③ null 只在 born_stage 那一臂合法(epoch-plan §2.3 收编的正式词汇);
        //    两条 stage 臂拒它 —— stage 是 NOT NULL 外键,没有「未知」这一档。
        for (kind, what, payload) in stage_arms(&json!(null)) {
            let got = shape_of_stage(kind, payload);
            if what == "create.born_stage" {
                assert!(got.is_ok(), "born_stage: null 是正式词汇");
            } else {
                assert!(matches!(got, Err(OpError::InvalidOp(_))), "{what} 必须拒 null");
            }
        }
    }

    /// §4.2:列还没到 = **挂起**,不是毒 op。两条臂(create / set_field)各走一遍,
    /// 且都要证「列一到,原样那枚 op 就落地」——否则这条自愈路只证了一半。
    #[test]
    fn a_stage_naming_a_column_we_do_not_have_yet_suspends_instead_of_poisoning() {
        let (mut conn, mut clock) = fresh();
        let col = Ulid::new().to_string();
        let item = Ulid::new().to_string();
        let create =
            mk(&remote_hlc(FUTURE_MS, 1), "item", &item, "create", item_create_payload(&col, Some("a0")));
        assert!(
            matches!(
                apply_remote_op(&mut conn, &mut clock, &create),
                Err(OpError::DependencyMissing(_))
            ),
            "出生在一列本机还没有的列上 = 因果依赖未到,⛔ 不是 InvalidOp(那会持久隔离整条流)"
        );
        // 整体回滚(连 oplog 记账一起)—— 这是 engine 能拿同一枚 op 重试的前提。
        assert_eq!(oplog_rows(&conn), 0, "挂起的 op 一个字节都不许落账");
        let mkcol = mk(
            &remote_hlc(FUTURE_MS, 2),
            "board_column",
            &col,
            "create",
            column_create_payload("新列", "a6"),
        );
        apply_remote_op(&mut conn, &mut clock, &mkcol).unwrap();
        assert_eq!(
            apply_remote_op(&mut conn, &mut clock, &create).unwrap(),
            Outcome::Applied,
            "列到齐后,同一枚 op 原样落地"
        );
        // set_field 臂:再搬去第二列(也还没到)。
        let col2 = Ulid::new().to_string();
        let mv = mk(
            &remote_hlc(FUTURE_MS, 3),
            "item",
            &item,
            "set_field",
            json!({"field": "stage", "value": col2}),
        );
        assert!(matches!(
            apply_remote_op(&mut conn, &mut clock, &mv),
            Err(OpError::DependencyMissing(_))
        ));
        assert_eq!(stage_of(&conn, &item), col, "挂起期间行不许被动过");
        let mkcol2 = mk(
            &remote_hlc(FUTURE_MS, 4),
            "board_column",
            &col2,
            "create",
            column_create_payload("二号", "a7"),
        );
        apply_remote_op(&mut conn, &mut clock, &mkcol2).unwrap();
        assert_eq!(apply_remote_op(&mut conn, &mut clock, &mv).unwrap(), Outcome::Applied);
        assert_eq!(stage_of(&conn, &item), col2);
    }

    /// ⭐ 承重的是 `apply_item_set_field` 里「列前置**排在 LWW 之前**」那一句。
    ///
    /// 判据**不是**「行有没有被改坏」(输家本来就不改行,判在哪边都一样),而是
    /// **它有没有落账**:判在 LWW 之后的话,一枚输掉的 stage op 会带着悬空列 id 进 oplog,
    /// 而 `boot::audit_op_preconditions` 扫的是 oplog **全量、不分输赢** ⇒ 同一份快照
    /// live 这边收、boot 那边拒 = 反向分歧。
    #[test]
    fn even_a_stale_stage_op_waits_for_its_column() {
        let (mut conn, mut clock) = fresh();
        let item = Ulid::new().to_string();
        apply_remote_op(
            &mut conn,
            &mut clock,
            &mk(
                &remote_hlc(FUTURE_MS, 1),
                "item",
                &item,
                "create",
                item_create_payload("todo", Some("a0")),
            ),
        )
        .unwrap();
        // 赢家先落:HLC 更高。
        let win = mk(
            &remote_hlc(FUTURE_MS, 9),
            "item",
            &item,
            "set_field",
            json!({"field": "stage", "value": "done"}),
        );
        assert_eq!(apply_remote_op(&mut conn, &mut clock, &win).unwrap(), Outcome::Applied);
        // 迟到的输家,指向一列本机没有的列:注定输 LWW,**照样先等列**。
        let ghost = Ulid::new().to_string();
        let stale = mk(
            &remote_hlc(FUTURE_MS, 2),
            "item",
            &item,
            "set_field",
            json!({"field": "stage", "value": ghost}),
        );
        assert!(
            matches!(
                apply_remote_op(&mut conn, &mut clock, &stale),
                Err(OpError::DependencyMissing(_))
            ),
            "输家也要等列到齐;若这里返回 LwwStale,悬空列 id 就落进了 oplog"
        );
        assert_eq!(stage_of(&conn, &item), "done");
        // 阳性对照:列一到,它就正常地**输掉** LWW(证明上面拦住它的是列前置、不是别的)。
        apply_remote_op(
            &mut conn,
            &mut clock,
            &mk(
                &remote_hlc(FUTURE_MS, 4),
                "board_column",
                &ghost,
                "create",
                column_create_payload("迟到的列", "a8"),
            ),
        )
        .unwrap();
        assert_eq!(apply_remote_op(&mut conn, &mut clock, &stale).unwrap(), Outcome::LwwStale);
        assert_eq!(stage_of(&conn, &item), "done");
    }

    /// §4.3 孤儿卡的收敛形(定形 (b)),两半:
    /// * 远端合法 tombstone **照落**,哪怕本地并发还有 live 卡(① 那只守护带豁免);
    /// * 已 tombstone 的列**仍是合法归宿**(不变量 5:行还在)—— 卡照样搬得进去,
    ///   ⛔ 不许判成 DependencyMissing、更不许判成毒 op。
    #[test]
    fn a_tombstoned_column_keeps_its_cards_and_still_accepts_new_ones() {
        let (mut conn, mut clock) = fresh();
        let col = Ulid::new().to_string();
        apply_remote_op(
            &mut conn,
            &mut clock,
            &mk(
                &remote_hlc(FUTURE_MS, 1),
                "board_column",
                &col,
                "create",
                column_create_payload("要删的列", "a6"),
            ),
        )
        .unwrap();
        let card = Ulid::new().to_string();
        apply_remote_op(
            &mut conn,
            &mut clock,
            &mk(
                &remote_hlc(FUTURE_MS, 2),
                "item",
                &card,
                "create",
                item_create_payload(&col, Some("a0")),
            ),
        )
        .unwrap();
        // 本地这列还有 live 卡,远端那枚 tombstone 照样落(不带豁免的话它会归 InvalidOp,
        // 把整条流隔离 —— 而两端各自都只是做了件合法的事)。
        let tomb = mk(&remote_hlc(FUTURE_MS, 3), "board_column", &col, "tombstone", json!({}));
        assert_eq!(apply_remote_op(&mut conn, &mut clock, &tomb).unwrap(), Outcome::Applied);
        assert!(marker(&conn, &col).is_some());
        assert_eq!(stage_of(&conn, &card), col, "⛔ 不伪造用户没做的批量移动(否掉的方案 (c))");
        // 另一张卡照样能搬进这列(§4.2 那句「含已 tombstone 的」)。
        let other = Ulid::new().to_string();
        apply_remote_op(
            &mut conn,
            &mut clock,
            &mk(
                &remote_hlc(FUTURE_MS, 4),
                "item",
                &other,
                "create",
                item_create_payload("todo", Some("a1")),
            ),
        )
        .unwrap();
        let mv = mk(
            &remote_hlc(FUTURE_MS, 5),
            "item",
            &other,
            "set_field",
            json!({"field": "stage", "value": col}),
        );
        assert_eq!(apply_remote_op(&mut conn, &mut clock, &mv).unwrap(), Outcome::Applied);
        assert_eq!(stage_of(&conn, &other), col);
    }

    /// `born_stage` 是**史实文本**、不是外键 ⇒ 它**不过**列前置那道闸。
    ///
    /// 形取自纪元压实基线(epoch-plan §2.3):stage = 压实时刻现值、born_stage = 出生史实,
    /// 两者本就会分道。⭐ 后半段是「谁承重」的对照:同一个列 id 换到 `stage` 上就必须等 ——
    /// 证明这一格分道的是**字段**,不是那个列 id 本身。
    #[test]
    fn born_stage_records_history_not_a_reference_so_it_never_waits() {
        let (mut conn, mut clock) = fresh();
        let gone = Ulid::new().to_string();
        let id = Ulid::new().to_string();
        let baseline = mk(
            &remote_hlc(FUTURE_MS, 1),
            "item",
            &id,
            "create",
            json!({"content": "压实基线合成的", "stage": "todo", "created_at": "t",
                   "born_stage": gone, "due_on": null, "priority": null, "position": "a0"}),
        );
        assert_eq!(apply_remote_op(&mut conn, &mut clock, &baseline).unwrap(), Outcome::Applied);
        let born: Option<String> =
            conn.query_row("SELECT born_stage FROM items WHERE id = ?1", [&id], |r| r.get(0)).unwrap();
        assert_eq!(born.as_deref(), Some(gone.as_str()), "史实原样落列,不猜也不清空");
        let other = Ulid::new().to_string();
        let as_stage = mk(
            &remote_hlc(FUTURE_MS, 2),
            "item",
            &other,
            "create",
            item_create_payload(&gone, Some("a1")),
        );
        assert!(
            matches!(
                apply_remote_op(&mut conn, &mut clock, &as_stage),
                Err(OpError::DependencyMissing(_))
            ),
            "同一个列 id 换到 stage 上就得等 —— 分道的是字段,不是这个 id"
        );
    }

    // ---- 验收工装(486,board-columns-plan §15-2 的「回放」半)-----------------------

    /// 把一枚**真实库副本**的全部历史 op 逐条喂给 v37 的收端引擎,再与源库的物化状态对账。
    ///
    /// **为什么这道验收只能落在测试里**:`replay` 模块对 crate 外不可见(core 的窄公开面),
    /// example 够不到 `apply_remote_op`。
    ///
    /// 默认 `#[ignore]`,只在真实库迁移验收时手动跑(⛔ 只喂**副本**,别拿生产库当试验田):
    /// ```text
    /// # 先前滚:cargo run --example migrate-check-0036-0037 -- <副本>
    /// ZHUJIAN_REPLAY_DB=<副本> cargo test --lib replay_a_real_oplog_into_a_fresh_db \
    ///   -- --ignored --nocapture
    /// ```
    ///
    /// ⭐ **它证的是什么**:源库的每一行都有 op 背书(strict battery 的 `count_unbacked_rows`
    /// 那几道审计管这一格)⇒ 把日志重放一遍**应当**得到同一个状态。于是这一趟同时压到:
    /// 全部历史 op 在 **v37 的词汇表 + §4 新判定顺序**下逐条通过、`items.stage` 的 FK 指得到
    /// 六个种子、LWW 合并到同一个终局。
    ///
    /// ⚠ **对不上的那几张表是预期内的,逐条写在断言旁边**:图字节走的是另一条通道
    /// (`apply_image_bytes`),`item_revisions` 是本地触发器的派生物。
    #[test]
    #[ignore = "验收工装:要 ZHUJIAN_REPLAY_DB 指向一枚已前滚到 v37 的真实库副本"]
    fn replay_a_real_oplog_into_a_fresh_db() {
        let path = std::env::var("ZHUJIAN_REPLAY_DB")
            .expect("用法:ZHUJIAN_REPLAY_DB=<副本路径> cargo test ... -- --ignored");
        let src = Connection::open(&path).expect("开副本");
        src.pragma_update(None, "foreign_keys", true).unwrap();
        let uv: i64 = src.pragma_query_value(None, "user_version", |r| r.get(0)).unwrap();
        assert_eq!(uv, 37, "先用 migrate-check-0036-0037 把副本前滚到 v37");

        let ops = all_ops(&src);
        println!("源库 {path}\n  oplog {} 条", ops.len());
        assert!(!ops.is_empty(), "空日志证明不了任何事");

        let (mut conn, mut clock) = fresh();

        // 按 HLC 升序喂;喂不动的(依赖还没到)排进下一轮,直到不动点 —— 与收端引擎的
        // 「挂起头每有 op 落地就再试一轮」同构(sync-protocol §5.3)。
        let mut pending: Vec<&RemoteOp> = ops.iter().collect();
        let (mut applied, mut seen, mut rounds) = (0usize, 0usize, 0usize);
        loop {
            rounds += 1;
            let before = pending.len();
            let mut still: Vec<&RemoteOp> = Vec::new();
            for op in pending {
                match apply_remote_op(&mut conn, &mut clock, op) {
                    Ok(Outcome::AlreadySeen) => seen += 1,
                    Ok(_) => applied += 1,
                    Err(OpError::DependencyMissing(_)) => still.push(op),
                    Err(e) => panic!(
                        "op {} ({}/{}) 被拒:{e:?} —— 真实库的历史 op 在 v37 上必须全通",
                        op.op_id, op.entity, op.kind
                    ),
                }
            }
            pending = still;
            if pending.is_empty() || pending.len() == before {
                break;
            }
        }
        println!(
            "  回放:{rounds} 轮到不动点 —— 落地 {applied} / 已见 {seen} / 仍挂起 {}",
            pending.len()
        );
        assert!(pending.is_empty(), "还有 {} 条永远等不到依赖", pending.len());
        assert_eq!(applied + seen, ops.len(), "每条 op 都要有着落");

        assert_per_origin_seq_contiguous(&conn);

        // ---- 逐表对账 -----------------------------------------------------------------
        let fp = |c: &Connection, sql: &str| -> String {
            c.query_row(sql, [], |r| r.get::<_, String>(0)).unwrap_or_default()
        };
        let n = |c: &Connection, sql: &str| -> i64 { c.query_row(sql, [], |r| r.get(0)).unwrap_or(-1) };

        const ITEMS_FP: &str = "SELECT COALESCE(group_concat(f, char(10)), '') FROM ( \
             SELECT id || '|' || content || '|' || stage || '|' || created_at || '|' || \
                    COALESCE(due_on, '~') || '|' || COALESCE(priority, '~') || '|' || \
                    COALESCE(position, '~') || '|' || COALESCE(archived_at, '~') || '|' || \
                    COALESCE(sealed_at, '~') || '|' || COALESCE(born_stage, '~') || '|' || \
                    COALESCE(done_at, '~') || '|' || COALESCE(born_device, '~') AS f \
               FROM items ORDER BY id)";
        const TOPICS_FP: &str = "SELECT COALESCE(group_concat(f, char(10)), '') FROM ( \
             SELECT id || '|' || title || '|' || COALESCE(position, '~') || '|' || \
                    COALESCE(kind, '~') AS f FROM topics ORDER BY id)";
        const LINKS_FP: &str = "SELECT COALESCE(group_concat(item_id || '|' || topic_id, char(10)), '') \
             FROM (SELECT item_id, topic_id FROM item_topic ORDER BY item_id, topic_id)";
        const COMMENTS_FP: &str = "SELECT COALESCE(group_concat(f, char(10)), '') FROM ( \
             SELECT id || '|' || item_id || '|' || content || '|' || created_at || '|' || \
                    COALESCE(born_device, '~') AS f FROM item_comment ORDER BY id)";
        const DEVICES_FP: &str = "SELECT COALESCE(group_concat(device_id || '|' || COALESCE(alias, '~'), char(10)), '') \
             FROM (SELECT device_id, alias FROM device_profile ORDER BY device_id)";
        const COLUMNS_FP: &str = "SELECT COALESCE(group_concat(f, char(10)), '') FROM ( \
             SELECT id || '|' || title || '|' || kind || '|' || system || '|' || position || '|' || \
                    COALESCE(tombstoned_at, '~') AS f FROM board_column ORDER BY position)";

        for (label, sql) in [
            ("items", ITEMS_FP),
            ("topics", TOPICS_FP),
            ("item_topic", LINKS_FP),
            ("item_comment", COMMENTS_FP),
            ("device_profile", DEVICES_FP),
            ("board_column", COLUMNS_FP),
        ] {
            let (a, b) = (fp(&src, sql), fp(&conn, sql));
            assert_eq!(a, b, "{label} 回放后与源库不符");
            println!("  {label}:与源库一字不差 ✓({} 字节)", a.len());
        }

        // ⚠ 这两张**预期不等**,如实印出来,别拿它们当红:
        //   * item_image:op 通道上的 `image_add` 只登记事实,行要等 `apply_image_bytes`
        //     把真字节送到才建(sync-protocol §7)⇒ 只回放 op 时恒 0;
        //   * item_revisions:DB 触发器在**每次内容改写**时归档旧版,是本地派生物,
        //     两侧的改写次数本就不同(源库那份还含引导快照带来的历史)。
        println!(
            "  item_image 源 {} → 回放 {}(预期 0:字节走另一条通道)\n  \
             item_revisions 源 {} → 回放 {}(预期不等:本地触发器派生)\n  \
             oplog 源 {} → 回放 {}",
            n(&src, "SELECT COUNT(*) FROM item_image"),
            n(&conn, "SELECT COUNT(*) FROM item_image"),
            n(&src, "SELECT COUNT(*) FROM item_revisions"),
            n(&conn, "SELECT COUNT(*) FROM item_revisions"),
            n(&src, "SELECT COUNT(*) FROM oplog"),
            n(&conn, "SELECT COUNT(*) FROM oplog"),
        );
        assert_eq!(n(&conn, "SELECT COUNT(*) FROM oplog"), ops.len() as i64, "日志逐条记账");
        assert_eq!(n(&conn, "SELECT COUNT(*) FROM sync_quarantine"), 0, "一条都不许进隔离表");
        assert_eq!(n(&conn, "SELECT COUNT(*) FROM sync_replay_active"), 0, "回放豁免开关必须已清");

        println!("✓ 真实日志 {} 条在 v37 上全通,物化状态与源库一致", ops.len());

        // ---- 第 2 段:同一批 op 再喂一遍给**刚前滚的真实库**,必须条条 `AlreadySeen` -----
        //
        // 上面那一段喂的是 fresh 库,证的是「历史 op 能物化出同一个状态」;这一段换成真实库
        // 本身,证的是另一件事:**0037 整表重建过的 `oplog` 里,那 2168 行仍能被 `logged_op_matches`
        // 逐条认出来**(六字段完整比对)。认不出 = 迟到重复帧会被当新 op 记两次账,那是分叉。
        let mut src = src;
        let mut src_clock = Clock::load(&src).expect("载入源库时钟");
        let mut again = 0usize;
        for op in &ops {
            match apply_remote_op(&mut src, &mut src_clock, op) {
                Ok(Outcome::AlreadySeen) => again += 1,
                other => panic!("op {} 重放应当是 AlreadySeen,实得 {other:?}", op.op_id),
            }
        }
        assert_eq!(again, ops.len(), "每一条都得被认出来");
        assert_eq!(n(&src, "SELECT COUNT(*) FROM oplog"), ops.len() as i64, "重放一行都不许多记");
        println!("✓ 同一批 {again} 条 op 重放到真实库上,条条 AlreadySeen、日志零增长");

        // ---- 第 3 段:**新**的远端 op 落到刚前滚的真实库上(⚠ 这一段真写副本)-----------
        //
        // 前两段都只碰历史。这一段才是 §15-2 那句「迁移**与回放**」的正面:一枚 V1 之后的
        // 对端发来的 op,落在一枚刚从 v35 爬上来的真实库上。⭐ 第三条是本案最要命那一格
        // (§4 的改判)在真实数据上的兑现:**列不存在 ≠ 毒 op**。
        let new_item = Ulid::new().to_string();
        let create = mk(
            &remote_hlc(FUTURE_MS, 101),
            "item",
            &new_item,
            "create",
            item_create_payload("todo", Some("zz")),
        );
        assert_eq!(
            apply_remote_op(&mut src, &mut src_clock, &create).unwrap(),
            Outcome::Applied,
            "新 item 落在种子列 todo 上"
        );
        let moved = mk(
            &remote_hlc(FUTURE_MS, 102),
            "item",
            &new_item,
            "set_field",
            json!({"field": "stage", "value": "doing", "position": "zz"}),
        );
        assert_eq!(
            apply_remote_op(&mut src, &mut src_clock, &moved).unwrap(),
            Outcome::Applied,
            "拖到另一个种子列"
        );
        assert_eq!(stage_of(&src, &new_item), "doing");

        let unknown = Ulid::new().to_string(); // 一枚本端还没听说过的自定义列
        let to_unknown = mk(
            &remote_hlc(FUTURE_MS, 103),
            "item",
            &new_item,
            "set_field",
            json!({"field": "stage", "value": unknown, "position": "zz"}),
        );
        match apply_remote_op(&mut src, &mut src_clock, &to_unknown) {
            Err(OpError::DependencyMissing(_)) => {}
            other => panic!(
                "§4 的改判:列还没到只能**挂起**(DependencyMissing),实得 {other:?} \
                 —— 归 InvalidOp 就是 per-origin 持久隔离,正是 B-c 第 2 段修掉的那件事"
            ),
        }
        assert_eq!(stage_of(&src, &new_item), "doing", "挂起的 op 一个字节都不许落地");

        // ⭐ 上面那格的**阴性对照**,与它同生共死:改判只把「种子 ∪ 严格 ULID」那一族放进
        // 「等依赖」,**形态就不合法的 id 仍是 `InvalidOp`**(§4.1 的判定顺序)。少了这一句,
        // 上面那句「拒了」也可能只是因为「什么都判成 DependencyMissing」——那反而是新的洞。
        let junk = mk(
            &remote_hlc(FUTURE_MS, 104),
            "item",
            &new_item,
            "set_field",
            json!({"field": "stage", "value": "不是ULID的列名", "position": "zz"}),
        );
        match apply_remote_op(&mut src, &mut src_clock, &junk) {
            Err(OpError::InvalidOp(_)) => {}
            other => panic!("形态非法的列 id 必须是 InvalidOp,实得 {other:?}"),
        }
        assert_eq!(stage_of(&src, &new_item), "doing");
        println!(
            "✓ 新远端 op 落在真实库上:两条落地 + 未知列那条挂起(DependencyMissing)\
             + 形态非法那条判毒(InvalidOp)"
        );
    }

    // ---- 多看板(multiboard-plan §2;0043):board 三臂 + board_column/create_in_board --------

    fn board_create_payload(title: &str, position: &str) -> Value {
        json!({"title": title, "position": position, "created_at": "2026-11-11T10:00:00.000Z"})
    }

    fn column_in_board_payload(title: &str, position: &str, board_id: &str) -> Value {
        json!({
            "title": title,
            "kind": "task",
            "system": false,
            "position": position,
            "created_at": "2026-11-11T10:00:00.000Z",
            "board_id": board_id,
        })
    }

    fn board_row(conn: &Connection, id: &str) -> Option<(String, String, Option<String>, Option<String>, Option<String>)> {
        conn.query_row(
            "SELECT title, position, landing_column_id, done_column_id, tombstoned_at FROM board WHERE id = ?1",
            [id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
        )
        .optional()
        .unwrap()
    }

    fn column_board_of(conn: &Connection, id: &str) -> Option<String> {
        conn.query_row("SELECT board_id FROM board_column WHERE id = ?1", [id], |r| r.get(0)).unwrap()
    }

    /// 迁移种下种子看板,genesis 角色 = todo / done(⚠ 不是 NULL)。
    #[test]
    fn the_seed_board_is_planted_with_todo_and_done_as_its_roles() {
        let (conn, _) = fresh();
        assert_eq!(
            board_row(&conn, "tasks"),
            Some(("任务".into(), "a0".into(), Some("todo".into()), Some("done".into()), None))
        );
        let null_boards: i64 = conn
            .query_row("SELECT COUNT(*) FROM board_column WHERE board_id IS NOT NULL", [], |r| r.get(0))
            .unwrap();
        assert_eq!(null_boards, 0, "既有六列全属种子看板(board_id NULL)");
    }

    /// 看板 create → 列 create_in_board → 角色 set_field,依次落地;归属是出生事实。
    #[test]
    fn a_board_and_its_columns_land_with_the_column_owned_from_birth() {
        let (mut conn, mut clock) = fresh();
        let b = Ulid::new().to_string();
        let c = Ulid::new().to_string();
        let ops = [
            mk(&remote_hlc(FUTURE_MS, 1), "board", &b, "create", board_create_payload("话术", "a1")),
            mk(&remote_hlc(FUTURE_MS, 2), "board_column", &c, "create_in_board",
               column_in_board_payload("客服", "a1", &b)),
            mk(&remote_hlc(FUTURE_MS, 3), "board", &b, "set_field",
               json!({"field": "landing_column_id", "value": c})),
        ];
        for op in &ops {
            assert_eq!(apply_remote_op(&mut conn, &mut clock, op).unwrap(), Outcome::Applied, "{}", op.kind);
        }
        assert_eq!(column_board_of(&conn, &c), Some(b.clone()));
        assert_eq!(
            board_row(&conn, &b),
            Some(("话术".into(), "a1".into(), Some(c.clone()), None, None)),
            "完成列没设 = NULL(纯分类看板)"
        );
        // 出生字段:存储层冻结(⛔ 不带豁免)。
        let err = conn
            .execute("UPDATE board_column SET board_id = NULL WHERE id = ?1", [&c])
            .unwrap_err()
            .to_string();
        assert!(err.contains("出生字段"), "{err}");
    }

    /// create_in_board 指向的看板还没到 = DependencyMissing(挂起,不是毒);看板已墓碑 = 照收。
    #[test]
    fn a_column_born_into_a_board_waits_for_the_board_but_not_for_its_liveness() {
        let (mut conn, mut clock) = fresh();
        let b = Ulid::new().to_string();
        let c = Ulid::new().to_string();
        let col = mk(&remote_hlc(FUTURE_MS, 5), "board_column", &c, "create_in_board",
                     column_in_board_payload("迟到的列", "a1", &b));
        assert!(matches!(apply_remote_op(&mut conn, &mut clock, &col), Err(OpError::DependencyMissing(_))));
        let logged: i64 = conn
            .query_row("SELECT COUNT(*) FROM oplog WHERE entity_id = ?1", [&c], |r| r.get(0))
            .unwrap();
        assert_eq!(logged, 0, "挂起 = 整条回滚,连日志一起");

        for op in [
            mk(&remote_hlc(FUTURE_MS, 1), "board", &b, "create", board_create_payload("将删", "a1")),
            mk(&remote_hlc(FUTURE_MS, 2), "board", &b, "tombstone", json!({})),
        ] {
            assert_eq!(apply_remote_op(&mut conn, &mut clock, &op).unwrap(), Outcome::Applied);
        }
        assert_eq!(apply_remote_op(&mut conn, &mut clock, &col).unwrap(), Outcome::Applied,
                   "死看板里迟到出生的列照收(它生来就在收容区,plan §3a)");
        assert_eq!(column_board_of(&conn, &c), Some(b));
    }

    /// board set_field:先于 create 到 = 挂起;字段级 LWW;**不看墓碑**;角色指针可悬空。
    #[test]
    fn board_set_field_is_plain_lww_and_pointers_may_dangle() {
        let (mut conn, mut clock) = fresh();
        let b = Ulid::new().to_string();
        let early = mk(&remote_hlc(FUTURE_MS, 9), "board", &b, "set_field",
                       json!({"field": "title", "value": "后到的名"}));
        assert!(matches!(apply_remote_op(&mut conn, &mut clock, &early), Err(OpError::DependencyMissing(_))));

        let ghost = Ulid::new().to_string();
        for op in [
            mk(&remote_hlc(FUTURE_MS, 1), "board", &b, "create", board_create_payload("原名", "a1")),
            mk(&remote_hlc(FUTURE_MS, 3), "board", &b, "tombstone", json!({})),
            mk(&remote_hlc(FUTURE_MS, 9), "board", &b, "set_field", json!({"field": "title", "value": "后到的名"})),
            mk(&remote_hlc(FUTURE_MS, 4), "board", &b, "set_field", json!({"field": "done_column_id", "value": ghost})),
        ] {
            assert_eq!(apply_remote_op(&mut conn, &mut clock, &op).unwrap(), Outcome::Applied, "{op:?}");
        }
        let stale = mk(&remote_hlc(FUTURE_MS, 7), "board", &b, "set_field",
                       json!({"field": "title", "value": "更早的名"}));
        assert_eq!(apply_remote_op(&mut conn, &mut clock, &stale).unwrap(), Outcome::LwwStale);
        let row = board_row(&conn, &b).unwrap();
        assert_eq!(row.0, "后到的名", "墓碑之后的改名照样参与 LWW(480 那条)");
        assert_eq!(row.3, Some(ghost), "指向不存在的列 = 合法悬空,读侧降级");

        // 种子看板也能改角色(取消完成列 = null)。
        let unset = mk(&remote_hlc(FUTURE_MS, 11), "board", "tasks", "set_field",
                       json!({"field": "done_column_id", "value": null}));
        assert_eq!(apply_remote_op(&mut conn, &mut clock, &unset).unwrap(), Outcome::Applied);
        assert_eq!(board_row(&conn, "tasks").unwrap().3, None);
    }

    /// 看板墓碑:标志位不删行、收敛到较小 HLC、先于 create = 挂起。
    #[test]
    fn board_tombstone_marks_the_row_and_converges_on_the_smaller_hlc() {
        let (mut conn, mut clock) = fresh();
        let b = Ulid::new().to_string();
        let late = mk(&remote_hlc(FUTURE_MS, 8), "board", &b, "tombstone", json!({}));
        assert!(matches!(apply_remote_op(&mut conn, &mut clock, &late), Err(OpError::DependencyMissing(_))));
        let create = mk(&remote_hlc(FUTURE_MS, 1), "board", &b, "create", board_create_payload("x", "a1"));
        assert_eq!(apply_remote_op(&mut conn, &mut clock, &create).unwrap(), Outcome::Applied);
        assert_eq!(apply_remote_op(&mut conn, &mut clock, &late).unwrap(), Outcome::Applied);
        let early = mk(&remote_hlc(FUTURE_MS, 4), "board", &b, "tombstone", json!({}));
        assert_eq!(apply_remote_op(&mut conn, &mut clock, &early).unwrap(), Outcome::Applied);
        let later = mk(&remote_hlc(FUTURE_MS, 6), "board", &b, "tombstone", json!({}));
        assert_eq!(apply_remote_op(&mut conn, &mut clock, &later).unwrap(), Outcome::LwwStale);
        assert_eq!(board_row(&conn, &b).unwrap().4, Some(remote_hlc(FUTURE_MS, 4)));
        // 存储层(⛔ 都不带豁免):授权表兜底 —— 永不复活、无授权不许改 marker;
        // 授权齐全也删不了种子看板;看板行永不物理删除。授权表常态恒空。
        crate::board::audit_tombstone_apply_empty(&conn).unwrap();
        for sql in [
            format!("UPDATE board SET tombstoned_at = NULL WHERE id = '{b}'"),
            format!("UPDATE board SET tombstoned_at = '{}' WHERE id = '{b}'", remote_hlc(FUTURE_MS, 2)),
        ] {
            let e = conn.execute(&sql, []).unwrap_err().to_string();
            assert!(e.contains("登记的 tombstone writer"), "{sql}:{e}");
        }
        conn.execute_batch(
            "INSERT INTO oplog (op_id, hlc, entity, entity_id, kind, payload, origin_seq) \
                 VALUES ('op-seed-del', 'H-seed-del', 'board', 'tasks', 'tombstone', '{}', 1); \
             INSERT INTO sync_board_tombstone_apply (board_id, op_id, from_hlc, to_hlc, mode) \
                 VALUES ('tasks', 'op-seed-del', NULL, 'H-seed-del', 'apply_min');",
        )
        .unwrap();
        let e2 = conn
            .execute("UPDATE board SET tombstoned_at = 'H-seed-del' WHERE id = 'tasks'", [])
            .unwrap_err()
            .to_string();
        assert!(e2.contains("种子看板不可删除"), "授权齐全也删不了种子看板:{e2}");
        for id in ["tasks", b.as_str()] {
            let e3 = conn.execute("DELETE FROM board WHERE id = ?1", [id]).unwrap_err().to_string();
            assert!(e3.contains("不可删行"), "{id}:{e3}");
        }
    }

    /// 形态逐格钉死:哪些是毒(InvalidOp)、哪些是版本偏斜(UnsupportedVocab)。
    #[test]
    fn board_op_shapes_are_pinned_field_by_field() {
        let b = Ulid::new().to_string();
        let c = Ulid::new().to_string();
        let shape = |entity: &str, id: &str, kind: &str, p: Value| {
            validate_op_shape(&mk(&remote_hlc(FUTURE_MS, 1), entity, id, kind, p))
        };
        let poison = |r: Result<(), OpError>| matches!(r, Err(OpError::InvalidOp(_)));
        let skew = |r: Result<(), OpError>| matches!(r, Err(OpError::UnsupportedVocab(_)));

        assert!(shape("board", &b, "create", board_create_payload("t", "a1")).is_ok());
        assert!(poison(shape("board", "tasks", "create", board_create_payload("t", "a1"))), "种子不发 create");
        let mut extra = board_create_payload("t", "a1");
        extra["landing_column_id"] = json!(null);
        assert!(poison(shape("board", &b, "create", extra)), "恰三键");
        assert!(poison(shape("board", &b, "create", board_create_payload("t", "not-a-key!"))));

        for (f, v) in [("title", json!("新名")), ("position", json!("a2")),
                       ("landing_column_id", json!(c)), ("done_column_id", json!(null)),
                       ("done_column_id", json!("done"))] {
            assert!(shape("board", "tasks", "set_field", json!({"field": f, "value": v})).is_ok(), "{f}");
        }
        assert!(poison(shape("board", &b, "set_field", json!({"field": "done_column_id", "value": "inbox"}))),
                "灵感列不能当角色");
        assert!(poison(shape("board", &b, "set_field", json!({"field": "position", "value": null}))));
        assert!(poison(shape("board", &b, "set_field", json!({"field": "created_at", "value": "x"}))));
        assert!(skew(shape("board", &b, "set_field", json!({"field": "color", "value": "x"}))), "未知字段 = 挂起");
        assert!(poison(shape("board", "nope", "set_field", json!({"field": "title", "value": "x"}))));

        assert!(shape("board", &b, "tombstone", json!({})).is_ok());
        assert!(poison(shape("board", "tasks", "tombstone", json!({}))), "种子看板不可删");
        assert!(poison(shape("board", &b, "tombstone", json!({"x": 1}))));
        assert!(skew(shape("board", &b, "link_add", json!({}))), "未知 kind = 挂起");

        assert!(shape("board_column", &c, "create_in_board", column_in_board_payload("t", "a1", &b)).is_ok());
        assert!(poison(shape("board_column", &c, "create_in_board", column_in_board_payload("t", "a1", "tasks"))),
                "种子看板的列只有五键 create 一种编码");
        let mut five = column_in_board_payload("t", "a1", &b);
        five.as_object_mut().unwrap().remove("board_id");
        assert!(poison(shape("board_column", &c, "create_in_board", five)), "恰六键");
        let mut idea = column_in_board_payload("t", "a1", &b);
        idea["kind"] = json!("idea");
        assert!(poison(shape("board_column", &c, "create_in_board", idea)));
        assert!(poison(shape("board_column", "todo", "create_in_board", column_in_board_payload("t", "a1", &b))));
        assert!(poison(shape("board_column", &c, "set_field", json!({"field": "board_id", "value": b}))),
                "board_id 是出生字段");
        // ⛔ 五键 create 多一个 board_id 键 = InvalidOp —— 这就是归属只能走新 kind 的理由。
        let mut six_on_create = column_in_board_payload("t", "a1", &b);
        let _ = &mut six_on_create;
        assert!(poison(shape("board_column", &c, "create", six_on_create)));
    }

    /// 删看板 × 迟到建列 / 挪卡(codex 实现审 2b 一轮 M5:要具体终态断言,不是只靠覆盖计数):
    /// 「删看板」一组与「建列 + 挪卡」一组并发事实,在 **replay 层交换 apply 到达顺序**,终态
    /// 一致,且那张卡落在收容区(死看板里的活列),不丢、能被看见。
    /// ⚠ 证据边界(二轮 L1):`remote_hlc` 用同一个 device_id、`feed_all` 直调 apply ——
    /// 它**不是**两设备经同步引擎(连续序号 / 传输)的交错验收,那一格归收敛随机流与真机。
    #[test]
    fn deleting_a_board_while_another_device_grows_it_converges_into_containment() {
        let b = Ulid::new().to_string();
        let c0 = Ulid::new().to_string();
        let late = Ulid::new().to_string();
        let item = Ulid::new().to_string();
        let common = vec![
            mk(&remote_hlc(FUTURE_MS, 1), "board", &b, "create", board_create_payload("工作", "a1")),
            mk(&remote_hlc(FUTURE_MS, 2), "board_column", &c0, "create_in_board", column_in_board_payload("待处理", "a1", &b)),
            mk(&remote_hlc(FUTURE_MS, 3), "item", &item, "create", item_create_payload("todo", Some("a0"))),
        ];
        let deleter = vec![mk(&remote_hlc(FUTURE_MS, 10), "board", &b, "tombstone", json!({}))];
        let grower = vec![
            mk(&remote_hlc(FUTURE_MS, 11), "board_column", &late, "create_in_board", column_in_board_payload("迟到的列", "a2", &b)),
            mk(&remote_hlc(FUTURE_MS, 12), "item", &item, "set_field", json!({"field": "stage", "value": late, "position": "a0"})),
        ];
        let state = |conn: &Connection| -> (Option<String>, String, bool) {
            let marker: Option<String> =
                conn.query_row("SELECT tombstoned_at FROM board WHERE id = ?1", [&b], |r| r.get(0)).unwrap();
            let stage: String = conn.query_row("SELECT stage FROM items WHERE id = ?1", [&item], |r| r.get(0)).unwrap();
            let col_live: bool = conn
                .query_row("SELECT tombstoned_at IS NULL FROM board_column WHERE id = ?1", [&late], |r| r.get(0))
                .unwrap();
            (marker, stage, col_live)
        };
        let mut finals = vec![];
        for order in [[&deleter, &grower], [&grower, &deleter]] {
            let (mut conn, mut clock) = fresh();
            feed_all(&mut conn, &mut clock, &common);
            for ops in order {
                feed_all(&mut conn, &mut clock, ops);
            }
            let row = crate::board::list_columns(&conn).unwrap().into_iter().find(|c| c.id == late).unwrap();
            assert!(row.board_deleted && !row.deleted && row.live_items == 1, "卡在收容区里可见");
            assert!(!crate::board::is_live_task_column(&conn, &late).unwrap(), "收容区只出不进");
            finals.push(state(&conn));
        }
        assert_eq!(finals[0], finals[1], "两种到达顺序终态一致");
        assert_eq!(finals[0].1, late);
    }
}
