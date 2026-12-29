//! zhujian-syncd 集成测(sync-protocol §9 服务端行):起真服务(随机端口)+
//! tokio-tungstenite 真 WS 客户端,逐条钉死 §4 语义。
//!
//! 时间敏感用例(TTL/静默判死)用真时间短配置 + 2 倍余量,别与重负载并行跑。

use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::Duration;

use ed25519_dalek::{Signer, SigningKey};
use futures_util::{SinkExt, StreamExt};
use sync_proto::{
    auth_sig_payload, delete_account_sig_payload, device_admin_sig_payload, err_code,
    register_device_sig_payload, DeleteAccount, DeleteAccountReply,
    register_first_sig_payload, seat_lease_sig_payload, ClientMsg, DataPlane, DeviceAction, Lane,
    PairEvent, Restriction, RosterEntry, ServerMsg, CAP_ACCOUNT_STATUS_V1, CAP_DEVICE_ROSTER_V1,
    BROADCAST,
};
use tokio::net::TcpStream;
use tokio::time::timeout;
use tokio_tungstenite::tungstenite::Message as WsMsg;
use tokio_tungstenite::{MaybeTlsStream, WebSocketStream};
use zhujian_syncd::{serve, Config};

// 合法 ULID 形态的测试身份(26 字符大写 Crockford,首字符 ≤ 7)。
const ACCT: &str = "01AAAAAAAAAAAAAAAAAAAAACCT";
const ACCT2: &str = "02AAAAAAAAAAAAAAAAAAAAACCT";
const EVIL: &str = "07AAAAAAAAAAAAAAAAAAAAEV11";
const D1: &str = "0DAAAAAAAAAAAAAAAAAAAAAAA1";
const D2: &str = "0DAAAAAAAAAAAAAAAAAAAAAAA2";
const D3: &str = "0DAAAAAAAAAAAAAAAAAAAAAAA3";
const DX: &str = "0DAAAAAAAAAAAAAAAAAAAAAAAX";

fn key() -> SigningKey {
    SigningKey::generate(&mut rand::rngs::OsRng)
}

/// 起测试服务:唯一 tmpdir + 封禁表(open-signup:准入开放,空表=零封禁)+
/// 可调配置,返回实际地址。服务任务随本测试的 runtime 结束而消亡。
async fn start(banned: &[&str], tweak: impl FnOnce(&mut Config)) -> SocketAddr {
    static N: AtomicU32 = AtomicU32::new(0);
    let dir = zhujian_syncd::test_temp::dir().join(format!(
        "zhujian-syncd-it-{}-{}",
        std::process::id(),
        N.fetch_add(1, Ordering::Relaxed)
    ));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("banlist.txt"), format!("# 封禁表\n{}\n", banned.join("\n"))).unwrap();
    let mut cfg = Config::new(dir.join("banlist.txt"), dir.join("registry.json"));
    tweak(&mut cfg);
    let (addr, _handle) = serve("127.0.0.1:0".parse().unwrap(), cfg).await.unwrap();
    addr
}

struct Conn {
    ws: WebSocketStream<MaybeTlsStream<TcpStream>>,
    nonce: Vec<u8>,
}

async fn connect(addr: SocketAddr) -> Conn {
    let (mut ws, _) = tokio_tungstenite::connect_async(format!("ws://{addr}/ws"))
        .await
        .expect("连接失败");
    let first = raw_recv(&mut ws).await.expect("challenge 前连接被关");
    let ServerMsg::Challenge { nonce } = first else {
        panic!("首条不是 challenge:{first:?}");
    };
    assert_eq!(nonce.len(), sync_proto::CHALLENGE_LEN);
    Conn { ws, nonce }
}

/// 读下一条协议消息;None = 连接关闭(Close 帧 / 传输断)。5s 上限。
async fn raw_recv(ws: &mut WebSocketStream<MaybeTlsStream<TcpStream>>) -> Option<ServerMsg> {
    loop {
        let m = timeout(Duration::from_secs(5), ws.next())
            .await
            .expect("5s 没等到消息")?;
        match m {
            Ok(WsMsg::Binary(b)) => {
                return Some(sync_proto::decode::<ServerMsg>(&b).expect("服务器发了不可解帧"))
            }
            Ok(WsMsg::Close(_)) | Err(_) => return None,
            Ok(_) => continue, // WS 层 ping/pong
        }
    }
}

impl Conn {
    async fn send(&mut self, m: &ClientMsg) {
        self.ws
            .send(WsMsg::Binary(sync_proto::encode(m).into()))
            .await
            .expect("发送失败");
    }

    async fn recv(&mut self) -> ServerMsg {
        raw_recv(&mut self.ws).await.expect("连接意外关闭")
    }

    /// 跳过在线状态噪音(Peer)读下一条业务消息。
    async fn recv_skip_peer(&mut self) -> ServerMsg {
        loop {
            match self.recv().await {
                ServerMsg::Peer { .. } => continue,
                other => return other,
            }
        }
    }

    /// 断言连接被服务器关闭(容忍关闭前塞来的 err/其它帧)。
    async fn expect_close(&mut self) {
        for _ in 0..8 {
            if raw_recv(&mut self.ws).await.is_none() {
                return;
            }
        }
        panic!("连接迟迟不关");
    }

    async fn register_first(&mut self, account: &str, device: &str, sk: &SigningKey) {
        let pubkey = sk.verifying_key().to_bytes().to_vec();
        let sig = sk
            .sign(&register_first_sig_payload(&self.nonce, account, device, &pubkey))
            .to_bytes()
            .to_vec();
        self.send(&ClientMsg::RegisterFirst {
            account: account.into(),
            device: device.into(),
            pubkey,
            sig,
            caps: vec![],
        })
        .await;
    }

    async fn auth(&mut self, account: &str, device: &str, sk: &SigningKey) {
        self.auth_caps(account, device, sk, vec![]).await;
    }

    /// 挑战应答并声明能力(367:名册三条只发给声明者)。
    async fn auth_caps(
        &mut self,
        account: &str,
        device: &str,
        sk: &SigningKey,
        caps: Vec<String>,
    ) {
        let sig = sk
            .sign(&auth_sig_payload(&self.nonce, account, device))
            .to_bytes()
            .to_vec();
        self.send(&ClientMsg::Auth { account: account.into(), device: device.into(), sig, caps })
            .await;
    }

    /// 工序4:首台注册并声明能力(caps)。
    async fn register_first_caps(
        &mut self,
        account: &str,
        device: &str,
        sk: &SigningKey,
        caps: Vec<String>,
    ) {
        let pubkey = sk.verifying_key().to_bytes().to_vec();
        let sig = sk
            .sign(&register_first_sig_payload(&self.nonce, account, device, &pubkey))
            .to_bytes()
            .to_vec();
        self.send(&ClientMsg::RegisterFirst {
            account: account.into(),
            device: device.into(),
            pubkey,
            sig,
            caps,
        })
        .await;
    }
}

/// 首台注册直通 Authed。
async fn first_authed(addr: SocketAddr, account: &str, device: &str, sk: &SigningKey) -> Conn {
    let mut c = connect(addr).await;
    c.register_first(account, device, sk).await;
    assert_eq!(c.recv().await, ServerMsg::Authed);
    c
}

/// 工序4:首台注册 + 声明 account_status_v1 能力,直通 Authed(AccountStatusV1 随后由调用方收)。
async fn first_authed_caps(addr: SocketAddr, account: &str, device: &str, sk: &SigningKey) -> Conn {
    let mut c = connect(addr).await;
    c.register_first_caps(account, device, sk, vec![CAP_ACCOUNT_STATUS_V1.into()]).await;
    assert_eq!(c.recv().await, ServerMsg::Authed);
    c
}

/// 挑战应答直通 Authed。
async fn authed(addr: SocketAddr, account: &str, device: &str, sk: &SigningKey) -> Conn {
    let mut c = connect(addr).await;
    c.auth(account, device, sk).await;
    assert_eq!(c.recv().await, ServerMsg::Authed, "auth 未过");
    c
}

fn expect_err(m: ServerMsg, code: &str) {
    match m {
        ServerMsg::Err { code: c, .. } => assert_eq!(c, code),
        other => panic!("期待 err {code},得到 {other:?}"),
    }
}

// ---- 鉴权与注册 ----

#[tokio::test]
async fn healthz() {
    let addr = start(&[], |_| {}).await;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let mut s = TcpStream::connect(addr).await.unwrap();
    s.write_all(b"GET /healthz HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n")
        .await
        .unwrap();
    let mut buf = String::new();
    s.read_to_string(&mut buf).await.unwrap();
    assert!(buf.starts_with("HTTP/1.1 200"), "{buf}");
    assert!(buf.ends_with("ok"), "{buf}");
}

#[tokio::test]
async fn auth_rejections() {
    // EVIL 进封禁表(open-signup:准入开放,拒的只有封禁命中)。
    let addr = start(&[EVIL], |_| {}).await;
    // 封禁账户 register_first:与坏签名同错(不给探测面),断开。
    let mut c = connect(addr).await;
    c.register_first(EVIL, D1, &key()).await;
    expect_err(c.recv().await, err_code::AUTH_FAILED);
    c.expect_close().await;
    // 封禁账户 auth 同拒(设备从未注册过也一样,不给探测面)。
    let mut c = connect(addr).await;
    c.auth(EVIL, D1, &key()).await;
    expect_err(c.recv().await, err_code::AUTH_FAILED);
    c.expect_close().await;
    // 未注册设备 auth。
    let mut c = connect(addr).await;
    c.auth(ACCT, D1, &key()).await;
    expect_err(c.recv().await, err_code::AUTH_FAILED);
    c.expect_close().await;
    // 注册后,坏签名(别人的钥签)auth。
    let sk = key();
    first_authed(addr, ACCT, D1, &sk).await;
    let mut c = connect(addr).await;
    c.auth(ACCT, D1, &key()).await;
    expect_err(c.recv().await, err_code::AUTH_FAILED);
    c.expect_close().await;
    // 正钥正签仍通(上面的拒没伤 registry)。
    authed(addr, ACCT, D1, &sk).await;
}

#[tokio::test]
async fn auth_challenge_is_per_connection() {
    // 对旧连接 challenge 的签名在新连接上重放必败(§4 防离线重放)。
    let addr = start(&[], |_| {}).await;
    let sk = key();
    first_authed(addr, ACCT, D1, &sk).await;
    let old = connect(addr).await;
    let replay_sig = sk.sign(&auth_sig_payload(&old.nonce, ACCT, D1)).to_bytes().to_vec();
    let mut fresh = connect(addr).await;
    fresh
        .send(&ClientMsg::Auth { account: ACCT.into(), device: D1.into(), sig: replay_sig, caps: vec![] })
        .await;
    expect_err(fresh.recv().await, err_code::AUTH_FAILED);
    fresh.expect_close().await;
}

#[tokio::test]
async fn tofu_first_then_idempotent_retry_and_second_device_rejected() {
    let addr = start(&[], |_| {}).await;
    let sk = key();
    first_authed(addr, ACCT, D1, &sk).await;
    // H1:同账户同设备同钥重注册 = 幂等 Authed(前次首台注册已落盘、客户端在提升本地
    // 配置前崩溃、带同一份 pending 密钥重来;放行让它落配置,否则永卡 not_first)。
    let mut c = connect(addr).await;
    c.register_first(ACCT, D1, &sk).await;
    assert_eq!(c.recv().await, ServerMsg::Authed);
    // 同设备**异钥**抢首台 = not_first(不放行冒名者顶替真身)。
    let mut c1b = connect(addr).await;
    c1b.register_first(ACCT, D1, &key()).await;
    expect_err(c1b.recv().await, err_code::NOT_FIRST);
    // 真第二台设备(异 device_id)抢首台也 not_first(走配对加入)。
    let mut c2 = connect(addr).await;
    c2.register_first(ACCT, D2, &key()).await;
    expect_err(c2.recv().await, err_code::NOT_FIRST);
}

#[tokio::test]
async fn tofu_concurrent_exactly_one_winner() {
    // §4 评审①-M4:并发双首台恰一胜,败者响亮收错。
    let addr = start(&[], |_| {}).await;
    let race = |device: &'static str| async move {
        let sk = key();
        let mut c = connect(addr).await;
        c.register_first(ACCT, device, &sk).await;
        c.recv().await
    };
    let (a, b) = tokio::join!(race(D1), race(D2));
    let authed_count = [&a, &b].iter().filter(|m| ***m == ServerMsg::Authed).count();
    assert_eq!(authed_count, 1, "恰一胜:{a:?} / {b:?}");
    let loser = if a == ServerMsg::Authed { b } else { a };
    expect_err(loser, err_code::NOT_FIRST);
}

#[tokio::test]
async fn device_id_globally_unique() {
    // §4 全局唯一守护:device_id 已在任何账户 → 拒(整库拷贝复用身份),
    // register_first 与 register_device 两条注册路都拦。
    let addr = start(&[], |_| {}).await;
    first_authed(addr, ACCT, D1, &key()).await;
    let mut c = connect(addr).await;
    c.register_first(ACCT2, D1, &key()).await;
    expect_err(c.recv().await, err_code::DEVICE_ID_TAKEN);
    // ACCT2 的首台想背书注册已属 ACCT 的 D1 → 拒。
    let sk_x = key();
    let mut old2 = first_authed(addr, ACCT2, DX, &sk_x).await;
    let pk = key().verifying_key().to_bytes().to_vec();
    let sig = sk_x.sign(&register_device_sig_payload(ACCT2, D1, &pk)).to_bytes().to_vec();
    old2.send(&ClientMsg::RegisterDevice {
        account: ACCT2.into(),
        new_device: D1.into(),
        new_pubkey: pk,
        sig_by_old: sig,
    })
    .await;
    expect_err(old2.recv().await, err_code::DEVICE_ID_TAKEN);
}

#[tokio::test]
async fn register_device_rejects_invalid_curve_point() {
    // codex P2-e M3:垃圾 32B 不入库(否则该 device_id 被永久烧掉)。
    let addr = start(&[], |_| {}).await;
    let sk1 = key();
    let mut old = first_authed(addr, ACCT, D1, &sk1).await;
    // 找一个确实不可解压的 32B(约半数 y 坐标不在曲线上)。
    let junk: Vec<u8> = (0u8..=255)
        .map(|b| vec![b; 32])
        .find(|v| {
            let arr: [u8; 32] = v.as_slice().try_into().unwrap();
            ed25519_dalek::VerifyingKey::from_bytes(&arr).is_err()
        })
        .expect("256 个候选里总有非法点");
    let sig = sk1.sign(&register_device_sig_payload(ACCT, D2, &junk)).to_bytes().to_vec();
    old.send(&ClientMsg::RegisterDevice {
        account: ACCT.into(),
        new_device: D2.into(),
        new_pubkey: junk,
        sig_by_old: sig,
    })
    .await;
    expect_err(old.recv().await, err_code::BAD_REQUEST);
    // device_id 没被烧:换合法公钥立刻能注册。
    let sk2 = key();
    let pk2 = sk2.verifying_key().to_bytes().to_vec();
    let sig2 = sk1.sign(&register_device_sig_payload(ACCT, D2, &pk2)).to_bytes().to_vec();
    old.send(&ClientMsg::RegisterDevice {
        account: ACCT.into(),
        new_device: D2.into(),
        new_pubkey: pk2,
        sig_by_old: sig2,
    })
    .await;
    assert_eq!(old.recv().await, ServerMsg::Registered { device: D2.into() });
}

#[tokio::test]
async fn register_device_endorsement() {
    let addr = start(&[], |_| {}).await;
    let sk1 = key();
    let mut old = first_authed(addr, ACCT, D1, &sk1).await;
    let sk2 = key();
    let pub2 = sk2.verifying_key().to_bytes().to_vec();
    // 坏背书(新钥自签,不是老设备签)→ auth_failed,连接留着。
    let bad = sk2.sign(&register_device_sig_payload(ACCT, D2, &pub2)).to_bytes().to_vec();
    old.send(&ClientMsg::RegisterDevice {
        account: ACCT.into(),
        new_device: D2.into(),
        new_pubkey: pub2.clone(),
        sig_by_old: bad,
    })
    .await;
    expect_err(old.recv().await, err_code::AUTH_FAILED);
    // 新设备此刻仍不能 auth。
    let mut probe = connect(addr).await;
    probe.auth(ACCT, D2, &sk2).await;
    expect_err(probe.recv().await, err_code::AUTH_FAILED);
    // 正确背书 → Registered;新设备 auth 通;幂等重发仍 Registered。
    let good = sk1.sign(&register_device_sig_payload(ACCT, D2, &pub2)).to_bytes().to_vec();
    let reg = ClientMsg::RegisterDevice {
        account: ACCT.into(),
        new_device: D2.into(),
        new_pubkey: pub2.clone(),
        sig_by_old: good,
    };
    old.send(&reg).await;
    assert_eq!(old.recv().await, ServerMsg::Registered { device: D2.into() });
    authed(addr, ACCT, D2, &sk2).await;
    old.send(&reg).await;
    assert_eq!(old.recv_skip_peer().await, ServerMsg::Registered { device: D2.into() });
    // 老设备给别的账户背书 → bad_request 断开(account 与鉴权身份不符)。
    let mut old2 = authed(addr, ACCT, D1, &sk1).await;
    old2.send(&ClientMsg::RegisterDevice {
        account: ACCT2.into(),
        new_device: D3.into(),
        new_pubkey: pub2.clone(),
        sig_by_old: sk1.sign(&register_device_sig_payload(ACCT2, D3, &pub2)).to_bytes().to_vec(),
    })
    .await;
    expect_err(old2.recv_skip_peer().await, err_code::BAD_REQUEST);
    old2.expect_close().await;
}

// ---- 路由与信箱 ----

/// 起一个三设备账户(D1/D2/D3 已注册),返回各自密钥。免费档只有 2 席(工序 2
/// 席位闸),先经 admin 给 ACCT 提额——与生产 runbook 同语义(多设备账户=显式
/// 授权),本组测试的对象是路由/信箱,不是席位闸(闸有专测)。
async fn three_devices(addr: SocketAddr, admin: SocketAddr) -> (SigningKey, SigningKey, SigningKey) {
    let (sk1, sk2, sk3) = (key(), key(), key());
    let mut c1 = first_authed(addr, ACCT, D1, &sk1).await;
    let (code, body) = http(
        admin,
        "POST",
        &format!("/admin/entitlement?account={ACCT}&tier=test&seat_quota=8&fastlane_bytes_per_month=1000000000"),
        Some(TOKEN),
    )
    .await;
    assert_eq!(code, 200, "提额失败:{body}");
    for (dev, sk) in [(D2, &sk2), (D3, &sk3)] {
        let pubkey = sk.verifying_key().to_bytes().to_vec();
        let sig = sk1.sign(&register_device_sig_payload(ACCT, dev, &pubkey)).to_bytes().to_vec();
        c1.send(&ClientMsg::RegisterDevice {
            account: ACCT.into(),
            new_device: dev.into(),
            new_pubkey: pubkey,
            sig_by_old: sig,
        })
        .await;
        assert_eq!(c1.recv().await, ServerMsg::Registered { device: dev.into() });
    }
    (sk1, sk2, sk3)
}

fn send(n: u64, to: &str, lane: Lane, blob: &[u8]) -> ClientMsg {
    ClientMsg::Send { n, to: to.into(), lane, blob: blob.to_vec() }
}

fn deliver(from: &str, to: &str, blob: &[u8]) -> ServerMsg {
    ServerMsg::Deliver { from: from.into(), to: to.into(), blob: blob.to_vec() }
}

#[tokio::test]
async fn fanout_broadcast_and_named() {
    let (addr, admin) = start_with_admin(&[]).await;
    let (sk1, sk2, sk3) = three_devices(addr, admin).await;
    let mut c1 = authed(addr, ACCT, D1, &sk1).await;
    let mut c2 = authed(addr, ACCT, D2, &sk2).await;
    let mut c3 = authed(addr, ACCT, D3, &sk3).await;
    // 广播:除自己外全部;deliver 回显 from 与原 to(收端重构 AAD,§2)。
    c1.send(&send(1, BROADCAST, Lane::Mail, b"all")).await;
    assert_eq!(c1.recv_skip_peer().await, ServerMsg::Ack { n: 1 });
    assert_eq!(c2.recv_skip_peer().await, deliver(D1, BROADCAST, b"all"));
    assert_eq!(c3.recv_skip_peer().await, deliver(D1, BROADCAST, b"all"));
    // 指名单投:D2 收 to=D2;D3 不收(下一帧广播先到即证)。
    c1.send(&send(2, D2, Lane::Mail, b"only2")).await;
    assert_eq!(c1.recv_skip_peer().await, ServerMsg::Ack { n: 2 });
    assert_eq!(c2.recv_skip_peer().await, deliver(D1, D2, b"only2"));
    c1.send(&send(3, BROADCAST, Lane::Mail, b"again")).await;
    assert_eq!(c1.recv_skip_peer().await, ServerMsg::Ack { n: 3 });
    assert_eq!(c3.recv_skip_peer().await, deliver(D1, BROADCAST, b"again"), "指名帧漏给了 D3");
    assert_eq!(c2.recv_skip_peer().await, deliver(D1, BROADCAST, b"again"));
}

#[tokio::test]
async fn nack_unknown_device_and_self() {
    let addr = start(&[], |_| {}).await;
    let sk1 = key();
    let mut c1 = first_authed(addr, ACCT, D1, &sk1).await;
    // 未注册收件人(合法 ULID)/ 自己 / 非法形态 → Nack{unknown_device},不断开。
    c1.send(&send(1, DX, Lane::Mail, b"x")).await;
    assert_eq!(c1.recv().await, ServerMsg::Nack { n: 1, code: err_code::UNKNOWN_DEVICE.into() });
    c1.send(&send(2, D1, Lane::Mail, b"x")).await;
    assert_eq!(c1.recv().await, ServerMsg::Nack { n: 2, code: err_code::UNKNOWN_DEVICE.into() });
    c1.send(&send(3, "not-a-ulid", Lane::Mail, b"x")).await;
    assert_eq!(c1.recv().await, ServerMsg::Nack { n: 3, code: err_code::UNKNOWN_DEVICE.into() });
    // 单设备账户广播 = 服务器接手、没人收,Ack 照回。
    c1.send(&send(4, BROADCAST, Lane::Mail, b"void")).await;
    assert_eq!(c1.recv().await, ServerMsg::Ack { n: 4 });
}

#[tokio::test]
async fn mailbox_offline_drain_ordered_then_realtime() {
    let (addr, admin) = start_with_admin(&[]).await;
    let (sk1, sk2, _) = three_devices(addr, admin).await;
    let mut c1 = authed(addr, ACCT, D1, &sk1).await;
    // D2 从未上线,mail 入箱;按序收割;之后实时接力(信箱与实时同队,§4)。
    for (n, blob) in [(1u64, b"a"), (2, b"b"), (3, b"c")] {
        c1.send(&send(n, D2, Lane::Mail, blob)).await;
        assert_eq!(c1.recv_skip_peer().await, ServerMsg::Ack { n });
    }
    let mut c2 = authed(addr, ACCT, D2, &sk2).await;
    assert_eq!(c2.recv_skip_peer().await, deliver(D1, D2, b"a"));
    assert_eq!(c2.recv_skip_peer().await, deliver(D1, D2, b"b"));
    assert_eq!(c2.recv_skip_peer().await, deliver(D1, D2, b"c"));
    c1.send(&send(4, D2, Lane::Mail, b"live")).await;
    assert_eq!(c1.recv_skip_peer().await, ServerMsg::Ack { n: 4 });
    assert_eq!(c2.recv_skip_peer().await, deliver(D1, D2, b"live"));
}

#[tokio::test]
async fn mailbox_overflow_drops_oldest_by_frames() {
    let (addr, admin) = start_with_admin_cfg(&[], |c| c.mailbox_max_frames = 3).await;
    let (sk1, sk2, _) = three_devices(addr, admin).await;
    let mut c1 = authed(addr, ACCT, D1, &sk1).await;
    for n in 1u64..=5 {
        c1.send(&send(n, D2, Lane::Mail, format!("m{n}").as_bytes())).await;
        assert_eq!(c1.recv_skip_peer().await, ServerMsg::Ack { n });
    }
    // 溢出丢最老:只剩 3、4、5。
    let mut c2 = authed(addr, ACCT, D2, &sk2).await;
    for n in 3u64..=5 {
        assert_eq!(c2.recv_skip_peer().await, deliver(D1, D2, format!("m{n}").as_bytes()));
    }
    // 紧跟哨兵证明前面没有残帧。
    c1.send(&send(9, D2, Lane::Mail, b"fence")).await;
    assert_eq!(c1.recv_skip_peer().await, ServerMsg::Ack { n: 9 });
    assert_eq!(c2.recv_skip_peer().await, deliver(D1, D2, b"fence"));
}

#[tokio::test]
async fn mailbox_overflow_drops_oldest_by_bytes() {
    let (addr, admin) = start_with_admin_cfg(&[], |c| {
        c.mailbox_max_bytes = 100;
        c.frame_overhead_bytes = 0; // 只数内容,60 字节一枚好算
    })
    .await;
    let (sk1, sk2, _) = three_devices(addr, admin).await;
    let mut c1 = authed(addr, ACCT, D1, &sk1).await;
    // 三帧各 60B:每次超 100B 丢最老,只剩最后一帧。
    for n in 1u64..=3 {
        let blob = vec![n as u8; 60];
        c1.send(&send(n, D2, Lane::Mail, &blob)).await;
        assert_eq!(c1.recv_skip_peer().await, ServerMsg::Ack { n });
    }
    let mut c2 = authed(addr, ACCT, D2, &sk2).await;
    assert_eq!(c2.recv_skip_peer().await, deliver(D1, D2, &[3u8; 60]));
    c1.send(&send(9, D2, Lane::Mail, b"fence")).await;
    assert_eq!(c1.recv_skip_peer().await, ServerMsg::Ack { n: 9 });
    assert_eq!(c2.recv_skip_peer().await, deliver(D1, D2, b"fence"));
}

#[tokio::test]
async fn mailbox_ttl_expires() {
    let (addr, admin) = start_with_admin_cfg(&[], |c| {
        c.mailbox_ttl = Duration::from_millis(200);
        // 清扫间隔放大,专测惰性路径(attach 收割时过滤)。
        c.sweep_interval = Duration::from_secs(3600);
    })
    .await;
    let (sk1, sk2, _) = three_devices(addr, admin).await;
    let mut c1 = authed(addr, ACCT, D1, &sk1).await;
    c1.send(&send(1, D2, Lane::Mail, b"stale")).await;
    assert_eq!(c1.recv_skip_peer().await, ServerMsg::Ack { n: 1 });
    tokio::time::sleep(Duration::from_millis(450)).await;
    // 过期帧不投;哨兵是上线后第一帧。
    c1.send(&send(2, D2, Lane::Mail, b"fresh")).await;
    assert_eq!(c1.recv_skip_peer().await, ServerMsg::Ack { n: 2 });
    let mut c2 = authed(addr, ACCT, D2, &sk2).await;
    assert_eq!(c2.recv_skip_peer().await, deliver(D1, D2, b"fresh"));
}

#[tokio::test]
async fn direct_only_online() {
    let (addr, admin) = start_with_admin(&[]).await;
    let (sk1, sk2, sk3) = three_devices(addr, admin).await;
    let mut c1 = authed(addr, ACCT, D1, &sk1).await;
    // 指名离线 → Nack{not_online}。
    c1.send(&send(1, D2, Lane::Direct, b"x")).await;
    assert_eq!(c1.recv().await, ServerMsg::Nack { n: 1, code: err_code::NOT_ONLINE.into() });
    // 广播 direct:在线的收,离线的静默跳过、不入箱。
    let mut c3 = authed(addr, ACCT, D3, &sk3).await;
    c1.send(&send(2, BROADCAST, Lane::Direct, b"boot")).await;
    assert_eq!(c1.recv_skip_peer().await, ServerMsg::Ack { n: 2 });
    assert_eq!(c3.recv_skip_peer().await, deliver(D1, BROADCAST, b"boot"));
    // D2 上线:第一帧是 mail 哨兵,direct 没入箱。
    c1.send(&send(3, D2, Lane::Mail, b"fence")).await;
    assert_eq!(c1.recv_skip_peer().await, ServerMsg::Ack { n: 3 });
    let mut c2 = authed(addr, ACCT, D2, &sk2).await;
    assert_eq!(c2.recv_skip_peer().await, deliver(D1, D2, b"fence"));
    // 在线后指名 direct 通。
    c1.send(&send(4, D2, Lane::Direct, b"pull")).await;
    assert_eq!(c1.recv_skip_peer().await, ServerMsg::Ack { n: 4 });
    assert_eq!(c2.recv_skip_peer().await, deliver(D1, D2, b"pull"));
}

/// 新设备收得比老设备发得慢,一大批直投也一枚不少地到(#162)。修前:下行队一路涨到单连接
/// 字节闸 → 收的那台被摘线 → 它从头再要一遍,大一点的本子永远取不完。
///
/// 总量(32 MiB)要远超「闸(4 MiB)+ 两头的 TCP 缓冲(Linux 回环能到近十兆)」,少了照不出毛病。
#[tokio::test]
async fn a_slow_receiver_gets_a_big_direct_batch_whole() {
    const FRAMES: u64 = 128;
    const FRAME: usize = 256 * 1024;
    let (addr, admin) = start_with_admin_cfg(&[], |c| c.conn_max_bytes = 4 * 1024 * 1024).await;
    let (sk1, sk2, _) = three_devices(addr, admin).await;
    let mut c2 = authed(addr, ACCT, D2, &sk2).await;
    let c1 = authed(addr, ACCT, D1, &sk1).await;
    assert_eq!(c2.recv().await, ServerMsg::Peer { device: D1.into(), online: true });

    // 发的那台不看回执地连着发(老版本的客户端供快照就是这样),回执另一头收。
    let (mut sink, mut stream) = c1.ws.split();
    let sender = tokio::spawn(async move {
        for n in 0..FRAMES {
            let m = send(n, D2, Lane::Direct, &vec![n as u8; FRAME]);
            sink.send(WsMsg::Binary(sync_proto::encode(&m).into())).await.expect("发送失败");
        }
    });
    let acks = tokio::spawn(async move {
        let mut got = std::collections::HashSet::new();
        while (got.len() as u64) < FRAMES {
            let Some(Ok(WsMsg::Binary(b))) = stream.next().await else { panic!("发送端被断开") };
            match sync_proto::decode::<ServerMsg>(&b).expect("解码") {
                // 扣过的回执会晚到,次序不作数;每枚恰一回。
                ServerMsg::Ack { n } => assert!(n < FRAMES && got.insert(n), "第 {n} 枚回了两遍"),
                ServerMsg::Peer { online: true, .. } => {}
                other => panic!("期待 Ack,得到 {other:?}"),
            }
        }
    });

    // 收的那台先愣一会儿(修前就是这会儿被摘的),再一枚一枚地收。
    tokio::time::sleep(Duration::from_millis(700)).await;
    for n in 0..FRAMES {
        match c2.recv().await {
            ServerMsg::Deliver { blob, .. } => {
                assert!(blob.len() == FRAME && blob[0] == n as u8, "第 {n} 枚不对:中间漏了");
            }
            other => panic!("期待第 {n} 枚,得到 {other:?}"),
        }
    }
    timeout(Duration::from_secs(10), sender).await.expect("发送端卡住了").unwrap();
    timeout(Duration::from_secs(10), acks).await.expect("回执没收齐").unwrap();
}

/// 看着回执发的那台(供快照时限住自己在途的块数),对面收不动时它只是等那几枚回执:这条连接照样
/// 有人读,它自己别的事当场就办(#162)。在途的大帧按真客户端的上限摆满 = 快照四块、图一块。
#[tokio::test]
async fn a_sender_waiting_for_a_receipt_is_still_served() {
    const FRAME: usize = 256 * 1024;
    let soon = Duration::from_secs(2);
    let (addr, admin) = start_with_admin_cfg(&[], |c| c.conn_max_bytes = 4 * 1024 * 1024).await;
    let (sk1, sk2, _) = three_devices(addr, admin).await;
    let mut c2 = authed(addr, ACCT, D2, &sk2).await;
    let mut c1 = authed(addr, ACCT, D1, &sk1).await;

    // 对面一枚都不收。一枚一枚地发,发到回执不来为止(先得灌满两头的 TCP 缓冲)。
    let mut n = 0;
    loop {
        c1.send(&send(n, D2, Lane::Direct, &vec![n as u8; FRAME])).await;
        match timeout(Duration::from_millis(500), c1.recv_skip_peer()).await {
            Ok(m) => assert_eq!(m, ServerMsg::Ack { n }),
            Err(_) => break,
        }
        n += 1;
        assert!(n < 200, "回执一直都来:没有等对面");
    }
    let first_held = n;
    for _ in 1..5 {
        n += 1;
        c1.send(&send(n, D2, Lane::Direct, &vec![n as u8; FRAME])).await;
    }
    // 指名给**那台**的小帧(来要一张图、「没有这张图」)也当场有回执,来再多枚都不占名额。
    for k in 500..512 {
        c1.send(&send(k, D2, Lane::Direct, b"small")).await;
        let m = timeout(soon, c1.recv_skip_peer()).await.expect("小帧的回执也被扣了");
        assert_eq!(m, ServerMsg::Ack { n: k });
    }

    c1.send(&ClientMsg::Ping).await;
    let m = timeout(soon, c1.recv_skip_peer()).await.expect("等回执的时候没人读这条连接");
    assert_eq!(m, ServerMsg::Pong);
    c1.send(&send(900, BROADCAST, Lane::Mail, b"edit")).await;
    let m = timeout(soon, c1.recv_skip_peer()).await.expect("自己的编辑也跟着等");
    assert_eq!(m, ServerMsg::Ack { n: 900 });

    // 对面开始收:一枚不少、次序照旧;扣着的那几枚回执也都来了。
    for i in 0..=n {
        match c2.recv_skip_peer().await {
            ServerMsg::Deliver { blob, .. } => assert!(blob.len() == FRAME && blob[0] == i as u8),
            other => panic!("期待第 {i} 枚,得到 {other:?}"),
        }
    }
    for _ in 500..512 {
        assert_eq!(c2.recv_skip_peer().await, deliver(D1, D2, b"small"));
    }
    assert_eq!(c2.recv_skip_peer().await, deliver(D1, BROADCAST, b"edit"));
    for i in first_held..=n {
        let m = timeout(soon, c1.recv_skip_peer()).await.expect("对面收完了,回执还扣着");
        assert_eq!(m, ServerMsg::Ack { n: i });
    }
}

#[tokio::test]
async fn peer_presence_snapshot_and_events() {
    let (addr, admin) = start_with_admin(&[]).await;
    let (sk1, sk2, _) = three_devices(addr, admin).await;
    let mut c1 = authed(addr, ACCT, D1, &sk1).await;
    let mut c2 = authed(addr, ACCT, D2, &sk2).await;
    // 后上线者收在线快照;先上线者收上线事件。
    assert_eq!(c2.recv().await, ServerMsg::Peer { device: D1.into(), online: true });
    assert_eq!(c1.recv().await, ServerMsg::Peer { device: D2.into(), online: true });
    // 断开 → 下线事件。
    drop(c2);
    assert_eq!(c1.recv().await, ServerMsg::Peer { device: D2.into(), online: false });
}

#[tokio::test]
async fn kick_old_connection_on_reconnect() {
    let addr = start(&[], |_| {}).await;
    let sk1 = key();
    let mut old = first_authed(addr, ACCT, D1, &sk1).await;
    let mut new = authed(addr, ACCT, D1, &sk1).await;
    // 旧连接被顶替关闭;新连接正常收发。
    old.expect_close().await;
    new.send(&ClientMsg::Ping).await;
    assert_eq!(new.recv().await, ServerMsg::Pong);
}

// ---- 配对盲桥 ----

#[tokio::test]
async fn pairing_bridge_relay_and_single_use() {
    let addr = start(&[], |_| {}).await;
    let sk1 = key();
    let mut owner = first_authed(addr, ACCT, D1, &sk1).await;
    owner.send(&ClientMsg::PairOpen).await;
    let ServerMsg::PairSlot { slot } = owner.recv().await else { panic!("没拿到槽") };
    // 未鉴权连接入槽;双向盲传。
    let mut joiner = connect(addr).await;
    joiner.send(&ClientMsg::PairJoin { slot }).await;
    assert_eq!(owner.recv().await, ServerMsg::PairPeer { event: PairEvent::Joined });
    joiner.send(&ClientMsg::PairMsg { slot, blob: b"spake2-a".to_vec() }).await;
    assert_eq!(owner.recv().await, ServerMsg::PairMsg { slot, blob: b"spake2-a".to_vec() });
    owner.send(&ClientMsg::PairMsg { slot, blob: b"spake2-b".to_vec() }).await;
    assert_eq!(joiner.recv().await, ServerMsg::PairMsg { slot, blob: b"spake2-b".to_vec() });
    // 单次使用:第二个 join 恒拒并断开(在线猜测恒只有一次)。
    let mut second = connect(addr).await;
    second.send(&ClientMsg::PairJoin { slot }).await;
    expect_err(second.recv().await, err_code::BAD_SLOT);
    second.expect_close().await;
    // 发起端主动关槽(密钥确认失败路径):槽烧毁;joiner 是未鉴权连接、存在理由
    // 随槽消失,被服务端当场关闭(2026-07-31 洪泛闸 codex H1:不留可 ping 保活的
    // 僵尸连接)。expect_close 容忍关闭前塞来的 Closed 帧。
    owner.send(&ClientMsg::PairClose { slot }).await;
    joiner.expect_close().await;
    let mut third = connect(addr).await;
    third.send(&ClientMsg::PairJoin { slot }).await;
    expect_err(third.recv().await, err_code::BAD_SLOT);
}

#[tokio::test]
async fn pairing_owner_disconnect_burns_slot() {
    let addr = start(&[], |_| {}).await;
    let sk1 = key();
    let mut owner = first_authed(addr, ACCT, D1, &sk1).await;
    owner.send(&ClientMsg::PairOpen).await;
    let ServerMsg::PairSlot { slot } = owner.recv().await else { panic!() };
    let mut joiner = connect(addr).await;
    joiner.send(&ClientMsg::PairJoin { slot }).await;
    // 等发起端确认 join 落地再断开(否则和 join 赛跑,槽在 join 前就烧了)。
    assert_eq!(owner.recv().await, ServerMsg::PairPeer { event: PairEvent::Joined });
    drop(owner);
    // owner 断线烧槽 → joiner 当场被关(2026-07-31 洪泛闸 codex H1;Left 帧可能
    // 赶在关闭前到、也可能随 abort 丢,expect_close 两容)。
    joiner.expect_close().await;
}

#[tokio::test]
async fn pairing_slot_ttl() {
    let addr = start(&[], |c| {
        c.pair_slot_ttl = Duration::from_millis(200);
        c.sweep_interval = Duration::from_secs(3600); // 专测 join 时的惰性过期
    })
    .await;
    let sk1 = key();
    let mut owner = first_authed(addr, ACCT, D1, &sk1).await;
    owner.send(&ClientMsg::PairOpen).await;
    let ServerMsg::PairSlot { slot } = owner.recv().await else { panic!() };
    tokio::time::sleep(Duration::from_millis(450)).await;
    let mut late = connect(addr).await;
    late.send(&ClientMsg::PairJoin { slot }).await;
    expect_err(late.recv().await, err_code::BAD_SLOT);
}

/// Authed 面对已死槽的 PairClose 幂等静默(多空间工序 7/8 二审 M1):PairClose 是
/// 「确保槽不在」的意图,槽已死 = 达成,不回 bad_slot——那枚无 slot 归属的迟到错误
/// 会被客户端误归给刚开的新配对、无辜烧掉新槽。断言:无 Err 回复、连接照常活着、
/// 紧接着开新槽照常成功。
#[tokio::test]
async fn pair_close_on_dead_slot_is_idempotent_silence() {
    let addr = start(&[], |_| {}).await;
    let sk1 = key();
    let mut owner = first_authed(addr, ACCT, D1, &sk1).await;
    owner.send(&ClientMsg::PairClose { slot: 424_242 }).await; // 从未存在的槽
    owner.send(&ClientMsg::Ping).await;
    assert_eq!(owner.recv().await, ServerMsg::Pong, "PairClose 死槽必须静默,不回错");
    owner.send(&ClientMsg::PairOpen).await;
    let ServerMsg::PairSlot { slot } = owner.recv().await else { panic!("新槽照常开") };
    // 真开过的槽关两次:第二次同样静默。
    owner.send(&ClientMsg::PairClose { slot }).await;
    owner.send(&ClientMsg::PairClose { slot }).await;
    owner.send(&ClientMsg::Ping).await;
    assert_eq!(owner.recv().await, ServerMsg::Pong);
}

#[tokio::test]
async fn pair_reopen_burns_previous_slot() {
    let addr = start(&[], |_| {}).await;
    let sk1 = key();
    let mut owner = first_authed(addr, ACCT, D1, &sk1).await;
    owner.send(&ClientMsg::PairOpen).await;
    let ServerMsg::PairSlot { slot: s1 } = owner.recv().await else { panic!() };
    owner.send(&ClientMsg::PairOpen).await;
    let ServerMsg::PairSlot { slot: s2 } = owner.recv().await else { panic!() };
    assert_ne!(s1, s2);
    let mut j = connect(addr).await;
    j.send(&ClientMsg::PairJoin { slot: s1 }).await;
    expect_err(j.recv().await, err_code::BAD_SLOT);
    let mut j2 = connect(addr).await;
    j2.send(&ClientMsg::PairJoin { slot: s2 }).await;
    assert_eq!(owner.recv().await, ServerMsg::PairPeer { event: PairEvent::Joined });
}

// ---- 连接卫生 ----

#[tokio::test]
async fn frame_too_large_disconnects() {
    let addr = start(&[], |_| {}).await;
    let sk1 = key();
    let mut c = first_authed(addr, ACCT, D1, &sk1).await;
    let huge = vec![0u8; sync_proto::MAX_FRAME_BYTES + 1024];
    let _ = c.ws.send(WsMsg::Binary(huge.into())).await;
    c.expect_close().await;
}

#[tokio::test]
async fn text_frame_rejected() {
    let addr = start(&[], |_| {}).await;
    let mut c = connect(addr).await;
    c.ws.send(WsMsg::Text("hello".into())).await.unwrap();
    expect_err(c.recv().await, err_code::BAD_REQUEST);
    c.expect_close().await;
}

#[tokio::test]
async fn undecodable_envelope_rejected() {
    let addr = start(&[], |_| {}).await;
    let mut c = connect(addr).await;
    c.ws.send(WsMsg::Binary(b"garbage".to_vec().into())).await.unwrap();
    expect_err(c.recv().await, err_code::BAD_REQUEST);
    c.expect_close().await;
}

#[tokio::test]
async fn unauth_business_rejected() {
    let addr = start(&[], |_| {}).await;
    // Fresh 发 Send = 越权断开。
    let mut c = connect(addr).await;
    c.send(&send(1, BROADCAST, Lane::Mail, b"x")).await;
    expect_err(c.recv().await, err_code::BAD_REQUEST);
    c.expect_close().await;
    // Fresh 发 PairOpen 同样。
    let mut c = connect(addr).await;
    c.send(&ClientMsg::PairOpen).await;
    expect_err(c.recv().await, err_code::BAD_REQUEST);
    c.expect_close().await;
    // authed 后重复鉴权 = 越权断开。
    let sk = key();
    let mut c = first_authed(addr, ACCT, D1, &sk).await;
    c.auth(ACCT, D1, &sk).await;
    expect_err(c.recv().await, err_code::BAD_REQUEST);
    c.expect_close().await;
}

#[tokio::test]
async fn silence_timeout_kills_and_ping_keeps_alive() {
    let addr = start(&[], |c| {
        c.silence_timeout = Duration::from_millis(300);
        // 短 silence 下 throttle 上界校验(device_cap·MAX_FRAME·3 ≤ rate·silence)要求
        // 极高 rate——本测不关心限速,把 rate 设到满足校验(限速在此测实质关闭)。
        c.throttle_rate_bps = 256 * 1024 * 1024;
    })
    .await;
    let sk = key();
    // 静默连接被判死。
    let mut idle = first_authed(addr, ACCT, D1, &sk).await;
    tokio::time::sleep(Duration::from_millis(600)).await;
    idle.expect_close().await;
    // 协议 Ping 保活:间隔 150ms × 4 次仍活着。
    let mut live = authed(addr, ACCT, D1, &sk).await;
    for _ in 0..4 {
        tokio::time::sleep(Duration::from_millis(150)).await;
        live.send(&ClientMsg::Ping).await;
        assert_eq!(live.recv().await, ServerMsg::Pong);
    }
}

// ---- registry 持久化贯通 ----

#[tokio::test]
async fn registry_survives_restart_mailbox_does_not() {
    // §4:registry 落盘、信箱重启即失。
    static DIR: AtomicU32 = AtomicU32::new(0);
    let dir: PathBuf = zhujian_syncd::test_temp::dir().join(format!(
        "zhujian-syncd-it-restart-{}-{}",
        std::process::id(),
        DIR.fetch_add(1, Ordering::Relaxed)
    ));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("banlist.txt"), "# 空封禁表
").unwrap();
    let cfg = Config::new(dir.join("banlist.txt"), dir.join("registry.json"));

    let (addr, admin, handle) = zhujian_syncd::serve_with_admin(
        "127.0.0.1:0".parse().unwrap(),
        "127.0.0.1:0".parse().unwrap(),
        TOKEN.into(),
        cfg.clone(),
    )
    .await
    .unwrap();
    let (sk1, sk2, _) = three_devices(addr, admin).await;
    let mut c1 = authed(addr, ACCT, D1, &sk1).await;
    c1.send(&send(1, D2, Lane::Mail, b"lost-on-restart")).await;
    assert_eq!(c1.recv().await, ServerMsg::Ack { n: 1 });
    drop(c1);
    handle.abort();
    let _ = handle.await;

    // 重启(同 registry 文件、新端口):设备还在(免注册直接 auth,entitlement
    // 同文件持久、三设备账户重启后照常),信箱空了。
    let (addr2, _h2) = serve("127.0.0.1:0".parse().unwrap(), cfg).await.unwrap();
    let mut c1 = authed(addr2, ACCT, D1, &sk1).await;
    c1.send(&send(2, D2, Lane::Mail, b"after-restart")).await;
    assert_eq!(c1.recv().await, ServerMsg::Ack { n: 2 });
    let mut c2 = authed(addr2, ACCT, D2, &sk2).await;
    assert_eq!(c2.recv_skip_peer().await, deliver(D1, D2, b"after-restart"));
}

// ---- H1 admin 面:单设备吊销(android-plan §8) ----

/// admin bearer token(≥32 字符门槛;生产用 openssl rand -hex 32)。
const TOKEN: &str = "test-admin-token-0123456789abcdef0123456789abcdef";

/// 起带 admin 面的测试服务(两个监听都随机端口),返回 (同步地址, admin 地址)。
async fn start_with_admin(banned: &[&str]) -> (SocketAddr, SocketAddr) {
    start_with_admin_cfg(banned, |_| {}).await
}

/// 同上,可调配置(路由/信箱组测试要 three_devices 提额,必须有 admin 面)。
async fn start_with_admin_cfg(
    banned: &[&str],
    tweak: impl FnOnce(&mut Config),
) -> (SocketAddr, SocketAddr) {
    static N: AtomicU32 = AtomicU32::new(0);
    let dir = zhujian_syncd::test_temp::dir().join(format!(
        "zhujian-syncd-it-admin-{}-{}",
        std::process::id(),
        N.fetch_add(1, Ordering::Relaxed)
    ));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("banlist.txt"), format!("# 封禁表
{}
", banned.join("
"))).unwrap();
    let mut cfg = Config::new(dir.join("banlist.txt"), dir.join("registry.json"));
    tweak(&mut cfg);
    let (addr, admin, _handle) = zhujian_syncd::serve_with_admin(
        "127.0.0.1:0".parse().unwrap(),
        "127.0.0.1:0".parse().unwrap(),
        TOKEN.into(),
        cfg,
    )
    .await
    .unwrap();
    (addr, admin)
}

/// 裸 HTTP/1.1 单发(admin 面测试用,免引 HTTP 客户端依赖)。token=None 模拟漏带。
async fn http(
    addr: SocketAddr,
    method: &str,
    path_q: &str,
    token: Option<&str>,
) -> (u16, String) {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let mut s = TcpStream::connect(addr).await.unwrap();
    let auth = token.map(|t| format!("Authorization: Bearer {t}\r\n")).unwrap_or_default();
    s.write_all(
        format!("{method} {path_q} HTTP/1.1\r\nHost: {addr}\r\n{auth}Content-Length: 0\r\nConnection: close\r\n\r\n")
            .as_bytes(),
    )
    .await
    .unwrap();
    let mut buf = String::new();
    s.read_to_string(&mut buf).await.unwrap();
    let status: u16 = buf.split_whitespace().nth(1).expect("状态行").parse().expect("状态码");
    let body = buf.split("\r\n\r\n").nth(1).unwrap_or("").to_string();
    (status, body)
}

/// H1 端到端:两台在线 → HTTP 吊销手机 → 被 kick 断连 → 重连鉴权即拒;
/// 幸存桌面不断线照常收发;admin 各错误码;devices 列表前后一致。
#[tokio::test]
async fn admin_revoke_device_end_to_end() {
    let (addr, admin) = start_with_admin(&[]).await;
    let sk1 = key();
    let mut c1 = first_authed(addr, ACCT, D1, &sk1).await;
    // 背书注册 D2(「手机」)并上线。
    let sk2 = key();
    let pub2 = sk2.verifying_key().to_bytes().to_vec();
    let good = sk1.sign(&register_device_sig_payload(ACCT, D2, &pub2)).to_bytes().to_vec();
    c1.send(&ClientMsg::RegisterDevice {
        account: ACCT.into(),
        new_device: D2.into(),
        new_pubkey: pub2,
        sig_by_old: good,
    })
    .await;
    assert_eq!(c1.recv().await, ServerMsg::Registered { device: D2.into() });
    let mut c2 = authed(addr, ACCT, D2, &sk2).await;
    // 吊销前:devices 列两台。
    let (code, body) = http(admin, "GET", &format!("/admin/devices?account={ACCT}"), Some(TOKEN)).await;
    assert_eq!(code, 200);
    assert!(body.contains(D1) && body.contains(D2), "{body}");
    // 吊销 D2:200;在线连接被 kick;幸存的 D1 收到 offline 广播。
    let (code, body) = http(admin, "POST", &format!("/admin/revoke?account={ACCT}&device={D2}"), Some(TOKEN)).await;
    assert_eq!(code, 200, "{body}");
    c2.expect_close().await;
    assert_eq!(c1.recv().await, ServerMsg::Peer { device: D2.into(), online: true });
    assert_eq!(c1.recv().await, ServerMsg::Peer { device: D2.into(), online: false });
    // 被吊设备重连鉴权即拒(私钥仍在手也没用:registry 绑定已删)。
    let mut back = connect(addr).await;
    back.auth(ACCT, D2, &sk2).await;
    expect_err(back.recv().await, err_code::AUTH_FAILED);
    back.expect_close().await;
    // 吊销后:devices 只剩 D1;幸存设备照常收发(未被牵连)。
    let (code, body) = http(admin, "GET", &format!("/admin/devices?account={ACCT}"), Some(TOKEN)).await;
    assert_eq!(code, 200);
    assert!(body.contains(D1) && !body.contains(D2), "{body}");
    c1.send(&send(1, BROADCAST, Lane::Mail, b"still-alive")).await;
    assert_eq!(c1.recv().await, ServerMsg::Ack { n: 1 });
    // 错误码:重复吊(device 已不在)= 404,account 与属主不符 = 409 零副作用,
    // 缺 device = 400。
    let (code, _) = http(admin, "POST", &format!("/admin/revoke?account={ACCT}&device={D2}"), Some(TOKEN)).await;
    assert_eq!(code, 404);
    let (code, _) = http(admin, "POST", &format!("/admin/revoke?account={ACCT2}&device={D1}"), Some(TOKEN)).await;
    assert_eq!(code, 409, "device 在、account 不符 = OwnerMismatch,不许静默吊错账户");
    let (code, _) = http(admin, "POST", &format!("/admin/revoke?account={ACCT}"), Some(TOKEN)).await;
    assert_eq!(code, 400);
    // 鉴权:漏带/带错 token 一律 401,且不产生任何吊销副作用(D1 仍在)。
    let (code, _) = http(admin, "POST", &format!("/admin/revoke?account={ACCT}&device={D1}"), None).await;
    assert_eq!(code, 401);
    let (code, _) =
        http(admin, "POST", &format!("/admin/revoke?account={ACCT}&device={D1}"), Some("wrong-token-wrong-token-wrong-token")).await;
    assert_eq!(code, 401);
    let (code, _) = http(admin, "GET", &format!("/admin/devices?account={ACCT}"), None).await;
    assert_eq!(code, 401);
    let (code, body) = http(admin, "GET", &format!("/admin/devices?account={ACCT}"), Some(TOKEN)).await;
    assert_eq!(code, 200);
    assert!(body.contains(D1), "401 的请求不许有副作用:{body}");
}

/// 367:**自助退出的成功回执必须出得去**(实现审弹二 M1),以及运营者那两条端点的
/// 真契约(同 L3)。
///
/// ⛔ M1 路径② 不是竞态,是**确定会丢**:`revoke_locked` 朝本连接发过 kick,而主循环
/// 那条 select 是 `biased`、kick 已经躺在通道里 ⇒ 下一拍必取到它 → `writer.abort()`
/// → 刚排进去的 `DeviceAdminOk` 一定被丢掉。而自助退出恰恰是**最不能重试**的一格:
/// 设备已经被吊,重连鉴权即拒,客户端只会看到「连接断开,未能确认是否已生效」——
/// 而服务器明明知道它成功了。
#[tokio::test]
async fn self_exit_gets_its_receipt_before_the_close() {
    let (addr, admin) = start_with_admin(&[]).await;
    let sk1 = key();
    let mut c1 = connect(addr).await;
    c1.register_first_caps(ACCT, D1, &sk1, vec![CAP_DEVICE_ROSTER_V1.into()]).await;
    assert_eq!(c1.recv().await, ServerMsg::Authed);
    assert!(matches!(c1.recv().await, ServerMsg::Roster { .. }), "上线即收一枚");
    // 背书注册 D2 并让它带 cap 上线。
    let sk2 = key();
    let pub2 = sk2.verifying_key().to_bytes().to_vec();
    let sig = sk1.sign(&register_device_sig_payload(ACCT, D2, &pub2)).to_bytes().to_vec();
    c1.send(&ClientMsg::RegisterDevice {
        account: ACCT.into(),
        new_device: D2.into(),
        new_pubkey: pub2,
        sig_by_old: sig,
    })
    .await;
    // 新设备进来也是成员集合变化 ⇒ fan-out 先到(hub 在锁内推),`Registered` 随后由
    // conn 发。⚠ 顺序写死在这里是**如实记录**,不是随手写的:名册那一枚由 hub 在
    // `register_endorsed` 里排队,conn 拿到返回值之后才排 `Registered`。
    match c1.recv().await {
        ServerMsg::Roster { devices, .. } => {
            assert_eq!(devices.len(), 2, "新成员当场进名册");
        }
        other => panic!("期待成员变化的 fan-out,得到 {other:?}"),
    }
    assert_eq!(c1.recv().await, ServerMsg::Registered { device: D2.into() });
    let mut c2 = connect(addr).await;
    c2.auth_caps(ACCT, D2, &sk2, vec![CAP_DEVICE_ROSTER_V1.into()]).await;
    assert_eq!(c2.recv().await, ServerMsg::Authed);
    assert!(matches!(c2.recv().await, ServerMsg::Roster { .. }));

    // ---- L3:`GET /admin/devices` 的回执**形状**(367 起是对象数组,不是裸字符串) ----
    let devices = admin_devices(admin).await;
    assert_eq!(devices, vec![(D1.to_string(), true), (D2.to_string(), false)], "首台自动是管理设备");
    // `POST /admin/set-admin`:on 显式必填、只认 true|false;幂等回 200 但说清没改。
    let (code, _) = http(admin, "POST", &format!("/admin/set-admin?account={ACCT}&device={D2}"), Some(TOKEN)).await;
    assert_eq!(code, 400, "缺 on 参数必须拒 —— 少个字母就成了「清掉管理位」");
    let (code, _) = http(admin, "POST", &format!("/admin/set-admin?account={ACCT}&device={D2}&on=yes"), Some(TOKEN)).await;
    assert_eq!(code, 400, "on 只认 true|false");
    let (code, _) = http(admin, "POST", &format!("/admin/set-admin?account={ACCT}&device={D2}&on=true"), None).await;
    assert_eq!(code, 401);
    let (code, _) = http(admin, "POST", &format!("/admin/set-admin?account={ACCT}&device=DEV_NOPE&on=true"), Some(TOKEN)).await;
    assert_eq!(code, 404, "设备不在这个账户");
    let (code, body) = http(admin, "POST", &format!("/admin/set-admin?account={ACCT}&device={D2}&on=true"), Some(TOKEN)).await;
    assert_eq!(code, 200, "{body}");
    let (code, body) = http(admin, "POST", &format!("/admin/set-admin?account={ACCT}&device={D2}&on=true"), Some(TOKEN)).await;
    assert_eq!(code, 200);
    assert!(body.contains("本来就"), "幂等要说清没改动:{body}");
    assert_eq!(admin_devices(admin).await, vec![(D1.to_string(), true), (D2.to_string(), true)]);
    // 成员变化 ⇒ 两台都收到 fan-out。(D2 上线那枚 Peer 广播排在它前面。)
    assert_eq!(c1.recv().await, ServerMsg::Peer { device: D2.into(), online: true });
    assert!(matches!(c1.recv().await, ServerMsg::Roster { .. }), "admin 标记变了要重推");
    // c2 那边先有一枚「D1 在线」的快照(它上线时收的),再是这枚 fan-out。
    assert_eq!(c2.recv().await, ServerMsg::Peer { device: D1.into(), online: true });
    assert!(matches!(c2.recv().await, ServerMsg::Roster { .. }), "admin 标记变了要重推");

    // ---- M1:D2 自助退出 —— 先拿回执,再关连接 ----
    let sig = sk2
        .sign(&device_admin_sig_payload(&c2.nonce, ACCT, D2, D2, DeviceAction::Remove))
        .to_bytes()
        .to_vec();
    c2.send(&ClientMsg::DeviceAdmin {
        account: ACCT.into(),
        target: D2.into(),
        action: DeviceAction::Remove,
        sig,
    })
    .await;
    // ⭐ 判据是**顺序**:回执必须先于关连接到达,而不是「早晚能收到」。
    assert_eq!(
        c2.recv().await,
        ServerMsg::DeviceAdminOk { target: D2.into(), action: DeviceAction::Remove },
        "自助退出的回执被 kick 抢在前面丢掉了"
    );
    c2.expect_close().await;
    // 真的退出去了:重连鉴权即拒,幸存的 D1 拿到新名册。
    let mut back = connect(addr).await;
    back.auth(ACCT, D2, &sk2).await;
    expect_err(back.recv().await, err_code::AUTH_FAILED);
    assert_eq!(admin_devices(admin).await, vec![(D1.to_string(), true)]);

    // ---- L3:逃生口 —— 运营者面**刻意允许**把 admins 清空(那条不变量只约束用户面) ----
    let (code, body) = http(admin, "POST", &format!("/admin/set-admin?account={ACCT}&device={D1}&on=false"), Some(TOKEN)).await;
    assert_eq!(code, 200, "{body}");
    assert_eq!(admin_devices(admin).await, vec![(D1.to_string(), false)], "清空是逃生口,不是 bug");
}

/// 367:**管理设备对自己动手 ≠ 自助退出**(实现审弹二 M1)。
///
/// 病:自助退出那条收场判据我第一版只写了 `target == device`,漏了 action。于是管理
/// 设备对自己发 `GrantAdmin`(幂等成功)或 `RevokeAdmin`(多管理设备账户里的合法降级)
/// 都会被当成自助退出,**把同步连接一起关掉** —— 一次纯粹的权限调整变成掉线。
#[tokio::test]
async fn admin_self_operations_are_not_self_exit() {
    let (addr, admin) = start_with_admin(&[]).await;
    let sk1 = key();
    let mut c1 = connect(addr).await;
    c1.register_first_caps(ACCT, D1, &sk1, vec![CAP_DEVICE_ROSTER_V1.into()]).await;
    assert_eq!(c1.recv().await, ServerMsg::Authed);
    assert!(matches!(c1.recv().await, ServerMsg::Roster { .. }));
    // 背书注册 D2 并把它也设成管理设备(这样 D1 降自己才不会撞「不得让 admins 变空」)。
    let sk2 = key();
    let pub2 = sk2.verifying_key().to_bytes().to_vec();
    let sig = sk1.sign(&register_device_sig_payload(ACCT, D2, &pub2)).to_bytes().to_vec();
    c1.send(&ClientMsg::RegisterDevice {
        account: ACCT.into(),
        new_device: D2.into(),
        new_pubkey: pub2,
        sig_by_old: sig,
    })
    .await;
    assert!(matches!(c1.recv().await, ServerMsg::Roster { .. }));
    assert_eq!(c1.recv().await, ServerMsg::Registered { device: D2.into() });
    let (code, _) = http(admin, "POST", &format!("/admin/set-admin?account={ACCT}&device={D2}&on=true"), Some(TOKEN)).await;
    assert_eq!(code, 200);
    assert!(matches!(c1.recv().await, ServerMsg::Roster { .. }));

    // ① `GrantAdmin(self)`:D1 已经是管理设备 ⇒ 幂等成功。连接必须活着。
    for action in [DeviceAction::GrantAdmin, DeviceAction::RevokeAdmin] {
        let sig = sk1
            .sign(&device_admin_sig_payload(&c1.nonce, ACCT, D1, D1, action))
            .to_bytes()
            .to_vec();
        c1.send(&ClientMsg::DeviceAdmin {
            account: ACCT.into(),
            target: D1.into(),
            action,
            sig,
        })
        .await;
        // RevokeAdmin 是真变化 ⇒ 会先来一枚 fan-out;GrantAdmin 幂等 ⇒ 不推。
        let mut got = c1.recv().await;
        if matches!(got, ServerMsg::Roster { .. }) {
            got = c1.recv().await;
        }
        assert_eq!(
            got,
            ServerMsg::DeviceAdminOk { target: D1.into(), action },
            "{action:?} 该成功"
        );
        // ⭐ 判据:连接还活着 —— 把它当自助退出的话,这里已经关了。
        c1.send(&ClientMsg::Ping).await;
        assert_eq!(c1.recv().await, ServerMsg::Pong, "{action:?} 不是自助退出,不许关连接");
    }
}

/// `GET /admin/devices` 的回执解析成 `(device, admin)` —— 用**真 JSON 解析**而不是
/// `body.contains(…)`:后者对「裸字符串数组」与「admin 恒 false」两种回退都视而不见。
async fn admin_devices(admin: SocketAddr) -> Vec<(String, bool)> {
    let (code, body) = http(admin, "GET", &format!("/admin/devices?account={ACCT}"), Some(TOKEN)).await;
    assert_eq!(code, 200, "{body}");
    let v: serde_json::Value = serde_json::from_str(&body).expect("回执必须是 JSON");
    v.as_array()
        .expect("必须是数组")
        .iter()
        .map(|e| {
            let o = e.as_object().expect("每项必须是对象(367 起不再是裸 device_id 字符串)");
            (
                o["device"].as_str().expect("device 字段").to_owned(),
                o["admin"].as_bool().expect("admin 字段必须是 bool"),
            )
        })
        .collect()
}

/// 构建指纹(366):`/admin/version` 回得出「这只二进制是从哪个 commit 出来的」,
/// 且**它在鉴权之内**。这两格分别对应门禁 `check-deployed-drift.mjs` 的两条前提:
/// 判据取得到(commit 是真的 12 位 hex,不是占位串),以及这条路由没把构建指纹
/// 顺手变成公开情报(admin 面的 route_layer 对后加的路由一样生效——这正是 159
/// codex M3 把鉴权做成 Router 层 middleware 的理由,此测是那条设计的回归网)。
#[tokio::test]
async fn admin_version_reports_the_build_commit_and_stays_behind_auth() {
    let (_addr, admin) = start_with_admin(&[]).await;

    // 漏带 token = 401,且**一个字节的指纹都不许漏出去**。
    let (code, body) = http(admin, "GET", "/admin/version", None).await;
    assert_eq!(code, 401);
    assert!(
        !body.contains("commit"),
        "401 的回体不许带构建指纹:{body}"
    );

    let (code, body) = http(admin, "GET", "/admin/version", Some(TOKEN)).await;
    assert_eq!(code, 200);
    let v: serde_json::Value = serde_json::from_str(&body).expect("回体是 JSON");

    let commit = v["commit"].as_str().expect("commit 是字符串");
    assert_eq!(commit.len(), 12, "git rev-parse --short=12:{commit}");
    assert!(
        commit.chars().all(|c| c.is_ascii_hexdigit()),
        "commit 须是十六进制,不是占位串:{commit}"
    );
    assert!(v["dirty"].is_boolean(), "dirty 须是布尔,不是字符串");
    assert_eq!(v["pkg_version"], env!("CARGO_PKG_VERSION"));
    // built_at 只钉形状(RFC3339 的 Z 结尾),不钉值——值每次构建都变。
    let built = v["built_at"].as_str().expect("built_at 是字符串");
    assert!(built.ends_with('Z') && built.contains('T'), "RFC3339 UTC:{built}");
}

/// #1 硬化端到端:吊光账户唯一设备 → admin 回执带「封存」字样(200)→ 账户变空墓碑,
/// 同设备(私钥仍在手)重连 RegisterFirst 与 Auth 双双 auth_failed 断开、连全新
/// device_id 也进不来(空墓碑非「从未初始化」)。堵死「被吊单设备自助重 TOFU 满血回」。
#[tokio::test]
async fn admin_revoke_last_device_seals_account() {
    let (addr, admin) = start_with_admin(&[]).await;
    let sk1 = key();
    // 单设备账户:D1 在线(确定性证明「最后一台 + 在线 + 封存 + kick」四项同场)。
    let mut d1 = first_authed(addr, ACCT, D1, &sk1).await;
    // 吊 D1(账户唯一设备)→ 200,回执含「封存」(AccountSealed 分支的如实告知)。
    let (code, body) =
        http(admin, "POST", &format!("/admin/revoke?account={ACCT}&device={D1}"), Some(TOKEN)).await;
    assert_eq!(code, 200, "{body}");
    assert!(body.contains("封存"), "最后一台吊销应回归零封存提示:{body}");
    // 在线的最后一台被 kick 断连(不变量 12 的在线回归锚)。
    d1.expect_close().await;
    // devices 现为空。
    let (code, body) = http(admin, "GET", &format!("/admin/devices?account={ACCT}"), Some(TOKEN)).await;
    assert_eq!(code, 200);
    assert!(!body.contains(D1), "{body}");
    // #1 红线:同设备(私钥仍在手)RegisterFirst 重来 = auth_failed 断开(空墓碑封存)。
    let mut back = connect(addr).await;
    back.register_first(ACCT, D1, &sk1).await;
    expect_err(back.recv().await, err_code::AUTH_FAILED);
    back.expect_close().await;
    // Auth 同样拒(registry 绑定已删)。
    let mut back2 = connect(addr).await;
    back2.auth(ACCT, D1, &sk1).await;
    expect_err(back2.recv().await, err_code::AUTH_FAILED);
    back2.expect_close().await;
    // 连全新 device_id 也不行:账户已封存 ≠ 从未初始化的 fresh,不许自助重开。
    let mut fresh_dev = connect(addr).await;
    fresh_dev.register_first(ACCT, D2, &key()).await;
    expect_err(fresh_dev.recv().await, err_code::AUTH_FAILED);
    fresh_dev.expect_close().await;
}

/// open-signup §1.5 端到端:无感创号后孤儿只有 device_id 可报——device-only
/// 吊销(服务器同锁反查属主、回执带解析出的账户)、account 不符 409 零副作用、
/// 未知 device 404。这是「创号半途崩溃 → 报 device_id → 运营者吊销 → 原库重试」
/// 恢复链路的服务器半边。
#[tokio::test]
async fn admin_revoke_by_device_only() {
    let (addr, admin) = start_with_admin(&[]).await;
    let sk1 = key();
    let _d1 = first_authed(addr, ACCT, D1, &sk1).await;
    // account 与属主不符:409,零副作用(D1 仍在)。
    let (code, _) =
        http(admin, "POST", &format!("/admin/revoke?account={ACCT2}&device={D1}"), Some(TOKEN)).await;
    assert_eq!(code, 409);
    let (code, body) = http(admin, "GET", &format!("/admin/devices?account={ACCT}"), Some(TOKEN)).await;
    assert_eq!(code, 200);
    assert!(body.contains(D1), "409 不许有副作用:{body}");
    // 未知 device:404。
    let (code, _) = http(admin, "POST", &format!("/admin/revoke?device={DX}"), Some(TOKEN)).await;
    assert_eq!(code, 404);
    // device-only:反查属主吊掉,回执带解析出的账户(孤儿恢复正路);
    // 这是账户唯一设备 → 封存如实告知。
    let (code, body) = http(admin, "POST", &format!("/admin/revoke?device={D1}"), Some(TOKEN)).await;
    assert_eq!(code, 200, "{body}");
    assert!(body.contains(ACCT), "回执带解析出的账户:{body}");
    assert!(body.contains("封存"), "最后一台 → 归零封存:{body}");
}

/// billing-plan §3 工序 1 端到端:授权参数纯元数据存取——未设置=免费档默认
/// (fail-closed)、POST 设置即时可查、错误码 400/404/401 各就位且失败零副作用。
/// 执行闸(席位/限速)是工序 2/3,此处刻意只验存取面。
#[tokio::test]
async fn admin_entitlement_set_and_query_end_to_end() {
    let (addr, admin) = start_with_admin(&[]).await;
    let sk1 = key();
    let _d1 = first_authed(addr, ACCT, D1, &sk1).await;
    // 未设置:configured=null,effective=免费档 2 席(fail-closed 默认)。
    let (code, body) =
        http(admin, "GET", &format!("/admin/entitlement?account={ACCT}"), Some(TOKEN)).await;
    assert_eq!(code, 200, "{body}");
    assert!(body.contains(r#""configured":null"#), "{body}");
    assert!(body.contains(r#""tier":"free""#) && body.contains(r#""seat_quota":2"#), "{body}");
    // 设置 personal 4 席 + 到期日:200 回显 effective。
    let (code, body) = http(
        admin,
        "POST",
        &format!("/admin/entitlement?account={ACCT}&tier=personal&seat_quota=4&fastlane_bytes_per_month=2147483648&expires_at=2027-07-19T00:00:00Z"),
        Some(TOKEN),
    )
    .await;
    assert_eq!(code, 200, "{body}");
    assert!(body.contains(r#""tier":"personal""#), "{body}");
    assert!(body.contains("server_now"), "effective 须可对应时间快照:{body}");
    // 即时可查:configured 与 effective 都是新参数(不依赖 SIGHUP/重启)。
    let (code, body) =
        http(admin, "GET", &format!("/admin/entitlement?account={ACCT}"), Some(TOKEN)).await;
    assert_eq!(code, 200);
    assert!(
        body.contains(r#""seat_quota":4"#)
            && body.contains("2027-07-19T00:00:00Z")
            && !body.contains(r#""configured":null"#),
        "{body}"
    );
    // 未知账户 = 404(typo 防线:entitlement 只对已存在账户设)。
    let (code, _) = http(
        admin,
        "POST",
        &format!("/admin/entitlement?account={ACCT2}&tier=free&seat_quota=2&fastlane_bytes_per_month=1"),
        Some(TOKEN),
    )
    .await;
    assert_eq!(code, 404);
    // GET 未知账户 = 404(admin 已鉴权不需防探测;200+免费档会掩盖账号 typo)。
    let (code, _) =
        http(admin, "GET", &format!("/admin/entitlement?account={ACCT2}"), Some(TOKEN)).await;
    assert_eq!(code, 404);
    // 鉴权先于参数解析(admin Router 层 middleware,GET/POST 一体):无 token +
    // 坏数字 / 重复参数 = 401(不是 extractor 的 400)。
    let (code, _) = http(
        admin,
        "POST",
        &format!("/admin/entitlement?account={ACCT}&tier=free&seat_quota=abc&fastlane_bytes_per_month=1"),
        None,
    )
    .await;
    assert_eq!(code, 401, "解析必须在鉴权之后");
    let (code, _) = http(
        admin,
        "GET",
        &format!("/admin/entitlement?account={ACCT}&account={ACCT2}"),
        None,
    )
    .await;
    assert_eq!(code, 401, "GET 同样先鉴权再解析");
    // 坏 expires_at / 零席位 = 400;漏 token = 401;全部零副作用。
    let (code, _) = http(
        admin,
        "POST",
        &format!("/admin/entitlement?account={ACCT}&tier=free&seat_quota=2&fastlane_bytes_per_month=1&expires_at=not-a-date"),
        Some(TOKEN),
    )
    .await;
    assert_eq!(code, 400);
    let (code, _) = http(
        admin,
        "POST",
        &format!("/admin/entitlement?account={ACCT}&tier=free&seat_quota=0&fastlane_bytes_per_month=1"),
        Some(TOKEN),
    )
    .await;
    assert_eq!(code, 400);
    let (code, _) = http(
        admin,
        "POST",
        &format!("/admin/entitlement?account={ACCT}&tier=free&seat_quota=2&fastlane_bytes_per_month=1"),
        None,
    )
    .await;
    assert_eq!(code, 401);
    let (code, body) =
        http(admin, "GET", &format!("/admin/entitlement?account={ACCT}"), Some(TOKEN)).await;
    assert_eq!(code, 200);
    assert!(body.contains(r#""seat_quota":4"#), "失败路径不许有副作用:{body}");
}

/// admin 面的两道启动闸:非回环绑定拒(公网域名整站进反代,同端口挂 admin 即
/// 公开;经反代源地址恒 localhost,来源过滤形同虚设——物理分端口 + 拒非回环)、
/// 短 token 拒(≥32 字符,没钥匙不开门)。
#[tokio::test]
async fn admin_listen_rejects_non_loopback_and_short_token() {
    let dir = zhujian_syncd::test_temp::dir().join(format!("zhujian-syncd-it-admin-guard-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("banlist.txt"), "# 空封禁表
").unwrap();
    let cfg = Config::new(dir.join("banlist.txt"), dir.join("registry.json"));
    let err = zhujian_syncd::serve_with_admin(
        "127.0.0.1:0".parse().unwrap(),
        "0.0.0.0:0".parse().unwrap(),
        TOKEN.into(),
        cfg.clone(),
    )
    .await
    .unwrap_err();
    assert_eq!(err.kind(), std::io::ErrorKind::InvalidInput);
    let err = zhujian_syncd::serve_with_admin(
        "127.0.0.1:0".parse().unwrap(),
        "127.0.0.1:0".parse().unwrap(),
        "short".into(),
        cfg,
    )
    .await
    .unwrap_err();
    assert_eq!(err.kind(), std::io::ErrorKind::InvalidInput);
}

// ---- 工序 2:两层席位闸 + 纪元席位租约(billing-plan §5) ----

/// 免费档 2 席端到端:第三台背书注册拒 seat_limit(连接留着);PairOpen 前置拒
/// 同码不断连;SeatLease 求租 → 同目标注册放行 → 消费即失(第四台仍拒);
/// 消费后同钥重放幂等 Registered(kick 丢回执的重试路);admin 提额即时生效。
#[tokio::test]
async fn seat_gate_and_lease_end_to_end() {
    let (addr, admin) = start_with_admin(&[]).await;
    let sk1 = key();
    let mut c1 = first_authed(addr, ACCT, D1, &sk1).await;
    // 背书注册 D2 → 免费档 2/2 满席。
    let sk2 = key();
    let pub2 = sk2.verifying_key().to_bytes().to_vec();
    let sig2 = sk1.sign(&register_device_sig_payload(ACCT, D2, &pub2)).to_bytes().to_vec();
    c1.send(&ClientMsg::RegisterDevice {
        account: ACCT.into(),
        new_device: D2.into(),
        new_pubkey: pub2,
        sig_by_old: sig2,
    })
    .await;
    assert_eq!(c1.recv().await, ServerMsg::Registered { device: D2.into() });
    // 第三台:商业层拒 seat_limit,连接不断。
    let sk3 = key();
    let pub3 = sk3.verifying_key().to_bytes().to_vec();
    let sig3 = sk1.sign(&register_device_sig_payload(ACCT, D3, &pub3)).to_bytes().to_vec();
    let reg3 = ClientMsg::RegisterDevice {
        account: ACCT.into(),
        new_device: D3.into(),
        new_pubkey: pub3.clone(),
        sig_by_old: sig3,
    };
    c1.send(&reg3).await;
    expect_err(c1.recv().await, err_code::SEAT_LIMIT);
    // PairOpen 前置拒:同码,业务错不断连。
    c1.send(&ClientMsg::PairOpen).await;
    expect_err(c1.recv().await, err_code::SEAT_LIMIT);
    // 求租(绑定 D3/pub3)→ 回执 → 同目标注册放行 → 新设备真能 auth。
    let lease_sig = sk1.sign(&seat_lease_sig_payload(ACCT, D3, &pub3)).to_bytes().to_vec();
    c1.send(&ClientMsg::SeatLease {
        account: ACCT.into(),
        new_device: D3.into(),
        new_pubkey: pub3.clone(),
        sig_by_old: lease_sig,
    })
    .await;
    assert_eq!(c1.recv().await, ServerMsg::SeatLease { device: D3.into() });
    c1.send(&reg3).await;
    assert_eq!(c1.recv().await, ServerMsg::Registered { device: D3.into() });
    authed(addr, ACCT, D3, &sk3).await;
    // 消费即失:第四台仍拒(3/2 超编,租约不可复用不可叠加)。
    let sk4 = key();
    let pub4 = sk4.verifying_key().to_bytes().to_vec();
    let sig4 = sk1.sign(&register_device_sig_payload(ACCT, DX, &pub4)).to_bytes().to_vec();
    let reg4 = ClientMsg::RegisterDevice {
        account: ACCT.into(),
        new_device: DX.into(),
        new_pubkey: pub4,
        sig_by_old: sig4,
    };
    c1.send(&reg4).await;
    expect_err(c1.recv_skip_peer().await, err_code::SEAT_LIMIT);
    // 幂等先于配额:超编态下 D3 同钥重注册仍 Registered(重试不被配额卡死)。
    c1.send(&reg3).await;
    assert_eq!(c1.recv_skip_peer().await, ServerMsg::Registered { device: D3.into() });
    // admin 提额 4 席 → 第四台即时放行;4/4 又满,PairOpen 再拒(前置闸口径=当下)。
    let (code, body) = http(
        admin,
        "POST",
        &format!("/admin/entitlement?account={ACCT}&tier=personal&seat_quota=4&fastlane_bytes_per_month=1"),
        Some(TOKEN),
    )
    .await;
    assert_eq!(code, 200, "{body}");
    c1.send(&reg4).await;
    assert_eq!(c1.recv_skip_peer().await, ServerMsg::Registered { device: DX.into() });
    c1.send(&ClientMsg::PairOpen).await;
    expect_err(c1.recv_skip_peer().await, err_code::SEAT_LIMIT);
}

/// 租约的边界与校验:硬帽处求租拒 account_full(绝不越硬帽);错签名 auth_failed
/// 不断开;Fresh 连接发 SeatLease = 越权断开;account 与鉴权身份不符 = 断开。
#[tokio::test]
async fn seat_lease_validation_and_hard_cap() {
    let (addr, _admin) = start_with_admin_cfg(&[], |c| c.device_cap = 2).await;
    let sk1 = key();
    let mut c1 = first_authed(addr, ACCT, D1, &sk1).await;
    let sk2 = key();
    let pub2 = sk2.verifying_key().to_bytes().to_vec();
    let sig2 = sk1.sign(&register_device_sig_payload(ACCT, D2, &pub2)).to_bytes().to_vec();
    c1.send(&ClientMsg::RegisterDevice {
        account: ACCT.into(),
        new_device: D2.into(),
        new_pubkey: pub2,
        sig_by_old: sig2,
    })
    .await;
    assert_eq!(c1.recv().await, ServerMsg::Registered { device: D2.into() });
    // 触硬帽(2/2)求租:account_full,连接留着。
    let sk3 = key();
    let pub3 = sk3.verifying_key().to_bytes().to_vec();
    let good_sig = sk1.sign(&seat_lease_sig_payload(ACCT, D3, &pub3)).to_bytes().to_vec();
    c1.send(&ClientMsg::SeatLease {
        account: ACCT.into(),
        new_device: D3.into(),
        new_pubkey: pub3.clone(),
        sig_by_old: good_sig,
    })
    .await;
    expect_err(c1.recv().await, err_code::ACCOUNT_FULL);
    // 错签名(新钥自签,不是 sponsor 签):auth_failed,连接留着。
    let bad_sig = sk3.sign(&seat_lease_sig_payload(ACCT, D3, &pub3)).to_bytes().to_vec();
    c1.send(&ClientMsg::SeatLease {
        account: ACCT.into(),
        new_device: D3.into(),
        new_pubkey: pub3.clone(),
        sig_by_old: bad_sig,
    })
    .await;
    expect_err(c1.recv().await, err_code::AUTH_FAILED);
    // account 与鉴权身份不符:bad_request 断开(与 RegisterDevice 同纪律)。
    let mis_sig = sk1.sign(&seat_lease_sig_payload(ACCT2, D3, &pub3)).to_bytes().to_vec();
    c1.send(&ClientMsg::SeatLease {
        account: ACCT2.into(),
        new_device: D3.into(),
        new_pubkey: pub3.clone(),
        sig_by_old: mis_sig,
    })
    .await;
    expect_err(c1.recv().await, err_code::BAD_REQUEST);
    c1.expect_close().await;
    // Fresh(未鉴权)连接发 SeatLease:越权断开。
    let mut f = connect(addr).await;
    let orphan_sig = sk1.sign(&seat_lease_sig_payload(ACCT, D3, &pub3)).to_bytes().to_vec();
    f.send(&ClientMsg::SeatLease {
        account: ACCT.into(),
        new_device: D3.into(),
        new_pubkey: pub3,
        sig_by_old: orphan_sig,
    })
    .await;
    expect_err(f.recv().await, err_code::BAD_REQUEST);
    f.expect_close().await;
}

/// 席位闸配置不变量启动断言(codex 160 L6):device_cap=0 / 租约 TTL=0 拒启。
#[tokio::test]
async fn serve_rejects_zero_device_cap_and_zero_lease_ttl() {
    let dir = zhujian_syncd::test_temp::dir().join(format!("zhujian-syncd-it-cfg-guard-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("banlist.txt"), "# 空封禁表
").unwrap();
    let mut cfg = Config::new(dir.join("banlist.txt"), dir.join("registry.json"));
    cfg.device_cap = 0;
    let err = serve("127.0.0.1:0".parse().unwrap(), cfg.clone()).await.unwrap_err();
    assert_eq!(err.kind(), std::io::ErrorKind::InvalidInput);
    cfg.device_cap = 8;
    cfg.seat_lease_ttl = Duration::ZERO;
    let err = serve("127.0.0.1:0".parse().unwrap(), cfg.clone()).await.unwrap_err();
    assert_eq!(err.kind(), std::io::ErrorKind::InvalidInput);
    // 达量限速上界校验(169,§4 不变量①③):rate=0 拒;rate 太低致上界 > silence/3 拒。
    cfg.seat_lease_ttl = Duration::from_secs(3600);
    cfg.throttle_rate_bps = 0;
    let err = serve("127.0.0.1:0".parse().unwrap(), cfg.clone()).await.unwrap_err();
    assert_eq!(err.kind(), std::io::ErrorKind::InvalidInput);
    // silence=90s、device_cap=8:rate 须 ≥ 8·1MiB·3/90 ≈ 273KiB/s;给 100KiB/s 太低,拒。
    cfg.throttle_rate_bps = 100 * 1024;
    let err = serve("127.0.0.1:0".parse().unwrap(), cfg).await.unwrap_err();
    assert_eq!(err.kind(), std::io::ErrorKind::InvalidInput);
}

/// 367:两条新命令的**线上那条路**(conn.rs 那两条分派臂,单元测够不着)。
#[tokio::test]
async fn device_admin_and_roster_over_the_wire() {
    let addr = start(&[], |_| {}).await;
    let sk = key();
    let mut c = connect(addr).await;
    c.register_first_caps(ACCT, D1, &sk, vec![CAP_DEVICE_ROSTER_V1.into()]).await;
    assert_eq!(c.recv().await, ServerMsg::Authed);
    // 上线即收一枚名册 —— 这是**唯一的能力信号**(§5.4:不许用新的 ClientMsg 探测,
    // 老服务器收到不认识的信封会 bad_request 并断开 = 点开面板就打断一次同步会话)。
    match c.recv().await {
        ServerMsg::Roster { request, devices, .. } => {
            assert_eq!(request, None, "主动推送不带请求号");
            assert_eq!(devices, vec![RosterEntry { device: D1.into(), admin: true }]);
        }
        other => panic!("期待 Roster,得到 {other:?}"),
    }
    // RosterReq → 带请求号的应答(客户端靠它证明「这枚是我这次拉的」,一轮 H3)。
    c.send(&ClientMsg::RosterReq { n: 7 }).await;
    match c.recv().await {
        ServerMsg::Roster { request, .. } => assert_eq!(request, Some(7)),
        other => panic!("期待应答,得到 {other:?}"),
    }
    // 紧接着再拉 → 限频。⚠ 回的必须是**带号的 RosterNack**,不是无编号的 Err ——
    // 后者会被客户端认给正在等结果的 UI 命令(设计审二轮 H2 的成因)。
    c.send(&ClientMsg::RosterReq { n: 8 }).await;
    match c.recv().await {
        ServerMsg::RosterNack { n, code } => {
            assert_eq!(n, 8);
            assert_eq!(code, err_code::BUSY);
        }
        other => panic!("期待 RosterNack,得到 {other:?}"),
    }
    // DeviceAdmin 走通:账户只有这一台、且它是唯一管理设备 ⇒ 移除自己会让 admins
    // 变空 ⇒ bad_request(⑤ 不变量)。这一格同时证明签名与整条判定链真的接上了。
    let sig = sk
        .sign(&device_admin_sig_payload(&c.nonce, ACCT, D1, D1, DeviceAction::Remove))
        .to_bytes()
        .to_vec();
    c.send(&ClientMsg::DeviceAdmin {
        account: ACCT.into(),
        target: D1.into(),
        action: DeviceAction::Remove,
        sig,
    })
    .await;
    expect_err(c.recv().await, err_code::BAD_REQUEST);
    // 坏签名 → auth_failed 且**不断连**(业务判定一律回错不断)。
    c.send(&ClientMsg::DeviceAdmin {
        account: ACCT.into(),
        target: D1.into(),
        action: DeviceAction::GrantAdmin,
        sig: vec![0u8; 64],
    })
    .await;
    expect_err(c.recv().await, err_code::AUTH_FAILED);
    c.send(&ClientMsg::Ping).await;
    assert_eq!(c.recv().await, ServerMsg::Pong, "业务判定不许断连");
}

/// 未声明 cap 的连接:一枚名册都收不到,发新命令 = `bad_request` **且不断开**
/// (§5.6-5「不静默吞」——静默吞会让客户端干等到超时)。
#[tokio::test]
async fn roster_commands_require_the_capability() {
    let addr = start(&[], |_| {}).await;
    let sk = key();
    let mut c = first_authed(addr, ACCT, D1, &sk).await; // 不声明任何 cap
    c.send(&ClientMsg::RosterReq { n: 1 }).await;
    expect_err(c.recv().await, err_code::BAD_REQUEST);
    c.send(&ClientMsg::DeviceAdmin {
        account: ACCT.into(),
        target: D1.into(),
        action: DeviceAction::Remove,
        sig: vec![0u8; 64],
    })
    .await;
    expect_err(c.recv().await, err_code::BAD_REQUEST);
    c.send(&ClientMsg::Ping).await;
    assert_eq!(c.recv().await, ServerMsg::Pong, "不许断连");
}

/// 367:名册容量硬闸的**配置侧**(identity-plan §5.13)——`device_cap` 超过
/// `MAX_ROSTER_DEVICES` 即拒启,否则会出现「注册得进去、名册发不出来」的账户。
///
/// ⚠ **这一格上有两把尺**(first-draft-checklist 第 13 条):`device_cap=33` 同时会被
/// 既有的达量限速上界拒(rate 须 ≥ 33·1MiB·3/90 ≈ 1.1MiB/s,默认 1MiB/s 不够)。
/// 故断言必须**点名是哪道闸拒的**,否则删掉新闸这只测照样绿。
#[tokio::test]
async fn serve_rejects_device_cap_over_roster_max() {
    let dir = zhujian_syncd::test_temp::dir()
        .join(format!("zhujian-syncd-it-roster-cap-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("banlist.txt"), "# 空封禁表\n").unwrap();
    let mut cfg = Config::new(dir.join("banlist.txt"), dir.join("registry.json"));
    // 把限速那把尺让开(给足速率),让红只可能来自新闸。
    cfg.throttle_rate_bps = 8 * 1024 * 1024;
    cfg.device_cap = sync_proto::MAX_ROSTER_DEVICES + 1;
    let err = serve("127.0.0.1:0".parse().unwrap(), cfg.clone()).await.unwrap_err();
    assert_eq!(err.kind(), std::io::ErrorKind::InvalidInput);
    assert!(
        err.to_string().contains("MAX_ROSTER_DEVICES"),
        "拒它的必须是名册容量闸,不是别的尺:{err}"
    );
    // 一红一绿对照:恰好到顶要能起来(否则「拒启」可能只是因为别的东西)。
    cfg.device_cap = sync_proto::MAX_ROSTER_DEVICES;
    serve("127.0.0.1:0".parse().unwrap(), cfg).await.expect("恰好到顶必须起得来");
}

/// 越额发送被达量限速(端到端真 WS):quota=0 + 低速率,连发多帧——首帧 burst 直放、
/// 其后按速率排队,总耗时体现限速;且**全部照常投递(Ack)**——限速是「慢但走得完」
/// 不是丢帧(§4 不变量④;169,工序 3)。
#[tokio::test]
async fn over_quota_sends_are_rate_limited_but_delivered() {
    // device_cap=2 + rate=100KiB/s:上界 2·1MiB·3/90 ≈ 68KiB/s < 100KiB/s,过校验。
    // 免费档 fastlane 注小值 1000B:fresh 账户 grant floor 即 1000,一切帧越额(不需 admin)。
    let addr = start(&[], |c| {
        c.device_cap = 2;
        c.throttle_rate_bps = 100 * 1024;
        c.free_fastlane_bytes_per_month = 1000;
    })
    .await;
    let sk = key();
    let mut c = first_authed(addr, ACCT, D1, &sk).await;

    // 连发 6 帧 20KB(broadcast 到 "*",单设备账户=0 收件人,mail lane 恒 Ack)。
    let k = 6;
    let blob = vec![0u8; 20 * 1024];
    let started = std::time::Instant::now();
    for n in 0..k {
        c.send(&ClientMsg::Send { n, to: BROADCAST.into(), lane: Lane::Mail, blob: blob.clone() }).await;
    }
    // 收 6 个 Ack(限速下逐个到达;跳过 Peer 噪音)+ **恰一条 account_throttled**
    // (工序4:无 caps 旧客户端首次跨线的 ENTER 实时推送——旧客户端可见性端到端锚)。
    let mut acked = 0u64;
    let mut throttled = 0u32;
    while acked < k {
        match c.recv_skip_peer().await {
            ServerMsg::Ack { n } => {
                assert_eq!(n, acked, "Ack 应按发送序");
                acked += 1;
            }
            ServerMsg::Err { code, .. } if code == err_code::ACCOUNT_THROTTLED => {
                throttled += 1;
            }
            other => panic!("期待 Ack / account_throttled,得到 {other:?}"),
        }
    }
    let elapsed = started.elapsed();
    assert_eq!(acked, k, "全部帧照常投递(限速不丢帧)");
    assert_eq!(throttled, 1, "无 caps 旧客户端首次跨线恰收一条 account_throttled(工序4 ENTER 推送)");
    // 首帧 burst + 其后 5 帧各 ~20KB/100KiB/s≈0.195s → 总 ~0.98s。宽松断言 ≥0.5s
    // (只有限速能解释这个耗时;未限速时 6 帧本地 WS <0.1s)。
    assert!(
        elapsed >= Duration::from_millis(500),
        "越额连发应被限速拖慢(实测 {elapsed:?},期望 ≥500ms)"
    );
}

/// 额度内 + 控制帧不限速(端到端):默认免费档 quota(300MiB)下连发小帧秒回,
/// Ping 也秒回——限速机制在线但对现网正常量无感(§4「现网无感」)。
#[tokio::test]
async fn under_quota_and_control_frames_not_throttled() {
    let (addr, _admin) = start_with_admin(&[]).await;
    let sk = key();
    let mut c = first_authed(addr, ACCT, D1, &sk).await;
    let started = std::time::Instant::now();
    // 10 个小帧(远不及免费档 300MiB)+ Ping:全秒回。
    for n in 0..10u64 {
        c.send(&ClientMsg::Send { n, to: BROADCAST.into(), lane: Lane::Mail, blob: vec![0u8; 256] }).await;
        match c.recv_skip_peer().await {
            ServerMsg::Ack { n: got } => assert_eq!(got, n),
            other => panic!("期待 Ack,得到 {other:?}"),
        }
    }
    c.send(&ClientMsg::Ping).await;
    assert_eq!(c.recv_skip_peer().await, ServerMsg::Pong);
    assert!(started.elapsed() < Duration::from_millis(500), "额度内不该被限速");
}

// ---- 工序 4:协议能力协商 + AccountStatusV1(billing-plan §6) ----

/// 声明 account_status_v1 的客户端上线后 Authed 之后立刻收 AccountStatusV1(免费档默认:
/// Open / free / seat 1/2 / used 0 / 无受限)。四组跨版本测「能力开启后新状态向量」。
#[tokio::test]
async fn caps_status_v1_on_attach() {
    let (addr, _admin) = start_with_admin(&[]).await;
    let sk = key();
    let mut c = first_authed_caps(addr, ACCT, D1, &sk).await;
    match c.recv().await {
        ServerMsg::AccountStatusV1 {
            effective_tier,
            configured_tier,
            seat_count,
            seat_quota,
            fastlane_used,
            restriction_reasons,
            data_plane,
            effective_rate_bps,
            ..
        } => {
            assert_eq!(effective_tier, "free");
            assert_eq!(configured_tier, None, "从未显式设置");
            assert_eq!(seat_count, 1);
            assert_eq!(seat_quota, 2, "默认免费档 2 席(测试用默认,非推广 4)");
            assert_eq!(fastlane_used, 0);
            assert!(restriction_reasons.is_empty());
            assert!(matches!(data_plane, DataPlane::Open));
            assert_eq!(effective_rate_bps, 0);
        }
        other => panic!("期待 AccountStatusV1,得到 {other:?}"),
    }
}

/// cap 客户端在线时 admin 改 entitlement → 收到推送的 AccountStatusV1(新档位、更高
/// revision)。四组跨版本测「新状态向量」的 push 路 + Required-1 revision 单调。
#[tokio::test]
async fn caps_status_v1_admin_push_bumps_revision() {
    let (addr, admin) = start_with_admin(&[]).await;
    let sk = key();
    let mut c = first_authed_caps(addr, ACCT, D1, &sk).await;
    let rev0 = match c.recv().await {
        ServerMsg::AccountStatusV1 { status_revision, effective_tier, .. } => {
            assert_eq!(effective_tier, "free");
            status_revision
        }
        other => panic!("期待 AccountStatusV1,得到 {other:?}"),
    };
    let (code, body) = http(
        admin,
        "POST",
        &format!(
            "/admin/entitlement?account={ACCT}&tier=personal&seat_quota=4&fastlane_bytes_per_month=2000000000"
        ),
        Some(TOKEN),
    )
    .await;
    assert_eq!(code, 200, "{body}");
    match c.recv_skip_peer().await {
        ServerMsg::AccountStatusV1 {
            status_revision,
            effective_tier,
            configured_tier,
            seat_quota,
            ..
        } => {
            assert!(status_revision > rev0, "revision 单调递增(Required-1)");
            assert_eq!(effective_tier, "personal");
            assert_eq!(configured_tier, Some("personal".to_string()));
            assert_eq!(seat_quota, 4);
        }
        other => panic!("期待推送的 AccountStatusV1,得到 {other:?}"),
    }
}

/// 答名册时顺带一枚账户状态:长连接上「本月用了多少」靠它跟上(别的推送时机都没发生)。
/// 只跟着**真答了**的那一枚走 —— 被限频的那次不带,没声明能力的那条连接也不带。
#[tokio::test]
async fn roster_reply_brings_a_fresh_account_status() {
    let addr = start(&[], |_| {}).await;
    let sk = key();
    let mut c = connect(addr).await;
    let both = vec![CAP_DEVICE_ROSTER_V1.into(), CAP_ACCOUNT_STATUS_V1.into()];
    c.register_first_caps(ACCT, D1, &sk, both).await;
    assert_eq!(c.recv().await, ServerMsg::Authed);
    let first = match c.recv().await {
        ServerMsg::AccountStatusV1 { status_revision, fastlane_used, .. } => {
            assert_eq!(fastlane_used, 0);
            status_revision
        }
        other => panic!("期待 AccountStatusV1,得到 {other:?}"),
    };
    assert!(matches!(c.recv().await, ServerMsg::Roster { request: None, .. }));

    // 用掉一些:没越额 ⇒ 服务器一声不吭,这条连接手上还是登录时那个 0。
    c.send(&ClientMsg::Send { n: 0, to: BROADCAST.into(), lane: Lane::Mail, blob: vec![0u8; 20 * 1024] })
        .await;
    assert_eq!(c.recv().await, ServerMsg::Ack { n: 0 });

    c.send(&ClientMsg::RosterReq { n: 1 }).await;
    assert!(matches!(c.recv().await, ServerMsg::Roster { request: Some(1), .. }));
    match c.recv().await {
        ServerMsg::AccountStatusV1 { status_revision, fastlane_used, .. } => {
            assert!(status_revision > first, "新的那枚号要更大,客户端按它取舍");
            assert!(fastlane_used >= 20 * 1024, "该看得到刚用掉的:{fastlane_used}");
        }
        other => panic!("期待顺带的 AccountStatusV1,得到 {other:?}"),
    }
    // 撞限频:只有一枚 Nack。
    c.send(&ClientMsg::RosterReq { n: 2 }).await;
    assert!(matches!(c.recv().await, ServerMsg::RosterNack { n: 2, .. }));
    c.send(&ClientMsg::Ping).await;
    assert_eq!(c.recv().await, ServerMsg::Pong);

    // 只懂名册的旧客户端:状态帧对它是不认识的信封,收到就断线 ⇒ 一枚都不许有。
    let mut old = connect(addr).await;
    old.auth_caps(ACCT, D1, &sk, vec![CAP_DEVICE_ROSTER_V1.into()]).await;
    assert_eq!(old.recv().await, ServerMsg::Authed);
    assert!(matches!(old.recv().await, ServerMsg::Roster { request: None, .. }));
    old.send(&ClientMsg::RosterReq { n: 1 }).await;
    assert!(matches!(old.recv().await, ServerMsg::Roster { request: Some(1), .. }));
    old.send(&ClientMsg::Ping).await;
    assert_eq!(old.recv().await, ServerMsg::Pong);
}

/// ENTER 实时推送(cap 端到端):cap 客户端在线越额 → 收到推送的 RateLimited
/// AccountStatusV1(FastlaneExhausted;§4 计数=wire 字节,首帧即越小额度)。
#[tokio::test]
async fn caps_status_v1_enter_push_rate_limited() {
    let addr = start(&[], |c| {
        c.device_cap = 2;
        c.throttle_rate_bps = 100 * 1024;
        c.free_fastlane_bytes_per_month = 1000; // fresh grant floor=1000,一帧即越额
    })
    .await;
    let sk = key();
    let mut c = first_authed_caps(addr, ACCT, D1, &sk).await;
    assert!(matches!(
        c.recv().await,
        ServerMsg::AccountStatusV1 { data_plane: DataPlane::Open, .. }
    ));
    c.send(&ClientMsg::Send { n: 0, to: BROADCAST.into(), lane: Lane::Mail, blob: vec![0u8; 20 * 1024] })
        .await;
    // 越线帧触发 ENTER 推送(RateLimited)+ 该帧的 Ack(限速下);顺序=先 push 后 Ack。
    let mut saw_rate_limited = false;
    for _ in 0..4 {
        match c.recv_skip_peer().await {
            ServerMsg::AccountStatusV1 {
                data_plane: DataPlane::RateLimited,
                restriction_reasons,
                effective_rate_bps,
                ..
            } => {
                assert_eq!(restriction_reasons, vec![Restriction::FastlaneExhausted]);
                assert!(effective_rate_bps > 0);
                saw_rate_limited = true;
                break;
            }
            ServerMsg::Ack { .. } | ServerMsg::AccountStatusV1 { .. } => continue,
            other => panic!("期待 RateLimited AccountStatusV1 / Ack,得到 {other:?}"),
        }
    }
    assert!(saw_rate_limited, "cap 客户端越额应收到推送的 RateLimited 状态");
}

// ---- 洪泛闸(2026-07-31 防御评审:未鉴权截止 / 全局连接闸 / 创号闸)----

/// Fresh 态绝对截止:**连发**协议 Ping(每 100ms 一枚)也救不了——若实现被任何
/// 活动续命,连接永不关、循环打满 5s 即败;关得早于截止同样败(codex M5:单发
/// 一枚钉不死「绝对钟」语义)。
#[tokio::test]
async fn fresh_handshake_deadline_closes_idle_conn() {
    let addr = start(&[], |c| c.handshake_timeout = Duration::from_millis(400)).await;
    let mut c = connect(addr).await;
    let t0 = std::time::Instant::now();
    let closed_at = loop {
        if t0.elapsed() > Duration::from_secs(5) {
            panic!("持续 ping 下连接迟迟不关——绝对钟被活动续命了");
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
        // 发送失败或读到关闭都算「已关」;Pong/其它帧继续泵。
        if c.ws.send(WsMsg::Binary(sync_proto::encode(&ClientMsg::Ping).into())).await.is_err() {
            break t0.elapsed();
        }
        match timeout(Duration::from_millis(50), c.ws.next()).await {
            Ok(None) | Ok(Some(Err(_))) => break t0.elapsed(),
            Ok(Some(Ok(WsMsg::Close(_)))) => break t0.elapsed(),
            _ => {}
        }
    };
    assert!(closed_at >= Duration::from_millis(300), "关得太早:{closed_at:?}");
}

/// 截止只管未鉴权:窗内完成注册的连接、入槽的 joiner(放宽到槽 TTL)都不受影响。
#[tokio::test]
async fn handshake_deadline_spares_authed_and_pair_joined() {
    let addr = start(&[], |c| c.handshake_timeout = Duration::from_millis(400)).await;
    let sk = key();
    let mut a = first_authed(addr, ACCT, D1, &sk).await;
    a.send(&ClientMsg::PairOpen).await;
    let slot = match a.recv_skip_peer().await {
        ServerMsg::PairSlot { slot } => slot,
        other => panic!("期待 PairSlot,得到 {other:?}"),
    };
    let mut j = connect(addr).await;
    j.send(&ClientMsg::PairJoin { slot }).await;
    // 越过 Fresh 截止窗:Authed 与 PairJoined 都还活着(Ping/Pong 为证;
    // joiner 侧容忍配对事件噪音)。
    tokio::time::sleep(Duration::from_millis(700)).await;
    for (label, c) in [("owner", &mut a), ("joiner", &mut j)] {
        c.send(&ClientMsg::Ping).await;
        let mut got = false;
        for _ in 0..4 {
            match c.recv().await {
                ServerMsg::Pong => {
                    got = true;
                    break;
                }
                // 容忍配对/在线状态事件噪音(join 时点不定)。
                ServerMsg::PairPeer { .. } | ServerMsg::Peer { .. } => continue,
                other => panic!("{label} 期待 Pong,得到 {other:?}"),
            }
        }
        assert!(got, "{label} 没等到 Pong");
    }
}

/// 新来一条 `/ws`,是不是在握手那一层就被 503 挡了。
async fn refused(addr: SocketAddr) -> bool {
    match tokio_tungstenite::connect_async(format!("ws://{addr}/ws")).await {
        Ok(_) => false,
        Err(tokio_tungstenite::tungstenite::Error::Http(r)) => {
            assert_eq!(r.status(), 503);
            true
        }
        Err(e) => panic!("期待 503,得到 {e:?}"),
    }
}

/// 全局连接闸:超限的 upgrade 直接拒(503),腾位后放行。
#[tokio::test]
async fn conn_cap_rejects_then_recovers() {
    let addr = start(&[], |c| {
        c.max_conns = 2;
        c.max_preauth_conns = 2;
    })
    .await;
    let _c1 = connect(addr).await;
    let c2 = connect(addr).await;
    assert!(refused(addr).await, "第三条连接应被拒");
    // 腾一位:permit 随连接任务收尾归还(服务端察觉断连有微小滞后,轮询等)。
    drop(c2);
    for _ in 0..40 {
        tokio::time::sleep(Duration::from_millis(50)).await;
        if tokio_tungstenite::connect_async(format!("ws://{addr}/ws")).await.is_ok() {
            return;
        }
    }
    panic!("腾位后仍连不上");
}

/// 没登录的只占得了小池(#143):陌生连接把那格占满时,登录着的照常收发;谁登录成功谁就让出一格;
/// 等着配对的那台没登录,一直占着。拒过一次,`/healthz` 就改口 `full`(状态码仍是 200)。
#[tokio::test]
async fn strangers_cannot_take_the_members_seats() {
    let addr = start(&[], |c| {
        c.max_conns = 8;
        c.max_preauth_conns = 1;
    })
    .await;
    let sk = key();
    let mut member = first_authed(addr, ACCT, D1, &sk).await;
    assert_eq!(http(addr, "GET", "/healthz", None).await, (200, "ok".into()));

    let mut stranger = connect(addr).await;
    assert!(refused(addr).await, "小池只有一格,第二个陌生人进不来");
    assert_eq!(http(addr, "GET", "/healthz", None).await, (200, "full".into()));
    member.send(&ClientMsg::Ping).await;
    assert_eq!(member.recv().await, ServerMsg::Pong, "登录着的不受影响");

    // 陌生人登录了(另一个新账户)⇒ 那一格空出来,轮到要配对的那台。
    stranger.register_first(ACCT2, D2, &key()).await;
    assert_eq!(stranger.recv().await, ServerMsg::Authed);
    member.send(&ClientMsg::PairOpen).await;
    let ServerMsg::PairSlot { slot } = member.recv_skip_peer().await else { panic!("该给槽号") };
    let mut joiner = connect(addr).await;
    joiner.send(&ClientMsg::PairJoin { slot }).await;
    assert_eq!(member.recv().await, ServerMsg::PairPeer { event: PairEvent::Joined });
    assert!(refused(addr).await, "等着配对的那台还没登录,占着那一格");
}

// ---- 注销账户(#140) ----

/// 走一趟 `/account/delete`:收 challenge → 发请求 → 收回执 → 对端关连接。`host` 是写进签名里的那个
/// (`Host` 头恒由库按地址填)。
async fn delete_account(
    addr: SocketAddr,
    account: &str,
    device: &str,
    sk: &SigningKey,
    host: &str,
) -> DeleteAccountReply {
    let url = format!("ws://{addr}{}", sync_proto::DELETE_ACCOUNT_PATH);
    let (mut ws, _) = tokio_tungstenite::connect_async(url).await.expect("连接失败");
    let Some(ServerMsg::Challenge { nonce }) = raw_recv(&mut ws).await else {
        panic!("首条不是 challenge")
    };
    let sig = sk.sign(&delete_account_sig_payload(&nonce, account, device, host)).to_bytes().to_vec();
    let req = DeleteAccount { account: account.into(), device: device.into(), sig };
    ws.send(WsMsg::Binary(sync_proto::encode(&req).into())).await.unwrap();
    let Some(Ok(WsMsg::Binary(b))) = ws.next().await else { panic!("没等到回执") };
    let reply = sync_proto::decode(&b).expect("回执解不开");
    assert!(raw_recv(&mut ws).await.is_none(), "回执之后就该关");
    reply
}

fn delete_refused(r: DeleteAccountReply, code: &str) {
    match r {
        DeleteAccountReply::Err { code: c, .. } => assert_eq!(c, code),
        other => panic!("期待拒 {code},得到 {other:?}"),
    }
}

/// 端到端:谁不能删、删了以后两台都掉线、同一个号开不回来、管理口从 200 变 410、再来一次当办成。
#[tokio::test]
async fn delete_account_end_to_end() {
    let (addr, admin) = start_with_admin(&[]).await;
    let host = addr.to_string();
    let (sk1, sk2) = (key(), key());
    let mut c1 = first_authed(addr, ACCT, D1, &sk1).await;
    let pub2 = sk2.verifying_key().to_bytes().to_vec();
    let sig = sk1.sign(&register_device_sig_payload(ACCT, D2, &pub2)).to_bytes().to_vec();
    c1.send(&ClientMsg::RegisterDevice {
        account: ACCT.into(),
        new_device: D2.into(),
        new_pubkey: pub2,
        sig_by_old: sig,
    })
    .await;
    assert_eq!(c1.recv().await, ServerMsg::Registered { device: D2.into() });
    let mut c2 = authed(addr, ACCT, D2, &sk2).await;
    let entitlement = format!("/admin/entitlement?account={ACCT}");
    let status = |path: String| async move { http(admin, "GET", &path, Some(TOKEN)).await.0 };
    assert_eq!(status(entitlement.clone()).await, 200);

    // 不是管理设备 / 拿别人的钥 / 没注册过的设备 / 没这个账户 / 签给另一台服务器的:都不动。
    delete_refused(delete_account(addr, ACCT, D2, &sk2, &host).await, err_code::BAD_REQUEST);
    delete_refused(delete_account(addr, ACCT, D1, &sk2, &host).await, err_code::AUTH_FAILED);
    delete_refused(delete_account(addr, ACCT, D3, &key(), &host).await, err_code::AUTH_FAILED);
    delete_refused(delete_account(addr, ACCT2, D1, &sk1, &host).await, err_code::AUTH_FAILED);
    delete_refused(
        delete_account(addr, ACCT, D1, &sk1, "sync.example.com").await,
        err_code::AUTH_FAILED,
    );
    delete_refused(delete_account(addr, "nope", D1, &sk1, &host).await, err_code::BAD_REQUEST);
    c1.send(&ClientMsg::Ping).await;
    assert_eq!(c1.recv_skip_peer().await, ServerMsg::Pong, "拒了那么多次,谁也没掉线");

    assert_eq!(delete_account(addr, ACCT, D1, &sk1, &host).await, DeleteAccountReply::Deleted);

    c1.expect_close().await;
    c2.expect_close().await;
    let mut back = connect(addr).await;
    back.auth(ACCT, D2, &sk2).await;
    expect_err(back.recv().await, err_code::AUTH_FAILED);
    // 懂这一枚的客户端听到的是「注销了」;没这个账户的不算,照旧那一句。
    let status_cap = || vec![CAP_ACCOUNT_STATUS_V1.to_string()];
    let mut back = connect(addr).await;
    back.auth_caps(ACCT, D2, &sk2, status_cap()).await;
    expect_err(back.recv().await, err_code::ACCOUNT_GONE);
    back.expect_close().await;
    let mut stranger = connect(addr).await;
    stranger.auth_caps(ACCT2, D2, &sk2, status_cap()).await;
    expect_err(stranger.recv().await, err_code::AUTH_FAILED);
    let mut again = connect(addr).await;
    again.register_first(ACCT, D1, &sk1).await;
    expect_err(again.recv().await, err_code::AUTH_FAILED);
    // 管理口分得清「注销了」与「没这个号」。
    assert_eq!(status(entitlement).await, 410);
    assert_eq!(status(format!("/admin/entitlement?account={ACCT2}")).await, 404);
    // 回执丢了再来一次。
    assert_eq!(delete_account(addr, ACCT, D1, &sk1, &host).await, DeleteAccountReply::Gone);
}

/// 注销那条路上的连接也算没登录,占同一格小池。
#[tokio::test]
async fn deleting_takes_a_strangers_seat() {
    let addr = start(&[], |c| c.max_preauth_conns = 1).await;
    let url = format!("ws://{addr}{}", sync_proto::DELETE_ACCOUNT_PATH);
    let (_leaving, _) = tokio_tungstenite::connect_async(url).await.expect("连接失败");
    assert!(refused(addr).await);
}

/// 签名绑着那一条连接的 challenge:换一条连接重放就不认;连上不说话的到点就断。
#[tokio::test]
async fn delete_account_rejects_replay_and_hangs_up_on_silence() {
    let addr = start(&[], |c| c.handshake_timeout = Duration::from_millis(400)).await;
    let sk = key();
    let _c1 = first_authed(addr, ACCT, D1, &sk).await;
    let url = format!("ws://{addr}{}", sync_proto::DELETE_ACCOUNT_PATH);
    let (mut old, _) = tokio_tungstenite::connect_async(url.clone()).await.unwrap();
    let Some(ServerMsg::Challenge { nonce }) = raw_recv(&mut old).await else { panic!() };
    let payload = delete_account_sig_payload(&nonce, ACCT, D1, &addr.to_string());
    let sig = sk.sign(&payload).to_bytes().to_vec();
    // 那条连接什么也不发 ⇒ 到点断开。
    let t0 = std::time::Instant::now();
    assert!(raw_recv(&mut old).await.is_none());
    assert!(t0.elapsed() < Duration::from_secs(4), "该在握手截止那一刻断");
    // 拿给它签的那枚去新连接上用。
    let (mut fresh, _) = tokio_tungstenite::connect_async(url).await.unwrap();
    let Some(ServerMsg::Challenge { .. }) = raw_recv(&mut fresh).await else { panic!() };
    let req = DeleteAccount { account: ACCT.into(), device: D1.into(), sig };
    fresh.send(WsMsg::Binary(sync_proto::encode(&req).into())).await.unwrap();
    let Some(Ok(WsMsg::Binary(b))) = fresh.next().await else { panic!("没等到回执") };
    delete_refused(sync_proto::decode(&b).unwrap(), err_code::AUTH_FAILED);
    let _still = authed(addr, ACCT, D1, &sk).await;
}

/// 创号令牌桶:桶空拒新账户(busy 断开);幂等重试不花令牌、老账户挑战应答不受影响。
#[tokio::test]
async fn signup_bucket_limits_fresh_accounts() {
    let addr = start(&[], |c| {
        c.signup_burst = 2;
        c.signup_refill = Duration::from_secs(3600);
    })
    .await;
    let (k1, k2, k3) = (key(), key(), key());
    let _a = first_authed(addr, ACCT, D1, &k1).await;
    let _b = first_authed(addr, ACCT2, D2, &k2).await;
    // 第三个新账户:桶空 → busy、断开。
    let mut c = connect(addr).await;
    c.register_first(EVIL, D3, &k3).await;
    expect_err(c.recv().await, err_code::BUSY);
    c.expect_close().await;
    // 幂等重试(同账户同设备同钥)不花令牌、照常放行。
    let mut r = connect(addr).await;
    r.register_first(ACCT, D1, &k1).await;
    assert_eq!(r.recv().await, ServerMsg::Authed);
    // 老账户挑战应答照常(创号闸不碰 Auth 面)。
    let _ = authed(addr, ACCT2, D2, &k2).await;
}

/// 账户目录硬上界:到顶拒新创号;存量账户鉴权照常。
#[tokio::test]
async fn account_directory_cap_blocks_new_accounts() {
    let addr = start(&[], |c| c.max_accounts = 1).await;
    let k1 = key();
    let _a = first_authed(addr, ACCT, D1, &k1).await;
    let mut c = connect(addr).await;
    c.register_first(ACCT2, D2, &key()).await;
    expect_err(c.recv().await, err_code::BUSY);
    c.expect_close().await;
    let _ = authed(addr, ACCT, D1, &k1).await;
}

/// 槽死即踢 joiner(codex H1):owner 主动关槽后,未鉴权 joiner 连接立即被服务端
/// 关闭——不许它靠 ping 保活撑满「槽 TTL+余量」的长截止(僵尸连接占满连接闸)。
#[tokio::test]
async fn joiner_conn_closes_when_slot_dies() {
    let addr = start(&[], |_| {}).await;
    let sk = key();
    let mut a = first_authed(addr, ACCT, D1, &sk).await;
    a.send(&ClientMsg::PairOpen).await;
    let slot = match a.recv_skip_peer().await {
        ServerMsg::PairSlot { slot } => slot,
        other => panic!("期待 PairSlot,得到 {other:?}"),
    };
    let mut j = connect(addr).await;
    j.send(&ClientMsg::PairJoin { slot }).await;
    // owner 收到 Joined 再关槽(保证 join 已完成)。别的都当场 panic,故这里**不是循环**
    // ——`recv_skip_peer` 自己已经把要跳过的那类消息滤掉了(原先包了一层 `loop`,读起来像
    // 「等到 Joined 为止」,实际第一条不是 Joined 就炸;clippy 的 `never_loop` 是 deny 级,
    // 它会把整个 server 的 clippy 顶成 error,387 顺手拆掉,行为一字未变)。
    match a.recv_skip_peer().await {
        ServerMsg::PairPeer { event: PairEvent::Joined } => {}
        other => panic!("期待 Joined,得到 {other:?}"),
    }
    a.send(&ClientMsg::PairClose { slot }).await;
    // joiner 连接应当场被关(kick),而不是等 10 分钟截止。
    j.expect_close().await;
}

/// 洪泛闸配置零值 fail-fast 拒启(codex M5:四道校验此前无测)。
#[tokio::test]
async fn flood_gate_zero_configs_rejected() {
    for tweak in [
        (|c: &mut Config| c.max_conns = 0) as fn(&mut Config),
        |c| c.max_preauth_conns = 0,
        |c| (c.max_conns, c.max_preauth_conns) = (1, 2),
        |c| c.handshake_timeout = Duration::ZERO,
        |c| c.signup_burst = 0,
        |c| c.signup_refill = Duration::ZERO,
        |c| c.max_accounts = 0,
    ] {
        let dir = zhujian_syncd::test_temp::dir().join(format!(
            "zhujian-syncd-zerocfg-{}-{}",
            std::process::id(),
            rand::random::<u32>()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("banlist.txt"), "# 空
").unwrap();
        let mut cfg = Config::new(dir.join("banlist.txt"), dir.join("registry.json"));
        tweak(&mut cfg);
        assert!(
            serve("127.0.0.1:0".parse().unwrap(), cfg).await.is_err(),
            "零值配置应拒启"
        );
    }
    // 组合内存包络超限同样拒启(codex 三轮 H1:硬闸在启动即闭合,不静默上线等 OOM)。
    let dir = zhujian_syncd::test_temp::dir().join(format!(
        "zhujian-syncd-envelope-{}-{}",
        std::process::id(),
        rand::random::<u32>()
    ));
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("banlist.txt"), "# 空
").unwrap();
    let mut cfg = Config::new(dir.join("banlist.txt"), dir.join("registry.json"));
    cfg.max_conns = 10_000;
    assert!(
        serve("127.0.0.1:0".parse().unwrap(), cfg.clone()).await.is_err(),
        "max_conns=10000 早已顶穿 448MiB 包络,应拒启"
    );
    // 溢出面(codex 四轮 M1):usize::MAX 级参数在 release 下若用裸乘会回绕成小值
    // 混过校验——checked 算术必须把它们同样拒在门外。
    for tweak in [
        (|c: &mut Config| c.max_conns = usize::MAX) as fn(&mut Config),
        |c| c.mailbox_max_frames = usize::MAX,
        |c| c.budget_global_bytes = usize::MAX,
        // 不溢出、只是太大的也拒:没登录的多放一倍、单条连接的队列槽位翻倍。
        |c| c.max_preauth_conns = 128,
        |c| c.mailbox_max_frames *= 2,
    ] {
        let mut cfg = cfg.clone();
        cfg.max_conns = 256;
        tweak(&mut cfg);
        assert!(
            serve("127.0.0.1:0".parse().unwrap(), cfg).await.is_err(),
            "usize::MAX 级配置应拒启(溢出=荒谬配置)"
        );
    }
}
