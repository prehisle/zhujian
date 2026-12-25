// mac 屏幕顶上那条菜单。Tauri 自带的那份只有英文 —— 中文系统上夹在一排中文里,点开又中英各半(系统自己添的几项跟着系统走)。
// 照原样排一份、字跟界面语言;改语言 = 整条重建一次,没有要留住的状态。
//
// ⛔「编辑」那几项不能省:mac 上 Cmd+C / V / X / A / Z 就是这条菜单给的,拿掉就全没了。
// 字写在这儿、不进前端字典(「Rust 侧不翻」的例外):只有 mac 编得到这一份,中英挨着写反而少一处要对的地方。

use objc2_foundation::NSLocale;
use tauri::menu::{AboutMetadata, Menu, PredefinedMenuItem as Item, Submenu, HELP_SUBMENU_ID, WINDOW_SUBMENU_ID};
use tauri::{AppHandle, Wry};

/// 刚启动、页面还没载入时先按系统语言摆上(同 src/i18n.ts 的「自动」那一档);界面语言另选过的,捕获窗一载入就经
/// `set_tray_words` 换过来。不先摆 ⇒ 头几秒顶上是 Tauri 自带的那条英文菜单。
pub fn at_launch(app: &AppHandle) -> tauri::Result<Menu<Wry>> {
    let system = NSLocale::preferredLanguages().firstObject().map(|l| l.to_string());
    build(app, system.is_some_and(|l| l.starts_with("zh")))
}

pub fn build(app: &AppHandle, zh: bool) -> tauri::Result<Menu<Wry>> {
    let w = |z: &'static str, e: &'static str| if zh { z } else { e };
    let name = w("朱简", "Zhujian");
    let about = AboutMetadata {
        name: Some(name.into()),
        version: Some(app.package_info().version.to_string()),
        ..Default::default()
    };
    let line = || Item::separator(app);
    Menu::with_items(
        app,
        &[
            // 这一栏的题目系统不看我们给的,它显示软件名(macos/*.lproj)。
            &Submenu::with_items(
                app,
                name,
                true,
                &[
                    &Item::about(app, Some(w("关于朱简", "About Zhujian")), Some(about))?,
                    &line()?,
                    &Item::services(app, Some(w("服务", "Services")))?,
                    &line()?,
                    &Item::hide(app, Some(w("隐藏朱简", "Hide Zhujian")))?,
                    &Item::hide_others(app, Some(w("隐藏其他", "Hide Others")))?,
                    &Item::show_all(app, Some(w("全部显示", "Show All")))?,
                    &line()?,
                    &Item::quit(app, Some(w("退出朱简", "Quit Zhujian")))?,
                ],
            )?,
            &Submenu::with_items(app, w("文件", "File"), true, &[&Item::close_window(app, Some(w("关闭窗口", "Close Window")))?])?,
            &Submenu::with_items(
                app,
                w("编辑", "Edit"),
                true,
                &[
                    &Item::undo(app, Some(w("撤销", "Undo")))?,
                    &Item::redo(app, Some(w("重做", "Redo")))?,
                    &line()?,
                    &Item::cut(app, Some(w("剪切", "Cut")))?,
                    &Item::copy(app, Some(w("拷贝", "Copy")))?,
                    &Item::paste(app, Some(w("粘贴", "Paste")))?,
                    &Item::select_all(app, Some(w("全选", "Select All")))?,
                ],
            )?,
            &Submenu::with_items(app, w("显示", "View"), true, &[&Item::fullscreen(app, Some(w("进入全屏幕", "Enter Full Screen")))?])?,
            &Submenu::with_id_and_items(
                app,
                WINDOW_SUBMENU_ID,
                w("窗口", "Window"),
                true,
                &[
                    &Item::minimize(app, Some(w("最小化", "Minimize")))?,
                    &Item::maximize(app, Some(w("缩放", "Zoom")))?,
                ],
            )?,
            &Submenu::with_id_and_items(app, HELP_SUBMENU_ID, w("帮助", "Help"), true, &[])?,
        ],
    )
}
