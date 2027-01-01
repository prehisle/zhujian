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
  "shell.gateUpgradePre": { zh: "这台上的内容是用更高版本的朱简存的,现在装的版本低了。请到 App Store 更新。最新是哪一版,官网", en: "What's on this device was saved by a newer Zhujian than the one installed. Update from the App Store; the latest version number is on" },
  "shell.gateUpgradePost": { zh: "上写着。更新好就能接着用。", en: ". After updating, you can carry on." },
  "shell.gateUpgradeFine": { zh: "别删掉朱简重装。一删,这些新记的内容就永久没了。", en: "Don't delete and reinstall Zhujian. That would permanently remove these newer notes." },
  "shell.gateRetryFine": { zh: "别删掉朱简,重新打开就会恢复。", en: "Don't delete Zhujian. Opening it again will recover." },
  "shell.gateRepairPre": { zh: "你记的内容都还在,是这一版朱简更新数据时出了问题。请到 App Store 更新到最新版再试。最新是哪一版,官网", en: "Your notes are all still here; this version of Zhujian hit a problem while updating its data. Update from the App Store and try again. The latest version number is on" },
  "shell.gateRepairPost": { zh: "上写着。", en: "." },
  "shell.gateRepairFine": { zh: "别删掉朱简重装。毛病出在朱简,不在你记的内容。", en: "Don't delete and reinstall Zhujian. The fault is in the app, not in your notes." },
  "shell.gateResetPre": { zh: "这一版朱简修不了它。请把朱简从这台设备上", en: "This version of Zhujian can't repair it. Please " },
  "shell.gateResetBold": { zh: "删掉", en: "delete Zhujian" },
  "shell.gateResetPost": { zh: ",再从 App Store 装回来,配对一次。", en: " from this device, install it again from the App Store, and pair once." },
  "shell.gateResetFine": { zh: "删掉以后,这台上还没同步到其他设备的内容就永久没了,服务器上也没有完整的一份。所以请先看看另一台装了朱简的设备,确认内容是全的,并且让它联着网,再来删。", en: "Once deleted, anything here that hasn't reached your other devices is gone for good, and the server has no full copy. First check another device with Zhujian, make sure everything is there, and keep it online." },

  // 备份固定放在「文件」应用里那一个文件夹,它跟着应用一起删
  "backup.ceremonyWarn": { zh: "码只存在这台设备上,没有加密,删掉朱简就没了。到时要是没抄下来,你拷到别处的备份就再也打不开。备份文件和备份码要分开收好:谁两样都拿到,就能看到全部内容;开过同步的话,还能改这个账户里的内容。", en: "The code is stored only on this device, unencrypted, and goes when you delete Zhujian. Without a written copy, backups you copied elsewhere can never be opened. Keep the backup files and the code apart: anyone with both can read everything, and if sync is on, change what's in the account too." },
  "backup.ceremonyDone": { zh: "备份码存好了。", en: "Backup code saved." },

  // 只在这台上的那份,删应用就没了;备份也在应用自己的文件夹里 ⇒ 光说「去备份」不够
  "sync.introOff": { zh: "不打开的话,内容只存在这台上,删掉朱简就没了。想留一份,去「设置 → 备份」做一份,再拷到别处。", en: "Without sync, your notes live only on this device and go when you delete the app. To keep a copy, make one in Settings → Backup and copy it elsewhere." },

  "reminder.testSent": { zh: "发出去了。没看见横幅的话,从屏幕顶上往下划,看看通知中心", en: "Sent. If no banner showed, swipe down from the top to check Notification Center" },
  "reminder.permDenied": { zh: "系统没让朱简发通知。去系统的「设置」里找到朱简,在「通知」里打开就行", en: "Notifications are not allowed. Open Settings, find Zhujian, and turn on Notifications" },

  "sync.serverSiteHint": { zh: "从 App Store 或官网装的朱简默认连这台:{host}", en: "Zhujian from the App Store or the website uses this one by default: {host}" },
  "sync.serverStoreHint": { zh: "从国内其他手机应用商店装的朱简默认连这台:{host}", en: "Zhujian from other phone app stores in mainland China uses this one by default: {host}" },
  "docs.skewAskBody": { zh: "这个空间里如果还有设备装着旧版朱简(里面没有「长文」的那种),它会暂停接收这台设备之后的所有改动(不只是长文),升级后自动补齐。", en: "If any device in this space still runs an older Zhujian, one without long-form notes, it will stop receiving all changes from this device (not just long-forms) until it is updated, then catch up automatically." },
} satisfies Partial<Record<MsgKey, { zh: string; en: string }>>;

export const messages = { ...phone, ...here };
