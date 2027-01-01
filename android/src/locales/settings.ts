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
  // 配色(#163)。五套的名字与桌面逐字同(CROSS_END_KEYS)。
  "settings.palette": { zh: "配色", en: "Colors" },
  "settings.palZhumo": { zh: "朱墨", en: "Ink" },
  "settings.palHuaqing": { zh: "花青", en: "Indigo" },
  "settings.palHuaqingDeep": { zh: "花青·深", en: "Deep indigo" },
  "settings.palSonglv": { zh: "松绿", en: "Pine" },
  "settings.palCilan": { zh: "瓷蓝", en: "Porcelain" },
  "settings.langTitle": { zh: "语言", en: "Language" },
  // 901(用户拍板,同桌面「每节只留第一句常显」):这一句常显,其余几句一字不动地住进 settings.langMore(节下那只「说明」折叠)。
  "settings.compressTitle": { zh: "压缩大图", en: "Compress large images" },
  "settings.compressSub": { zh: "打开以后,大照片会缩小再存,省流量也省空间;画质会差一些,原图找不回来。", en: "When on, large photos are shrunk before saving, which saves data and space. They lose some quality, and the originals can't be recovered." },
  "settings.compressOn": { zh: "开", en: "On" },
  "settings.compressOff": { zh: "关", en: "Off" },
  "settings.langAuto": { zh: "自动", en: "Auto" },
  "settings.langZh": { zh: "中文", en: "中文" },
  "settings.langEn": { zh: "English", en: "English" },
  "settings.localOnly": { zh: "上面这几样只影响这台设备,不会同步。", en: "These apply to this device only and don't sync." },
});
