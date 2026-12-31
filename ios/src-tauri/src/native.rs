//! iPhone 壳自己那一层(安卓那边 = MainActivity.kt,鸿蒙那边 = ArkTS 的 shell/):
//! ① 键盘起落时把网页那一块真的缩短 —— 几何只有这一个真相源,页面里只看到「视口就这么大」(同 kbsheet.ts 头注);
//! ② 从左边缘往右划 = 返回键(iPhone 没有返回键);③ 明暗跟着应用里选的那档走,状态栏的字照顶条的深浅定;
//! ④ 长按拿起时震一下;⑤ 数据目录不进 iCloud / 换机备份(同安卓 allowBackup=false:两台手机长着同一个设备身份会分叉)。
use std::cell::{Cell, RefCell};
use std::ffi::c_void;
use std::path::Path;
use std::ptr::NonNull;

use block2::RcBlock;
use objc2::rc::Retained;
use objc2::runtime::{AnyClass, AnyObject, Bool, Imp, Sel};
use objc2::{define_class, msg_send, sel, MainThreadMarker, MainThreadOnly};
use objc2_core_foundation::CGRect;
use objc2_foundation::{NSNotification, NSNotificationCenter, NSNumber, NSObject, NSString, NSURL, NSURLIsExcludedFromBackupKey, NSValue};
use objc2_ui_kit::{
    UIGestureRecognizerState, UIImpactFeedbackGenerator, UIImpactFeedbackStyle, UIKeyboardDidChangeFrameNotification,
    UIKeyboardFrameEndUserInfoKey, UIKeyboardWillChangeFrameNotification, UIKeyboardWillHideNotification,
    UIColor, UIEdgeInsets, UIKeyboardWillShowNotification, UIRectEdge, UIScreenEdgePanGestureRecognizer, UIScrollView, UIScrollViewContentInsetAdjustmentBehavior,
    UIStatusBarStyle, UIUserInterfaceStyle, UIView, UIViewController,
};

thread_local! {
    static WEB: RefCell<Option<Retained<UIView>>> = const { RefCell::new(None) };
    static LOOK: Cell<Option<UIUserInterfaceStyle>> = const { Cell::new(None) }; // 页面开得比壳接线早时,先记着
    static HOST: RefCell<Option<Retained<UIViewController>>> = const { RefCell::new(None) };
    static RAIL: Cell<(f64, f64)> = const { Cell::new((0.0, 0.0)) };
    static BAR: Cell<UIStatusBarStyle> = const { Cell::new(UIStatusBarStyle::Default) }; // 页面说话之前跟系统
}

fn with_web(f: impl FnOnce(&UIView)) {
    WEB.with_borrow(|w| {
        if let Some(w) = w {
            f(w)
        }
    });
}

fn run_js(web: &UIView, js: &str) {
    let js = NSString::from_str(js);
    let none: Option<&block2::Block<dyn Fn(*mut AnyObject, *mut AnyObject)>> = None;
    let _: () = unsafe { msg_send![web, evaluateJavaScript: &*js, completionHandler: none] };
}

/// 网页后面那一层跟着页面底色走:键盘顶上两个圆角后面、转屏的一瞬间会露出来,不管就是黑的。
fn paint_behind(web: &UIView) {
    let Some(host) = web.superview() else { return };
    let c: Option<Retained<UIColor>> = unsafe { msg_send![web, underPageBackgroundColor] };
    host.setBackgroundColor(c.as_deref());
}

/// 键盘挡住了多少,网页那一块就矮多少。悬浮键盘(iPad)不贴底,不算挡。
fn on_keyboard(web: &UIView, n: &NSNotification) {
    let Some(info) = n.userInfo() else { return };
    let key: &AnyObject = unsafe { UIKeyboardFrameEndUserInfoKey };
    let Some(v) = info.objectForKey(key) else { return };
    let Ok(v) = v.downcast::<NSValue>() else { return };
    let end: CGRect = unsafe { msg_send![&*v, CGRectValue] };
    let Some(host) = web.superview() else { return };
    let r = host.convertRect_fromView(end, None);
    let b = host.bounds();
    let docked = r.origin.y + r.size.height >= b.size.height - 1.0;
    let overlap = if docked { (b.size.height - r.origin.y).clamp(0.0, b.size.height * 0.8) } else { 0.0 };
    let mut f = b;
    f.size.height -= overlap;
    paint_behind(web);
    web.setFrame(f);
}

define_class!(
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[name = "ZJBackTarget"]
    struct BackTarget;

    impl BackTarget {
        #[unsafe(method(edge:))]
        fn edge(&self, g: &UIScreenEdgePanGestureRecognizer) {
            if g.state() != UIGestureRecognizerState::Ended {
                return;
            }
            with_web(|w| {
                if g.translationInView(Some(w)).x > 60.0 {
                    run_js(w, "window.__zhujianHandleBack && window.__zhujianHandleBack()");
                }
            });
        }
    }
);

unsafe extern "C-unwind" fn bar_style(_: &UIViewController, _: Sel) -> UIStatusBarStyle {
    BAR.get()
}

/// 系统问的是窗口控制器「状态栏的字用深的还是浅的」,tao 造的那一个没答这一格 ⇒ 在它的类上补一个答法。
fn answer_bar_style(host: &UIViewController) {
    let class: *const AnyClass = host.class();
    let added = unsafe {
        let answer: Imp = std::mem::transmute(bar_style as unsafe extern "C-unwind" fn(&UIViewController, Sel) -> UIStatusBarStyle);
        objc2::ffi::class_addMethod(class.cast_mut(), sel!(preferredStatusBarStyle), answer, c"q@:".as_ptr())
    };
    assert!(added.as_bool(), "窗口控制器自己答了 preferredStatusBarStyle:这一段该撤了");
}

/// `web` = 那块 WKWebView、`host` = 装着它的窗口控制器(都是 tauri 的 `with_webview` 给的指针)。只在主线程上叫一次。
pub fn attach(web: *mut c_void, host: *mut c_void) {
    let mtm = MainThreadMarker::new().expect("要在主线程上");
    let web: Retained<UIView> = unsafe { Retained::retain(web.cast()) }.expect("WKWebView 是空的");
    let host: Retained<UIViewController> = unsafe { Retained::retain(host.cast()) }.expect("窗口控制器是空的");
    answer_bar_style(&host);
    HOST.with_borrow_mut(|h| *h = Some(host));
    unsafe {
        let center = NSNotificationCenter::defaultCenter();
        // WKWebView 自己也听键盘、自己挪内容:两套几何会打架,把它那套摘掉。
        for name in [
            UIKeyboardWillShowNotification,
            UIKeyboardWillHideNotification,
            UIKeyboardWillChangeFrameNotification,
            UIKeyboardDidChangeFrameNotification,
        ] {
            center.removeObserver_name_object(&web, Some(name), None);
        }
        let w = web.clone();
        let on = RcBlock::new(move |n: NonNull<NSNotification>| on_keyboard(&w, n.as_ref()));
        let token = center.addObserverForName_object_queue_usingBlock(Some(UIKeyboardWillChangeFrameNotification), None, None, &on);
        std::mem::forget(token);

        // 安全区由页面自己让(env(safe-area-inset-*)),别让滚动那层再扣一遍:iPad 上不关它,页面一开头矮 52 点,弹过一次键盘才对。
        let scroll: Retained<UIScrollView> = msg_send![&*web, scrollView];
        scroll.setContentInsetAdjustmentBehavior(UIScrollViewContentInsetAdjustmentBehavior::Never);
        scroll.setAutomaticallyAdjustsScrollIndicatorInsets(false); // 交给系统算,它会记住窗口刚建出来的 320×568:真机上滚动条离右边 55 点,压在字上

        let back: Retained<BackTarget> = msg_send![BackTarget::alloc(mtm), init];
        let g = UIScreenEdgePanGestureRecognizer::initWithTarget_action(UIScreenEdgePanGestureRecognizer::alloc(mtm), Some(&back), Some(sel!(edge:)));
        g.setEdges(UIRectEdge::Left);
        web.addGestureRecognizer(&g);
        std::mem::forget(back);
    }
    WEB.with_borrow_mut(|w| *w = Some(web));
    apply_look();
    apply_bar();
    apply_rail();
}

/// 应用里选的那一档:自动 / 亮 / 暗。⛔ 自动那档必须交回系统(Unspecified),别照「此刻是暗的」钉成暗 ——
/// 钉住之后网页里的 prefers-color-scheme 也跟着钉死,系统再换它就不知道了。
pub fn look(mode: &str) {
    LOOK.set(Some(match mode {
        "dark" => UIUserInterfaceStyle::Dark,
        "light" => UIUserInterfaceStyle::Light,
        _ => UIUserInterfaceStyle::Unspecified,
    }));
    apply_look();
}

fn apply_look() {
    let Some(style) = LOOK.get() else { return };
    with_web(|w| {
        if let Some(win) = w.window() {
            win.setOverrideUserInterfaceStyle(style);
        }
    });
}

/// 整页一层滚、顶条和底栏浮在上面 ⇒ 系统的滚动条默认从屏顶画到屏底,头尾压在两条栏上。让它只走中间露出来的那段。
pub fn rail(top: f64, bottom: f64) {
    RAIL.set((top, bottom));
    apply_rail();
}

fn apply_rail() {
    let (top, bottom) = RAIL.get();
    with_web(|w| {
        let scroll: Retained<UIScrollView> = unsafe { msg_send![w, scrollView] };
        scroll.setVerticalScrollIndicatorInsets(UIEdgeInsets { top, left: 0.0, bottom, right: 0.0 });
    });
}

/// 状态栏压在顶条上:顶条是深的(`top`)就用浅字。⛔ 不能只跟明暗走 —— 花青·深那套白天的顶条也是深的。
pub fn bar(top: bool) {
    BAR.set(if top { UIStatusBarStyle::LightContent } else { UIStatusBarStyle::DarkContent });
    apply_bar();
}

fn apply_bar() {
    HOST.with_borrow(|h| {
        if let Some(h) = h {
            h.setNeedsStatusBarAppearanceUpdate();
        }
    });
}

pub fn haptic() {
    let mtm = MainThreadMarker::new().expect("要在主线程上");
    #[allow(deprecated)] // 接它班的那支要 iOS 17.5,我们从 16.4 起
    let g = UIImpactFeedbackGenerator::initWithStyle(UIImpactFeedbackGenerator::alloc(mtm), UIImpactFeedbackStyle::Medium);
    g.impactOccurred();
}

/// 整个目录不进备份。⛔ 失败要响亮:静默 = 换一台手机恢复之后,两台长着同一个设备身份。
pub fn keep_out_of_backup(dir: &Path) -> Result<(), String> {
    let url = NSURL::fileURLWithPath_isDirectory(&NSString::from_str(&dir.to_string_lossy()), true);
    let yes = NSNumber::new_bool(true);
    unsafe { url.setResourceValue_forKey_error(Some(&yes), NSURLIsExcludedFromBackupKey) }.map_err(|e| e.localizedDescription().to_string())?;
    let mut got: Option<Retained<AnyObject>> = None;
    unsafe { url.getResourceValue_forKey_error(&mut got, NSURLIsExcludedFromBackupKey) }.map_err(|e| e.localizedDescription().to_string())?;
    let on: Bool = got.map(|v| unsafe { msg_send![&*v, boolValue] }).unwrap_or(Bool::NO);
    if on.as_bool() { Ok(()) } else { Err("写完再读还是没标上".into()) }
}
