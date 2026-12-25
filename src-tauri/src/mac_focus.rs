// mac:键盘归谁。两处系统 / 窗口库不替我们做的:
// ① 小纸条和看大图要浮在别的软件上面(人家正全屏也一样),拿着键盘、却不把人家挤下去(`float`)。普通窗做不到:
//    全屏那一屏进不去,而且一露出来就成了最前面的软件 —— 按热键的人会被拽回桌面,收起来手也回不去。
//    系统只给「面板」这种窗开这个口子,而 Tauri 只会建普通窗 ⇒ 建完就地换成面板类。
// ② 主窗退出全屏,键盘要回到网页(`after_fullscreen`)。

use std::ptr::NonNull;
use std::sync::OnceLock;

use block2::RcBlock;
use dispatch2::DispatchQueue;
use objc2::runtime::{AnyClass, AnyObject, Bool, ClassBuilder, Sel};
use objc2::{ffi, msg_send, sel, ClassType};
use objc2_app_kit::{
    NSPanel, NSWindow, NSWindowCollectionBehavior, NSWindowDidExitFullScreenNotification,
    NSWindowStyleMask,
};
use objc2_foundation::{NSNotification, NSNotificationCenter};
use tauri::{Webview, WebviewWindow};

/// 没有标题栏的面板默认不肯拿键盘,得自己答应。
extern "C" fn yes(_: &AnyObject, _: Sel) -> Bool {
    Bool::YES
}

fn panel_class() -> &'static AnyClass {
    static CLASS: OnceLock<&AnyClass> = OnceLock::new();
    CLASS.get_or_init(|| {
        let mut class = ClassBuilder::new(c"ZhujianPanel", NSPanel::class()).expect("这个类名只注册一次");
        unsafe {
            class.add_method(sel!(canBecomeKeyWindow), yes as extern "C" fn(_, _) -> _);
        }
        // 窗口库自己的窗口类比 NSWindow 多带这一格,读写都按名字找 ⇒ 同名同型补上,换类之后它照样找得到。
        class.add_ivar::<Bool>(c"focusable");
        class.register()
    })
}

/// 建好之后调一次,主线程上。露出来 = 直接 `show()`(它顺手就拿到键盘),⛔ 别再 `set_focus()` —— 那句会把朱简整个提到最前。
pub fn float(window: &WebviewWindow) -> tauri::Result<()> {
    let label = window.label();
    let window = unsafe { &*window.ns_window()?.cast::<NSWindow>() };
    let object: &AnyObject = window.as_ref();
    // 换类不搬内存:两个类的实例一样大才换得。哪天系统改了大小,宁可小纸条退回普通窗,也不能写坏内存。
    if object.class().instance_size() != panel_class().instance_size() {
        log::error!("这版系统的面板和普通窗不一样大,小窗不能浮在全屏软件上面");
        return Ok(());
    }
    unsafe {
        ffi::object_setClass(std::ptr::from_ref(object).cast_mut(), panel_class());
    }
    window.setStyleMask(window.styleMask() | NSWindowStyleMask::NonactivatingPanel);
    // 上面那格样式只在建窗时才会告诉系统「点它别把软件提上来」,事后补的不会 ⇒ 用它自己内部那句补一次。
    let quiet = sel!(_setPreventsActivation:);
    if object.class().responds_to(quiet) {
        let _: () = unsafe { msg_send![window, _setPreventsActivation: true] };
    }
    window.setHidesOnDeactivate(false);
    window.setCollectionBehavior(
        NSWindowCollectionBehavior::MoveToActiveSpace | NSWindowCollectionBehavior::FullScreenAuxiliary,
    );
    // Cmd+H 藏的是整个软件,露一扇窗就会把主窗也带出来 ⇒ 小纸条不算在「一起藏」里头。看大图是主窗的一部分,该跟着藏。
    if label == "capture" {
        window.setCanHide(false);
    }
    Ok(())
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
