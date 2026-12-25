//! 真起二进制才验得出的几件事:命令行参数真接到了账户席位与日志目录上;一条连接、一枚帧真占多少内存(只在 Linux 上量)。

use std::io::{BufRead, BufReader, Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};

/// 管理口的 token(至少 32 个字符才让起)。
const TOKEN: &str = "0123456789abcdef0123456789abcdef";

/// 跑着的一个实例;测试 panic 也不留孤儿进程。
struct Running {
    child: Child,
    #[cfg_attr(not(target_os = "linux"), allow(dead_code))]
    ws: SocketAddr,
    admin: SocketAddr,
}

impl Drop for Running {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

/// 新建一个 data-dir:空封禁表 + 预造好的登记表(账户 → 设备 → 公钥 hex)。
fn data_dir(name: &str, accounts: &serde_json::Value) -> PathBuf {
    let dir = zhujian_syncd::test_temp::dir().join(format!("{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("banlist.txt"), "#\n").unwrap();
    std::fs::write(dir.join("admin-token"), TOKEN).unwrap();
    let registry = serde_json::json!({ "accounts": accounts });
    std::fs::write(dir.join("registry.json"), registry.to_string()).unwrap();
    dir
}

/// `ZJ_SYNCD_BIN` 可换成别的一只(如线上那种 musl 静态包)。
fn command(dir: &Path, extra: &[&str]) -> Command {
    let bin = std::env::var("ZJ_SYNCD_BIN")
        .unwrap_or_else(|_| env!("CARGO_BIN_EXE_zhujian-syncd").into());
    let mut c = Command::new(bin);
    c.args(["--listen", "127.0.0.1:0", "--admin-listen", "127.0.0.1:0"])
        .arg("--admin-token-file")
        .arg(dir.join("admin-token"))
        .arg("--data-dir")
        .arg(dir)
        .args(extra)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped());
    c
}

/// 起来、从日志里读出两个口;之后日志由后台线程接着读掉(管道写满会把它卡住)。
fn start(dir: &Path, extra: &[&str]) -> Running {
    let mut child = command(dir, extra).spawn().expect("起 zhujian-syncd 失败");
    let mut lines = BufReader::new(child.stderr.take().unwrap()).lines();
    let (mut ws, mut admin, mut seen) = (None, None, String::new());
    while ws.is_none() || admin.is_none() {
        let line = lines.next().unwrap_or_else(|| panic!("没起来:\n{seen}")).unwrap();
        let port = |prefix: &str| -> Option<SocketAddr> {
            line.split_once(prefix)?.1.split('/').next()?.parse().ok()
        };
        ws = ws.or(port("监听 ws://"));
        admin = admin.or(port("监听 http://"));
        seen += &(line + "\n");
    }
    std::thread::spawn(move || lines.for_each(drop));
    Running { child, ws: ws.unwrap(), admin: admin.unwrap() }
}

/// 开卖前就有的账户多给几台:两枚参数一路接到管理口报的席位上;只给一枚、给坏值都拒启。
#[test]
fn early_account_flags_reach_the_entitlement() {
    // ULID 规格里的例子:1469918176385 = 2016-07-30T22:36:16.385Z。
    const OLD: &str = "01ARYZ6S41TSV4RRFFQ69G5FAV";
    const NEW: &str = "01MAAAAAAAAAAAAAAAAAAAACCT";
    let key = "11".repeat(32);
    let dir = data_dir(
        "early-flags",
        &serde_json::json!({
            OLD: { "0DAAAAAAAAAAAAAAAAAAAAAAA1": key },
            NEW: { "0DAAAAAAAAAAAAAAAAAAAAAAA2": key },
        }),
    );
    let before = ["--early-before", "2016-07-30T22:36:16.386Z"];
    let quota = ["--early-seat-quota", "4"];
    {
        let run = start(&dir, &[before, quota].concat());
        let seats = |account: &str| -> u64 {
            let mut s = TcpStream::connect(run.admin).unwrap();
            write!(
                s,
                "GET /admin/entitlement?account={account} HTTP/1.1\r\nHost: x\r\n\
                 Authorization: Bearer {TOKEN}\r\nConnection: close\r\n\r\n"
            )
            .unwrap();
            let mut answer = String::new();
            s.read_to_string(&mut answer).unwrap();
            let body = answer.split_once("\r\n\r\n").expect("没有正文").1;
            let v: serde_json::Value = serde_json::from_str(body).unwrap_or_else(|_| panic!("{answer}"));
            v["effective"]["seat_quota"].as_u64().unwrap()
        };
        assert_eq!((seats(OLD), seats(NEW)), (4, 2));
    }
    for (bad, why) in [
        (before.to_vec(), "必须同给"),
        (quota.to_vec(), "必须同给"),
        ([["--early-before", "2027-01-12"], quota].concat(), "不是合法时刻"),
        ([before, ["--early-seat-quota", "0"]].concat(), "≥1"),
    ] {
        let out = command(&dir, &bad).output().unwrap();
        let err = String::from_utf8_lossy(&out.stderr);
        assert_eq!(out.status.code(), Some(1), "{bad:?}:{err}");
        assert!(err.contains(why), "{bad:?}:{err}");
    }
}

/// `--log-dir`:屏幕上的每一行也在盘上,重启接着写,停机那几行也不丢;目录用不了就拒启。
#[test]
fn log_dir_keeps_a_copy_across_restarts() {
    let dir = data_dir("log-dir", &serde_json::json!({}));
    let logs = dir.join("logs");
    let begin = || start(&dir, &["--log-dir", logs.to_str().unwrap()]);
    let kept = || -> String {
        let read = |f: std::io::Result<std::fs::DirEntry>| std::fs::read_to_string(f.unwrap().path());
        std::fs::read_dir(&logs).unwrap().map(|f| read(f).unwrap()).collect()
    };
    for times in 1..=2 {
        let _run = begin();
        let since = std::time::Instant::now();
        while kept().matches("监听 ws://").count() < times {
            assert!(since.elapsed().as_secs() < 10, "第 {times} 次启动没存下来:{}", kept());
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
    }
    #[cfg(unix)]
    {
        let mut run = begin();
        assert!(Command::new("kill").arg(run.child.id().to_string()).status().unwrap().success());
        assert_eq!(run.child.wait().unwrap().code(), Some(0));
        assert!(kept().ends_with("退出 0\n"), "停机最后一行没存下来:{}", kept());
    }
    let not_a_dir = dir.join("banlist.txt");
    let out = command(&dir, &["--log-dir", not_a_dir.to_str().unwrap()]).output().unwrap();
    assert_eq!(out.status.code(), Some(1), "{}", String::from_utf8_lossy(&out.stderr));
}

/// 拿真进程量内存。启动时那道包络(`serve_inner`)靠两个数把账算平:一条连接预留多少、一枚帧在密文
/// 之外另计多少 —— 这里各量一个,量出来盖不住就红。
#[cfg(target_os = "linux")]
mod memory {
    use super::*;
    use ed25519_dalek::{Signer, SigningKey};
    use futures_util::{SinkExt, StreamExt};
    use sync_proto::{auth_sig_payload, ClientMsg, Lane, ServerMsg};
    use tokio_tungstenite::tungstenite::Message;

    type Ws =
        tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>;

    const DEVICES: usize = 8;

    fn account(a: usize) -> String {
        format!("01{a:024}")
    }

    fn device(a: usize, d: usize) -> String {
        format!("02{:024}", a * DEVICES + d)
    }

    fn key(a: usize, d: usize) -> SigningKey {
        SigningKey::from_bytes(&[(a * DEVICES + d + 1) as u8; 32])
    }

    /// 起一台,登记表里预先放好 `accounts` 个账户、每个 8 台设备。
    fn start_with(name: &str, accounts: usize) -> Running {
        type Json = serde_json::Map<String, serde_json::Value>;
        let registry: Json = (0..accounts)
            .map(|a| {
                let devices: Json = (0..DEVICES)
                    .map(|d| {
                        let public = key(a, d).verifying_key().to_bytes();
                        (device(a, d), public.map(|b| format!("{b:02x}")).concat().into())
                    })
                    .collect();
                (account(a), devices.into())
            })
            .collect();
        start(&data_dir(name, &registry.into()), &["--free-seat-quota", "8"])
    }

    impl Running {
        /// 这个进程此刻真占着多少内存。
        fn rss(&self) -> usize {
            let status = std::fs::read_to_string(format!("/proc/{}/status", self.child.id())).unwrap();
            let line = status.lines().find(|l| l.starts_with("VmRSS:")).expect("没有 VmRSS");
            line.split_whitespace().nth(1).unwrap().parse::<usize>().unwrap() * 1024
        }
    }

    async fn send(ws: &mut Ws, m: &ClientMsg) {
        ws.send(Message::Binary(sync_proto::encode(m).into())).await.expect("发送失败");
    }

    /// 下一条,跳过别的设备上下线的通知。
    async fn recv(ws: &mut Ws) -> ServerMsg {
        loop {
            let Some(Ok(Message::Binary(b))) = ws.next().await else { panic!("连接断了") };
            match sync_proto::decode(&b).unwrap() {
                ServerMsg::Peer { .. } => {}
                other => return other,
            }
        }
    }

    async fn login(run: &Running, a: usize, d: usize) -> Ws {
        let url = format!("ws://{}/ws", run.ws);
        let (mut ws, _) = tokio_tungstenite::connect_async(url).await.expect("连不上");
        let ServerMsg::Challenge { nonce } = recv(&mut ws).await else { panic!("没有 challenge") };
        let sig = key(a, d).sign(&auth_sig_payload(&nonce, &account(a), &device(a, d)));
        let auth = ClientMsg::Auth {
            account: account(a),
            device: device(a, d),
            sig: sig.to_bytes().to_vec(),
            caps: vec![],
        };
        send(&mut ws, &auth).await;
        assert_eq!(recv(&mut ws).await, ServerMsg::Authed);
        ws
    }

    /// 240 条登录着的连接,各发过、收过几枚客户端最大的帧(256 KiB ⇒ 收发两块缓冲都撑到顶、
    /// 之后不缩),每条占的不超过 `CONN_RESERVE_BYTES`。
    #[tokio::test]
    async fn each_connection_fits_its_reserve() {
        const ACCOUNTS: usize = 30;
        /// 内容 256 KiB,外加封装那几十字节的余地。
        const BLOB: usize = 256 * 1024 + 256;
        let run = start_with("conn-memory", ACCOUNTS);
        let before = run.rss();
        let mut conns = Vec::new();
        for i in 0..ACCOUNTS * DEVICES {
            conns.push(login(&run, i / DEVICES, i % DEVICES).await);
        }
        let idle = run.rss();
        for n in 1..=3 {
            for i in 0..conns.len() {
                let (a, d) = (i / DEVICES, (i + 1) % DEVICES);
                let blob = vec![n as u8; BLOB];
                send(&mut conns[i], &ClientMsg::Send { n, to: device(a, d), lane: Lane::Direct, blob })
                    .await;
                assert_eq!(recv(&mut conns[i]).await, ServerMsg::Ack { n });
                let got = recv(&mut conns[a * DEVICES + d]).await;
                assert!(matches!(got, ServerMsg::Deliver { blob, .. } if blob.len() == BLOB));
            }
        }
        let full = run.rss();

        let each = |now: usize| now.saturating_sub(before) / conns.len();
        let reserve = zhujian_syncd::CONN_RESERVE_BYTES;
        println!(
            "{} 条连接,起步 {before} B;空闲每条 {} B;收发过大帧以后每条 {} B(预留 {reserve} B)",
            conns.len(),
            each(idle),
            each(full),
        );
        assert!(each(full) > BLOB, "缓冲没撑起来,没量到要量的东西");
        assert!(each(full) <= reserve, "每条真占 {} B,超过预留 {reserve} B", each(full));
    }

    /// 一枚两百来字节的小帧(随手打的一行字)占的远不止密文那点,账上另计的固定开销得盖得住。
    /// 每只信箱 4100 枚 = 刚过 2 的幂,队列翻倍扩容后近一半空着,是最费的那种。
    #[tokio::test]
    async fn small_frames_cost_what_they_are_charged() {
        const ACCOUNTS: usize = 10;
        const FRAMES: u64 = 4100;
        const BLOB: usize = 200;
        let run = start_with("frame-memory", ACCOUNTS);
        let mut senders = Vec::new();
        for a in 0..ACCOUNTS {
            senders.push(login(&run, a, 0).await);
        }
        let before = run.rss();
        for (a, ws) in senders.iter_mut().enumerate() {
            for n in 1..=FRAMES {
                let blob = vec![n as u8; BLOB];
                send(ws, &ClientMsg::Send { n, to: device(a, 1), lane: Lane::Mail, blob }).await;
                assert_eq!(recv(ws).await, ServerMsg::Ack { n });
            }
        }
        let frames = ACCOUNTS * FRAMES as usize;
        let each = (run.rss() - before) / frames;
        let overhead =
            zhujian_syncd::Config::new(PathBuf::new(), PathBuf::new()).frame_overhead_bytes;
        println!("{frames} 枚 {BLOB} 字节的帧,每枚真占 {each} B(账上记 {} B)", BLOB + overhead);
        assert!(each > 2 * BLOB, "没堆起来,没量到要量的东西");
        // 密文那次分配自己的零头不在常量里 ⇒ 容一成;预算之外还留着 64 MiB 基线。
        assert!(each * 10 <= (BLOB + overhead) * 11, "账记少了");
    }
}
