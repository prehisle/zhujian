// 同步面(P4-d):当前空间的输码一屏 + 引导进度 + 状态;扫码加入(107)+
// 「一主两辅」互斥折叠(133)+ 加入空间(space-entry-plan §3)+ 创号(phone-space-plan
// §2.1;曾接一屏「恢复码强制仪式」与「查看恢复码」钮,整个拆掉了 —— 设计用途早被
// 备份码接走,见 backlog 用户面 125)+ 邀请设备出码页(§2.2)。
// 310 第③笔:自 main.ts 纯搬迁成模块(initX(Deps) 的形,面内控件与事件桥监听全在
// initSync 里挂——main.ts 在模块体同一同步 tick 内调用,先于任何事件派发,启动期
// 事件不丢);空间切换编排与事件代次账本仍住 main.ts,经 Deps 注入。行为零改动。
import { invoke } from "./ipc";
import { listen } from "@tauri-apps/api/event";
// **平台接缝**(OH-d/D3):扫码的实现按端分,由 vite 换成各自那份 `platform.ts`
// (安卓 125 起 = 页面自己开相机认码;鸿蒙 658 起 = Scan Kit 系统扫码页,此前 `HAS_SCANNER` 为 false、
// 两枚按钮整个不渲染 —— 那条摘 UI 的路还留着给将来没有扫码器的端)。判据见 `platform.ts`。
import { cancelScan, HAS_SCANNER, scanQrContent, writeClipboard } from "./platform";
// 渠道接缝(651):加入 / 建账户的地址框从没连上过时预填哪台(161 / W4 Q3)。
import { ASK_OTHER_SERVER, PAY_ON_SITE, SITE_URL, SYNC_DEFAULT_URL, SYNC_SERVERS } from "./channel";
import { encodeQR } from "qr";
import { openUrl } from "@tauri-apps/plugin-opener";
import { WECHAT } from "../../shared/feedback";
import { type AccountFace, atLimit, dayText, expiryOf, overQuota, payable, payMatters, payPage, sizeText } from "../../shared/plan";
import {
  getCurrentSpace,
  sinvoke,
  spaceLabel,
  syncCreateAccount,
  syncPairJoin,
  syncPairStart,
  type SpaceInfo,
} from "./api";
import {
  closeDevicesPanel,
  feedDevices,
  initDevices,
  openDevicesPanel,
  resetDevices,
  rosterDeparted,
} from "./devices";
import { currentLang, t } from "./i18n";
import { $, actionBar, confirmBar, confirmDanger, esc, fmtTimeOfDay, showBar, showError } from "./ui";
import { errDetail, errHtml, isClosed, isRevoked, showErr } from "./err";

/** 后端 `err_code::SEAT_LIMIT` 那句人话的判别片段(core `transport.rs` 的诊断串,
 *  Rust 诊断不翻)。**匹配字面量,不是显示文案** —— 翻它会破坏判据。 */
const SEAT_LIMIT_MARK = "同步席位已满";

// 事件桥的统一信封(后端 bridge_emit):space 标 + 代次 + 原 payload(§12)。过滤谓词
// acceptSpaced 与代次账本 seenGeneration 住 main.ts(space-foreground 监听要直写账本),
// 本模块经 Deps 拿谓词;类型随三个同步面监听搬来这边,main.ts 回头引用。
export type Spaced<T> = { space: string; generation: number; payload: T };

/** 服务器权威名册的一行(sync-proto `RosterEntry`;identity-plan §5.4)。**只有
 *  device_id 与管理标记,不带别名**——别名是 E2EE 的,服务器根本不知道。 */
export type RosterEntry = { device: string; admin: boolean };

export type SyncStatus = {
  configured: boolean;
  state: string; // off | connecting | booting | online | offline
  account_id: string | null;
  device_id: string | null;
  server_url: string | null;
  peers_online: number;
  error: string | null;
  frozen: string[];
  suspended: number;
  skew: boolean;
  clock_skew: boolean;
  /** 引导为什么停着(用户面 121;今天只有「没有在线设备」一句)。独占一格、不与 error 互相遮盖。 */
  boot_hint: string | null;
  /** 服务器权威名册;**`null` = 不知道**(未连上 / attach 那枚推送丢了 / 服务器版本旧)。
   *  ⛔ 消费方不许把它折成空数组(§5.16.2-7):拿不到就不给操作面。会话结束即回 `null`。 */
  roster: RosterEntry[] | null;
  /** 账户的台数上限、本月用量、有效期(#140);**`null` = 不知道**,与 `roster` 同一套规矩。 */
  account: AccountFace | null;
};

type Deps = {
  /** 单一 activePane 的开面入口(main.ts openPane):同步面顶栏入口也走它。 */
  openPane: (name: string) => void;
  /** 事件桥过滤谓词(main.ts acceptSpaced):space+generation 双过滤,账本住 main.ts。 */
  acceptSpaced: (e: { space: string; generation: number }) => boolean;
  /** 空间列表影子(main.ts spacesCache):加入成功后的起名提示按多空间与否分话术。 */
  getSpaces: () => SpaceInfo[];
  /** 空间列表重拉(main.ts refreshSpaces)。 */
  refreshSpaces: () => Promise<void>;
  /** 草稿感知的空间切换(main.ts switchSpace):Integrated 后尝试切过去。 */
  switchSpace: (id: string) => Promise<void>;
  /** 卡片编辑草稿在场(cardpanel):加入空间的 Integrated 不许强切丢草稿。 */
  hasDirtyDraft: () => boolean;
  /** 当前空间进 / 出初始同步(122):时间轴空态要换话术,main 借此重投影一次。 */
  onBootingChange: () => void;
  /** 开空间页(同步页的子页,返回键回到这里)。 */
  openSpaces: () => void;
  /** 「这台已不在这个账户里」变了(161 / W4 Q12):随记页顶那一条、空间页那一行的标、同步面底下那枚「空间…」由 main 重画。 */
  onGoneChange: () => void;
  /** 「已加入空间」回执上那枚「改名」(161 / W4 Q13):开空间页、当前那一行进改名态(main 的 renamingSpace 住那边)。 */
  renameSpace: (id: string) => void;
  /** 设备名单移除确认里那枚「反馈」(161 / W4 A38):开那一页(子页,返回键回同步面)。 */
  openFeedback: () => void;
};

let deps: Deps;

const fmtMb = (b: number) => `${(b / 1048576).toFixed(1)} MB`;

/** 配对码的寿命(sync-proto `PAIR_SLOT_TTL_SECS` = core `PAIR_TIMEOUT_SECS` = 600 秒;出码页写「到 HH:MM 失效」用)。 */
const PAIR_TTL_MS = 600_000;

// 161 / W4 Q15(WP-16 / X-08):在线 / 离线两档取电脑现有的叫法(「已连接 · 另有 N 台设备在线」「离线,重连中…」),两端逐字同。
const STATE_LABEL: Record<string, string> = {
  off: t("sync.stateOff"),
  connecting: t("sync.stateConnecting"),
  booting: t("sync.stateBooting"),
  online: t("sync.stateOnline"),
  offline: t("sync.stateOffline"),
};

// ---- 「这台已不在这个账户里」(161 / W4 Q12 ★①;A37 / A39 / A40)-------------------------------
// 被移出账户 / 账户被停用 / 自己退出之后,此前同步页照旧写「掉线,重连中…」、通栏「添加设备」照旧、设备名单说「尚未确认服务器支持」——
// 看着和断网一模一样,人会一直以为「等等就好」接着记,然后为了连回去点「重置」把这几条删掉。⇒ 换成明说的状态。
// ⛔ **只改说法与入口,不碰同步客户端**:后台照旧重试(封禁解了还能自己回来,回来那一刻这面自己收),不退回「未开启」。
// 三种来路分开说,分不出的不猜:
//  · `left`    = 本机自己点了「退出账户」、服务器回执成了(devices.ts commit 那一下记的,客户端知道);
//  · `revoked` = 服务器拒了这台(core `AUTH_FAILED`「账户被封禁,或本设备未注册/已吊销」那一句 —— 分不出是被移除还是被封禁,
//               两样一起写);
//  · `closed`  = 服务器明说这个账户已经注销了(#140;多半是在另一台上注销的)。它盖过前两形:账户没了,重新加入那条路也就没了。
// 记在本机(localStorage,按空间,连同当时的设备身份):重开 app 时第一次鉴权被拒之前就认得出;空间页那一行(那几个空间此刻没在跑)
// 也靠它标「已不再同步」。收掉的三条路:服务器又收了这台(在线 / 初始同步)、这一本换了身份(重置后重新加入)、这一本不再配同步。
type GoneWhy = "left" | "revoked" | "closed";
type GoneBook = Record<string, { device: string; why: GoneWhy }>;
const GONE_KEY = "zhujian.sync-gone";

function readGone(): GoneBook {
  const raw = localStorage.getItem(GONE_KEY);
  if (raw === null) return {};
  const o = JSON.parse(raw) as GoneBook;
  if (typeof o !== "object" || o === null) throw new Error(`本机记的「已不在账户里」账坏了:${raw}`);
  return o;
}

function writeGone(o: GoneBook): void {
  if (Object.keys(o).length === 0) localStorage.removeItem(GONE_KEY);
  else localStorage.setItem(GONE_KEY, JSON.stringify(o));
}

/** 本机刚退出了 `space` 的账户(devices.ts 在服务器回执成功那一刻调)。 */
export function markLeft(space: string, device: string): void {
  const o = readGone();
  o[space] = { device, why: "left" };
  writeGone(o);
}

/** 这一本被重置了(本机数据删光 / 回到没开同步):它的账作废。 */
export function forgetGone(space: string): void {
  const o = readGone();
  if (!(space in o)) return;
  delete o[space];
  writeGone(o);
}

/** 空间列表刚重拉过:已经不在的那几本(重置掉 / 删掉的)从账上划掉,别让死账一直攒着。 */
export function pruneGone(liveIds: string[]): void {
  const o = readGone();
  const live = new Set(liveIds);
  let changed = false;
  for (const k of Object.keys(o)) {
    if (!live.has(k)) {
      delete o[k];
      changed = true;
    }
  }
  if (changed) writeGone(o);
}

/** 哪几本已不再同步(空间页那一行的标)。 */
export function goneSpaces(): Set<string> {
  return new Set(Object.keys(readGone()));
}

/** 当前空间最近一次画出来的「已不在账户里」那一档;`null` = 不是。 */
let goneNow: GoneWhy | null = null;

export function currentGone(): GoneWhy | null {
  return goneNow;
}

/** 「已不在账户里」那一档的一句话(同步面、随记页顶那一条)。 */
export function goneWord(gone: GoneWhy): string {
  return gone === "left" ? t("sync.goneLeft") : gone === "closed" ? t("sync.goneClosed") : t("sync.goneRevoked");
}

/** 照这一份状态对一遍账,交回这一本现在算不算「已不在账户里」。 */
function settleGone(space: string, s: SyncStatus): GoneWhy | null {
  const o = readGone();
  const had = o[space];
  let cur: GoneBook[string] | undefined = had;
  if (!s.configured) cur = undefined;
  else if (cur && s.device_id !== null && cur.device !== s.device_id) cur = undefined;
  // 服务器又收了这台(在线 / 初始同步)⇒ 被拒那一形收掉(封禁解了)。⚠ 自己退出的那一形**不**因此收:服务器回执「已退出」
  // 之后那条会话还要在线一小会儿才收场(真机量过:回执后约 1 秒才断),这一拍要是把账清了,接着鉴权被拒就会记成「被移出」。
  // 退出的这台回不来(服务器上那个身份已删),回来只有重置后换一个身份 —— 上一行那条路。
  else if (cur && cur.why !== "left" && (s.state === "online" || s.state === "booting")) cur = undefined;
  if (s.configured && s.device_id !== null && s.error !== null) {
    if (isClosed(s.error)) {
      if (cur?.why !== "closed") cur = { device: s.device_id, why: "closed" };
    } else if (!cur && isRevoked(s.error)) cur = { device: s.device_id, why: "revoked" };
  }
  if (cur !== had) {
    if (cur) o[space] = cur;
    else delete o[space];
    writeGone(o);
  }
  return cur ? cur.why : null;
}

// ---- 选服务器(161 / W4 Q2 / Q3;115 起几选一,同桌面 src/sync.ts 那一节)------------------------------------
// 官方服务器有两台(官网版 .app / 应用商店版 .cool),账户各是一套:加入一个账户就得连它所在的那台 ⇒ 照「老设备上显示的是哪台」点选,
// 不用打地址;自己搭的、别的地址走「其他」,点了才露地址框。这条渠道能点哪几台由渠道接缝 `SYNC_SERVERS` 说。
// 预选「这台最近一次连上的服务器」(连上过才记,本机一份);从没连上过才是渠道默认那台。
const LAST_SERVER_KEY = "zhujian.last-server";
type SyncServer = (typeof SYNC_SERVERS)[number];
const findServer = (url: string): SyncServer | undefined => SYNC_SERVERS.find((s) => s.url === url.trim());
const serverName = (s: SyncServer): string => (s.kind === "site" ? t("sync.serverSite") : t("sync.serverStore"));
/** 选中那台下面的一行:是哪台、谁默认连它。 */
function serverHint(s: SyncServer): string {
  const host = new URL(s.url).host;
  return s.kind === "site" ? t("sync.serverSiteHint", { host }) : t("sync.serverStoreHint", { host });
}

/** 出码页上写服务器:官方的带上对面表单里的叫法(「应用商店版(wss://…)」),那边照着点就行。 */
function serverText(url: string): string {
  const s = findServer(url);
  return s ? t("sync.serverNamed", { name: serverName(s), url }) : url;
}

/** 加入之前的一道问话(只有国内渠道问,渠道接缝 `ASK_OTHER_SERVER`):账户不在官方那台上 ⇒ 先说清数据会发到哪,点了「同意并加入」才 `go()`。
 *  扫码与输码、同步页与「加入空间」四条路都过这一道。sticky:这段话 6 秒读不完;取消 / 返回键 / 换面 = 作罢,什么都没发出去。
 *  `from` = 输码那条路点的「加入」:同意钮要躲开它,别让连点的第二下替人点了同意(扫码时它藏着,量出来高 0 = 不用躲)。 */
function askOtherServer(serverUrl: string, from: HTMLElement, go: () => void): void {
  if (!ASK_OTHER_SERVER || findServer(serverUrl)) {
    go();
    return;
  }
  const host = serverUrl.replace(/^wss?:\/\//, "");
  confirmBar(t("sync.otherServerQ"), t("sync.otherServerYes"), go, undefined, { from }, {
    sticky: true,
    body: t("sync.otherServerBody", { host }),
  });
}

/** 把这一组填成「这台最近一次连上的」/ 渠道默认那台。 */
export function prefillServer(input: HTMLInputElement): void {
  input.value = localStorage.getItem(LAST_SERVER_KEY) ?? SYNC_DEFAULT_URL;
  const cur = findServer(input.value);
  input.dataset.typed = cur ? "" : input.value; // 「其他」那一格里的字:切去别的再切回来还在
  paintServerPick(input, cur);
}

/** 画这一组:`#<id>-pick` 里几枚(渠道能点的 + 「其他」)、下面一行说明 `#<id>-hint`;选「其他」才露地址框那一行。
 *  `input.value` 恒是此刻选中那台的地址(框藏着时也是)⇒ 提交处只读它,不必知道选的是哪一枚。 */
function paintServerPick(input: HTMLInputElement, cur: SyncServer | undefined): void {
  $(`${input.id}-pick`).innerHTML = [...SYNC_SERVERS, undefined]
    .map(
      (s) =>
        `<button type="button" class="${s === cur ? "on" : ""}" aria-pressed="${s === cur}" data-server="${esc(s?.url ?? "")}">${esc(s ? serverName(s) : t("sync.serverOther"))}</button>`,
    )
    .join("");
  (input.parentElement as HTMLElement).hidden = cur !== undefined;
  $(`${input.id}-hint`).textContent = cur ? serverHint(cur) : t("sync.serverOtherHint");
}

/** 点一枚:官方的 = 地址就定了;「其他」= 露出地址框等填。 */
function onPickServer(input: HTMLInputElement, e: Event): void {
  const url = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-server]")?.dataset.server;
  if (url === undefined) return;
  input.value = url || (input.dataset.typed ?? "");
  paintServerPick(input, findServer(url));
  if (!url) input.focus();
}

// ---- 断开 / 重连(161 / W4 Q14 ★①;A45)------------------------------------------------------
/** 这一本断开过(见过 offline)、还没再连上 —— 再连上那一刻说一声。按空间记:切走即作废。 */
let offlineSeenIn: string | null = null;

/** 当前空间是不是在初始同步里(最近一份状态快照说的)。 */
let booting = false;
/** 这一轮引导收到过进度事件的空间(没收到过 = 进度字该显等待句)。 */
let bootProgressSpace: string | null = null;

export function isBooting(): boolean {
  return booting;
}

/** 最近一次画出来的状态是哪个空间、连的哪台(「网络诊断」钮要测它,用户面 137)。
 *  带空间号:切空间后新状态到之前,别把上一个空间的服务器端给诊断面。 */
let shownServer: { space: string; url: string | null } | null = null;

/** 当前空间已配置的服务器;没配 / 还没拿到状态 = `null`。 */
export function configuredServer(): string | null {
  return shownServer?.space === getCurrentSpace() ? shownServer.url : null;
}

export function renderSync(s: SyncStatus) {
  const space = getCurrentSpace();
  shownServer = { space, url: s.server_url };
  if ((s.state === "booting") !== booting) {
    booting = s.state === "booting";
    deps.onBootingChange();
  }
  // Q3:这台最近一次真连上的那台服务器(建账户 / 加入的地址框预填它)。
  if (s.state === "online" && s.server_url) localStorage.setItem(LAST_SERVER_KEY, s.server_url);
  const gone = settleGone(space, s);
  if (gone !== goneNow) {
    goneNow = gone;
    deps.onGoneChange();
  }
  // Q14:断开过、又连上了 ⇒ 说一声。⚠ 只说「已重新连上」—— 状态里没有待发条数,「断开时记的已发出」证不了,不说。
  if (s.state === "offline" && gone === null) offlineSeenIn = space;
  else if (s.state === "online") {
    if (offlineSeenIn === space) showBar(t("sync.reconnected"), true);
    offlineSeenIn = null;
  } else if (offlineSeenIn !== space) offlineSeenIn = null;
  const dot = $("sync-dot");
  // 断网/出错态类名用 off 不用 error:全局 .error 是左上角 fixed 的错误提示条,
  // 状态点若带 error 类会被它命中、断网时被拽到左上角盖住「朱」(真机 bug)。
  // Q14(A45):只有「连着」是实心;没连上的几档(连接中 / 离线 / 已不在账户里)都是空心圈 —— 不只靠颜色分(样式在 index.html)。
  // 878:对端版本较新 ⇒ 连着也不实心(同桌面 dotClass 把 skew 算异常:这时那台的改动收不进来,「连着」不等于在同步)。
  dot.className =
    "dot " +
    (s.skew
      ? "off"
      : s.state === "online"
        ? "online"
        : gone !== null
          ? "off"
          : s.state === "connecting" || s.state === "booting"
            ? "busy"
            : s.error || s.state === "offline"
              ? "off"
              : "");
  // 878:对端版本较新(core 把「版本偏斜」那一类挂起接到 `skew` 上)—— 同 frozen 一样跟在状态下面,已不在账户里那一档也照写。
  const warns =
    (s.skew ? `<div class="err">${esc(t("sync.skewWarn"))}</div>` : "") +
    (s.frozen.length
      ? `<div class="err">${t("sync.frozen", { list: esc(s.frozen.join(t("sync.listSep"))) })}</div>`
      : "");
  if (gone !== null) {
    // Q12:说明这一档是什么(不写「重连中」,也不挂「连不上」那句原话 —— 那是网络话);两件事写在下面那块里。
    $("sync-state").innerHTML = `<b>${esc(goneWord(gone))}</b>${warns}`;
  } else {
    const err = s.error ? `<div class="err">${errHtml(s.error)}</div>` : "";
    const peers = s.state === "online" ? esc(t("sync.peersOnline", { n: s.peers_online })) : "";
    const lines = s.account ? planNotices(s.account) : [];
    if (lines.length > 0 && byWechat(s)) lines.push(t("plan.homeMore"));
    const plan = lines.map((x) => `<p class="fine">${esc(x)}</p>`).join("");
    $("sync-state").innerHTML = `<b>${esc(STATE_LABEL[s.state] ?? s.state)}</b>${peers}${err}${warns}${plan}`;
  }
  $("sync-gone").hidden = gone === null;
  // 账户已注销(#140)是另一条路:没有账户可回了,不用重置 —— 给一枚「关掉同步」。⛔ 被移出 / 被停用那两形不给:它们还可能回得来。
  $("sync-gone-rejoin").hidden = gone === "closed";
  $("sync-gone-closed").hidden = gone !== "closed";
  // Q14:离线时把本来就会做的那次重连提前(壳里 `sync_reconnect_now`,只在离线时才发)。已不在账户里时不给:连上也是被拒。
  // ⚠ 断开之后状态在「离线 ↔ 连接中」之间来回(每次重拨都过一下「连接中」)⇒ 这一行在断开期间一直在、只在「连接中」那几拍
  // 置灰 —— 跟着状态显隐的话整面每隔几秒跳一下(真机量过)。
  const reconnectable = s.configured && gone === null && s.state === "offline";
  $("sync-reconnect-row").hidden = !(reconnectable || (s.state === "connecting" && offlineSeenIn === space && gone === null));
  ($("sync-reconnect-btn") as HTMLButtonElement).disabled = !reconnectable;
  $("sync-join").hidden = s.configured;
  // 两条路按空间分(space-entry-plan §4):第二条「已经在别的设备上用了」只在 main(装机 onboarding,把这台并进已有账户);
  // **非 main 只有创号一条路**——「把别处的账户带过来」是空间页的「加入空间」,底下那行指过去。
  const isMain = getCurrentSpace() === "main";
  $("sync-alt-pair").hidden = !isMain;
  $("sync-from-other").hidden = isMain;
  ($("sync-alt-create").firstElementChild as HTMLElement).textContent = isMain ? t("sync.pickFirst") : t("sync.pickFirstHere");
  $("sync-boot").hidden = s.state !== "booting";
  // 还没收到本空间这一轮的进度事件 ⇒ 进度字显等待句、条归零(用户面 131;与桌面 paintBoot 同口径)。
  // 按空间记:切到另一个也在引导的空间时,上一个空间的进度不许留在块里;离开 booting 即清。
  if (s.state !== "booting") bootProgressSpace = null;
  else if (bootProgressSpace !== getCurrentSpace()) {
    ($("sync-boot-fill") as HTMLElement).style.width = "0%";
    $("sync-boot-text").textContent = t("sync.bootWaiting");
  }
  // 引导为什么停着(用户面 121):core 写在 boot_hint,独占一格 —— 与上面 err 那格可以同屏。
  // 壳里挂 `.fine`(soft 12,本面说明句那档):它是「为什么停着」的说明不是错;⛔ 别换成危险色去对齐桌面
  // `.sync-warn`(用户面 131)。
  const hint = $("sync-boot-hint");
  hint.hidden = !s.boot_hint;
  hint.textContent = s.boot_hint ? errDetail(s.boot_hint) : "";
  $("sync-online").hidden = !s.configured;
  // Q12(A40):已不在账户里 ⇒ 收起通栏「添加设备」与设备名单(那两样要一条被服务器认的会话;此前点了说「未连接服务器(重连中)」、
  // 名单说「尚未确认服务器支持」,都把原因说成网络)。
  $("sync-invite-row").hidden = gone !== null;
  $("sync-devices-row").hidden = gone !== null;
  $("sync-bg-note").hidden = gone !== null; // 「回到前台会继续追赶」:已不在账户里时不会再追赶了
  if (gone !== null) {
    paintPair("none");
    closeDevicesPanel();
  }
  // 名册的唯一出处是状态面(§5.7-6):每份新快照都喂给设备面,开着就当场重画。
  feedDevices(s);
  if (s.configured) renderAccount(s, gone);
}

/** 首页上关于账户的几句,平时一句没有:有效期快到 / 刚过、这个月用超了。 */
function planNotices(a: AccountFace): string[] {
  const lang = currentLang();
  const due = expiryOf(a);
  const lines: string[] = [];
  if (due?.notice) {
    const date = dayText(a.expires_at!, lang, true);
    lines.push(due.past ? t("plan.homePast", { date }) : t("plan.homeSoon", { date }));
  }
  if (overQuota(a)) lines.push(t("plan.homeOver", { used: sizeText(a.used), date: dayText(a.period_end, lang, false) }));
  return lines;
}

/** 「账户」折叠里的内容:几台、用了多少、到哪天、账户号、服务器、付款、注销。 */
function renderAccount(s: SyncStatus, gone: GoneWhy | null): void {
  const rows: [string, string][] = [];
  const a = s.account;
  if (a) {
    const lang = currentLang();
    rows.push([
      t("plan.devices"),
      s.roster ? t("plan.devicesOf", { n: s.roster.length, max: a.seat_quota }) : t("plan.devicesMax", { max: a.seat_quota }),
    ]);
    const use = { used: sizeText(a.used), quota: sizeText(a.quota), date: dayText(a.period_end, lang, false) };
    rows.push([t("plan.usage"), overQuota(a) ? t("plan.usageOver", use) : t("plan.usageUnder", use)]);
    const due = expiryOf(a);
    if (due) {
      const date = dayText(a.expires_at!, lang, true);
      rows.push([t("plan.until"), due.past ? t("plan.untilPast", { date }) : t("plan.untilDate", { date })]);
    }
  }
  rows.push([t("sync.infoAccount"), s.account_id ?? ""], [t("sync.infoServer"), serverText(s.server_url ?? "")]);
  // 账户号那一格等宽:要人照着念 / 抄,比例字体下 0 与 O 挤在一起认不准(与设备 ID 同形)。
  $("sync-info-kv").innerHTML = rows
    .map(([k, v]) => `<span class="k">${esc(k)}</span><span class="v${v === s.account_id ? " mono" : ""}">${esc(v)}</span>`)
    .join("");
  $("sync-account-copy").dataset.copy = s.account_id ?? "";
  // 已不在账户里:台数用量看不到是当然的,付款与注销也轮不到这台(账户已注销的那一形,上面有「关掉同步」)。
  $("sync-plan-unknown").hidden = a !== null || gone !== null;
  $("sync-plan-unknown").textContent = s.state === "online" ? t("plan.unknownOld") : t("plan.unknown");
  const url = a && gone === null ? payUrl(s, a) : null;
  $("sync-pay").hidden = url === null;
  if (a && url) {
    const due = expiryOf(a);
    $("sync-pay-note").textContent = !due ? t("plan.payNew") : due.past ? t("plan.payAgain") : t("plan.payMore");
    $("sync-pay-btn").textContent = due ? t("plan.goPayMore") : t("plan.goPay");
    $("sync-pay-btn").classList.toggle("ghost", !payMatters(a));
    $("sync-pay-btn").dataset.url = url;
  }
  $("sync-more").hidden = !(a && gone === null && byWechat(s) && atLimit(a, s.roster?.length ?? null));
  // 注销只有管理设备能做(服务器照样把关)。做不了时不给钮、说为什么(同设备名单 A7 那一行)。
  const why =
    s.roster === null
      ? t("plan.closeOffline")
      : s.roster.some((r) => r.device === s.device_id && r.admin)
        ? null
        : t("plan.closeNotAdmin");
  $("sync-close-btn").hidden = gone !== null || why !== null;
  $("sync-close-note").hidden = gone !== null || why === null;
  $("sync-close-note").textContent = why ?? "";
  closePaid = a?.tier === "plus" && expiryOf(a)?.past === false;
}

/** 中文界面不提付款:想多连几台就加客服微信,由我们开通。自己搭的服务器不归我们开,不说。 */
function byWechat(s: SyncStatus): boolean {
  return currentLang() === "zh" && findServer(s.server_url ?? "") !== undefined;
}

/** 这个账户去哪付款;`null` = 不给付款钮。只有英文界面、官方那两台服务器上的账户、官网下载的那一份才给。 */
function payUrl(s: SyncStatus, a: AccountFace): string | null {
  const official = findServer(s.server_url ?? "");
  if (!PAY_ON_SITE || !official || currentLang() === "zh" || !payable(a) || s.account_id === null) return null;
  return payPage(SITE_URL, currentLang(), s.account_id, official.kind === "site" ? "app" : "cool");
}

/** 注销时有没有付过、还没用完的时间(确认那句要不要多说一句)。 */
let closePaid = false;

/** 跟服务器要一份现在的台数、用量、有效期(点开「账户」时、从付款的网页切回来时)。它跟着名册那一问一起来;没连着、几秒内刚问过
 *  都会报错,不用说 —— 屏上还是上一份,没连着时本来就写着要连上才看得到。 */
function askAccount(): void {
  void sinvoke("sync_roster_refresh").catch(() => {});
}

/** 注销本空间的账户 / 账户早就注销了、把本机的同步关掉 —— 同一条命令(服务器说「早就没这个账户了」也算办成)。 */
async function closeAccount(btn: HTMLButtonElement, done: string): Promise<void> {
  btn.disabled = true;
  try {
    // ⚠ 不走 sinvoke:切走了空间它的回话「永不决议」,这枚钮就一直灰着(同 doCreateAccount)。
    await invoke<void>("sync_delete_account", { spaceId: getCurrentSpace() });
    showBar(done, true);
    $("sync-info").hidden = true;
    void deps.refreshSpaces();
    void sinvoke<SyncStatus>("sync_status").then(renderSync).catch(() => {});
  } catch (err) {
    showErr(err);
  } finally {
    btn.disabled = false;
  }
}

// 辅路互斥折叠(codex 审:两条路对当前空间是互斥决策,共享的服务器地址行只在
// 任一辅路展开时显示;重复点当前项收起)。切空间时复位并清掉旧材料——上一空间
// 的配对码不许带进新空间(创号自 open-signup 起无码,无材料可清)。
type SecondaryMode = null | "pair" | "create";
let secondary: SecondaryMode = null;

function renderSecondary() {
  $("sync-join-step").hidden = secondary !== "pair";
  $("sync-create").hidden = secondary !== "create";
  $("sync-alt-pair").setAttribute("aria-expanded", String(secondary === "pair"));
  $("sync-alt-create").setAttribute("aria-expanded", String(secondary === "create"));
  renderServerRow();
}

/** 服务器那一组只有一份,跟着摊开的那条路走。建账户:默认收成一行「服务器:官方(…)」,点「更改…」才摊开(同桌面 902 F6;
 *  预选的不是官方那两台就直接摊开,别把「连的是别处」藏起来)。输码:得照老设备显示的选,一直摊着;扫码用不着(码里带着)。 */
let serverOpen = false;
function renderServerRow(): void {
  const row = $("sync-server-row");
  const input = $("sync-server") as HTMLInputElement;
  const typing = secondary === "pair" && !$("sync-manual").hidden;
  const official = findServer(input.value);
  const line = secondary === "create" && !serverOpen && official !== undefined;
  $("sync-server-line").hidden = !line;
  if (line) $("sync-server-official").textContent = t("sync.serverOfficialLine", { host: new URL(official.url).host });
  row.hidden = !(typing || (secondary === "create" && !line));
  if (typing) $("sync-manual").prepend(row);
  else if (secondary === "create") $("sync-server-line").after(row);
}

/** 输码那张小表开不开。 */
function showTyping(on: boolean): void {
  $("sync-manual").hidden = !on;
  $("sync-type-btn").setAttribute("aria-expanded", String(on));
  renderServerRow();
}

/** 点一条路:同一条再点 = 收起(连码带上次那句失败一起清,161 / W4 A50);从收着到展开 = 地址框照 Q3 重新预填。 */
function toggleSecondary(mode: "pair" | "create"): void {
  const again = secondary === mode;
  resetSecondary();
  if (again) return;
  prefillServer($("sync-server") as HTMLInputElement);
  secondary = mode;
  renderSecondary();
}

function resetSecondary() {
  secondary = null;
  serverOpen = false;
  ($("sync-code") as HTMLInputElement).value = "";
  clearFormErr();
  showTyping(!HAS_SCANNER); // 没有扫码器的端输码就是唯一那条路,直接摊着
  renderSecondary();
}

/** 建账户 / 输码加入失败那句,**留在表单里**(161 / W4 Q4,WM-12):顶上那条红条照旧 6 秒自收(§2.4 的时长不动),
 *  可唯一的出路「网络自检」此前跟着条一起没了,收完的面板和失败前一模一样。⇒ 同一句话(连不上的带「网络自检」,
 *  测的是**刚填的那个地址**)在表单底下留一份,下次点创建 / 加入、或改了服务器地址才清 —— 照电脑那张表。 */
function showFormErr(err: unknown, serverUrl: string): void {
  const box = $("sync-form-err");
  box.innerHTML = errHtml(err, serverUrl);
  box.hidden = false;
}

function clearFormErr(): void {
  const box = $("sync-form-err");
  box.hidden = true;
  box.textContent = "";
}

/** 同步面的一次性展示态全体复位:出码页/「账户」折叠/辅路折叠与输了一半的码。
 *  切空间必调——旧空间的配对码挂在新空间的同步页上=把错误材料当新空间的交付
 *  (codex 实现审必修 1);空间重置后同理。调用点在 main.ts(onSpaceChanged / 空间重置)。 */
export function resetSyncTransient() {
  // 名册是「设备 × 空间」粒度的服务器事实:旧空间那份一个字都不许留到新空间上。
  resetDevices();
  paintPair("none");
  $("sync-info").hidden = true;
  resetSecondary();
  clearJoinErr(); // 164:加入失败那句说的是换空间 / 重置之前的事
  offlineSeenIn = null; // 断开过的是旧空间
}

/** 空间页「加入空间(输入配对码)」那张表复位(161 / W4 A50,WP-22):收起、码清掉 —— 此前五分钟后回来、收起再展开,
 *  上次的地址和那串旧码都还在,容易拿旧码去点。开空间页(不是从它的子页回来)时由 main 调。 */
export function resetJoinForm(): void {
  ($("join-code") as HTMLInputElement).value = "";
  // 没有扫码器的端表单常开(它是唯一入口):只清码、重填地址。
  if (!HAS_SCANNER) prefillServer($("join-server") as HTMLInputElement);
  else $("join-form").hidden = true;
}

/** 地址 / 码空着就点了钮(122):此前静默 `return`,钮按下去什么也不发生。说一句,并把光标放进空着的那一格。 */
function lacksInput(serverUrl: string, serverId: string, code?: string, codeId?: string): boolean {
  if (!serverUrl) {
    showError(t("sync.needServer"));
    $(serverId).focus();
    return true;
  }
  if (code === "" && codeId) {
    showError(t("sync.needCode"));
    $(codeId).focus();
    return true;
  }
  return false;
}

// 手输与扫码共用同一条加入路(107 抽出:后端 sync_pair_join 不区分码怎么来的)。
// 配对目标 = 点击那刻的当前空间(写类命令,不走 sinvoke,明确处理响应)。
function doJoin(serverUrl: string, code: string): void {
  clearFormErr(); // 「下次点加入才清」(Q4):⚠ 排在空框那道闸前面 —— 空着点也算这一下
  if (lacksInput(serverUrl, "sync-server", code, "sync-code")) return;
  askOtherServer(serverUrl, $("sync-join-btn"), () => void joinHere(serverUrl, code));
}

async function joinHere(serverUrl: string, code: string) {
  const target = getCurrentSpace();
  const btn = $("sync-join-btn") as HTMLButtonElement;
  btn.disabled = true;
  btn.textContent = t("sync.joining");
  try {
    await syncPairJoin(target, serverUrl, code);
    resetSecondary(); // 码已消费,收起辅路清掉旧材料。
    await deps.refreshSpaces();
    const cur = deps.getSpaces().find((s) => s.id === target);
    // 起名提示只在多空间时给(codex 审:单空间用户刚扫完码,别把「空间」概念抛回来)。
    showBar(
      deps.getSpaces().length > 1 && cur && !cur.name
        ? t("sync.connectedNameHint")
        : t("sync.connected"),
      true,
    );
  } catch (err) {
    showErr(err, serverUrl);
    showFormErr(err, serverUrl);
  } finally {
    btn.disabled = false;
    btn.textContent = t("sync.join");
  }
}

// ---- 扫码加入(107):桌面「发起配对」旁出二维码,扫到即自动加入 ----------------

type PairPayload = { server: string; code: string };

function parsePairQr(text: string): PairPayload {
  let o: Record<string, unknown>;
  try {
    o = JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw new Error("这不是朱简的配对二维码");
  }
  if (o?.zhujian !== "pair" || typeof o.server !== "string" || typeof o.code !== "string") {
    throw new Error("这不是朱简的配对二维码");
  }
  if (o.v !== 1) throw new Error("二维码版本较新:请先升级手机端朱简再扫");
  return { server: o.server, code: o.code };
}

/** 第几次扫码。开一次、收一次都往上加 ⇒ 上一次迟到的结果 / 报错都不再算数(相机授权框还弹着就按了取消、
 *  鸿蒙那页在取消之后才把结果送回来,都是迟到的)。 */
let scanRun = 0;

/** 收扫码层:取消钮、返回键、扫到了、出错了,都走这一条;在飞的那次连同相机一起收掉。 */
export function dismissScanOverlay() {
  scanRun++;
  cancelScan();
  document.body.classList.remove("scanning");
  $("scan").hidden = true;
}

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** 扫码取一枚配对载荷,交给 `onGot` 路由(两条消费路:main 装机配对 doJoin /
 *  「加入空间」doJoinSpace——扫码只管拿码,去哪由入口按钮决定)。认出来之后的错由调用方说。 */
async function startScan(onGot: (p: PairPayload) => void) {
  const run = ++scanRun;
  document.body.classList.add("scanning");
  $("scan").hidden = false;
  let text: string;
  try {
    text = await scanQrContent();
  } catch (err) {
    if (run !== scanRun) return; // 本页按了取消:层当时就收了
    dismissScanOverlay();
    const name = err instanceof Error ? err.name : "";
    if (name === "NotAllowedError") showError(t("sync.noCamera"));
    // 另一种取消也不出声:人离开了这个应用(安卓)/ 系统扫码页上按了返回(鸿蒙)。
    else if (name !== "ScanCancelled") showError(errMsg(err));
    return;
  }
  if (run !== scanRun) return;
  dismissScanOverlay();
  onGot(parsePairQr(text));
}

// ---- 加入空间(space-entry-plan §3:app 级入口,不收目标 space_id) -------------

type JoinOutcome =
  | {
      kind: "integrated";
      space: { id: string; name: string | null; configured: boolean };
      warnings: string[];
    }
  | { kind: "published_needs_restart"; space_id: string; error: string };

const JOIN_PHASE_LABEL: Record<string, string> = {
  preparing: t("sync.phasePreparing"),
  pairing: t("sync.phasePairing"),
  booting: t("sync.phaseBooting"),
  publishing: t("sync.phasePublishing"),
  integrating: t("sync.phaseIntegrating"),
};

/** 当前 attempt 的 id(null=没有加入在跑)。进度事件只接受当前 attempt、terminal
 *  后拒迟到事件(取消旧加入后 WebView 队列里的旧进度不许画到新一次加入上,§3.2)。 */
let joinAttempt: string | null = null;

function renderJoinProgress(text: string | null) {
  const box = $("join-progress");
  box.hidden = !text;
  box.textContent = text ?? "";
  $("join-cancel-row").hidden = joinAttempt === null;
}

/** 加入空间失败的原话(164):留在加入那一块里,不只靠几秒就走的提示条 —— A41 那句四五行,要读完才知道下一步。 */
function showJoinErr(err: unknown, serverUrl: string): void {
  const box = $("join-err");
  box.innerHTML = errHtml(err, serverUrl);
  box.hidden = false;
}

function clearJoinErr(): void {
  const box = $("join-err");
  box.hidden = true;
  box.textContent = "";
}

function doJoinSpace(serverUrl: string, code: string): void {
  clearJoinErr(); // 「下次点加入才清」(同 doJoin 的 Q4):空着点也算这一下
  if (lacksInput(serverUrl, "join-server", code, "join-code")) return;
  askOtherServer(serverUrl, $("join-go"), () => void joinAsSpace(serverUrl, code));
}

async function joinAsSpace(serverUrl: string, code: string) {
  if (joinAttempt) {
    showError(t("sync.joinInFlight"));
    return;
  }
  const attempt = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  joinAttempt = attempt;
  renderJoinProgress(t("sync.phasePreparing"));
  const goBtn = $("join-go") as HTMLButtonElement;
  const scanBtn = $("join-scan-btn") as HTMLButtonElement;
  goBtn.disabled = true;
  scanBtn.disabled = true;
  try {
    const out = await invoke<JoinOutcome>("join_space", {
      serverUrl,
      code,
      attemptId: attempt,
    });
    // 结果分道**先于**任何后续收尾(codex 一轮 M4):后端事实(Integrated /
    // PublishedNeedsRestart)不许被前端刷新的任何闪失盖成「普通失败」。
    // ⚠ 收表单只在**有扫码那条路**的端上做:没有扫码器时它是唯一入口,收了就没路了。
    $("join-form").hidden = HAS_SCANNER;
    ($("join-code") as HTMLInputElement).value = "";
    if (out.kind === "integrated") {
      const label = spaceLabel({ id: out.space.id, name: out.space.name });
      const warn = out.warnings.length ? t("sync.joinWarn", { list: out.warnings.join(t("sync.warnSep")) }) : "";
      await deps.refreshSpaces();
      // Integrated 不含视图切换(§3.2 二轮 H3):经现有**草稿感知**入口尝试切换,
      // 草稿挡住就保持原前台、指路即可——绝不 reconcileForeground 强切丢草稿。
      if (!deps.hasDirtyDraft()) await deps.switchSpace(out.space.id);
      // 161 / W4 Q13 ★①(A44):回执里写明这一本**在这台叫什么** —— 对方那本没起过名时这里先叫「未命名空间 · XXXX」,
      // 和这台已有的一本同名时点出来(「空间不能重名」只拦新建与改名,加入进来的会撞);旁边一枚「改名」直达。
      // ⛔ 名字怎么来的不动(space-entry-plan §3.6:没起过名那本不落名字记录);只改说法。
      const twin = deps
        .getSpaces()
        .some((x) => x.id !== out.space.id && spaceLabel(x).toLowerCase() === label.toLowerCase());
      const msg = !out.space.name
        ? t("sync.joinedUnnamed", { name: label, warn })
        : twin
          ? t("sync.joinedTwin", { name: label, warn })
          : t("sync.joined", { name: label, warn });
      if (getCurrentSpace() === out.space.id) {
        const id = out.space.id;
        if (!out.space.name || twin) actionBar(msg, t("main.rename"), () => deps.renameSpace(id));
        else showBar(msg, true);
      } else {
        showBar(t("sync.joinedStay", { name: label, warn }), true);
      }
    } else {
      // 空间已真实存在(账户已注册):只提示重启后出现,绝不谎报失败(三轮 M5)。
      showError(out.error);
    }
  } catch (err) {
    showErr(err, serverUrl);
    showJoinErr(err, serverUrl);
  } finally {
    joinAttempt = null;
    renderJoinProgress(null);
    goBtn.disabled = false;
    scanBtn.disabled = false;
  }
}

// ---- 创号(phone-space-plan §2.1,与桌面对称) --------------------------------------

async function doCreateAccount() {
  const serverUrl = ($("sync-server") as HTMLInputElement).value.trim();
  clearFormErr(); // 「下次点创建才清」(Q4),同 doJoin
  if (lacksInput(serverUrl, "sync-server")) return;
  const target = getCurrentSpace();
  const btn = $("sync-create-btn") as HTMLButtonElement;
  btn.disabled = true;
  btn.textContent = t("sync.creating");
  try {
    // 刻意不判弃迟到响应:账户一旦提交就是事实,即使空间已切走也要把「已创建」和
    // post-commit 错误说出来(api.ts 注释同款纪律);后面的刷新与状态重画各自按当前空间走。
    const out = await syncCreateAccount(target, serverUrl);
    // post-commit 错误(目录刷新失败等)先亮 —— 账户已创建是事实,错误只旁路提示
    // (codex r1 #5);两条走同一根提示条,后到的成功句盖住它之前用户已看到过。
    if (out.post_commit_error) showError(out.post_commit_error);
    // 161 / W4 Q2(WM-14):只有一个空间时同步面不写空间名 ⇒ 回执里说是哪一本的账户。
    const made = deps.getSpaces().find((x) => x.id === target);
    showBar(t("sync.accountCreatedFor", { name: spaceLabel(made ?? { id: target, name: null }) }), true);
    resetSecondary(); // 创号完成,收起辅路。
    void deps.refreshSpaces();
    void sinvoke<SyncStatus>("sync_status").then(renderSync).catch(() => {});
  } catch (err) {
    showErr(err, serverUrl);
    showFormErr(err, serverUrl);
  } finally {
    btn.disabled = false;
    btn.textContent = t("sync.createAccount");
  }
}

// ---- 邀请设备(老设备侧出码;phone-space-plan §2.2/§3) -------------------------

// 出码区走到哪一步(#146,同桌面 renderPair)。码活着(live)= 只有码、没有钮:那一场配对在 core 里,再点只会被拒「已有配对在进行中」。
// 配成了 / 没成 = 这串码用掉了 / 作废了 ⇒ 码收起、只留那句话,钮回来(没成叫「重新出码」:另一台的报错就让人来找它,A42)。
// ⚠ asking(要码那一问还在路上)也要记:码刚交出来连接就断的话,「没成」的事件可能比码先到这一页 —— 那时的码到手就是死的,不许再画。
type PairStage = "none" | "pick" | "asking" | "live" | "failed" | "done";
let pairStage: PairStage = "none";
/** 新设备是手机还是电脑:手机扫码、电脑输码。同一串码,只是这一页怎么说(同桌面)。 */
type NewKind = "phone" | "pc";
let pairKind: NewKind = "phone";

function paintPair(stage: PairStage, note = "") {
  pairStage = stage;
  const btn = $("sync-invite-btn") as HTMLButtonElement;
  btn.hidden = stage === "live";
  btn.disabled = stage === "asking";
  btn.textContent = stage === "asking" ? t("sync.requestingCode") : stage === "failed" ? t("sync.pairAgain") : t("sync.addDevice");
  $("sync-pair-pick").hidden = stage !== "pick";
  $("sync-pair-out").hidden = stage === "none" || stage === "pick" || stage === "asking";
  $("sync-pair-live").hidden = stage !== "live";
  $("sync-pair-note").textContent = note;
}

/** 手机给二维码,码收在「扫不了?看配对码」后面;电脑直接给服务器和码。 */
function showTypedCode(on: boolean): void {
  $("sync-pair-typed").hidden = !on;
  $("sync-pair-show").hidden = on;
}

async function doInviteDevice(kind: NewKind) {
  const target = getCurrentSpace();
  pairKind = kind;
  paintPair("asking");
  try {
    // 码与服务器地址由后端同 runtime 原子取(实现审 M3),不从状态缓存拼。
    const { code, server_url: server } = await syncPairStart(target);
    // 出码页属于该空间,已切走就不画;这一场已经先报了没成,也不画。
    if (target !== getCurrentSpace() || pairStage !== "asking") return;
    // 161 / W4 Q16(WP-25):写几点失效,不只写「10 分钟内有效」。从回执到手这一刻起算(服务器开槽比这一刻早一点 ⇒
    // 时刻只到分钟、秒数舍掉,宁早不晚)。⛔ 不另加「复制配对码」那类钮(码加地址就能进账户,别鼓励往聊天里贴)。
    const until = fmtTimeOfDay(new Date(Date.now() + PAIR_TTL_MS).toISOString());
    const site = new URL(SITE_URL).host;
    const steps =
      kind === "phone"
        ? [t("sync.stepPhone", { site }), t("sync.stepOpen"), t("sync.stepScan")]
        : [t("sync.stepPc", { site }), t("sync.stepOpen"), t("sync.stepType")];
    $("sync-pair-steps").innerHTML = steps.map((x) => `<li>${esc(x)}</li>`).join("");
    const qr = $("sync-pair-qr");
    qr.hidden = kind !== "phone";
    // 载荷同桌面出的那枚(parsePairQr 认的就是它):扫到即自动加入,一个字不用输。
    qr.innerHTML = kind === "phone" ? encodeQR(JSON.stringify({ zhujian: "pair", v: 1, server, code }), "svg") : "";
    showTypedCode(kind === "pc");
    $("sync-pair-kv").innerHTML = (
      [
        [t("sync.pairServer"), serverText(server)],
        [t("sync.pairCode"), code],
      ] as const
    )
      .map(
        ([k, v]) =>
          `<span class="k">${esc(k)}</span><span class="v" style="user-select:text">${esc(v)}</span>`,
      )
      .join("");
    $("sync-pair-copy").dataset.copy = t("sync.pairCopyText", { server, code });
    $("sync-pair-keep").textContent = t("sync.pairKeep", { until });
    paintPair("live");
  } catch (err) {
    showErr(err);
    paintPair("none");
    // 「席位已满:请先移除一台不用的设备」那句话得点得到能移除设备的地方(§5.8 末)。
    // 桌面在失败页上多给一枚入口按钮;手机这一格是折叠区,直接把它展开——同一件事,
    // 形态随端(端间差异见 devices.ts 头注)。
    // 最多几台、怎么多连几台写在「账户」里(#140),一并展开。
    if (String(err).includes(SEAT_LIMIT_MARK)) {
      openDevicesPanel();
      $("sync-info").hidden = false;
      askAccount();
    }
  }
}

export function initSync(d: Deps): void {
  deps = d;
  $("sync-toggle").addEventListener("click", () => deps.openPane("sync"));
  $("sync-alt-pair").addEventListener("click", () => toggleSecondary("pair"));
  $("sync-alt-create").addEventListener("click", () => toggleSecondary("create"));
  // Q14:「现在重连」—— 壳里只在离线时把重连提前一次(在线时发会断掉现在的会话,那一道判在 Rust 那边)。
  $("sync-reconnect-btn").addEventListener("click", () => {
    const btn = $("sync-reconnect-btn") as HTMLButtonElement;
    btn.disabled = true;
    void sinvoke<boolean>("sync_reconnect_now")
      .catch((e: unknown) => showErr(e))
      // 钮亮不亮由状态说了算(离线才亮):现取一份重画,别在这儿凭空放开。
      .finally(() => void sinvoke<SyncStatus>("sync_status").then(renderSync).catch(() => {}));
  });
  $("sync-join-btn").addEventListener("click", () => {
    doJoin(
      ($("sync-server") as HTMLInputElement).value.trim(),
      ($("sync-code") as HTMLInputElement).value.trim(),
    );
  });
  $("sync-scan-btn").addEventListener("click", () =>
    void startScan((p) => {
      ($("sync-server") as HTMLInputElement).value = p.server;
      ($("sync-code") as HTMLInputElement).value = p.code;
      doJoin(p.server, p.code);
    }).catch((e) => showError(errMsg(e))),
  );
  $("scan-cancel").addEventListener("click", dismissScanOverlay);
  void listen<{ attempt_id: string; phase: string; received: number; total: number }>(
    "join-progress",
    (e) => {
      const p = e.payload;
      if (p.attempt_id !== joinAttempt) return; // 只接受当前 attempt(迟到事件拒)
      renderJoinProgress(
        p.phase === "booting" && p.total > 0
          ? t("sync.bootProgress", { received: fmtMb(p.received), total: fmtMb(p.total) })
          : (JOIN_PHASE_LABEL[p.phase] ?? p.phase),
      );
    },
  );
  $("join-scan-btn").addEventListener("click", () =>
    void startScan((p) => {
      doJoinSpace(p.server, p.code);
    }).catch((e) => showError(errMsg(e))),
  );
  // 同步页那条路:没有扫码器的端摘掉扫码那两枚,输码那张表直接摊着(resetSecondary)。
  if (!HAS_SCANNER) {
    ($("sync-scan-btn").parentElement as HTMLElement).hidden = true;
    ($("sync-type-btn").parentElement as HTMLElement).hidden = true;
    $("sync-join-note").textContent = t("sync.joinNoteNoScan");
  }
  resetSecondary();
  // OH-d/D3:没有扫码器的端(658 前的鸿蒙;今天没有这样的端,路留着)—— 那一行两枚按钮(「扫码加入」+ 切换用的「输码加入」)
  // 整个不渲染,输码表单**直接摊开**。⛔ 别只禁用扫码钮:那样这一端会剩一个点不动的
  // 主按钮和一个用来展开表单的次按钮,而表单本来就该是唯一那条路。
  if (!HAS_SCANNER) {
    ($("join-scan-btn").parentElement as HTMLElement).hidden = true;
    $("join-form").hidden = false;
  }
  $("join-alt-btn").addEventListener("click", () => {
    const f = $("join-form");
    f.hidden = !f.hidden;
    // A50:每次展开都是一张新表 —— 码清掉、地址照 Q3 重新预填;收起时码一并清。
    ($("join-code") as HTMLInputElement).value = "";
    if (!f.hidden) prefillServer($("join-server") as HTMLInputElement);
  });
  $("join-go").addEventListener("click", () => {
    doJoinSpace(
      ($("join-server") as HTMLInputElement).value.trim(),
      ($("join-code") as HTMLInputElement).value.trim(),
    );
  });
  $("join-cancel").addEventListener("click", () => {
    void invoke("join_space_cancel").catch(() => {});
  });
  // 「账户」折叠(#140;此前叫「连接信息」,只有账户号与服务器):点开才见。
  $("sync-conninfo-btn").addEventListener("click", () => {
    const info = $("sync-info");
    info.hidden = !info.hidden;
    if (!info.hidden) askAccount();
  });
  // 从付款的网页切回来:折叠开着就重问一次,付好了当场就看得见。
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && !$("sync-info").hidden) askAccount();
  });
  ($("more-wechat") as HTMLInputElement).value = WECHAT;
  $("more-wechat-copy").addEventListener("click", () => {
    writeClipboard(WECHAT).then(
      () => showBar(t("feedback.wechatCopied"), true),
      () => showError(t("feedback.copyFailed")),
    );
  });
  $("sync-pay-btn").addEventListener("click", () => {
    void openUrl($("sync-pay-btn").dataset.url!).catch((err) => showErr(err));
  });
  // 注销:确认的话六秒读不完 ⇒ 不自己收的那一形(同「这个账户在另一台服务器上」);执行钮躲开这枚钮的落点。
  $("sync-close-btn").addEventListener("click", () => {
    const btn = $("sync-close-btn") as HTMLButtonElement;
    confirmDanger(t("plan.closeQ"), t("plan.closeYes"), () => void closeAccount(btn, t("plan.closed")), undefined, { from: btn }, {
      sticky: true,
      body: [t("plan.closeL1"), t("plan.closeL2"), ...(closePaid ? [t("plan.closePaid")] : [])].join(" "),
    });
  });
  $("sync-off-btn").addEventListener("click", () => void closeAccount($("sync-off-btn") as HTMLButtonElement, t("sync.turnedOff")));
  $("sync-account-copy").addEventListener("click", () => {
    // 走平台接缝 —— 安卓 WebView 的 `navigator.clipboard` 恒拒(判据在 platform.ts)。
    writeClipboard($("sync-account-copy").dataset.copy ?? "").then(
      () => showBar(t("sync.accountCopied"), true),
      () => showError(t("sync.copyFailed")),
    );
  });
  $("sync-create-btn").addEventListener("click", () => void doCreateAccount());
  for (const id of ["sync-server", "join-server"]) {
    const input = $(id) as HTMLInputElement;
    $(`${id}-pick`).addEventListener("click", (e) => onPickServer(input, e));
    input.addEventListener("input", () => (input.dataset.typed = input.value));
  }
  // 换了服务器 = 上一次那句失败说的已经不是这台了(Q4)。
  $("sync-server").addEventListener("input", clearFormErr);
  $("sync-server-pick").addEventListener("click", clearFormErr);
  $("sync-server-change").addEventListener("click", () => {
    serverOpen = true;
    renderServerRow();
  });
  $("sync-type-btn").addEventListener("click", () => {
    showTyping(!!$("sync-manual").hidden);
    if (!$("sync-manual").hidden) $("sync-join-btn").scrollIntoView({ block: "nearest" }); // 摊开的框和「加入」常在屏外
  });
  $("sync-from-other").addEventListener("click", () => deps.openSpaces());
  $("sync-pair-reverse").addEventListener("click", () => deps.openSpaces());
  // 「添加设备」先问是手机还是电脑,再点一次收起;没成之后这枚叫「重新出码」,接着刚才那一种。
  $("sync-invite-btn").addEventListener("click", () => {
    if (pairStage === "failed") void doInviteDevice(pairKind);
    else paintPair(pairStage === "pick" ? "none" : "pick");
  });
  $("sync-kind-phone").addEventListener("click", () => void doInviteDevice("phone"));
  $("sync-kind-pc").addEventListener("click", () => void doInviteDevice("pc"));
  $("sync-pair-show").addEventListener("click", () => showTypedCode(true));
  $("sync-pair-copy").addEventListener("click", () => {
    const text = $("sync-pair-copy").dataset.copy ?? "";
    // 696:改走平台接缝 —— 安卓 WebView 的 `navigator.clipboard` 恒拒(判据在 platform.ts)。
    // ⚠ 这一枚咬得最狠:配对流程的回执逐字写着「已复制,发给电脑端粘贴」,而它从来没复制成过。
    writeClipboard(text).then(
      () => showBar(t("sync.copied"), true),
      () => showError(t("sync.copyFailed")),
    );
  });
  initDevices(deps.openFeedback);
  // 事件桥统一信封的三个同步面监听(过滤谓词 acceptSpaced 经 Deps 注入,账本住 main.ts)。
  void listen<Spaced<SyncStatus>>("sync-status", (e) => {
    if (!deps.acceptSpaced(e.payload)) return;
    // 名册变短 → 一条提示(§5.8 末:「移除很安静」这个真问题的解法是**用透明代替权限**)。
    // 会话内差分、零持久状态、零协议增量。⚠ 手机壳的 acceptSpaced 只放行前台空间的事件,
    // 故这里天然只对当前空间做差分——与桌面「后台空间也报、带空间名」是承载差异,不是判据差异。
    for (const name of rosterDeparted(e.payload.space, e.payload.payload)) {
      showBar(t("devices.departedToast", { name }), true);
    }
    renderSync(e.payload.payload);
  });
  void listen<Spaced<{ received: number; total: number }>>("sync-boot", (e) => {
    if (!deps.acceptSpaced(e.payload)) return;
    const { received, total } = e.payload.payload;
    bootProgressSpace = e.payload.space;
    const pct = total > 0 ? Math.floor((received / total) * 100) : 0;
    ($("sync-boot-fill") as HTMLElement).style.width = `${pct}%`;
    $("sync-boot-text").textContent =
      received >= total
        ? t("sync.snapshotDone", { total: fmtMb(total) })
        : t("sync.snapshotProgress", { received: fmtMb(received), total: fmtMb(total), pct });
  });
  // 邀请方配对进度(phone-space-plan §2.2)。done=注册完成≠对方引导完成(codex r2
  // N4):不自动关出码页,提示去看**对方**的同步状态(用户面 138:本机收不到「引导完了」这一拍
  // —— 供快照的未必是本机、收方导入完也不回话,协议里没有这个信号;此前那句「正在初始同步」
  // 读起来像本机在跟进度,对方早完了它还挂着)。⛔ done 不用后端的 detail:那是没翻译的中文。
  void listen<Spaced<{ phase: string; detail: string }>>("sync-pair", (e) => {
    if (!deps.acceptSpaced(e.payload)) return;
    if (pairStage !== "asking" && pairStage !== "live") return; // 没有在跑的那一场
    const { phase, detail } = e.payload.payload;
    if (phase === "done") paintPair("done", t("sync.pairDone"));
    else if (phase === "failed") paintPair("failed", t("sync.pairFailed", { detail: errDetail(detail) }));
    else $("sync-pair-note").textContent = detail;
  });
}
