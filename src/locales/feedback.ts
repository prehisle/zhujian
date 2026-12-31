// 反馈(#154,src/feedback.ts):侧栏那枚入口、写反馈的浮层、发过的几条与回信。
// 手机那半键名同族(android/src/locales/feedback.ts),说法按各自的操作走(这边能 Ctrl+V 贴图、「这台电脑」),⛔ 别去 CROSS_END_KEYS 登记。
// ⚠ 邮箱地址是 src/feedback.ts 里的 MAIL,**不是文案**:它不随语言变。
import { defineMessages } from "./entry";

export const feedback = defineMessages({
  "feedback.title": { zh: "反馈", en: "Feedback" },
  "feedback.sub": { zh: "哪里用着不顺手,或者想要什么功能,都可以跟我说。每一条我都会看,也会请境外的 AI 助手帮我一起分析。", en: "Something not working, or something you’d like? Tell me. I read every message, with help from an AI assistant." },
  "feedback.placeholder": { zh: "比如:我点了「记下」,但是没反应", en: "For example: I clicked Save and nothing happened" },
  "feedback.addPic": { zh: "加图", en: "Add picture" },
  "feedback.picHint": { zh: "截图可以直接 {mod}+V 贴进来", en: "Paste a screenshot with {mod}+V" },
  "feedback.picMax": { zh: "最多贴 {n} 张图", en: "Up to {n} pictures" },
  "feedback.picFailed": { zh: "这张图打不开:{error}", en: "Couldn’t open that picture: {error}" },
  "feedback.picRemove": { zh: "去掉这张图", en: "Remove this picture" },
  "feedback.scene": { zh: "带上这台电脑的情况", en: "Include details about this computer" },
  "feedback.sceneSub": { zh: "就是版本、系统,还有你刚才点过的几步,方便我找原因。你记的内容不会带上。", en: "Your version, system and last few steps, so I can find the cause. Nothing you wrote is included." },
  "feedback.sceneShow": { zh: "看看都有什么", en: "See what’s included" },
  "feedback.foot": { zh: "我的回信会显示在这里,你不用留联系方式。", en: "Replies show up here. No contact details needed." },
  "feedback.send": { zh: "发送", en: "Send" },
  "feedback.sending": { zh: "正在发…", en: "Sending…" },
  "feedback.sent": { zh: "收到了,谢谢你。", en: "Got it, thank you." },
  "feedback.offline": { zh: "这会儿连不上,没发出去。你写的都还在,等会儿再点一次「发送」就好。", en: "Not sent: no connection. What you wrote is still here; try Send again later." },
  "feedback.busy": { zh: "服务器这会儿有点忙,没发出去。你写的都还在,等会儿再点一次「发送」就好。", en: "Not sent: the server can’t take it right now. What you wrote is still here; try Send again later." },
  "feedback.listTitle": { zh: "发过的", en: "Sent" },
  "feedback.waiting": { zh: "还没回", en: "No reply yet" },
  "feedback.reply": { zh: "回信", en: "Reply" },
  "feedback.askFailed": { zh: "这会儿连不上,还不知道有没有回信。", en: "Couldn’t check for replies: no connection." },
  "feedback.gotReply": { zh: "你发的反馈,我回了", en: "I replied to your feedback" },
  "feedback.see": { zh: "去看看", en: "See it" },
  "feedback.tell": { zh: "去反馈", en: "Send feedback" },
  "feedback.close": { zh: "关闭", en: "Close" },
  "feedback.mail": { zh: "想写邮件也行。要注销同步账户,也发到这个地址:", en: "Or email, also to close your sync account:" },
  "feedback.wechat": { zh: "想直接聊,可以加我的客服微信,看到就回你:", en: "You can also reach me on WeChat:" },
  "feedback.mailTitle": { zh: "会打开你电脑上默认的邮件程序", en: "Opens your default email app" },
  "feedback.mailFailed": { zh: "没能打开邮件程序:{error}。你可以把地址复制下来,用自己的邮箱发。", en: "Couldn’t open an email app: {error}. Copy the address and send from your own mailbox." },
});
