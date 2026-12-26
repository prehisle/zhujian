// 反馈(#154,src/feedback.ts):侧栏那枚入口、写反馈的浮层、发过的几条与回信。
// 手机那半键名同族(android/src/locales/feedback.ts),说法按各自的操作走(这边能 Ctrl+V 贴图、「这台电脑」),⛔ 别去 CROSS_END_KEYS 登记。
// ⚠ 邮箱地址是 src/feedback.ts 里的 MAIL,**不是文案**:它不随语言变。
import { defineMessages } from "./entry";

export const feedback = defineMessages({
  "feedback.title": { zh: "反馈", en: "Feedback" },
  "feedback.sub": { zh: "哪里不对、想要什么,写几句。作者会看,也会让境外的 AI 助手帮着看。", en: "What went wrong, or what you’d like. The author reads it, with help from an AI assistant." },
  "feedback.placeholder": { zh: "比如:点了「记下」没反应", en: "For example: I clicked Save and nothing happened" },
  "feedback.addPic": { zh: "加图", en: "Add picture" },
  "feedback.picHint": { zh: "截图可以直接 {mod}+V 贴进来", en: "Paste a screenshot with {mod}+V" },
  "feedback.picMax": { zh: "最多贴 {n} 张图", en: "Up to {n} pictures" },
  "feedback.picFailed": { zh: "这张图打不开:{error}", en: "Couldn’t open that picture: {error}" },
  "feedback.picRemove": { zh: "去掉这张图", en: "Remove this picture" },
  "feedback.scene": { zh: "带上这台电脑的情况", en: "Include details about this computer" },
  "feedback.sceneSub": { zh: "版本、系统、刚才点过的几步。没有你记的内容。", en: "Version, system and your last few steps. Nothing you wrote." },
  "feedback.sceneShow": { zh: "看看都有什么", en: "See what’s included" },
  "feedback.foot": { zh: "回信会显示在这里,不用留联系方式。", en: "Replies show up here. No contact details needed." },
  "feedback.send": { zh: "发送", en: "Send" },
  "feedback.sending": { zh: "正在发…", en: "Sending…" },
  "feedback.sent": { zh: "收到了,谢谢。", en: "Got it, thank you." },
  "feedback.offline": { zh: "没发出去:连不上。写的还在,过会儿再点「发送」。", en: "Not sent: no connection. What you wrote is still here; try Send again later." },
  "feedback.busy": { zh: "没发出去:服务器这会儿收不下。写的还在,过会儿再点「发送」。", en: "Not sent: the server can’t take it right now. What you wrote is still here; try Send again later." },
  "feedback.listTitle": { zh: "发过的", en: "Sent" },
  "feedback.waiting": { zh: "还没回", en: "No reply yet" },
  "feedback.reply": { zh: "回信", en: "Reply" },
  "feedback.askFailed": { zh: "没问到有没有回信:连不上。", en: "Couldn’t check for replies: no connection." },
  "feedback.gotReply": { zh: "作者回了你的反馈", en: "The author replied to your feedback" },
  "feedback.see": { zh: "去看看", en: "See it" },
  "feedback.tell": { zh: "告诉作者", en: "Tell the author" },
  "feedback.close": { zh: "关闭", en: "Close" },
  "feedback.mail": { zh: "也可以发邮件。想注销同步账户,也发到这里:", en: "Or email, also to close your sync account:" },
  "feedback.mailTitle": { zh: "点了用默认的邮件程序写信", en: "Opens your default email app" },
  "feedback.mailFailed": { zh: "没能打开写信:{error}。地址可以复制下来,在你自己的邮箱里发。", en: "Couldn’t open an email app: {error}. Copy the address and send from your own mailbox." },
});
