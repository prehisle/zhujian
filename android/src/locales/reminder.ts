// 截止提醒(用户面 39①)手机那半的文案。键名与桌面 `src/locales/reminder.ts` 同名同义,
// **值刻意可以各说各的**(手机多一句「只数当前空间」、少一枚桌面那种表格行名),
// 故不进 CROSS_END_KEYS —— 同 `settings.lang*` 那一族既有的形。
//
// ⚠ **通知正文不在这里** —— 那句话是 `main.dueSoonLate` / `main.dueSoonToday`
// (任务面那枚汇总钮 558 用的同一把尺),⛔ 别在本分片里再造一句「逾期 M · 今天 N」。
import { defineMessages } from "./entry";

export const reminder = defineMessages({
  "reminder.title": { zh: "截止提醒", en: "Due reminder" },
  // 161 / W4 Q9(WM-37 / X-11):①「不开着不响」挪到第一句,并照这一端的实际写:V1986A 真机量过 —— 进程活着、只是切到后台,
  //   过了钟点 4 分钟一条都没有(WebView 的定时拍在后台不走,CDP 都连不进页面);一回到前台 40 秒内补报了那一条。
  //   ②范围照指南与电脑统一成「逾期、今天到期与 {days} 天内到期」——通知那句 158 起本来就带「{days} 天内 K」(main.ts::dueDigest),
  //   是这段说明落下了;响不响仍只看逾期 + 今天。{days} 由 main.ts 的 DUE_SOON_DAYS 注入(⛔ 别写死)。
  // 901(用户拍板,同桌面「每节只留第一句常显」):这一句常显,其余几句一字不动地住进 reminder.more({days} 跟着搬了过去)(节下那只「说明」折叠)。
  "reminder.sub": { zh: "朱简要开在屏幕上才会提醒。切到别的应用、锁了屏,或者关掉了,到时间都不会响;等你回到朱简,今天还没提醒过的话,会补一次。", en: "It only fires while Zhujian is on screen: if you switch to another app, lock the screen, or close Zhujian, nothing fires at that time (when you come back and today's has not gone out yet, it reports once)." },
  "reminder.more": { zh: "每天到了你定的时间会发一条系统通知,告诉你有几张卡片逾期了、几张今天到期、几张 {days} 天内到期,数字和看板上那枚到期按钮一样。没有逾期、也没有今天到期的,那天就不响。只算现在这个空间的。开关和时间每台设备各设各的,不会同步。", en: "At the set time each day, one system notification reports cards overdue, due today, and due within {days}d, the same line as the due button on the Boards page. It only fires when something is overdue or due today, at most once a day. Counts the current space only. The switch and time are per-device and never synced." },
  "reminder.on": { zh: "开", en: "On" },
  "reminder.off": { zh: "关", en: "Off" },
  "reminder.everyDay": { zh: "每天", en: "Daily at" },
  "reminder.test": { zh: "试一条", en: "Send test" },
  "reminder.testSent": { zh: "发出去了,下拉看看通知栏里有没有", en: "Sent, pull down to check your notifications" },
  "reminder.testEmpty": { zh: "现在没有逾期或今天到期的卡片", en: "No cards due today or overdue right now" },
  "reminder.saved": { zh: "已保存,每天 {time} 报一次", en: "Saved, daily at {time}" },
  "reminder.notifTitle": { zh: "截止提醒", en: "Due reminder" },
  "reminder.spaceLine": { zh: "「{name}」{sum}", en: "{name}: {sum}" },
  "reminder.permDenied": { zh: "系统没让朱简发通知。去系统「设置 → 应用 → 朱简 → 通知」里打开就行", en: "Notifications are not allowed. Turn them on in Settings › Apps › Zhujian › Notifications" },
});
