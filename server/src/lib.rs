//! zhujian-syncd —— 朱简同步专用服务(sync-protocol §4)。
//!
//! 单 Rust 二进制:设备鉴权(Ed25519 挑战应答;准入开放,封禁表拒名单——
//! open-signup)+ 账户内密文帧路由 + 内存信箱 + 配对盲桥。**对一切用户内容
//! 零知识**:信封(sync-proto)是唯一可读面,`blob` 恒是域子钥下的密文;落盘
//! 只有 registry(账户/设备/公钥)与封禁表,日志只记元数据与计量(§11 落盘清单)。
//!
//! 库面暴露 [`serve`] 供集成测在随机端口起真服务;`main.rs` 是薄壳。

mod conn;
mod day_log;
mod delete_account;
pub mod hub;
pub mod registry;
// 测试容器目录(per-pid)。刻意不带 cfg(test):tests/integration.rs 是独立二进制,
// 把本 crate 当普通依赖链接,看不见 cfg(test) 里的东西 —— 详见该模块顶部。
#[doc(hidden)]
pub mod test_temp;
pub mod throttle;

use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use axum::extract::{Query, State, WebSocketUpgrade};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::Router;
use tokio::task::JoinHandle;

pub use day_log::keep_log_in;
use hub::Hub;
use registry::{
    EarlyAccounts, Entitlement, Registry, RevokeError, RevokeOutcome, SetEntitlementError,
};

/// WS 层的读写缓冲起步大小(库默认 128 KiB,一条连接上来就先占住)。朱简的帧平时几百字节;
/// 来大帧时缓冲自己会长。
const WS_BUFFER_BYTES: usize = 8 * 1024;

/// 每条连接在内存里预留多少(启动时的内存包络拿它算,见 [`serve_inner`])。
///
/// 大头是 WS 层的一收一发两块缓冲:它们只长不缩,一条连接只要收过、发过一枚最大的帧
/// (客户端切图 / 切操作都按 256 KiB),就各占着二百多 KiB 直到断开。读数由
/// `tests/real_binary.rs` 每次在 Linux 上现量,量出来比它大就红。
pub const CONN_RESERVE_BYTES: usize = 576 * 1024;

/// 单条连接的下行队列,槽位本身(不含内容)至多占多少:对端不读、又一直招来控制帧时的最坏值。
/// 它**不在**上面那个预留里 —— 造得出这种连接的得先登录,一个账户至多几十 MiB,要攒上百条才
/// 顶得穿内存,后果是进程重启几秒、不丢数据。知情。
const CONN_QUEUE_SLOTS_MAX_BYTES: usize = 2 * 1024 * 1024;

/// 服务配置。容量/超时是规格常量的可注入形态(sync-protocol §3/§4)——`main`
/// 恒用规格默认([`Config::new`]),集成测注入小值/短时把「溢出丢最老 / TTL /
/// 静默判死」测进秒级(显式参数化,不是回退兜底)。
#[derive(Clone)]
pub struct Config {
    pub banlist_path: PathBuf,
    pub registry_path: PathBuf,
    pub mailbox_max_bytes: usize,
    pub mailbox_max_frames: usize,
    pub mailbox_ttl: Duration,
    pub pair_slot_ttl: Duration,
    /// 全局同时开着的配对槽数上限(超限 = busy;codex P2-e 轮 M2 的资源面)。
    pub pair_slot_cap: usize,
    pub silence_timeout: Duration,
    pub sweep_interval: Duration,
    /// 每账户设备数**服务器安全硬帽**(epoch-plan §5.2 #2 / billing-plan §5 两层判据
    /// 的容量层;商业层 seat_quota 走 entitlement,两层取 min、双错误码)。
    pub device_cap: usize,
    /// 纪元席位租约 TTL(billing-plan §5:未消费到点即失效;正常流程同一条短连接
    /// 内秒级消费,长 TTL 只是仪式重试余量)。
    pub seat_lease_ttl: Duration,
    /// 全局统一内存预算(§5.2 #2:信箱 + 在线下行队 + 配对桥一个体系)。用量派生不存
    /// (hub 现算),宁拒不 OOM。与连接数一起受内存包络约束(见 [`serve_inner`])。
    pub budget_global_bytes: usize,
    /// 上面那本账里,每枚带内容的帧除 blob 以外另计多少(见 `hub::FRAME_OVERHEAD_BYTES`)。
    pub frame_overhead_bytes: usize,
    /// 每账户预算份额(超则先驱逐该账户 mailbox 最老,再摘占用最大的在线连接)。
    pub budget_account_bytes: usize,
    /// 单连接下行字节闸(§5.2 #4;帧数闸 = channel 容量既有,双闸齐拦慢客户端)。直投一台的
    /// 大帧,对面的队过了它的八分之一就先扣着回执(conn.rs 的 `HeldAcks`)。
    pub conn_max_bytes: usize,
    /// 配对桥每槽累计配额(§5.2 #5:帧数 / 字节,超即烧槽)。
    pub pair_slot_max_frames: u64,
    pub pair_slot_max_bytes: usize,
    /// 达量速率(169,工序 3;字节/秒)。超月度 grant 后普通会话按此速率排队。宽松
    /// 默认 1 MiB/s=现网无感;启动校验 `device_cap·MAX_FRAME/rate ≤ silence/3`(见
    /// [`serve_inner`]),注入的小 rate 也过此校验、不许贴界。
    pub throttle_rate_bps: u64,
    /// meters sidecar 路径(粗 checkpoint 落 fastlane_used+period;grant 在 registry)。
    pub meters_path: PathBuf,
    /// checkpoint 时间触发(默认 60s;与脏字节阈值谁先到谁触发)。
    pub checkpoint_interval: Duration,
    /// checkpoint 脏字节阈值(默认 16 MiB;有状态、丢一次 tick 不退化)。
    pub checkpoint_dirty_bytes: u64,
    /// 免费档月度 fastlane 额度(169;默认 = `registry::FREE_FASTLANE_BYTES_PER_MONTH`
    /// 300 MiB,是「草值、开闸前按真实观测定」)。生产用默认;**测试注入小值烤限速
    /// 路径**(fresh 账户 grant floor 即取此值,无需 admin 也能触发越额)。
    pub free_fastlane_bytes_per_month: u64,
    /// 免费档席位数(默认 = `registry::FREE_SEAT_QUOTA` 2)。推广期生产走 CLI
    /// `--free-seat-quota 4` 注入=夫妻各手机+电脑够用、比逐个 admin 提额简单;收费期
    /// 改回默认即可、不重编。**测试恒用默认 2**(registry/hub 单元测有 free=2 假设,
    /// 别改常量)。硬帽 `device_cap` 是另一层、两层取 min,故此值 ≤ device_cap 才有意义。
    pub free_seat_quota: u32,
    /// 开卖前就有的账户免费多几台(生产走 `--early-before` + `--early-seat-quota`;默认没有)。
    pub early_accounts: Option<EarlyAccounts>,
    /// 停机 drain 超时(169;默认 5s)。SIGTERM 关栅后等 in-flight 计数归零的上限;
    /// 超时 = best-effort checkpoint + 非零退出(不称最终快照)。测试注入短值烤超时路径。
    pub shutdown_drain_timeout: Duration,
    /// 未鉴权握手截止(2026-07-31 防御评审):Fresh 态连接必须在此窗内完成
    /// Auth / RegisterFirst / PairJoin,否则断开。静默判死对「定时 ping 保活的空
    /// 连接」无效,这道是绝对钟——ping 不续命。PairJoined 放宽到槽 TTL + 余量,
    /// Authed 解除(只剩静默判死)。
    pub handshake_timeout: Duration,
    /// 全局并发连接硬上界(同上评审:连接耗尽 DoS 的进程自身闸)。超限的 WS
    /// upgrade 直接 503,permit 由连接任务 RAII 持有到死(abort/panic 不漏)。
    /// 一台设备**每本空间**占一条。要再抬,先看 [`serve_inner`] 那道内存包络。
    /// 生产单元另须 `LimitNOFILE > max_conns + 预留`(deploy §1)。
    pub max_conns: usize,
    /// 其中还没登录的至多几条(#143)⇒ 没账户的人再怎么连,也占不满给登录过的设备留的位子。
    /// 平常一条连接只在握手那一下没登录;入了配对槽、等着被放行的那台一直算没登录。
    pub max_preauth_conns: usize,
    /// 创号令牌桶:桶深 / 每枚补墨间隔(只对「真要新建账户」花令牌;默认
    /// `registry::SIGNUP_BURST` / `SIGNUP_REFILL_SECS`,测试注小值烤洪泛路径)。
    pub signup_burst: u32,
    pub signup_refill: Duration,
    /// 账户目录硬上界(每次创号全量重写 registry.json、账户条目永不回收——无上界
    /// = 磁盘与 O(n²) 写放大不封顶;默认 `registry::MAX_ACCOUNTS`)。
    pub max_accounts: usize,
}

impl Config {
    /// 规格默认(§3/§4:信箱 64 MiB·8192 帧·TTL 72h,槽 TTL 10 分钟,静默 90s)。
    pub fn new(banlist_path: PathBuf, registry_path: PathBuf) -> Self {
        let meters_path = registry_path.with_file_name("meters.json");
        Config {
            banlist_path,
            registry_path,
            mailbox_max_bytes: sync_proto::MAILBOX_MAX_BYTES,
            mailbox_max_frames: sync_proto::MAILBOX_MAX_FRAMES,
            mailbox_ttl: Duration::from_secs(sync_proto::MAILBOX_TTL_SECS),
            pair_slot_ttl: Duration::from_secs(sync_proto::PAIR_SLOT_TTL_SECS),
            pair_slot_cap: 4096,
            silence_timeout: Duration::from_secs(sync_proto::SILENCE_TIMEOUT_SECS),
            sweep_interval: Duration::from_secs(60),
            device_cap: 8,
            seat_lease_ttl: Duration::from_secs(sync_proto::SEAT_LEASE_TTL_SECS),
            budget_global_bytes: 224 * 1024 * 1024,
            frame_overhead_bytes: hub::FRAME_OVERHEAD_BYTES,
            budget_account_bytes: 96 * 1024 * 1024,
            conn_max_bytes: 32 * 1024 * 1024,
            pair_slot_max_frames: 256,
            pair_slot_max_bytes: 4 * 1024 * 1024,
            throttle_rate_bps: 1024 * 1024, // 1 MiB/s(宽松:上界 8·1MiB/1MiBps=8s ≤ 90/3)
            meters_path,
            checkpoint_interval: Duration::from_secs(60),
            checkpoint_dirty_bytes: 16 * 1024 * 1024,
            free_fastlane_bytes_per_month: registry::FREE_FASTLANE_BYTES_PER_MONTH,
            free_seat_quota: registry::FREE_SEAT_QUOTA,
            early_accounts: None,
            shutdown_drain_timeout: Duration::from_secs(5),
            handshake_timeout: Duration::from_secs(15),
            max_conns: 256,
            max_preauth_conns: 64,
            signup_burst: registry::SIGNUP_BURST,
            signup_refill: Duration::from_secs(registry::SIGNUP_REFILL_SECS),
            max_accounts: registry::MAX_ACCOUNTS,
        }
    }
}

/// 停机退出码真值表(169,codex 实现审 M:提成无副作用小函数便于测,避免测里
/// `process::exit`)。**唯一成功出口 = 干净 drain + 落盘成功**;其余非零(超时/落盘失败/
/// worker 无 ack 都不得声称最终快照)。SIGTERM 编排是 `#[cfg(unix)]`,非 unix 只测里用。
#[cfg_attr(not(unix), allow(dead_code))]
pub(crate) fn shutdown_exit_code(drained: bool, flush_ok: bool) -> i32 {
    if drained && flush_ok {
        0
    } else {
        1
    }
}

/// 极简日志:stderr 一行一事,UTC 时间戳;开了 `--log-dir` 再往盘上存一份(见 day_log)。
/// **永不落帧内容与密钥**(§4)。
pub(crate) fn logln(line: String) {
    let now = time::OffsetDateTime::now_utc();
    let ts = now
        .format(&time::format_description::well_known::Rfc3339)
        .unwrap_or_else(|_| "-".into());
    let line = format!("[{ts}] {line}\n");
    eprint!("{line}");
    if !day_log::keep(now.date(), line) {
        eprintln!("[{ts}] ERROR 盘跟不上,上一行没存进 --log-dir");
    }
}

/// 停机的唯一出口:日志先写完再退。
#[cfg(unix)]
fn quit(code: i32) -> ! {
    day_log::finish();
    std::process::exit(code)
}

/// 绑定并启动(`/ws` 同步面 + `/healthz` 探针 + 定期清扫)。
/// 返回实际监听地址(`:0` 时拿随机端口,集成测用)与服务任务柄。
pub async fn serve(
    listen: SocketAddr,
    cfg: Config,
) -> std::io::Result<(SocketAddr, JoinHandle<()>)> {
    let (addr, _admin, handle) = serve_inner(listen, None, cfg).await?;
    Ok((addr, handle))
}

/// 同 [`serve`],另起 **admin 面**(H1 运营侧吊销,deploy §2):
/// * **只许回环地址**(fail-fast 拒绝其它绑定)——生产 Caddy 把公网域名整站反代
///   到同步端口,admin 若同端口挂路由就等于公开;且经反代的请求源地址恒是
///   localhost,来源过滤形同虚设。物理分端口 + 不进反代,才是网络边界。
/// * **必须带 admin token**(≥ 32 字符;请求头 `Authorization: Bearer <token>`)
///   ——回环只隔离网络,不隔离共机的其它进程(本机还跑着 Docker/napcat 等,
///   SSRF/容器逃逸都够得着 127.0.0.1),吊销是破坏性接口,再加一道钥匙。
/// 返回 (同步地址, admin 地址, 服务柄)。
pub async fn serve_with_admin(
    listen: SocketAddr,
    admin_listen: SocketAddr,
    admin_token: String,
    cfg: Config,
) -> std::io::Result<(SocketAddr, SocketAddr, JoinHandle<()>)> {
    if !admin_listen.ip().is_loopback() {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            format!("--admin-listen 只许回环地址(127.0.0.1/::1),拒绝 {admin_listen}"),
        ));
    }
    let admin_token = admin_token.trim().to_owned();
    if admin_token.len() < 32 {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            "admin token 太短(≥ 32 字符;openssl rand -hex 32 生成)",
        ));
    }
    let (addr, admin, handle) = serve_inner(listen, Some((admin_listen, admin_token)), cfg).await?;
    Ok((addr, admin.expect("admin_listen 已给必有"), handle))
}

async fn serve_inner(
    listen: SocketAddr,
    admin_listen: Option<(SocketAddr, String)>,
    cfg: Config,
) -> std::io::Result<(SocketAddr, Option<SocketAddr>, JoinHandle<()>)> {
    // 席位闸配置不变量(codex 160 L6):register_first 的「席位闸空成立」论证依赖
    // 硬帽 ≥1;0 帽=谁也注册不上、0 TTL=租约生成即死,都是配置错误,fail-fast。
    if cfg.device_cap == 0 {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            "device_cap 须 ≥1(0=任何设备都注册不上,配置错误)",
        ));
    }
    // 名册容量硬闸的**配置侧**(identity-plan §5.13):一份 `Roster` 帧的条数上界是
    // 协议常量,而 `device_cap` 决定了一个账户能长到多大——两者不校齐,就会出现
    // 「注册得进去、名册发不出来」的账户。**先校配置、再 load registry**(三轮裁决:
    // 顺序写死),故超帽的配置连启动都过不去,不会走到存量那道闸。
    if cfg.device_cap > sync_proto::MAX_ROSTER_DEVICES {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            format!(
                "device_cap({}) 超过 MAX_ROSTER_DEVICES({})——名册帧有硬上界,先改协议常量与 §5.13 那张资源表再抬设备帽",
                cfg.device_cap,
                sync_proto::MAX_ROSTER_DEVICES
            ),
        ));
    }
    if cfg.seat_lease_ttl.is_zero() {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            "seat_lease_ttl 须 >0(0=租约生成即死,满席纪元切换被堵死)",
        ));
    }
    // 洪泛闸配置不变量(2026-07-31 评审):三道闸的 0 值都是「谁也进不来」的配置
    // 错误,fail-fast 拒启,不留静默全拒的残废服务。
    if cfg.max_conns == 0 {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            "max_conns 须 ≥1(0=任何连接都进不来,配置错误)",
        ));
    }
    if cfg.max_preauth_conns == 0 || cfg.max_preauth_conns > cfg.max_conns {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            format!(
                "max_preauth_conns({}) 须在 1..=max_conns({}) 之内(每条连接都要先经过「没登录」那一格)",
                cfg.max_preauth_conns, cfg.max_conns
            ),
        ));
    }
    if cfg.handshake_timeout.is_zero() {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            "handshake_timeout 须 >0(0=连接一到就被判死,配置错误)",
        ));
    }
    if cfg.signup_burst == 0 || cfg.signup_refill.is_zero() {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            "signup_burst 须 ≥1 且 signup_refill 须 >0(0=永远建不了新账户,配置错误)",
        ));
    }
    if cfg.max_accounts == 0 {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            "max_accounts 须 ≥1(0=永远建不了新账户,配置错误)",
        ));
    }
    // 组合内存包络(codex 三轮 H1;#143 重算):三块加起来必须压在 `MemoryMax − 进程基线预留`
    // 之内,超即拒启(配置组合错误,不静默上线等 OOM):
    //   ① hub 的统一预算(信箱 + 在线下行队 + 配对桥);
    //   ② 每条连接的预留(缓冲等,见 [`CONN_RESERVE_BYTES`]);
    //   ③ 每条没登录的连接另加一枚最大的半帧 —— 它不用有账户就造得出来,得当真算。
    // **不在账里的**:登录过的连接各卡一枚 1 MiB 半帧、或让控制帧塞满自己的下行队(每条至多
    // `CONN_QUEUE_SLOTS_MAX_BYTES`)。要先攒几十个账户才顶得穿,后果是进程重启几秒、不丢数据。
    const MEMORY_ENVELOPE_BYTES: usize = 448 * 1024 * 1024; // 512M MemoryMax − 64MiB 基线
    // 全程 checked 算术(codex 四轮 M1:release 下 usize 回绕会让超大配置算出小
    // envelope 混过校验);任一步溢出 = 配置荒谬,与超限同款拒启。
    let envelope = (|| {
        let conns = cfg.max_conns.checked_mul(CONN_RESERVE_BYTES)?;
        let preauth = cfg.max_preauth_conns.checked_mul(sync_proto::MAX_FRAME_BYTES)?;
        cfg.budget_global_bytes.checked_add(conns)?.checked_add(preauth)
    })();
    match envelope {
        Some(envelope) if envelope <= MEMORY_ENVELOPE_BYTES => {}
        _ => {
            return Err(std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                format!(
                    "内存包络超限或溢出:budget_global({}) + max_conns({}) × {CONN_RESERVE_BYTES} + max_preauth_conns({}) × {} = {:?}B,上限 {MEMORY_ENVELOPE_BYTES}B——降 max_conns/budget 或抬 MemoryMax 后改包络常量",
                    cfg.budget_global_bytes,
                    cfg.max_conns,
                    cfg.max_preauth_conns,
                    sync_proto::MAX_FRAME_BYTES,
                    envelope
                ),
            ));
        }
    }
    let slots = cfg
        .mailbox_max_frames
        .checked_add(hub::REALTIME_HEADROOM)
        .and_then(|n| n.checked_mul(std::mem::size_of::<sync_proto::ServerMsg>()));
    if slots.is_none_or(|b| b > CONN_QUEUE_SLOTS_MAX_BYTES) {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            format!(
                "mailbox_max_frames({}) 太大:单条连接的下行队光槽位就要 {slots:?}B,上限 {CONN_QUEUE_SLOTS_MAX_BYTES}B",
                cfg.mailbox_max_frames
            ),
        ));
    }
    // 达量限速上界校验(169,工序 3;codex C/G,§4 不变量②③):单帧最大限速等待
    // = device_cap·MAX_FRAME/rate ≤ silence/3(留 2/3 给路由/调度/心跳,其中至多 1/3 归
    // 扣着的回执,见 conn.rs 的 `HeldAcks`)。注入的 rate
    // 也过此校验、不许贴界配死限速(测试用小 quota 烤限速路径,不动这条上界)。
    if cfg.throttle_rate_bps == 0 {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            "throttle_rate_bps 须 >0(0=限速即死锁,§4 不变量①)",
        ));
    }
    // 毫秒口径避免 as_secs 把亚秒 silence(测试用)截成 0:
    //   device_cap·MAX_FRAME·3 ≤ rate·silence_s  ⇔  device_cap·MAX_FRAME·3·1000 ≤ rate·silence_ms
    let max_wait_num = (cfg.device_cap as u128) * (sync_proto::MAX_FRAME_BYTES as u128) * 3 * 1000;
    let bound = (cfg.throttle_rate_bps as u128) * cfg.silence_timeout.as_millis();
    if max_wait_num > bound {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            format!(
                "throttle 上界超 silence/3:device_cap({})·MAX_FRAME·3 > rate({} B/s)·silence({}ms)——提高 throttle_rate_bps 或降 device_cap",
                cfg.device_cap,
                cfg.throttle_rate_bps,
                cfg.silence_timeout.as_millis()
            ),
        ));
    }
    let registry = Registry::load(&cfg.banlist_path, cfg.registry_path.clone())?;
    // 存量目录超上界(codex M2):升级/改配置后可能带着超额目录启动——存量用户
    // 照常服务(fail-fast 拒启会把全体用户一起断掉,比超额更糟),但启动即响亮
    // 告警,不等第一次创号才暴露。
    let n_accounts = registry.account_count();
    if n_accounts >= cfg.max_accounts {
        logln(format!(
            "ERROR 账户目录 {n_accounts} 条已达/超 max_accounts={},新创号将被拒——运营处置(抬上界或清理墓碑,deploy §2)",
            cfg.max_accounts
        ));
    }
    let sweep_interval = cfg.sweep_interval;
    let meters_path = cfg.meters_path.clone();
    let checkpoint_interval = cfg.checkpoint_interval;
    let checkpoint_dirty = cfg.checkpoint_dirty_bytes;
    let hub = Arc::new(Hub::new(cfg, registry));
    // 启动从 sidecar 恢复计量(fastlane_used+period;损坏=从零+告警,grant 在 registry)。
    hub.restore_meters(throttle::load_sidecar(&meters_path));
    let app = Router::new()
        .route("/ws", get(ws_upgrade))
        .route(sync_proto::DELETE_ACCOUNT_PATH, get(delete_account::upgrade))
        .route("/healthz", get(healthz))
        .with_state(hub.clone());
    let listener = tokio::net::TcpListener::bind(listen).await?;
    let addr = listener.local_addr()?;
    // admin 面先绑后起(端口占用当场爆,不留「同步在跑、admin 没起」的静默残废);
    // 任务柄交给主服务任务,主服务退出时一并收掉(不留无主 detached 任务)。
    let mut admin_task: Option<JoinHandle<()>> = None;
    let admin_addr = match admin_listen {
        None => None,
        Some((al, token)) => {
            // 鉴权做成 Router 层 middleware(159 codex M3):handler 的 extractor
            // (Query 数字解析等)在 middleware **之后**才跑——无 token 的请求连参数
            // 都不被看一眼,恒 401 而非 extractor 的 400;单一真相源,后加路由不会漏。
            let st = AdminState { hub: hub.clone(), token: Arc::new(token) };
            let admin_app = Router::new()
                .route("/admin/version", get(admin_version))
                .route("/admin/devices", get(admin_devices))
                .route("/admin/revoke", post(admin_revoke))
                .route("/admin/set-admin", post(admin_set_admin))
                .route("/admin/entitlement", get(admin_entitlement_get).post(admin_entitlement_set))
                .route_layer(axum::middleware::from_fn_with_state(st.clone(), admin_auth_mw))
                .with_state(st);
            let admin_listener = tokio::net::TcpListener::bind(al).await?;
            let bound = admin_listener.local_addr()?;
            admin_task = Some(tokio::spawn(async move {
                if let Err(e) = axum::serve(admin_listener, admin_app).await {
                    logln(format!("ERROR admin 面退出:{e}"));
                }
            }));
            logln(format!("INFO admin 面监听 http://{bound}/admin(仅回环 + bearer token)"));
            Some(bound)
        }
    };
    let sweep_hub = hub.clone();
    let ckpt_hub = hub.clone();
    // meters checkpoint 的**唯一写者**是下方 worker(codex 实现审 H-2:worker 与
    // SIGTERM 都直调会并发写同一 tmp、旧快照覆盖新)。SIGTERM 的 final flush 不直接
    // 落盘,而是经此命令通道请 worker 落一次、等 oneshot ack。
    let (flush_tx, flush_rx) =
        tokio::sync::mpsc::channel::<tokio::sync::oneshot::Sender<std::io::Result<()>>>(4);
    // 停机信号(SIGTERM/SIGINT):关计量准入栅栏 + 等 in-flight 计数退栏 → 请 worker
    // final flush、等 ack → 退出(169,codex H-3;仅 unix,生产 linux)。drain 后无新
    // 计数,worker 的 flush 是真最终计量快照。
    #[cfg(unix)]
    {
        let term_hub = hub.clone();
        let flush_tx = flush_tx.clone();
        tokio::spawn(async move {
            use tokio::signal::unix::{signal, SignalKind};
            let mut term = match signal(SignalKind::terminate()) {
                Ok(s) => s,
                Err(e) => {
                    logln(format!("WARN 监听 SIGTERM 失败,停机 checkpoint 不可用:{e}"));
                    return;
                }
            };
            let mut intr = signal(SignalKind::interrupt()).ok();
            tokio::select! {
                _ = term.recv() => {}
                _ = async { match intr.as_mut() { Some(i) => { i.recv().await; }, None => std::future::pending::<()>().await } } => {}
            }
            logln("INFO 收到停机信号:关计量准入栅栏 → drain → 请 worker 最终 checkpoint → 退出".into());
            // 干净 drain(active 归零)才有资格声称最终快照 + 退 0;超时=best-effort、退非零。
            let drained = term_hub.shutdown_admissions().await;
            let (ack_tx, ack_rx) = tokio::sync::oneshot::channel();
            if flush_tx.send(ack_tx).await.is_err() {
                logln("ERROR checkpoint worker 已停,无法 final flush——退出 1".into());
                quit(1);
            }
            // 保留具体错误(codex L:别只留 bool)——drain 与 flush 各自失败分别高优记录。
            let flush_result = ack_rx.await;
            let flush_ok = matches!(flush_result, Ok(Ok(())));
            if !drained {
                logln("ERROR 停机 drain 超时:best-effort checkpoint 已发但非最终快照(计量窗丢失,grant 在 registry 不受影响)".into());
            }
            match &flush_result {
                Ok(Ok(())) => {}
                Ok(Err(e)) => logln(format!("ERROR 最终 meters checkpoint 落盘失败:{e}(计量窗丢失,grant 在 registry 不受影响)")),
                Err(_) => logln("ERROR checkpoint worker 未回 ack(已停),final flush 未确认".into()),
            }
            let code = shutdown_exit_code(drained, flush_ok);
            if code == 0 {
                logln("INFO 计量已 drain + 最终 meters checkpoint 完成,退出 0".into());
            } else {
                logln(format!("WARN 停机非干净收尾(drain={drained} flush_ok={flush_ok}),退出 {code}"));
            }
            quit(code);
        });
    }
    // SIGHUP 热重载封禁表(`systemctl reload`):经 hub::reload_banlist 编排——
    // 换集合 + banned 在线设备当场摘租约/kick/烧槽(即时失权,open-signup §1.2);
    // 未涉账户连接不断、信箱不丢。仅 unix(生产 linux);Windows 本机测试无此面,
    // 改动仍可重启生效。
    #[cfg(unix)]
    {
        let sig_hub = hub.clone();
        tokio::spawn(async move {
            use tokio::signal::unix::{signal, SignalKind};
            let mut hup = match signal(SignalKind::hangup()) {
                Ok(s) => s,
                Err(e) => {
                    logln(format!("WARN 监听 SIGHUP 失败,封禁表热重载不可用(仍可重启生效):{e}"));
                    return;
                }
            };
            // 锁不跨 await:reload 同步完成、锁在语句内即释放,下一次 await 是 recv。
            while hup.recv().await.is_some() {
                match sig_hub.reload_banlist() {
                    Ok(n) => logln(format!("INFO SIGHUP 封禁表已重载,当前封禁 {n} 个账户")),
                    Err(e) => logln(format!("ERROR SIGHUP 封禁表重载失败,保留旧集合:{e}")),
                }
            }
        });
    }
    // flush_tx keepalive:移进 handle 任务,让命令通道随服务存活(否则非 unix 无
    // SIGTERM 持有者时 flush_rx 立即见 all-senders-dropped)。
    let handle = tokio::spawn(async move {
        let _flush_tx_keepalive = flush_tx;
        let sweeper = tokio::spawn(async move {
            let mut tick = tokio::time::interval(sweep_interval);
            tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
            loop {
                tick.tick().await;
                sweep_hub.sweep();
                sweep_hub.roll_grants_now(); // 月初建当月 grant(169;非月初为 no-op)
            }
        });
        // meters checkpoint worker(169,工序 3;**唯一 sidecar 写者**——H-2):
        // interval / dirty 阈值事件(checkpoint_nudge)/ SIGTERM final flush 命令三触发,
        // 串行处理。有状态判据(dirty_bytes 累计),丢一次唤醒不退化;落盘失败保留 dirty。
        let checkpointer = tokio::spawn(async move {
            let poll = checkpoint_interval.min(Duration::from_secs(10)).max(Duration::from_millis(200));
            let mut tick = tokio::time::interval(poll);
            tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
            let mut last = tokio::time::Instant::now();
            let mut flush_rx = flush_rx;
            loop {
                tokio::select! {
                    _ = tick.tick() => {}
                    _ = ckpt_hub.checkpoint_nudge().notified() => {}
                    cmd = flush_rx.recv() => match cmd {
                        // SIGTERM final flush:无条件落一次、回 ack(唯一写者串行,无并发覆盖)。
                        Some(ack) => {
                            let _ = ack.send(ckpt_hub.checkpoint_meters());
                            continue;
                        }
                        None => break, // 命令通道全关(服务停机):worker 退出
                    },
                }
                let dirty = ckpt_hub.meters_dirty_bytes();
                if dirty > 0 && (dirty >= checkpoint_dirty || last.elapsed() >= checkpoint_interval) {
                    match ckpt_hub.checkpoint_meters() {
                        Ok(()) => last = tokio::time::Instant::now(),
                        Err(e) => logln(format!(
                            "ERROR meters checkpoint 落盘失败(dirty 保留,下轮重试):{e}"
                        )),
                    }
                }
            }
        });
        // admin 面是真被监督的:任一监听退出,另一侧一并收掉、整个服务任务结束
        // (fail-fast,生产交 systemd Restart=always 拉起;不留「同步在跑、admin
        // 悄悄死了」的静默残废)。
        match admin_task {
            None => {
                if let Err(e) = axum::serve(listener, app).await {
                    logln(format!("ERROR 服务退出:{e}"));
                }
            }
            Some(mut admin) => {
                tokio::select! {
                    r = axum::serve(listener, app) => {
                        if let Err(e) = r {
                            logln(format!("ERROR 服务退出:{e}"));
                        }
                        admin.abort();
                    }
                    _ = &mut admin => {
                        logln("ERROR admin 面退出,同步服务一并退出(fail-fast,交 systemd 拉起)".into());
                    }
                }
            }
        }
        sweeper.abort();
        checkpointer.abort();
    });
    logln(format!("INFO zhujian-syncd 监听 ws://{addr}/ws"));
    Ok((addr, admin_addr, handle))
}

/// admin 面状态:hub + bearer token(回环之外的第二道钥匙,见 serve_with_admin)。
#[derive(Clone)]
struct AdminState {
    hub: Arc<Hub>,
    token: Arc<String>,
}

/// admin 参数(两个接口同形)。open-signup §1.5 起 account 可选:devices 查询仍
/// 必填;revoke 缺 account 时按 device 反查属主(同一把 registry 锁内原子完成)。
#[derive(serde::Deserialize)]
struct AdminQuery {
    account: Option<String>,
    device: Option<String>,
    /// `POST /admin/set-admin` 的开关(367)。**显式必填**、只认 `true`/`false`。
    on: Option<String>,
}

/// admin 面统一鉴权 middleware(159 codex M3):**先于一切 handler 与 extractor**
/// ——无 token/错 token 恒 401,请求参数看都不看(不给未鉴权请求任何解析面)。
async fn admin_auth_mw(
    State(st): State<AdminState>,
    req: axum::extract::Request,
    next: axum::middleware::Next,
) -> Response {
    if !admin_authorized(req.headers(), &st.token) {
        return (StatusCode::UNAUTHORIZED, "缺/错 Authorization: Bearer <admin-token>\n")
            .into_response();
    }
    next.run(req).await
}

/// `Authorization: Bearer <token>` 核验。token 是 64 位随机 hex;虽然 admin 面只绑
/// 127.0.0.1,仍用常量时间比较——不给同机进程(Docker/SSRF 打到环回)留逐字节短路的
/// 计时侧信道(codex 二审)。
fn admin_authorized(headers: &axum::http::HeaderMap, token: &str) -> bool {
    let provided = headers
        .get(axum::http::header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer "));
    match provided {
        Some(p) => constant_time_eq(p.as_bytes(), token.as_bytes()),
        None => false,
    }
}

/// 定长常量时间比较(长度不等直接 false——token 长度非机密)。避免逐字节短路的计时泄漏。
fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (x, y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

/// GET /admin/version → 这只二进制的身份(366):从哪个 commit 构建、构建时工作区
/// 脏不脏、什么时候构建的。指纹由 `build.rs` 焊在编译期,见那里的顶注。
///
/// **为什么挂 admin 面而不是 `/healthz` 边上**:同步面整个经 Caddy 反代对外
/// (`sync.zhujian.app` 一条 `reverse_proxy`,没有按路径分流),把构建指纹挂那儿
/// 等于白送一条「这台跑的是哪一版」的公开情报。门禁在本机 ssh 过去问一句就够,
/// 不值得为省这一跳新开一个对外面。
///
/// `/healthz` 刻意只回一个词(见 [`healthz`])——它是 Caddy→syncd 的传输链探针,别在它
/// 身上加字段。
async fn admin_version() -> (StatusCode, String) {
    let epoch: i64 = env!("ZJ_BUILD_EPOCH")
        .parse()
        .expect("build.rs 只写十进制秒");
    let built_at = time::OffsetDateTime::from_unix_timestamp(epoch)
        .expect("build.rs 写的是 SystemTime 取的秒,恒在合法域内")
        .format(&time::format_description::well_known::Rfc3339)
        .expect("Rfc3339 格式化 UTC 时刻无失败路径");
    let body = serde_json::json!({
        "pkg_version": env!("CARGO_PKG_VERSION"),
        "commit": env!("ZJ_BUILD_COMMIT"),
        // 脏 = 构建时 server/ 或 sync-proto/ 有未提交改动,那么 commit 这一格
        // **说不全**这只二进制是什么。门禁见 true 即红,不必再比对提交历史。
        "dirty": env!("ZJ_BUILD_DIRTY") == "true",
        "built_at": built_at,
    });
    (StatusCode::OK, format!("{body}\n"))
}

/// GET /admin/devices?account=… → 该账户已注册设备 JSON 数组(吊销前先核对;
/// 未知账户 = 空数组,与「有账户零设备」不作区分——admin 面不需要探测语义)。
///
/// **367 起每项带 `admin` 标记**:`[{"device":"…","admin":true}, …]`(此前是裸的
/// device_id 字符串数组)。回填工序要照它挑一台设 `POST /admin/set-admin`,
/// 而「这个账户有没有管理设备」正是那张回填清单的判据(deploy §2)。
async fn admin_devices(
    State(st): State<AdminState>,
    Query(q): Query<AdminQuery>,
) -> (StatusCode, String) {
    let Some(account) = q.account.as_deref() else {
        return (StatusCode::BAD_REQUEST, "缺 account 参数\n".into());
    };
    let reg = st.hub.registry.lock().unwrap();
    let devices: Vec<serde_json::Value> = reg
        .devices_of(account)
        .into_iter()
        .map(|d| {
            let admin = reg.is_admin(account, &d);
            serde_json::json!({ "device": d, "admin": admin })
        })
        .collect();
    (
        StatusCode::OK,
        serde_json::to_string(&devices).expect("Vec<Value> 序列化无失败路径"),
    )
}

/// POST /admin/set-admin?account=…&device=…&on=true|false → 设 / 清管理设备(367,
/// identity-plan §5.6-6)。两个用途:
///
/// 1. **存量账户的一次性回填**——服务器当初没记谁是首台(`accounts` 有序但不记注册
///    时刻),故首台**已经查不出来了**;回填之前该账户的用户面设备管理**整条不可用**
///    (fail-closed,不是 bug)。先 `GET /admin/devices` 核对再点一台。
/// 2. **逃生口**——「只设了一台管理设备而它丢了」时重设一台。故本端点**刻意允许**
///    破坏「至少留一台管理设备」那条不变量(它只约束用户面)。
///
/// 200=已改 / 200 幂等无变化(回执说清)/ 400=缺参数或 on 不是 true|false /
/// 404=设备不在该账户(先 GET /admin/devices)/ 500=落盘失败(未生效)。
async fn admin_set_admin(
    State(st): State<AdminState>,
    Query(q): Query<AdminQuery>,
) -> (StatusCode, String) {
    let (Some(account), Some(device)) = (q.account.as_deref(), q.device.as_deref()) else {
        return (StatusCode::BAD_REQUEST, "缺 account 或 device 参数\n".into());
    };
    // on 显式必填:少一个字母就变成「清掉管理位」这种事,绝不给默认值。
    let on = match q.on.as_deref() {
        Some("true") => true,
        Some("false") => false,
        _ => {
            return (StatusCode::BAD_REQUEST, "缺 on 参数(须显式 true 或 false)\n".into());
        }
    };
    match st.hub.admin_set_admin(account, device, on) {
        Ok(true) => (
            StatusCode::OK,
            format!("已{}管理设备 {account}/{device}\n", if on { "设为" } else { "取消" }),
        ),
        Ok(false) => (
            StatusCode::OK,
            format!("{account}/{device} 本来就{}管理设备,未改动\n", if on { "是" } else { "不是" }),
        ),
        Err(crate::registry::RegisterError::Persist) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            "registry 落盘失败,设置未生效(查磁盘后重试)\n".into(),
        ),
        Err(_) => (
            StatusCode::NOT_FOUND,
            "该设备不在这个账户里(先 GET /admin/devices 核对)\n".into(),
        ),
    }
}

/// POST /admin/revoke?device=…[&account=…] → 单设备吊销(H1):registry 删绑定 +
/// 清信箱 + kick 在线连接,原子编排在 hub。account 可省(open-signup §1.5:
/// 无感创号后孤儿只有 device_id 可报,hub 在同一把 registry 锁内反查属主);
/// 给了 account 但与真实属主不符 = 409 零副作用。200=已吊(回执带解析出的
/// 账户),404=没这设备,500=落盘失败(未生效,修好磁盘再来)/ registry 唯一性
/// 被破坏(绝不任选其一吊)。
async fn admin_revoke(
    State(st): State<AdminState>,
    Query(q): Query<AdminQuery>,
) -> (StatusCode, String) {
    let Some(device) = q.device.as_deref() else {
        return (StatusCode::BAD_REQUEST, "缺 device 参数".into());
    };
    match st.hub.revoke_device(q.account.as_deref(), device) {
        Ok((account, RevokeOutcome::DeviceRevoked)) => {
            (StatusCode::OK, format!("已吊销 {account}/{device}\n"))
        }
        // #1 硬化:吊的是账户最后一台设备 → 账户归零封存,如实告知(不再是原来那句
        // 会误导「已彻底切断」的「已吊销」——同 device_id 已不能自助重注册)。
        Ok((account, RevokeOutcome::AccountSealed)) => (
            StatusCode::OK,
            format!(
                "已吊销 {account}/{device};这是账户最后一台设备,账户已归零封存——任何 device_id 都不能再自助 RegisterFirst 重开,重新启用需运营者显式操作(见 deploy runbook)\n"
            ),
        ),
        Err(RevokeError::NotFound) => (
            StatusCode::NOT_FOUND,
            "设备不在 registry(先 GET /admin/devices 核对,或直接按 device 反查)\n".into(),
        ),
        Err(RevokeError::OwnerMismatch) => (
            StatusCode::CONFLICT,
            "account 与该 device 的真实属主不符,未吊销(去掉 account 参数按 device 反查,或核对后重试)\n".into(),
        ),
        Err(RevokeError::Corrupt) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            "registry 内 device 归属出现歧义(全局唯一被破坏),拒绝吊销——人工检查 registry.json\n".into(),
        ),
        Err(RevokeError::Persist) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            "registry 落盘失败,吊销未生效(查磁盘后重试)\n".into(),
        ),
    }
}

/// entitlement JSON 形态(admin 面回显;expires_at 回 RFC3339 文本)。
fn entitlement_json(e: &Entitlement) -> serde_json::Value {
    serde_json::json!({
        "tier": e.tier,
        "expires_at": e.expires_at.map(|t| {
            t.format(&time::format_description::well_known::Rfc3339)
                .expect("registry 只存解析成功的时刻,回显无失败路径")
        }),
        "seat_quota": e.seat_quota,
        "fastlane_bytes_per_month": e.fastlane_bytes_per_month,
    })
}

/// GET /admin/entitlement?account=… → `{account, server_now, configured, effective}`
/// (billing-plan §3 工序 1)。configured=显式设置过的记录(null=从未设置),
/// effective=**server_now 时刻**的执行口径(显式记录未到期原样;到期/无记录=免费档
/// 默认,fail-closed——与工序 2/3 执行闸同一原语)。admin 已鉴权,不需要防探测
/// (200+免费档会掩盖账号 typo,159 codex L1),所以没有的就明说,而且分两种:
/// * **410** = 账户号在、但已注销 / 封存。付款小服务只认它来清自己的账(pay-plan §7);
/// * **404** = 登记表里根本没这个号。可能是账号打错,也可能是登记表出了问题 ⇒ 绝不当成注销。
async fn admin_entitlement_get(
    State(st): State<AdminState>,
    Query(q): Query<AdminQuery>,
) -> (StatusCode, String) {
    let Some(account) = q.account.as_deref() else {
        return (StatusCode::BAD_REQUEST, "缺 account 参数\n".into());
    };
    let now = time::OffsetDateTime::now_utc();
    let reg = st.hub.registry.lock().unwrap();
    if reg.is_sealed(account) {
        return (StatusCode::GONE, "账户已注销或已封存\n".into());
    }
    if !reg.account_exists(account) {
        return (
            StatusCode::NOT_FOUND,
            "账户不在 registry(先 GET /admin/devices 核对)\n".into(),
        );
    }
    let body = serde_json::json!({
        "account": account,
        "server_now": now
            .format(&time::format_description::well_known::Rfc3339)
            .expect("UTC 时刻 RFC3339 格式化无失败路径"),
        "configured": reg.configured_entitlement(account).map(entitlement_json),
        "effective": entitlement_json(&reg.effective_entitlement(account, now)),
    });
    (StatusCode::OK, body.to_string())
}

/// POST /admin/entitlement 的参数(billing-plan §3:admin 可对任意账户设任意参数;
/// expires_at 可省=不过期)。数字参数 serde 严格解析,坏形态 400——解析恒在鉴权
/// 之后(admin_auth_mw 是 Router 层 middleware,extractor 在它之后才跑)。
#[derive(serde::Deserialize)]
struct EntitlementSetQuery {
    account: String,
    tier: String,
    seat_quota: u32,
    fastlane_bytes_per_month: u64,
    expires_at: Option<String>,
}

/// POST /admin/entitlement?account=…&tier=…&seat_quota=…&fastlane_bytes_per_month=…
/// [&expires_at=RFC3339] → 设置并即时生效(工序 1:纯元数据,执行闸在工序 2/3)。
/// 200=已设置(回显 server_now 时刻的 effective);400=参数不过尺;404=账户不在
/// registry(typo 防线,先 GET /admin/devices 核对);409=账户已封存(重开后再设);
/// 500=落盘失败(内存已回滚,未生效)。
async fn admin_entitlement_set(
    State(st): State<AdminState>,
    Query(q): Query<EntitlementSetQuery>,
) -> (StatusCode, String) {
    let expires_at = match q.expires_at.as_deref() {
        None => None,
        Some(s) => match registry::parse_expires(s) {
            Ok(t) => Some(t),
            Err(msg) => return (StatusCode::BAD_REQUEST, format!("{msg}\n")),
        },
    };
    let ent = Entitlement {
        tier: q.tier,
        expires_at,
        seat_quota: q.seat_quota,
        fastlane_bytes_per_month: q.fastlane_bytes_per_month,
    };
    let now = time::OffsetDateTime::now_utc();
    // 收口经 hub 编排(169,codex D):set_entitlement 同事务改 grant,升级抬 grant 后
    // 若账户不再超额则清空 pending 放行在等帧(release_if_unthrottled)。
    let outcome = st.hub.admin_set_entitlement(&q.account, ent.clone(), now);
    match outcome {
        Ok(effective) => {
            // 审计线(§11 纪律:只记元数据与参数,无用户内容可记)。
            logln(format!(
                "INFO entitlement 设置 account={} tier={} seats={} fastlane={} expires={}",
                q.account,
                ent.tier,
                ent.seat_quota,
                ent.fastlane_bytes_per_month,
                q.expires_at.as_deref().unwrap_or("-")
            ));
            (
                StatusCode::OK,
                serde_json::json!({
                    "account": q.account,
                    "server_now": now
                        .format(&time::format_description::well_known::Rfc3339)
                        .expect("UTC 时刻 RFC3339 格式化无失败路径"),
                    "configured": entitlement_json(&ent),
                    "effective": entitlement_json(&effective),
                })
                .to_string(),
            )
        }
        Err(SetEntitlementError::Invalid(msg)) => (StatusCode::BAD_REQUEST, format!("{msg}\n")),
        Err(SetEntitlementError::UnknownAccount) => (
            StatusCode::NOT_FOUND,
            "账户不在 registry(entitlement 只对已存在账户设;先 GET /admin/devices 核对)\n".into(),
        ),
        Err(SetEntitlementError::SealedAccount) => (
            StatusCode::CONFLICT,
            "账户已归零封存,拒绝设置授权(重开流程见 deploy §2;重开后再设)\n".into(),
        ),
        Err(SetEntitlementError::Persist) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            "registry 落盘失败,设置未生效(查磁盘后重试)\n".into(),
        ),
    }
}

/// `/healthz`:正常回 `ok`;最近一小时里因为满员拒过连接就回 `full`。**状态码恒 200** ——
/// k8s 的探针只看它,满员时把进程杀掉重启只会更糟;要人看见的是正文(`uptime.yml` 与外部
/// 监控都按「正文里有没有 ok」判,`full` 里没有)。
async fn healthz(State(hub): State<Arc<Hub>>) -> &'static str {
    if hub.is_full(tokio::time::Instant::now()) {
        "full"
    } else {
        "ok"
    }
}

/// 收一条新连接(`/ws` 与注销共用):停机中、满员都在握手这一层回 503。
fn admit(hub: &Hub) -> Result<hub::ConnPermit, Response> {
    let refuse = |why: &'static str| (StatusCode::SERVICE_UNAVAILABLE, why).into_response();
    // 停机中拒新 WS upgrade(169,codex 实现审 M:graceful 序列「停收新连接」)——
    // 计量准入栅栏已关,新连接进来也只会在发数据时被拒,提前在握手层挡掉更干净。
    if hub.is_shutting_down() {
        return Err(refuse("服务停机中"));
    }
    // 全局连接闸(2026-07-31 评审):upgrade 前取 permit,随连接任务活到死,Drop 即还
    // (RAII;abort/panic 不漏)。拒了几条由 hub 聚合记一行。
    hub.try_admit_conn().ok_or_else(|| refuse("连接数已满"))
}

async fn ws_upgrade(State(hub): State<Arc<Hub>>, ws: WebSocketUpgrade) -> Response {
    let permit = match admit(&hub) {
        Ok(p) => p,
        Err(resp) => return resp,
    };
    // 帧上限在 WS 消息层强制(§3:服务器拒超;超限 = 连接错误断开)。
    ws.read_buffer_size(WS_BUFFER_BYTES)
        .write_buffer_size(WS_BUFFER_BYTES)
        .max_message_size(sync_proto::MAX_FRAME_BYTES)
        .max_frame_size(sync_proto::MAX_FRAME_BYTES)
        .on_upgrade(move |socket| conn::handle(hub, socket, permit))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 停机退出码真值表(169,codex 实现审 M):唯一成功出口 = 干净 drain + 落盘成功。
    #[test]
    fn shutdown_exit_code_truth_table() {
        assert_eq!(shutdown_exit_code(true, true), 0, "干净 drain + 落盘成功 = 退 0");
        assert_eq!(shutdown_exit_code(true, false), 1, "落盘失败 = 非零");
        assert_eq!(shutdown_exit_code(false, true), 1, "drain 超时 = 非零(不称最终快照)");
        assert_eq!(shutdown_exit_code(false, false), 1, "两者皆失败 = 非零");
    }

    /// ws_upgrade 停机中拒新连接的**决策谓词** `is_shutting_down` 直测(169,codex L)。
    /// 503 分支是 `if hub.is_shutting_down() { 503 }` 的平凡早返;`WebSocketUpgrade`
    /// 提取器需真实 hyper 升级上下文、无法在单元测合成,故此处钉死谓词转换:干净
    /// drain 后 `is_shutting_down()` 为真 ⇒ ws_upgrade 走 503 分支。
    #[tokio::test]
    async fn ws_upgrade_shutdown_predicate_flips_after_drain() {
        let dir = crate::test_temp::dir().join(format!("zhujian-ws503-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("banlist.txt"), "# 空\n").unwrap();
        let cfg = Config::new(dir.join("banlist.txt"), dir.join("registry.json"));
        let reg = Registry::load(&cfg.banlist_path, cfg.registry_path.clone()).unwrap();
        let hub = Hub::new(cfg, reg);
        assert!(!hub.is_shutting_down(), "起始非停机 → ws 正常升级");
        assert!(hub.shutdown_admissions().await); // active=0 → true,置 adm_closing
        assert!(hub.is_shutting_down(), "干净 drain 后停机 → ws_upgrade 走 503 分支");
    }
}
