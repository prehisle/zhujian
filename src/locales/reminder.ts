// 截止提醒(用户面 39 第一版)的文案分片:设置面「截止提醒」一节 + 系统通知正文。
// 通知正文必须走字典 —— 它是用户可见文字,而 Rust 侧诊断串拍板不翻,所以调度与
// 文案都住前端(src/reminder.ts)。「逾期 M · 今天 N」那句复用 board.dueSoonLate /
// board.dueSoonToday(与看板顶栏汇总钮同一把尺;158 G3 / Q10 起整句同钮,见 tasktime.dueSummaryFullLabel)。
import { defineMessages } from "./entry";

export const reminder = defineMessages({
  "reminder.title": { zh: "截止提醒", en: "Due reminder" },
  // 158 G3 / Q10:通知与看板顶栏那枚到期钮说同一句(带「3 天内」);电脑上点通知不会跳转,照实说。
  // W4 Q9 ★①:「应用没开着不会响」挪到第一句(此前埋在四行说明中间);WD-38:「看板顶栏那枚到期钮」换白话。
  // 898 B2:这一句常显,其余几句一字不动地住进 reminder.more(行下那只「说明」折叠)。
  "reminder.sub": { zh: "朱简没开着的时候,不会提醒。", en: "It never fires when the app isn’t running." },
  "reminder.more": { zh: "朱简开着的时候,每天到了你定的时间会发一条系统通知,告诉你有几张卡片逾期了、几张今天到期、几张 {days} 天内到期,数字和看板顶上那枚到期按钮一样。没有逾期、也没有今天到期的,那天就不响。在电脑上点通知不会跳过去,打开看板点那枚按钮,就能只看这些卡片。开关和时间每台设备各设各的,不会同步。", en: "While it is, one system notification a day reports cards overdue, due today, and due within {days}d — the same as the button showing the due count in the board header. It only fires when something is overdue or due today, at most once a day. On a computer, clicking the notification doesn’t jump anywhere; open the board and click that button to see just those cards. The switch and time are per-device and never synced." },
  "reminder.on": { zh: "开", en: "On" },
  "reminder.off": { zh: "关", en: "Off" },
  "reminder.test": { zh: "试一条", en: "Send test" },
  "reminder.testSent": { zh: "发出去了,看看系统通知里有没有", en: "Sent, check your system notifications" },
  "reminder.testEmpty": { zh: "现在没有逾期或今天到期的卡片", en: "No cards due today or overdue right now" },
  "reminder.saved": { zh: "已保存,每天 {time} 报一次", en: "Saved, daily at {time}" },
  "reminder.notifTitle": { zh: "截止提醒", en: "Due reminder" },
  "reminder.spaceLine": { zh: "「{name}」{sum}", en: "{name}: {sum}" },
  "reminder.permDenied": { zh: "系统没让朱简发通知,去系统设置里打开就行", en: "Notifications not permitted. Allow Zhujian notifications in system settings" },
});
