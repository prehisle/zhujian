//! 注销账户(`/account/delete`,#140;信封见 `sync_proto::DeleteAccount`)。
//!
//! 一条连接只办这一件事:发 challenge → 收一枚签过名的请求 → 删 → 回执 → 关。全程算
//! 「没登录」的连接(占那格小池、受同一道握手截止钟管),不进 [`crate::conn`] 的状态机。

use std::sync::Arc;

use axum::extract::ws::{Message, WebSocket};
use axum::extract::{State, WebSocketUpgrade};
use axum::http::{header, HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use sync_proto::{
    delete_account_sig_payload, err_code, is_ulid, DeleteAccount, DeleteAccountReply, ServerMsg,
    CHALLENGE_LEN, ED25519_SIG_LEN,
};

use crate::hub::{DeleteAccountError, Hub};
use crate::logln;

/// 请求只有两枚 ULID 加一枚签名;再大的不看。
const MAX_REQUEST_BYTES: usize = 1024;
/// 域名最长 253 个字符,再加端口。它会写进日志,不能由着对端写多长。
const MAX_HOST_BYTES: usize = 260;

pub(crate) async fn upgrade(
    State(hub): State<Arc<Hub>>,
    headers: HeaderMap,
    ws: WebSocketUpgrade,
) -> Response {
    let permit = match crate::admit(&hub) {
        Ok(p) => p,
        Err(resp) => return resp,
    };
    // 客户端签的是它拨号时写的那个 Host ⇒ 前面的反向代理得原样转发它(Caddy 默认就是;nginx 要写
    // `proxy_set_header Host $http_host`)。
    let host = headers.get(header::HOST).and_then(|h| h.to_str().ok());
    let Some(host) = host.filter(|h| h.len() <= MAX_HOST_BYTES).map(str::to_owned) else {
        return (StatusCode::BAD_REQUEST, "Host 头缺失或不合法").into_response();
    };
    ws.read_buffer_size(MAX_REQUEST_BYTES)
        .write_buffer_size(MAX_REQUEST_BYTES)
        .max_message_size(MAX_REQUEST_BYTES)
        .max_frame_size(MAX_REQUEST_BYTES)
        .on_upgrade(move |socket| async move {
            let _permit = permit;
            // 绝对钟,同 `conn::handle` 的未鉴权截止:占着连接不说话的到点就断。
            if tokio::time::timeout(hub.cfg.handshake_timeout, serve(&hub, socket, &host))
                .await
                .is_err()
            {
                logln("INFO 注销连接超时断开".into());
            }
        })
}

async fn serve(hub: &Hub, mut ws: WebSocket, host: &str) {
    let mut nonce = [0u8; CHALLENGE_LEN];
    getrandom::fill(&mut nonce).expect("系统熵不可用是环境级故障");
    let challenge = sync_proto::encode(&ServerMsg::Challenge { nonce: nonce.to_vec() });
    if ws.send(Message::Binary(challenge.into())).await.is_err() {
        return;
    }
    let request = loop {
        match ws.recv().await {
            Some(Ok(Message::Binary(b))) => break b,
            // WS 层 ping/pong 由库应答。
            Some(Ok(Message::Ping(_) | Message::Pong(_))) => continue,
            _ => return,
        }
    };
    let reply = answer(hub, &nonce, host, &request);
    // 删没删已经定了;回执发不出去,客户端再来一次会得到 `Gone`。
    let _ = ws.send(Message::Binary(sync_proto::encode(&reply).into())).await;
    let _ = ws.send(Message::Close(None)).await;
}

/// 从请求到回执:形态 → 早就注销了吗 → 验签(锁外)→ 动手([`Hub::delete_account`] 在锁内复核)。
fn answer(hub: &Hub, nonce: &[u8], host: &str, request: &[u8]) -> DeleteAccountReply {
    let refuse = |code: &str, msg: &str| DeleteAccountReply::Err { code: code.into(), msg: msg.into() };
    let Ok(DeleteAccount { account, device, sig }) = sync_proto::decode(request) else {
        return refuse(err_code::BAD_REQUEST, "信封无法解码");
    };
    // 定长形态是签名 payload 拼接无歧义的前提。
    if !is_ulid(&account) || !is_ulid(&device) || sig.len() != ED25519_SIG_LEN {
        return refuse(err_code::BAD_REQUEST, "注销字段形态不合法");
    }
    let pubkey = {
        let reg = hub.registry.lock().unwrap();
        if reg.is_sealed(&account) {
            return DeleteAccountReply::Gone;
        }
        reg.pubkey_of(&account, &device)
    };
    let payload = delete_account_sig_payload(nonce, &account, &device, host);
    let Some(pubkey) = pubkey.filter(|pk| crate::conn::verify(pk, &payload, &sig)) else {
        logln(format!("INFO 注销拒(验签没过)account={account} device={device} host={host}"));
        return refuse(err_code::AUTH_FAILED, "验签没过,账户没有动");
    };
    match hub.delete_account(&account, &device, pubkey) {
        Ok(_) => DeleteAccountReply::Deleted,
        Err(DeleteAccountError::Unauthorized) => {
            refuse(err_code::AUTH_FAILED, "这台设备已不在这个账户里")
        }
        Err(DeleteAccountError::NotAdmin) => {
            refuse(err_code::BAD_REQUEST, "只有管理设备能注销账户")
        }
        Err(DeleteAccountError::Persist) => {
            refuse(err_code::INTERNAL, "服务器存储故障,账户没有动,请稍后重试")
        }
    }
}
