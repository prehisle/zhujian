//! Linux 上剪贴板里的图(#138):用界面库 GTK 自己的剪贴板,进出都是 PNG 原字节。整个模块 Linux 专属。
//!
//! 为什么不走剪贴板插件(Windows / mac 仍用它):
//! - **过 IPC**:插件把像素写成一串十进制数。手机原图复制一次要 13–20 秒、多吃 3 GB 多内存;4K 截屏贴一次要忙 7–9 秒、多吃 1 GB 多;
//! - **复制出去**:插件底下的 arboard 不会分段,PNG 过了 16 MB(手机原图就会)别的程序一个字节都拿不到。
//!
//! 网页那条(`navigator.clipboard.write`)也靠不住:2.50 及更早的内核恒拒,新内核上大图转 PNG 的工夫就过了「刚按过键」的时效。

use std::time::Duration;

use gtk::gdk;
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::AppHandle;
use tokio::sync::oneshot;

/// 对面那个程序迟迟不交图时等多久。GTK 自己也会放弃,只是没有一个统一的时限。
const WAIT: Duration = Duration::from_secs(20);

const PNG: &str = "image/png";

/// 剪贴板里那张图的 PNG 原字节;没有图 = 空(常态:用户按了 Ctrl+V,但复制的是别的东西)。
#[tauri::command]
pub async fn clipboard_png(app: AppHandle) -> Result<Response, String> {
    let png = on_main(&app, |tx| {
        gtk::Clipboard::get(&gdk::SELECTION_CLIPBOARD).request_contents(&gdk::Atom::intern(PNG), move |_, got| {
            let _ = tx.send(if got.length() > 0 { got.data() } else { Vec::new() });
        });
    })
    .await?;
    Ok(Response::new(png))
}

/// 把一张图放上剪贴板。请求体 = RGBA 裸字节,宽高在请求头 `width` / `height` 里。
#[tauri::command]
pub async fn copy_rgba(app: AppHandle, request: Request<'_>) -> Result<(), String> {
    let InvokeBody::Raw(rgba) = request.body() else {
        return Err("copy_rgba 要的是裸字节".into());
    };
    let png = encode_png(rgba, side(&request, "width")?, side(&request, "height")?)?;
    let taken = on_main(&app, move |tx| {
        let targets = [gtk::TargetEntry::new(PNG, gtk::TargetFlags::empty(), 0)];
        let taken = gtk::Clipboard::get(&gdk::SELECTION_CLIPBOARD)
            .set_with_data(&targets, move |_, out, _| out.set(&gdk::Atom::intern(PNG), 8, &png));
        let _ = tx.send(taken);
    })
    .await?;
    taken.then_some(()).ok_or_else(|| "系统剪贴板没收下这张图".into())
}

/// GTK 只许主线程碰 ⇒ 到主线程上做,等它答。
async fn on_main<T: Send + 'static>(
    app: &AppHandle,
    ask: impl FnOnce(oneshot::Sender<T>) + Send + 'static,
) -> Result<T, String> {
    let (tx, rx) = oneshot::channel();
    app.run_on_main_thread(move || ask(tx)).map_err(|e| e.to_string())?;
    tokio::time::timeout(WAIT, rx)
        .await
        .map_err(|_| format!("系统剪贴板 {} 秒没有回话", WAIT.as_secs()))?
        .map_err(|e| e.to_string())
}

fn side(request: &Request<'_>, name: &str) -> Result<u32, String> {
    request
        .headers()
        .get(name)
        .and_then(|v| v.to_str().ok()?.parse().ok())
        .ok_or_else(|| format!("copy_rgba 的请求头缺 {name}"))
}

fn encode_png(rgba: &[u8], width: u32, height: u32) -> Result<Vec<u8>, String> {
    let mut out = Vec::new();
    let mut encoder = png::Encoder::new(&mut out, width, height);
    encoder.set_color(png::ColorType::Rgba);
    encoder.set_depth(png::BitDepth::Eight);
    encoder.set_compression(png::Compression::Fast);
    let mut writer = encoder.write_header().map_err(|e| e.to_string())?;
    writer.write_image_data(rgba).map_err(|e| e.to_string())?;
    writer.finish().map_err(|e| e.to_string())?;
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::encode_png;

    #[test]
    fn encodes_the_very_pixels_it_was_given() {
        let rgba: Vec<u8> = (0..3 * 2 * 4).map(|i| i * 7).collect();
        let png = encode_png(&rgba, 3, 2).unwrap();
        let mut reader = png::Decoder::new(std::io::Cursor::new(png)).read_info().unwrap();
        let mut back = vec![0; reader.output_buffer_size().unwrap()];
        let info = reader.next_frame(&mut back).unwrap();
        assert_eq!((info.width, info.height), (3, 2));
        assert_eq!(back, rgba);
    }

    #[test]
    fn refuses_a_size_that_does_not_match_the_pixels() {
        assert!(encode_png(&[0; 16], 3, 2).is_err());
    }
}
