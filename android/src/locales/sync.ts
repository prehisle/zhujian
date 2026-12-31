// android/src/sync.ts(同步面:状态 / 扫码与输码加入 / 创号仪式 / 出码添加设备)的分片。
import { defineMessages } from "./entry";

export const sync = defineMessages({
  "sync.stateOff": { zh: "还没开启", en: "Off" },
  "sync.stateConnecting": { zh: "连接中…", en: "Connecting…" },
  "sync.stateBooting": { zh: "初始同步中…", en: "Initial sync…" },
  // 161 / W4 Q15(WP-16 / X-08):在线 / 离线取电脑现有的叫法,两端逐字同;在线时后面接 sync.peersOnline。
  "sync.stateOnline": { zh: "已连接", en: "Connected" },
  "sync.stateOffline": { zh: "离线,重连中…", en: "Offline, reconnecting…" },
  "sync.peersOnline": { zh: " · 另有 {n} 台设备在线", en: " · {n} other {n|device|devices} online" },
  // 161 / W4 Q14(A45):离线时把重连提前一次;断开过又连上时说一声(⚠ 状态里没有待发条数,「断开时记的已发出」证不了,不说)。
  "sync.reconnectNow": { zh: "现在重连", en: "Reconnect now" },
  "sync.reconnected": { zh: "已重新连上", en: "Reconnected" },
  // 161 / W4 Q12 ★①(A37 / A39 / A40):这台已不在这个账户里。两种来路分开说(自己退出 = 本机知道;被拒 = 服务器只说
  // 「封禁,或未注册 / 已吊销」,分不出移除还是封禁,两样一起写)。同一处写清两件事:内容都还在、之后记的只留在这台;怎么重新加入。
  "sync.goneLeft": { zh: "你已退出这个账户", en: "You have left this account" },
  "sync.goneRevoked": { zh: "这台已经不在这个账户里了(被移出去了,或者账户被停用了)", en: "This device is no longer in this account (it was removed, or the account was suspended)" },
  // #140:账户在别的设备上被注销了。不走「重置再输码」那条路(没有账户可回了)。
  "sync.goneClosed": { zh: "这个账户已注销", en: "This account has been deleted" },
  "sync.goneClosedNext": { zh: "想再同步的话,先关掉同步,再重新创建一个账户。", en: "To sync again: turn sync off here, then create a new account." },
  "sync.turnOff": { zh: "关掉同步", en: "Turn sync off" },
  "sync.turnedOff": { zh: "同步关掉了,笔记都还在这台上", en: "Sync is off; your notes are still on this device" },
  "sync.goneKeep": { zh: "这台上的内容都还在。以后在这台记的,也只留在这台。", en: "Everything on this device is still here; what you note from now on stays only on this device." },
  "sync.goneRejoin": { zh: "想重新加入的话,先把只有这台上才有的那几条复制出来,再到「空间」里给这一本点「⋯」→「重置」,然后输入配对码加入。", en: "To rejoin: first copy out the entries that exist only on this device, then in Spaces tap “⋯” on this notebook → Reset, and join again with a pairing code." },
  // 161 / W4 Q2(WM-14 / WM-17):没开同步时第一屏那几句(指南原话搬过来)。
  // 165 / W5 A34(WM-07):「这台手机」→「这台设备」(平板上也是这几句;安卓平板同病)。
  "sync.introOff": { zh: "平时你记的东西只存在这台设备上,卸载了就没了;想留一份,去 设置 → 备份。想在别的设备上也看到,就打开同步:内容会先在这台上加密再发出去,服务器看不到你写了什么。", en: "Your notes normally live only on this device and are gone if you uninstall; to keep a copy, use Settings → Backup. To see them on your other devices too, turn on sync: everything is encrypted here before it leaves, and the server can't see what you wrote." },
  // 同上,没有备份这条路的端(鸿蒙,HAS_SAF_BRIDGE = false)那一句:⛔ 别指去「设置 → 备份」(那一节在这一端只说「这一端还没有备份」)。
  "sync.introOffNoBackup": { zh: "平时你记的东西只存在这台设备上,卸载了就没了,这个版本还不能备份。想在别的设备上也看到,就打开同步:内容会先在这台上加密再发出去,服务器看不到你写了什么。", en: "Your notes normally live only on this device and are gone if you uninstall; this build can't make backups yet. To see them on your other devices too, turn on sync: everything is encrypted here before it leaves, and the server can't see what you wrote." },
  // Q2 / Q3:地址框下那一行,跟着框里的值说(预填的是这台最近一次连上的那台,从没连过才是官方那台)。
  // 115:选服务器那一组(几选一 + 下面一行说明;选「其他」才露地址框)。{host} 从代码里来 ⇒ 国内渠道的包里没有境外那台的地址。
  "sync.serverSite": { zh: "官网版", en: "Website" },
  "sync.serverStore": { zh: "应用商店版", en: "App store" },
  "sync.serverOther": { zh: "其他", en: "Other" },
  "sync.serverSiteHint": { zh: "从官网或微软商店装的朱简,默认用这台:{host}", en: "Zhujian from the website or the Microsoft Store uses this one by default: {host}" },
  "sync.serverStoreHint": { zh: "从国内手机应用商店装的朱简(比如鸿蒙版),默认用这台:{host}", en: "Zhujian from a phone app store in mainland China (such as the HarmonyOS version) uses this one by default: {host}" },
  "sync.serverOtherHint": { zh: "你自己搭了服务器,或者老设备上显示的是别的地址,就填在这里。每台服务器上的账户是分开的,互相不通。", en: "For a server you run yourself, or when your existing device shows another address. Each server has its own separate accounts." },
  // 出码页上写服务器:带上对面表单里的叫法,那边照着点。
  "sync.serverNamed": { zh: "{name}({url})", en: "{name} ({url})" },
  "sync.listSep": { zh: "、", en: ", " },
  "sync.warnSep": { zh: ";", en: "; " },
  "sync.frozen": { zh: "有设备的同步记录和这边对不上,已经先停下和它的同步:{list}。这种情况要人工处理,请到「反馈」里告诉我。", en: "Some devices' sync history doesn't match this one, so syncing with them has been stopped: {list}. This needs to be sorted out by hand: please tell me through Feedback." },
  // 878:对端版本较新(core `status.skew`,sync-protocol §5.3 许诺的那句);同桌面 sync.skewWarn,两端逐字同。
  "sync.skewWarn": { zh: "另一台设备装的朱简比这台新。把这台也更新一下,就能接着同步。", en: "Another device has a newer Zhujian. Update this one too and syncing will continue." },
  "sync.altCreateMain": { zh: "没有其他设备?创建新账户", en: "No other device? Create an account" },
  "sync.altCreateOther": { zh: "开启多端同步(创建账户)", en: "Turn on sync (create an account)" },
  "sync.infoAccount": { zh: "账户号", en: "Account ID" },
  "sync.copyAccount": { zh: "复制账户号", en: "Copy account ID" },
  "sync.accountCopied": { zh: "账户号已复制", en: "Account ID copied" },
  "sync.infoServer": { zh: "服务器", en: "Server" },
  // 「账户」折叠(#140):与桌面逐字同(src/locales/sync.ts;登记在 check-i18n-drift 的 CROSS_END_KEYS)。⛔ 不写价格与「免费几台」。
  "plan.unknown": { zh: "连上服务器才看得到台数和用量。", en: "Connect to the server to see the device limit and usage." },
  "plan.unknownOld": { zh: "这台服务器的版本旧,看不到台数和用量。", en: "This server runs an older version, so the device limit and usage aren't shown." },
  "plan.devices": { zh: "设备", en: "Devices" },
  "plan.devicesOf": { zh: "{n} 台,最多 {max} 台", en: "{n}, up to {max}" },
  "plan.devicesMax": { zh: "最多 {max} 台", en: "Up to {max}" },
  "plan.usage": { zh: "本月用量", en: "This month" },
  "plan.usageUnder": { zh: "{used}({quota} 以内不变慢,{date}重新算)", en: "{used} (full speed up to {quota}; starts over {date})" },
  "plan.usageOver": { zh: "{used}(超过 {quota} 了,{date}之前会慢一些,不会断)", en: "{used} (over {quota}: slower until {date}, but never cut off)" },
  "plan.until": { zh: "有效期", en: "Valid until" },
  "plan.untilDate": { zh: "到{date}", en: "{date}" },
  "plan.untilPast": { zh: "{date}到期了", en: "{date} (ended)" },
  "plan.homeSoon": { zh: "账户的有效期到{date}。到期后能连的台数和每月流量会变少,笔记都在。", en: "This account is valid until {date}. After that it covers fewer devices and less monthly data; your notes all stay." },
  "plan.homePast": { zh: "账户的有效期{date}到了,能连的台数和每月流量变少了,笔记都在。", en: "This account ended on {date}: it now covers fewer devices and less monthly data. Your notes are all still here." },
  "plan.homeOver": { zh: "这个月用了 {used},{date}之前同步会慢一些,不会断。", en: "You've used {used} this month: sync is slower until {date}, but never cut off." },
  "plan.payNew": { zh: "想连更多设备?付一次管一年,价格写在打开的网页上。", en: "Need more devices? One payment covers a year; the price is on the web page that opens." },
  "plan.payMore": { zh: "没到期也能付,从原来的到期日往后加。", en: "You can pay before it ends; the new year is added after the current end date." },
  "plan.payAgain": { zh: "再付一年,台数和每月流量就回来。", en: "Pay for another year to get the devices and monthly data back." },
  "plan.goPay": { zh: "去付款", en: "Go to payment" },
  "plan.goPayMore": { zh: "再付一年", en: "Pay for another year" },
  "plan.close": { zh: "注销账户…", en: "Delete account…" },
  "plan.closeOffline": { zh: "想注销账户,得先连着服务器。", en: "To delete the account, this device has to be connected to the server first." },
  "plan.closeNotAdmin": { zh: "想注销账户,去带「管理」徽章的那台上做(「设备名单」里看得到是哪台)。", en: "To delete the account, do it on a device with the “Admin” badge (see Devices)." },
  "plan.closeQ": { zh: "注销这个账户?", en: "Delete this account?" },
  "plan.closeL1": { zh: "服务器上这个账户的登记、设备名单、还没送到的加密内容都会删掉,找不回来,账户号也不能再用。", en: "The server deletes this account's record, its device list, and any encrypted content not yet delivered. This cannot be undone, and the account ID can't be used again." },
  "plan.closeL2": { zh: "笔记一条不少,都留在各台设备上;只是它们之后不再互相同步。所以先等几台都同步完,再来注销。", en: "Your notes all stay on each device, but the devices stop syncing with each other. So let them finish syncing first." },
  "plan.closePaid": { zh: "付过的剩余时间也一起没了;付款还不到 14 天的,会全额退给你。", en: "The paid time you have left goes too; if you paid less than 14 days ago, you get a full refund." },
  "plan.closeYes": { zh: "注销账户", en: "Delete account" },
  "plan.closed": { zh: "账户已注销,笔记都还在这台上", en: "Account deleted; your notes are still on this device" },
  "sync.needServer": { zh: "先填服务器地址", en: "Enter the server address first" },
  "sync.needCode": { zh: "先填配对码", en: "Enter the pairing code first" },
  "sync.joining": { zh: "加入中…", en: "Joining…" },
  "sync.join": { zh: "加入", en: "Join" },
  "sync.connectedNameHint": { zh: "连上了,正在初始同步…(到「空间」里可以给这一本起个名字)", en: "Connected, initial sync running… (you can name this space in the Spaces panel)" },
  "sync.connected": { zh: "连上了,正在初始同步…", en: "Connected, initial sync running…" },
  "sync.noCamera": { zh: "朱简还不能用相机,所以扫不了码。可以手动输入配对码,或者到系统设置里允许朱简用相机。", en: "No camera permission, so scanning is unavailable. Enter the pairing code by hand, or grant Zhujian camera access in system settings." },
  // 125:没有相机 / 被别的应用占着 / 扫到一半断了。{why} 是系统的原话。
  "sync.cameraFailed": { zh: "相机打不开({why}),可以手动输入配对码。", en: "The camera is unavailable ({why}). Enter the pairing code by hand instead." },
  "sync.phasePreparing": { zh: "准备中…", en: "Preparing…" },
  "sync.phasePairing": { zh: "正在配对…", en: "Pairing…" },
  "sync.phaseBooting": { zh: "正在取回账户里的内容…", en: "Fetching account data…" },
  "sync.phasePublishing": { zh: "正在把空间建好…", en: "Setting up the space…" },
  "sync.phaseIntegrating": { zh: "正在加进空间列表…", en: "Adding to the space list…" },
  // 国内渠道(渠道接缝 ASK_OTHER_SERVER):要加入的账户不在官方那台上,先说清数据会发到哪。「可能」:{host} 也可以是用户自己搭的。
  "sync.otherServerQ": { zh: "这个账户在另一台服务器上", en: "This account is on another server" },
  "sync.otherServerBody": { zh: "它在 {host},不是应用商店版默认用的那台。加入以后,你的内容(先在这台上加密)、设备标识和 IP 地址都会发到那里,那里可能在中国境外。", en: "{host}, not the one the app store version uses by default. If you join, your content (encrypted on this device first), device ID and IP address go there, and it may be outside mainland China." },
  "sync.otherServerYes": { zh: "同意并加入", en: "Agree and join" },
  "sync.joinInFlight": { zh: "已经在加入一个空间了,等它完成再来", en: "A “Join a space” is already running" },
  "sync.joinWarn": { zh: "(注意:{list})", en: " (note: {list})" },
  "sync.joined": { zh: "已加入空间「{name}」{warn}", en: "Joined space “{name}”{warn}" },
  // 161 / W4 Q13 ★①(A44):回执写明这一本在这台叫什么(名字怎么来的不动,space-entry-plan §3.6);旁边一枚「改名」。
  "sync.joinedUnnamed": { zh: "已加入空间。对方没给它起过名字,这里先叫「{name}」{warn}", en: "Joined the space. The other side never named it, so here it is called “{name}” for now{warn}" },
  "sync.joinedTwin": { zh: "已加入空间「{name}」,这台上原来也有一本叫这个名字{warn}", en: "Joined space “{name}”, which has the same name as a notebook already on this device{warn}" },
  "sync.joinedStay": { zh: "已加入空间「{name}」。先把正在写的保存好,再到「空间」里切过去{warn}", en: "Joined space “{name}”; save what you are editing, then switch over from the Spaces list{warn}" },
  "sync.creating": { zh: "创建中…", en: "Creating…" },
  "sync.createAccount": { zh: "创建新账户", en: "Create an account" },
  "sync.requestingCode": { zh: "申请配对码…", en: "Requesting a code…" },
  "sync.pairServer": { zh: "服务器", en: "Server" },
  "sync.pairCode": { zh: "配对码", en: "Pairing code" },
  "sync.pairCopyText": { zh: "服务器地址:{server}\n配对码:{code}", en: "Server: {server}\nPairing code: {code}" },
  // ⚠ 这句给的是**电脑端**的路,措辞与桌面可见文案逐字对齐(「同步」= 侧栏那枚钮、
  // 「用配对码加入」= 桌面 sync.joinLink 那一行的后半句、「空间…」= shell.spacesEntry、「加入空间」=
  // notebook.joinSpace)。⛔ 别写成「点左上角的「空间」」—— 那枚徽章**只有一个空间时
  // 整个藏起**(notebook.ts::refreshSpaceEntry),而那正是收到配对码那台电脑的常态。
  // ⚠ 这句给的是**另一台**的路,措辞与桌面可见文案逐字对齐(「同步」= 侧栏 / 顶栏那枚钮、
  // 「用配对码加入」= 桌面 sync.joinLink 那一行的后半句与本端 shell.syncAltPair、「加入空间(输入配对码)」= 桌面 notebook.joinSpace 与本端
  // shell.joinAlt)。161 / W4(WM-15 / N-3):此前只写电脑那条路,对方是另一部手机时对不上;Q16:写几点失效。
  "sync.pairNote": { zh: "在另一台设备上打开朱简的「同步」。它没开过同步,就点「用配对码加入」;已经有自己的账户了,就走「空间」→「加入空间(输入配对码)」。服务器和配对码照上面两行填。对方加入并完成初始同步之前,先别切换空间,别点「全部同步」,也别让这台熄屏或退到后台。配对码 {until} 前有效,只能用一次。", en: "On the other device, open Sync in Zhujian: if it has never set up sync, choose “Join with a pairing code”; if it already has its own account, go to its Spaces → “Join a space (enter a pairing code)” instead. Fill in both the server and the pairing code as shown above. While the code is out and the other side is doing its initial sync, do not switch spaces or run Sync all, and keep this device awake in the foreground. The code expires at {until} and can be used once." },
  "sync.pairAgain": { zh: "重新出码", en: "Issue a new code" },
  "sync.addDevice": { zh: "添加设备", en: "Add device" },
  "sync.bootProgress": { zh: "正在取回账户里的内容 {received} / {total}", en: "Fetching account data {received} / {total}" },
  // Q2(WM-14):只有一个空间时同步面不写空间名 ⇒ 回执说是哪一本的账户。
  "sync.accountCreatedFor": { zh: "「{name}」的账户建好了,同步已经打开", en: "Account created for “{name}”, sync is on" },
  "sync.copied": { zh: "已复制,到另一台设备上粘贴", en: "Copied; paste it on the other device" },
  "sync.copyFailed": { zh: "没复制成,长按选中文字再复制吧", en: "Copy failed; long-press to select the text and copy it by hand" },
  "sync.bootWaiting": { zh: "正在等另一台设备把内容发过来…", en: "Waiting for another device to send your content…" },
  "sync.snapshotDone": { zh: "内容收齐了({total}),正在检查并存进来…", en: "Everything received ({total}), checking and saving…" },
  "sync.snapshotProgress": { zh: "正在接收内容 {received} / {total}({pct}%)", en: "Receiving content {received} / {total} ({pct}%)" },
  "sync.pairDone": { zh: "新设备加入了,正在取回全部内容。这台看不到它取到哪儿了,等那边的同步状态不再是「初始同步中…」,就可以离开这一页。", en: "The new device has joined the account and is now fetching everything; this device can't see its progress. Once its sync status no longer says “Initial sync…”, you can leave this page." },
  "sync.pairFailed": { zh: "配对没成:{detail}", en: "Pairing didn't go through: {detail}" },
  // 设备管理面(identity-plan §5.8/§5.9;android/src/devices.ts)。⚠ 两端各一份独立字典、
  // 键空间独立;这一族与桌面同名的键**刻意不进** CROSS_END_KEYS —— 端间措辞可以各自随
  // 形态走(手机把「设为管理」的说明并进确认条问句,桌面单列一行)。
  // §5.9 那段话术**一句都不能省**:「踢掉 ≠ 数据收回」是团队场景下最危险的误解。
  "devices.entry": { zh: "设备名单", en: "Devices" },
  "devices.loading": { zh: "正在读取设备名单…", en: "Loading the device list…" },
  "devices.unavailable": { zh: "现在还看不了设备名单。连上服务器后,再打开这一页试试。", en: "The device list isn't available yet. Open this page again once you're connected to the server." },
  "devices.refresh": { zh: "刷新", en: "Refresh" },
  "devices.refreshing": { zh: "读取中…", en: "Loading…" },
  "devices.noAdmin": { zh: "这个空间还没有管理设备,所以现在管不了名单。请联系搭这台服务器的人,指定一台。", en: "No admin device has been set for this space yet: device management is unavailable. Ask the server operator to designate one." },
  "devices.oneAdminHint": { zh: "最好再设一台管理设备,免得这台丢了没人能管。", en: "Consider setting a second admin device, in case this one is lost." },
  // 161 / W4 A7 = Q7 ★①(WM-08 / WP-20):只剩本机这一台管理设备时,「退出账户」那枚钮换成这一行灰字(只按名单里的「管理」徽章在本机判;
  // 服务器那条「至少留一台」照旧,这里只是不让人下了决心再被拒)。
  "devices.lastAdminNoLeave": { zh: "账户里只有这一台管理设备,还不能退出。先把另一台设成管理设备,再来退。", en: "This is the account's only admin device, so it can't leave; to leave, first make another device an admin." },
  // 161 / W4 Q16(WP-15 后半):没起名的设备只有一串编号,认不出哪台是哪台 ⇒ 那一行下面说一句去哪儿起名。
  "devices.unnamedHint": { zh: "在那台的 设置 → 本机别名 起个名就好认了", en: "Give it a name under Settings → Device alias on that device to tell it apart" },
  "devices.unnamedHintSelf": { zh: "在 设置 → 本机别名 给这台起个名就好认了", en: "Give this device a name under Settings → Device alias to tell it apart" },
  // 权限差别此前只在行上表达(没权限的按钮不显示)—— 非管理设备看到的是一张什么都点不了
  // 的名单,不知道是自己没权限还是功能没做(用户面 121;与桌面同句)。
  "devices.whoCanRemove": { zh: "只有带「管理」徽章的设备能移除别的设备,其他设备只能自己退出。", en: "Only devices with the “Admin” badge can remove other devices; any other device can only leave on its own." },
  "devices.badgeThis": { zh: "本机", en: "This device" },
  "devices.badgeAdmin": { zh: "管理", en: "Admin" },
  // 161 / W4 A30(WM-22):照指南叫「完整编号」。
  "devices.copyId": { zh: "复制完整编号", en: "Copy full ID" },
  "devices.idCopied": { zh: "设备编号已复制", en: "Device ID copied" },
  "devices.copyFailed": { zh: "没复制成,长按选中文字再复制吧", en: "Copy failed; long-press to select the text and copy it by hand" },
  "devices.remove": { zh: "移除", en: "Remove" },
  "devices.leave": { zh: "退出账户", en: "Leave account" },
  "devices.grantAdmin": { zh: "设为管理", en: "Make admin" },
  "devices.revokeAdmin": { zh: "取消管理", en: "Remove admin" },
  "devices.ok": { zh: "确定", en: "Confirm" },
  "devices.removeQ": { zh: "移除「{name}」?", en: "Remove “{name}”?" },
  "devices.removeYes": { zh: "移除", en: "Remove" },
  "devices.removeL1": { zh: "以后它不能再通过服务器同步这个空间了。", en: "It will no longer be able to sync this space through the server." },
  "devices.removeL2": { zh: "它上面已经有的内容还在,不会被删掉。", en: "Everything already on that device stays there." },
  // 161 / W4 A38(WP-02):移除确认照指南一句不省 —— 与桌面同键同句(CROSS_END_KEYS);此前两端都漏了第三条与「移除不够」。
  "devices.removeKeys": { zh: "配对时给它的账户密钥,还有它手里那份完整的内容,都收不回来。", en: "The account key it received when pairing, and the complete copy it holds, cannot be taken back either." },
  "devices.removeL3": { zh: "如果它和你的设备连着同一个 wifi:名单里的其他设备从服务器取到新名单后,就会断开和它的直连。一般马上就断,网络不好可能要几分钟;哪台一直取不到名单,就可能还和它直接同步着。", en: "If it is on the same wifi: every device still on the list drops its direct local-network link to it as soon as that device can fetch the current list from the server; usually at once, or a few minutes later on a poor connection; a device that cannot fetch the list may keep syncing with it directly." },
  "devices.removeL4": { zh: "它要是还有没同步出来的内容,先让它联网同步完,再移除。以后想重新加入,得先清空它那边的数据,只有它才有的内容就找不回来了。", en: "If it still holds unsynced content, let it come online and finish syncing first; rejoining requires wiping its data, and anything only it had will be lost." },
  "devices.removeIsolate": { zh: "要是设备丢了,或者有人要彻底离开,光移除不够,因为它手里还有密钥。这时得把整个账户重置,所有设备重新配对、换一把新密钥。需要这么做,写信告诉我:", en: "To cut it off completely (a lost device, or someone leaving for good), removing is not enough: it already holds the key, so the whole account has to be reset (every device pairs again with a new account key). To do that, write to me:" },
  "devices.removeIsolateGo": { zh: "反馈", en: "Feedback" },
  "devices.leaveQ": { zh: "让这台退出这个账户?", en: "Remove this device from the account?" },
  "devices.leaveYes": { zh: "退出", en: "Leave" },
  "devices.leaveL1": { zh: "以后这台不能再通过服务器同步这个空间了。", en: "This device will no longer be able to sync this space through the server." },
  "devices.leaveL2": { zh: "这台上已经有的内容都还在,不会被删掉。", en: "Everything already on this device stays here." },
  "devices.leaveL3": { zh: "这台要是还有没同步出来的内容,先同步完再退出。以后想重新加入,得先清空这台上这个空间的数据,只有这台才有的内容就找不回来了。", en: "If this device still holds unsynced content, finish syncing first; rejoining requires wiping this space on this device, and anything only it had will be lost." },
  "devices.grantQ": { zh: "把「{name}」设为管理设备?", en: "Make “{name}” an admin device? " },
  "devices.grantL1": { zh: "它以后可以移除别的设备,也可以改谁是管理设备。", en: "That device will be able to remove other devices and change the list of admin devices." },
  "devices.revokeQ": { zh: "取消「{name}」的管理设备身份?", en: "Remove admin rights from “{name}”? " },
  "devices.revokeL1": { zh: "它以后不能再移除设备,也不能改谁是管理设备。同步照常。", en: "It will no longer be able to remove devices or change the admin list; it keeps syncing normally." },
  "devices.removedToast": { zh: "已移除「{name}」", en: "Removed “{name}”" },
  "devices.leftToast": { zh: "这台已经退出这个账户", en: "This device has left the account" },
  "devices.grantedToast": { zh: "「{name}」已设为管理设备", en: "“{name}” is now an admin device" },
  "devices.revokedToast": { zh: "已取消「{name}」的管理设备身份", en: "“{name}” is no longer an admin device" },
  "devices.departedToast": { zh: "「{name}」已经不在这个空间里了", en: "“{name}” has been removed from this space" },
});
