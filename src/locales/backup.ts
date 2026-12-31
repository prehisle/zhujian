// src/backup.ts(设置面里的「备份」一节)的文案分片(412,backup-plan 笔①-a)。
//
// ⚠ 后端(Rust)的诊断串**刻意不翻**(i18n-plan 的边界),失败原因原话直接显示 ——
// 这一份只管界面自己那些话。⚠ §9 那几条诚实边界是**判据不是修辞**,改措辞前先读那一节:
// ⛔ 不许写成「丢了码谁也解不开」(钥还躺在 `.backup.json` 里时那句就是假的);
// ⛔ 不许暗示「有备份 = 不会丢」(那是耐久性承诺,sync-plan 那条红线不许越)。
//
// ⛔ **⚠ / ⛔ / ⭐ 这类记号,只许出现在「容器本身不带严重性」的文案里**(651 立):
// 它们是**内部文档的约定**,写进产品文案就是把仓里的行文习惯漏给用户看。判据是渲染点 ——
// `hkset-msg err` / `sync-err` / 安卓 `warn-ink` 的颜色都是 `--seal`(朱砂),**颜色已经把话说了**,
// 再加一个 ⚠ 是同一件事说两遍;而 `settings-sub`(折叠里的说明)与 `bkup-file`(`--ink-faint` 灰)
// **不带任何严重性**,那里的记号是唯一的信号,⛔ 别裸删。
// ⭐ 651 按这条清了一遍:朱砂容器里那 8 处记号全删,灰容器里的 4 处原样留着。
// ⛔ `restoreLead1` 上原本那个 **⭐** 是最不该有的一个 —— 它在仓里的意思是「意外发现」,
//    对用户毫无意义,而那句话本身是**安心话不是警告**,连替代视觉都不需要,直接删。
import { defineMessages } from "./entry";

export const backup = defineMessages({
  "backup.title": { zh: "备份", en: "Backup" },
  "backup.sub": { zh: "把每个空间的全部内容加密成一个文件,放到你自己拿得到的地方,U 盘、网盘都行。没有备份码,谁也读不出里面的内容。备份文件要靠你自己保管好,它丢了我也找不回来。", en: "Encrypts everything in each space into one file you keep somewhere of your own: a USB drive or cloud drive is fine. Without the backup code nobody can read it. Keeping the file safe is up to you; if it’s lost, I can’t get it back." },
  "backup.notSet": { zh: "还没设置", en: "Not set up yet" },
  "backup.setUp": { zh: "设置备份", en: "Set up backup" },
  "backup.dirName": { zh: "备份到", en: "Back up to" },
  "backup.dirPh": { zh: "备份文件夹的完整路径", en: "Full path of the backup folder" },
  "backup.dirSaved": { zh: "存好了,下次备份就放到这里", en: "Saved, the next backup lands here" },
  "backup.openDir": { zh: "打开文件夹", en: "Open folder" },
  // W4 Q11 / WD-24:默认落点与主库同一块盘 —— 指南那句搬到「备份到」那一行下面(此前只在指南里)。
  "backup.dirNote": { zh: "默认放在这台电脑的数据文件夹里,和你的笔记在同一块硬盘上。怕硬盘坏的话,换成 U 盘或网盘文件夹的完整路径。", en: "By default this is in the app’s data folder on this computer, on the same disk as your library; to guard against a disk failure, enter the full path of a USB stick or cloud-drive folder instead." },
  "backup.runName": { zh: "手动备份", en: "Manual backup" },
  "backup.runDesc": { zh: "点一下,所有空间各备一份", en: "One click backs up every space" },
  // W4 A4(WD-03):「立即备份」那一行的说明格照实说有没有备份 —— 此前核对通过后写「备份已设置好」,
  // 其实一份都没有、自动备份也没开。W4 A19:这一趟的结果也写在这一格里,不往下插一段推版面。
  "backup.noBackupYet": { zh: "还没有备份。点「立即备份」现在就备一份,也可以打开下面的「自动备份」。", en: "No backup yet: click Back up now, or turn on Automatic backup below." },
  "backup.setUpNoBackup": { zh: "备份码核对好了,但还没有备份。点「立即备份」现在就备一份,也可以打开下面的「自动备份」。", en: "Backup code checked, but there is no backup yet: click Back up now, or turn on Automatic backup below." },
  "backup.setUpDone": { zh: "备份码核对好了。点「立即备份」就能备一份。", en: "Backup code checked. Click Back up now to make a backup with it." },
  "backup.ranOk": { zh: "{when} 备好 {n} 个空间:{spaces}", en: "{when}: backed up {n} {n|space|spaces}: {spaces}" },
  "backup.nameSep": { zh: "、", en: ", " },
  "backup.ranPartly": { zh: "这次没有全部备好,哪里没成写在下面", en: "This run didn’t fully succeed; details below" },
  "backup.runNow": { zh: "立即备份", en: "Back up now" },
  "backup.running": { zh: "正在备份…先加密,再从头核对一遍,内容多的话要等一会儿", en: "Backing up… (encrypting, then checking everything once more; more content takes longer)" },
  "backup.retryCleanup": { zh: "重试清扫", en: "Retry cleanup" },
  "backup.cleaning": { zh: "清扫中…", en: "Cleaning…" },
  "backup.cleanNowOk": { zh: "清理好了,可以备份了", en: "The staging area is clean, backups are available again" },
  // 仪式(§5:显示 → 完整回输 → 对上了才落盘;⛔ 不许退化成勾「我已抄下」)。
  "backup.ceremonyIntro": { zh: "这是你的备份码,现在就抄下来。抄在纸上、存进密码管理器都行,别只留在这台电脑上。{perDevice}", en: "This is your backup code. Write it down now: on paper or in a password manager, not only on this computer. {perDevice}" },
  "backup.ceremonyWarn": { zh: "要是备份码丢了,存着这把备份密钥的设备也都没了,已有的备份就谁也打不开了,我也不行。没有找回的办法。", en: "Once the backup code and every device that still holds this backup key are gone, no one can open your existing backups, including me. There is no recovery channel." },
  "backup.ceremonyConfirmPh": { zh: "把上面的备份码抄回来", en: "Type the backup code back in" },
  "backup.ceremonyConfirm": { zh: "抄好了,核对", en: "I wrote it down; check it" },
  "backup.ceremonyCancel": { zh: "取消", en: "Cancel" },
  // W4 X-06:两端同一句(手机那边同键同值,CROSS_END_KEYS 登记)—— 每台设备的备份码是它自己的。
  "backup.perDeviceCode": { zh: "每台设备的码都不一样,拿哪台的备份去恢复,就填哪台的码。", en: "Each device has its own code; to restore a backup, enter the code of the device that made it." },
  // W4 A18(WD-18):抄错时说出错在哪一组(设置时码就在手上,逐组比);恢复时码的形状不对也指到那一组,
  // 两处一个口径。⛔ 只是挑话:码对不对恒由 core 判(backup.ts `codeShapeProblem` 头注)。
  "backup.codeEmpty": { zh: "框里还是空的。照着上面那串码一组一组输进来,再点「抄好了,核对」。", en: "The box is still empty: type in the code above, group by group, then click “I wrote it down; check it”." },
  "backup.codeGroupDiff": { zh: "第 {n} 组对不上:上面是「{want}」,你输的是「{got}」。改好这一组再核对。", en: "Group {n} doesn’t match: the code above has “{want}”, the box has “{got}”. Fix that group and check again." },
  "backup.codeBadChar": { zh: "备份码里不会有「{ch}」,看看第 {n} 组是不是抄错了。", en: "Group {n} contains “{ch}”, which never appears in a backup code. Check that group and try again." },
  "backup.codeGroupLen": { zh: "第 {n} 组你输了 {len} 位,应该是 {per} 位。看看这一组再试。", en: "Group {n} has {len} {len|character|characters}; each group has {per}. Check that group and try again." },
  "backup.codeLen": { zh: "备份码有 {groups} 组、一共 {total} 位,你输了 {len} 位。看看是不是漏抄或多抄了一组。", en: "A backup code is {groups} groups, {total} characters in all; this has {len}. Check for a missing or extra group." },
  // 结果(⭐ 部分成功必须摊开;有 fatal 时「剩下的根本没跑」要与「跑了但失败」显著区分)。
  "backup.reportMade": { zh: "备好 {n} 个空间", en: "Backed up {n} {n|space|spaces}" },
  "backup.reportNone": { zh: "这次一个空间都没备成", en: "Nothing was backed up this time" },
  "backup.reportFailed": { zh: "有 {n} 个没备成", en: "{n} failed" },
  "backup.reportSkipped": { zh: "还有 {n} 个空间没轮到,前面出错就停下了", en: "{n} further {n|space was|spaces were} not attempted at all; the batch stopped" },
  "backup.reportFatal": { zh: "整批停下:", en: "The batch stopped: " },
  "backup.leftoverUnverified": { zh: "这个文件写出来了,但还没来得及检查,先别当它是一份能用的备份。", en: "This file was written but never verified. Do not count it as a usable backup yet." },
  "backup.leftoverInvalid": { zh: "⛔ 这个文件检查没通过,又删不掉。它不能当备份用,请你手动删掉它。", en: "⛔ This file failed verification and could not be deleted; it is not a backup. Please delete it by hand." },
  // 备份列表(§3.3 那条义务的落点)。⛔ **默认那句是「还没验过」,不是「有效」** ——
  // 名字 / 扩展名 / 大小都证明不了一份备份能不能打开,只有真解一遍才算。
  "backup.listName": { zh: "已有备份", en: "Existing backups" },
  "backup.listDesc": { zh: "上面那个文件夹里的备份文件(.zjbak)。能不能打开,点「验证」才知道", en: "The backup files (.zjbak) in the folder above; only Verify can tell you whether one opens" },
  // 折叠态那行汇总(2026-08-31 用户拍板「整节默认折叠」)。⛔ 「最新」说的是**盘上改动时刻**,
  // 与「能不能打开」无关 —— 别把这行写成任何形式的「有 N 份好备份」。
  "backup.listSummary": { zh: "{n} 份 · 最新 {when}", en: "{n} {n|file|files} · latest {when}" },
  "backup.listSummaryBare": { zh: "{n} 份", en: "{n} {n|file|files}" },
  "backup.listShow": { zh: "展开", en: "Show" },
  "backup.listHide": { zh: "收起", en: "Hide" },
  "backup.listReload": { zh: "刷新", en: "Refresh" },
  "backup.listEmpty": { zh: "这个文件夹里还没有备份。", en: "No backup files in this folder yet." },
  "backup.listUnverified": { zh: "还没验过", en: "Not verified yet" },
  "backup.listVerify": { zh: "验证", en: "Verify" },
  "backup.listRestore": { zh: "恢复这一份", en: "Restore this one" },
  "backup.listCopyPath": { zh: "复制路径", en: "Copy path" },
  "backup.listVerifying": { zh: "正在整个解一遍…", en: "Decrypting the whole file…" },
  // ⛔ 说的是「**现在**打得开」,不许追认「当初那趟备份成功了」(§3.3 那张表的 Verified 那行)。
  "backup.listOk": { zh: "现在打得开:{space} · {when} 备的 · 原库 {size}", en: "Opens right now: {space} · backed up {when} · {size} of library data" },
  // 坏配置:⛔ 绝不许在这里「重新设置一次」(那会换一把钥,已有备份从此打不开)。
  "backup.problemLead": { zh: "备份设置有问题:", en: "Something is wrong with the backup settings: " },
  "backup.problemHint": { zh: "别重新设置一次。那样会换一把新的备份密钥,以前的备份就永远打不开了。先把那个文件修好或找回来。", en: "Do not simply set it up again. That generates a new backup key and your existing backups would never open again. Repair or restore that file first." },
  // 两条诚实边界(§9;⛔ 不是修辞,别删)。⚠ 2026-08-31 起不再**常驻**:与 backup.sub 一起
  // 收进 pane 顶「说明」折叠(用户当面拍板「收纳不删」)—— 动的只是默认显不显,措辞照旧受 §9 管。
  "backup.footUninstall": { zh: "⚠ 卸载朱简以后,备份密钥和数据文件夹还留在电脑上。想清干净得自己动手删,但删之前先确认备份码在别处还抄着一份,不然你存在外面的备份可能就再也打不开了。", en: "⚠ Uninstalling Zhujian does not delete the backup key or the data folder. Clearing them is manual, but first make sure the backup code exists somewhere else, or the backups you keep elsewhere may never open again." },
  "backup.footSecrets": { zh: "⚠ 备份文件里有这台设备登录同步账户用的钥匙。谁同时拿到备份文件和备份码,就能看、也能改这个账户里的全部内容,所以两样都要像密码一样收好。", en: "⚠ A backup contains the keys this device uses to sign in to your sync account. Anyone with the backup file plus the code can read and change everything in the account — keep both as safe as a password." },
  // 自动备份(笔①-b,§15.5)。⛔ 频率与份数是**变量**:那个文件可以手改,写死就会说谎。
  "backup.autoName": { zh: "自动备份", en: "Automatic backup" },
  // 902 F2:钮上把「开 / 关的是什么」写全(此前是光秃秃的「开启」/「关闭」;「关闭」在设置浮层里读着像关掉这一页)。
  "backup.autoOn": { zh: "打开自动备份", en: "Turn on automatic backup" },
  "backup.autoOff": { zh: "关掉自动备份", en: "Turn off automatic backup" },
  // W4 A17(WD-07):开着时那一行照实写隔多久、留几份(此前只写「已开启」,两个数藏在「说明」折叠里)。
  "backup.autoStateOnDetail": { zh: "已打开 · {every}一次,每个空间留最近 {keep} 份", en: "On · runs {every}, keeping the {keep} most recent per space" },
  "backup.autoStateOff": { zh: "没打开", en: "Off" },
  "backup.autoDesc": { zh: "{every}一次,每个空间留最近 {keep} 份,更早的会自动删掉。", en: "Runs {every}, keeping the {keep} most recent copies per space; older ones are cleaned up." },
  // ⛔ 措辞按 backup-plan §15.3 末那一句照抄 —— 别写成「手动备份永远不会被自动删除」
  // (轮转与删除之间有一段收窄不掉的窗口,那句绝对承诺不成立)。
  "backup.autoManualSafe": { zh: "你自己点的备份不会被自动删掉。自动备的文件要是后来被换过,也不会再去动它。", en: "Manual backups are never entered into the automatic cleanup ledger; and once a file's identity no longer matches, automatic cleanup stops managing it." },
  "backup.autoLast": { zh: "上次自动备份:{when} · {what}", en: "Last automatic backup: {when} · {what}" },
  "backup.autoNotYet": { zh: "还没有自动备过。让朱简开着,很快就会备第一份。", en: "No automatic backup yet: while Zhujian is running, the first one comes shortly." },
  "backup.everyDays": { zh: "每 {n} 天", en: "every {n} {n|day|days}" },
  "backup.everyHours": { zh: "每 {n} 小时", en: "every {n} {n|hour|hours}" },
  "backup.everyMinutes": { zh: "每 {n} 分钟", en: "every {n} {n|minute|minutes}" },
  // ⭐ 420 补:这两条是「路径要列出来」那一格的落点 —— ⛔ 别退回只报数量。
  "backup.releasedLead": { zh: "这 {n} 份自动备份以后不会再自动删,留不留由你:", en: "These {n} automatic backups are no longer cleaned up automatically; they are yours to handle:" },
  "backup.retryLead": { zh: "这 {n} 份旧备份这次没能删掉,下次会再试:", en: "{n} older {n|backup|backups} could not be deleted this time; it will be retried:" },
  "backup.autoReset": { zh: "重置自动备份设置", en: "Reset automatic backup settings" },
  // ⭐ 与 problemHint 那条正相反:这份文件里没有备份钥,重置不会让任何备份变得打不开。
  "backup.autoResetHint": { zh: "这份设置里没有备份密钥,重置它不影响已有的备份,照样打得开。只是以前自动备的文件,以后不会再自动删,要你自己管。", en: "These settings hold no backup key. Resetting them cannot make any existing backup unreadable. The cost: older files already produced will no longer be cleaned up automatically; they become yours to manage." },
  "backup.autoBannerLead": { zh: "自动备份没跑顺", en: "Automatic backup had trouble" },
  "backup.autoBannerClose": { zh: "知道了", en: "Got it" },
  // 恢复(笔②,backup-plan §16;426)。⛔ **这几句是判据不是修辞**,改词前先读 §16.11:
  // ⛔ 不许写成「你的库回来了」(拿到的是**多出来的一个空间**);⛔ 不许暗示它覆盖了什么
  // 或接回了旧账户(恢复出来的空间**不同步**,直到你给它创建账户、把别的设备重新加进来)。
  "backup.restoreName": { zh: "从备份恢复", en: "Restore from a backup" },
  "backup.restoreDesc": { zh: "用一份 .zjbak 备份,恢复出一个新空间", en: "Turns a .zjbak file into a new space" },
  "backup.restoreOpen": { zh: "恢复…", en: "Restore…" },
  "backup.restoreClose": { zh: "收起", en: "Close" },
  // 前置提示:§16.2 的形 + §16.11 的诚实边界 + §16.9 的两个数(⛔ 一条都别删)。
  // 902 F7:恢复表单分三步的步名(序号 ①②③ 由 backup.ts 另挂);第 ② 步的名字沿用 backup.restoreCodePh「备份码」。
  "backup.restoreStepFile": { zh: "备份文件", en: "Backup file" },
  "backup.restoreStepBefore": { zh: "开始前要知道", en: "Before you start" },
  // 第 ③ 步里那只折叠的名字:里面是 restoreLead2 / restoreLead3(恢复之后才用得上的两句)。
  "backup.restoreAfter": { zh: "恢复之后会怎样", en: "What happens afterwards" },
  "backup.restoreLead1": { zh: "恢复不会覆盖你现有的任何内容。它会新建一个空间,原来的空间还在那儿,要不要删由你决定。", en: "Restoring never overwrites existing data: it creates a new space, and your current spaces stay exactly as they are; deleting them is your call." },
  "backup.restoreLead2": { zh: "恢复出来的空间先不同步,要等你给它创建账户、把别的设备重新加进来。原来的账户和其他设备都不受影响。", en: "The restored space does not sync until you create an account for it and pair your other devices again; it removes no device and makes no old account disappear." },
  "backup.restoreLead3": { zh: "恢复回来的是备份那一刻的内容。恢复完会多出一个空间,到时会告诉你它叫什么。", en: "You get the data as of the moment the backup was taken; restoring on the same machine leaves you with one extra space, and once it finishes you are told what it is called here." },
  "backup.restoreLead4": { zh: "开始以后不能取消,也看不到进度。中间要临时占用的硬盘空间,大约是笔记数据的 3 倍。", en: "Once started it cannot be cancelled and shows no progress; it temporarily needs roughly three times the library's size in free disk space." },
  // W4 Q11 / WD-20:路径从哪来。
  "backup.restoreFileHint": { zh: "上面「已有备份」里有的,点那一份的「恢复这一份」就填好了。从 U 盘或手机上拿来的,点「选文件…」去挑,或者直接填完整路径。", en: "For a file under Existing backups above, click its Restore this one and this is filled in; for one from a USB stick or a phone, click Choose file… or type in its full path." },
  "backup.restoreFilePh": { zh: "备份文件(.zjbak)的完整路径", en: "Full path of the backup file (.zjbak)" },
  // 161 / W4 Q11(WD-20):系统打开文件框,只列 .zjbak;选中即填完整路径(src-tauri backup_pick_file)。
  "backup.restorePick": { zh: "选文件…", en: "Choose file…" },
  "backup.pickTitle": { zh: "选一份朱简备份(.zjbak)", en: "Choose a Zhujian backup (.zjbak)" },
  "backup.pickFilter": { zh: "朱简备份", en: "Zhujian backup" },
  "backup.restoreCodePh": { zh: "备份码", en: "Backup code" },
  // ⭐ 这一句是 §16.6 那条坑的产品面:恢复不读本机配置,也绝不把输进来的码存下来。
  "backup.restoreCodeHint": { zh: "{perDevice}这台电脑没设置过备份也能恢复。你输的码不会存下来。", en: "{perDevice} It does not matter whether this computer has backup set up, and the code you type is never stored." },
  "backup.restoreGo": { zh: "开始恢复", en: "Start restoring" },
  "backup.restoreRunning": { zh: "正在恢复…先解密,再转成这一版的格式,从头核对一遍。中途不能取消", en: "Restoring… (decrypting, updating to this version’s format and checking everything; cannot be cancelled)" },
  "backup.restoreNeedFile": { zh: "要恢复哪一份?先填上备份文件的完整路径", en: "Which file? Enter the full path of the backup first" },
  "backup.restoreNeedCode": { zh: "还差备份码", en: "The backup code is still missing" },
  // 成功:⛔ 说的是「多了一个空间」,不是「你的库回来了、原样在原处」。
  // W4 A16(WD-09):写出新空间在这台叫什么(自动起的「未命名空间 · XXXX」也照实写),旁边一枚「去看看」。
  "backup.restoreDoneNamed": { zh: "恢复好了,放在新空间「{name}」里(这份是 {when} 备的)。", en: "Restored as a new space, “{name}” (backed up {when})." },
  "backup.restoreDoneWas": { zh: "备份时它叫「{name}」。", en: "In the backup it was called “{name}”." },
  "backup.restoreDoneNoName": { zh: "恢复好了,放在一个新空间里(这份是 {when} 备的),只是这会儿读不出它叫什么:", en: "Restored as a new space (backed up {when}); its name here couldn’t be read just now:" },
  "backup.restoreGoSee": { zh: "去看看", en: "Go there" },
  // 库已经在盘上、只是这一趟没装配上:⛔ 绝不许显示成「恢复失败」。
  "backup.restoreOnDisk": { zh: "内容已经恢复到硬盘上了,没有覆盖任何东西,只是还没能加进空间列表:", en: "The library is already restored on disk (nothing was overwritten); it just was not attached to the space list this time:" },
});
