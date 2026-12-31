//! 朱简 iPhone 端的薄壳。数据层与同步在 `zhujian-core`,空间协调器、命令面、启动装配在 `zhujian-mobile`,
//! 界面是 `android/` 那棵树(接缝在 `ios/src/`)—— 与安卓、鸿蒙两只壳逐字节同一套。
//! 这里只剩 iPhone 自己那一层:[`native`](键盘、左边缘返回、明暗、震动、数据不进 iCloud 备份)、[`files`](备份放进「文件」)、
//! 下面那几座小桥(明暗、震动、字号、点链接打开)。
mod files;
#[cfg(target_os = "ios")]
mod native;
#[cfg(feature = "probe")]
mod probe;

use std::sync::Mutex;

use tauri::plugin::TauriPlugin;
use tauri::{AppHandle, Manager, Runtime, State};

/// 与安卓壳同名的三座桥:共用页面里 `theme.ts` / `carddrag.ts` / `textsize.ts` 认的就是这几个名字。
///
/// 字号:样式里要读的字一律走 `--fs-<几像素>` 那组令牌(`check-fs-drift` 守着)⇒ 把整组乘上倍数就是只放大文字、布局自然回流,
/// 等于安卓那边的 textZoom。⛔ 别换回这两样:`-webkit-text-size-adjust` 的百分数 iPad 不认(这里写死 100% 只为关掉横屏时自己放大);
/// WKWebView 的 `pageZoom` 在 iPad 上字不变大、版面反而宽出屏幕。系统的「文字大小」网页不会自己跟 ⇒
/// 拿 `-apple-system-body`(它跟)量出系统放大了几倍、乘进去,最多两倍(安卓系统自己也只到两倍)。
/// 当场就量一次(`documentElement` 这时已经在):晚一帧就是字号跳一下。那把尺一直留在页面里:系统那一档一变它就变宽,
/// 跟着再量 —— ⛔ 别改成「切回来时量一次」,那一刻新的字号还没传到网页里。
fn bridge<R: Runtime>() -> TauriPlugin<R> {
    tauri::plugin::Builder::new("zjshell")
        .js_init_script(
            r#"(() => { const call = (cmd, args) => void window.__TAURI_INTERNALS__.invoke(cmd, args);
window.__zhujianLaunchTheme = { remember: (mode) => call("ios_look", { mode }) };
window.__zhujianSystemBars = { setDark: (_dark, top) => call("ios_bar", { top }), rail: (top, bottom) => call("ios_scroll_rail", { top, bottom }) };
window.__zhujianHaptic = { longPress: () => call("ios_haptic", {}) };
const root = document.documentElement, ruler = document.createElement("span");
root.style.webkitTextSizeAdjust = "100%";
ruler.style.cssText = "position:absolute;visibility:hidden;font:-apple-system-body;width:1em";
root.append(ruler);
let step = 100;
const apply = () => {
  const k = step / 100 * Math.min(parseFloat(getComputedStyle(ruler).fontSize) / 17, 2);
  for (let n = 10; n <= 40; n++) root.style.setProperty("--fs-" + n, (n * k).toFixed(2) + "px");
};
window.__zhujianTextSize = { set: (percent) => { step = percent; apply(); } };
apply();
new ResizeObserver(apply).observe(ruler); })()"#
                .to_string(),
        )
        .on_event(|app, event| {
            #[cfg(target_os = "ios")] // 别的系统上没有这一种事件(本机只拿它做类型检查)
            if let tauri::RunEvent::Opened { urls } = event {
                let Some(url) = urls.last() else { return };
                *app.state::<Link>().0.lock().unwrap() = Some(url.to_string());
                if let Some(w) = app.get_webview_window("main") {
                    let _ = w.eval("window.dispatchEvent(new Event('zhujian-deeplink'))");
                }
            }
            #[cfg(not(target_os = "ios"))]
            let _ = (app, event);
        })
        .build()
}

/// 系统交来、页面还没取走的那条 `zhujian://` 链接(只留最后一条:它是一次性的跳转)。
struct Link(Mutex<Option<String>>);

#[tauri::command]
fn take_deep_link(link: State<'_, Link>) -> Option<String> {
    link.0.lock().unwrap().take()
}

#[tauri::command]
fn ios_look(app: AppHandle, mode: String) -> Result<(), String> {
    #[cfg(target_os = "ios")]
    app.run_on_main_thread(move || native::look(&mode)).map_err(|e| e.to_string())?;
    #[cfg(not(target_os = "ios"))]
    let _ = (app, mode);
    Ok(())
}

#[tauri::command]
fn ios_bar(app: AppHandle, top: bool) -> Result<(), String> {
    #[cfg(target_os = "ios")]
    app.run_on_main_thread(move || native::bar(top)).map_err(|e| e.to_string())?;
    #[cfg(not(target_os = "ios"))]
    let _ = (app, top);
    Ok(())
}

/// 滚动条走哪一段:页面量好的顶条(连筛选条)高和底栏高,单位是点。
#[tauri::command]
fn ios_scroll_rail(app: AppHandle, top: f64, bottom: f64) -> Result<(), String> {
    #[cfg(target_os = "ios")]
    app.run_on_main_thread(move || native::rail(top, bottom)).map_err(|e| e.to_string())?;
    #[cfg(not(target_os = "ios"))]
    let _ = (app, top, bottom);
    Ok(())
}

#[tauri::command]
fn ios_haptic(app: AppHandle) -> Result<(), String> {
    #[cfg(target_os = "ios")]
    app.run_on_main_thread(native::haptic).map_err(|e| e.to_string())?;
    #[cfg(not(target_os = "ios"))]
    let _ = app;
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    rustls::crypto::ring::default_provider()
        .install_default()
        .expect("rustls CryptoProvider 已被安装过(依赖漂移?)");
    let builder = tauri::Builder::default()
        .manage(Link(Mutex::new(None)))
        .plugin(tauri_plugin_log::Builder::new().level(log::LevelFilter::Info).build())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(bridge())
        .setup(|app| {
            let data_dir = app.path().app_data_dir().expect("resolve app data dir");
            let config_dir = app.path().app_config_dir().expect("resolve app config dir");
            #[cfg(target_os = "ios")]
            {
                // ⛔ 先标上再开库,标不上就不开:换手机从 iCloud 恢复之后,两台会长着同一个设备身份。
                std::fs::create_dir_all(&data_dir).expect("create app data dir");
                native::keep_out_of_backup(&data_dir).expect("数据目录没能排除出 iCloud 备份");
                app.get_webview_window("main").expect("main 窗").with_webview(|w| native::attach(w.inner(), w.view_controller()))?;
            }
            zhujian_mobile::setup_shell(app.handle(), data_dir, config_dir);
            #[cfg(feature = "probe")]
            probe::serve(app.handle().clone());
            Ok(())
        });
    #[cfg(not(feature = "probe"))]
    let builder = builder.invoke_handler(zhujian_mobile::shared_handler![
        ios_look, ios_bar, ios_scroll_rail, ios_haptic, take_deep_link, files::ios_backup_put, files::ios_backup_fetch, files::ios_backup_list
    ]);
    #[cfg(feature = "probe")]
    let builder = builder.invoke_handler(zhujian_mobile::shared_handler![
        ios_look, ios_bar, ios_scroll_rail, ios_haptic, take_deep_link, files::ios_backup_put, files::ios_backup_fetch, files::ios_backup_list, probe::probe_out
    ]);
    builder
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
