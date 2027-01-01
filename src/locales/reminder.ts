// 截止提醒(用户面 39 第一版)的文案分片:设置面「截止提醒」一节 + 系统通知正文。
// 通知正文必须走字典 —— 它是用户可见文字,而 Rust 侧诊断串拍板不翻,所以调度与
// 文案都住前端(src/reminder.ts)。「逾期 M · 今天 N」那句复用 board.dueSoonLate /
// board.dueSoonToday(与看板顶栏汇总钮同一把尺;158 G3 / Q10 起整句同钮,见 tasktime.dueSummaryFullLabel)。
import { defineMessages } from "./entry";

export const reminder = defineMessages({
  "reminder.title": { zh: "截止提醒", en: "Due reminder" },
  // 158 G3 / Q10:通知与看板顶栏那枚到期钮说同一句(带「3 天内」);电脑上点通知不会跳转,照实说。
  // W4 Q9 ★①:「应用没开着不会响」挪到第一句(此前埋在四行说明中间);WD-38:「看板顶栏那枚到期钮」换白话。
  "reminder.sub": { zh: "朱简开着的时候,每天到点发一条系统通知,告诉你有几张卡片逾期、今天到期、{days} 天内到期。", en: "While Zhujian is running, one notification a day tells you how many cards are overdue, due today, or due within {days} {days|day|days}." },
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
