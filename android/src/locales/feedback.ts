// 反馈(#154,android/src/feedback.ts;鸿蒙、iPhone 同一份):设置页最上面那一行与它那一页。
// 电脑那半键名同族(src/locales/feedback.ts),说法按各自的操作走。
// ⚠ 邮箱地址**不在这里** —— 它是 android/index.html 那个 input 的 value(唯一出处),复制钮读的也是它。
import { defineMessages } from "./entry";
export const feedback = defineMessages({
  "feedback.title": { zh: "反馈", en: "Feedback" },
  "feedback.sub": { zh: "哪里不对、想要什么,写几句。作者会看,也会让境外的 AI 助手帮着看。", en: "What went wrong, or what you’d like. The author reads it, with help from an AI assistant." },
  "feedback.placeholder": { zh: "比如:点了「记下」没反应", en: "For example: I tapped Save and nothing happened" },
  "feedback.addPic": { zh: "加图", en: "Add picture" },
  "feedback.picMax": { zh: "最多贴 {n} 张图", en: "Up to {n} pictures" },
  "feedback.picFailed": { zh: "这张图打不开:{error}", en: "Couldn’t open that picture: {error}" },
  "feedback.picRemove": { zh: "去掉这张图", en: "Remove this picture" },
  "feedback.scene": { zh: "带上这台设备的情况", en: "Include details about this device" },
  "feedback.sceneSub": { zh: "版本、系统、刚才点过的几步。没有你记的内容。", en: "Version, system and your last few steps. Nothing you wrote." },
  "feedback.sceneShow": { zh: "看看都有什么", en: "See what’s included" },
  "feedback.foot": { zh: "回信会显示在这一页,不用留联系方式。", en: "Replies show up on this page. No contact details needed." },
  "feedback.send": { zh: "发送", en: "Send" },
  "feedback.sending": { zh: "正在发…", en: "Sending…" },
  "feedback.sent": { zh: "收到了,谢谢。", en: "Got it, thank you." },
  "feedback.offline": { zh: "没发出去:连不上。写的还在,过会儿再点「发送」。", en: "Not sent: no connection. What you wrote is still here; try Send again later." },
  "feedback.busy": { zh: "没发出去:服务器这会儿收不下。写的还在,过会儿再点「发送」。", en: "Not sent: the server can’t take it right now. What you wrote is still here; try Send again later." },
  "feedback.listTitle": { zh: "发过的", en: "Sent" },
  "feedback.waiting": { zh: "还没回", en: "No reply yet" },
  "feedback.unread": { zh: "有回信", en: "New reply" },
  "feedback.reply": { zh: "回信", en: "Reply" },
  "feedback.askFailed": { zh: "没问到有没有回信:连不上。", en: "Couldn’t check for replies: no connection." },
  "feedback.gotReply": { zh: "作者回了你的反馈", en: "The author replied to your feedback" },
  "feedback.see": { zh: "去看看", en: "See it" },
  "feedback.tell": { zh: "告诉作者", en: "Tell the author" },
  "feedback.mail": { zh: "也可以发邮件。想注销同步账户,也发到这里。", en: "Email works too. To close your sync account, write here as well." },
  "feedback.copy": { zh: "复制", en: "Copy" },
  "feedback.copied": { zh: "邮箱地址已复制", en: "Email address copied" },
  "feedback.copyFailed": { zh: "复制失败,请长按选中文字手动复制", en: "Copy failed; long-press to select the text and copy it by hand" },
});
