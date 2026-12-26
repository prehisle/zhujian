// 说法接缝:同一件事,在 iPhone 上要换个说法的那几句。键名照旧、只换字;没列的一律用手机那一份字典。
// 由 `ios/vite.config.ts` 换进共用那棵树(`android/src/i18n.ts` 里那句 `from "./locales"`)。
//
// 列进来的只有三种:
// ① 照着做会出事的:在 iPhone 上「清除数据」= 把应用删掉,而删掉就什么都没了 ⇒ 开不了机那几页要改口;
// ② 系统里的路径、手势不一样的;
// ③ 点了别的手机系统、别的手机商店名字的:苹果不许应用和商店页里出现(审核指南 2.3.10)。
import { messages as phone } from "../../android/src/locales";

export type MsgKey = keyof typeof phone;

const here = {
  // 数据比程序新 / 升级数据时出错 / 数据坏了。中间那个粗体的 zhujian.app 写死在页面里,前后两句要接得上。
  "shell.gateUpgradePre": { zh: "本机数据由更新版本的朱简创建,当前装的是旧版:请到 App Store 更新。最新是哪一版,官网", en: "This device's data was created by a newer Zhujian and the installed version is older. Update it in the App Store. The latest version number is on" },
  "shell.gateUpgradePost": { zh: "上写着。更新完数据就能接着用。", en: "if you want to check. Your data will work again after the update." },
  "shell.gateUpgradeFine": { zh: "不要删掉朱简重装。那样会把这些较新的记录永久删掉。", en: "Do not delete the app and install it again. That would permanently delete those newer records." },
  "shell.gateRetryFine": { zh: "不要删掉朱简。重试即可恢复。", en: "Do not delete the app. Retrying is enough." },
  "shell.gateRepairPre": { zh: "记录数据完好,是这一版朱简升级数据时出了问题:请到 App Store 更新到最新版再试。最新是哪一版,官网", en: "Your records are intact; this version of Zhujian ran into trouble upgrading them. Update to the latest version in the App Store and try again. The latest version number is on" },
  "shell.gateRepairPost": { zh: "上写着。", en: "if you want to check." },
  "shell.gateRepairFine": { zh: "不要删掉朱简重装。问题在程序,不在你的记录。", en: "Do not delete the app. The problem is in the program, not in your records." },
  "shell.gateResetPre": { zh: "本版本不修复受损数据:请把朱简从这台设备上", en: "This version does not repair damaged data. You need to" },
  "shell.gateResetBold": { zh: "删掉", en: "delete Zhujian" },
  "shell.gateResetPost": { zh: ",再从 App Store 装回来、重新配对。", en: " from this device, install it again from the App Store, and pair it." },
  "shell.gateResetFine": { zh: "删掉之后,本机尚未被其他设备实际接收的记录将永久丢失;服务器不是完整备份。请先在另一台装有朱简的设备上确认数据完整、并保持它在线,再删。", en: "After that, any records this device has not actually delivered to another device are lost for good; the server is not a full backup. Check on another device with Zhujian that your data is complete and keep it online before you delete." },

  // 备份固定放在「文件」应用里那一个文件夹,它跟着应用一起删
  "backup.ceremonyWarn": { zh: "这串码只存在这台设备上。删掉朱简,它就没了;到那时,你拷到别处的备份没抄下码就永远打不开。", en: "This code is stored only on this device. Deleting Zhujian erases it; after that, any backups you copied elsewhere can never be opened unless you wrote the code down." },
  "backup.ceremonyDone": { zh: "备份码已保存。", en: "Backup code saved." },
  "backup.footCode": { zh: "备份码保存在这台设备上(明文),删掉朱简会把它抹掉,抄下来的那份就是唯一的了。", en: "The backup code is stored on this device in plain text and is erased if you delete Zhujian, leaving your written copy as the only one." },

  // 只在这台上的那份,删应用就没了;备份也在应用自己的文件夹里 ⇒ 光说「去备份」不够
  "sync.introOff": { zh: "同步是可选的:不开,记的东西只存在这台设备上,删掉朱简就没了(想留一份,在 设置 → 备份 做一份,再拷到别处)。开了之后,内容先在这台上加密再发出去,服务器读不到。", en: "Sync is optional. Without it, your notes live only on this device and are gone if you delete Zhujian (to keep a copy, make a backup under Settings → Backup and copy it somewhere else). With it, content is encrypted on this device before it leaves, and the server can't read it." },

  "reminder.testSent": { zh: "已发送。没看见横幅,就从屏幕顶上往下划,看通知中心", en: "Sent. If no banner appears, swipe down from the top of the screen to check your notifications" },
  "reminder.permDenied": { zh: "系统没允许朱简发通知:打开系统的「设置」,找到朱简,在「通知」里打开", en: "Notifications are not allowed. Open the Settings app, find Zhujian, and turn them on under Notifications" },

  "sync.serverSiteHint": { zh: "从 App Store 或官网装的朱简默认连这台:{host}", en: "Zhujian from the App Store or the website uses this one by default: {host}" },
  "sync.serverStoreHint": { zh: "从国内其他手机应用商店装的朱简默认连这台:{host}", en: "Zhujian from other phone app stores in mainland China uses this one by default: {host}" },
  "docs.skewAskBody": { zh: "这个空间里如果还有设备装着旧版朱简(里面没有「长文」的那种),它会暂停接收这台设备之后的所有改动(不只是长文),升级后自动补齐。", en: "If any device in this space still runs an older Zhujian, one without long-form notes, it will stop receiving all changes from this device (not just long-forms) until it is updated, then catch up automatically." },
} satisfies Partial<Record<MsgKey, { zh: string; en: string }>>;

export const messages = { ...phone, ...here };
