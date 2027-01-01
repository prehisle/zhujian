// 分片:item-comments.ts(comments.*)与 search.ts(search.*)的文案;键前缀 =
// 来源 ts 文件名(全局唯一,跨分片不许撞)。
import { defineMessages } from "./entry";

export const comments = defineMessages({
  "comments.badgeTitle": { zh: "看留言", en: "View comments" },
  "comments.badgeTitleUnread": { zh: "有新留言", en: "New comments" },
  "comments.title": { zh: "留言", en: "Comments" },
  "comments.closeTitle": { zh: "关闭(Esc)", en: "Close (Esc)" },
  "comments.loadMore": { zh: "加载更多", en: "Load more" },
  "comments.inputPlaceholder": { zh: "写句话…", en: "Say something…" },
  "comments.send": { zh: "记下", en: "Send" },
  // 157 G4 / P4:留言不进回收站,钮上就叫「销毁」(键名照旧,命名铁律)。
  "comments.delete": { zh: "彻底删除", en: "Delete forever" },
  "comments.deleteTitle": { zh: "彻底删除这条留言", en: "Delete this comment forever" },
  "comments.confirmDestroy": { zh: "彻底删除?不进回收站", en: "Delete forever? It skips the trash" },
  "comments.destroy": { zh: "彻底删除", en: "Delete forever" },
  "comments.cancel": { zh: "取消", en: "Cancel" },
  "comments.empty": { zh: "还没有留言。", en: "No comments yet." },
  "search.title": { zh: "搜索", en: "Search" },
  "search.inputPlaceholder": { zh: "搜索,多个词用空格隔开…", en: "Search… separate words with spaces" },
  "search.clear": { zh: "清空", en: "Clear" },
  "search.statusIdeas": { zh: "随记", en: "Notes" },
  "search.statusTrash": { zh: "回收站", en: "Trash" },
  "search.statusTask": { zh: "卡片", en: "Cards" },
  "search.statusSealed": { zh: "归档", en: "Archive" },
  "search.statusDoc": { zh: "长文", en: "Long-form" },
  // W3 159 / Q12(WD-31):回收站里的命中说清原来是什么。
  "search.statusTrashKind": { zh: "回收站 · {kind}", en: "Trash · {kind}" },
  // W3 159 / A4(WD-02):只在改过的旧版本里命中 —— 结果卡上一枚、落点卡上一句。
  "search.oldVersionHit": { zh: "在以前改过的版本里", en: "In an earlier version" },
  "search.landedOld": { zh: "你搜的词在这条以前的版本里,在 ⋯ 菜单的「历史」里能看到。", en: "The words you searched for are in an earlier version of this one — see “History” in the ⋯ menu." },
  "search.landedOldTrash": { zh: "你搜的词在这条以前的版本里,还原后在 ⋯ 菜单的「历史」里能看到。", en: "The words you searched for are in an earlier version of this one — restore it, then see “History” in the ⋯ menu." },
  "search.failed": { zh: "这次没搜成", en: "The search didn't work" },
  // 898 W3:只有一个空间时说 idleTitleOne(不提「当前空间」);有多个空间才说下面那句。
  "search.idleTitleOne": { zh: "在所有内容里找", en: "Search everything" },
  "search.idleTitle": { zh: "在这个空间里找", en: "Search everything in this space" },
  "search.idleHint": { zh: "随记、长文、卡片、归档、回收站,还有改过的旧版本,都会一起搜。", en: "Notes, long-form, cards, the archive, the trash and past versions are all searched." },
  "search.noMatch": { zh: "没有找到「{q}」", en: "No matches for “{q}”" },
  "search.noMatchDetail": { zh: "换个词,或者少打几个字试试。", en: "Try another word, or fewer letters." },
  "search.matchCount": { zh: "找到 {n} 条", en: "{n} found" },
});
