// notebook 壳(窗控/侧栏/空间菜单/加入与重置/深链接)+ space.ts + hotkey-menu + zoom 的文案分片。
import { defineMessages } from "./entry";

export const chrome = defineMessages({
  "notebook.maximize": { zh: "最大化", en: "Maximize" },
  // W4 Q11 / WD-38:「捕获窗」换白话「随手记小窗」(用户拍定的词表)。
  "notebook.capturedIdea": { zh: "小窗里记下了一条随记", en: "Saved a note from the quick-note window" },
  "notebook.capturedTask": { zh: "小窗里记下了一张卡片", en: "Saved a card from the quick-note window" },
  "notebook.restoreDown": { zh: "向下还原", en: "Restore down" },
  "notebook.expandSidebar": { zh: "展开侧栏 ({mod}+B)", en: "Expand sidebar ({mod}+B)" },
  "notebook.collapseSidebar": { zh: "折叠侧栏 ({mod}+B)", en: "Collapse sidebar ({mod}+B)" },
  "notebook.spaceNotOnDevice": { zh: "这条在另一个空间里,那个空间不在这台设备上", en: "The space this item belongs to is not on this device" },
  "notebook.openFailed": { zh: "没能打开:{error}", en: "Could not open: {error}" },
  "notebook.itemNotFound": { zh: "找不到这条了,可能已经删掉", en: "Item not found (it may have been deleted)" },
  "notebook.clipboardLink": { zh: "剪贴板里有一条朱简链接", en: "There is a Zhujian link in the clipboard" },
  "notebook.open": { zh: "打开", en: "Open" },
  "notebook.close": { zh: "关闭", en: "Close" },
  // 全局快捷键被别的程序占着(W4 A6 / Q8 ★①):随记页顶上那条,点了直达设置「快捷键」页。与捕获窗那条同一句。
  "notebook.hotkeyBanner": { zh: "快捷键 {keys} 被别的程序占用了,点这里换一个", en: "Shortcut {keys} is taken by another program — click here to change it" },
  // 第一次点 ✕(W4 A5,tray-hint.ts):✕ 实为藏进托盘,第一次先说清。末尾点名的那一项 = shell.trayQuit。
  // Windows 托盘左键单击不开窗(留给双击),故写「双击」。
  "notebook.trayHintTitle": { zh: "关掉窗口,朱简还开着", en: "Closing the window keeps Zhujian running" },
  "notebook.trayHintBody": { zh: "点 ✕ 只是把窗口收进屏幕右下角的托盘,朱简还在后台开着,快捷键和截止提醒都要靠它。双击托盘里的朱简图标就能回来(图标可能收在 ^ 里)。真要退出,在图标上点右键,选最下面的「退出」。", en: "✕ only tucks the window into the tray at the bottom-right of the screen; Zhujian keeps running in the background — the shortcuts and due reminders need it. Double-click the Zhujian icon in the tray (it may be under ^) to bring it back; to really quit, right-click that icon and pick “Quit”, the last item in its menu." },
  // Linux 换一句(#136):GNOME 原样没有托盘,「双击托盘图标」那套说不通;退出走 Ctrl+Q。
  "notebook.trayHintBodyLinux": { zh: "点 ✕ 只是把窗口收起来,朱简还在后台开着,截止提醒要靠它。再打开一次朱简就能回来。真要退出,按 Ctrl+Q。", en: "✕ only hides the window; Zhujian keeps running in the background — the due reminders need it. Open Zhujian again to bring it back; to really quit, press Ctrl+Q." },
  "notebook.trayHintOkLinux": { zh: "知道了,收起来", en: "Got it, hide it" },
  "notebook.trayHintOk": { zh: "知道了,收进托盘", en: "Got it, hide to tray" },
  "notebook.joinPreparing": { zh: "准备中…", en: "Preparing…" },
  "notebook.joinPairing": { zh: "正在配对…", en: "Pairing…" },
  "notebook.joinBooting": { zh: "正在取回账户里的内容…", en: "Fetching account data…" },
  "notebook.joinPublishing": { zh: "正在落成空间…", en: "Setting up the space…" },
  "notebook.joinIntegrating": { zh: "正在装入空间列表…", en: "Adding to the space list…" },
  "notebook.joinBootingProgress": { zh: "正在取回账户里的内容 {received} / {total} MB", en: "Fetching account data {received} / {total} MB" },
  "notebook.joinWarnSuffix": { zh: "(注意:{warnings})", en: " (note: {warnings})" },
  "notebook.joinedStay": { zh: "已加入空间「{name}」{warn}。先把正在写的保存好,再从空间菜单切过去", en: "Joined space “{name}”{warn}; save or clear what you are editing, then switch over from the space menu" },
  "notebook.joined": { zh: "已加入空间「{name}」{warn}", en: "Joined space “{name}”{warn}" },
  // 161 / W4 Q13 ★①:加入回执旁那枚「改名」(没起过名 / 和这台某本同名时),直达空间菜单的改名那一行。
  "notebook.renameGo": { zh: "改名", en: "Rename" },
  "notebook.joinSpace": { zh: "加入空间(输入配对码)…", en: "Join a space (enter a pairing code)…" },
  "notebook.joinHint": { zh: "对方账户里的那一本会加到这台电脑上,变成一个新空间,现在这个空间不受影响。要是想让现在这一本和对方的合成一本,就用侧栏「同步」里的「用配对码加入」。", en: "This adds the other account's notebook to this computer as a new space; the current space is not affected. To merge the notebook you are in now with that account (contents from both sides combined), use “Join with a pairing code” under Sync in the sidebar instead." },
  // W4 A22(WD-13):「用配对码加入」那枚钮只在主空间、还没开同步时才有 —— 别的时候不再叫人去找它。
  "notebook.joinHintNoMerge": { zh: "对方账户里的那一本会加到这台电脑上,变成一个新空间。现在这个空间不受影响,两本各是各的,不会合到一起。", en: "This adds the other account's notebook to this computer as a new space; the current space is not affected, and the two stay separate." },
  "notebook.join": { zh: "加入", en: "Join" },
  "notebook.cancel": { zh: "取消", en: "Cancel" },
  "notebook.resetSpace": { zh: "重置当前空间…", en: "Reset current space…" },
  // 161 / W4 Q12(A40 / WP-13 的桌面对应):「旧设备身份请告知运营者吊销」是内部说法 ⇒ 换成用户自己做得到的那条路(值同手机 main.resetWarnSynced)。
  "notebook.resetWarnSynced": { zh: "这会删掉这台上这个空间的全部内容,删了找不回来。先确认另一台设备上有完整的一份,而且联着网,再继续。重置以后,可以用「加入空间」重新加入,再到一台管理设备的「设备名单」里,把这台原来的那一条移除。", en: "This deletes all data of this space on this device, irreversibly. Make sure another device has a complete copy online before continuing; afterwards you can rejoin via “Join a space”, then remove this device's old identity from Devices on an admin device." },
  // Q12:这一本已不在账户里(被移出 / 自己退出)时,点出之后记的那几条只在这里(值同手机 main.resetWarnGone)。
  "notebook.resetWarnGone": { zh: "这会删掉这台上这个空间的全部内容,删了找不回来。这台离开账户以后记的那几条,只有这里有,先复制出来再重置。重置以后,可以输入配对码重新加入。", en: "This deletes all data of this space on this device, irreversibly. Anything noted here after this device left the account exists only here: copy it out before resetting. Afterwards you can rejoin with a pairing code." },
  "notebook.resetWarnLocalOnly": { zh: "这个空间没开同步,内容只有这台上这一份。重置就是把它们全部永久删掉,哪儿都找不回来。", en: "Sync is not enabled for this space; this device holds the only copy. Resetting permanently deletes everything in this notebook, with no way to get it back." },
  "notebook.resetConfirm": { zh: "确认重置", en: "Confirm reset" },
  "notebook.spaceNotLoaded": { zh: "这个空间还没打开", en: "This space is not loaded" },
  "notebook.newSpace": { zh: "+ 新建空间", en: "+ New space" },
  "notebook.newSpacePh": { zh: "空间名,比如「家庭」", en: "Space name (e.g. “Family”)" },
  "notebook.spaceCreated": { zh: "空间建好了,现在就能记。想在几台设备上同步,到「同步」里创建账户。", en: "Space created. You can start noting right away. To sync across devices, create an account under Sync." },
  "notebook.renameSpace": { zh: "重命名当前空间", en: "Rename current space" },
  "notebook.renameSpacePh": { zh: "新名字", en: "New name" },
  // W3 159 / Q6(WD-17):切空间、改空间名做完都说一声(此前只有新建空间说话)。
  "notebook.switchedTo": { zh: "已切到「{name}」", en: "Switched to “{name}”" },
  "notebook.spaceRenamed": { zh: "空间已改名为「{name}」", en: "Space renamed to “{name}”" },
  "space.moved": { zh: "已移到「{name}」", en: "Moved to “{name}”" },
  // W3 159 / A12(WD-09):任务的列不随迁,一律落对方落点列的最上面 —— 回执说清落在哪、原来在哪。
  "space.movedTask": { zh: "已移到「{name}」,在「{col}」最上面", en: "Moved to “{name}”, at the top of “{col}”" },
  "space.movedTaskFrom": { zh: "已移到「{name}」,在「{col}」最上面(原来在「{from}」)", en: "Moved to “{name}”, at the top of “{col}” (it was in “{from}”)" },
  // W3 159 / Q4(WD-16 / WD-38):三处共用的移动面板(move-space.ts),照手机先说后果、选了空间再确认一拍。
  "space.moveTitle": { zh: "移到别的空间", en: "Move to another space" },
  "space.moveWarnPre": { zh: "移过去以后,这边就没有了;", en: "Moving to another space creates a new one there and keeps nothing here; " },
  "space.moveWarnBold": { zh: "以前改过的旧版本也会永久删掉,不会带过去", en: "the edit history is permanently deleted and does not come along" },
  "space.moveWarnPost": { zh: "。", en: "." },
  // ⚠ 这句不写列名:列能改名,落点列叫什么要读**对方**空间(选了空间后问句里点名,move-space.ts::pick)。
  "space.moveColNote": { zh: "卡片移过去以后,会放在那边新卡片的那一列,排在最上面。", en: "Columns don’t come along: over there a card always lands at the top of the column new cards go into." },
  // 165 / W5 A19(WD-21):这一行此前只写「移到」—— 看板菜单里换列那项也叫「移到」,换空间的面板里写全是哪种「移到」。
  "space.moveTo": { zh: "移到空间", en: "Move to space" },
  "space.moveQ": { zh: "移到「{name}」?", en: "Move to “{name}”?" },
  "space.moveQTask": { zh: "移到「{name}」?会放在那边「{col}」的最上面。", en: "Move to “{name}”? It lands at the top of “{col}” there." },
  "space.moveQTaskFrom": { zh: "移到「{name}」?会放在那边「{col}」的最上面,它原来在「{from}」。", en: "Move to “{name}”? It lands at the top of “{col}” there; it is in “{from}” now." },
  "space.moveYes": { zh: "确认移动", en: "Move it" },
  "space.moveCancel": { zh: "取消", en: "Cancel" },
  "space.moveGotIt": { zh: "知道了(刷新)", en: "Got it (refresh)" },
  "space.copiedSourceKept": { zh: "已经复制到那边了,但这边的原来那条没有删:{reason}。现在两边各有一份,你看过没问题,可以自己把这条删掉", en: "Copied to the target space, but the original was not deleted: {reason}. Both sides now have a copy; verify, then delete this one manually" },
  "space.copiedSourceUnconfirmed": { zh: "已经复制到那边了,但删这边原来那条时出了错,不确定删掉没有:{error}。请两边都看一眼,别再移一次", en: "Copied to the target space, but deleting the original failed (its state is unknown): {error}. Check both sides; do not move it again" },
  "space.imagesPending": { zh: "还有 {count} 张图没同步过来,等一会儿再移", en: "{count} attached {count|image|images} {count|has|have} not fully synced yet, try moving later" },
  "space.imageRef": { zh: "图{n}", en: "Image {n}" },
  "space.listSep": { zh: "、", en: ", " },
  // W3 159 / A2(WD-01):说清为什么挪不动、怎么办 —— 那张图已彻底删掉,而正文(含标题那行)里随手写的「图N」也算引用。
  "space.danglingRefs": { zh: "移不了:正文里写着「{refs}」,可那张图已经彻底删掉了。标题或正文里随手写的「图N」也算。把「{refs}」换个写法,再来移。", en: "Can’t move this: the text mentions {refs}, but that image has been deleted for good — any image mention written in the text or title counts as a reference. Reword {refs} in the text, then move it." },
  "space.mainSuffix": { zh: "(默认空间)", en: " (default space)" },
  "space.defaultName": { zh: "默认空间", en: "Default" },
  "space.unnamedName": { zh: "未命名空间 · {id}", en: "Unnamed space · {id}" },
  // 161 / W4 Q12 ★①:已不在账户里的那一本,空间菜单那一行与侧栏「同步」后面标这一句(键名与值同手机,登记 CROSS_END_KEYS)。
  "main.tagUnsynced": { zh: "已不再同步", en: "No longer syncing" },
  // 161 / W4 Q13 ★① = A44(WP-07 / X-01):主空间从没起过名时屏上叫「默认空间」,可这个名字不跟着走 —— 别的设备加入后叫「未命名空间 · XXXX」。空间菜单里标出来;⛔ 不落名字(space-entry-plan §3.6)。
  "notebook.unnamedMark": { zh: "(未起名)", en: " (no name yet)" },
  "notebook.unnamedMarkTitle": { zh: "这一本还没起过名。「默认空间」只是这台上的叫法,别的设备加入后,看到的是「未命名空间 · 四位码」。想在哪儿都叫同一个名,点「重命名当前空间」起一个。", en: "This notebook has never been named: “Default” is only what this computer calls it; on a device that joins it, it shows as “Unnamed space · code”. To have one name everywhere, use “Rename current space”." },
  "hotkeyMenu.actionsTitle": { zh: "操作(点开,或悬停卡片按 / 键)", en: "Actions (click to open, or hover the card and press /)" },
  "zoom.badge": { zh: "界面字号 {percent}%{limit}", en: "Text size {percent}%{limit}" },
  // 621:半角括号是本仓家风(zh 值里紧贴汉字的括号 171 处半角、全角只有这两条),收齐。
  "zoom.atMax": { zh: "(已到最大)", en: " (at maximum)" },
  "zoom.atMin": { zh: "(已到最小)", en: " (at minimum)" },
});
