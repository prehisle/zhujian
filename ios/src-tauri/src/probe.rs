//! 探针口(只在摸底这只包里):模拟器和电脑共用网络,往 127.0.0.1:9777 POST 一段 JS(函数体,用 return 交值),
//! 在界面里跑完把结果还回来。
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::{mpsc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Manager};

static TX: Mutex<Option<mpsc::Sender<String>>> = Mutex::new(None);

#[tauri::command]
pub fn probe_out(v: String) {
    if let Some(tx) = TX.lock().unwrap().as_ref() {
        let _ = tx.send(v);
    }
}

fn one(app: &AppHandle, mut s: TcpStream) -> std::io::Result<()> {
    let mut r = BufReader::new(s.try_clone()?);
    let mut len = 0usize;
    loop {
        let mut line = String::new();
        if r.read_line(&mut line)? == 0 || line.trim_end().is_empty() {
            break;
        }
        if let Some(v) = line.to_ascii_lowercase().strip_prefix("content-length:") {
            len = v.trim().parse().unwrap_or(0);
        }
    }
    let mut body = vec![0; len];
    r.read_exact(&mut body)?;
    let js = String::from_utf8_lossy(&body).into_owned();
    let (tx, rx) = mpsc::channel();
    *TX.lock().unwrap() = Some(tx);
    let wrapped = format!(
        "(async()=>{{let o;try{{o={{ok:true,v:await (async()=>{{ {js}\n }})()}}}}catch(e){{o={{ok:false,e:String((e&&e.stack)||e)}}}}\
         window.__TAURI__.core.invoke('probe_out',{{v:JSON.stringify(o)}})}})()"
    );
    let out = match app.get_webview_window("main") {
        None => r#"{"ok":false,"e":"no window"}"#.to_string(),
        Some(w) => match w.eval(&wrapped) {
            Err(e) => format!(r#"{{"ok":false,"e":"eval {e}"}}"#),
            Ok(()) => rx.recv_timeout(Duration::from_secs(20)).unwrap_or_else(|_| r#"{"ok":false,"e":"timeout"}"#.into()),
        },
    };
    write!(s, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}", out.len(), out)
}

pub fn serve(app: AppHandle) {
    std::thread::spawn(move || {
        // 两台模拟器同时开着时各用一个口(ZJ_PORT)
        let port = std::env::var("ZJ_PORT").ok().and_then(|p| p.parse::<u16>().ok()).unwrap_or(9777);
        let l = match TcpListener::bind(("127.0.0.1", port)) {
            Ok(l) => l,
            Err(e) => return println!("PROBE bind {e}"),
        };
        println!("PROBE listening {port}");
        for s in l.incoming().flatten() {
            if let Err(e) = one(&app, s) {
                println!("PROBE conn {e}");
            }
        }
    });
}
