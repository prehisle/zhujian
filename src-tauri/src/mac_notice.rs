// mac 的系统通知(截止提醒)。不走 tauri-plugin-notification:它在 mac 上用的是苹果早已劝退的那套旧接口 ——
// ① 朱简自己在最前面时系统一律不弹(设置里点「试一条」永远等不到);② 用户没准许时问不出来,照样回「已发送」。
// 这里直接用现在那套(macos-15 / 26 上两套对过):在最前也弹,没准许就说没准许。

use std::cell::Cell;
use std::sync::Once;

use block2::{DynBlock, RcBlock};
use objc2::rc::Retained;
use objc2::runtime::{Bool, NSObject, NSObjectProtocol, ProtocolObject};
use objc2::{define_class, msg_send, AnyThread};
use objc2_foundation::{NSBundle, NSError, NSString};
use objc2_user_notifications::{
    UNAuthorizationOptions, UNMutableNotificationContent, UNNotification,
    UNNotificationPresentationOptions as Present, UNNotificationRequest, UNUserNotificationCenter,
    UNUserNotificationCenterDelegate,
};
use tokio::sync::oneshot;

/// 用户没准许朱简发通知。⛔ 不是显示文案:前端 src/reminder.ts 的 `NOTICE_DENIED`(逐字同)见到它换成去哪儿开的那句人话。
const DENIED: &str = "notice-denied";

define_class!(
    // SAFETY:父类 NSObject 没有别的要求,本类也没有自己的析构。
    #[unsafe(super(NSObject))]
    struct ShowInFront;

    unsafe impl NSObjectProtocol for ShowInFront {}

    unsafe impl UNUserNotificationCenterDelegate for ShowInFront {
        /// 朱简正在最前面时,系统先来问这条怎么露;没人答就不露。
        #[unsafe(method(userNotificationCenter:willPresentNotification:withCompletionHandler:))]
        fn will_present(&self, _: &UNUserNotificationCenter, _: &UNNotification, answer: &DynBlock<dyn Fn(Present)>) {
            answer.call((Present::Banner | Present::List,));
        }
    }
);

/// 发一条系统通知(别的系统那份在 lib.rs)。头一回系统自己在屏幕右上角问准不准,等用户答了才往下走;之后当场就回。
#[tauri::command]
pub async fn send_notice(title: String, body: String) -> Result<(), String> {
    if NSBundle::mainBundle().bundleIdentifier().is_none() {
        return Err("没打成软件包(tauri dev),系统不收它的通知".into());
    }
    static ONCE: Once = Once::new();
    ONCE.call_once(|| {
        let show: Retained<ShowInFront> = unsafe { msg_send![ShowInFront::alloc(), init] };
        UNUserNotificationCenter::currentNotificationCenter().setDelegate(Some(ProtocolObject::from_ref(&*show)));
        std::mem::forget(show); // 系统那头只弱引用着它,得一直活到进程结束
    });
    const LOST: &str = "系统没回话";
    if !ask().await.map_err(|_| LOST)? {
        return Err(DENIED.into());
    }
    post(&title, &body).await.map_err(|_| LOST)?
}

fn ask() -> oneshot::Receiver<bool> {
    let (tx, rx) = oneshot::channel();
    let tx = Cell::new(Some(tx));
    let answer = RcBlock::new(move |ok: Bool, _: *mut NSError| {
        if let Some(tx) = tx.take() {
            let _ = tx.send(ok.as_bool());
        }
    });
    UNUserNotificationCenter::currentNotificationCenter()
        .requestAuthorizationWithOptions_completionHandler(UNAuthorizationOptions::Alert, &answer);
    rx
}

/// 名字恒是同一个:新的一条顶掉通知中心里旧的那条,不攒一摞过了期的数。
fn post(title: &str, body: &str) -> oneshot::Receiver<Result<(), String>> {
    let content = UNMutableNotificationContent::new();
    content.setTitle(&NSString::from_str(title));
    content.setBody(&NSString::from_str(body));
    let request = UNNotificationRequest::requestWithIdentifier_content_trigger(&NSString::from_str("due"), &content, None);
    let (tx, rx) = oneshot::channel();
    let tx = Cell::new(Some(tx));
    let answer = RcBlock::new(move |e: *mut NSError| {
        if let Some(tx) = tx.take() {
            let _ = tx.send(match unsafe { e.as_ref() } {
                None => Ok(()),
                Some(e) => Err(e.localizedDescription().to_string()),
            });
        }
    });
    UNUserNotificationCenter::currentNotificationCenter()
        .addNotificationRequest_withCompletionHandler(&request, Some(&answer));
    rx
}
