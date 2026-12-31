// 界面长什么颜色:明暗三档(250)+ 五套配色(#163)。
//
// 明暗:自动 / 亮 / 暗。「自动」跟系统——安卓的深色模式常按日夜自动切,
// 手机端最早只有这一档,所以入夜整个 app 自己变暗、用户没得选;亮 / 暗就是那个「我不
// 想跟系统」的出口。
//
// 单一真相源在这里:算出「生效色」(light|dark)写进 <html data-theme>,CSS 只认这个
// 属性——样式里不再自己判 prefers-color-scheme,免得两处判断打架。配色写进 <html data-palette>,
// 名单与存取在 shared/palettes.ts,色值在 shared/palettes.css(都是两端共用的一份)。
// 首帧之前的定色由 index.html 头里那段同规则的内联小脚本负责(晚一帧上色 = 亮暗闪一下)。
//
// 两样都是纯设备本地:localStorage 记忆、**不进同步**。明暗是环境属性不是账户属性(手机夜里要
// 暗、桌面白天要亮),同步过去反而添乱——桌面侧同规矩(src/theme-mode.ts)。
import "../../shared/palettes.css";
import { paintPalette, storedPalette, storePalette, type Palette } from "../../shared/palettes";

export type ThemeMode = "auto" | "light" | "dark";

const KEY = "zhujian.theme";
const media = window.matchMedia("(prefers-color-scheme: dark)");
let mode: ThemeMode = "auto";

/** 系统状态栏/导航栏的图标颜色是原生的,CSS 管不着——锁「暗」而系统仍是浅色时,系统
 *  会继续把时间/信号画成深色顶在深色纸面上(几乎看不见)。桥在 MainActivity.kt(安卓)/
 *  `shell/SystemBars.ets`(鸿蒙,659),同名同形。
 *  桥缺席就是构建出了问题(不是可容忍的降级),验收里直接断言它在。 */
declare global {
  interface Window {
    // `topInset()` 是状态栏高度(设备 px),用户面 83 的原生那半;吃它的是 index.html
    // 头里那段首帧脚本(写 `--sat`),这里只把类型登记在同一处,别在两处各写一份。
    // `dark` = 页面是不是深色(管屏幕底下那条),`top` = 顶条是不是深色(管状态栏,它压在顶条上)。
    __zhujianSystemBars?: { setDark(dark: boolean, top: boolean): void; topInset?(): number; rail?(top: number, bottom: number): void };
    // 冷启首帧底色(161 / W4 A35,WM-18):把**选的档**(不是生效色)交给安卓壳记着,下次冷启时起始窗口 / 窗口底 /
    // WebView 底在页面画出来之前就是对的纸面色(此前先闪约 0.6 秒整屏白)。桥在 MainActivity.kt 的 LaunchTheme。
    // 要的是档不是色:「自动」得让系统那头也跟系统走(MODE_NIGHT_AUTO),只递 dark 布尔就分不出「自动恰好是暗」。
    // 与上面那座同理:桥不在(鸿蒙 / 桌面浏览器里开这页)就跳过 —— 明暗本身照样由 CSS 生效,缺的只是冷启那一瞬。
    __zhujianLaunchTheme?: { remember(mode: ThemeMode): void };
  }
}

function paint(): void {
  const dark = mode === "auto" ? media.matches : mode === "dark";
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  const palette = storedPalette();
  paintPalette(palette);
  window.__zhujianSystemBars?.setDark(dark, dark || palette === "huaqing-deep"); // 花青·深的顶条白天也是深色
  window.__zhujianLaunchTheme?.remember(mode);
}

/** 启动时调一次:接上「自动」档对系统的跟随(首帧的定色内联脚本已做)。 */
export function initTheme(): void {
  const raw = localStorage.getItem(KEY);
  mode = raw === "light" || raw === "dark" ? raw : "auto";
  paint();
  media.addEventListener("change", () => {
    if (mode === "auto") paint(); // 手动选定的亮 / 暗不被系统改
  });
}

export function currentThemeMode(): ThemeMode {
  return mode;
}

export function setThemeMode(next: ThemeMode): void {
  mode = next;
  if (next === "auto") localStorage.removeItem(KEY);
  else localStorage.setItem(KEY, next);
  paint();
}

export function setPalette(next: Palette): void {
  storePalette(next);
  paint();
}
