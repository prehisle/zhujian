// mac:键盘归谁。两处系统 / 窗口库不替我们还的:
// ① 小纸条收起来,手要回到按热键之前那个软件。Windows / Linux 藏掉一扇窗,系统自己把前台还给上一个;mac 不还 ——
//    主窗开着就把主窗顶到最前,没有别的窗时谁都不在前面、接着打的字全丢(macOS 15 实录)。
//    露出来之前记下谁在最前(`remember`),收起时先请它回来、再藏(前端 main.ts 的 `putAway`)。
// ② 主窗退出全屏,键盘要回到网页(`after_fullscreen`)。

use std::ptr::NonNull;
use std::sync::Mutex;
use std::time::Duration;

use block2::RcBlock;
use dispatch2::DispatchQueue;
use objc2::rc::Retained;
use objc2_app_kit::{
    NSApplicationActivationOptions, NSRunningApplication, NSWindowDidExitFullScreenNotification,
    NSWorkspace,
};
use objc2_foundation::{NSNotification, NSNotificationCenter};
use tauri::{Webview, WebviewWindow};

static BEFORE: Mutex<Option<Retained<NSRunningApplication>>> = Mutex::new(None);

/// 小纸条要露出来了。`again` = 手本来就在纸条里(又按了一次热键):此时最前的是朱简自己,别把记着的那个冲掉。
pub fn remember(again: bool) {
    let front = NSWorkspace::sharedWorkspace().frontmostApplication();
    let ours = front.as_ref() == Some(&NSRunningApplication::currentApplication());
    let mut before = BEFORE.lock().expect("mac focus");
    if !ours {
        *before = front;
    } else if !again {
        *before = None; // 在主窗里按的:收起后停在主窗
    }
}

/// 请原来那个软件回到最前,等它真到了再返回:朱简还在最前时就藏纸条,系统会把主窗顶上来闪一下。
/// 没有要还的、那个软件已经退了,直接返回;它一直不来(半秒)也返回 —— 纸条总要收起来。
#[tauri::command]
pub async fn hand_back(window: WebviewWindow) {
    let Some(app) = BEFORE.lock().expect("mac focus").take() else { return };
    if !app.activateWithOptions(NSApplicationActivationOptions::empty()) {
        return;
    }
    for _ in 0..50 {
        if !window.is_focused().unwrap_or(false) {
            return;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
}

/// 退出全屏之后把键盘还给网页。窗口库(tao)这时要把窗口样式改回去,改完顺手把键盘给了网页外面那层视图 ⇒ 之后按键全没反应,
/// 要点一下窗口才回来。它那句是排进主队列做的,通知先到谁没有保证 ⇒ 这边排两次,一定落在它后面。
/// 只有主窗能全屏(另两扇没有边框),不用按窗口挑。
pub fn after_fullscreen(window: &WebviewWindow) {
    let window = window.clone();
    let give_back = RcBlock::new(move |_: NonNull<NSNotification>| {
        let window = window.clone();
        DispatchQueue::main().exec_async(move || {
            DispatchQueue::main().exec_async(move || {
                let page: &Webview = window.as_ref();
                if let Err(e) = page.set_focus() {
                    log::error!("退出全屏后把键盘还给网页失败:{e}");
                }
            });
        });
    });
    unsafe {
        NSNotificationCenter::defaultCenter().addObserverForName_object_queue_usingBlock(
            Some(NSWindowDidExitFullScreenNotification),
            None,
            None,
            &give_back,
        );
    }
}
