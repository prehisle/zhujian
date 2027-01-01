// 跨视图通用文案。⚠ 清扫 agent 不动这份(避免并行冲突):各文件的文案进各自分片,
// 值重复无妨、键不许撞。
import { defineMessages } from "./entry";

export const common = defineMessages({
  "common.appName": { zh: "朱简", en: "Zhujian" },
  "common.save": { zh: "保存", en: "Save" },
  "common.loading": { zh: "读取中…", en: "Loading…" },
  "common.undo": { zh: "撤销", en: "Undo" },
  "common.undoFailed": { zh: "没能撤销:{err}", en: "Couldn't undo: {err}" },
  // 165 / W5 Q6:点了【撤销】、撤成了之后说一声(条一收、卡回原处,回到的地方常不在眼前;误点中撤销也只有这一句能让人发现)。
  // 两端同句(手机 android/src/locales/misc.ts,M1 定词)。⛔ 撤销失败不说这句(走 common.undoFailed)。
  "common.undone": { zh: "已撤销", en: "Undone" },
  // 165 / W5 Q14:时间两端一个写法 —— 今天的「今天 15:18」、今年别的天「11月5日 15:18」、跨年带年(tasktime.ts::when)。
  // 两端同句(手机 ui.ts::fmtWhen)。⛔ 例外只有随记时间轴的卡(组头已写哪天,只写时刻)与截止胶囊(窄,短写法)。
  "ui.whenToday": { zh: "今天 {hm}", en: "Today {hm}" },
  "ui.whenThisYear": { zh: "{m}月{d}日 {hm}", en: "{m}/{d} {hm}" },
  "ui.whenOtherYear": { zh: "{y}年{m}月{d}日 {hm}", en: "{m}/{d}/{y} {hm}" },
  // 错误文案人话前置(C8,src/err.ts):认得出的几类换一句人话,原话跟在括号里;认不出的加前缀。
  "err.raw": { zh: "(原文:{raw})", en: " (details: {raw})" },
  "err.unknown": { zh: "出错:{raw}", en: "Error: {raw}" },
  // 161 / W4 A8 / A42 / A27 / A41:连不上那一族按原话拆开、配对码与重新加入那几句 —— **与手机逐字同**(android/src/locales/misc.ts;
  // 登记在 check-i18n-drift 的 CROSS_END_KEYS)。⛔ 改一边就改两边。
  "err.net": { zh: "连不上服务器。看看地址对不对、服务器开着没有、网络通不通。", en: "Couldn't connect to the server: check the address, whether the server is running, and whether the network works." },
  "err.netDns": { zh: "找不到这个服务器地址。看看是不是打错了,或者这台没联网。", en: "Can't find this server address: check it for typos, or whether this device is online." },
  "err.netRefused": { zh: "连不上服务器。可能是服务器没开,也可能是地址或端口不对。", en: "Couldn't connect to the server: it may not be running, or the address or port is wrong." },
  "err.netUnreachable": { zh: "连不上服务器,这台的网络不通。", en: "Couldn't reach the server: this device's network is down." },
  "err.netTimeout": { zh: "等了一会儿还没连上服务器。可能是网络不通,也可能是服务器没有回应。", en: "Connecting to the server timed out: the network may be down, or the server isn't responding." },
  "err.netDropped": { zh: "和服务器的连接断了。", en: "The connection to the server dropped." },
  "err.offlineNow": { zh: "这会儿没连上服务器,正在重连。等连上了再试。", en: "Not connected to the server right now (reconnecting); try again once it's connected." },
  "err.revoked": { zh: "这台已经不在这个账户里了(被移出去了,或者账户被停用了)。", en: "This device is no longer in this account (it was removed, or the account was suspended)." },
  "err.pairAborted": { zh: "配对码不对,也可能是那台关掉了显示配对码的那一页。在那台上点「重新出码」,再输新的。", en: "The pairing code is wrong (or the other device closed its code page). On the device that showed the code, choose “Issue a new code”, then enter the new one." },
  "err.pairBadCode": { zh: "没找到这个配对码。先看看这里选的服务器,和显示配对码的那台是不是同一个;一样的话,再对一遍码。那边的码要是过期或作废了,就点它的「重新出码」,再输新的。", en: "No such pairing code. First check that the server you chose is the one shown on the device with the code. If it is, compare your code with the one on its screen. If that code is void or has expired, choose “Issue a new code” there, then enter the new one." },
  "err.pairCodeShape": { zh: "配对码的格式不对。它长这样:123456789-XXXX-XXXX,前面 9 位数字,后面两段各 4 位,中间用短横连着。", en: "That doesn't look like a pairing code: it should be 9 digits, 4 characters and 4 characters joined by dashes, like 123456789-XXXX-XXXX." },
  "err.pairCodeChar": { zh: "配对码里不会有「{c}」这个字。它长这样:123456789-XXXX-XXXX,前面 9 位数字,后面两段各 4 位,中间用短横连着。", en: "The pairing code contains a character it can't have (“{c}”): it should be 9 digits, 4 characters and 4 characters joined by dashes, like 123456789-XXXX-XXXX." },
  "err.accountInUse": { zh: "这个账户在这台上已经有一个空间了,叫「{name}」。要是它被移出了账户、你想重新加入,先把只有它才有的几条复制出来,再到「空间」里把它「重置」,然后输入配对码加入。", en: "This account already has a space on this device (“{name}”). If it was removed from the account and you want to rejoin: copy out the entries that exist only there, reset it under Spaces, then join with the code." },
  // A42 / A41 出码那台(两端逐字同):对方输错 / 对方没加入就走了 / 码过期 / 出着码时自己掉了线(#146),下一步都是「重新出码」。
  // ⚠「对方离开」不说成「码不对」:被移出后没重置就来加入的那台,在它那边被拦下才走的 —— 原因看对方屏上。
  "err.pairBusy": { zh: "上一串配对码还有效,这台暂时出不了新的。最多等 10 分钟,再点「重新出码」。", en: "The previous pairing code is still valid, so this device can't issue another yet. Wait up to 10 minutes, then choose “Issue a new code”." },
  "err.pairMismatch": { zh: "对方输的配对码不对,这串码不能再用了。点「重新出码」,让对方输新的。", en: "The other device entered the wrong pairing code, so this code is now void. Choose “Issue a new code” and have them enter the new one." },
  "err.pairPeerLeft": { zh: "对方还没加入就断开了,看看那台屏幕上怎么说。想再试,点「重新出码」,让对方输新的。", en: "The other device left before joining. Check what its screen says. To try again, choose “Issue a new code” and have them enter the new one." },
  "err.pairExpired": { zh: "这串配对码过期了,它只有 10 分钟有效。点「重新出码」,让对方输新的。", en: "This pairing code has expired (it is valid for 10 minutes). Choose “Issue a new code” and have them enter the new one." },
  "err.pairDropped": { zh: "这台刚才和服务器断开过,这串码不能再用了。点「重新出码」,让对方输新的。", en: "This device lost its connection to the server, so this code is now void. Choose “Issue a new code” and have them enter the new one." },
  // #128:core / 壳照规矩拒的那几句(err.ts RULE_KINDS)。中文照原话,英文屏不再冒整句中文;两端同句(CROSS_END_KEYS)。
  "err.spaceNameTaken": { zh: "已经有一个叫「{name}」的空间了", en: "There's already a space called “{name}”" },
  "err.tagNameTaken": { zh: "已经有「{name}」这个标签了", en: "There's already a tag called “{name}”" },
  "err.doneColumnBusy": { zh: "要改完成列,先把相关列里的 {n} 张卡片移走", en: "The old or the new done column still has {n} {n|card|cards}: move everything out first" },
  "err.textTooLong": { zh: "这条太长了,存不下:有 {n} 字节,最多 {max} 字节(大约 6 万字)。可以拆成几条,或者存成文件", en: "Too long: {n} bytes, and the limit is {max} (about 200,000 letters). Split it up, or keep it in a file" },
  "err.columnsPeers": { zh: "这个空间开了同步,要等账户里每台设备都更新到支持自定义列的版本,才能用这个功能", en: "This space is on an account, so custom columns have to wait until every device on the account runs a version that supports them" },
  "err.bootNoPeer": { zh: "现在没有别的设备在线,取不到内容。请打开另一台装了朱简的设备,连上网", en: "No other device is online, so there's nothing to fetch from. Open Zhujian on another device and keep it connected" },
  "err.bootNoPeerAuto": { zh: "{head},这台会自己接着来", en: "{head}. This one will then continue by itself" },
  "err.bootNoPeerJoin": { zh: "{head},再试一次加入", en: "{head}, then try joining again" },
  "err.joinCancelled": { zh: "已取消加入空间", en: "Joining was cancelled" },
  "err.joinCancelledPaired": { zh: "已取消加入空间。要是刚才已经配对成功,那个账户的设备名单里会多出一台没用上的设备,在管理设备上把它移除就好", en: "Joining was cancelled. If pairing had already finished, that account's device list now has an extra, unused device; remove it from an admin device" },
  "err.accountClosed": { zh: "这个账户已经注销了", en: "This account has been deleted" },
  "err.seatLimit": { zh: "设备数满了。先移除一台不用的,再添加新的。", en: "This account is at its device limit. Remove a device you no longer use, then add the new one." },
  "err.noAccountThere": { zh: "那台服务器上没有这个账户,所以没有换,还连着原来那台(一个空间只能放在一台服务器上)", en: "That server doesn't have this account (each space lives on one server), so nothing was changed: this device is still on the old one" },
  "err.serverBusy": { zh: "没连上服务器,它这会儿太忙,或者正在重启。过会儿再试试", en: "Couldn't connect: the server is busy (too many devices connected) or restarting. Try again in a while" },
  "err.noAnswer": { zh: "等了一会儿没有结果,再试一次吧", en: "No answer yet. Please try again" },
  "err.closeOldServer": { zh: "这台服务器的版本比较旧,还不能在应用里注销账户", en: "This server runs an older version that can't delete an account from the app" },
  "err.closeNotAdmin": { zh: "只有管理设备能注销账户", en: "Only an admin device can delete the account" },
  "err.closeUnsure": { zh: "服务器没有回应,不知道注销成了没有,再点一次就知道了", en: "The server didn't answer, so it's unclear whether the account was deleted. Try again to find out" },
  "err.joinNotAlone": { zh: "这个空间已经和别的设备同步过,不能再并进另一个账户了。想把那个账户带到这台上来,请用「加入空间」", en: "This space has synced with other devices before, so it can't be merged into another account. To bring that account onto this device, join it as a separate space under Spaces" },
  "err.hotkeySame": { zh: "两个快捷键不能设成一样的", en: "The two shortcuts can't be the same" },
  "err.backupCodeShape": { zh: "备份码不对,是不是抄漏了一位?", en: "That isn't a complete backup code (did you miss a character?)" },
  "err.backupCodeOther": { zh: "这个备份码打不开这份备份。可能是码抄错了,也可能是选错了文件", en: "That code doesn't open this backup: either the code has a typo, or it's the wrong file" },
  "err.backupCodeNotCurrent": { zh: "这份备份用的不是现在这个备份码", en: "This backup wasn't made with the backup code in use here" },
  "err.backupNotOurs": { zh: "这不是朱简的备份文件,或者是别的版本存的", en: "That isn't a Zhujian backup file (or it comes from a different version)" },
  "err.backupMissing": { zh: "备份文件不在了", en: "The backup file isn't there" },
  "err.backupDirEmpty": { zh: "还没填备份放在哪个文件夹", en: "The backup folder can't be empty" },
  "err.backupDirFull": { zh: "要写文件夹的完整路径(现在写的是「{dir}」)", en: "Give the folder's full path (right now it's “{dir}”)" },
  "err.conflict": { zh: "这次改动和已有的内容对不上,没有存。", en: "This change conflicts with existing data and wasn't saved." },
  "err.gone": { zh: "你要改的这条已经不在了,可能在另一台设备上删掉或移走了。", en: "That entry is no longer there (it may have been deleted or moved on another device)." },
  "err.probeNext": { zh: "网络自检", en: "Network check" },
  // 两个回收站共用的话(W3 159:A7 / A9 / A19 —— 清空确认长成一个样、彻底删除写明无法恢复与连带、做完都说一声)。
  "trash.emptyTrash": { zh: "清空回收站", en: "Empty trash" },
  "trash.cancel": { zh: "取消", en: "Cancel" },
  "trash.purgeAllYes": { zh: "彻底删除全部", en: "Delete all forever" },
  "trash.purgeAllQ": { zh: "彻底删除回收站里全部 {n} 条?删了就找不回来了。", en: "Delete all {n} {n|item|items} in the trash forever? This cannot be undone." },
  "trash.purgeAllMixedQ": { zh: "彻底删除回收站里全部 {n} 条和 {m} 张图片?删了就找不回来了。", en: "Delete all {n} {n|item|items} and {m} {m|image|images} in the trash forever? This cannot be undone." },
  "trash.purgeAllImagesQ": { zh: "彻底删除回收站里全部 {m} 张图片?删了就找不回来了。", en: "Delete all {m} {m|image|images} in the trash forever? This cannot be undone." },
  "trash.emptied": { zh: "回收站已清空", en: "Trash emptied" },
  // 165 / W5 Q14:清空确认句写明只清这一只(随记 / 长文与看板是两只回收站,此前两只同一句,看不出另一只动不动)。接在问句后面。
  "trash.scopeNotes": { zh: "只清空这里的随记和长文,看板的回收站不动。", en: " Only this trash (notes and long-form); the board’s trash is left alone." },
  "trash.scopeTasks": { zh: "只清空这里的看板卡片,随记的回收站不动。", en: " Only this trash (board cards); the notes trash is left alone." },
  "trash.purgeOneQ": { zh: "彻底删除这条?删了就找不回来了", en: "Delete this forever? This cannot be undone" },
  "trash.purgeOneImagesQ": { zh: "彻底删除这条和它的 {m} 张图片?删了就找不回来了", en: "Delete this and its {m} {m|image|images} forever? This cannot be undone" },
  "trash.purged": { zh: "已彻底删除", en: "Deleted forever" },
  // 165 / W5 Q15:找不回的那一下写出删的是哪一条(tasktime.ts::itemSnippet 那一截;整条没字照旧上面那句)。两端同句。
  "trash.purgedNamed": { zh: "已彻底删除「{name}」", en: "Deleted “{name}” forever" },
  "trash.restoredNote": { zh: "已还原到随记", en: "Restored to Notes" },
  "trash.restoredDoc": { zh: "已还原到「长文」", en: "Restored to Long-form" },
  "trash.restoredTask": { zh: "已还原到看板「{col}」列", en: "Restored to the “{col}” column" },
  "trash.restoredBoard": { zh: "已还原到看板", en: "Restored to the board" },
  // W3 159 / WD-37:两个回收站的卡写删除时刻(照手机「删于 …」)。
  "trash.deletedAt": { zh: "删于 {when}", en: "Deleted {when}" },
});
