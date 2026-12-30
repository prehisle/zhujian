import {
  type SpaceInfo,
  currentSpaceId,
  invoke,
  invokeInSpace,
  listSpaces,
  movePartialClear,
  movePartialNote,
  spaceLabel,
} from "./space";
import { movePanel } from "./move-space";
import { autoGrow } from "./autogrow";
import { dismissUndo, toastAction, toastError, toastGo, toastUndo, toastUndone } from "./toast";
import { createComposeController } from "./compose-controller";
import { copyButton, copyText } from "./clipboard";
import { buildItemDeepLink } from "./deeplink";
import { armLocate, clearSearchBack, locateNoteEl, takeLocateNote } from "./locate";
import {
  type FilterState,
  type TimeBucket,
  applyFilter,
  applyTimeFilter,
  autoTagTopicIds,
  filterActive,
  markFilterHits,
  paintFilterCount,
  reconcileKindFilter,
  reconcileTopicFilter,
  renderFilterPills,
  wireFilterFold,
  renderKindPills,
  renderTimePills,
  otherLayersNote,
  selectedTopicLabels,
  wireFilterInput,
} from "./filter-bar";
import { IDEA_CARD_KEYS, IDEA_TRASH_KEYS, IDEA_VIEW_KEYS } from "./keymap";
import { type Act, SATELLITE_LAYERS, armDismiss, createHotkeyController, holdRepaint, noHistoryAct, registerViewKeys } from "./hotkey-menu";
import { isTabKey } from "./keys";
import { t } from "./i18n";
import { FOLD_SLACK_PX, hasBoxBelowFold } from "./fold";
import { type ImageMeta, REPASTE_HINT, attachBlob, imageStrip, listImages, openLightbox, renderContent, wirePasteToAttach } from "./item-images";
import { withMissingRefs } from "../shared/markdown";
import { toggleChecklistLine } from "../shared/checklist";
import { blanksAbove, type LazyMemo, lazyCards, lazyMemo } from "../shared/lazy-cards";
import {
  closeComments,
  commentBadge,
  inlineCommentState,
  loadCommentCounts,
  openInlineComments,
  refreshOpenComments,
} from "./item-comments";
import type { View, ViewCtx } from "./notebook";
import { docPreviewText, focusDoc } from "./docs";
import { trashPurgeControl } from "./trash-purge";
import { focusTask } from "./board";
import { type Board, boardName, boardsChanged, liveBoards, loadBoards } from "./boards";
import { applyTagColor } from "./tag-color";
import { renderTagPicker } from "./tag-picker";
import { dayKey, dayLabel, itemSnippet, startOfWeek, when } from "./tasktime";
import { identitySig, loadIdentity, signatureChip } from "./identity";
import { dropEmptyChecklistLines, wireChecklistInput } from "./checklist-input";
import { goneOf, onGoneChange } from "./sync-gone";
import { openSyncPanel } from "./sync";
import "./inbox.css";
import { blankCard, el, GLIDE, onDragTarget } from "./dom";
import { mountHistory } from "./history-panel";
import { errBox, errDetail, errText, putErr } from "./err";
import { ideasMarkdown } from "./export-md";
import { dismissHotkeyBanner, hotkeyBannerDismissed, hotkeys, onHotkeysChange, takenKeys } from "./hotkey-state";
import { askDocSkew } from "./doc-skew-ask";
import { type RemovedGroup, listRemovedImages, loadTrashCounts, removedImageCount, removedImagesSection } from "./trash-images";

// Mirrors of the Rust contracts (lib.rs) — the fields this view consumes. 想法 = a live
// idea (未归类 + 已归类 merged); a tag is just metadata it may or may not carry, so one
// shape covers both. (The wire also carries `stage`; 73 起删除=进回收站 for every idea,
// so the frontend no longer routes on it and stopped declaring it.)
// A tag on an idea: id + title + optional chip color (`#RRGGBB` or null = 无色),同看板。
type IdeaTag = { id: string; title: string; color: string | null };
type IdeaItem = {
  id: string;
  content: string;
  created_at: string;
  /** 出生设备(0033 born_device),null = 未知(0033 前的存量行)。经 identity.ts 翻成
   *  署名 chip;只在「不是本机」且「那台起过别名」时显,回收站 tab 不显。 */
  born_device: string | null;
  /** 长文标记(0042):活跃随记恒 null;回收站里的长文带着它,只拿来画一枚「长文」小标(归属以
   *  core 为准,⛔ 别据它另判)。 */
  doc_at: string | null;
  /** 进回收站的时刻(W3 159 / WD-37,core `OrganizedRow::archived_at`):回收站行恒有值,活跃随记恒 null。 */
  archived_at: string | null;
  topics: IdeaTag[];
};
// list_topics 载真值:`kind`(自由文本类型,0031)或 null = 无类型 —— 类型轴 pill 行
// (renderKindPills)据它分组;per-item chip 的 kind 恒 null(类型真相只在 allTopics)。
type TopicItem = { id: string; title: string; color: string | null; kind: string | null };
// 灵感流转统计(lib.rs idea_stats):纯派生、只算不存。born_inbox=0(还没有出生态
// 已知的灵感,0018 前的老数据不算)时不显比例——数字从补列那天起诚实积累。
// converted_week = 本周记下的随记里现在已是卡片的条数(页头「另有 M 条已转成卡片」,904 I)。
type IdeaStats = { captured_week: number; born_inbox: number; converted: number; converted_week: number };

// The 想法/回收站 tabs share one card renderer; this is the union it accepts —
// both route through row(). (146 摘掉只读的「去向」第三 tab后,Tab 收回 Mode。)
// ⚠ 626 起屏上**没有 tab 条了** —— 切子视图的控件换成顶栏那枚「回收站」开关(与任务页
// 同形,判据见 updateTabs 头上)。`Tab` / `active` / `switchTo` 这套内部命名照旧
// (命名铁律:重命名只改可见中文),读的时候把「tab」读成「这一列现在显哪一半」。
type Mode = "ideas" | "archived";
type Tab = Mode;

// Which tab (想法 / 回收站) is showing. Module scope only so `focusInboxItem` / search can
// land a fresh mount straight in the trash —— ⚠ W3 159 / A6(WD-04)起**每次 mount 都从时间轴起步**:
// 在回收站里点侧栏「任务」再点侧栏「随记」,此前落回回收站(空了就是一页「回收站是空的」);侧栏是主导航,
// 回主视图(同看板:回收站 / 归档是 mount 级的「临时一瞥」,新 mount 落在看板)。跳转那条路照旧
// 由 refresh 里的 focus 把它改成 archived。Only one inbox view is mounted at a time.
let active: Tab = "ideas";
// 跨视图「跳到这条灵感」通道(ui-audit P1 #8:搜索命中灵感/回收站 → 定位那张卡)。
// search.ts 先 focusInboxItem(id, tab) 再 navigate("inbox");refresh 在 seq 守卫之后
// 消费(同 board.ts focusId 纪律):切 tab、清筛选让目标必然可见、设 pulseId 脉冲并
// 滚到视野中央。目标已离场(转待办/彻底删的窄窗)= 静态落 tab,不残留。用完即清。
let pendingFocus: { id: string; tab: Mode; space: string } | null = null;
// 165 / W5 Q15(WD-27):长文页头那枚「回收站」开的是随记这只(长文删了进的就是它)—— 下一次挂载直接落在回收站。只活一次。
let trashOnMount = false;
export function openInboxTrashNext(): void {
  trashOnMount = true;
}
export function focusInboxItem(id: string, tab: Mode): void {
  // 携带发起那刻的空间(codex P1 二审 M):落地前若切了空间,请求自弃——A 的跳转
  // 不许在 B 的列表上清筛选/切 tab。
  pendingFocus = { id, tab, space: currentSpaceId() };
}
// 「光标进记一笔框」的请求(W4 WD-37,notebook.ts `summonFocus`):框此刻在就当场放;还没画出来
// (挂载后的第一发 refresh 还在路上)就记一笔,由 refresh 画完时兑现。只活一个 mount(unmount 清)。
let composeFocusWanted = false;
export function focusInboxCompose(): void {
  const live = document.querySelector<HTMLTextAreaElement>(".v-inbox .compose-input");
  if (live) live.focus({ preventScroll: true });
  else composeFocusWanted = true;
}
// 「记下灵感」的草稿/暂存图过桥、断电恢复、失败通知与 in-flight 闸:模块态与保存链
// 骨架全在共享编排件 compose-controller.ts(353,与看板「新建任务」同源收拢;历轮
// codex 修复的出处注释随迁到那边)。灵感特有的载荷/纯图可存/标签二次挂载/错误落点等
// 在 composeBar 里的 bindSave 接线;这里每视图一份控制器实例,跨 mount 存活。
// (inbox 的 root 节点由每个新 bar append 搬家——原先仅 mount 级=跨 refresh 存活,
// 跨视图仍丢;refresh 期的草稿/光标/焦点携带是重建 bar 的生命周期特有段,在 refresh
// 里,不在共享件。)
const composeCtl = createComposeController({
  draftKey: "zhujian.inbox-draft",
  imagesKey: "zhujian.inbox-images",
});

/** 空间两来路 H1(notebook.ts 草稿探针的模块态半边):compose 文字存底或暂存图
 *  还攥在模块态里 = 有未保存内容(DOM 里的 textarea 由探针另一半覆盖)。 */
export function inboxHasStashedDraft(): boolean {
  return composeCtl.hasStashedDraft();
}
// 想法 tab 的两维筛选(标签 pills + 文本过滤词):行为与看板同源(共享件
// filter-bar.ts),模块态理由同 `active`。只作用于想法 tab;回收站不筛(同看板的
// 回收站/归档不筛)。文本只匹配当前正文——连历史的找回忆是全局「搜索」视图的事。
// 三维正交筛选 kind→topic→text(行为在共享件,与看板同源):类型轴(kind)是钻取器,
// 选一个类型先圈定「挂了该类型任一标签的想法」,再把标签 pill 收到该类型内。
// 时间轴(461):与 filter 同款模块态存活理由,独立第四维——见 board.ts 同名变量的注释。
// Scroll offset of the **timeline**, captured on unmount and restored on the next mount so a
// view switch returns you to where you were reading (not snapped back to the top).
// W3 159 / A6(WD-04):只记时间轴的 —— 此前回收站与时间轴共用这一格(回收站里滚到 270、点「← 随记」,
// 时间轴也停在 270)。进回收站时把时间轴读到哪儿记下,回来还原;回收站自己每次从顶上看。
//
// ⭐ W3 159 / Q6(WD-18):上面这几样**按空间各记一份**。此前是全模块一份:切到别的空间,那边的标签集里没有
// 「工作」⇒ reconcileTopicFilter 把选集清空;滚动位也被那边的覆盖 ⇒ 切回来筛选回到「所有」、滚动位回到顶。
// 现在 mount 时按本 mount 的空间取出那一份、unmount 时写回(「清掉筛选回原处」那两格也在里面,否则切回来
// 再清筛选会回到切走前没筛时的位置之外)。只活在内存里(同此前模块态:重启从头来,不进 localStorage)。
type SpaceMemo = {
  filter: FilterState;
  time: TimeBucket;
  scroll: number;
  wasFiltered: boolean;
  unfilteredScroll: number;
  /** 画过的卡各多高(#158):上面两格滚动位靠它落回原处。没筛、筛着各一份。 */
  heights: { all: LazyMemo; some: LazyMemo };
};
const memos = new Map<string, SpaceMemo>();
function memoFor(space: string): SpaceMemo {
  let m = memos.get(space);
  if (m === undefined) {
    m = { filter: { kind: "all", topics: [], text: "" }, time: "all", scroll: 0, wasFiltered: false, unfilteredScroll: 0, heights: { all: lazyMemo(), some: lazyMemo() } };
    memos.set(space, m);
  }
  return m;
}

type CardItem = {
  id: string;
  content: string;
  created_at: string;
  /** 出生设备(0033),可缺——回收站行也走这个形,只是不渲染署名。 */
  born_device?: string | null;
  doc_at?: string | null;
  /** 进回收站的时刻(回收站行带,卡上写「删于 …」)。 */
  archived_at?: string | null;
  /** 改过没有(157 G4 / P5,core `repo::revised_sql`):卡上标「改过」、⋯ 菜单出「历史」。回收站行不带。 */
  revised?: boolean;
  topics?: IdeaTag[];
};

/** 回收站行的删除时刻(core 对 `list_archived` 的行恒给;缺 = 契约断了)。 */
function trashedAt(item: CardItem): string {
  if (!item.archived_at) throw new Error(`inbox: trash row ${item.id} without archived_at`);
  return item.archived_at;
}

// ---- small DOM helper ------------------------------------------------------
// In the 想法 timeline the day is already the group heading, so each card only needs
// its time-of-day; 回收站 cards (a flat list) keep the full date+time via the shared
// when() (tasktime.ts — adds the year across a year boundary).
const hm = new Intl.DateTimeFormat("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false });

// ---- timeline grouping (想法 tab) ------------------------------------------
// dayKey/dayLabel 已提为共享件(tasktime.ts):看板归档视图的时间轴同源复用。

// ---- 一键复制为 Markdown(用户面 90,676)----------------------------------
// 写法与「导出为 Markdown」共用一份,住 export-md.ts(用户面 136);这里只管「复制当前显示的那批」。

const SKELETON = `
  <header data-tauri-drag-region>
    <h1>${t("inbox.title")}</h1>
    <span class="head-tools">
      <span class="idea-stats" id="idea-stats"></span>
      <span class="copy-slot" id="inbox-copy-slot"></span>
      <button class="hbtn" id="inbox-trash-toggle" type="button" title="${t("inbox.tabTrash")}"><span class="lbl">${t("inbox.tabTrash")}</span><span class="tn" id="n-archived"></span></button>
    </span>
  </header>
  <div class="hkb-banner" id="hkb-banner" hidden></div>
  <button class="gone-banner" id="gone-banner" type="button" hidden><b class="gone-head"></b><span class="gone-keep"></span></button>
  <div class="filter-row" id="filter-row" hidden>
    <div class="kind-filter" id="idea-kind-filter"></div>
    <div class="time-filter" id="idea-time-filter"></div>
    <div class="filter-main">
      <div class="topic-filter" id="idea-topic-filter"></div>
      <span class="filter-count" id="idea-filter-count" hidden></span>
      <input class="filter-text" id="idea-filter" type="search" placeholder="${t("inbox.filterPlaceholder")}" autocomplete="off" spellcheck="false" />
    </div>
  </div>
  <div class="page-back-row" id="inbox-back-row" hidden><button class="hbtn page-back" id="inbox-back" type="button">${t("inbox.backToIdeas")}</button></div>
  <main id="list"></main>
`;

export function mount(root: HTMLElement, ctx: ViewCtx): View {
  // 本 mount 归属的空间(codex P1 审 H1):切空间时 notebook 先翻 current 再 unmount,
  // unmount 时现取会把 A 空间的草稿标成 B 的——在这里捕获。空间对不上的存底整体丢弃。
  const mountSpace = currentSpaceId();
  // Q6:这个空间自己的那份筛选 / 读到哪儿(见 SpaceMemo)。filter 是同一个对象(筛选条直接改它);
  // 其余几格在 unmount 时写回。
  const memo = memoFor(mountSpace);
  const filter = memo.filter;
  let timeFilter = memo.time;
  let savedScroll = memo.scroll;
  composeCtl.discardForeignDraft(mountSpace);
  // 断电恢复:首个 mount 回填暂存图(此时空间对不上的已被上面 discard 清掉,restore 读到
  // 空存;重开正常场景 = 恢复上次空间,存里的图属本空间,回填即可)。仅一次,后续 mount
  // 图已常驻。
  composeCtl.restoreImagesOnce();
  active = trashOnMount ? "archived" : "ideas"; // A6:侧栏主导航回主视图(见 `active` 声明处);要落回收站的跳转由 refresh 里的 focus 改
  trashOnMount = false;
  const view = el("div", { className: "v-inbox view" });
  view.innerHTML = SKELETON;
  root.replaceChildren(view);

  const list = view.querySelector("#list") as HTMLElement;
  const statsEl = view.querySelector("#idea-stats") as HTMLElement;
  const copySlot = view.querySelector("#inbox-copy-slot") as HTMLElement;
  const filterRow = view.querySelector("#filter-row") as HTMLElement;
  const filterBar = view.querySelector("#idea-topic-filter") as HTMLElement;
  const filterFold = wireFilterFold(filterBar, view); // 标签行两行折叠(902 F5)
  const kindBar = view.querySelector("#idea-kind-filter") as HTMLElement;
  const timeBar = view.querySelector("#idea-time-filter") as HTMLElement;
  const filterInput = view.querySelector("#idea-filter") as HTMLInputElement;
  const filterCount = view.querySelector("#idea-filter-count") as HTMLElement;
  const trashToggle = view.querySelector("#inbox-trash-toggle") as HTMLButtonElement;
  const trashN = view.querySelector("#n-archived") as HTMLElement;
  const backRow = view.querySelector("#inbox-back-row") as HTMLElement;
  const backBtn = view.querySelector("#inbox-back") as HTMLButtonElement;
  const titleEl = view.querySelector("header h1") as HTMLElement;
  const hkBanner = view.querySelector("#hkb-banner") as HTMLElement;

  // 全局快捷键被别的程序占着(W4 A6 / Q8 ★①):此前是第一次打开就自己弹出捕获小窗、抢走光标,
  // 「点此改键」只在小窗里出一次;现在这条挂在随记页顶上,用户点 × 收起前一直在(会话级,
  // 见 hotkey-state.ts)。改好了键(设置里那次回执换进 hotkey-state)当场收。
  // ⚠ 读的是启动序先拉好的那份(notebook.ts),挂载时同步画 —— 不等一跳 IPC,免得页头之下整块往下跳。
  // ⚠ 两枚钮只建一次、之后只换字 / 显隐:「点此改键」是设置浮层「打开它的那枚」,关掉设置焦点要回到它
  // (A3);改完一枚键这里跟着重画,若整条重建,焦点就没处可回了。
  // 165 / W5 A40(WD-29):前面带错误那枚「!」圆(err.css `.err-msg::before`)—— W4 定的「错误条一律带图标」此前没管到这条,
  // 只是红字(状态不单靠颜色)。
  const hkFix = el("button", { className: "hkb-fix err-msg", type: "button" });
  // 动态 import:settings 那棵依赖图很大,随记页自己不必静态拖着它(同 err.ts 的「网络自检」钮)。
  hkFix.addEventListener("click", () => void import("./settings").then((m) => m.openSettingsPanel("hotkeys")));
  const hkX = el("button", { className: "hkb-x", type: "button", textContent: "✕", title: t("capture.gotIt") }); // 909 E14:关闭一律「✕」(同浮层那几枚)
  hkX.setAttribute("aria-label", t("capture.gotIt"));
  hkX.addEventListener("click", () => {
    dismissHotkeyBanner();
    renderHotkeyBanner();
  });
  hkBanner.append(hkFix, hkX);
  function renderHotkeyBanner(): void {
    const h = hotkeys();
    const keys = h ? takenKeys(h) : [];
    hkBanner.hidden = keys.length === 0 || hotkeyBannerDismissed();
    hkFix.textContent = keys.length ? t("notebook.hotkeyBanner", { keys: keys.join(t("capture.listSep")) }) : "";
  }
  renderHotkeyBanner();
  // 随记空态那句「或按 Ctrl+Alt+N」:写的是**此刻真生效的**那枚捕获键;它被占着(按了没反应)就不说
  // (W4 A6 / Q8 ①)。此前写死 Ctrl+Alt+N,改过键也照旧。
  function emptyIdeasHint(): string {
    const h = hotkeys();
    return h && !h.capture_taken && h.summon_command === null
      ? t("inbox.emptyIdeasHint", { key: h.capture })
      : t("inbox.emptyIdeasHintNoKey");
  }
  const offHotkeys = onHotkeysChange(() => {
    renderHotkeyBanner();
    const hint = view.querySelector<HTMLElement>(".empty-ideas-hint");
    if (hint) hint.textContent = emptyIdeasHint();
  });

  // 161 / W4 Q12 ★①(A37 / A39 的桌面对应):这一本已不在账户里(被移出 / 账户被停用 / 自己退出)⇒ 随记页顶挂同一句
  // (同步浮层那一档,sync-gone.ts),连同「这台上的内容都还在,之后记的只留在这台」;点了开同步浮层(那里写着怎么重新加入)。
  // 此前随记页上只有侧栏那颗点变色,看着和断网一样,人会一直以为「等等就好」接着记。⛔ 没有 ×:这一档是事实,不是提醒 ——
  // 服务器又收了这台、或这一本重置了,它自己收。
  const goneBanner = view.querySelector("#gone-banner") as HTMLButtonElement;
  goneBanner.addEventListener("click", () => openSyncPanel());
  function renderGoneBanner(): void {
    const gone = goneOf(mountSpace);
    goneBanner.hidden = gone === null;
    (goneBanner.querySelector(".gone-head") as HTMLElement).textContent =
      gone === "left" ? t("sync.goneLeft") : gone === "revoked" ? t("sync.goneRevoked") : gone === "closed" ? t("sync.goneClosed") : "";
    (goneBanner.querySelector(".gone-keep") as HTMLElement).textContent = gone === null ? "" : t("sync.goneKeep");
  }
  renderGoneBanner();
  const offGone = onGoneChange(renderGoneBanner);

  // 悬停选中 + ⋯ 速查菜单 + 单键派发,统一走共享控制器(单一真相源跨视图一致)。
  const hk = createHotkeyController({ beside: (c, step) => lazy.beside(c, step) });

  // 单一编辑态(全局只允许一张卡进编辑)。开一张前先关掉上一张:closeActiveEdit 既拆掉编辑态
  // 的文档级按键监听、又把上一张卡 showView 回视图态。Esc/Enter 因此永远只对当前编辑态生效。
  let closeActiveEdit: (() => void) | null = null;
  // 716:回窗 / 远端落地那类刷新(refresh(true))在编辑中一律延后 —— 此前是「先 commit 再重画」,
  // 别的设备同步来任何改动都会把正打着字的编辑框存成一版并关掉、光标没了。编辑框关闭
  // (leaveEdit)那一发再补刷。⚠ 只延后 refocus 形;用户自己发起的刷新(离场 / 挂标签 / 记下)
  // 照旧先 commit 再画 —— 那是他自己在别处动手,提交是合理的。
  let refreshDeferred = false;
  // (ui-audit P1 #9a)unmount 专用:只拆监听不 commit——unmount 可能因切空间而来,此刻
  // invoke 已注入新空间 id,绝不能把旧条目的编辑写进新空间;残留监听更不许在新视图上
  // 对旧 id 发 commit(此前 unmount 根本不摘,点新视图任意处就误提交)。
  let teardownActiveEdit: (() => void) | null = null;
  // 破坏性确认的文档级监听(P1 #12)也是 mount 级单值(codex P1 审 M3):重画/切 tab/
  // unmount 统一收走,残留监听不许吞掉新视图的第一记 Esc。同时至多一个确认在场。
  let confirmOff: (() => void) | null = null;
  function disarmConfirm(): void {
    const f = confirmOff;
    confirmOff = null;
    if (f) f();
  }

  // 可移入的其他空间(cross-space-move v1):挂载时取一次——空间集变化必经 notebook
  // 空间菜单(切换/新建)→ 当前视图重挂,重挂即重取,不会陈旧。空列表 = 单空间,
  // 「移动」动作整个不出现(≥2 空间才有入口,§4)。
  let otherSpaces: SpaceInfo[] = [];
  // 「随手记一笔」的灰字(Q6,WD-17):有多个空间时写上会记进哪个空间;只有一个空间时照旧(同侧栏徽章的判据)。
  let composePh = t("inbox.composePlaceholder");
  const refreshSpaces = (): void => {
    void listSpaces()
      .then((all) => {
        otherSpaces = all.filter((s) => s.alive && s.id !== mountSpace);
        const me = all.find((s) => s.id === mountSpace);
        composePh = all.length > 1 && me ? t("inbox.composePlaceholderSpace", { space: spaceLabel(me) }) : t("inbox.composePlaceholder");
        const live = view.querySelector<HTMLTextAreaElement>(".compose-input");
        if (live) live.placeholder = composePh;
      })
      .catch(() => {});
  };
  refreshSpaces();
  // 看板名单(「放进看板 ▸」的候选):随 refresh() 一并取,菜单打开那一刻读最新这份。
  let boards: Board[] = [];
  const intoTargets = (): Board[] => liveBoards(boards).filter((b) => b.landing !== null);
  /** 「转待办」此刻做不做得了:默认看板落点 ⊥ ⇒ 给出原因(Act.blocked)。默认看板的判定是 core 给的 `is_default`。 */
  const promoteBlocked = (): { blocked?: string } => {
    const dflt = liveBoards(boards).find((b) => b.is_default);
    return dflt !== undefined && dflt.landing === null ? { blocked: t("inbox.promoteNoLanding", { board: boardName(dflt) }) } : {};
  };
  // 160:在这页改了当前空间名(或远端改名落地),灰字跟着换 —— 此前要重进页面。notebook.ts 刷完名字表发这一声。
  document.addEventListener("zhujian:space-names", refreshSpaces);

  // 拖拽打标签(用户面 92 第三半),两根轴镜像 board.ts:卡→pill 认 `dragging`、pill→卡认
  // `draggingTopic`,互斥并存,两边的 dragover/drop 各自先查自己那根、对方拖动时早返回。
  // ⛔ 随记**没有**卡片重排轴(时间轴的顺序由 created_at 定),`dragging` 在这里只为打标签
  // 而存在 —— 松在 pill 以外任何地方都不落库、不改序。去重判据读**数据**(卡片自己的
  // `topics` / 拖起时抄下的 `has`),不读 chip DOM:筛单个标签时那枚 chip 是不渲染的(见 row)。
  let dragging: { id: string; has: Set<string>; onErr: (e: unknown) => void } | null = null;
  let draggingTopic: string | null = null;
  // 落点高亮与看板同规:每次 dragover 先清全场再点亮当前一枚,不靠 dragleave(它在子元素
  // 间穿梭会闪)。pill 在 filterBar、卡片在 list,两处都扫。
  function clearTagHovers(): void {
    for (const host of [list, filterBar])
      host.querySelectorAll(".tag-drop-hover").forEach((e) => e.classList.remove("tag-drop-hover"));
  }
  // 落库走 ⋯ 菜单「标签」选既有标签的同一条命令(file_note_to_topic,已归类 / 未归类都吃);
  // 已挂则 no-op —— link 唯一键会报错,两向的落点判据也都先挡了一道。失败写在那张卡上
  // (同 removeTag 的形:卡级就地错误行,不换整版列表)。
  async function dropTagOnNote(noteId: string, topicId: string, has: Set<string>, onErr: (e: unknown) => void): Promise<void> {
    if (has.has(topicId)) return;
    try {
      await invoke("file_note_to_topic", { id: noteId, topicId, newTitle: null });
    } catch (e) {
      onErr(e);
      return;
    }
    void refresh();
  }
  // 标签 pill 双向拖拽接线(每次 renderFilterPills 后调,pills 每轮重建)。真标签 pill
  // (带 data-topic-id;所有/无标签不带)既是拖源(pill→card)也是落点(card→pill)。
  function wireTagPills(): void {
    for (const pill of filterBar.querySelectorAll<HTMLElement>(".tf-pill[data-topic-id]")) {
      const topicId = pill.dataset.topicId!;
      pill.draggable = true;
      pill.addEventListener("dragstart", (e) => {
        draggingTopic = topicId;
        pill.classList.add("tag-dragging");
        if (e.dataTransfer) {
          e.dataTransfer.setData("text/plain", topicId);
          e.dataTransfer.effectAllowed = "copy";
        }
      });
      pill.addEventListener("dragend", () => {
        draggingTopic = null;
        pill.classList.remove("tag-dragging");
        clearTagHovers();
      });
      // 随记卡拖到本 pill = 给那张卡打这个标签(card→pill)。只认 dragging;已挂该标签
      // 则不作落点(dropTagOnNote 里也再兜一道)。
      onDragTarget(pill, (e) => {
        if (!dragging || dragging.has.has(topicId)) return;
        e.preventDefault();
        clearTagHovers();
        pill.classList.add("tag-drop-hover");
      });
      pill.addEventListener("drop", (e) => {
        if (!dragging) return;
        e.preventDefault();
        const { id, has, onErr } = dragging;
        dragging = null;
        clearTagHovers();
        void dropTagOnNote(id, topicId, has, onErr);
      });
    }
  }

  // A centered big/detail block as a node (so it can sit below the compose bar).
  function centerNode(big: string, detail: string): HTMLElement {
    return el("div", { className: "center" }, [
      el("div", { className: "big", textContent: big }),
      el("div", { textContent: detail }),
    ]);
  }

  function renderCenter(big: string, detail: string): void {
    list.replaceChildren(centerNode(big, detail));
  }

  // 新建入口的暂存配图/文字草稿/失败提示:见模块级 composeCtl(共享编排件,
  // P1 #9d + codex 三审 M)。
  // 刚在本视图记下的灵感:下一次渲染给它一记朱砂脉冲(.just-born),用完即清——
  // 只有「此刻新生」的卡片有入场感,存量列表安安静静。
  let pulseId: string | null = null;
  // 跳转定位(搜索/深链接/剪贴板「打开」冷着陆命中的卡):下一次渲染给它**持续常亮**的
  // .just-located(区别于 born 的一次性涟漪),留到下次点击/滚动才消(见 locate.ts)。
  let locateId: string | null = null;
  // 留言就地展开(随记的形:卡片够宽,展开只影响自己下面的卡;看板列窄故仍走浮层)。
  // 整列重渲会把展开区连同卡片一起换掉 ⇒ refresh 前存下这一格、渲染 row() 时消费它重挂,
  // 同 pulseId / locateId 的形。`draft`(没发出去的话)与 `marked`(已读水位)必须一起
  // 带回:前者不带 = 敲一下别处就毁话;后者不带 = 重挂即再推水位 → 又触发重渲 → 死循环。
  let restoreComment: { itemId: string; draft: string; marked: string | null; focused: boolean } | null = null;
  // 重挂那一记要等卡片**真的进了文档**才做(focus / scrollIntoView 对游离节点是空操作),
  // 所以 row() 只把它存在这里,由 refresh 在 list.replaceChildren 之后执行。
  let restoreCommentRun: (() => void) | null = null;
  // 上一发真正渲染进列表的条目 id。只用来判「这张卡该不该播入场动画」(见 row() 与
  // .note.fresh)。⚠ 每发 refresh 末尾整个换掉:切 tab / 换筛选后列上是另一批卡,那时
  // 全体重播才是对的(那是真的入场)。
  let renderedIds = new Set<string>();
  // 清掉筛选回原阅读位置(157 G4 / P11):上一发是不是筛着的 + 进筛选前读到的滚动位。只活一个 mount。
  let wasFiltered = memo.wasFiltered;
  let unfilteredScroll = memo.unfilteredScroll;
  // W3 159 / A5(WD-03):上一发画的是哪一组筛选。筛选**变了**(加一维 / 换一个标签 / 改过滤词)而仍筛着 ⇒ 回到筛出来
  // 那一串的最新那条(顶上);此前停在原来的 scrollTop,深处点「工作」落在那一串的尾巴。⚠ 与「清掉筛选回到原来读到的
  // 地方」不冲突:那是清,这是加 / 换。起点取挂载时的那一组,免得首发被当成「变了」(首发归 restorePending)。
  const filterKeyOf = (): string => JSON.stringify([filter.kind, filter.topics, filter.text.trim().toLowerCase(), timeFilter]);
  let lastFilterKey = filterKeyOf();
  // in-flight 闸(ui-audit P0 #2)在模块级(共享编排件):refresh 会重建 bar 并把草稿
  // 回灌进新框,新 bar 的 Enter 也必须被同一把闸挡住;闸跨 mount 才挡得住「保存中切走
  // 再回来」(codex P1 审 H2)。

  // The 想法 compose bar: type a new inspiration, Enter (or 记下) captures it.
  // Reuses `capture_note` — the same path as the Ctrl+Alt+N floating window.
  function composeBar(): HTMLElement {
    const input = el("textarea", { className: "compose-input", rows: 1 }) as HTMLTextAreaElement;
    input.placeholder = composePh;
    wireChecklistInput(input); // Shift+Enter 续待办项 / Ctrl+L 起一条 / Tab 缩进(562,600)
    if (composeCtl.draftText() !== "" && composeCtl.draftSpace() === mountSpace) {
      input.value = composeCtl.takeDraftText(); // 上个 mount/别的 tab 留下的草稿:同空间才灌回(P1 #9d)
    }
    const err = el("p", { className: "form-err", hidden: true });
    {
      const bridged = composeCtl.takeNotice(mountSpace);
      if (bridged !== null) {
        err.textContent = bridged;
        err.hidden = false;
      }
    }
    composeCtl.imgs.wire(input); // Ctrl+V 图片 → 暂存预览,随灵感一起存(纯图不写字也能存,同捕获浮窗)
    // 保存链走共享编排件(353):in-flight 闸/载荷冻结/必落账/在场守卫在骨架里
    // (compose-controller.ts),这里只接灵感特有的形。
    const save = composeCtl.bindSave({
      space: mountSpace,
      input,
      errEl: err,
      liveErrSelector: ".v-inbox .compose .form-err",
      liveInputSelector: ".v-inbox .compose-input",
      isUnmounted: () => unmounted,
      command: "capture_note",
      prepare: (submitted) => {
        if (!submitted.trim() && composeCtl.imgs.count() === 0) return null;
        // capture_note 不带归属 ⇒ 被筛的标签整份走 afterCreate 二次挂载(与看板的刻意
        // 分歧:那边头一枚原子随 create_task)。在这里取 = 提交那刻冻结。
        return { payload: { content: submitted }, autoTags: autoTagTopicIds(filter) };
      },
      showErr: (el, msg) => {
        putErr(el, msg);
        el.hidden = false;
      },
      onBridgedError: () => {
        if (!unmounted) void refresh();
      },
      afterCreate: async (id, notices, autoTags) => {
        // 筛着标签记灵感 → 被筛的那几枚**全挂上**(用户 2026-08-31 拍板「相关的标签都
        // 打上才符合直觉」;此前只挂单选的那一枚,多选下改清筛选)。不挂的话新卡会被
        // 当前筛选滤到隐身;「无标签」筛选下新卡本就无标签、天然可见,故不在这份里。
        // ⛔ 串行不并行:头一枚会把 stage 从 inbox 翻成 filed(file_to_topic 的副作用),
        // 并发几笔同改一行是自找写锁竞争,标签枚数是个位数、串行的代价可忽略。
        // 部分成功照登记(first-draft-checklist):挂上几枚算几枚,失败数提示一句。
        let ok = 0;
        for (const topicId of autoTags) {
          try {
            await invokeInSpace(mountSpace, "file_note_to_topic", { id, topicId, newTitle: null });
            ok++;
          } catch {
            /* 逐枚计数,循环末统一提示——灵感已在,失败不吞掉也不中断其余几枚 */
          }
        }
        if (ok < autoTags.length) notices.push(t("inbox.savedTagFailed", { n: autoTags.length - ok }));
        return ok;
      },
      onSettled: (notices, failed, why) => {
        // ⛔ why 说得准就替掉 REPASTE_HINT(538,同 board.partialImgMsg 的判据)。
        if (failed > 0) notices.push(t("inbox.savedImagesFailed", { n: failed }) + (why || REPASTE_HINT));
        if (notices.length > 0) {
          // 过桥进模块态:refresh 会重建 bar,提示恒由同空间的新 bar 领走显示
          // (活 mount 与死 mount 同一条路;codex 三审 M)。
          composeCtl.postNotice(notices.join(";"), mountSpace);
        }
      },
      onSaved: (id, tagged) => {
        // 文本过滤下记灵感:新卡多半不含过滤词,会被当场滤到隐身——清掉过滤让它可见。
        if (filter.text !== "") {
          filter.text = "";
          filterInput.value = "";
        }
        // 标签维:挂上了任一枚 ⇒ 新卡在 OR 并集下必然入选,筛选**原样留着**(用户要的正是
        // 「在这个标签下记的东西留在这个标签下」)。一枚也没挂上(压根没筛具体标签,或几枚
        // 全挂失败)而又筛着具体标签 ⇒ 会隐身,清掉标签筛选让它可见;只筛「无标签」时新卡
        // 天然在视野,不清。
        if (tagged === 0 && filter.topics.length > 0 && !filter.topics.includes("none")) {
          filter.topics = [];
        }
        // 类型(kind)维同理——**此前漏了这一格**:只筛了类型、没钻到具体标签时,新卡生而
        // 无标签 = 不挂该类型任一标签 = 当场隐身,而收尾只清了文本/标签/时间三维。挂上了
        // 标签就不必清(reconcileKindFilter 保证选集里的标签都属当前类型,新卡随之入选)。
        if (tagged === 0 && filter.kind !== "all") {
          filter.kind = "all";
        }
        // 时间筛选下记灵感:新卡创建时刻=现在,归「近1天」桶;筛的是别的档(近7天/
        // 7天前)会把新卡当场筛没——清掉让它可见(同上面文本/标签筛选的处理,461)。
        if (timeFilter !== "all" && timeFilter !== "1d") {
          timeFilter = "all";
        }
        pulseId = id;
        void refresh();
      },
    });
    input.addEventListener("input", () => {
      autoGrow(input); // grows to fit, CSS-capped at 160
      composeCtl.persistText(input.value, mountSpace); // 断电恢复:输入即写
    });
    input.addEventListener("keydown", (e) => {
      if (e.defaultPrevented) return; // 待办项上的回车已被拿去续下一项(157 G4 / P6,wireChecklistInput)
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        void save();
      }
    });
    // W5 A38(WD-11):列表只往下滚了二三十像素时 Shift+Tab 进框,框的上沿约 10px 被列表上沿裁掉、引擎不滚。
    // ⇒ 从别的控件走进来(relatedTarget 非空)且框**露着一截、上沿被裁**时,把列表滚回到框完整露出。
    // ⛔ 只管「露着一截」:框整个在屏外是人往下翻着读(A46 那条:重画后还焦点不许把列表滚回顶),不管;
    //    重画后还焦点那一下 relatedTarget 是空的(旧框已被换掉),也不进这条。
    input.addEventListener("focus", (e) => {
      if (e.relatedTarget === null) return;
      const lt = list.getBoundingClientRect().top;
      const r = input.getBoundingClientRect();
      if (r.top < lt && r.bottom > lt) list.scrollTop -= lt - r.top + 8;
    });
    // 点钮记下后焦点回输入框(157 G2②,W1 走查 WD-07):此前焦点留在钮上、随 refresh 重建 bar 掉到 body,
    // 接着打字全落空(回车那条路不掉 —— refresh 只把焦点还给「本来就握着它」的输入框,见 hadComposeFocus)。
    const addBtn = el("button", {
      className: "compose-add",
      textContent: t("inbox.composeAdd"),
      onclick: () => {
        input.focus();
        void save();
      },
    });
    // 暂存图条换行独占一行(.compose 本就 flex-wrap);root 是常驻节点,从上一个 bar 搬过来。
    return el("div", { className: "compose" }, [input, addBtn, composeCtl.imgs.root, err]);
  }

  // 只给「读取失败」(refresh 整批拉取挂了)用;卡级操作失败走卡上的就地错误行。
  // 带「重试」——错误页把列表整个替换掉了,总得给一条不切视图的回头路(ui-audit P0 #6)。
  function renderError(message: string): void {
    lazy.reset(list);
    list.replaceChildren(
      el("div", { className: "center" }, [
        el("div", { className: "big", textContent: t("inbox.loadFailed") }),
        errBox("err-box", message, "div"),
        el("button", { className: "no", textContent: t("inbox.retry"), onclick: () => void refresh() }),
      ]),
    );
  }

  // ---- tab state -----------------------------------------------------------
  // `active` is module-scope (survives view switches, see its declaration).
  // ⚠ `ideas` 那格今天**没有渲染消费者**(626 起顶栏只报回收站那个数,想法数由筛选条
  // 第一枚 pill 给)—— 留着是因为 `leaveCard` 的加减按 Mode 通用写:卡片从想法离场时
  // 减的就是它。⛔ 别照「没人读」把它删了,那会让离场那条路少一半账。
  const counts: Record<Tab, number> = { ideas: 0, archived: 0 };

  // Fingerprint of the last rendered state. refresh() runs on every window refocus
  // (alt-tab back) but skips the DOM rebuild when this matches — refresh without flicker
  // (and a half-typed compose / open inline editor survives an idle refocus).
  let lastSig = "";
  // refresh() 代次(codex 二审 M3):指纹只挡「同签名的 refocus 重画」,挡不住普通 refresh
  // 的旧响应乱序覆盖——补一道 generation,await 回来已非最新那一发就不落 DOM。
  let refreshSeq = 0;
  // mount 已死的硬闸(codex P1 审 M1):unmount 后仍在途的 save 链不许重启 refresh——
  // 那会拿新 seq 通过守卫、在脱离 DOM 的旧列表上渲染、抢食模块级 pendingFocus。
  let unmounted = false;

  // Restore a scroll offset once, after the next render: the first mount render (timeline →
  // savedScroll), and each deliberate tab switch (W3 159 / A6:回时间轴 = 还它自己读到的位置,进回收站 =
  // 从顶上看 —— 两边不再共用同一个 scrollTop)。跳转定位那条路把它清掉(定位赢)。
  let restorePending = true;

  // 顶栏那枚「回收站」开关(用户面 74 / E,626):与任务页的 `#trash-toggle` 同一形 —— 再按一下回来;
  // 计数只报回收站里有几条(想法数在筛选条第一枚 pill 上,别在顶栏再报一遍)。
  // 908 D10(用户拍):进了回收站这枚钮**照原样**(不再换成点亮的「← 随记」),回去走页面左上那枚「‹ 随记」
  // (`.page-back-row`,同长文阅读页「‹ 长文」、看板回收站 / 归档册「‹ 看板」的位置与写法)。⛔ 这里刻意**没有**键帽 / 视图级单键:随记的卡片
  // 单键 `R` 是「还原」(`actionsFor` 的 archived 分支),视图键与卡片键挂的是同一个
  // document 监听 = 一个键干两件事(board.ts::trashActionsFor 那条注释里判过的同一件事,
  // 那边是被迫把「还原」改成 `U`)。改随记的 `R` 义 = 改用户已有的快捷键,不做。
  // 统计行今天有没有数可报(用户面 85 ①,渐进式披露):本周一条没捕获、也没有出生态已知的
  // 灵感可算比例 ⇒ 那一行只会写「本周捕获 0」,空库上摆着它等于在说一句废话。⛔ 按数据藏,
  // 不按视图藏:有数那一刻它自己出现,不需要任何开关(408-411 拍的「不造首启旗」)。
  let statsBlank = true;
  function updateTabs(): void {
    const inTrash = active === "archived";
    // 页标题跟着叫「回收站」(157 G3,W1 走查 WD-12 / WD-13)。`.in-trash` 让卡上的 ⋯ 常驻 —— 还原 / 彻底删除只在那里面。
    // 908 D10 / D12:顶栏那枚恒写「回收站 N」(在不在回收站里都一样),返回走左上那枚。
    trashN.textContent = String(counts.archived);
    backRow.hidden = !inTrash;
    titleEl.textContent = inTrash ? t("inbox.tabTrash") : t("inbox.title");
    view.classList.toggle("in-trash", inTrash);
    // 「本周捕获 N · 转待办 X%」说的是想法那半:回收站态收起(同看板进回收站时收起
    // 新建 / 管理列 / 排序 / 到期汇总);没数可报时也收起(statsBlank)。
    statsEl.hidden = active !== "ideas" || statsBlank;
  }

  /** 「还没有随记」那块;那句提示带个类,改键之后就地换字(见上面 `onHotkeysChange`)。 */
  function emptyIdeasNode(): HTMLElement {
    const node = centerNode(t("inbox.emptyIdeasTitle"), emptyIdeasHint());
    (node.lastElementChild as HTMLElement).classList.add("empty-ideas-hint");
    return node;
  }

  function renderEmpty(mode: Tab): void {
    if (mode === "ideas") {
      list.replaceChildren(emptyIdeasNode());
    } else {
      renderCenter(t("inbox.emptyTrashTitle"), t("inbox.emptyTrashHint"));
    }
  }

  // A card has left its current tab. Animate it out, then reconcile counts: it
  // moved from `from` to `to` (null = gone for good). Show the empty state when
  // the active tab's last card leaves.
  /** 撤销回执的反向命令(716):成功即整列 refresh 让卡回来;失败走错误回执(卡已离场,没有
   *  就地报错的落点)。mount 死了(切了视图 / 空间)按下作废 —— invoke 注入的是当前空间。 */
  async function undoVia(cmd: string, id: string, extra: Record<string, unknown> = {}): Promise<void> {
    if (unmounted) return;
    try {
      await invoke(cmd, { id, ...extra });
    } catch (e) {
      toastError(t("common.undoFailed", { err: errDetail(e) }));
      return;
    }
    // 撤回来的那张重新是选中、焦点回它(W5 A1 / A3:按错了 → Ctrl+Z → 接着在原处)。
    // ⚠ 点名紧贴下面那发 refresh、别挪回 invoke 之前:删掉那一下的离场收尾(leaveCard 260ms 后)也会发一趟 refresh,
    // 它若落在「点名之后、命令返回之前」,那趟重画里还没有这张卡 ⇒ 点名被白白用掉,卡回来时没人选它(900 的 CI 上撞到)。
    hk.want(id, true);
    void refresh();
    toastUndone(); // 165 / W5 Q6:撤成了说一声
  }

  function leaveCard(note: HTMLElement, from: Mode, to: Mode | null): void {
    // A leaving card must not stay the shortcut target (it's about to detach). W5 A3 / A12:选中(连同焦点)
    // 落到原位后一张;⛔ 别再整条 reset() —— 回收站离场后不重画,轨道一清 ↑ ↓ 就再也选不中(A12)。
    hk.leave(note);
    note.classList.add("removing");
    // Remove when the fade-out transition ends — but transitionend is NOT guaranteed to
    // fire (an interrupted transition, a backgrounded/headless WebView, or reduced-motion
    // with a 0s transition can all skip it), which would strand the card mid-fade with the
    // backend already updated. So also remove after the known max transition window; the
    // `done` latch makes whichever path fires first idempotent.
    let done = false;
    const finish = (): void => {
      if (done) return;
      done = true;
      note.remove();
      counts[from] -= 1;
      if (to) counts[to] += 1;
      updateTabs();
      // 想法 tab 顶着常驻筛选条:pills 计数(所有/无标签/各标签)必须跟上离场的卡,
      // 筛空时还得亮「筛空」空态而不是留白——离场动画完成后走整列重渲对齐一切。
      // 回收站没有筛选条,保留原轻路径(动画离场即完)。
      if (from === "ideas") {
        // 900 C8:离场的是屏上最后一张(没有相邻的卡可接焦点,hk.leave 接不到人)且焦点已掉到 body ⇒ 落到记一笔框,
        // 别让键盘用户停在一个什么都不是的地方。还有别的卡时不动:选中与焦点照「选中 = 焦点」三条由 hk 接到后一张。
        const a = document.activeElement;
        if ((a === null || a === document.body) && list.querySelector(".note") === null) composeFocusWanted = true;
        void refresh();
        return;
      }
      if (active === from && counts[from] === 0) renderEmpty(from);
    };
    note.addEventListener("transitionend", finish, { once: true });
    setTimeout(finish, 260); // ≥ the .note transition (≤0.22s); a missed event never strands the card
  }

  // One note card, rendered for the active tab's `mode`:
  //   ideas    — 编辑/待办/标签/删除; 转待办→离开灵感(去看板),打标签→留下长新 chip。
  //              删除=软删进回收站(73 起未归类也不例外,可还原故零确认);销毁只在
  //              回收站的「彻底删除」里发生。
  //   archived — 还原/彻底删除;冻结,不可编辑/转待办/归纳。
  // ---- 长卡折叠(157 G4 / P13,照看板 704 那套;判据件住 fold.ts)----
  // 摊开过的卡记在这里,下一发 refresh 重画时不再合上(同一个 mount 内)。
  const expanded = new Set<string>();
  // 正文 → 它那枚钮:showView 整块重排卡身时(编辑 / 确认收起后)要把钮放回正文后面,否则夹着却没钮。
  const foldBtns = new WeakMap<HTMLElement, HTMLButtonElement>();
  function foldToggle(id: string, body: HTMLElement): HTMLButtonElement {
    const b = el("button", { className: "fold-toggle", type: "button" });
    const paint = (): void => {
      const folded = body.classList.contains("clamped");
      b.textContent = folded ? `${t("board.unfold")} ▾` : `${t("board.fold")} ▴`;
      b.setAttribute("aria-expanded", String(!folded));
    };
    b.addEventListener("click", (e) => {
      e.stopPropagation(); // 别让卡片的单击 / 双击编辑接到这一下
      if (body.classList.toggle("clamped")) expanded.delete(id);
      else expanded.add(id);
      paint();
    });
    b.addEventListener("dblclick", (e) => e.stopPropagation());
    paint();
    return b;
  }
  /** 读写分两趟(同看板):先一次性量完「夹到东西没有」「褶子下有没有没勾的框」,再统一改。⛔ 每张只许量一遍:折着的卡
   *  一直带着 `.clamped`,再量就长出第二枚钮。 */
  function settleFolds(cards: HTMLElement[]): void {
    // 藏着开起来的那一趟(开机自启、只弹小窗):Linux 上没露过面的窗还没有尺寸,照那一点点宽量,一行字的卡也成了长卡(#136)
    // ⇒ 等有了真宽再量。线划在 300:主窗最窄 900,界面放到 200% 也还有 450。
    if (window.innerWidth < 300) {
      window.addEventListener("resize", () => settleFolds(cards), { once: true });
      return;
    }
    const bodies = cards.flatMap((c) => [...c.querySelectorAll<HTMLElement>(".note-text.clamped")]);
    const read = bodies.map((p) => ({ over: p.scrollHeight > p.clientHeight + FOLD_SLACK_PX, boxCut: hasBoxBelowFold(p) }));
    bodies.forEach((p, i) => {
      const id = p.closest<HTMLElement>(".note")?.dataset.noteId;
      if (!read[i].over || id === undefined) {
        p.classList.remove("clamped");
        return;
      }
      if (read[i].boxCut) expanded.add(id); // 勾完最后一个框那发重画别在手指底下合上(同看板)
      if (expanded.has(id)) p.classList.remove("clamped");
      const b = foldToggle(id, p);
      foldBtns.set(p, b);
      p.after(b);
    });
  }

  // ---- 几千条时只画眼前那几屏(#158)----
  let heights = memo.heights.all;
  const lazy = lazyCards({ memo: () => heights, card: ".note", id: (c) => c.dataset.id as string, scroller: () => list, drawn: settleFolds });
  /** 列上的第 `i` 张:靠前的、马上要用到的当场画,其余先占个位。 */
  function slot(item: CardItem, mode: Mode, i: number): HTMLElement {
    const must = [locateId, pulseId, restoreComment?.itemId, hk.keeping()].includes(item.id);
    const far = lazy.far(i, item.id, () => row(item, mode), must);
    return far === null ? row(item, mode) : blankCard("article", noteClass(mode), { id: item.id }, far);
  }
  const noteClass = (mode: Mode): string => (mode === "archived" ? "note archived" : "note");

  function row(item: CardItem, mode: Mode): HTMLElement {
    const note = el("article", { className: noteClass(mode) });
    note.dataset.id = item.id; // A46:远端插入时按它认回「人正看着的那张」(scrollAnchor)
    // 入场动画只给「上一发还不在列上」的卡(601 补;CSS 那半在 .note.fresh 上写着为什么)。
    // 每次 refresh 都是整列 replaceChildren ⇒ 卡片恒是新 DOM ⇒ 不按 id 判就等于每次重绘
    // 都当入场演一遍。首次渲染 renderedIds 是空的 ⇒ 全体 fresh,那才是真的入场。
    if (!renderedIds.has(item.id)) note.classList.add("fresh");
    if (item.id === pulseId) {
      pulseId = null;
      note.classList.add("just-born");
      // 只在脉冲(born-pulse)结束时摘 class——卡片自己的入场 rise 也会冒泡 animationend,
      // 见 end 就摘会把 0.9s 的脉冲截在 rise 的 0.3s 上。
      const onEnd = (e: AnimationEvent) => {
        if (e.animationName !== "born-pulse") return;
        note.classList.remove("just-born");
        note.removeEventListener("animationend", onEnd);
      };
      note.addEventListener("animationend", onEnd);
    }
    // 落点旁注(W3 159 / A4):搜到的是改过之前的版本 —— 这张卡画在这一发里的每一态(showView 重排)都带着它。
    let landedNote: HTMLElement | null = null;
    if (item.id === locateId) {
      // 跳转定位冷着陆:持续常亮的朱砂高亮(theme.css .just-located),armLocate 挂一次性关闭
      // ——留到下次点击/滚动才淡出,免得「还没看清是哪条就消失了」。用完即清。
      locateId = null;
      note.classList.add("just-located");
      armLocate(note);
      hk.want(item.id, true); // W5 Q11:跳过来的这张同时是「选中」、焦点在它的 ⋯ 上 —— 落地就能按单键
      const said = takeLocateNote(item.id);
      if (said !== null) landedNote = locateNoteEl(said);
    }
    let currentContent = item.content;
    const topics = item.topics ?? [];
    // 筛某个标签时,卡片上那枚同名 chip 是纯冗余(筛出来的卡本就都带它)——从展示里去掉,
    // 消视觉噪音;其余标签仍显。只在想法态按当前筛选去重(回收站不套用筛选)。直接不渲染
    // 即可:拖拽打标签的去重判据在这里读的是数据 `topics`(见 mount 级 dragging 那段),
    // 不像看板要留 chip DOM 供 taskHasTopic 查。
    // ⛔ 157 G4 / P10 起不再藏那枚(用户读成「标签被摘了」,W1 走查 WD-18);上面那段 218 的理由作废。
    const visibleTopics = topics;
    const tagged = visibleTopics.length > 0;

    // 157 G4 / P13:随记页长卡也折(同看板 704 八行);先一律夹、落 DOM 后 settleFolds 量了再定。
    // W3 159 / A16(WD-21 / WD-30):回收站里也折 —— 此前只折时间轴,回收站里一条长的整段摊开占满一屏。
    const textP = el("p", { className: "note-text clamped", textContent: currentContent });
    note.dataset.noteId = item.id;
    // 想法 sits in a per-day timeline → time-of-day only; 回收站 is flat → full stamp.
    // W3 159 / WD-37:回收站卡写的是**删除**时刻「删于 …」(此前写创建时刻,看不出是写的还是删的;手机早写「删于」)。
    // 回收站行恒带 archived_at(core 契约),缺 = 契约断了,响亮抛,不拿创建时刻冒充。
    const stamp =
      mode === "ideas"
        ? hm.format(new Date(item.created_at))
        : t("trash.deletedAt", { when: when(trashedAt(item)) });
    const timeT = el("time", { className: "note-time", textContent: stamp });
    // 回收站里的长文:还原后回的是长文视图,不是这里 —— 一枚小标说清它是哪一种。
    if (mode === "archived" && item.doc_at) timeT.append(el("span", { className: "doc-badge", textContent: t("inbox.docBadge") }));
    // 署名(0033):只在「想法」tab 显——回收站是「已处理完」的语境,署名价值低噪音高
    // (2026-08-05 用户拍板的铺开范围)。挂进时间戳那一行,与它同一档存在感。
    if (mode === "ideas") {
      const sig = signatureChip(mountSpace, item.born_device);
      if (sig) timeT.append(sig);
      // 157 G4 / P5:改过的卡在时间后面标一句(此前卡面看不出改没改过,历史也只在编辑态里)。
      // 161 / W4 Q16(WP-24)/ A47(WP-19):排法同手机「HH:MM · 别名 · 改过」—— 来源挨着时间、「改过」放在它后面(「改过」紧挨
      // 别人的名字容易读成那台改的;那个名字是谁**建**的,谁改的不存);留言徽章排在它们之后。
      if (item.revised) timeT.append(el("span", { className: "edited-mark", textContent: t("inbox.editedMark") }));
      // 留言徽章(§4.7):N=0 不显(那时的入口在 ⋯ 菜单的「留言」)。回收站不显——
      // 那是「决定要不要销毁」的场景,不是读留言的场景(§4.4)。
      // 点它 = 就地展开/收起,不再弹整版浮层(判据见 item-comments 的 PanelMode)。
      const badge = commentBadge(mountSpace, item.id, () => void refresh(), () => toggleComments());
      if (badge) timeT.append(badge);
    }
    const body = el("div", { className: "note-body" });
    // 留言就地展开的落点:空着时 CSS `:empty` 整个收起,不占位、不留 margin。
    const cmHost = el("div", { className: "cm-host" });
    // 读态的「历史」落点(157 G4 / P5,⋯ 菜单【历史】开合):空着时 CSS `:empty` 收起。
    const histHost = el("div", { className: "hist-host" });
    // 开合态与请求代次分开记(codex 851 M2):目录回来之前宿主是空的,拿 childElementCount 当开关会让
    // 连按两次 H 起两发请求、收起后晚到的那发又把它摊开。⇒ 先挂在游离节点上,回来**挂载前**核代次 /
    // 还开着 / 卡还在 / 没进编辑态,任一不符就丢。
    let histOpen = false;
    let histSeq = 0;
    // W5 A15 / Q2:摊开的历史照全应用那套键 —— 打开焦点进第一版、Esc 关(焦点在卡里或掉在页面上时都关)、
    // 关完焦点回这张卡的 ⋯;收起「历史 N 版」那一行 = 整块收走(此前 Esc 关不掉、收起后卡上还留着那一行)。
    // 样子不动(Q2 ★①:随记的历史照旧卡里展开)。
    let histEscOff: (() => void) | null = null;
    function closeHistory(refocus: boolean): void {
      histSeq++; // 在途那发作废
      histOpen = false;
      histEscOff?.();
      histEscOff = null;
      const had = histHost.contains(document.activeElement);
      histHost.replaceChildren();
      if ((refocus || had) && note.isConnected) handle.focus();
    }
    async function toggleHistory(): Promise<void> {
      const mine = ++histSeq;
      if (histOpen) {
        closeHistory(true);
        return;
      }
      histOpen = true;
      const staged = el("div");
      try {
        await mountHistory(staged, item.id, { onCollapse: () => closeHistory(true) });
      } catch (e) {
        if (mine !== histSeq) return;
        histOpen = false;
        showOpErr(errText(e));
        return;
      }
      if (mine !== histSeq || !histOpen) return;
      if (!histHost.isConnected || note.classList.contains("editing")) {
        histOpen = false; // 加载途中进了编辑态 / 卡被换掉:这一发作废,开关复位(codex 851 复核 L),下一次 H 照常是「开」
        return;
      }
      histHost.replaceChildren(...staged.childNodes);
      histHost.querySelector<HTMLButtonElement>(".hist-toggle")?.click(); // 从菜单进来 = 要看,直接摊开
      // 看着的时候别处同步来一笔不把它合上(#149);只等一分钟:它点别处不收,人摊着走开了新东西也得出来。
      const shown = histHost.querySelector<HTMLElement>(".hist-panel");
      if (shown !== null) holdRepaint(shown, 60_000);
      histHost.querySelector<HTMLButtonElement>(".hist-entry")?.focus({ preventScroll: true });
      histHost.scrollIntoView({ block: "nearest" });
      const onEsc = (e: KeyboardEvent): void => {
        if (!note.isConnected) {
          histEscOff?.(); // 整列重画把这张卡换掉了:监听跟着收
          histEscOff = null;
          return;
        }
        if (e.key !== "Escape" || e.defaultPrevented) return;
        const a = document.activeElement;
        if (!(a === null || a === document.body || note.contains(a))) return;
        e.preventDefault();
        closeHistory(true);
      };
      document.addEventListener("keydown", onEsc);
      histEscOff = () => document.removeEventListener("keydown", onEsc);
    }

    // Tag chips — a 想法 may carry tags (just metadata); show them whenever present.
    // Single-entity model: a task is the same subject at a board stage, so it lives on the
    // board — never here — hence no "待办" flag.
    // 删标签:每个 chip 带一个 ✕(和看板卡片一致),点它去掉该标签、整卡重渲。只有灵感态
    // (mode==="ideas")给这个入口——回收站卡只读,后端也会拒。去掉最后一个标签会让「已整理」
    // 退回「未归类」(notes::remove_topic),但都在「想法」tab 合并显示,视觉上只是标签消失。
    // 165 / W5 A16(WD-17):✕ 一按就摘,此前不说一声、也撤不回;看板同一枚 ✕ 早有「已去掉标签「…」 撤销」(158 G2 / A17)
    // ⇒ 照看板那句、同一种条。撤销 = 把同一枚挂回去(file_note_to_topic 那条既有标签的路,零副本)。
    async function removeTag(topicId: string, title: string): Promise<void> {
      try {
        await invoke("remove_note_topic", { id: item.id, topicId });
      } catch (e) {
        showOpErr(errText(e));
        return;
      }
      void refresh();
      toastUndo(t("board.undoUntagged", { tag: title }), t("common.undo"), () =>
        void undoVia("file_note_to_topic", item.id, { topicId, newTitle: null }),
      );
    }
    let tagsEl: HTMLElement | null = null;
    if (tagged) {
      const removeTagTitle = t("inbox.removeTagTitle"); // map 参数 t 遮蔽 i18n 的 t,先取出来
      tagsEl = el(
        "div",
        { className: "tags" },
        visibleTopics.map((t) => {
          const kids: Node[] = [el("span", { className: "tag-label", textContent: t.title })];
          if (mode === "ideas") {
            kids.push(
              el("button", {
                className: "tag-x",
                textContent: "✕",
                title: removeTagTitle,
                onclick: () => void removeTag(t.id, t.title),
              }),
            );
          }
          const chip = el("span", { className: "tag" }, kids);
          applyTagColor(chip, t.color); // 有色标签着色(左色点 + 淡底),同看板 chip
          return chip;
        }),
      );
    }

    const errLine = () => el("p", { className: "form-err", hidden: true });
    const showErr = (node: HTMLElement, e: unknown) => {
      putErr(node, errText(e));
      node.hidden = false;
    };
    // 卡级操作(转待办/删除/还原/彻底删除)失败的就地错误行(ui-audit P0 #6):错误
    // 写在这张卡上,绝不再把整版列表换成错误页(renderError 只留给读取失败)。惰性
    // 建行、复用同一条——连续失败不累积多条相同错误;showView 重渲后自动重建。
    let opErr: HTMLElement | null = null;
    // 收**已成文**的一句(C8):裸错误由调用方过 `errText`,带前缀的(勾选失败:…)过 `errDetail`
    // 后原样进来 —— 这里再过一遍会把人话叠两层。
    const showOpErr = (text: string): void => {
      if (opErr === null || !opErr.isConnected) {
        opErr = errLine();
        note.append(opErr);
      }
      putErr(opErr, text);
      opErr.hidden = false;
    };

    // 转待办 succeeded: the subject is now a board task (a task stage), so it leaves
    // 灵感 entirely — animate it out, with no destination tab (it's on the board now).
    // This is the single-entity de-dup.
    const afterPromote = () => leaveCard(note, "ideas", null);
    // 打标签 succeeded: the idea stays in the 想法 list (tags are metadata, no split) —
    // reload so the fresh chip shows and 删除 switches to the soft (回收站) path.
    const afterFile = () => void refresh();

    // ---- 配图 (item images) ----
    // The card's images, cached so the 正文 can linkify 「图N」 references and the strip can
    // render without each render refetching. Loaded once on first view, refreshed after an
    // attach/delete. A 图N with no matching image stays plain text (renderContent's rule).
    let imgs: ImageMeta[] = [];
    function paintContent(): void {
      // 回收站里的长文照「只读预览」画:摘掉行首的「#」那些记号(W3 159 / A16,WD-21;同长文列表卡的取舍,
      // 不进 Markdown 渲染器)。随记的正文原样 —— 指南「Markdown 只在长文里生效」。
      const shown = mode === "archived" && item.doc_at ? docPreviewText(currentContent) : currentContent;
      textP.replaceChildren(renderContent(shown, imgs, mode === "ideas" ? toggleBox : undefined));
      if (mode === "ideas") markFilterHits(textP, filter.text); // Q8(WD-20):过滤词标红,同搜索页
    }
    // 正文里的待办方框(checklist.ts):点一下翻那一行的标记、整条正文写回(灵感走
    // edit_note)。乐观呈现——点完立刻画,不等 IPC;写失败照后端重画(refresh),⛔ 不猜
    // 该回滚到哪一版。回收站是只读视图 ⇒ 不传回调,方框照显、不给点。
    //
    // 单飞 + 尾随:连着勾几个框时,在飞的那一发回来前只把最新文本记在 ckPending,回来
    // 再补发。⛔ 别改成并发直发 —— 每发都是「整条正文」,乱序落地会让先发的盖掉后发的。
    let ckFlushing = false;
    let ckPending: string | null = null;
    function flushChecklist(): void {
      if (ckFlushing || ckPending === null) return;
      const send = ckPending;
      ckPending = null;
      ckFlushing = true;
      void invoke("edit_note", { id: item.id, content: send }).then(
        () => {
          ckFlushing = false;
          if (ckPending !== null) flushChecklist();
        },
        (e) => {
          ckFlushing = false;
          ckPending = null;
          showOpErr(t("checklist.toggleFailed", { err: errDetail(e) }));
          void refresh();
        },
      );
    }
    function toggleBox(lineIndex: number): void {
      const next = toggleChecklistLine(currentContent, lineIndex);
      if (next === null) return; // 那一行已不是待办项(远端刚改过):放弃这一下,⛔ 别猜别的行
      currentContent = next; // 编辑态取的也是它:勾完再点编辑,框里就是刚勾过的文本
      paintContent();
      ckPending = next;
      flushChecklist();
    }
    // 方框不依赖配图,首帧就画得出 —— 别等 onMetas 那一发回来(否则每张带清单的卡都要
    // 先闪一下 `- [ ] ` 原文)。图 N 的链接化仍由随后的 onMetas 补上,同一条乐观呈现。
    paintContent();
    // 正文「图N」的链接化复用缩略图条那一发 metas(onMetas),别再自己发一次 —— 理由与
    // 乐观首帧见 item-images.ts 的 metaCache 注释(此前一屏 N 张卡是 2N 次 list_item_images)。
    function onMetas(metas: ImageMeta[]): void {
      imgs = metas;
      paintContent();
    }

    // ---- 留言(就地展开)----
    // 再点一次徽章 / ⋯ 菜单的「留言」= 收起,同 ⋯ 菜单那套 toggle 约定。`restore` 只由
    // 整列重渲后的重挂路径传(带着草稿与已读水位),那一路不许被当成「再点一次」收掉。
    function toggleComments(restore?: { draft: string; marked: string | null; focused: boolean }): void {
      if (!restore && inlineCommentState(mountSpace)?.itemId === item.id) {
        closeComments();
        return;
      }
      if (histOpen) closeHistory(false); // 一张卡上同一时刻一层(W5 A15:此前接着开留言,历史一直摊着)
      // 展开期间单键让位(suspended 判据含 commenting):框里正在打字,按 D 不该删掉这张卡。
      note.classList.add("commenting");
      openInlineComments(cmHost, mountSpace, item.id, () => void refresh(), {
        draft: restore?.draft,
        marked: restore?.marked,
        // 手点开的一律给焦点(桌面上开层即能写是对的);重挂只还给本来就握着焦点的人。
        focus: restore ? restore.focused : true,
        remount: restore !== undefined, // 决定滚哪儿:手点滚整块,重挂滚输入框(见 openPanel 末)
        onClose: () => {
          note.classList.remove("commenting");
          // 关完焦点回这张卡的 ⋯(W5 A4 / Q2;此前掉到页面上)。焦点已被别处接走(点了别的框)就不抢。
          if (document.activeElement === document.body && note.isConnected) handle.focus();
        },
      });
    }

    // ---- view (default) ----
    function showView(): void {
      note.classList.remove("editing", "confirming");
      const strip = imageStrip(item.id, { editable: false, onMetas });
      const fb = foldBtns.get(textP);
      const kids: Node[] = [textP, ...(fb ? [fb] : []), timeT, ...(landedNote ? [landedNote] : []), ...(tagsEl ? [tagsEl] : []), strip.root, histHost];
      // 部分成功登记(cross-space-move):目标已建、源还在——提示常驻卡面、随重渲
      // /重启存续(localStorage),「移动」入口同时被 actionsFor 藏起;处理完(手动
      // 删掉一边)后点解除恢复。
      const partialMsg = mode === "ideas" ? movePartialNote(item.id) : null;
      if (partialMsg) {
        kids.push(
          el("div", { className: "move-partial" }, [
            el("p", { className: "form-err", textContent: partialMsg }),
            el("button", {
              className: "no",
              textContent: t("inbox.movePartialDone"),
              onclick: () => {
                movePartialClear(item.id);
                void refresh();
              },
            }),
          ]),
        );
      }
      // 留言展开区永远排最后(在配图条与部分成功提示之下),且**是同一个节点对象**:
      // 编辑态收起后回到视图态时它原样回位,展开着的那一层不会被 showView 拆掉。
      body.replaceChildren(...kids, cmHost);
      // Operations no longer sit in a permanent button row — they live behind the
      // ⋯ corner menu (hover it for the shortcut cheat-sheet) and on the single-key
      // shortcuts when this card is active. The menu is rebuilt each render so it
      // always closes fresh.
      note.replaceChildren(body, handle.menu());
    }

    // ---- 编辑 (with append-only history) ----
    async function openEdit(): Promise<void> {
      // 单一编辑态:先关掉任何已打开的另一张卡的编辑(回视图 + 拆它的按键监听)。
      if (closeActiveEdit) closeActiveEdit();
      // 编辑态整块换掉 body(cmHost 随之离开文档),就地展开的留言必须先收——否则那一层
      // 悬在 DOM 外,而 document 上的 Esc 监听还活着(按 Esc 关一个看不见的层)。
      if (inlineCommentState(mountSpace)?.itemId === item.id) closeComments();
      if (histOpen) closeHistory(false); // 编辑态有自己那份历史;读态摊开的那份先收(W5 A15)
      note.classList.add("editing");
      const area = el("textarea", { className: "edit-area", value: currentContent });
      area.addEventListener("input", () => autoGrow(area)); // no CSS cap — full text stays visible, like the view state
      wireChecklistInput(area); // Shift+Enter 续待办项 / Ctrl+L 起一条 / Tab 缩进(562,600)
      const hist = el("div", { className: "history" });

      // 配图编辑器:粘贴截图(Ctrl+V)或「＋加图」选文件 → 挂为下一张「图N」;每张缩略图可删(编号不复用)。
      const imgEditor = el("div", { className: "img-editor" });
      const imgErr = el("p", { className: "img-err", hidden: true });
      const strip = imageStrip(item.id, { editable: true, onMetas });
      const afterAttach = () => {
        imgErr.hidden = true;
        void strip.reload(); // 取回来那一发会经 onMetas 把正文的「图N」一并重画
      };
      const onImgErr = (e: unknown) => {
        putErr(imgErr, errText(e));
        imgErr.hidden = false;
      };
      wirePasteToAttach(area, item.id, afterAttach, onImgErr);
      // 「＋加图」(157 G4 / P7,长文 154 G5 同款):屏上此前看不出能加图(只能粘贴)。按下不抢写字框焦点;
      // 逐张挂,一张被拒(格式 / 超大)不连累同批其余的,错误照粘贴那条路就地报。
      const filePick = el("input", { type: "file", accept: "image/png,image/jpeg,image/webp,image/gif", multiple: true, hidden: true }) as HTMLInputElement;
      filePick.addEventListener("change", () => {
        const files = [...(filePick.files ?? [])];
        filePick.value = ""; // 同一张再选一次也要触发
        area.focus();
        for (const f of files) void attachBlob(item.id, f).then(afterAttach).catch(onImgErr);
      });
      // 900 C2:此前挂的是 `act ghost`,而 `.act` 只写在 `.v-board` 底下 ⇒ 随记里这枚没有任何样式、显成浏览器原生灰钮
      // (controls.css `.fold-toggle` 那条注释里修过的同一族)。走全应用的 .hbtn,同长文那枚「＋加图」。
      const addImgBtn = el("button", { className: "hbtn add-img", type: "button", textContent: t("inbox.addImage"), onclick: () => filePick.click() });
      addImgBtn.addEventListener("mousedown", (e) => e.preventDefault());
      imgEditor.append(strip.root, addImgBtn, filePick, imgErr);

      // 编辑态显示该灵感的标签(纯展示、复用读态 .tags 样式):编辑原文时一眼看到挂了哪些标签。
      // 打/去标签仍走 ⋯ 菜单的 标签(L)(和看板一致);无标签则整行收起(nodes 为空)。
      const tagView = el(
        "div",
        { className: "tags" },
        (item.topics ?? []).map((t) => {
          const chip = el("span", { className: "tag", textContent: t.title });
          applyTagColor(chip, t.color);
          return chip;
        }),
      );
      // 编辑态:输入框 + 一行淡字提示 + 标签 + 配图条 + 历史。
      // 902 F1:框下常驻一行「回车或点别处保存 · Esc 不要了」(用户这次改了主意 —— 此前拍的是「学一次就够,
      // 不常驻说明书」;应用评审里这三个手势屏上一处都没写,第一次改字的人不知道怎么存、怎么退)。
      // 句子逐键核过:回车存、点别处 / Tab 走开存、Esc 丢;清单行上回车是续项 —— 已知例外,用户知情,不为它改句。
      // Ctrl+V 配图仍是隐式手势(旁边有「＋加图」)。
      const editHint = el("p", { className: "edit-hint", textContent: t("inbox.editHint") });
      // 157 G4 / P1:改过之后按 Esc 先说一句,再按一次才丢(Enter / 点别处照旧保存)。
      const discardHint = el("p", { className: "discard-hint", hidden: true, textContent: t("inbox.discardHint") });
      let discardArmed = false;
      const disarmDiscard = (): void => {
        discardArmed = false;
        discardHint.hidden = true;
      };
      area.addEventListener("input", disarmDiscard);
      body.replaceChildren(area, discardHint, editHint, tagView, imgEditor, hist);

      // 离开编辑态的唯一出口:拆掉文档级按键/点击监听、清掉单一编辑态登记、回视图。save 成功后也走它。
      // `closed` 幂等锁:点别处保存(异步)与随后的重渲/切卡可能重复调用,只执行一次。
      let closed = false;
      function leaveEdit(): void {
        if (closed) return;
        closed = true;
        // 焦点此刻还在这张卡里(回车 / Esc 收场)或已掉到页面上 ⇒ 收完还给这张卡的 ⋯(W5 A4:此前一律掉到
        // body,下一下 Tab 落在哪不固定)。已被别处接走(点了别的框 / Tab 走开了)就不抢。
        const a = document.activeElement;
        const refocus = a === null || a === document.body || note.contains(a);
        document.removeEventListener("keydown", onKey);
        document.removeEventListener("mousedown", onDown);
        note.removeEventListener("focusout", onFocusOut);
        note.removeEventListener("keydown", onTabKey);
        if (closeActiveEdit === commit) closeActiveEdit = null;
        if (teardownActiveEdit === leaveEdit) teardownActiveEdit = null;
        // 列表整体重渲染时这张卡已离开 DOM,无需(也不该)再 showView——只拆监听即可。
        if (note.isConnected) showView();
        if (refocus && note.isConnected) handle.focus();
        // 编辑期间压住的那次远端 / 回窗刷新,现在补上(716)。
        if (refreshDeferred) {
          refreshDeferred = false;
          void refresh();
        }
      }

      const err = errLine();
      let saving = false; // 幂等:点别处/回车/切卡可能并发触发,保存中再触发直接让位
      // 正文要不要写:空内容(后端拒空)或没改动(edit_note 对 no-op 会 fail-fast)都不写。
      // 空的待办项保存时摘掉(901):要写的是摘过的那份。⛔ 「框里的字动过」这一格不能省 —— 旧条目本来就带
      // 空项时,打开没改就点别处 / 回车也会走到这里,省了它就成了「看一眼就被改写一版」;动过而摘完与原文
      // 相同(只添了个空项)同样不写(no-op 会 fail-fast)。
      const toSave = (): string => dropEmptyChecklistLines(area.value);
      const textChanged = (): boolean => {
        if (area.value === currentContent) return false;
        const v = toSave();
        return v.trim() !== "" && v !== currentContent;
      };
      const save = async () => {
        if (saving) return;
        saving = true;
        try {
          if (textChanged()) {
            const v = toSave();
            await invoke("edit_note", { id: item.id, content: v });
            currentContent = v; // 先记下:删图那步失败后重试,正文不再写第二遍(no-op 会 fail-fast)
            paintContent(); // ⛔ 别写成 textP.textContent —— 那会把方框与「图N」链接一起抹成纯文本
            // 「改过」标记与菜单里的「历史」读的是库里派生的 revised(codex 851 M1):首次改完要重拉一发才出来;
            // ⛔ 别在前端直接置 true —— 纯勾选(0039)不留版,该不该标只有库说了算。leaveEdit 末尾补刷。
            refreshDeferred = true;
          }
          const nDel = strip.pendingDeletes();
          await strip.commitDeletes(); // 148:编辑态里标了删的图,随保存这一步才真删
          // 删了图要说话、回收站计数当场跳(157 G3,W1 走查 WD-06):此前无声,计数要等下次删随记才一起跳
          if (nDel > 0) {
            toastAction(t("inbox.imagesTrashed", { n: nDel }));
            refreshDeferred = true; // leaveEdit 末尾那发补刷重算 counts(含回收站里的已删配图)
          }
        } catch (e) {
          showErr(err, e);
          saving = false;
          return;
        }
        leaveEdit();
      };

      // 提交编辑:正文没要写、也没有标了删的图 ⇒ 当「取消」,直接回视图、不打后端。
      // Enter、点别处、切到别的卡都走这一条路;Esc 走 leaveEdit,标记随编辑器一起丢掉。
      const commit = (): void => {
        if (!textChanged() && strip.pendingDeletes() === 0) {
          leaveEdit();
          return;
        }
        void save();
      };

      // Esc 取消 / Enter 提交 监听在文档级,而非输入框上 —— 焦点离开框(点了缩略图 /
      // 卡片空白)时也生效。Shift+Enter 仍在框内换行。别的输入框(如 compose 记灵感)保留自己的键。
      const onKey = (e: KeyboardEvent) => {
        const t = e.target;
        if ((t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement) && t !== area) return;
        // 焦点在一枚钮上(删图的 × / ↺、历史里的版本头…)时回车归那枚钮(157 G2①,W1 走查 WD-03):
        // 此前点 × 后焦点停在「↺ 撤销」上,回车却走了保存退出 —— 图真删了。Esc 照旧取消。
        if (e.key === "Enter" && t instanceof HTMLButtonElement) return;
        if (e.defaultPrevented) return; // 待办项上的回车已被拿去续下一项(157 G4 / P6)
        if (e.key === "Enter" && !e.shiftKey) {
          e.preventDefault();
          commit();
        } else if (e.key === "Escape") {
          e.preventDefault();
          // 157 G4 / P1:Esc 是唯一丢弃的路 ⇒ 改过了(正文或标了删的图)先说一句,再按一次才丢。
          const dirty = area.value !== currentContent || strip.pendingDeletes() > 0;
          if (!dirty || discardArmed) {
            leaveEdit();
            return;
          }
          discardArmed = true;
          discardHint.hidden = false;
        }
      };
      // 点这张卡以外的任何地方 = 默认保存(需求:点别处即提交)。落点在本卡内(文本框 /
      // 缩略图 / 历史 / 提示行)不算离开;落在看大图遮罩、别卡的 ⋯ 菜单浮层、看板那侧的留言浮层(portal 到
      // body)也放行——那是编辑态的卫星 UI,不该误触发保存(白名单=SATELLITE_LAYERS,一处登记)。
      const onDown = (e: MouseEvent): void => {
        const t = e.target as HTMLElement;
        if (note.contains(t)) return;
        if (t.closest(SATELLITE_LAYERS)) return;
        commit();
      };
      // W5 A17(WD-18):Tab 走开 = 离开 = 照「离开就保存」存下并收起(指南「回车、点别处都存」;此前框开着、
      // 改的字留着、屏上不说,等切了视图才悄悄存上)。与点别处走同一条 commit:没改 = 只收起、不打后端,
      // ⛔ 不多落一版;改了 = 落一版(和回车 / 点别处那一版是同一版,不是多出来的)。
      // 判「走开」等焦点真落定了再看(下一拍):焦点还在这张卡里(加图钮 / 历史那几行)、或进了卫星层
      // (看大图 / ⋯ 菜单 / 留言浮层)不算;relatedTarget 为空(切走窗口 / 点在不可聚焦处)不算 —— 后者归 onDown。
      // Tab 走出整页(这张是最后一张、后面再没有能停的)时 relatedTarget 也是空的 —— 和切走窗口同形;
      // 靠「刚按过 Tab」把它认出来(按键与失焦同一拍)。
      let tabAt = -Infinity;
      const onTabKey = (e: KeyboardEvent): void => {
        if (isTabKey(e)) tabAt = performance.now();
      };
      function onFocusOut(e: FocusEvent): void {
        const to = e.relatedTarget as HTMLElement | null;
        if (to === null ? performance.now() - tabAt > 300 : note.contains(to) || to.closest(SATELLITE_LAYERS)) return;
        setTimeout(() => {
          if (closed) return;
          const a = document.activeElement;
          if (a instanceof HTMLElement && (note.contains(a) || a.closest(SATELLITE_LAYERS))) return;
          commit();
        }, 0);
      }
      document.addEventListener("keydown", onKey);
      document.addEventListener("mousedown", onDown);
      note.addEventListener("focusout", onFocusOut);
      note.addEventListener("keydown", onTabKey);
      // 单一编辑态:开别的卡前先 commit 本卡(保存已改动 / 无改动即收回),而非丢弃。
      closeActiveEdit = commit;
      teardownActiveEdit = leaveEdit;

      note.replaceChildren(body, err);
      autoGrow(area); // size to the text only now that it's connected (a detached node measures 0)
      area.focus();
      // 光标放末尾、不全选(W5 Q15「看板按 E 不全选」那条随记这头一起钉住:新建的框赋值后引擎本就落在末尾,写明免得漂)
      area.setSelectionRange(area.value.length, area.value.length);

      // History loads lazily (catalog only — no text until a version is opened); only shows the
      // disclosure if there are past versions.
      try {
        await mountHistory(hist, item.id);
      } catch {
        // History is a nicety; if it fails to load, editing still works.
      }
    }

    // ---- 转待办 (manual todo) ----
    // 转待办 = 翻 stage 到 todo,零副本、一步到位:按当前原文直转,不弹确认/编辑框。
    // 想改标题就先按 E 编辑、或转过去后在看板改(改标题会照常进历史)。
    // 0043:`into` 缺省 = 落默认看板(「转待办」);给了 = 「放进看板 ▸」点名那块(core 解析它的落点,
    // 放不进就响亮拒、⛔ 不退到别的看板)。撤销照旧 = 撤回为随记(刚放进去的卡就在那块的落点上)。
    async function doPromote(into?: Board): Promise<void> {
      try {
        await invoke("promote_note_to_task", { id: item.id, title: currentContent, boardId: into?.id ?? null });
      } catch (e) {
        // 直转失败时把错误显示在卡上(而非静默),复用共享错误行(不累积)。
        showOpErr(errText(e));
        return;
      }
      afterPromote();
      boardsChanged(); // 侧栏看板名旁的卡数跟着变(C13;侧栏自己重取 —— 看板视图此刻没挂着)
      // 716:刚转的待办撤回 = 无损(截止 / 优先级还没来得及设),配发撤销;看板那侧的 B 仍要确认。
      // 157 G4 / P3:回执再带一枚「去看看」(同展开成长文那枚「打开」):转完不知道去哪看(W1 WD-28)。
      const said = into ? t("inbox.promotedTo", { board: boardName(into) }) : t("inbox.undoPromoted");
      // 「去看看」不必先切看板:看板视图消费跳转时自己切到卡所在那块(board.ts load 的 focus 段)。
      toastUndo(said, t("common.undo"), () => void undoVia("revert_task_to_inbox", item.id).then(boardsChanged), {
        label: t("inbox.goSee"),
        run: () => {
          focusTask(item.id);
          ctx.navigate("board");
        },
      });
    }

    // ---- 展开成长文(longform-plan §1:只翻 doc_at,零副本、不进编辑历史)----
    // 与「转待办」并列的第二个出口:卡片离开随记、去「长文」视图;配撤销(收回 = 同一格翻回来)。
    async function doExpand(): Promise<void> {
      if (!(await askDocSkew(mountSpace))) return; // 878 混版提醒:已配同步的空间第一次发 doc_at 前问一次
      try {
        await invoke("set_doc", { id: item.id, on: true });
      } catch (e) {
        showOpErr(errText(e));
        return;
      }
      // 154 G3(用户拍两端统一):正文里还没提到的图,「图N」各成一段接在文末并落一版 —— 长文里图写到哪画到哪,
      // 不补就只躺在正文下面的条里。撤销只翻回 doc_at,补上的「图N」留着(随记里它也是芯片)。补失败不拦展开,明说。
      let refsErr: unknown = null;
      try {
        const next = withMissingRefs(currentContent, (await listImages(item.id)).map((m) => m.seq));
        if (next !== null) await invoke("edit_note", { id: item.id, content: next });
      } catch (e) {
        refsErr = e;
      }
      leaveCard(note, "ideas", null);
      // 卡片走了、人还在随记:回执里给一枚去处钮直接去那一篇(153 走查 D-M15:原先只能点侧栏「长文」,
      // 而那儿停在上一次看的那篇)。165 / W5 Q14:跳过去看的钮一律叫「去看看」(此前这一枚叫「打开」)。
      toastUndo(t("inbox.undoExpanded"), t("common.undo"), () => void undoVia("set_doc", item.id, { on: false }), {
        label: t("inbox.goSee"),
        run: () => {
          focusDoc(item.id);
          ctx.navigate("docs");
        },
      });
      if (refsErr !== null) toastError(t("inbox.expandRefsFailed", { err: errDetail(refsErr) }));
    }

    // ---- 归纳主题 (manual file into an existing/new topic) ----
    // 打标签:输入即筛选的选择器(搜既有 + 无匹配冒「创建」),和看板 openPicker 同一套。
    // Esc / 点选择器以外任意处收起(armDismiss 文档级),不再挂「取消」按钮——⑧-1 修:老实现
    // 的 Esc 只绑在输入框、离焦即失效,还多一个取消钮。已加的标签在候选里点亮、再点一次摘掉
    // (675 起与手机同形;此前是藏起来);157 起点完不收、可连着改(同看板 keepOpen),收起时才 refresh。
    async function openTopic(): Promise<void> {
      let allTopics: TopicItem[];
      try {
        allTopics = await invoke<TopicItem[]>("list_topics");
      } catch (e) {
        showOpErr(errText(e));
        return;
      }
      if (histOpen) closeHistory(false);
      note.classList.add("editing");
      const have = new Set(topics.map((t) => t.id));

      const picker = el("div", { className: "topic-picker" });
      // 157 G4 / P10:点完不收、可连着挂 / 摘几枚(同看板 keepOpen;手机本就如此)。每一下落库后只就地翻
      // 候选的点亮态,⛔ 不整页重拉(refresh 会整卡重建,选择器跟着没了);收起(Esc / 点别处)时真改过
      // 才补一发 refresh 把卡面与筛选计数对齐。失败就地报错、选择器留场。
      let changed = false;
      const close = (): void => {
        const had = picker.contains(document.activeElement);
        picker.remove();
        note.classList.remove("editing");
        if (had && note.isConnected) handle.focus(); // W5 A4:收起后焦点回这张卡的 ⋯(此前掉到页面上)
        if (changed) afterFile();
      };
      armDismiss(picker, close);
      // 回「写成没有」:没写成(就地报错了)时选择器留着打的字、不出回执(tag-picker 的 commit)。
      const fileInto = async (topicId: string | null, newTitle: string | null): Promise<boolean> => {
        let id: string;
        try {
          id = await invoke<string>("file_note_to_topic", { id: item.id, topicId, newTitle });
        } catch (e) {
          showOpErr(errText(e));
          return false;
        }
        if (!allTopics.some((x) => x.id === id)) {
          // 新建的那枚:本地补一行让候选里认得它(title 同 core 口径 trim);收起时那发 refresh 对齐真相。
          allTopics.push({ id, title: (newTitle ?? "").trim(), color: null, kind: null });
        }
        have.add(id);
        changed = true;
        return true;
      };
      // 再点一次已挂的 = 摘掉(与卡上 chip 的 ✕ 同一条命令 remove_note_topic;摘掉最后一个会让
      // 「已整理」退回「未归类」,两个 stage 都在「想法」tab 里,卡不会跳走)。
      const unfile = async (topicId: string): Promise<boolean> => {
        try {
          await invoke("remove_note_topic", { id: item.id, topicId });
        } catch (e) {
          showOpErr(errText(e));
          return false;
        }
        have.delete(topicId);
        changed = true;
        return true;
      };
      // 选择器 UI(搜索 + 候选 + Enter 复用/新建)走共享件 tag-picker.ts(与看板同源)。
      // 先把 picker 挂进 DOM 再渲染 —— renderTagPicker 末尾会 focus 搜索框,而 focus 对游离
      // 节点是空操作。灵感一步落库:选既有 = file_note_to_topic(topicId),输入新名 =
      // file_note_to_topic(newTitle)(后端一次建标签并归入,与看板两步 create+add 等效)。
      note.append(picker);
      renderTagPicker(picker, {
        allTopics,
        have,
        keepOpen: true,
        onPick: (topicId) => fileInto(topicId, null),
        onUnpick: (topicId) => unfile(topicId),
        onCreate: (title) => fileInto(null, title),
      });
    }

    // ---- 删除 (soft delete → 回收站, recoverable so no confirm) ----
    async function doArchive(): Promise<void> {
      try {
        await invoke("archive_note", { id: item.id });
      } catch (err) {
        showOpErr(errText(err)); // 卡级失败就地报错,不换掉整版列表(ui-audit P0 #6)
        return;
      }
      leaveCard(note, "ideas", "archived");
      // 716:回执 + 撤销(§3.1 操作型)。单键 D 悬停即生效,此前卡片无声消失,只能自己去回收站找。
      toastUndo(t("inbox.undoDeleted"), t("common.undo"), () => void undoVia("restore_note", item.id));
    }

    // ---- 还原 (回收站 → 想法) ----
    // W3 159 / A7(WD-06 / WD-11):做完说一声、说去了哪 —— 长文回「长文」页、随记回时间轴,回执带「去看看」
    // (此前卡默默消失,长文还原后去了别的页,回收站里看不出去向)。
    async function doRestore(): Promise<void> {
      try {
        await invoke("restore_note", { id: item.id });
      } catch (err) {
        showOpErr(errText(err));
        return;
      }
      leaveCard(note, "archived", item.doc_at ? null : "ideas");
      if (item.doc_at) {
        toastGo(t("trash.restoredDoc"), t("inbox.goSee"), () => {
          if (unmounted) return;
          focusDoc(item.id);
          ctx.navigate("docs");
        });
      } else {
        toastGo(t("trash.restoredNote"), t("inbox.goSee"), () => {
          if (unmounted) return;
          focusInboxItem(item.id, "ideas");
          if (active === "ideas") void refresh();
          else switchTo("ideas");
        });
      }
    }

    // ---- 彻底删除 (回收站: permanent, inline two-step confirm) ----
    // 确认态响应 Esc/点别处收起(ui-audit P1 #12,armDismiss 与 ⋯ 菜单同一套手势);
    // teardown 走 mount 级 confirmOff 单值(codex M3)。
    function openPurge(): void {
      disarmConfirm();
      note.classList.add("confirming");
      const off = armDismiss(note, () => {
        confirmOff = null; // armDismiss 已自拆:只归零,别重复拆
        const had = note.contains(document.activeElement);
        showView();
        if (had) handle.focus(); // Esc 收起:焦点回这张卡的 ⋯(W5 A4)
      });
      confirmOff = off;
      const confirmPurge = async () => {
        disarmConfirm();
        try {
          await invoke("purge_note", { id: item.id });
        } catch (err) {
          showOpErr(errText(err));
          return;
        }
        leaveCard(note, "archived", null);
        // A7:做完说一声(不可逆,没有撤销可配)。165 / W5 Q15:找不回的那一下写出删的是哪一条(整条没字照旧那句)。
        const name = itemSnippet(currentContent);
        toastAction(name === "" ? t("trash.purged") : t("trash.purgedNamed", { name }));
      };
      // A7(WD-11):确认里写明无法恢复、连带删掉几张配图(同一页「已删配图」的彻底删除早就这么写)。
      const q = imgs.length > 0 ? t("trash.purgeOneImagesQ", { m: imgs.length }) : t("trash.purgeOneQ");
      const no = el("button", {
        className: "no",
        textContent: t("inbox.cancel"),
        onclick: () => {
          disarmConfirm();
          showView();
          handle.focus();
        },
      });
      const box = el("div", { className: "confirm" }, [
        el("span", { className: "confirm-q", textContent: q }),
        no,
        el("button", { className: "do danger", textContent: t("inbox.deleteForever"), onclick: confirmPurge }),
      ]);
      note.replaceChildren(body, box);
      // W5 Q3 ★①(WD-39):确认一出来焦点停【取消】—— 回车不做破坏的事,要删就 Tab 一下到执行钮。此前这一条
      // (全应用唯一真找不回的那个)焦点根本不进,还留在页头,要 Tab 5 下途经热键红条、清空回收站才到。
      box.scrollIntoView({ block: "nearest" });
      no.focus({ preventScroll: true });
    }

    // ---- 移动到其他空间 (cross-space-move v1;W3 159 / Q4 起三处共用 move-space.ts) ----
    // 面板先说后果、选了空间再确认一拍;结果分道(只有 moved 离场;部分成功先落登记、只留原话与「知道了」,
    // ⛔ 绝不提供重跑;两条预检拒原样说清、可改再试)都在共享件里,这里只留本视图的 DOM 反应。
    function openMove(): void {
      disarmConfirm();
      if (histOpen) closeHistory(false);
      note.classList.add("confirming"); // 单键挂起(suspended 判据含 confirming)
      const { panel, reveal } = movePanel({
        itemId: item.id,
        sourceSpace: mountSpace,
        targets: otherSpaces,
        carriesDocAt: item.doc_at !== null,
        fromColumn: null,
        onClose: () => {
          const a = document.activeElement;
          const had = a === null || a === document.body || note.contains(a);
          showView();
          if (had && note.isConnected) handle.focus(); // W5 A4:收起后焦点回这张卡的 ⋯
        },
        // 迟到(期间重渲 / 切空间)= 卡片已脱离 DOM:列表由现任渲染负责,只在 mount 还活着时补一次刷新。
        onMoved: () => {
          if (note.isConnected) leaveCard(note, "ideas", null);
          else void refresh();
        },
        onPartial: () => void refresh(),
        goSee: (space, id) => ctx.openItem(space, id),
        claimConfirm: (off) => (confirmOff = off),
      });
      note.replaceChildren(body, panel);
      reveal();
    }

    // ---- ⋯ corner menu + single-key shortcuts (the manual triage hub) --------
    // The card's actions are declared once and reused by the menu AND the keyboard
    // via the shared hotkey controller. Operations are unchanged: 编辑/转待办/打标签 open
    // their inline forms, 删除/彻底删除 run their two-step confirm, 复制 flashes 已复制.
    // 失败不在这里兜成文案:让它 reject,hotkey-menu 统一报「复制失败:{原因}」(902 F3)。
    const copyFeedback = async (): Promise<string> => {
      await copyText(currentContent);
      return t("inbox.copied");
    };
    // 复制这条灵感的深链接(zhujian://open?…&item=…):粘到别处 / 发对方设备都能直接打开它。
    const copyLinkFeedback = async (): Promise<string> => {
      await copyText(await buildItemDeepLink(item.id));
      return t("inbox.copiedLink");
    };
    function actionsFor(): Act[] {
      if (mode === "archived") {
        return [
          { label: t("inbox.actRestore"), key: IDEA_TRASH_KEYS.restore, run: doRestore },
          { label: t("inbox.actCopy"), key: IDEA_TRASH_KEYS.copy, feedback: copyFeedback },
          { label: t("inbox.actCopyLink"), key: IDEA_TRASH_KEYS.copyLink, feedback: copyLinkFeedback },
          { label: t("inbox.deleteForever"), key: IDEA_TRASH_KEYS.deleteForever, run: openPurge, danger: true },
        ];
      }
      const list: Act[] = [
        { label: t("inbox.actEdit"), key: IDEA_CARD_KEYS.edit, run: openEdit },
        // 157 G4 / P5:改过的才有(没有旧版时这一项点了什么也看不到)。
        ...(item.revised ? [{ label: t("inbox.actHistory"), key: IDEA_CARD_KEYS.history, run: () => void toggleHistory() }] : [noHistoryAct(IDEA_CARD_KEYS.history)]),
        // W5 A9:有配图才有「看图」(从第一张看起,← → 翻、Esc 关;同点缩略图那条路)
        ...(imgs.length > 0 ? [{ label: t("inbox.actImages"), key: IDEA_CARD_KEYS.images, run: () => void openLightbox(imgs, 0) }] : []),
        // W5(R2 那族):「转待办」落默认看板 —— 它此刻放不进卡(落点 ⊥)就事前淡着、点了 / 按 T 只说为什么,
        // ⛔ 别等 core 拒了才报。「放进看板 ▸」照旧只列放得进的那几块(它就是这时的出路)。
        { label: t("inbox.actTask"), key: IDEA_CARD_KEYS.task, run: () => void doPromote(), ...promoteBlocked() },
        // 0043「放进看板 ▸」(用户拍 ⑤):只有一块看板时不出(渐进式披露,「转待办」已经就是它);
        // 候选 = 放得进卡的活看板(落点 ⊥ 的不列 —— 显示条件 = 接收条件),core 给的顺序、默认那块在最前。
        ...(liveBoards(boards).length > 1 && intoTargets().length > 0
          ? [{
              label: t("inbox.actIntoBoard"),
              key: "",
              sub: () => intoTargets().map((b) => ({ label: boardName(b), key: "", run: () => void doPromote(b) })),
            }]
          : []),
        { label: t("inbox.actTag"), key: IDEA_CARD_KEYS.tag, run: openTopic },
        // 留言(§4.7):N=0 时卡片上没有徽章,这里是写第一条的唯一入口。
        { label: t("inbox.actComments"), key: IDEA_CARD_KEYS.comments, run: () => toggleComments() },
        { label: t("inbox.actCopy"), key: IDEA_CARD_KEYS.copy, feedback: copyFeedback },
        { label: t("inbox.actCopyLink"), key: IDEA_CARD_KEYS.copyLink, feedback: copyLinkFeedback },
      ];
      // 移动到其他空间(cross-space-move v1):≥2 空间才出现(单空间是纯噪音);
      // 该条目有部分成功登记(目标已建、源还在)时入口整个藏起——绝不提供重跑。
      if (otherSpaces.length > 0 && !movePartialNote(item.id)) {
        list.push({ label: t("inbox.actMove"), key: IDEA_CARD_KEYS.move, run: openMove });
      }
      list.push({ label: t("inbox.actExpand"), key: IDEA_CARD_KEYS.expand, run: doExpand });
      // 73: 删除=进回收站,不再按 stage 分流(59 的 inbox 硬删 UI 就此退役——tombstone
      // 在同步语义里是全网抹掉、不可复活,不该是删除键的默认归宿)。软删可还原,故与
      // filed 先例一致零确认;真要销毁走回收站的「彻底删除」。
      list.push({ label: t("inbox.actDelete"), key: IDEA_CARD_KEYS.delete, run: doArchive, danger: true });
      return list;
    }
    // A card mid inline-edit / mid-confirm owns the keyboard (its own Enter/Esc), so
    // global shortcuts stand down then.
    const handle = hk.register(
      note,
      actionsFor,
      () =>
        note.classList.contains("editing") ||
        note.classList.contains("confirming") ||
        note.classList.contains("commenting"),
      { id: item.id }, // 重画后按它把选中 / 焦点接回同一张(W5 A3 / A4)
    );

    // 双击卡片 = 默认操作「编辑」(和单键 E 同一入口)。回收站卡片冻结、不编辑;双击在
    // ⋯ 菜单 / 按钮 / 输入框上时不劫持(让它们自己的点击生效)。
    if (mode === "ideas") {
      note.addEventListener("dblclick", (e) => {
        if (note.classList.contains("editing") || note.classList.contains("confirming")) return;
        if ((e.target as HTMLElement).closest("a, button, input, textarea, .hk-menu-wrap, .img-thumb")) return;
        void openEdit();
      });

      // 拖拽打标签(用户面 92 第三半)。卡片是拖源(card→pill),但**正文照旧可以划选**:
      // 随记是拿来读的,别为一个手势把「抄一段」这条路堵死(看板卡是标题,那边没这一格)。
      // ⚠ 字与纸分家只能在按下那一刻做:Blink 只要祖先 draggable 就优先起拖,user-select 压不过
      // 它(本轮用 CDP 在真 WebView2 上量过:卡片算出 user-select:text,按住字照样起拖)。
      // ⇒ mousedown 看落点 —— 落在正文 / 留言区 / 任何可交互件上就把 draggable 临时关掉,这一按
      // 走选字 / 控件自己的路,松开即恢复;落在纸面(内边距、时间行、标签行)才是拖卡。
      // ⛔ 只认卡片自己的 dragstart(`e.target === note`):拖正文里的图 / 「图N」链接,浏览器
      // 起的是它自己那种拖,事件落在子元素上再冒上来,不是拖卡。
      const NOT_A_HANDLE = ".note-text, .cm-host, a, button, input, textarea";
      note.draggable = true;
      note.addEventListener("mousedown", (e) => {
        if (!(e.target as HTMLElement).closest(NOT_A_HANDLE)) return;
        note.draggable = false;
        document.addEventListener("mouseup", () => (note.draggable = true), { once: true });
      });
      note.addEventListener("dragstart", (e) => {
        if (e.target !== note) return;
        dragging = { id: item.id, has: new Set(topics.map((t) => t.id)), onErr: (e: unknown) => showOpErr(errText(e)) };
        note.classList.add("dragging");
        if (e.dataTransfer) {
          e.dataTransfer.setData("text/plain", item.id);
          e.dataTransfer.effectAllowed = "copy"; // 落下去是「加一枚标签」,不是挪走这条
        }
      });
      note.addEventListener("dragend", () => {
        dragging = null;
        note.classList.remove("dragging");
        clearTagHovers();
        // 拖走一段选中的字(浏览器自己那种拖)不发 mouseup,只有 dragend 冒上来 —— 在这儿也恢复,
        // 免得下一次按住纸面那一拍还顶着上一按关掉的 draggable。
        note.draggable = true;
      });
      // 标签 pill 拖到本卡 = 给本卡打这个标签(pill→card)。只认 draggingTopic;已挂该标签
      // 则不作落点(无高亮、不落库)。
      onDragTarget(note, (e) => {
        if (draggingTopic === null || topics.some((t) => t.id === draggingTopic)) return;
        e.preventDefault();
        clearTagHovers();
        note.classList.add("tag-drop-hover");
      });
      note.addEventListener("drop", (e) => {
        if (draggingTopic === null) return;
        e.preventDefault();
        const topicId = draggingTopic;
        draggingTopic = null;
        clearTagHovers();
        void dropTagOnNote(item.id, topicId, new Set(topics.map((t) => t.id)), (e: unknown) => showOpErr(errText(e)));
      });
    }

    showView();
    // 重渲前展开着的就是这张:登记重挂(消费一次即清,同 pulseId / locateId 的形)。
    // ⛔ 别在这里直接展开——此刻 note 还没进文档,focus 与 scrollIntoView 都会落空。
    if (mode === "ideas" && restoreComment !== null && restoreComment.itemId === item.id) {
      const r = restoreComment;
      restoreComment = null;
      restoreCommentRun = () => toggleComments(r);
    }
    return note;
  }

  // 回收站里的「已删配图」一节(用户面 149):行动作走本视图的单键控制器,键与条目行同概念
  // 同键(还原 R / 彻底删除 D);确认态交本 mount 的 confirmOff 统一收。
  function trashImagesSection(groups: RemovedGroup[]): HTMLElement {
    const err = el("p", { className: "form-err", hidden: true });
    const section = removedImagesSection(groups, {
      hk,
      keys: { restore: IDEA_TRASH_KEYS.restore, deleteForever: IDEA_TRASH_KEYS.deleteForever },
      claimConfirm: (off) => {
        if (off === null) confirmOff = null;
        else {
          disarmConfirm();
          confirmOff = off;
        }
      },
      onChanged: () => void refresh(),
      onError: (msg) => {
        err.textContent = msg;
        err.hidden = false;
      },
      buttons: { yes: "do danger", no: "no" },
    });
    section.append(err);
    return section;
  }

  // The 回收站 toolbar: a quiet note + 清空回收站. W3 159 / A9 + A19(WD-10 / WD-23):清空的确认走两个
  // 回收站共用的 trash-purge(原钮置灰、工具条下另起一块、执行钮全宽)—— 此前这里原钮就地换成红实心
  // 「彻底删除全部…」,左半截正盖在原钮上,双击的第二下能直接清空。
  // 返回工具条 + 那块确认区(紧跟其后,平时不占位)。张数按下那一刻现读(还原 / 彻底删一条只让卡离场,
  // 不整页重画):条目 = 顶栏计数里减去已删配图那几张(配图一动就整页 refresh,那个数画的时候就是准的)。
  function trashBar(imgs: number): HTMLElement[] {
    const err = el("p", { className: "form-err", hidden: true });
    const { button, panel } = trashPurgeControl({
      which: "notes",
      count: () => ({ items: counts.archived - imgs, images: imgs }),
      claimConfirm: (off) => {
        if (off === null) confirmOff = null;
        else {
          disarmConfirm();
          confirmOff = off;
        }
      },
      onYes: () => {
        err.hidden = true;
        void (async () => {
          try {
            await invoke("purge_archived");
          } catch (e) {
            // 失败就地写在工具条上,不再整版换错误页(ui-audit P0 #6)。
            putErr(err, errText(e));
            err.hidden = false;
            return;
          }
          toastAction(t("trash.emptied")); // A7:做完说一声
          void refresh();
        })();
      },
    });
    return [
      el("div", { className: "trash-bar" }, [el("span", { className: "trash-note", textContent: t("inbox.trashNote") }), err, button]),
      panel,
    ];
  }

  // Fetch both lists (small, single-user), sync the tab counts, render active.
  // `refocus` is set only by the window-refocus reload (alt-tab back): that path
  // skips the DOM rebuild when nothing changed, so refreshing doesn't flicker. Every
  // other caller (mutations, tab switch, first load) renders unconditionally — image
  // attach/detach refreshes via strip.reload() and isn't in list_ideas, so an explicit
  // refresh() must always repaint to relink body 图N chips.
  async function refresh(refocus = false): Promise<void> {
    if (unmounted) return; // 死 mount 不再发起任何刷新(codex M1:防抢食模块级 pendingFocus)
    const seq = ++refreshSeq;
    // 173:回收站的整张表只在**回收站页**才拉(同 board W3);随记页顶栏那个数走计数命令 `trash_counts`。
    // 要落回收站的跳转(pendingFocus.tab)在取数**之后**才改 `active` ⇒ 这里先按它判,别取了随记页的数再画回收站。
    const pf = pendingFocus;
    const wantTrash = pf && pf.space === mountSpace ? pf.tab === "archived" : active === "archived";
    try {
      const [ideas, trash, stats, topics, , cmCounts, freshBoards, trashCounts] = await Promise.all([
        invoke<IdeaItem[]>("list_ideas"),
        // 回收站页:进了回收站的随记 + 回收站里的已删配图(用户面 149:宿主 stage 属灵感的那些归这一页)。
        wantTrash ? Promise.all([invoke<IdeaItem[]>("list_archived"), listRemovedImages("ideas")]) : null,
        // 本地周一 00:00 换成 UTC RFC3339 给后端(后端从不算本地时间,同 due_on 的哲学)。
        invoke<IdeaStats>("idea_stats", { weekStart: startOfWeek().toISOString() }),
        // 筛选 pills 要认识全部标签(死标签回落判断 + 正被筛的零计数标签的标题)。
        invoke<TopicItem[]>("list_topics"),
        // 设备名册(0033 署名):与列表**并发**取,不给渲染加一跳延迟。
        loadIdentity(mountSpace),
        // 留言计数(0035 徽章):同样并发。它是**聚合计数**这一个真相源,列表另走
        // 分页(§4.14.2 第 4 条)——别为了对齐把留言正文整批拉过来。
        loadCommentCounts(mountSpace),
        // 0043:「放进看板 ▸」的候选(同样并发,不加一跳)。
        loadBoards(),
        // 随记页顶栏「回收站 N」(173):不在回收站页时才要;与列表是独立的读,⛔ 别要求并发写下严格相等。
        wantTrash ? null : loadTrashCounts(),
      ]);
      if (seq !== refreshSeq) return; // 有更晚的 refresh 已在途:旧响应不落 DOM(乱序覆盖/计数错位)
      boards = freshBoards;
      const [archived, removed] = trash ?? [[], []];

      // 跨视图跳转(P1 #8):seq 守卫之后取走(同 board),陈旧的 refresh 不碰它;
      // 空间对不上=弃(codex 二审 M)。
      let focus = pendingFocus;
      pendingFocus = null;
      if (focus && focus.space !== mountSpace) focus = null;
      // 173:取数途中又来了一发跳转、要落的页与这一发取的不是同一页 ⇒ 把跳转放回去、按它重取(同 board「取数途中换了页」)。
      if ((focus ? focus.tab === "archived" : active === "archived") !== wantTrash) {
        pendingFocus = focus;
        void refresh();
        return;
      }
      if (focus) {
        active = focus.tab;
        if (focus.tab === "ideas") {
          // 清筛选让目标必然可见(跳转即揭示,同 board focusOnBoard)。
          filter.kind = "all";
          filter.topics = [];
          filter.text = "";
          filterInput.value = "";
          timeFilter = "all"; // 时间轴同理清掉(461)
        }
        const pool = focus.tab === "ideas" ? ideas : archived;
        if (pool.some((i) => i.id === focus.id)) locateId = focus.id;
        restorePending = false; // 跳转的滚动定位赢过「回到上次读的位置」
      }

      // 死标签回落(删除/合并后别让筛选条指着空气)——纯状态修正,先于指纹(共享件)。
      reconcileTopicFilter(filter, topics);
      reconcileKindFilter(filter, topics); // 死类型回落 + 切类型后标签轴归一(纯状态,先于指纹)
      const q = filter.text.trim().toLowerCase();

      // Fingerprint everything that affects the DOM; an idle refocus whose fingerprint
      // matches bails before touching the list (no flicker), and a half-typed compose /
      // open inline editor survives. `todayKey` is folded in so the day-grouped 时间轴
      // relabels 今天→昨天 if the app sits open across midnight.
      const todayKey = new Date().toDateString();
      // 留言计数进指纹:别的设备写了一条留言,列表数据一个字节都没变,只有徽章要
      // 变数字——不进指纹的话 refocus 刷新会在这一格短路掉。
      const sig = JSON.stringify([
        active,
        filter.kind,
        filter.topics,
        timeFilter,
        q,
        todayKey,
        ideas,
        archived,
        removed,
        trashCounts,
        stats,
        topics,
        cmCounts,
        // 设备名册(317):别台设备改别名时列表数据不动,只有署名 chip 与留言层的
        // 作者要变——同 cmCounts 那一格,不进指纹就会被 refocus 短路掉。
        identitySig(mountSpace),
      ]);
      // `=== true`, not truthy: guards against a future caller wiring `refresh` as a
      // bare event handler, where a MouseEvent would otherwise count as a refocus.
      if (refocus === true && sig === lastSig) return;
      // 716:编辑中不重画 —— 回窗 / 远端落地(refocus)那一发整轮延后,leaveEdit 时补刷。
      // ⚠ 放在 lastSig 之前:延后的那发没画,指纹不能记成「画过了」。
      if (refocus === true && closeActiveEdit) {
        refreshDeferred = true;
        return;
      }
      lastSig = sig;

      // 记灵感 Enter 后 refresh 会连 compose bar 一起重建,焦点随旧输入框被换掉——
      // 连记第二条就得再按 N。重建前焦点在输入框的,渲染完还给新输入框(看板 compose
      // 常驻不重建、提交后 focus() 留焦点;这里补齐同款「连续录入」手感)。
      // 半打的正文同理:过滤框每敲一字都 refresh(重建 compose),不带走草稿就等于
      // 「敲过滤词毁正文」——重建前存下 value/光标,渲染完灌回新输入框(暂存图片由
      // composeCtl.imgs.root 搬家存活,这条是文字的对称面)。save 成功已先清空旧框,存到的
      // 是空串,不会把已保存的正文再灌回去。
      const oldCompose = view.querySelector<HTMLTextAreaElement>(".compose-input");
      const hadComposeFocus = oldCompose !== null && document.activeElement === oldCompose;
      // 161 / W4 A46(WP-14 / 互配新撞-5):整列要换掉了 —— 先记下人正看着的那张卡离列表上沿多远,画完把它放回原处
      // (另一台记了一条、插在视口上方时,视口里的卡此前整体下挪一张)。跳转定位 / 回到上次读的位置那两发不记(它们自己定位)。
      const anchor = active === "ideas" && !restorePending && !focus ? scrollAnchor() : null;
      const composeDraft = oldCompose?.value ?? "";
      const composeCursor = oldCompose?.selectionStart ?? 0;

      // Cards are about to be replaced — drop any stale active/menu state first, and tear
      // down an open editor's document-level key listener (it would leak otherwise). After
      // the refocus short-circuit, so an idle refocus that keeps an open editor is untouched.
      hk.reset();
      // 留言:就地展开的那一层长在马上要被换掉的卡片里,先把「哪条 / 草稿 / 已读水位 /
      // 焦点」抠出来(⛔ 必须在 refreshOpenComments 之前——它会把这一层收掉),渲染完由
      // restoreCommentRun 重挂。宿主不在新一发里(删了 / 转了待办 / 移走了)就自然不重挂。
      const cmSaved = inlineCommentState(mountSpace);
      const aliveIds = [...ideas, ...archived].map((i) => i.id);
      restoreComment = cmSaved !== null && aliveIds.includes(cmSaved.itemId) ? cmSaved : null;
      // 浮层那一形(看板)仍走原路:宿主还在就顺手把第一页重拉一遍(别的设备写的话自己
      // 冒出来),宿主已经离开这个视图就关掉——别让人对着不在了的条目写话。
      refreshOpenComments(mountSpace, aliveIds);
      disarmConfirm(); // 卡片将被整批替换:在场确认的文档级监听一并收走(codex M3)
      if (closeActiveEdit) closeActiveEdit();
      lazy.reset(list);
      counts.ideas = ideas.length;
      // 顶栏计数报回收站里「有几样东西」:条目 + 已删配图(只剩几张图时钮上不能写 0)。
      // 173:回收站页按页上的列表数(与 trashBar 的拆分同源);随记页走计数命令。
      counts.archived = trashCounts ? trashCounts.ideas + trashCounts.idea_images : archived.length + removedImageCount(removed);
      // 165 / W5 A42(WD-31):「本周记了 N 条」只数随记本身 —— 此刻在随记里、本周记下的那几条(与页上的卡对得上)。
      // 此前用 core 的 captured_week(本周生而为随记的全部,含后来展开成长文 / 转成待办的):只新建一篇长文,
      // 回随记页数字从 3 变 4、页上仍是 3 张。⛔ 不动 core 那条统计(比例的分子分母照旧是「转过待办」的史实)。
      const weekFrom = startOfWeek().getTime();
      const notedWeek = ideas.filter((i) => new Date(i.created_at).getTime() >= weekFrom).length;
      const cardedWeek = stats.converted_week;
      statsBlank = notedWeek === 0 && cardedWeek === 0 && stats.born_inbox === 0;
      // 「转待办」平时零可见控件(⋯ 悬停才浮现),而看板空态只说「去随记里转」没说怎么点。
      // ⇒ **还没有人转过**的时候让 ⋯ 常驻,转过第一条就回悬停(样式在 hotkey-menu.css)。
      // 判据用 converted 而不是「库里有没有任务」:直接建的任务不算进 born_inbox 那个
      // 分母(repo::idea_stats 只数 born_stage='inbox'),而这里要教的正是「随记能变待办」
      // 这个动作 —— 一条都没转过的人,哪怕已经自己建了一堆任务,也仍然没见过它。
      // born_inbox > 0 这一半是**老库的护栏**:0018 之前的条目 born_stage 未知、恒不进
      // 分母 ⇒ 那种库上 converted 恒为 0,少了这一半 ⋯ 会永久常驻。⛔ 别去掉。
      const teaching = stats.born_inbox > 0 && stats.converted === 0;
      view.classList.toggle("hk-teach", teaching);
      updateTabs();
      // 头部一行淡字统计(和标签计数同性质的纯信息):本周记了几条;本周记的里有已转成卡片的,后面再报一句
      // 「另有 M 条已转成卡片」(904 I,用户拍板;M = core 的 converted_week,本周口径)。全是 0 时整行不显(statsBlank)。
      // ⚠ 用「另有」不用「其中」:N 是此刻还在随记页上的(A42,见上),转走的那 M 条不在 N 里。M = 0 时只说前半句。
      // ⛔ 别拿全库累计的 converted 挂在「本周」后面(898:会读成本周的数);⛔ 不出比例(百分比读着像考核)。
      statsEl.textContent =
        cardedWeek > 0 ? t("inbox.weekStatsConverted", { n: notedWeek, m: cardedWeek }) : t("inbox.weekStatsNoRatio", { n: notedWeek });
      // 这一发真的画成卡片的那批(空态 / 筛空时就是空)。⚠ 必须在 row() 全部调用完之后
      // 才写回 renderedIds —— row() 读的是**上一发**那份,提前写等于把 fresh 判据抹平。
      let painted: string[] = [];
      let scrollTo: number | null = null; // 筛选加了 / 清了:这一发该停在哪儿
      if (active === "ideas") {
        // 筛选行:有想法才出现(同看板);pills 计数从全量想法派生(不随文本过滤
        // 收缩,三维正交——口径在共享件 filter-bar.ts,与看板同源)。时间轴(461)
        // 是独立第四维,在类型轴之下、标签轴之上圈定,类型/标签 pill 与 applyFilter
        // 都吃已按时间收窄的集合(同 board.ts 的先后关系)。
        // W4 A25(WD-27):此前「有随记才出现」—— 记下第一条那一刻这一行冒出来,把记一笔框整体往下推
        // 52px,正要接着打第二条的眼睛和鼠标对不上了。⇒ 没有随记时也占着位置、只是看不见(`.reserve`
        // = visibility:hidden,点不到也 Tab 不到),第一条进来时原地显出来,框不动。
        filterRow.hidden = false;
        filterRow.classList.toggle("reserve", ideas.length === 0);
        // 165 / W5 A21:库里有标签就让标签那一行恒占着(filter-bar.css .keep-tags),挂上 / 摘掉 / 转走那张时框不再上下跳。
        filterRow.classList.toggle("keep-tags", topics.length > 0);
        // 157 G4 / P11:从「没筛」进「筛着」那一刻记下读到哪儿,筛选全清掉时滚回去(此前回到顶部,WD-21)。
        const nowFiltered = filterActive(filter) || timeFilter !== "all";
        if (nowFiltered && !wasFiltered) unfilteredScroll = list.scrollTop;
        heights = nowFiltered ? memo.heights.some : memo.heights.all;
        const filterKey = filterKeyOf();
        const filterChanged = filterKey !== lastFilterKey;
        lastFilterKey = filterKey;
        const timeNarrowed = applyTimeFilter(ideas, timeFilter, (i) => i.created_at);
        if (ideas.length > 0) {
          renderTimePills(timeBar, ideas, (i) => i.created_at, timeFilter, (b) => {
            timeFilter = b;
            void refresh();
          }, "time");
          // 类型轴在标签 pills 之上(路线 A 钻取器);renderKindPills 无 kind 时清空、CSS
          // :empty 隐整行。标签 pills 随 kind 收到该类型内(见 filter-bar.ts)。
          renderKindPills(kindBar, timeNarrowed, topics, filter, () => void refresh());
          renderFilterPills(filterBar, timeNarrowed, topics, filter, () => void refresh());
          wireTagPills(); // pills 每轮重建,拖拽接线跟着重挂(同看板)
        } else {
          // 占位那一行要和第一条进来之后同高:时间轴照常画(全是 0,看不见),类型 / 标签两轴清空
          // (有随记之前它们本来就不出现)。
          renderTimePills(timeBar, ideas, (i) => i.created_at, timeFilter, () => {}, "time");
          kindBar.replaceChildren();
          filterBar.replaceChildren();
        }
        const shown = applyFilter(timeNarrowed, filter, (i) => i.content, topics);
        paintFilterCount(filterCount, nowFiltered ? shown.length : null); // Q8(WD-20):筛着写「筛出 N 条」
        // 复制随记:把当前显示的这批复制成 Markdown(尊重四维筛选,同「复制看板」);筛空 / 没有
        // 随记时不出这枚钮 —— 显示条件 = 有东西可复制。
        copySlot.replaceChildren(...(shown.length > 0 ? [copyButton(ideasMarkdown(shown), "hbtn", t("inbox.copyIdeas"))] : []));
        // The compose bar always sits at the top of 想法, empty or not.
        const bar = composeBar();
        if (ideas.length === 0) {
          list.replaceChildren(bar, emptyIdeasNode());
        } else if (shown.length === 0) {
          // 筛空 ≠ 没有灵感:提示当前筛选,别让用户以为灵感全没了(同看板)。四维各一句,
          // **按「哪一维最具体」排**:词 → 标签 → 类型 → 时间。⚠ 排到最后那一档不必再判
          // `timeFilter !== "all"`:走到这儿意味着四维里至少一维在筛(见上面的 shown/ideas
          // 判据),而前三维都已排除 ⇒ 只可能是时间。
          //
          // ⛔ **别把类型那一档去掉**(652,用户报的):`selectedTopicLabels` 只认标签维,
          // 光筛类型时它给的是空数组 ⇒ 落到标签那句就是「「」下没有随记」。461 只给时间那一维
          // 补了出口(判据写成 `kind === "all" && topics.length === 0 && time !== "all"`),
          // 类型这一维照旧漏在标签那句里。⭐ 手机端一直是对的,四档全的那份在
          // `android/src/main.ts::filteredEmptyHtml`。
          const qRaw = filter.text.trim();
          const label = selectedTopicLabels(filter, topics).join("、");
          // 157 G3(WD-19):标题之外还开着的维,补在提示前面点名。
          const hint = (said: "text" | "topics" | "kind", h: string): string => {
            const note = otherLayersNote(filter, topics, timeFilter, said, "time");
            return note ? `${note}${h}` : h;
          };
          list.replaceChildren(
            bar,
            qRaw !== ""
              ? centerNode(t("inbox.filterNoMatch", { q: qRaw }), hint("text", t("inbox.filterNoMatchHint")))
              : filter.topics.length > 0
                ? centerNode(t("inbox.filterEmptyTag", { tag: label }), hint("topics", t("inbox.filterEmptyTagHint")))
                : filter.kind !== "all"
                  ? centerNode(t("inbox.filterEmptyKind", { kind: filter.kind }), hint("kind", t("inbox.filterEmptyKindHint")))
                  : centerNode(t("inbox.filterEmptyTime"), t("inbox.filterEmptyTimeHint")),
          );
        } else {
          // 按天分组成时间轴:同一天的灵感归到一个日期标头下(后端已按时间倒序;
          // 渲染的是过滤后的列表,筛空的天自然消失)。
          const tl = el("div", { className: "timeline" });
          let key = "";
          let group: HTMLElement | null = null;
          shown.forEach((i, n) => {
            const k = dayKey(i.created_at);
            if (k !== key) {
              key = k;
              group = el("section", { className: "tl-group" }, [
                el("div", { className: "tl-date", textContent: dayLabel(i.created_at) }),
              ]);
              tl.append(group);
            }
            group!.append(slot(i, "ideas", n));
          });
          // 898 G2:教学期在列表下方说一句 ⋯ 里有什么(⋯ 常驻着,但没人知道点开是什么)。条件就是上面 `.hk-teach` 那一个,
          // ⛔ 不另记状态:转过第一条,下一发 refresh 这行自己没了。只在画出卡片的这一支里出(空态 / 筛空 / 回收站都不出)。
          list.replaceChildren(bar, tl, ...(teaching ? [el("p", { className: "teach-hint", textContent: t("inbox.teachHint") })] : []));
          if (wasFiltered && !nowFiltered) scrollTo = unfilteredScroll;
          else if (nowFiltered && filterChanged) scrollTo = 0; // A5:筛出来那一串从最新那条看起
          painted = shown.map((i) => i.id);
        }
        wasFiltered = nowFiltered;
      } else {
        filterRow.hidden = true; // 回收站不筛(同看板的回收站/归档视图)
        heights = memo.heights.all;
        paintFilterCount(filterCount, null);
        copySlot.replaceChildren(); // 回收站不复制(同看板的回收站 / 归档视图没有「复制看板」)
        if (archived.length === 0 && removed.length === 0) renderEmpty("archived");
        else {
          const imgs = removed.length === 0 ? [] : [trashImagesSection(removed)];
          list.replaceChildren(
            ...trashBar(removedImageCount(removed)),
            ...archived.map((a, n) => slot(a, "archived", n)),
            ...imgs,
          );
          painted = archived.map((a) => a.id);
        }
      }
      // 回收站 tab 没有输入框:草稿过桥进模块态,切回想法 tab 由 composeBar 灌回
      // (P1 #9d;原先 querySelector 落空即静默丢稿)。
      const newCompose = view.querySelector<HTMLTextAreaElement>(".compose-input");
      if (newCompose !== null && composeDraft !== "") {
        newCompose.value = composeDraft;
        autoGrow(newCompose);
        newCompose.setSelectionRange(composeCursor, composeCursor);
      } else if (newCompose !== null && newCompose.value !== "") {
        autoGrow(newCompose); // 模块态草稿在 composeBar() 已灌回:补一记自适应高度
      } else if (newCompose === null && composeDraft !== "") {
        composeCtl.stashDraft(composeDraft, mountSpace);
      }
      // A46(互配新撞-5)的根:此前这里是裸 `focus()` —— 浏览器会把拿到焦点的框滚进视口,而记一笔框在列表最上面 ⇒ 光标
      // 留在框里(电脑上记完一条后默认就是这样)、人往下翻着看旧随记时,另一台记一条(sync-changed → refresh 整列重建)
      // 整页就跳回顶。还焦点只是还,⛔ 不滚。
      if (hadComposeFocus) newCompose?.focus({ preventScroll: true });
      else if (composeFocusWanted && newCompose) newCompose.focus({ preventScroll: true });
      if (newCompose) composeFocusWanted = false;
      // 滚动位一处定(记一笔框这时已按草稿长好),从上到下谁先成立归谁。
      const restoring = restorePending;
      restorePending = false;
      filterFold.now();
      lazy.settle(list, () => {
        // 跳转定位:滚到高亮卡(row() 渲染时已消费 locateId 加上 .just-located)。
        if (focus) list.querySelector<HTMLElement>(".just-located")?.scrollIntoView({ block: "center" });
        // First render after a (re)mount: drop back to where the user was reading before
        // they switched away. scrollTop clamps itself if the list is now shorter.
        else if (restoring) list.scrollTop = active === "ideas" ? savedScroll : 0;
        else if (scrollTo !== null) list.scrollTop = scrollTo;
        else if (anchor) keepAnchor(anchor); // A46:人正看着的那张卡留在原处
      });
      renderedIds = new Set(painted);
      // 卡片已进文档:把就地展开的留言重挂回去(草稿、已读水位、焦点都在 restoreComment
      // 里)。放在 compose 还焦之后——两者互斥,谁真的握着焦点谁拿回去。
      const runRestore = restoreCommentRun;
      restoreCommentRun = null;
      restoreComment = null; // 那条卡被筛掉了(row 没渲染到它)也就此作废,不留隔轮的残值
      runRestore?.();
    } catch (err) {
      if (seq !== refreshSeq) return; // 旧请求晚失败:新请求已成功渲染,别用旧错误盖掉(codex 三审 H2)
      lastSig = ""; // error path painted — let the next refresh re-render even if data matches
      // 这一发没渲染成卡片:两格重挂登记就地作废,别让下一发拿着指向旧 DOM 的闭包去展开。
      restoreComment = null;
      restoreCommentRun = null;
      renderedIds = new Set(); // 列表被错误页换掉了:下一发那批确实是「重新入场」,该播动画
      disarmConfirm(); // 换错误页也是整批替换:在场确认的文档级监听一并收走(codex 二审 M)
      renderError(errText(err));
    }
  }

  /** A46:人正看着哪一张(列表里第一张下沿还在上沿之下的卡)、离列表上沿多远。记一笔框还露在眼前 = 人在顶上,不记 ——
   *  那时新来的(自己刚记的、别处来的)就该从上面顶进来、被看见。 */
  function scrollAnchor(): { id: string; top: number } | null {
    if (list.scrollTop <= 0) return null;
    const lt = list.getBoundingClientRect().top;
    const bar = list.querySelector<HTMLElement>(".compose");
    if (bar && bar.getBoundingClientRect().bottom > lt) return null;
    for (const n of list.querySelectorAll<HTMLElement>(".note[data-id]")) {
      const r = n.getBoundingClientRect();
      if (r.bottom > lt) return { id: n.dataset.id as string, top: r.top - lt };
    }
    return null;
  }

  /** A46:把那张卡放回原来离上沿的距离(它被删了 / 筛掉了就不动)。 */
  function keepAnchor(a: { id: string; top: number }): void {
    const n = list.querySelector<HTMLElement>(`.note[data-id="${CSS.escape(a.id)}"]`);
    if (!n) return;
    const delta = n.getBoundingClientRect().top - list.getBoundingClientRect().top - a.top;
    if (delta !== 0) list.scrollTop += delta;
  }

  function switchTo(mode: Tab): void {
    if (active === mode) return;
    clearSearchBack(); // 168:落点页里自己换到回收站 = 走开了,「Esc 回搜索」作废(同 board 那两只开关)
    // A6(WD-04):离开时间轴前记下读到哪儿(首发还没画完就切走的,沿用 mount 时那份);回收站从顶上看。
    if (active === "ideas" && !restorePending) savedScroll = list.scrollTop;
    active = mode;
    restorePending = true;
    void refresh();
  }

  // 文本过滤:输入即筛,走 refresh() 单一渲染路径(行为在共享件 filter-bar.ts)。
  wireFilterInput(filterInput, filter, () => void refresh());

  trashToggle.addEventListener("click", () => switchTo(active === "archived" ? "ideas" : "archived"));
  backBtn.addEventListener("click", () => switchTo("ideas"));

  // 视图级全局单键:N 跳到顶部「记下灵感」输入框(全屏时省得把鼠标移上去)。
  // 输入框只在「想法」tab 才有,没有时静默无操作。
  const teardownViewKeys = registerViewKeys([
    { key: IDEA_VIEW_KEYS.compose, run: () => view.querySelector<HTMLTextAreaElement>(".compose-input")?.focus() },
  ]);

  composeCtl.setLiveReload(() => void refresh()); // 本 mount 即当前活灵感视图(codex 四审 M)
  void refresh();

  return {
    // 157 G4 / P8:已在随记页再点侧栏「随记」= 回顶;在回收站里 = 回随记(同「← 随记」那枚钮)。
    reselect() {
      if (active === "archived") switchTo("ideas");
      else list.scrollTo({ top: 0, behavior: blanksAbove(list) ? "auto" : GLIDE });
      return true;
    },
    unmount() {
      document.removeEventListener("zhujian:space-names", refreshSpaces);
      // Remember where the user was reading so the next mount can restore it —— 只记时间轴的(A6:
      // 在回收站里离开,时间轴的那份在进回收站时已经记下了)。
      if (active === "ideas" && !restorePending) savedScroll = list.scrollTop;
      // Q6:这个空间的那份写回(filter 是同一对象,已经在里面)。
      memo.time = timeFilter;
      memo.scroll = savedScroll;
      memo.wasFiltered = wasFiltered;
      memo.unfilteredScroll = unfilteredScroll;
      lazy.reset(list);
      composeCtl.setLiveReload(null); // navigate 恒先 unmount 再 mount:新 mount 会立即接管
      refreshDeferred = false; // 压住的刷新随 mount 一起作废(下面 teardown 会经过 leaveEdit)
      dismissUndo(); // 撤销钮指着这棵 mount 的条目:切视图 / 切空间就收(716)
      // (P1 #9a)编辑态:只拆监听不 commit(理由见 teardownActiveEdit 声明处)。
      if (teardownActiveEdit) teardownActiveEdit();
      disarmConfirm(); // 在场确认的文档级监听不跨 mount 存活(codex M3)
      // (P1 #9d)compose 草稿过桥进模块态;暂存图由模块级 composeCtl.imgs 自然存活
      // (此前这里 clear 掉=切个视图就丢图丢字)。回收站 tab 没有输入框:liveCompose
      // 可能不在,不在就不存(与看板常驻 compose 的无条件存是生命周期分歧)。
      const liveCompose = view.querySelector<HTMLTextAreaElement>(".compose-input");
      if (liveCompose !== null) {
        composeCtl.stashDraft(liveCompose.value, mountSpace); // 空间标记取 mount 时捕获值(codex H1)
      }
      unmounted = true;
      refreshSeq++; // 作废本 mount 的在途 refresh:迟到响应不许消费新 mount 的 pendingFocus(codex M1)
      closeComments(); // 浮层 portal 在 body 上,不随视图根节点走:切视图/切空间必须自己收
      offHotkeys();
      offGone();
      filterFold.off();
      composeFocusWanted = false; // 「光标进记一笔框」只对这一棵 mount 说
      teardownViewKeys();
      hk.destroy(); // tear down the document keydown + any lingering menu listeners
      root.replaceChildren();
    },
    onFocus() {
      void refresh(true);
    },
  };
}
