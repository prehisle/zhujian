// 小件合收的分片(键前缀 = 来源 ts 文件名,全局唯一、跨分片不许撞):
// api.ts(空间展示名)/ identity.ts(署名)/ images.ts + thumbs.ts(配图)/
// swipe.ts(滑动改状态回执)/ carddrag.ts(长按拖卡)/ ui.ts(stage 印文 + 时间格式 + actionBar 配套的
// 通用「撤销」——操作型回执(§3.1)的钮词只此一份,滑动/勾完成/删除/归档共用)/ err.ts(错误文案人话前置)。
import { defineMessages } from "./entry";

export const misc = defineMessages({
  "api.defaultSpace": { zh: "默认空间", en: "Default" },
  "api.unnamedSpace": { zh: "未命名空间 · {id}", en: "Unnamed space · {id}" },
  "api.mainSuffix": { zh: "(默认空间)", en: " (default space)" },
  "identity.authorUnknown": { zh: "作者未知", en: "Author unknown" },
  "images.removeThis": { zh: "去掉这张图", en: "Remove this image" },
  "images.processing": { zh: "正在处理这张图…", en: "Processing this image…" },
  "images.imageN": { zh: "图{n}", en: "Image {n}" },
  "images.tooMany": { zh: "一次最多加 {max} 张,你选了 {n} 张,分几次加吧", en: "At most {max} at a time; you picked {n}. Add them in a few batches." },
  // 165 / W5 Q14:挪列回执两端一句「已移到「…」」(此前手机「已改为」、电脑「已移到」);键名照桌面 board.undoMoved,两端逐字同。
  // 状态菜单换列、横滑、勾回待办、长按拖跨列四条路共用(taskmove.ts moveReceipt)。
  "board.undoMoved": { zh: "已移到「{col}」", en: "Moved to “{col}”" },
  // swipe.ts:端点方向(首列往左、末列往右)滑过了阈值,卡弹回去时说一句(165 / W5 A49)。
  "swipe.atFirst": { zh: "「{col}」已经是第一列了", en: "“{col}” is already the first column" },
  "swipe.atLast": { zh: "「{col}」已经是最后一列了", en: "“{col}” is already the last column" },
  // carddrag.ts(长按拖卡,158 G3 / Q7;165 / W5 A37 起看板上也拖)
  "carddrag.reordered": { zh: "已移到这里", en: "Moved here" },
  "carddrag.dueSorted": { zh: "现在只看到期的卡片,按截止日排,拖不了。先点掉上面那枚到期按钮", en: "Sorted by due date while showing due cards only, so cards can't be dragged. Turn that filter off first" },
  "ui.undo": { zh: "撤销", en: "Undo" },
  // 165 / W5 Q6:点了【撤销】、撤成了以后说一声(两端同句,ui.ts::showUndone)。
  "common.undone": { zh: "已撤销", en: "Undone" },
  "ui.confirmExpired": { zh: "没点确认,什么都没改", en: "Not confirmed, nothing changed" },
  // 错误文案人话前置(err.ts,用户面 126):值与桌面 common.ts 的 err.* 逐字同形。「下一步」那枚
  // 161 / W4 Q15 起两端一个叫法「网络自检」(手机的网络自检住设置里的「诊断」面)。
  "err.raw": { zh: "(原文:{raw})", en: " (details: {raw})" },
  "err.unknown": { zh: "出错:{raw}", en: "Error: {raw}" },
  // 161 / W4 A8:「连不上」按原话分五种说(err.ts NET_KINDS);`err.net` 只剩「拨号失败、原因认不出」那一种。两端逐字同。
  "err.net": { zh: "连不上服务器。看看地址对不对、服务器开着没有、网络通不通。", en: "Couldn't connect to the server: check the address, whether the server is running, and whether the network works." },
  "err.netDns": { zh: "找不到这个服务器地址。看看是不是打错了,或者这台没联网。", en: "Can't find this server address: check it for typos, or whether this device is online." },
  "err.netRefused": { zh: "连不上服务器。可能是服务器没开,也可能是地址或端口不对。", en: "Couldn't connect to the server: it may not be running, or the address or port is wrong." },
  "err.netUnreachable": { zh: "连不上服务器,这台的网络不通。", en: "Couldn't reach the server: this device's network is down." },
  "err.netTimeout": { zh: "等了一会儿还没连上服务器。可能是网络不通,也可能是服务器没有回应。", en: "Connecting to the server timed out: the network may be down, or the server isn't responding." },
  "err.netDropped": { zh: "和服务器的连接断了。", en: "The connection to the server dropped." },
  "err.offlineNow": { zh: "这会儿没连上服务器,正在重连。等连上了再试。", en: "Not connected to the server right now (reconnecting); try again once it's connected." },
  // 161 / W4 Q12:与同步面那行状态(sync.goneRevoked)同一句话。
  "err.revoked": { zh: "这台已经不在这个账户里了(被移出去了,或者账户被停用了)。", en: "This device is no longer in this account (it was removed, or the account was suspended)." },
  // 161 / W4 A42 / Q3 / A27 / A41:配对码与重新加入那几句(两端逐字同)。
  "err.pairAborted": { zh: "配对码不对,也可能是那台关掉了显示配对码的那一页。在那台上点「重新出码」,再输新的。", en: "The pairing code is wrong (or the other device closed its code page). On the device that showed the code, choose “Issue a new code”, then enter the new one." },
  "err.pairBadCode": { zh: "没找到这个配对码。先看看这里选的服务器,和显示配对码的那台是不是同一个;一样的话,再对一遍码。那边的码要是过期或作废了,就点它的「重新出码」,再输新的。", en: "No such pairing code. First check that the server you chose is the one shown on the device with the code. If it is, compare your code with the one on its screen. If that code is void or has expired, choose “Issue a new code” there, then enter the new one." },
  // 出码那台(两端逐字同;#146 起手机也说人话):对方输错 / 对方没加入就走了 / 码过期 / 出着码时自己掉了线,下一步都是「重新出码」。
  "err.pairBusy": { zh: "上一串配对码还有效,这台暂时出不了新的。最多等 10 分钟,再点「重新出码」。", en: "The previous pairing code is still valid, so this device can't issue another yet. Wait up to 10 minutes, then choose “Issue a new code”." },
  "err.pairMismatch": { zh: "对方输的配对码不对,这串码不能再用了。点「重新出码」,让对方输新的。", en: "The other device entered the wrong pairing code, so this code is now void. Choose “Issue a new code” and have them enter the new one." },
  "err.pairPeerLeft": { zh: "对方还没加入就断开了,看看那台屏幕上怎么说。想再试,点「重新出码」,让对方输新的。", en: "The other device left before joining. Check what its screen says. To try again, choose “Issue a new code” and have them enter the new one." },
  "err.pairExpired": { zh: "这串配对码过期了,它只有 10 分钟有效。点「重新出码」,让对方输新的。", en: "This pairing code has expired (it is valid for 10 minutes). Choose “Issue a new code” and have them enter the new one." },
  "err.pairDropped": { zh: "这台刚才和服务器断开过,这串码不能再用了。点「重新出码」,让对方输新的。", en: "This device lost its connection to the server, so this code is now void. Choose “Issue a new code” and have them enter the new one." },
  "err.pairCodeShape": { zh: "配对码的格式不对。它长这样:123456789-XXXX-XXXX,前面 9 位数字,后面两段各 4 位,中间用短横连着。", en: "That doesn't look like a pairing code: it should be 9 digits, 4 characters and 4 characters joined by dashes, like 123456789-XXXX-XXXX." },
  "err.pairCodeChar": { zh: "配对码里不会有「{c}」这个字。它长这样:123456789-XXXX-XXXX,前面 9 位数字,后面两段各 4 位,中间用短横连着。", en: "The pairing code contains a character it can't have (“{c}”): it should be 9 digits, 4 characters and 4 characters joined by dashes, like 123456789-XXXX-XXXX." },
  "err.accountInUse": { zh: "这个账户在这台上已经有一个空间了,叫「{name}」。要是它被移出了账户、你想重新加入,先把只有它才有的几条复制出来,再到「空间」里把它「重置」,然后输入配对码加入。", en: "This account already has a space on this device (“{name}”). If it was removed from the account and you want to rejoin: copy out the entries that exist only there, reset it under Spaces, then join with the code." },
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
  "err.syncAllLive": { zh: "当前空间,实时同步中", en: "the space you are in, syncing live" },
  "err.syncAllBooting": { zh: "这是现在打开的空间,正在初始同步", en: "the space you are in, doing its initial sync" },
  "err.syncAllConnecting": { zh: "当前空间正在连接", en: "the space you are in is still connecting" },
  "err.syncAllOffline": { zh: "当前空间掉线,重连中", en: "the space you are in is offline, reconnecting" },
  "err.syncAllBootLate": { zh: "初始同步还没做完,可能是内容多,或者网络慢", en: "the initial sync did not finish in time (large snapshot or slow network)" },
  "err.syncAllImages": { zh: "还有 {n} 张图没取完,下次接着取", en: "{n} {n|image|images} still to download (continues next time)" },
  "err.conflict": { zh: "这次改动和已有的内容对不上,没有存。", en: "This change conflicts with existing data and wasn't saved." },
  "err.gone": { zh: "你要改的这条已经不在了,可能在另一台设备上删掉或移走了。", en: "That entry is no longer there (it may have been deleted or moved on another device)." },
  "err.probeNext": { zh: "网络自检", en: "Network check" },
  "ui.stageTodo": { zh: "待办", en: "To do" },
  "ui.stageDoing": { zh: "进行中", en: "In progress" },
  "ui.stageConfirming": { zh: "待确认", en: "To confirm" },
  "ui.stageDone": { zh: "已完成", en: "Done" },
  // 165 / W5 Q14:时间两端一个写法 —— 今天的「今天 15:18」,别的天「11月5日 15:18」,跨年带年(ui.ts::fmtWhen)。
  "ui.whenToday": { zh: "今天 {hm}", en: "Today {hm}" },
  "ui.whenThisYear": { zh: "{m}月{d}日 {hm}", en: "{m}/{d} {hm}" },
  "ui.whenOtherYear": { zh: "{y}年{m}月{d}日 {hm}", en: "{m}/{d}/{y} {hm}" },
  // 随记时间轴的日期节头(dayLabel)。值与桌面 tasktime.today / yesterday /
  // dayBeforeYesterday / monthDay / yearMonthDay **逐字同形**,键名按本端 ui.* 前缀
  // (两份字典键空间独立)。⛔ 别拿 main.dueToday 顶——那枚是
  // 截止角标的字,同形不同物,哪天截止改说「今日到期」这儿会跟着坏(一物一名)。
  "ui.dayToday": { zh: "今天", en: "Today" },
  "ui.dayYesterday": { zh: "昨天", en: "Yesterday" },
  "ui.dayBeforeYesterday": { zh: "前天", en: "2 days ago" },
  "ui.dayMonthDay": { zh: "{m}月{d}日", en: "{m}/{d}" },
  "ui.dayYearMonthDay": { zh: "{y}年{m}月{d}日", en: "{m}/{d}/{y}" },
});
