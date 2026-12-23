//! 微软商店版(#128)。与官网版是**同一只 exe**,启动时自己认出「我是不是从商店的安装包里跑起来的」。
//! 只有三样不同,别的一律照旧:
//! - **更新**:商店的规矩是装和更新都只许经过它 ⇒ 前端一处都不查(`src/update.ts`);
//! - **开机启动**:包里往注册表 Run 键写的那一格,系统看不见(#123 实测)⇒ 走清单里登记的那一格
//!   (`StartupTask`);开机那趟照样带 `--autostart`,也是清单给的;
//! - **系统通知**:系统按包的名字认人,通知插件报的 `app.zhujian.notebook` 在这种装法下没登记过 ⇒ 自己发。
//!
//! 笔记仍在 `%APPDATA%\app.zhujian.notebook`(清单关掉了写文件的隔离),两种装法读的是同一份。
//! 清单 = `src-tauri/msix/AppxManifest.xml`,打包 = `scripts/build-msix.mjs`(两处要对得上的字它会核)。

use windows::core::{h, Result, HSTRING};
use windows::ApplicationModel::{StartupTask, StartupTaskState};
use windows::Data::Xml::Dom::XmlDocument;
use windows::Win32::Foundation::{APPMODEL_ERROR_NO_PACKAGE, ERROR_INSUFFICIENT_BUFFER};
use windows::Win32::Storage::Packaging::Appx::GetCurrentPackageFullName;
use windows::UI::Notifications::{ToastNotification, ToastNotificationManager};

/// 清单里开机启动那一格的名字。
const STARTUP_TASK: &str = "ZhujianAutostart";

/// 这个进程是不是从安装包(商店版)里跑起来的。只问「有没有包名」,不取包名 ⇒ 有包时恒是「缓冲区太小」。
pub fn packaged() -> bool {
    let mut len = 0;
    match unsafe { GetCurrentPackageFullName(&mut len, None) } {
        ERROR_INSUFFICIENT_BUFFER => true,
        APPMODEL_ERROR_NO_PACKAGE => false,
        other => panic!("GetCurrentPackageFullName: {other:?}"),
    }
}

/// 开机启动此刻开着没有。⛔ 与 `set_autostart` 一样别在主线程上调:这几个系统接口是等异步结果的。
pub fn autostart() -> Result<bool> {
    Ok(is_on(startup_task()?.State()?))
}

/// 开 / 关开机启动,返回改后系统那一格的读数。`None` = 没打开:用户(或这台电脑的管理员)在系统里把它关掉了,
/// 程序自己打不开,得去系统设置里开。
pub fn set_autostart(on: bool) -> Result<Option<bool>> {
    let task = startup_task()?;
    if !on {
        task.Disable()?;
        return Ok(Some(is_on(task.State()?)));
    }
    let state = task.RequestEnableAsync()?.get()?;
    let blocked = matches!(state, StartupTaskState::DisabledByUser | StartupTaskState::DisabledByPolicy);
    Ok((!blocked).then_some(is_on(state)))
}

fn startup_task() -> Result<StartupTask> {
    StartupTask::GetAsync(&HSTRING::from(STARTUP_TASK))?.get()
}

fn is_on(state: StartupTaskState) -> bool {
    matches!(state, StartupTaskState::Enabled | StartupTaskState::EnabledByPolicy)
}

/// 发一条系统通知,署名是这个包自己。
pub fn notify(title: &str, body: &str) -> Result<()> {
    let xml = XmlDocument::new()?;
    xml.LoadXml(h!(
        r#"<toast><visual><binding template="ToastGeneric"><text/><text/></binding></visual></toast>"#
    ))?;
    let texts = xml.GetElementsByTagName(h!("text"))?;
    texts.Item(0)?.SetInnerText(&HSTRING::from(title))?;
    texts.Item(1)?.SetInnerText(&HSTRING::from(body))?;
    ToastNotificationManager::CreateToastNotifier()?.Show(&ToastNotification::CreateToastNotification(&xml)?)
}

#[cfg(test)]
mod tests {
    /// 官网版走的就是这一格:不在包里 ⇒ `false`(也证系统给的是认得的那个错误码,没有走到 panic)。
    #[test]
    fn a_plain_process_is_not_packaged() {
        assert!(!super::packaged());
    }
}
