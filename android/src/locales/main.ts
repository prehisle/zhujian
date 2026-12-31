// android/src/main.ts(时间轴卡 / 空态 / 捕获 / 空间面 / 别名 / 全部同步 / 诊断 /
// 关于 / 更新提示 / 启动闸)的文案分片。stage 四态取 ui.*、「图N」取 images.imageN、
// 空间展示名取 api.*——那三处各有单一真相源,这里不另抄。
import { defineMessages } from "./entry";

export const main = defineMessages({
  // 506 起三档是 P 记号(P0 / P1 / P2);903(用户拍)换回「高 / 中 / 低」,同桌面 tasktime.pri*。⛔ 库里仍是 1/2/3。
  "main.prioLow": { zh: "低", en: "Low" },
  "main.prioMid": { zh: "中", en: "Medium" },
  "main.prioHigh": { zh: "高", en: "High" },
  "main.viewImage": { zh: "查看图{n}", en: "View image {n}" },
  "main.deleteImage": { zh: "删除图{n}(保存时生效)", en: "Delete image {n} (takes effect when you save)" },
  "main.undoDeleteImage": { zh: "撤销删除图{n}", en: "Undo deleting image {n}" },
  // 截止角标相对表达(追平桌面 tasktime.today/tomorrow/yesterday/overdueDays/inDays,
  // 键名各按本文件既有的 main.* 前缀,不是同一份字典)。
  "main.dueToday": { zh: "今天", en: "Today" },
  "main.dueTomorrow": { zh: "明天", en: "Tomorrow" },
  "main.dueOverdueDays": { zh: "逾期 {n} 天", en: "{n} {n|day|days} overdue" },
  "main.dueInDays": { zh: "{n} 天后", en: "In {n} {n|day|days}" },
  // 506:角标与桌面 tasktime.priorityChip 逐字同形(903 起读作「优先级·高」)。
  "main.priorityChip": { zh: "优先级·{p}", en: "Priority · {p}" },
  "main.doneAt": { zh: "完成于 {when}", en: "Done {when}" },
  // 长卡折叠那枚钮(用户面 116),与桌面 board.unfold / board.fold 逐字同形;
  // 箭头(▾ / ▴)是方向记号不是文案,拼在代码里、不进字典(同桌面那条)。
  "main.unfold": { zh: "展开", en: "Expand" },
  "main.fold": { zh: "收起", en: "Collapse" },
  "main.completed": { zh: "已完成", en: "Completed" },
  "main.imageGone": { zh: "这张图已经不在了,列表可能刚更新过", en: "That image is gone (the list may have refreshed)" },
  "main.finishDraftFirst": { zh: "先保存或取消正在编辑的内容", en: "Save or cancel what you are editing first" },
  // 124:空页与第一条之后各说一句「记了能干什么」,话同桌面 inbox.emptyIdeasTitle / emptyIdeasHint / teachHint(只把操作换成手机的)。
  "main.emptyIdeas": { zh: "想到什么,先记在这儿", en: "Whatever comes to mind, note it here first" },
  "main.emptyIdeasHint": { zh: "点右下角的 ＋ 就能记。想到要做的事也先记着,回头再转成待办,放进看板。", en: "Tap ＋ at the bottom right. Things to do can be turned into tasks on the board later." },
  "main.teachHint": { zh: "点开一张卡片,可以给它打标签;要做的事,也从那儿转成待办,放进看板。", en: "Tap a card to tag it, or turn it into a task on the board." },
  "main.emptyBooting": { zh: "正在从你的其他设备取回内容…", en: "Fetching your entries from your other devices…" },
  // mbopt R4(用户 2026-11-11 拍):看板不一定管任务(书单 / 话术),卡片的统称一律「卡片」。⛔ 键名不动(命名铁律)。
  // mbopt R3:空态只说**这块看板**的事 ——「转待办」那半句只在默认看板上说(emptyTasksHintPromote;随记转待办落默认看板)。
  "main.emptyTasks": { zh: "还没有卡片。", en: "No cards yet." },
  "main.emptyTasksHint": { zh: "点右下角的 ＋,加一张卡片", en: "Tap ＋ at the bottom right to add a card" },
  // 非默认看板:随记上的入口是「更多… → 放进看板」(有这块看板在 ⇒ 活看板 ≥ 2,那一枚是出的)。
  "main.emptyTasksHintOther": { zh: "点右下角的 ＋ 加一张卡片;也可以打开一条随记,在「更多…」里点「放进看板」", en: "Tap ＋ at the bottom right to add a card, or open a note in Notes and tap “Add to board” under “More…”" },
  "main.emptyTasksHintPromote": { zh: "点右下角的 ＋ 加一张卡片;也可以打开一条随记,点「转待办」", en: "Tap ＋ at the bottom right to add a card, or open a note in Notes and tap “Make a task”" },
  // 165 / W5 Q15(查到手机同病):这块看板一张都没有、它的归档里有 —— 空态补一句,别让唯一那张归档后像是没了(同桌面那句,手机不写「页头」)。
  "main.emptyTasksSealed": { zh: "有 {n} 张已经归档,在「归档」里能看到", en: "{n} {n|card|cards} archived, under Archive" },
  "main.listSep": { zh: "、", en: ", " },
  "main.noMatchText": { zh: "没有找到带「{q}」的{noun}。", en: "No {noun} match “{q}”." },
  "main.noMatchTextIn": { zh: "{scope}没有找到带「{q}」的{noun}。", en: "No {noun} {scope} match “{q}”." },
  "main.scopeTags": { zh: "「{labels}」下", en: "under “{labels}”" },
  "main.scopeUntagged": { zh: "没打标签的里面", en: "without tags" },
  "main.scopeKind": { zh: "「{kind}」类型下", en: "of kind “{kind}”" },
  "main.noUntagged": { zh: "没有不带标签的{noun}。", en: "No untagged {noun}." },
  "main.noneUnderTags": { zh: "「{labels}」下没有{noun}。", en: "No {noun} under “{labels}”." },
  "main.noneUnderKind": { zh: "「{kind}」类型下没有{noun}。", en: "No {noun} of kind “{kind}”." },
  "main.nounIdeas": { zh: "随记", en: "notes" },
  "main.nounTasks": { zh: "卡片", en: "cards" },
  "main.noMatch": { zh: "没有匹配的{noun}。", en: "No {noun} match." },
  // 158 G3 / Q5:手机也叫「列」(同桌面看板的叫法;键名不动)
  "main.stageAxis": { zh: "列", en: "Column" },
  "main.sealAll": { zh: "全部归档", en: "Archive all" },
  // mbopt R4:{col} = 这块看板的完成列名(各块看板各叫各的,⛔ 别写死「已完成」)。
  "main.sealAllQ": { zh: "把「{col}」里的 {n} 张都归档?归档后还能看,但不能删", en: "Archive all {n} in “{col}”? Archived cards can be viewed but not deleted" },
  "main.sealAllYes": { zh: "全部归档", en: "Archive all" },
  "main.sealedAll": { zh: "已归档 {n} 条", en: "Archived {n}" },
  "main.filtersClearedByBack": { zh: "筛选去掉了,再按一次返回就离开", en: "Filters cleared. Press back again to leave" },
  "main.stageAll": { zh: "全部", en: "All" },
  "main.noneUnderStage": { zh: "「{stage}」下没有卡片。", en: "No cards under “{stage}”." },
  // 宽屏看板上空着的那一列(tablet-plan 格 2):列常驻,里面一枚淡虚框。
  "main.boardEmpty": { zh: "空", en: "Empty" },
  // 到期汇总钮那一句(用户面 60-D):与桌面 board.dueSoonToday / board.dueSoonLate **逐字
  // 同形** —— 两端与每日提醒说的是同一件事,措辞不该因端而异(键名照本文件的 main.* 前缀,
  // 两份字典键空间独立)。筛空那句则随本文件既有空态的句读(带句号)。
  // 英文取短(late / in 3d,不写 overdue / within 3d):360 宽上长的那句比那一排宽,会被「选中那一列滚进来」推出左边一截。
  // #161:条上那枚只写「到期 N」(一排里放不下整句);下面几句念给读屏、写在「在筛什么」那一行、还有截止提醒的通知。
  "main.duePill": { zh: "到期", en: "Due" },
  "main.dueSoonToday": { zh: "今天到期 {now}", en: "{now} due today" },
  "main.dueSoonLate": { zh: "逾期 {late} · 今天 {now}", en: "{late} late · {now} today" },
  // 「快到期」那一段(用户面 60-A):与桌面 board.dueSoonNext / board.dueSoonNextOnly
  // 逐字同形。{days} 由 DUE_SOON_DAYS 注入,⛔ 别在这儿写死天数。
  "main.dueSoonNext": { zh: "{days} 天内 {n}", en: "{n} in {days}d" },
  "main.dueSoonNextOnly": { zh: "{days} 天内到期 {n}", en: "{n} due within {days}d" },
  "main.noneDue": { zh: "到期和快到期的卡片,都不在现在的筛选里。", en: "No due or upcoming card matches the current filter." },
  "main.timelineLoadFailed": { zh: "没能读出内容:{error}", en: "Could not load the timeline: {error}" },
  "main.spaceSwitchedDraftDropped": { zh: "已经换了空间,刚才没保存的改动丢掉了", en: "Space switched, unsaved changes were discarded" },
  "main.loading": { zh: "正在载入…", en: "Loading…" },
  "main.spaceNotOnDevice": { zh: "这条在另一个空间里,那个空间不在这台设备上", en: "The space this item belongs to is not on this device" },
  "main.nothingToSave": { zh: "还没写字呢,写点什么再记下", en: "Nothing to save yet, type something first" },
  "main.saved": { zh: "已记下", en: "Saved" },
  "main.storingImages": { zh: "正在存第 {k} 张图,共 {n} 张…", en: "Saving image {k} of {n}…" },
  "main.textBeforeImages": { zh: "先写点文字,图片跟着文字一起记下", en: "Write something first, images are saved along with the text" },
  // 538:句尾那半拆成 {hint} —— 说得准就填具体原因(images.fail*),说不准才填 images.retryHint。
  "main.imagesNotAttached": { zh: "有 {n} 张图没加上{hint}", en: "{n} {n|image|images} could not be attached{hint}" },
  "main.tagsNotAttached": { zh: "有 {n} 个标签没打上", en: "{n} {n|tag|tags} could not be attached" },
  "main.syncTitle": { zh: "同步", en: "Sync" },
  "main.syncTitleSpaced": { zh: "同步 · {name}", en: "Sync · {name}" },
  "main.renameOk": { zh: "确定", en: "OK" },
  "main.renameCancel": { zh: "取消", en: "Cancel" },
  // 161 / W4 Q12(A40 / WP-13):「旧设备身份请告知运营者吊销」是内部说法(运营者是谁、怎么告知都没说)⇒ 换成用户自己做得到的那条路。
  "main.resetWarnSynced": { zh: "这会删掉这台上这个空间的全部内容,删了找不回来。先确认另一台设备上有完整的一份,而且联着网,再继续。重置以后,可以用「加入空间」重新加入,再到一台管理设备的「设备名单」里,把这台原来的那一条移除。", en: "This deletes all data of this space on this device, irreversibly. Make sure another device has a complete copy online before continuing; afterwards you can rejoin via “Join a space”, then remove this device's old identity from Devices on an admin device." },
  // Q12:这一本已不在账户里时(被移出 / 自己退出),重置确认点出「之后在这台记的那几条只在这里」。
  "main.resetWarnGone": { zh: "这会删掉这台上这个空间的全部内容,删了找不回来。这台离开账户以后记的那几条,只有这里有,先复制出来再重置。重置以后,可以输入配对码重新加入。", en: "This deletes all data of this space on this device, irreversibly. Anything noted here after this device left the account exists only here: copy it out before resetting. Afterwards you can rejoin with a pairing code." },
  "main.resetWarnLocalOnly": { zh: "这个空间没开同步,内容只有这台上这一份。重置就是把它们全部永久删掉,哪儿都找不回来。", en: "Sync is off for this space; this device holds the only copy. Resetting permanently deletes everything in this notebook, with no way to get it back." },
  "main.resetConfirm": { zh: "确认重置(删掉这台上的内容)", en: "Confirm reset (delete local data)" },
  "main.tagCurrent": { zh: "当前", en: "Current" },
  "main.tagLocalOnly": { zh: "仅本机", en: "Local only" },
  // Q12:这一本已不在账户里(被移出 / 自己退出 / 账户被停用)。
  "main.tagUnsynced": { zh: "已不再同步", en: "No longer syncing" },
  "main.rename": { zh: "改名", en: "Rename" },
  "main.moreActions": { zh: "更多操作", en: "More actions" },
  "main.resetEntry": { zh: "重置(删掉这个空间在这台上的内容)…", en: "Reset (delete this space on this device)…" },
  "main.finishDraftBeforeSwitch": { zh: "先保存或取消正在编辑的内容,再切换空间", en: "Save or cancel what you are editing before switching spaces" },
  "main.composeIdeaPh": { zh: "随手记一笔…", en: "Jot something down…" },
  "main.composeTaskPh": { zh: "记一张卡片…", en: "Add a card…" },
  // 159 / W3 Q6(WM-17):有多个空间时灰字写上会记进哪个空间(只有一个空间时照旧;随记那句同桌面 inbox.composePlaceholderSpace)。
  "main.composeIdeaPhSpace": { zh: "随手记一笔,记进「{space}」…", en: "Jot something down — goes into “{space}”…" },
  "main.composeTaskPhSpace": { zh: "记一张卡片,记进「{space}」…", en: "Add a card — goes into “{space}”…" },
  // 159 / W3 Q6:切空间、改空间名做完都说一声(同桌面 notebook.switchedTo / notebook.spaceRenamed)。
  "main.switchedTo": { zh: "已切到「{name}」", en: "Switched to “{name}”" },
  "main.spaceRenamed": { zh: "空间已改名为「{name}」", en: "Space renamed to “{name}”" },
  // 159 / W3 Q8(WM-26):筛选条底下那行里「选了哪几枚标签」(多枚 = 挂任一枚都算,同桌面 filter.unionHint 的意思)。
  "main.filterSumTags": { zh: "标签「{labels}」", en: "tag “{labels}”" },
  "main.filterSumTagsAny": { zh: "标签「{labels}」有其中一个就算", en: "any of the tags “{labels}”" },
  "main.filterSumKind": { zh: "类型「{kind}」", en: "kind “{kind}”" },
  "main.filterSumText": { zh: "含「{q}」", en: "containing “{q}”" },
  // 159 / W3 A4(WM-06):只在改过的旧版本里命中 —— 落点上说一句去哪儿看那一版(桌面 search.landedOld* 的手机形)。
  "main.landedOld": { zh: "你搜的词在这条以前的版本里。点开卡片,在「更多…」的「历史」里能看到。", en: "The words you searched for are in an earlier version of this one — tap the card, then “History” under “More…”." },
  "main.landedOldDoc": { zh: "你搜的词在这篇以前的版本里,在上面的「历史」里能看到。", en: "The words you searched for are in an earlier version of this note — see “History” above." },
  "main.landedOldTrash": { zh: "你搜的词在这条以前的版本里。还原后点开卡片,在「更多…」的「历史」里能看到。", en: "The words you searched for are in an earlier version of this one — restore it, then see “History” under “More…”." },
  "main.landedOldSealed": { zh: "你搜的词在这条以前的版本里。取消归档后点开卡片,在「更多…」的「历史」里能看到。", en: "The words you searched for are in an earlier version of this one — unarchive it, then see “History” under “More…”." },
  "main.diagLoading": { zh: "读取中…", en: "Loading…" },
  "main.probeIdle": { zh: "未运行", en: "Not run" },
  "main.timelineRetry": { zh: "没能读出内容,等会儿再试试", en: "Could not load the timeline, try again shortly" },
  "main.itemGone": { zh: "这条不在这里了,可能进了回收站或归档", en: "That item is gone (it may be in Trash or Archive)" },
  "main.aliasUnnamed": { zh: "未命名 · {id}", en: "Unnamed · {id}" },
  "main.aliasCleared": { zh: "已清除别名", en: "Alias cleared" },
  "main.aliasSaved": { zh: "存好了,会同步到其他设备", en: "Saved, will sync to your other devices" },
  "main.spaceReset": { zh: "这个空间重置好了。想重新加入账户,用「空间」里的「加入空间」。", en: "This space was reset. To rejoin the account, use “Join a space” under Spaces." },
  "main.spaceResetLocalOnly": { zh: "这个空间重置好了,它在这台上的内容已经全部删掉。", en: "This space was reset; everything in it on this device has been deleted." },
  "main.spaceNameRequired": { zh: "空间名不能为空", en: "Space name cannot be empty" },
  "main.spaceNamePrompt": { zh: "给空间起个名字,比如「家庭」", en: "Give the space a name (e.g. “Family”)" },
  "main.spaceCreated": { zh: "空间建好了。", en: "Space created." },
  "main.spaceCreatedNoSwitch": { zh: "空间建好了,但还没切过去。到「空间」里点它就行。", en: "Space created, but not switched to yet. Tap it in the Spaces list." },
  "main.outcomeBootCompleted": { zh: "完成初始同步", en: "Initial sync complete" },
  "main.outcomeConnected": { zh: "连上了,正在补齐", en: "Connected and catching up" },
  "main.outcomeNoBootPeer": { zh: "没有别的设备在线,取不到内容", en: "No other device was online to fetch from" },
  "main.outcomeTimedOut": { zh: "超时", en: "Timed out" },
  "main.outcomeFailed": { zh: "失败", en: "Failed" },
  "main.outcomeCancelled": { zh: "被打断", en: "Interrupted" },
  "main.syncAllRunning": { zh: "正在一本一本地同步…", en: "Syncing space by space…" },
  // 161 / W4 A33 / Q11(WM-33 / N-1):「属预期」改大白话;走提示条,不留在页上。
  "main.syncAllNoSpaces": { zh: "还没有哪一本开了同步。只在这台上的本子,不用「全部同步」。", en: "No notebook has sync turned on; notebooks that live only on this device are skipped." },
  "main.syncAllProgressed": { zh: "(有新数据)", en: " (new data)" },
  "main.syncAllDetail": { zh: ":{detail}", en: ": {detail}" },
  "main.syncAllRestoreError": { zh: "{error}(重启朱简就能恢复)", en: "{error} (restarting the app recovers it)" },
  "main.syncAllSummary": { zh: "试了 {n} 个空间,{progressed} 个有新内容:", en: "Tried {n} {n|space|spaces}, {progressed} had new data:" },
  "main.syncAllProgress": { zh: "正在一本一本地同步…({done}/{total})", en: "Syncing space by space… ({done}/{total})" },
  "main.diagMigration": { zh: "迁移版本", en: "Migration version" },
  "main.diagItems": { zh: "items 行数", en: "items rows" },
  "main.diagPath": { zh: "库路径", en: "Database path" },
  "main.diagDbFailed": { zh: "建库失败:{error}", en: "Could not open the database: {error}" },
  "main.probeRunning": { zh: "正在检查…(连接那一步最多等 10 秒)", en: "Checking… (the connect step waits up to 10s)" },
  "main.probeFailed": { zh: "没检查成:{error}", en: "The check didn't run: {error}" },
  // 161 / W4 Q5:网络自检结果最上面那一句人话结论。⛔ **两端逐字同**(桌面 src/locales 同名同值,CROSS_END_KEYS 登记)
  // —— 改一个字就要两端一起改。术语那几行照旧留在它下面(出了问题的人发给作者时还用得上)。
  "probe.verdictOk": { zh: "能连上 {url}。", en: "Reached {url}." },
  "probe.verdictFail": { zh: "连不上 {url}。看看地址对不对、服务器开着没有、网络通不通。", en: "Couldn't reach {url}: check the address, whether the server is running, and your network." },
  "main.diagCopied": { zh: "诊断信息已复制", en: "Diagnostic info copied" },
  "main.diagCopyFailed": { zh: "没复制成,长按选中文字再复制吧", en: "Copy failed; long-press to select the text and copy it by hand" },
  "main.aboutVersion": { zh: "版本", en: "Version" },
  // 构建身份戳(701)。⚠ 只有「含未提交改动」那句要过字典:`{stamp}` 是十六进制 + 日期,
  // 一个可译的字都没有,拼在代码里比多一枚 zh/en 逐字相同的键干净。
  "main.aboutBuild": { zh: "构建", en: "Build" },
  "main.aboutBuildDirty": { zh: "{stamp} · 含未提交改动", en: "{stamp} · uncommitted changes" },
  "main.aboutSite": { zh: "官网", en: "Website" },
  "main.aboutSource": { zh: "源码", en: "Source code" },
  "main.aboutChangelog": { zh: "更新日志", en: "Changelog" },
  "main.aboutGuide": { zh: "用户指南", en: "User guide" },
  "main.aboutFiling": { zh: "备案号", en: "ICP filing" },
  "main.aboutFailed": { zh: "没能读出版本:{error}", en: "Could not read the version: {error}" },
  "main.updateFound": { zh: "有新版 v{version}", en: "New version v{version}" },
  // 161 / W4 Q10(WM-31):「关于」里手动查一次。有新版走启动时那条提示(#update),没有就说一句。
  "main.updateChecking": { zh: "正在检查…", en: "Checking…" },
  "main.updateLatest": { zh: "已是最新 v{version}", en: "Up to date: v{version}" },
  "main.updateCheckFailed": { zh: "没查成:{error}", en: "Couldn't check: {error}" },
  "main.spaceRenamedRefreshFailed": { zh: "名字改好了,但空间列表没刷新出来:{error}", en: "The space was renamed, but the space list could not be refreshed: {error}" },
  "main.gatePreparing": { zh: "正在准备这台上的空间…", en: "Preparing local spaces…" },
  "main.gateRetrying": { zh: "正在检查这台上的空间…(再试一次)", en: "Checking local spaces… (retrying)" },
  // ---- 0043 多看板第 4 段(multiboard-plan §6 手机;columns.ts / main.ts 的看板切换条)。与桌面 boards.* 同句,两端字典各一份。
  // 种子看板没改过名时的本端名(同种子列 §7.1d:canonical 串不出 core,各端各显自己那门语言)。
  "boards.seedName": { zh: "任务", en: "Tasks" },
  "boards.axis": { zh: "看板", en: "Board" },
  // #161:条上「任务 ▾」念给读屏听的那句。
  "boards.switch": { zh: "看板:{board},点开换一块", en: "Board: {board}. Tap to switch" },
  "boards.holdingPill": { zh: "已删除的看板 / 列", en: "Deleted boards / columns" },
  "boards.holdingFrom": { zh: "「{board}」· {col}", en: "“{board}” · {col}" },
  // backlog 170(第 4 段留的两笔小账):归档册按看板筛(panes.ts renderSealed)、回收站还原进了收容区的回执。三句与桌面逐字同。
  "boards.sealedAll": { zh: "全部看板", en: "All boards" },
  "boards.sealedNoneHere": { zh: "这块看板还没有归档的卡片", en: "Nothing archived from this board yet" },
  "boards.restoredHeld": { zh: "已还原。它原来那一列已经删了,先放在「已删除的看板 / 列」里", en: "Restored — its column was deleted, so it’s waiting under “Deleted boards / columns”" },
  // mbopt R2:任务面上要落的那块看板放不进卡(core 解析的落点 ⊥:只剩完成列 / 一列都没有)⇒ ＋ 与「记下」事前灰掉,点 ＋ / 灰字说这句。
  // 手机不建列(用户拍 ⑩),故指到电脑上去。
  "boards.noLanding": { zh: "「{board}」里没有能放新卡片的列了,在电脑上给它加一列再来记", en: "“{board}” has no column that takes new cards. Add one on a computer first" },
  "boards.holdingBar": { zh: "这些卡片原来的看板或列已经删了,只能从这里挪出去:点卡片 → 更多… → 挪到看板。挪完这里就空了。", en: "These cards’ board or column was deleted. They can only be moved out: tap a card → More… → Move to board. Once moved, this view empties." },
});
