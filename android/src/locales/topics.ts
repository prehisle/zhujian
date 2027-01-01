// android/src/topics.ts(标签面:排序拖手柄 + 类型编辑 + 改名 + 颜色 + 新建)的文案分片。
import { defineMessages } from "./entry";

export const topics = defineMessages({
  "topics.loading": { zh: "读取中…", en: "Loading…" },
  "topics.loadFailed": { zh: "没能读出标签:{error}", en: "Could not load tags: {error}" },
  "topics.empty": { zh: "还没有标签。点上面的「+ 新建标签」建一个,或者直接在卡片上打。", en: "No tags yet. Tap “+ New tag” above to create one, or tag an item on its card." },
  "topics.kindPh": { zh: "类型,比如「人名」", en: "Kind (e.g. Person)" },
  "topics.kindSave": { zh: "保存", en: "Save" },
  "topics.kindClear": { zh: "去掉", en: "Remove" },
  "topics.kindAdd": { zh: "+ 类型", en: "+ Kind" },
  // 159(W3 Q12,WM-30):类型框下一行小字说它是干什么的。
  "topics.kindHint": { zh: "类型是给标签归归类,比如「人名」。填了以后,随记和看板的【筛选】里就能按类型筛;不填也行。", en: "A kind groups tags (e.g. Person); Filter on Notes and the board can then narrow by kind. Leave it empty for none." },
  "topics.dragHint": { zh: "拖动调整顺序", en: "Drag to reorder" },
  // 行上的计数(159 / W3 Q12,WM-27 / X-11):照桌面分开写,可见中文与桌面那两句同(键空间各自独立)。
  "topics.counts": { zh: "{ideas} 条随记 · {tasks} 张卡片", en: "{ideas} {ideas|note|notes} · {tasks} {tasks|card|cards}" },
  "topics.countsDocs": { zh: "{ideas} 条随记 · {docs} 篇长文 · {tasks} 张卡片", en: "{ideas} {ideas|note|notes} · {docs} long-form · {tasks} {tasks|card|cards}" },
  "topics.kindSet": { zh: "类型存好了", en: "Kind saved" },
  "topics.kindCleared": { zh: "已去掉类型", en: "Kind removed" },
  // 改名(514):点名字进编辑态。⛔ 键空间与桌面独立(两份字典),别去和 src/locales 对齐。
  "topics.renameHint": { zh: "点一下改名", en: "Tap to rename" },
  "topics.renamePh": { zh: "标签名", en: "Tag name" },
  "topics.renameSave": { zh: "保存", en: "Save" },
  "topics.renameCancel": { zh: "取消", en: "Cancel" },
  "topics.renamed": { zh: "已改名", en: "Renamed" },
  // 159(W3 A13):新建 / 改名空着点「建」「存」,框下红字说一声(同桌面那句)。
  "topics.nameRequired": { zh: "先写标签名", en: "Write a tag name first" },
  // 颜色(user-44 第二刀):点行内色点开调色板,点色块即写。
  "topics.colorHint": { zh: "改颜色", en: "Change color" },
  "topics.colorNone": { zh: "无", en: "None" },
  "topics.colorCancel": { zh: "取消", en: "Cancel" },
  "topics.colorSet": { zh: "已换颜色", en: "Color changed" },
  "topics.colorCleared": { zh: "已去掉颜色", en: "Color removed" },
  // 删除(user-44 第三刀):改名态里的第三枚钮 → 底部两拍确认条。话术要说清
  // core 的真语义 —— 只摘标签、条目内容不动(0 挂载用简版,「0 项」是句空话)。
  "topics.deleteBtn": { zh: "删除", en: "Delete" },
  "topics.deleteQ": { zh: "删除标签「{name}」?有 {n} 条会去掉这个标签,内容不动", en: "Delete tag “{name}”? It comes off {n} {n|item|items}; their content stays." },
  "topics.deleteQEmpty": { zh: "删除标签「{name}」?", en: "Delete tag “{name}”?" },
  "topics.deleteYes": { zh: "删除", en: "Delete" },
  "topics.deleted": { zh: "已删除标签", en: "Tag deleted" },
  // 合并(user-44 第四刀):一对一两击 → 底部两拍确认条。159(W3 Q5)起方向与桌面一致、钉死:
  // **先点的留下、后点的并进来**(此前手机先点的是被并掉的,与桌面正好相反)。
  "topics.mergeBtn": { zh: "合并", en: "Merge" },
  "topics.mergePickKeep": { zh: "先点要留下的标签", en: "First tap the tag to keep" },
  "topics.mergePickInto": { zh: "把哪个标签并进「{name}」?点一下它", en: "Fold which tag into “{name}”? Tap it" },
  "topics.mergeCancel": { zh: "取消", en: "Cancel" },
  "topics.mergeQ": { zh: "把「{source}」并进「{target}」?{n} 条会改打「{target}」,「{source}」会删掉", en: "Fold “{source}” into “{target}”? {n} {n|item|items} will re-tag to “{target}”; “{source}” is deleted." },
  "topics.mergeQEmpty": { zh: "把「{source}」并进「{target}」?「{source}」会删掉", en: "Fold “{source}” into “{target}”? “{source}” is deleted." },
  "topics.mergeYes": { zh: "合并", en: "Merge" },
  "topics.merged": { zh: "已合并", en: "Merged" },
  // 新建标签(user-44 第二刀):面头按钮开一行输入框,与改名行同形。
  "topics.newBtn": { zh: "+ 新建标签", en: "+ New tag" },
  "topics.newPh": { zh: "标签名", en: "Tag name" },
  "topics.newSave": { zh: "新建", en: "Create" },
  "topics.newCancel": { zh: "取消", en: "Cancel" },
  "topics.created": { zh: "已建标签", en: "Tag created" },
  // 165 / W5 A20:卡里(随记 / 任务 / 长文)「新标签名」回车或点「新建并打上」建成了说一声(此前一声不吭,看不出挂上没有)。两端同句。
  "topics.createdAdded": { zh: "已建标签「{name}」并打上", en: "Created tag “{name}” and added it" },
  // 同上,同名标签已在(core 不另建,复用那一枚)时那一句。
  "topics.addedExisting": { zh: "已打上标签「{name}」", en: "Added tag “{name}”" },
  // 展开看名下内容(user-44 第五刀):点计数 → 行下摊开随记 + 任务,纯只读。
  // 可见中文与桌面那份逐字同(「随记 N」/「卡片 N」;mbopt 第二波「任务」→「卡片」两端一并改),⛔ 但键空间仍各自独立,别去对齐键名。
  "topics.expandHint": { zh: "点一下,看打了这个标签的内容", en: "Tap to see what’s tagged" },
  "topics.bodyIdeas": { zh: "随记 {n}", en: "Notes {n}" },
  "topics.bodyTasks": { zh: "卡片 {n}", en: "Cards {n}" },
  "topics.bodyNoIdeas": { zh: "还没有随记打这个标签", en: "No notes with this tag yet" },
  "topics.bodyDocs": { zh: "长文 {n}", en: "Long-form {n}" },
  "topics.bodyNoTasks": { zh: "还没有卡片打这个标签", en: "No cards with this tag yet" },
  // 父子层级(user-44 第六刀):父行右侧那枚箭头的读屏名。屏上只有 ▾/▸ 一个字符,
  // 说清「几个」全靠这一句 —— 可见中文与桌面标签视图那两句同(那边是 title 悬停)。
  "topics.kidsExpand": { zh: "展开 {n} 个子标签", en: "Show {n} child {n|tag|tags}" },
  "topics.kidsCollapse": { zh: "收起 {n} 个子标签", en: "Hide {n} child {n|tag|tags}" },
});
