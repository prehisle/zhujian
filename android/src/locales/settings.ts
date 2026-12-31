// 设置面里自带前缀的文案:「语言」(358 第②笔)与各入口行的摘要。
//
// 语言族的键名与桌面 src/locales/settings.ts 同名同义(两端说的是同一件事),但**值刻意
// 可以各说各的**:桌面提的是「窗口会重新加载」,手机是「本页会重新载入」——故不进 CROSS_END_KEYS
// (那张表只列真该逐字相同的筛选 pill,CLAUDE.md 的「门禁停止扩张线」)。
import { defineMessages } from "./entry";

export const settings = defineMessages({
  // 159 / W3 Q7(WM-16 / X-08):设置里那一行「空间…」(开的是同步页那同一页)。
  "settings.spacesTitle": { zh: "空间", en: "Spaces" },
  // 906:设置首页入口行右边那句摘要(index.html `.set-row`,main.ts paintSettingsSummaries)与二级页顶上那枚返回钮的读屏名。
  "settings.back": { zh: "返回设置", en: "Back to Settings" },
  "settings.sumSpaces": { zh: "{n} 个", en: "{n}" },
  "settings.sumRemindOn": { zh: "每天 {time}", en: "Daily at {time}" },
  "settings.sumRemindOff": { zh: "关着", en: "Off" },
  "settings.sumBackupLast": { zh: "上次 {when}", en: "Last {when}" },
  "settings.sumBackupUnset": { zh: "还没设置", en: "Not set up" },
  // 901:设置面长说明的折叠钮(index.html `details.notes`);词与桌面同键同值。
  "settings.notes": { zh: "说明", en: "Details" },
  // 配色(#163)。五套的名字与桌面逐字同(CROSS_END_KEYS)。
  "settings.palette": { zh: "配色", en: "Colors" },
  "settings.paletteSub": { zh: "点一下就换。只影响这台设备。", en: "Tap to switch. This device only." },
  "settings.palZhumo": { zh: "朱墨", en: "Ink" },
  "settings.palHuaqing": { zh: "花青", en: "Indigo" },
  "settings.palHuaqingDeep": { zh: "花青·深", en: "Deep indigo" },
  "settings.palSonglv": { zh: "松绿", en: "Pine" },
  "settings.palCilan": { zh: "瓷蓝", en: "Porcelain" },
  "settings.langTitle": { zh: "语言", en: "Language" },
  // 901(用户拍板,同桌面「每节只留第一句常显」):这一句常显,其余几句一字不动地住进 settings.langMore(节下那只「说明」折叠)。
  "settings.langSub": { zh: "界面用哪种语言。「自动」会跟着系统变。换了以后,这一页会重新加载。", en: "Interface language. Auto follows the system; the page reloads after switching." },
  "settings.langMore": { zh: "只影响这台设备,不会同步。", en: "This device only; it does not sync." },
  "settings.compressTitle": { zh: "压缩大图", en: "Compress large images" },
  // 901(用户拍板,同桌面「每节只留第一句常显」):这一句常显,其余几句一字不动地住进 settings.compressMore(节下那只「说明」折叠)。
  "settings.compressSub": { zh: "平时会保存原图,截图里的小字也看得清。", en: "Off by default: images are saved as-is, so text in screenshots stays sharp." },
  "settings.compressMore": { zh: "打开以后,加图前会把大照片缩小、转成 JPEG,省流量也省空间。但画质会差一些,原图找不回来。长截图不会被压成窄条,已经存好的图也不受影响。只影响这台设备。", en: "When on, large photos are shrunk and re-saved as JPEG when added—less sync traffic and storage, but lossy, and the original can’t be recovered; long screenshots are never squeezed into a thin strip. Images already saved aren’t affected. This device only." },
  "settings.compressOn": { zh: "开", en: "On" },
  "settings.compressOff": { zh: "关", en: "Off" },
  "settings.langAuto": { zh: "自动", en: "Auto" },
  "settings.langZh": { zh: "中文", en: "中文" },
  "settings.langEn": { zh: "English", en: "English" },
});
