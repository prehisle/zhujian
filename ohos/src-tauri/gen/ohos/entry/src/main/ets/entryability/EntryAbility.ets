import { NativeAbility } from '@ohos-rs/ability'
import Want from '@ohos.app.ability.Want'
import { AbilityConstant, Configuration, ConfigurationConstant } from '@kit.AbilityKit';
import window from '@ohos.window';
import { RouteName as ShellRoute } from '../shell/ZhujianPage';
import { SystemBars } from '../shell/SystemBars';
import { ShellWeb } from '../shell/ZhujianXComponent';
import { NoticeBridge } from '../shell/NoticeBridge';

/**
 * 朱简鸿蒙端的 UIAbility。
 *
 * ⭐ **这个类几乎什么都不做,那是对的** —— 窗口与 WebView 由 `@ohos-rs/ability` 的
 * `NativeAbility` 按 `moduleName` 加载 Rust 那只 .so、再由 tauri 的
 * `#[ability(webview, …)]` 入口接管;ArkTS 侧只负责「把它拉起来」。
 *
 * ⛔ **别照抄 demo 那份的 `registerArkTsCallbacks()`** —— 那是 demo 自己的 Rust↔ArkTS
 * 回调示例(而且 460 实测那条路上 String 参数到 ArkTS 侧是 `null`,病因没隔离)。
 *
 * ⚠ **系统栏那两格只有 ArkTS 碰得到**:`@ohos-rs/ability` 交给 Rust 的 `ArkHelper` 只有
 * `exit` / `createWebview` / `requestPermission` / `getWindowAvoidArea` 四个方法,**没有
 * 系统栏**(type.ets 的 `ArkHelper`)⇒ Rust 侧够不着 `setWindowSystemBarProperties`。
 *
 * ⭐ **页面 → ArkTS 那条路 658 起有了**:`defaultPage = false`,窗口装的是我们自己的
 * `shell/ZhujianPage`(照抄依赖那页 + 给 WebView 挂 `registerJavaScriptProxy`),第一座桥是扫码
 * (`shell/ScanBridge.ets`),第二座是系统栏明暗(`shell/SystemBars.ets`,659)。再要给页面开
 * 一条原生能力就往 `ZhujianXComponent.bridges()` 里加,⛔ 别再开第二种通路。
 */
export default class EntryAbility extends NativeAbility {
  // ⚠ 这个字符串 = Rust 那只 .so 的库名(libzhujian_ohos_lib.so 去掉 lib/.so)。
  // 与 ohos/src-tauri/Cargo.toml 的 `[lib] name` 必须一致,写错 = 装机后白屏、无提示。
  public moduleName: string = "zhujian_ohos_lib"
  // ⛔ false:依赖自带的 MainPage 不装,`onWindowStageCreate` 末尾装我们自己那页(见类头注)。
  public defaultPage: boolean = false;

  // 主窗口。`onConfigurationUpdate` 那条路上没有 windowStage,只能在这里留一手。
  private mainWindow: window.Window | null = null;

  async onCreate(want: Want, launchParam: AbilityConstant.LaunchParam): Promise<void> {
    await super.onCreate(want, launchParam);
  }

  async onWindowStageCreate(windowStage: window.WindowStage): Promise<void> {
    const win = windowStage.getMainWindowSync();
    this.mainWindow = win;
    // 铺满整屏(含状态栏与手势条那两条)。⛔ 别改回 `false`:那样系统按**窗口底色**去画
    // 状态栏与手势条,而窗口底色是白的 ⇒ 上下两条白边(用户面 93,用户拍图报的)。
    // ⭐ **铺满之后让位不用我们操心**:真机实测 ArkWeb 的 `env(safe-area-inset-top)` 给的
    // 就是**状态栏真高**(这台 Mate 60 Pro = 123 物理 px,与 hidumper 报的一致)——
    // ⛔ 别照安卓那条经验推:Chromium 把 safe-area 映到**挖孔**、状态栏恒 0,所以安卓那端
    // 才要 `MainActivity.topInset()` 那座桥(`android/index.html` 里那段脚本);
    // 鸿蒙这端桥不在、那段整个跳过,靠的就是 `env()` 自己,逐像素对齐(用户面 93 实测)。
    await win.setWindowLayoutFullScreen(true);
    await this.applySystemBarContentColor();
    await super.onWindowStageCreate(windowStage);
    // 依赖在 `defaultPage` 下就是这一句(`loadContentByName`),只是页换成带桥的那份。
    await windowStage.loadContentByName(ShellRoute);
  }

  /**
   * 系统栏图标(时钟 / 信号 / 电量 / 手势条)的明暗 —— **冷启首帧那一下**。
   *
   * ⚠ **铺满之前不需要这一格**:那时状态栏坐在**窗口底色(白)**上,深色图标怎么都看得见。
   * 铺满之后它坐在朱简自己的顶栏上 ⇒ 暗色档下深图标压在深底上,时钟基本看不见(93 实测)。
   *
   * 这里只知道**系统**明暗档;朱简自己那三档(自动 / 亮 / 暗)住在 WebView 的 localStorage,
   * 由页面经 `__zhujianSystemBars.setDark()` 那座桥送过来(`shell/SystemBars.ets`,659)。
   * ⇒ 这一格只管页面还没开口之前的首帧;页面一开口(`SystemBars.pageOwned`)就归页面管,
   * 连日夜自动切也不再从这里覆盖(那时是页面的 `prefers-color-scheme` 监听在调桥)。
   *
   * ⚠ `COLOR_MODE_NOT_SET` 按亮色处理 —— 那不是静默默认值,是平台把「没表态」画成亮色。
   */
  private async applySystemBarContentColor(): Promise<void> {
    const win = this.mainWindow;
    if (!win || SystemBars.pageOwned) {
      return;
    }
    const dark = this.context.config.colorMode === ConfigurationConstant.ColorMode.COLOR_MODE_DARK;
    await SystemBars.apply(win, dark, dark);
  }

  onConfigurationUpdate(newConfig: Configuration): void {
    super.onConfigurationUpdate(newConfig);
    // 页面开口之前系统「日夜自动切」走这条路;之后由页面的桥接管(见上)。
    this.applySystemBarContentColor();
    // 系统「字体大小」改了,送进页面(`shell/FontBridge.ets`;页面还没起来时不用送,它起来会自己问)。
    ShellWeb.say(`window.__zhujianTextSize.system(${newConfig.fontSizeScale ?? 1})`);
  }

  /** 朱简开着时点了那条截止提醒:页面接住这枚事件,进看板只看到期的(`android/src/main.ts`)。没开着时点,就照平常打开。 */
  onNewWant(want: Want): void {
    if (want.parameters?.[NoticeBridge.TAP]) {
      ShellWeb.say('window.dispatchEvent(new Event("zhujian-notif-tap"))');
    }
  }
}
