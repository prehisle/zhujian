// android/src/comments.ts(条目留言:卡上徽章 + 屏底留言层)的文案分片。
import { defineMessages } from "./entry";

export const comments = defineMessages({
  "comments.badgeAria": { zh: "看留言", en: "View comments" },
  "comments.badgeAriaUnread": { zh: "有新留言", en: "New comments" },
  "comments.loading": { zh: "读取中…", en: "Loading…" },
  // 157 G4 / P4:留言不进回收站,那一下是永久的 ⇒ 钮上就叫「销毁」(此前钮叫「删除」、确认钮才叫「销毁」)。
  "comments.destroy": { zh: "彻底删除", en: "Delete forever" },
  "comments.moreAria": { zh: "这条留言的更多操作", en: "More for this comment" },
  "comments.empty": { zh: "还没有留言。", en: "No comments yet." },
  "comments.loadFailed": { zh: "没能读出留言", en: "Couldn't load the comments" },
  "comments.destroyQ": { zh: "彻底删除这条留言?它不进回收站,删了就找不回来了", en: "Delete this comment forever? It doesn't go to Trash and can't be recovered" },
  "comments.destroyYes": { zh: "彻底删除", en: "Delete forever" },
  "comments.hostGone": { zh: "这条已经不在了,留言也收起来了", en: "That item is gone, the comments sheet was closed" },
});
