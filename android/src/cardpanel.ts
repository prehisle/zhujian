// 卡片操作面板(120,codex 设计审+实现审两轮后的形):点时间轴卡片展开行内操作。
//
// ⭐ **706 瘦身**(用户 2026-09-19 当面报「这么多按钮体验太 low」):此前一张任务卡点开
// 就是 **17 个可点的东西**(七枚动作 + 五枚状态 + 日期框 + 四枚优先级),卡片正文两行、
// 操作区五行。病根不是「钮多」,是三件事挤在同一张表上:动词与值长得一模一样、没有频次
// 分层(天天点的「编辑」与一年一次的「历史」等重)、同一件事三条路(滑动 / 勾框 / 五枚状态)
// 而最难看的那条占了最大面积。⇒ 改成**两行**:
//   ① 动作行**四枚封顶** —— 任务:编辑 · 标签 · 留言 · 更多…;随记:编辑 · 标签 · 转待办 · 更多…
//   ② 值 chip 行(仅任务)—— 状态 / 截止 / 优先级 各一枚,**显示当前值**、点开才出候选,
//      选完自己回到 ①。
//   低频那几件(历史 · 移动 · 撤回为随记 · 归档 · 删除 · 随记的留言)收进「更多…」——706 起是卡片里的一面,
//   906 起是屏底那张菜单层(`moresheet.ts`;用户嫌那一堆药丸钮 + 单挂的「返回」难看,拍「屏底弹出的菜单列表」)。
//   删除排最后、危险色的字。数:随记 4 枚 / 任务 7 枚(改前 7 / 17)。
// ⛔ 别把三条 lane 摊回 actions 面 —— 那正是本轮要治的病。⛔ 也别往动作行里加第五枚:
//   四枚是**上限**不是巧合(它要在 360px 屏上排一行、且一眼数得完),新入口进「更多…」。
//
// ⭐ 编辑不在这儿画了(706 第二笔):正文编辑搬进屏底的**编辑层**(`editsheet.ts`),
// 本模块仍是它唯一的宿主 —— 草稿、session 判弃、写口 run() 一个字没挪。
//
// 契约(codex 120 设计审 H1/M7/M8 + 实现审 H1/M2/M3,勿回退):
// - **草稿在 state 不在 DOM**(实现审 H1):editDraft/tagDraft 随 input 事件实时入
//   state,一切重画(busy 禁用态/失败恢复/restore)都从 state 画回——后端失败
//   绝不丢她打了一半的字。
// - **草稿保护**:编辑态恒算脏、标签新建输入非空算脏——main.ts 的 refreshOnce 在
//   查询前与 DOM 写入前都查 `hasDirtyDraft()`,脏则整轮延后;切空间/切面同闸。
// - **判弃 = session 引用**(实现审 M2):异步操作捕获 `session = state` 对象引用,
//   回包检查 `state === session`(同卡关闭再打开是新对象,ABA 天然不成立)+ 空间
//   复核;busy 期间面板一切导航(开合/换卡)在事件入口整体拒。
// - **写与读解耦**(实现审 M3):run() 只包业务写——写成功即安排时间轴 refresh
//   (只要空间没换,与面板 session 是否还在无关);标签列表重读单独跑,失败只
//   提示「标签列表刷新失败」,绝不把已提交的写谎报成失败。
// - **两拍确认**:删除/撤回/入册,第一拍弹底部固定确认条(ui-audit P0 #4:原位换
//   话术会变宽换行+3s 复原,第二拍可能落到毗邻的单拍控件),第二拍在固定条上执行,
//   onYes 复核 session 未变;in-flight 期间整面禁点(防双击重复写)。
// - **外壳投影只有一个同步点**(706):`body.panel-open`(悬浮 ＋ 让位)与编辑层的开合,
//   一律由 `setState` / `setMode` 末尾那记 `syncShell()` 推出去 —— ⛔ 别在别处零散地
//   `state = …` 或 `session.mode = …`,漏一处的样子是「＋ 钮赖着不走」或「编辑层关不掉」。
import {
  addItemImage,
  deleteItemImage,
  archiveNote,
  archiveTask,
  addTaskTopic,
  addTaskTopicByTitle,
  distinctSpaceLabels,
  editNote,
  fileNoteToTopic,
  getCurrentSpace,
  itemDeepLink,
  listTopics,
  moveItemToSpace,
  movePartialClear,
  movePartialMark,
  movePartialNote,
  moveTaskToBoard,
  promoteBackTo,
  promoteNoteToTask,
  removeNoteTopic,
  removeTaskTopic,
  renameTask,
  restoreNote,
  restoreTask,
  revertTaskToInbox,
  setDoc,
  sealTask,
  setTaskDue,
  setTaskPriority,
  unsealTask,
  updateTaskStatus,
  completeTask,
  listRevisions,
  revisionTexts,
  type ImageMeta,
  type RevisionCatalog,
  type SpaceInfo,
  type TaskStatus,
  type TimelineItem,
  type TopicItem,
} from "./api";
import { t } from "./i18n";
import { tagPaint } from "../../shared/tag-paint";
import { $, actionBar, confirmBar, diffPair, esc, fmtWhen, hideConfirmBar, showBar, showError, showUndone } from "./ui";
import { errDetail, errText, showErr } from "./err";
import { writeClipboard } from "./platform";
import {
  boardHasDone,
  boardName,
  boardOfStage,
  defaultBoard,
  isDoneStage,
  isHeldStage,
  isTaskStage,
  landableBoards,
  landingOfStage,
  liveBoards,
  liveColumnsOf,
  stageLabel,
  type Board,
} from "./columns";
import { moveReceipt, spotOf } from "./taskmove";
import { columnOf, columnView, scrollByFor } from "./boardscroll";
import { capturePhoto, PICK_MAX, pickImages } from "./images";
import { openViewer } from "./viewer";
import { toBase64 } from "../../shared/base64";
import { withMissingRefs } from "../../shared/markdown";
import { skewAsk } from "./skewask";
import { dropEmptyChecklistItems } from "./checklist-input";
import { closeEditSheet, openEditSheet, paintEditSheet, type EditHost } from "./editsheet";
import { closeDatePick, openDatePick } from "./datepick";
import { closeMoreSheet, openMoreSheet, repaintMoreSheet, type MoreItem } from "./moresheet";
import { renderDiff } from "../../shared/diff-dom";

// actions = 两行主面;status/due/prio = 值 chip 各自点开的那一排
// (选完自己回 actions);tags/move/history = 既有三张子面;edit = 屏底编辑层开着。
// board = 「挪到看板」(任务卡)/「放进看板」(随记卡)那一排(0043;哪一种由卡自己是不是任务定,不另存)。
// 906:低频动作(「更多…」)不再是卡片里的一面 —— 它是屏底那张菜单层(moresheet.ts),开着时 mode 仍是 actions。
type Mode = "actions" | "edit" | "tags" | "move" | "board" | "history" | "status" | "due" | "prio";

type PanelState = {
  space: string;
  id: string;
  mode: Mode;
  /** tags 面的全部标签(进入时现读;写后异步重读,失败不牵连业务写)。 */
  topics: TopicItem[];
  /** 编辑草稿(null=非编辑态)。真相在这,DOM 只是投影。 */
  editDraft: string | null;
  /** 编辑态里这条的配图(进 edit 面时 = item.images 的拷贝;加/删就地改)。编辑态整轴
   *  刷新被草稿闸延后 ⇒ 不能靠 refresh 让新图冒出来,这份是编辑期间缩略图条的真相源;
   *  收场退出编辑时那轮补刷会拿到库里真值。null = 非编辑态。 */
  editImages: ImageMeta[] | null;
  /** 编辑态里标了「保存时删」的图 id(用户面 148:点 × 只做标记,保存才真删,取消 = 一张不少)。
   *  null = 非编辑态。 */
  editDeletes: Set<string> | null;
  /** 标签新建输入草稿。 */
  tagDraft: string;
  /** listTopics 请求序号(三审 M3):enterTags/refreshTopics 共用,旧快照晚回不许
   *  覆盖新快照。 */
  topicsSeq: number;
  /** history 面的目录(进入时现读第一页、「更早的版本」往后接;null = 还没读)。只有元数据,
   *  ⛔ 不带正文(longform-plan §4:旧的全量取法 200 版 × 200 KiB 一次过 IPC)。只读,⛔ 没有任何写口。 */
  revisions: RevisionCatalog | null;
  /** 展开着的那一版:同一时刻至多一版,`text` null = 正在取。全文缓存就是这一份。 */
  /** 展开着的那一版:`text` = 那一版、`now` = 现在(157 G4 / P5 起画「这一版 → 现在」的比对)。 */
  revOpen: { id: number; text: string | null; now?: string } | null;
  /** 历史面读请求的代次(进历史面与取正文共用;翻页另按目录身份判弃):旧回包晚到 ⛔ 不许覆盖新状态。 */
  revSeq: number;
};

type Deps = {
  /** 时间轴最新一次渲染的条目快照(id → item);面板的真值来源。 */
  getItem: (id: string) => TimelineItem | undefined;
  /** 写成功后的整轴重拉(main.ts 的 refresh,single-flight)。 */
  refresh: () => Promise<void>;
  /** 草稿收场(保存成功/取消/被迫丢弃)后调:main.ts 借此补被延后的刷新。 */
  onDraftClosed: () => void;
  /** 切换编排进行中(main.ts 的 switching):面板不受理任何点击。 */
  isSwitching: () => boolean;
  /** 「记下」在飞(146 ▲▲M3):面板整体禁点——尤其不许进入 edit/tags 草稿态,
   *  否则保存后的 refresh 被草稿闸无限延后、新卡落不了 DOM。 */
  isCaptureSaving: () => boolean;
  /** 当前空间列表(spacesCache 影子):移动入口按数量决定是否出现、picker 列它。 */
  getSpaces: () => SpaceInfo[];
  /** 开留言层(main.ts openCommentsFor,与卡上 💬 徽章同一个入口)。**N=0 时这里是
   *  唯一入口**——徽章 N=0 不显示,没有它第一条留言就无从写起(§4.7 第 1 条)。 */
  openComments: (itemId: string) => void;
  /** 开长文面并落到这一篇(「展开成长文」回执上那枚「打开」)。 */
  openDoc: (itemId: string) => void;
  /** 定位到某张卡(必要时切面、清掉藏着它的筛选)—— main.ts 的 focusTimelineCard。 */
  focusCard: (itemId: string) => void;
  /** 挪到别的空间之后回执上那枚「去看看」(159 / W3 Q4):切到那个空间、落到新生的那一条(main.ts goSeeInSpace)。 */
  goSeeMoved: (spaceId: string, itemId: string) => void;
  /** 截止日的相对表达(「今天」/「逾期 3 天」/「8/27」)。706 值 chip 要它 —— 与**卡上那颗
   *  角标同一支笔**(main.ts 的 dueLabel),⛔ 别在这儿另写一份,更别把 ISO 原串摆上去:
   *  `2026-08-27` 在 360px 屏上一枚就吃掉半行,而它正是这一轮要治的「系统脸」。 */
  dueLabel: (due: string, done: boolean) => string;
};

// 状态 picker 的目标域 = **卡自己那块看板上能落卡的那几列**(B-f 第 1 段起从库里来;已删的列不在内 ——
// core 的 `is_live_task_column` 会拒,UI 不给一条注定被拒的路)。
// 0043:跨看板不走这一排(core `transition` 只许同看板),走「更多… → 挪到看板」;收容区里的卡这一排为空,
// 状态 chip 整枚不画(plan §3a:只能挪出去)。
const statuses = (stage: string): { key: TaskStatus; label: string }[] =>
  liveColumnsOf(stage).map((c) => ({ key: c.id, label: stageLabel(c.id)! }));

/** 「挪到看板」/「放进看板」的候选(0043,用户拍 ⑥ / ⑤):**放得进卡的**活看板,core 给的序。
 *  ⚠ 显示条件 = 接收条件(mbopt R1,同桌面 board.ts moveBoardTargets / inbox.ts intoTargets):落点 ⊥ 的看板不列,点了也是 core 响亮拒。
 *  任务卡在一块活看板的活列上时,它自己那块不算候选(core 拒「已经在这块看板上了」);收容区里的卡**全部**放得进的活看板
 *  都是出口,含它原来那块(core 允许:落那块的落点,codex 2b 一轮 H1)。随记卡全部放得进的活看板都是候选。 */
function boardTargets(item: TimelineItem): Board[] {
  const ok = landableBoards();
  if (!isTaskStage(item.stage) || isHeldStage(item.stage)) return ok;
  const own = boardOfStage(item.stage)?.id;
  return ok.filter((b) => b.id !== own);
}

/** 「更多…」里出不出看板那一枚(渐进式披露,同桌面:有 ≥ 2 块**放得进卡的**看板才有「看板」这回事)。
 *  任务卡:候选(别的放得进的看板)非空就出 —— 自己那块落点 ⊥ 时它也照样能挪出去。
 *  随记卡:放得进的 ≥ 2 块才出(只有一块时「转待办」就是它)。
 *  ⚠ 收容区里的卡例外 —— 它**只有**这一条出口,只剩一块看板也得给(落它的落点)。 */
const boardEntryShown = (item: TimelineItem): boolean => {
  const n = boardTargets(item).length;
  if (!isTaskStage(item.stage)) return n >= 2;
  return n >= 1;
};
// 506:排列改成高档在前(无 · 高 · 中 · 低;903 起词换回「高 / 中 / 低」,顺序不动)——
// 3→2→1 倒序列才读得顺,也与桌面 tasktime.ts::openPri 的 [3,2,1,清除] 同向。
// ⚠ key 仍是库里的 1/2/3(1=低),⛔ 别照 label 的顺序去改 key。「无」留在最前不动:
// 它是「未设」那一态、不是第四档,位置也是老用户的肌肉记忆。
const PRIORITIES: { key: 1 | 2 | 3 | null; label: string }[] = [
  { key: null, label: t("cardpanel.prioNone") },
  { key: 3, label: t("cardpanel.prioHigh") },
  { key: 2, label: t("cardpanel.prioMid") },
  { key: 1, label: t("cardpanel.prioLow") },
];

let deps: Deps;
let state: PanelState | null = null;
let busy = false; // 面板内写操作 in-flight:整面禁点(事件入口统一拒)
/** 「更多…」那张屏底菜单是替哪一个面板态开的(906;null = 没开)。它只属于「这张卡的主面」:换卡 / 进子面 / 收面 / 切空间都收。 */
let moreFor: PanelState | null = null;

/** 面板态的两处**外壳投影**的唯一同步点(706):
 *  ① `body.panel-open`(操作面开着)/ `body.panel-editing`(编辑层开着)—— 后者让悬浮 ＋ 让位(它是 fixed 的,
 *     706 那时压在卡里编辑的「保存」上,用户面报的)。165 / W5 Q15(用户拍 ★):只开着操作面时 ＋ **留在原位** —— 此前
 *     一并藏掉,照习惯点那个位置点开的是下面另一张卡的操作面、接着打的字打进空气;操作面那排钮由 `revealPanel` 摆在 ＋ 上沿之上;
 *  ② 编辑层 —— 只要面板不在 edit 态,层就该是收着的(换卡 / 进别的子面 / 收面 / 切空间同理)。
 *  ⛔ 别在别处零散地推这两样:漏一处的样子是「＋ 赖着不走」或「编辑层关不掉」。 */
function syncShell(): void {
  document.body.classList.toggle("panel-open", state !== null);
  document.body.classList.toggle("panel-editing", state !== null && state.mode === "edit");
  if (!state || state.mode !== "edit") closeEditSheet();
  if (!state || state.mode !== "due") closeDatePick(); // 月历层只属于「截止」那一排(904):换卡 / 回主面 / 收面 / 切空间都收
  // 「更多…」的屏底菜单同理(906):只属于开它的那张卡的主面。滚走收面 / 转屏 / 刷新清态都走 setState ⇒ 都到这里。
  if (moreFor !== null && (state !== moreFor || state.mode !== "actions")) {
    moreFor = null;
    closeMoreSheet();
  }
}

/** 换面板态(开 / 收 / 换卡)。⛔ 一切 `state = …` 都走这里。 */
function setState(next: PanelState | null): void {
  state = next;
  syncShell();
}

/** 换子面。⛔ 一切 `session.mode = …` 都走这里。 */
function setMode(session: PanelState, mode: Mode): void {
  session.mode = mode;
  syncShell();
}

export function hasDirtyDraft(): boolean {
  if (!state) return false;
  if (state.mode === "edit") return true; // 编辑态恒脏:光标/选区也经不起重画
  return state.tagDraft.trim() !== "";
}

/** 静默收面板(切空间清屏/条目消失时用)。若正有草稿被迫丢弃,响一声不撒谎。
 *  onDraftClosed **无条件**调(三审 M1):曾被草稿延后的刷新不许因「后来草稿又
 *  被删空」而永远没人补;main 侧回调本就幂等,空调无副作用。 */
export function forceClose(reason?: string) {
  const hadDraft = hasDirtyDraft();
  clearConfirm();
  setState(null); // 编辑层随之收掉(syncShell)
  document.querySelector("#timeline .panel")?.remove();
  if (hadDraft) showBar(reason ?? t("cardpanel.draftDropped"));
  deps.onDraftClosed();
}

/** 返回键把编辑层弹掉了(main.ts 的 popstate 已收 DOM):这边只收草稿态。
 *  ⛔ 不在这里再调 closeEditSheet 的 settle 那条路 —— 守门条目已经弹过了。 */
export function editDismissed(): void {
  if (state?.mode !== "edit") return;
  closeDraft();
}

/** 返回键收一层(157 G1①,W1 走查 WM-02):此前操作面 / 卡内标签选择器开着时按返回直接退出 app。
 *  子面(更多… / 标签 / 状态 / 历史 / 移动…)→ 回两行主面;主面 → 收面。返回 true = 这一下被吃掉了。
 *  ⚠ 操作面**不压守门条目**(同扫码层):它不是盖在别处之上的层,而是时间轴里的一段行内展开,
 *  收面的路有五六条(点空白 / 滚走 / 换卡 / 切空间 / 刷新清态)—— 每条都去平账,漏一处就把
 *  账本打穿。故只在 main.ts 的原生返回入口「无层可关」那一支问它。编辑层自有守门条目,轮不到这里。 */
export function backOut(): boolean {
  if (!state) return false;
  if (busy) return true; // 写在飞:面板一切导航都拒(同 onTimelineClick),但也别让这一下退出 app
  if (state.mode === "edit") return true; // 编辑层开着却走到这儿 = 账本异常;宁吞不退
  const card = currentCard();
  if (!card) {
    setState(null);
    clearConfirm();
    return false;
  }
  clearConfirm();
  if (state.mode === "actions") collapse(card);
  else closeDraft(); // 同子面上那枚「返回」
  return true;
}

/** 操作面正开着的那张卡(没开 = null):重画时它不许是占位的,不然面没处接回(#158)。 */
export const openId = (): string | null => state?.id ?? null;

/** refresh 重建 DOM 后把展开态接回;条目已不在(被删/换空间)= 清态。 */
export function restore(scope: HTMLElement) {
  if (!state) return;
  if (state.space !== getCurrentSpace() || !deps.getItem(state.id)) {
    setState(null);
    clearConfirm(); // 条目已不在:挂着的确认一并作废
    return;
  }
  const card = scope.querySelector<HTMLElement>(`article.card[data-id="${state.id}"]`);
  if (!card) {
    setState(null);
    clearConfirm();
    return;
  }
  renderPanel(card);
}

/** 远端变更(sync-changed)时:tags 面的标签集可能已经旧了,空闲时重读。 */
export function onRemoteChanged() {
  if (state?.mode === "tags" && !busy) void refreshTopics(state, getCurrentSpace());
}

/** 收起底部确认条(改卡/收面/写完/切空间都要收:旧确认不许挂在新语境上)。 */
function clearConfirm() {
  hideConfirmBar();
}


function currentCard(): HTMLElement | null {
  if (!state) return null;
  return document.querySelector<HTMLElement>(`#timeline article.card[data-id="${state.id}"]`);
}

// ---- 渲染(一切输入值从 state 画回,DOM 只是投影) -----------------------------

function pill(label: string, attrs: string, on: boolean, disabled = false): string {
  return `<button ${attrs} class="p${on ? " on" : ""}"${disabled ? " disabled" : ""}>${label}</button>`;
}

/** 这张卡的操作面出不出「完成」那一枚(906:原来卡左边那枚圆圈的出现条件,逐条照搬):任务卡、它那块看板有完成列
 *  (纯分类看板 / 收容区里的卡没有)、且还没完成。已完成的卡不出 —— 挪回去走「列」那枚(落点放不进卡时那一排本来就没有它)。 */
const completeShown = (item: TimelineItem): boolean => isTaskStage(item.stage) && boardHasDone(item.stage) && !isDoneStage(item.stage);

function actBtn(act: string, label: string, opts: { warn?: boolean; blocked?: boolean; main?: boolean } = {}): string {
  // 两拍确认不再原位变话术(ui-audit P0 #4):按钮几何恒定,确认在底部固定条。
  // `blocked` = 事前灰(mbopt R2):看着灰、**仍点得动** —— 点了说为什么不行(同悬浮 ＋ 的 `.blocked`),⛔ 别换成 disabled(那就哑了)。
  const cls = [opts.warn ? "warn" : "", opts.blocked ? "blocked" : "", opts.main ? "main" : ""].filter(Boolean).join(" ");
  return `<button data-pact="${act}" class="${cls}"${opts.blocked ? ` aria-disabled="true"` : ""}${busy ? " disabled" : ""}>${label}</button>`;
}

/** 「转待办」此刻做不成的原因(mbopt R2,第一波小账):它落**默认看板**的落点(core 解析),落点 ⊥(只剩完成列 / 一列都没有)⇒
 *  钮事前灰、点了说这句;放得进 = null。⚠ 只控展示与入口,执行仍交 core `promote` 现场校验(并发下它照样会响亮拒)。 */
function promoteBlocked(): string | null {
  const d = defaultBoard();
  return d.landing === null ? t("cardpanel.promoteNoLanding", { board: boardName(d) }) : null;
}

/** 值 chip(706):`键 值 ▾` 三段 —— 键是灰的小字,值是这条现在的样子,▾ 说明点得开。
 *  `set` = 设过值(截止/优先级),值走正文那么深;状态恒有值,故恒 set。 */
/** 子面排头那枚「‹」(907 T8,用户拍):此前每张子面底下单挂一枚「返回」、独占一行且比候选钮还大 ⇒ 改成这一排**最前面**一枚
 *  画出来的小尖角(index.html `.panel .pback`;屏上不添字,读屏念 aria-label)。走的仍是 `data-pact="back"` 那同一条路,
 *  返回键 / 点别处收面照旧。七张子面同形:列 / 截止 / 优先级 / 标签 / 历史 / 移动 / 挪到看板。 */
function backBtn(): string {
  return `<button data-pact="back" class="pback" aria-label="${t("cardpanel.back")}"${busy ? " disabled" : ""}></button>`;
}

function propBtn(act: "status" | "due" | "prio", key: string, value: string, set: boolean): string {
  return (
    `<button data-pact="${act}" class="prop${set ? " set" : ""}"${busy ? " disabled" : ""}>` +
    `<span class="k">${key}</span><span class="v">${esc(value)}</span><span class="k">▾</span></button>`
  );
}

function renderPanel(card: HTMLElement) {
  if (!state) return;
  const item = deps.getItem(state.id);
  if (!item) return;
  document.querySelector("#timeline .panel")?.remove();
  const panel = document.createElement("div");
  panel.className = "panel";
  if (state.mode === "tags") {
    panel.innerHTML = renderTags(item);
  } else if (state.mode === "move") {
    panel.innerHTML = renderMove();
  } else if (state.mode === "board") {
    panel.innerHTML = renderBoardPicker(item);
  } else if (state.mode === "history") {
    panel.innerHTML = renderHistory();
  } else if (state.mode === "status" || state.mode === "due" || state.mode === "prio") {
    panel.innerHTML = renderValuePicker(item, state.mode);
  } else {
    // actions,以及 edit —— 编辑态屏上的主角是屏底那层,遮罩底下这张卡照常画两行主面
    // (卡片正文也照常在,那才是「原地」:不跳页、改的是哪一条一眼看得见)。
    panel.innerHTML = renderActions(item);
  }
  card.querySelector(".body")!.appendChild(panel);
  if (state.mode === "edit") paintEditSheet(editView());
  // 屏底菜单开着时这张卡被重画(同步推来的改动:改过 / 换了列 / 多了一个空间…)⇒ 菜单按现在的条目原地换(906)。
  if (moreFor === state) {
    const m = moreItems(item);
    repaintMoreSheet(m.items, m.tail);
  }
}

/** 递给编辑层的那份投影(真相仍在 state / lastItems)。 */
function editView() {
  const item = state ? deps.getItem(state.id) : undefined;
  return {
    text: state?.editDraft ?? "",
    topics: (item?.topics ?? []).map((tp) => ({ title: tp.title, color: tp.color })),
    images: state?.editImages ?? [],
    marked: [...(state?.editDeletes ?? [])],
    busy,
  };
}

function renderActions(item: TimelineItem): string {
  // 部分成功登记(kept/unconfirmed):目标已建、源仍在/未知——常驻提示 + 「我已处理」
  // 解除,且**藏掉「移动」入口**防重跑造第二份(cross-space-move §4/codex #5)。
  const partial = movePartialNote(item.id);
  const noteBlock = partial
    ? `<div class="movenote"><span>${esc(partial)}</span>` +
      `<button data-pact="move-ack" class="p act">${t("cardpanel.moveAck")}</button></div>`
    : "";
  const task = isTaskStage(item.stage);
  // 动作行**四枚封顶**(706):前三枚按频次拍——任务卡日常是「改字 / 归类 / 留话」,
  // 随记卡是「改字 / 归类 / 转成待办」(转待办是产品主干路,⛔ 别把它埋进「更多…」)。
  // 加图 / 拍照在编辑层里(674 起就不在操作面)。
  // 906:任务卡最前面多一枚「完成」(主色实底;原来卡左边那枚圆圈)。四枚封顶照旧 ⇒ 有「完成」的卡,「留言」让进「更多…」
  // 菜单的最上面(五枚在 360 宽 + 特大字号 / 英文档下一排放不下);没有「完成」的任务卡(已完成 / 纯分类看板 / 收容区)照旧留言在第三枚。
  const complete = completeShown(item);
  const acts: string[] = [
    ...(complete ? [actBtn("complete", t("docs.done"), { main: true })] : []),
    actBtn("edit", t("cardpanel.actEdit")),
    actBtn("tags", t("cardpanel.actTags")),
    ...(task
      ? complete
        ? []
        : [actBtn("comment", t("cardpanel.actComment"))]
      : [actBtn("promote", t("cardpanel.actPromote"), { blocked: promoteBlocked() !== null })]),
    actBtn("more", t("cardpanel.actMore")),
  ];
  // 值 chip 行(仅任务):显示当前值、点开才出候选。⚠ 卡上的角标只在**设了**截止/优先级时
  // 才有 ⇒ 这三枚恒在,否则「还没设」那一态就没有入口了。
  const props = task
    ? `<div class="props">${[
        // 0043:收容区里的卡没有可换的列(只能挪出去)⇒ 状态 chip 不画,别给一排空 picker。
        ...(isHeldStage(item.stage) ? [] : [propBtn("status", t("cardpanel.laneStatus"), stageLabel(item.stage)!, true)]),
        propBtn(
          "due",
          t("cardpanel.laneDue"),
          item.due_on ? deps.dueLabel(item.due_on, isDoneStage(item.stage)) : t("cardpanel.dueNone"),
          item.due_on !== null,
        ),
        propBtn(
          "prio",
          t("cardpanel.lanePriority"),
          PRIORITIES.find((p) => p.key === (item.priority ?? null))!.label,
          item.priority !== null,
        ),
      ].join("")}</div>`
    : "";
  return `${noteBlock}<div class="acts">${acts.join("")}</div>${props}`;
}

/** 「更多…」那张屏底菜单里的项(706 立的那一面;906 起住屏底菜单层 moresheet.ts,用户拍「屏底弹出的菜单列表」)。
 *  次序 = 由轻到重,**删除永远在最后**、单独一段(`tail`)。⛔ 别把这几枚挪回动作行 —— 一年点一次的东西不该天天占屏。
 *  ⛔ 各项的出现条件与 706 以来逐条相同,换的只是住处;选了一项走的仍是 `handleAct` 那同一条路。 */
function moreItems(item: TimelineItem): { items: MoreItem[]; tail: MoreItem[] } {
  const task = isTaskStage(item.stage);
  const items: MoreItem[] = [];
  // 随记的留言让位给「转待办」;有「完成」那一枚的任务卡,留言让位给它(906)。都排在菜单最上面。
  if (!task || completeShown(item)) items.push({ act: "comment", label: t("cardpanel.actComment") });
  // 展开成长文(0042):只给随记(时间轴上的随记就是主归属为随记的条目,长文不在时间轴上画)。
  if (item.kind === "idea") items.push({ act: "expand", label: t("cardpanel.actExpand") });
  items.push({ act: "copy", label: t("cardpanel.actCopy") }); // 158 G3 / Q11:复制这张卡的文字
  items.push({ act: "copylink", label: t("cardpanel.actCopyLink") }); // 152:同桌面卡片的「复制链接」
  // 165 / W5 A45:没改过的卡不列「历史」(指南「改过的才有」;卡面上的「改过」两字已经说了有没有,点进去只得一句「还没有改过」)。
  if (item.revised) items.push({ act: "history", label: t("cardpanel.actHistory") });
  // 移动入口:仅 ≥2 空间、且本条无未处理的部分移动登记时出现(§4)。
  // 0043:挪到看板(任务)/ 放进看板(随记);活看板 ≥ 2 块才出,收容区里的卡恒出(它唯一的出口)。
  if (boardEntryShown(item)) items.push({ act: "board", label: task ? t("cardpanel.actMoveBoard") : t("cardpanel.actPromoteTo") });
  if (!movePartialNote(item.id) && deps.getSpaces().length >= 2) items.push({ act: "move", label: t("cardpanel.actMove") });
  // 0043:撤回只许从卡所在看板的**落点**走、归档只许在它的**完成列**里(core 解析的角色,不是 id 字面量)。
  if (task && landingOfStage(item.stage) === item.stage) items.push({ act: "revert", label: t("cardpanel.actRevert") });
  if (isDoneStage(item.stage)) items.push({ act: "seal", label: t("cardpanel.actSeal") });
  return { items, tail: [{ act: "del", label: t("cardpanel.actDelete"), warn: true }] };
}

/** 值 chip 点开的那一排(706):一次只出一样,选完由写口把 mode 拨回 actions。
 *  ⚠ 状态那排的目标域仍是**能落卡的那几列**,当前那枚 disabled —— 判据与从前逐字一致。 */
function renderValuePicker(item: TimelineItem, which: "status" | "due" | "prio"): string {
  let lane: string;
  if (which === "status") {
    lane = `<span class="lab">${t("cardpanel.laneStatus")}</span><span class="pillrow">${statuses(item.stage)
      // 列名是同步来的自由文本 ⇒ 进 HTML 前转义(backlog 用户面 144;id 同理)
      .map((s) => pill(esc(s.label), `data-status="${esc(s.key)}"`, item.stage === s.key, busy || item.stage === s.key))
      .join("")}</span>`;
    // 158 G3 / Q5(WM-16 / X-06):手机只做列的读侧(建 / 改名 / 排 / 删在桌面)—— 这一排底下说一句,别让人到处找管理入口。
    return `<div class="lane">${backBtn()}${lane}</div><p class="colhint">${t("cardpanel.colsOnDesktop")}</p>`;
  } else if (which === "due") {
    lane =
      `<span class="lab">${t("cardpanel.laneDue")}</span>` +
      // 904(用户 2026-11-13 拍):这一格此前是 `<input type="date">`,点它弹系统那张蓝色的日历对话框 ⇒ 换成一枚钮,
      // 点它开应用自己的月历层(datepick.ts);钮上写现在设的是哪一天(同回执那支笔),没设 = 「未设」。
      `<button data-pact="due-pick" data-due class="p act${item.due_on ? " on" : ""}"${busy ? " disabled" : ""}>${
        item.due_on ? esc(dueDayText(item.due_on)) : t("cardpanel.dueNone")
      }</button>` +
      (item.due_on
        ? `<button data-pact="due-clear" class="p act"${busy ? " disabled" : ""}>${t("cardpanel.dueClear")}</button>`
        : "");
  } else {
    lane = `<span class="lab">${t("cardpanel.lanePriority")}</span><span class="pillrow">${PRIORITIES.map((p) =>
      pill(
        p.label,
        `data-prio="${p.key ?? ""}"`,
        (item.priority ?? null) === p.key,
        busy || (item.priority ?? null) === p.key,
      ),
    ).join("")}</span>`;
  }
  return `<div class="lane">${backBtn()}${lane}</div>`;
}

/** 看板 picker(0043):任务卡 =「挪到看板」(落对方落点列首)、随记卡 =「放进看板」(转待办落那块的落点)。
 *  目标按钮用 data-board-to,点即执行 —— 同看板内挪卡可撤、不丢东西,不配两拍(对照:挪到别的空间要两拍,那是删历史)。
 *  候选为空(只剩自己这一块)不会走到这里:入口按 boardEntryShown 出。 */
function renderBoardPicker(item: TimelineItem): string {
  const rows = boardTargets(item)
    .map((b) => `<button data-board-to="${esc(b.id)}" class="p act"${busy ? " disabled" : ""}>${esc(boardName(b))}</button>`)
    .join("");
  const lab = isTaskStage(item.stage) ? t("cardpanel.actMoveBoard") : t("cardpanel.actPromoteTo");
  return `<div class="lane">${backBtn()}<span class="lab">${lab}</span><span class="pillrow">${rows}</span></div>`;
}

/** 移动 picker(§2.7 安卓入口):**永久删历史告知在选择之前**(§4)+ 其他空间按
 *  可辨识标签列出(重名缀尾)。目标按钮用 data-move-to(非 data-pact),点即执行。 */
function renderMove(): string {
  const cur = getCurrentSpace();
  const spaces = deps.getSpaces();
  const labels = distinctSpaceLabels(spaces);
  const rows = spaces
    .filter((s) => s.id !== cur)
    .map(
      (s) =>
        `<button data-move-to="${esc(s.id)}" class="p act"${busy ? " disabled" : ""}>${esc(
          labels.get(s.id) ?? s.id,
        )}</button>`,
    )
    .join("");
  return `<div class="movewarn">${t("cardpanel.moveWarnPre")}<b>${t("cardpanel.moveWarnBold")}</b>${t("cardpanel.moveWarnPost")}</div>
    <div class="lane">${backBtn()}<span class="pillrow">${rows || `<span class="lab">${t("cardpanel.noOtherSpace")}</span>`}</span></div>`;
}

/** 编辑历史面(用户面 87,677):这条改过的旧版本,新的在前,**只读** —— ⛔ 不给「恢复」
 *  (不可变性是历史级:想改回去就再改一版,走编辑)。桌面把它挂在编辑框下面;手机的编辑面是
 *  草稿态、进去就该写字,放那儿一眼看不到,故给它自己一格动作。没改过就说一句,不空着。 */
function renderHistory(): string {
  const cat = state?.revisions;
  const open = state?.revOpen ?? null;
  // 一版 = 一枚「时间 · 字数」的头,点开才取那一版正文(1b:目录不带正文)。头只是「看」,
  // ⛔ 这一面没有修改 / 恢复的动作。
  const rows = (cat?.entries ?? [])
    .map((r) => {
      const isOpen = open?.id === r.revision_id;
      // 157 G4 / P5:复用长文的比对(shared/diff-dom),这一版 → 现在;此前只摊旧版全文,改了哪儿得自己对。
      // renderDiff 用 DOM 造节点(文字走 textContent),取 outerHTML 拼进面板是安全的。
      const body = !isOpen
        ? ""
        : open.text === null || open.now === undefined
          ? `<p>…</p>`
          : `<p class="rev-vs">${t("cardpanel.histVsNow")}</p>${(() => {
              const d = renderDiff(...diffPair(open.text, open.now)); // 165 / W5 A32:末行换行先补齐再比
              return (d.degraded !== null ? `<p class="rev-vs">${t("cardpanel.histDegraded")}</p>` : "") + d.root.outerHTML;
            })()}`;
      return `<div class="rev${isOpen ? " open" : ""}"><button class="revh" data-rev="${r.revision_id}"><time>${esc(
        t("cardpanel.histEditedAt", { time: fmtWhen(r.archived_at) }),
      )}</time><span class="n">${esc(t("cardpanel.histChars", { n: r.chars }))}</span></button>${body}</div>`;
    })
    .join("");
  // 907 T8:这一面没有「一排候选」可以挂「‹」⇒ 顶上一行「‹ 历史」(小标题用的就是「更多…」菜单里进来的那个词);
  // 「更早的版本」那枚(有才出)照旧在列表下面。
  const more = cat?.has_more ? `<div class="acts"><button data-pact="histmore">${t("cardpanel.histMore")}</button></div>` : "";
  return `<div class="lane">${backBtn()}<span class="lab">${t("cardpanel.actHistory")}</span></div>
    <div class="hist">${rows || `<span class="lab">${t("cardpanel.histEmpty")}</span>`}</div>${more}`;
}

function renderTags(item: TimelineItem): string {
  if (!state) return "";
  const linked = new Set(item.topics.map((t) => t.id));
  // 652:灵感与任务在这一排上同形——点亮的再点一次就摘掉(`remove_note_topic` /
  // `remove_task_topic`)。⛔ 别再按 stage 分岔:此前灵感的已挂标签是 disabled 的,
  // 而那句「core 没有该原语、与桌面能力一致」两头都不成立(原语一直在,桌面随记有 ✕)。
  const pills = state.topics
    .map((tp) => {
      const on = linked.has(tp.id);
      return `<button data-topic="${esc(tp.id)}" class="p${on ? " on" : ""}${tp.color ? " tinted" : ""}"${
        busy ? " disabled" : ""
      }${tp.color ? ` style="--tc:${esc(tagPaint(tp.color))}"` : ""}>${esc(tp.title)}</button>`;
    })
    .join("");
  return `<div class="lane">${backBtn()}<span class="pillrow">${pills || `<span class="lab">${t("cardpanel.noTags")}</span>`}</span></div>
    <div class="lane">
      <input class="tagnew" placeholder="${t("cardpanel.newTagPh")}" autocapitalize="off" autocomplete="off"
             value="${esc(state.tagDraft)}"${busy ? " disabled" : ""} />
      <button data-pact="tagnew" class="p act"${busy ? " disabled" : ""}>${t("cardpanel.createAndTag")}</button>
    </div>`;
}

// ---- 写操作统一收口(实现审 M2/M3 的形) ---------------------------------------

/** 面板业务写:session 引用判弃 + in-flight 闸 + 错误条;**写成功即安排时间轴
 *  refresh(只要空间没换),与面板 session 是否还在无关**。回调拆两道(146 ▲M4):
 *  `onCommitted` = 写成功且空间未换就执行、**与 session 是否存活无关**——跨面回执
 *  showBar 走这道(mode 重投影会让离场卡的 session 被 restore 清掉,session 绑定的
 *  回调会被吞);`afterSession` = 仅 session 未变时执行(收面板/清草稿等局部动作)。 */
async function run(
  op: (space: string) => Promise<unknown>,
  opts: { onCommitted?: () => void; afterSession?: () => void; anchorPanel?: boolean } = {},
): Promise<void> {
  if (busy || !state) return;
  const session = state;
  const space = getCurrentSpace();
  // 157 G3(WM-07):挂 / 摘标签会让卡脚的胶囊行多一行或少一行,面板跟着整体上下跳,连点就点错。
  // 写前记下面板顶在屏上的位置,轴重投影完把文档滚回去抵掉这段位移 —— 手指底下那排钮不动。
  const top0 = opts.anchorPanel ? panelTop() : null;
  busy = true;
  const c = currentCard();
  if (c) renderPanel(c); // 立即画出禁用态(输入值从 state 画回,不丢草稿)
  let wrote = false;
  try {
    await op(space);
    wrote = true;
  } catch (err) {
    if (space === getCurrentSpace() && state === session) showErr(err);
  } finally {
    busy = false;
    clearConfirm();
    if (wrote && space === getCurrentSpace()) {
      opts.onCommitted?.(); // 写已提交:回执不随面板 session 陪葬
      if (state === session) opts.afterSession?.();
      if (state === null) document.querySelector("#timeline .panel")?.remove();
      // 写已提交:轴必须重拉,不随面板 session 陪葬
      void deps.refresh().then(() => {
        const top1 = top0 === null || state !== session ? null : panelTop();
        const p = document.querySelector("#timeline .panel");
        if (p && top0 !== null && top1 !== null && top1 !== top0) scrollByFor(p, top1 - top0); // 看板上推它那一列(889)
      });
    }
    const card = currentCard();
    if (card) renderPanel(card);
  }
}

/** 面板顶在视口里的 y;没有面板 = null(anchorPanel 那条就什么都不做)。 */
function panelTop(): number | null {
  const p = document.querySelector<HTMLElement>("#timeline .panel");
  return p ? p.getBoundingClientRect().top : null;
}

/** 随记成了待办之后的回执(「转待办」与「放进看板」共用;157 G4 / P3):「撤销」= 退回随记(同桌面),「去看看」=
 *  切到任务面、切到它落进的那块看板定位(main.ts focusTimelineCard 按卡所在看板切)。
 *  只在 run 的 onCommitted 里调 ⇒ 此刻 getCurrentSpace() = 写时空间。 */
function promotedReceipt(id: string, msg: string): void {
  const space = getCurrentSpace();
  actionBar(
    msg,
    t("ui.undo"),
    () => {
      if (deps.isSwitching() || getCurrentSpace() !== space) return; // 换空间的旧撤销作废
      void (async () => {
        try {
          await revertTaskToInbox(space, id);
        } catch (err) {
          showErr(err);
          await deps.refresh();
          return;
        }
        await deps.refresh();
        showUndone(); // 165 / W5 Q6
      })();
    },
    { label: t("cardpanel.goSee"), on: () => deps.focusCard(id) },
  );
}

/** 跨空间移动的专用收口(§2.7 安卓入口;不复用 run()——结果是 MoveResult 五分道、
 *  且部分成功必须**先于任何 session/空间/DOM 判弃**落登记,codex #5)。moveItemToSpace
 *  恒决议(raw invoke),迟到语义靠登记不靠丢弃。 */
async function runMove(target: string, targetLabel: string): Promise<void> {
  if (busy || !state) return;
  const session = state;
  const source = getCurrentSpace();
  const id = session.id;
  busy = true;
  const c = currentCard();
  if (c) renderPanel(c); // 禁用态
  let result: Awaited<ReturnType<typeof moveItemToSpace>> | null = null;
  try {
    result = await moveItemToSpace(source, target, id);
  } catch (err) {
    if (source === getCurrentSpace() && state === session) showErr(err);
  } finally {
    busy = false;
    clearConfirm();
  }
  if (result) {
    // 登记先行(独立于 UI 是否还在):目标已建的事实切走/重画都不能丢。
    if (result.outcome === "copied_but_source_kept") {
      movePartialMark(source, id, t("cardpanel.moveKept", { name: targetLabel, reason: result.reason }));
    } else if (result.outcome === "copied_but_source_unconfirmed") {
      movePartialMark(
        source,
        id,
        t("cardpanel.moveUnconfirmedNote", { name: targetLabel, error: result.error }),
      );
    }
    // 以下 UI 反馈只给还停在本空间/本 session 的人(登记已落)。
    const here = source === getCurrentSpace();
    switch (result.outcome) {
      case "moved":
        if (state === session) setState(null);
        if (here) {
          // 159 / W3 Q4(WM-18):回执走同一条提示条通道、带「去看看」(切到那个空间、落到新生的那一条);
          // 不配「撤销」—— 挪回来是在那边又新生一条、历史已经没了,撤销 ≠ 完整恢复(§3.1)。
          const newId = result.new_id;
          actionBar(t("cardpanel.moved", { name: targetLabel }), t("cardpanel.goSee"), () => deps.goSeeMoved(target, newId));
          void deps.refresh();
        }
        break;
      case "copied_but_source_kept":
        if (state === session) setMode(session, "actions"); // 回 actions 面显登记提示、藏移动入口
        if (here) {
          showBar(t("cardpanel.movedKept", { name: targetLabel }), true);
          void deps.refresh();
        }
        break;
      case "copied_but_source_unconfirmed":
        // 源删除状态未知,绝不谎报「保留」(codex 实现审 #2)。
        if (state === session) setMode(session, "actions");
        if (here) {
          showBar(t("cardpanel.movedUnconfirmed", { name: targetLabel }), true);
          void deps.refresh();
        }
        break;
      case "images_pending":
        if (here && state === session) {
          setMode(session, "actions");
          showError(t("cardpanel.imagesPending", { n: result.count }));
        }
        break;
      case "dangling_refs":
        if (here && state === session) {
          setMode(session, "actions");
          showError(t("cardpanel.danglingRefs"));
        }
        break;
    }
  }
  const card = currentCard();
  if (card) renderPanel(card);
}

/** 标签列表重读(与业务写解耦):失败只轻提示,绝不谎报业务写失败。
 *  seq 判弃(三审 M3):旧快照晚回不覆盖新快照。**重画收窄**(三审 M6):只在
 *  tags 面、输入干净、非 busy 时才换 DOM——脏输入期间只更缓存,不打断手机键盘
 *  的焦点与输入法组合态;别的 mode 下数据已入 state,下次重画自然带上。 */
async function refreshTopics(session: PanelState, space: string) {
  const seq = ++session.topicsSeq;
  try {
    const topics = await listTopics(space);
    if (state !== session || space !== getCurrentSpace() || seq !== session.topicsSeq) return;
    session.topics = topics;
    if (session.mode === "tags" && session.tagDraft.trim() === "" && !busy) {
      const card = currentCard();
      if (card) renderPanel(card);
    }
  } catch {
    if (state === session && space === getCurrentSpace() && seq === session.topicsSeq) {
      showBar(t("cardpanel.topicsRefreshFailed"));
    }
  }
}

async function enterTags(card: HTMLElement) {
  if (!state) return;
  const session = state;
  const space = getCurrentSpace();
  const from = session.mode; // ⚠ 判据是「还停在出发那张面上吗」,⛔ 不是「是不是 actions 面」
  const seq = ++session.topicsSeq;
  try {
    const topics = await listTopics(space);
    // 在途期间面板可自由导航(此处不 busy):session 换了/空间换了/更新的请求
    // 出发了/用户已翻到别的面(含进编辑态)/「记下」开始在飞(实现审 M1:锁定期不许
    // 新开草稿态面)——一律弃,不许把 mode 硬翻回 tags 踩掉编辑。
    if (
      state !== session ||
      space !== getCurrentSpace() ||
      seq !== session.topicsSeq ||
      session.mode !== from ||
      deps.isCaptureSaving()
    ) {
      return;
    }
    setMode(session, "tags");
    session.topics = topics;
    const c = currentCard() ?? card;
    renderPanel(c);
  } catch (err) {
    if (state === session && space === getCurrentSpace() && seq === session.topicsSeq) {
      showErr(err);
    }
  }
}

/** 进历史面:现读旧版本再翻 mode(同 enterTags 的形:在途期间面板可自由导航,回来时 session /
 *  空间 / mode 任一变了就弃,⛔ 不许把 mode 硬翻回去踩掉编辑)。
 *  ⚠⚠ **判据是「还停在出发那张面上吗」,⛔ 不是「是不是 actions 面」**:706 起「历史」是从
 *  「更多…」子面点的(出发时 mode = `more`;906 起「更多…」是屏底菜单、出发时又是 `actions` 了,判据照旧按出发那张面),写死 `actions` 会把每一次都判弃 —— 屏上的样子是
 *  「点历史没反应」,而且**一格错误都不报**。note-history 那支资产当场逮到,别再写回去。 */
async function enterHistory(card: HTMLElement) {
  if (!state) return;
  const session = state;
  const space = getCurrentSpace();
  const from = session.mode;
  const seq = ++session.revSeq;
  try {
    const revisions = await listRevisions(space, session.id, null);
    if (state !== session || space !== getCurrentSpace() || session.mode !== from || seq !== session.revSeq || deps.isCaptureSaving()) return;
    setMode(session, "history");
    session.revisions = revisions;
    session.revOpen = null;
    renderPanel(currentCard() ?? card);
    revealPanel(); // 165 / W5 A55:卡在屏下半截时,历史那几行连同「返回」别落在底栏后面
  } catch (err) {
    if (state === session && space === getCurrentSpace()) showErr(err);
  }
}

/** 历史面里的读请求共用的收尾判据:还停在出发时那个 session / 空间 / 历史面、且没有更新的请求。 */
function histStill(session: PanelState, space: string, seq: number): boolean {
  return state === session && space === getCurrentSpace() && session.mode === "history" && seq === session.revSeq;
}

/** 「更早的版本」:接下一页目录(游标 = 已有的最后一条)。判弃看「目录还是出发时那一份吗」,
 *  ⛔ 不吃 revSeq —— 在途期间点开 / 收起某一版不该把这一页丢掉。 */
async function moreHistory(card: HTMLElement) {
  if (!state?.revisions) return;
  const session = state;
  const cat = state.revisions;
  const space = getCurrentSpace();
  const still = () => state === session && space === getCurrentSpace() && session.mode === "history" && session.revisions === cat;
  try {
    const page = await listRevisions(space, session.id, cat.entries[cat.entries.length - 1].revision_id);
    if (!still()) return;
    session.revisions = { entries: [...cat.entries, ...page.entries], total: page.total, has_more: page.has_more };
    renderPanel(currentCard() ?? card);
  } catch (err) {
    if (still()) showErr(err);
  }
}

/** 点一版的头:展开(取那一版正文)/ 再点收起。同一时刻至多展开一版。 */
async function toggleRevision(revId: number, card: HTMLElement) {
  if (!state || state.mode !== "history") return;
  const session = state;
  const space = getCurrentSpace();
  const seq = ++session.revSeq;
  if (session.revOpen?.id === revId) {
    session.revOpen = null;
    renderPanel(card);
    return;
  }
  session.revOpen = { id: revId, text: null };
  renderPanel(card);
  try {
    const pair = await revisionTexts(space, session.id, { rev: revId }, "current");
    if (!histStill(session, space, seq)) return;
    session.revOpen = { id: revId, text: pair.a.content, now: pair.b.content };
    renderPanel(currentCard() ?? card);
    revealPanel(); // 165 / W5 A55:展开的比对与唯一的「返回」被底栏挡住、页面不跟着滚 ⇒ 摆回底栏上方(面顶不越过顶栏)
  } catch (err) {
    if (!histStill(session, space, seq)) return;
    session.revOpen = null;
    renderPanel(currentCard() ?? card);
    showErr(err);
  }
}

async function saveEdit() {
  if (!state) return;
  const session = state;
  const item = deps.getItem(state.id);
  if (!item || session.editDraft === null) return;
  // 901:空的清单项在提交这一刻摘掉(checklist-input.ts::dropEmptyChecklistItems);摘完为空照旧走下面那句提示。
  // 本来就带空项的旧条目点了「保存」= 一次正常编辑(摘掉、留历史);没改就「取消」不经过这里,一笔不写。
  // ⚠ editHost.isDirty 仍比框里的原文(没动过就不算脏、返回不拦);只有点了「保存」才按摘过的这份比。
  const draft = dropEmptyChecklistItems(session.editDraft);
  const trimmed = draft.trim();
  if (!trimmed) {
    showError(t("cardpanel.emptyContent"));
    return; // 留在编辑态,草稿不丢
  }
  const task = isTaskStage(item.stage);
  // 同值不写(codex L10):任务比 trim 后标题、灵感比原字符串——未改直接收起,
  // 不产生一条内容相同的历史版本和同步 op。⚠ 判据与 editHost.isDirty 同一条(那边比的是没摘空项的原文,见上)。
  const textSame = task ? trimmed === item.content : draft === item.content;
  const dels = session.editDeletes ?? new Set<string>();
  if (textSame && dels.size === 0) {
    closeDraft();
    return;
  }
  await run(
    async (space) => {
      // 148:先删标了的图、再写正文。删到一半失败时,已删的当场从标记与图条里摘掉 ⇒ 重试只删
      // 剩下的,正文也只写一遍(反过来排,正文写成功、删图失败后重试会再写一条同样的历史版本)。
      for (const id of [...dels]) {
        await deleteItemImage(space, id);
        dels.delete(id);
        if (session.editImages) session.editImages = session.editImages.filter((m) => m.id !== id);
      }
      if (!textSame) await (task ? renameTask(space, session.id, draft) : editNote(space, session.id, draft));
    },
    {
      afterSession: () => {
        session.editDraft = null;
        session.editImages = null;
        session.editDeletes = null;
        setMode(session, "actions"); // 编辑层随之收掉(syncShell)
        deps.onDraftClosed();
      },
    },
  );
}

/** 编辑/标签草稿收场(取消/同值/返回):回 actions 面,收掉编辑层,补被延后的刷新。 */
function closeDraft() {
  if (!state) return;
  state.editDraft = null;
  state.editImages = null;
  state.editDeletes = null; // 取消 = 标记一并丢掉,图一张没删
  state.tagDraft = "";
  setMode(state, "actions"); // 编辑层随之收掉(syncShell)
  const c = currentCard();
  if (c) renderPanel(c);
  deps.onDraftClosed();
}

// ---- 操作面「加图」/「拍照」(取图/转码走共享件 images.ts,与 compose 记灵感同源) ----

/** 逐张挂到本条,走面板统一写口 run()(写成功刷新轴、缩略图现出)。图挂在既有条目上,
 *  与正文编辑草稿无关,刷新干净。**逐张 try 不中断**:后端限 png/jpeg/webp/gif ≤32MiB,
 *  一张被拒不该连累同批其余的(HEIC 混在相册多选里就是这个形)。回执三分:全成功 /
 *  部分失败(带上后端第一条原话,不静默吞)/ 单张失败(就报原话,与 195 的行为一致)。 */
async function attachImages(itemId: string, files: File[]): Promise<void> {
  if (!state || busy || !files.length) return;
  const session = state;
  let ok = 0;
  let firstErr = "";
  const added: ImageMeta[] = [];
  await run(
    async (space) => {
      for (const f of files) {
        let b64: string;
        try {
          b64 = await toBase64(f);
        } catch {
          if (!firstErr) firstErr = t("cardpanel.imageReadFailed"); // 转码炸了没有后端原话可报
          continue;
        }
        try {
          added.push(await addItemImage(space, itemId, f.type, b64));
          ok += 1;
        } catch (err) {
          if (!firstErr) firstErr = errText(err);
        }
      }
    },
    {
      // 编辑态整轴刷新被草稿闸延后 ⇒ 新图当场现出只能靠就地并进 editImages(run 的 finally
      // 随之重画编辑面、缩略图冒出来)。session 未变才并——换卡/收面后落到旧 session 无意义。
      afterSession: () => {
        if (session.editImages) session.editImages.push(...added);
      },
      onCommitted: () => {
        const failed = files.length - ok;
        if (!failed) {
          showBar(ok === 1 ? t("cardpanel.imageAdded") : t("cardpanel.imagesAdded", { n: ok }), true);
        } else if (!ok && files.length === 1) {
          showError(firstErr);
        } else {
          showError(`${t("cardpanel.imagesPartial", { ok, failed })} ${firstErr}`);
        }
      },
    },
  );
}

/** 点「加图」:唤起系统相册**多选**(≤ PICK_MAX 张,借 WebView onShowFileChooser,无插件)。
 *  取图这一路每张降采样要几百 ms,逐张收进 batch 后一并写(写口 run() 是单飞的,不能
 *  边选边写);取消(没选)静默返回,超上界响亮说清楚。 */
async function addImages(itemId: string): Promise<void> {
  if (!state || busy) return;
  const batch: File[] = [];
  const res = await pickImages((f) => batch.push(f));
  if (res.kind === "tooMany") {
    showError(t("images.tooMany", { max: PICK_MAX, n: res.count }));
    return;
  }
  await attachImages(itemId, batch);
}

/** 点「拍照」:当场开系统相机拍一张,拍完直接挂到本条(不进任何暂存)。 */
async function addPhoto(itemId: string): Promise<void> {
  if (!state || busy) return;
  const file = await capturePhoto();
  if (!file) return;
  await attachImages(itemId, [file]);
}

/** 编辑面缩略图上的 ×(用户面 148):只切换「保存时删」的标记,不碰库 —— 真删在 saveEdit。
 *  此前是两拍确认后当场硬删(「删了不可恢复」),而删图那时不进回收站、不进编辑历史。
 *  149 起保存时那一删 = 进回收站(可还原回原编号),编辑历史仍不记图。 */
function toggleDeleteEditImage(imgId: string): void {
  if (!state?.editDeletes || busy) return;
  if (state.editDeletes.has(imgId)) state.editDeletes.delete(imgId);
  else state.editDeletes.add(imgId);
  paintEditSheet(editView());
}

// ---- 事件接线 ----------------------------------------------------------------

function onTimelineClick(e: Event) {
  if (deps.isSwitching() || deps.isCaptureSaving()) return;
  if (busy) return; // in-flight:面板一切导航(开合/换卡/控件)整体拒(实现审 M2)
  const el = e.target as HTMLElement;
  // ⚠ 编辑态的缩略图(看大图 / 删)不在这儿:它们住屏底的编辑层,由 editsheet.ts 认,
  // 回调进本模块的 editHost。这里只剩时间轴上的东西。
  // 面板控件优先。
  const pact = el.closest<HTMLElement>("[data-pact]")?.dataset.pact;
  if (pact && state) {
    const card = currentCard();
    if (!card) return;
    handleAct(pact, card);
    return;
  }
  const revBtn = el.closest<HTMLElement>("[data-rev]");
  if (revBtn && state?.mode === "history") {
    const card = currentCard();
    if (card) void toggleRevision(Number(revBtn.dataset.rev), card);
    return;
  }
  const topicBtn = el.closest<HTMLElement>("[data-topic]");
  if (topicBtn && state?.mode === "tags") {
    const session = state;
    const item = deps.getItem(session.id);
    if (!item) return;
    const topicId = topicBtn.dataset.topic!;
    const linked = item.topics.some((x) => x.id === topicId);
    const task = isTaskStage(item.stage);
    void run(
      async (space) => {
        if (task) {
          if (linked) await removeTaskTopic(space, item.id, topicId);
          else await addTaskTopic(space, item.id, topicId);
        } else if (linked) {
          // 摘掉最后一个标签会把「已整理」退回「未归类」,两个 stage 都在随记面里
          // (`IDEA_STAGES`),故卡片只是标签消失、不会跳走。
          await removeNoteTopic(space, item.id, topicId);
        } else {
          await fileNoteToTopic(space, item.id, topicId, null);
        }
      },
      { afterSession: () => void refreshTopics(session, getCurrentSpace()), anchorPanel: true },
    );
    return;
  }
  const boardBtn = el.closest<HTMLElement>("[data-board-to]");
  if (boardBtn && state?.mode === "board") {
    const session = state;
    const item = deps.getItem(session.id);
    const target = liveBoards().find((b) => b.id === boardBtn.dataset.boardTo);
    if (!item || !target) return;
    const name = boardName(target);
    if (isTaskStage(item.stage)) {
      // 挪到看板(用户拍 ⑥):落对方落点列首。回执带「去看看」(切到那块看板定位);⛔ 不配撤销 —— 挪回来落的是
      // 这边的落点列首、不是原位,撤不成原样就不说「撤销」(§3.1;同桌面 moveToBoard)。
      void run((space) => moveTaskToBoard(space, item.id, target.id), {
        onCommitted: () =>
          actionBar(t("cardpanel.movedToBoard", { board: name }), t("cardpanel.goSee"), () => deps.focusCard(item.id)),
        afterSession: () => setState(null), // 卡离开了这块看板,面板跟着收(同换列)
      });
    } else {
      // 放进看板(用户拍 ⑤):同「转待办」,只是落点名的那块。回执同 promote:撤销 = 退回随记;去看看 = 切过去定位。
      void run((space) => promoteNoteToTask(space, item.id, item.content, target.id), {
        onCommitted: () => promotedReceipt(item.id, t("cardpanel.promotedTo", { board: name })),
      });
    }
    return;
  }
  const moveBtn = el.closest<HTMLElement>("[data-move-to]");
  if (moveBtn && state?.mode === "move") {
    // 两拍(122):移动会**永久**删掉编辑历史(面上那行警示说的),而同面的删除 / 撤回都是两拍 ——
    // 最重的那件反倒单拍即走,一记误触就回不去了。第二拍复核 session 与子面都没变。
    const session = state;
    const target = moveBtn.dataset.moveTo!;
    const label = distinctSpaceLabels(deps.getSpaces()).get(target) ?? target;
    confirmBar(t("cardpanel.moveQ", { name: label }), t("cardpanel.moveYes"), () => {
      if (state !== session || busy || session.mode !== "move") return;
      // 878:卡片上移的是随记(恒无 doc_at)或任务 —— 只有「展开 × 转待办」并发收敛出的任务行会潜伏 doc_at,时间轴行不带这一列
      // (core TimelineRow 只给 kind)⇒ 这里不过混版提醒;那一形的诚实边界记在 878。长文的移动在 docs.ts,那边按目标空间问。
      void runMove(target, label);
    });
    return;
  }
  // 状态 / 优先级选完自己回主面(706:值 chip 那条路是「点开 → 选 → 收」,
  // 留在候选排上等人再点一记「返回」是多余的一步)。写失败不回——错误条旁边就该是那一排。
  // 158 G1(W2 走查 A3 / WM-01):换列与横屏拖拽同一套 —— 回执「已改为「X」」+「撤销」(回到出发那列),
  // 那张卡的操作面收起(卡已离开这一节,面板跟着它停在新位置上只会让人找不着北)。
  const statusBtn = el.closest<HTMLElement>("[data-status]");
  if (statusBtn && state) {
    const session = state;
    const id = session.id;
    const to = statusBtn.dataset.status as TaskStatus;
    if (!deps.getItem(id)) return;
    // 158 G3:撤销放回原列**原位置**(Q7,此前落列尾);卡落到屏外时回执带「去看看」(Q1)—— 都在 taskmove.ts。
    const spot = spotOf(id);
    void run((space) => updateTaskStatus(space, id, to), {
      onCommitted: () => {
        const space = getCurrentSpace();
        void deps.refresh().then(() => {
          if (getCurrentSpace() === space) moveReceipt(space, id, t("board.undoMoved", { col: stageLabel(to)! }), spot);
        });
      },
      afterSession: () => setState(null),
    });
    return;
  }
  const prioBtn = el.closest<HTMLElement>("[data-prio]");
  if (prioBtn && state) {
    const session = state;
    const raw = prioBtn.dataset.prio!;
    const prio = raw === "" ? null : (Number(raw) as 1 | 2 | 3);
    const before = deps.getItem(session.id)?.priority ?? null;
    void run((space) => setTaskPriority(space, session.id, prio), {
      onCommitted: () => priorityReceipt(session.id, before, prio), // 165 / W5 Q5
      afterSession: () => setMode(session, "actions"),
    });
    return;
  }
  // 面板内其余区域(textarea/输入框等)不冒泡成开合。
  if (el.closest(".panel")) return;
  // 正文里的待办方框、缩略图、留言徽章各有其主(main.ts),不抢——徽章漏在这里的
  // 话,点它会连带把操作面板开合一次(留言层滑上来,底下的面板悄悄换了态)。
  if (
    el.closest(".ckbox") ||
    el.closest(".thumb") ||
    el.closest(".cm-badge") ||
    el.closest(".fold-toggle") // 长卡折叠(用户面 116):整行可点且贴着正文,漏在这里 = 展开的同时开了面板
  )
    return;
  const card = el.closest<HTMLElement>("article.card[data-id]");
  if (!card) return;
  const id = card.dataset.id!;
  if (state?.id === id) {
    if (hasDirtyDraft()) return; // 有草稿不许点空白收面(误触丢字)
    collapse(card);
    return;
  }
  if (hasDirtyDraft()) {
    showError(t("cardpanel.finishDraftFirst"));
    return;
  }
  clearConfirm();
  setState({
    space: getCurrentSpace(),
    id,
    mode: "actions",
    topics: [],
    editDraft: null,
    editImages: null,
    editDeletes: null,
    tagDraft: "",
    topicsSeq: 0,
    revisions: null,
    revOpen: null,
    revSeq: 0,
  });
  deps.onDraftClosed(); // 换卡 = 旧草稿域收场(同上)
  renderPanel(card);
  revealPanel();
}

/** 158 G2(W2 走查 A9 / WM-06):点开靠屏下方的卡,操作面展开在屏外 / 底栏底下,页面不跟着滚 ⇒
 *  开面与换子面之后,面板下沿压在底栏(没有底栏就是视口底)之下就把文档往上滚那么多,
 *  但不把面板顶滚过顶栏(面板比可视区还高时宁可露顶)。只在用户点出来的那一下滚;刷新重画不滚。 */
export function revealPanel(): void {
  const p = document.querySelector<HTMLElement>("#timeline .panel");
  if (!p) return;
  const nav = document.getElementById("bottombar");
  const navR = nav && nav.getClientRects().length > 0 ? nav.getBoundingClientRect() : null;
  // 宽屏上底栏搬进了顶栏(tablet-plan 格 3):那时它不在屏底,只认视口底。
  let floor = navR && navR.top > window.innerHeight / 2 ? navR.top : window.innerHeight;
  // 165 / W5 Q15:操作面开着时悬浮 ＋ 留在原位 ⇒ 面上那排钮摆在它上沿之上(横向与面板交叠时才算;它不在屏上就不管)。
  const fab = document.getElementById("capture-fab");
  const fabR = fab && fab.getClientRects().length > 0 ? fab.getBoundingClientRect() : null;
  if (fabR && getComputedStyle(fab!).visibility !== "hidden" && fabR.left < p.getBoundingClientRect().right) floor = Math.min(floor, fabR.top);
  let head = document.querySelector("header")?.getBoundingClientRect().bottom ?? 0;
  // 889:看板上列自己滚 ⇒ 地板与天花板换成这一列看得见的那一框(列底 / 吸顶列头下沿),推的也是这一列。
  const col = columnOf(p);
  if (col) {
    const v = columnView(col);
    floor = Math.min(floor, v.bottom);
    head = v.top;
  }
  const r = p.getBoundingClientRect();
  const GAP = 8;
  const need = r.bottom + GAP - floor;
  if (need <= 0) return;
  const room = r.top - head - GAP;
  const by = Math.min(need, Math.max(0, room));
  if (by > 0) scrollByFor(p, by);
}

/** 收面(没草稿时):点卡片空白与「卡滚出屏」共用这一条。 */
function collapse(card: HTMLElement): void {
  clearConfirm();
  setState(null);
  card.querySelector(".panel")?.remove();
  deps.onDraftClosed(); // 三审 M1:收面即「草稿域收场」,补被延后的刷新
}

/** 转屏 / 分屏换宽那一小段里别按「滚走了」收面(905;165 A29 的后半截):换宽后时间轴整片重排(竖放一栏 ↔ 横放一排列、每列自滚),
 *  开着的那张卡在新排法里多半不在可见区(列表靠下的卡落在它那一列的深处),重排带出的那记 scroll 就会把面收掉 ——
 *  而 main.ts 的转屏锚要等排完(120ms)才把它摆回来,晚了一步。⇒ 换宽时由 main.ts 叫这一下,锚摆完之后照旧。 */
let holdUntil = 0;
export function holdThroughRelayout(ms: number): void {
  holdUntil = performance.now() + ms;
}

/** 卡整张滚出视口就收面(122):面板开着时悬浮 ＋ 让位(`syncShell`),而面板此前不随滚动收
 *  ⇒ 滚走之后 ＋ 一直不见,得回去找那张卡再点一下。有草稿 / 写在飞时不收(同点空白那条闸)。
 *  ⚠ 卡在视口上方收起时,文档变矮那一截由浏览器的滚动锚定补回,屏上内容不跳。
 *  ⚠ 时间轴被面板接管(`pane-open` 整个 display:none)时卡量出来是全零 —— 那不是「滚走了」,跳过。 */
function collapseIfScrolledAway(): void {
  if (!state || busy || hasDirtyDraft()) return;
  if (performance.now() < holdUntil) return;
  const card = currentCard();
  if (!card || card.getClientRects().length === 0) return;
  const r = card.getBoundingClientRect();
  // 889:看板上卡住在一列里,列竖着滚走、或看板横滚把这一列推出屏,都算滚走。
  const col = columnOf(card);
  if (col) {
    const v = columnView(col);
    if (r.bottom > v.top && r.top < v.bottom && r.right > v.left && r.left < v.right) return;
  } else if (r.bottom > 0 && r.top < window.innerHeight) return;
  collapse(card);
}

function handleAct(act: string, card: HTMLElement) {
  if (!state) return;
  const session = state;
  const item = deps.getItem(session.id);
  if (!item) return;
  switch (act) {
    case "edit":
      clearConfirm();
      session.editDraft = item.content;
      session.editImages = [...item.images]; // 进编辑态时拷一份现有配图;加/删就地改这一份
      session.editDeletes = new Set();
      setMode(session, "edit");
      openEditSheet(editView(), editHost); // 屏底的编辑层接手打字这件事(706)
      renderPanel(card); // 遮罩底下的卡照常画主面
      return;
    case "tags":
      clearConfirm();
      void enterTags(card);
      return;
    case "history":
      clearConfirm();
      void enterHistory(card);
      return;
    case "histmore":
      void moreHistory(card);
      return;
    case "more": {
      // 906:开屏底菜单(卡片里的主面原样留着)。选了一项 = 层已收,再走这同一个 handleAct —— 写在飞 / 切换编排 /
      // 「记下」在飞 / 面板已换了卡时不受理(同 onTimelineClick 那几道闸;层开着时遮罩压着时间轴,正常点不出这几种,
      // 防的是同步推来的重画与迟到的点击)。
      clearConfirm();
      const m = moreItems(item);
      moreFor = session;
      openMoreSheet(m.items, m.tail, {
        onPick: (picked) => {
          if (moreFor === session) moreFor = null;
          if (state !== session || busy || deps.isSwitching() || deps.isCaptureSaving()) return;
          const c = currentCard();
          if (c) handleAct(picked, c);
        },
      });
      return;
    }
    case "status":
    case "due":
    case "prio":
      clearConfirm();
      setMode(session, act);
      renderPanel(card);
      revealPanel(); // 子面可能比主面高:展开后同样要在屏内(A9)
      return;
    case "complete": {
      // 906:原来卡左边那枚圆圈的写口(main.ts 的 change 监听)搬到这里。完成 = 卡所在看板**解析后的完成列**(core `complete`
      // 在事务里解析)。回执「已完成」+「撤销」(放回原列原位置,taskmove.ts;卡挪出视野时带「去看看」)照旧;
      // 卡离开这一节,操作面跟着收(同换列)。
      if (!completeShown(item)) return;
      const id = session.id;
      const spot = spotOf(id);
      void run((space) => completeTask(space, id), {
        onCommitted: () => {
          const space = getCurrentSpace();
          void deps.refresh().then(() => {
            if (getCurrentSpace() === space) moveReceipt(space, id, t("main.completed"), spot);
          });
        },
        afterSession: () => setState(null),
      });
      return;
    }
    case "comment":
      // 留言层盖在面板之上;面板留着不收(收层回来还在原处)。写/删由留言层自己走
      // 命令与刷新,不经 run()——它不是面板的业务写。
      clearConfirm();
      deps.openComments(session.id);
      return;
    case "move":
      clearConfirm();
      setMode(session, "move");
      renderPanel(card);
      return;
    case "board":
      clearConfirm();
      setMode(session, "board");
      renderPanel(card);
      return;
    case "move-ack":
      // 「我已处理」:清部分移动登记(源条目已由用户自行处置),回 actions 面
      // (移动入口随之复现)。登记键 = 当前空间/id(面板恒开在当前空间)。
      movePartialClear(item.id);
      setMode(session, "actions");
      renderPanel(card);
      return;
    case "back":
      closeDraft();
      return;
    case "copylink":
      // 不是业务写、不走 run():面板原样留着,只出一条回执。
      void itemDeepLink(getCurrentSpace(), item.id)
        .then(writeClipboard)
        .then(
          () => showBar(t("cardpanel.linkCopied"), true),
          (err) => showBar(t("cardpanel.copyLinkFailed", { error: errDetail(err) })),
        );
      return;
    case "expand": {
      // 卡离开随记面、住进「长文」面:回执指路 + 一枚「打开」(底栏那枚钮此刻才显形,408-A1 那形)。
      // 154 G3(用户拍两端统一,同桌面):正文里还没提到的图,「图N」各成一段接在文末并落一版;撤销只翻回 doc_at。
      // 补失败不拦展开(那时已经翻过去了,⛔ 别让 run 当整笔失败、轴不重拉),回执换成明说。
      // 878:展开发 doc_at ⇒ 已配同步的空间第一次先过混版提醒;确认回来复核面板 session 与空间都没变。
      const sp = getCurrentSpace();
      skewAsk(sp, () => {
        if (state !== session || busy || getCurrentSpace() !== sp) return;
        let refsErr: unknown = null;
        void run(
          async (space) => {
            await setDoc(space, item.id, true);
            const next = withMissingRefs(item.content, item.images.map((m) => m.seq));
            if (next !== null)
              await editNote(space, item.id, next).catch((e: unknown) => {
                refsErr = e;
              });
          },
          {
            onCommitted: () =>
              refsErr !== null
                ? showBar(t("cardpanel.expandRefsFailed", { error: errDetail(refsErr) }))
                : actionBar(t("cardpanel.expanded"), t("cardpanel.goSee"), () => deps.openDoc(item.id)), // 165 / W5 Q14:跳过去看的钮一律叫「去看看」
          },
        );
      });
      return;
    }
    case "promote": {
      // mbopt R2:默认看板放不进卡 ⇒ 钮本是灰的,点了只说原因、不打后端(core 也会拒,但那是事后)。
      const blocked = promoteBlocked();
      if (blocked !== null) {
        showError(blocked);
        return;
      }
      // 146:卡离开灵感面——回执指路,且走 onCommitted(重投影清掉 session 也要响)。
      // 157 G4 / P3:回执带「撤销」(= 退回随记,同桌面)与「去看看」(切到任务面落到那张卡)。
      // 0043:落默认看板(用户拍 ④;core 解析)。
      void run((space) => promoteNoteToTask(space, item.id, item.content), {
        onCommitted: () => promotedReceipt(item.id, t("cardpanel.promotedShort")),
      });
      return;
    }
    case "tagnew": {
      const title = session.tagDraft.trim();
      if (!title) {
        showError(t("cardpanel.tagNameRequired"));
        return;
      }
      // 这一张上已经打着同名(不分大小写)的那一枚:不写库,照实说已打上(165 走查时撞到:core 复用那一枚后再挂一次撞 UNIQUE,
      // 报「这次改动和已有的数据对不上」—— 人只是又打了一遍同一个名字)。
      const on = item.topics.find((x) => x.title.toLowerCase() === title.toLowerCase());
      if (on) {
        session.tagDraft = "";
        deps.onDraftClosed();
        renderPanel(card);
        showBar(t("topics.addedExisting", { name: on.title }), true);
        return;
      }
      const task = isTaskStage(item.stage);
      // 165 / W5 A20:建成了说一声(此前一声不吭,看不出挂上没有)。同名(不分大小写)的标签已在时 core 复用那一枚、不另建
      // ⇒ 按回来的 id 认:是开面时就有的那枚 = 只是打上了,别说「已建」。
      const known = new Map(session.topics.map((x) => [x.id, x.title]));
      let topicId: string | null = null;
      void run(
        async (space) => {
          topicId = task
            ? await addTaskTopicByTitle(space, item.id, title)
            : await fileNoteToTopic(space, item.id, null, title);
        },
        {
          onCommitted: () => {
            const had = topicId !== null ? known.get(topicId) : undefined;
            showBar(had !== undefined ? t("topics.addedExisting", { name: had }) : t("topics.createdAdded", { name: title }), true);
          },
          afterSession: () => {
            session.tagDraft = ""; // 挂上了才清草稿 = 草稿收场,补被延后的刷新
            deps.onDraftClosed();
            void refreshTopics(session, getCurrentSpace());
          },
          anchorPanel: true,
        },
      );
      return;
    }
    case "due-clear":
      commitDue(session, null);
      return;
    case "due-pick":
      clearConfirm();
      openDatePick(item.due_on, {
        onPick: (day) => commitDue(session, day),
        onClear: () => commitDue(session, null),
      });
      return;
    case "del": {
      // 157 G4 / P2:随记一点即删 + 6 s 撤销(进回收站找得回,同桌面与 user-guide)。
      // 902(用户拍 R3):看板卡片同一形 —— 不再先问(此前任务两拍),直接进回收站 + 同一条带「撤销」的回执。
      {
        // 按现行条目分流(远端可能已翻 stage:灵感→任务),不用开面时的快照。
        const cur = deps.getItem(session.id);
        if (!cur) return;
        const task = isTaskStage(cur.stage);
        void run((space) => (task ? archiveTask(space, cur.id) : archiveNote(space, cur.id)), {
          // 操作型回执(§3.1):软删可逆,撤销=按删除那刻的 stage 分流捞回(同回收站
          // 「恢复」)。onCommitted 只在空间未换时被调 ⇒ 此刻 getCurrentSpace()=写时空间。
          onCommitted: () => {
            const space = getCurrentSpace();
            actionBar(t("cardpanel.deleted"), t("ui.undo"), () => {
              if (deps.isSwitching() || getCurrentSpace() !== space) return; // 换空间的旧撤销作废
              void (async () => {
                try {
                  await (task ? restoreTask(space, cur.id) : restoreNote(space, cur.id));
                } catch (err) {
                  showErr(err);
                  await deps.refresh();
                  return;
                }
                await deps.refresh();
                showUndone(); // 165 / W5 Q6
              })();
            });
          },
          afterSession: () => {
            setState(null);
          },
        });
      }
      return;
    }
    // 两拍类:第一拍弹底部固定确认条,第二拍在条上执行(onYes 复核 session 未变——
    // 期间换卡/收面/切空间的旧确认一律作废,不许作用到新语境)。
    case "revert": {
      const hasMeta = item.due_on !== null || item.priority !== null;
      confirmBar(
        hasMeta ? t("cardpanel.revertQMeta") : t("cardpanel.revertQ"),
        t("cardpanel.revertYes"),
        () => {
          if (state !== session || busy) return;
          // 146:卡离开任务面——回执指路,走 onCommitted(理由同 promote)。
          // 158 G2(W2 走查 A7 / WM-26):回执带「撤销」= 转回待办并把撤回时清掉的截止 / 优先级原样设回
          // (取值冻结在第二拍那一刻;不设回就不是完整的撤销,§3.1 那条「撤销 ≠ 完整恢复不配发」)。
          const cur = deps.getItem(item.id);
          if (!cur) return;
          const { content, due_on: due, priority: prio, stage: was } = cur;
          // 0043:撤销要转回**原来那块**看板的**原来那一列**(⛔ 不是默认看板)。只有落点列里的卡撤得回(入口按
          // landingOfStage 出),所以「回原列」= 那块看板的落点仍是撤回前那一列 —— 比较由 core `promote_back_to` 在
          // 写事务里做,落点在这之间被改了 / 看板删了 ⇒ 整笔拒、照实报,⛔ 别落到新落点还说「已撤销」(同桌面,883)。
          const home = boardOfStage(was);
          if (!home) throw new Error(`task ${item.id} is on column ${was}, which has no board`);
          void run((space) => revertTaskToInbox(space, item.id), {
            onCommitted: () => {
              const space = getCurrentSpace();
              actionBar(t("cardpanel.reverted"), t("ui.undo"), () => {
                if (deps.isSwitching() || getCurrentSpace() !== space) return; // 换空间的旧撤销作废
                void (async () => {
                  try {
                    await promoteBackTo(space, item.id, content, home.id, was);
                    if (due !== null) await setTaskDue(space, item.id, due);
                    if (prio !== null) await setTaskPriority(space, item.id, prio);
                  } catch (err) {
                    showErr(err);
                    await deps.refresh();
                    return;
                  }
                  await deps.refresh();
                  showUndone(); // 165 / W5 Q6
                })();
              }, { label: t("cardpanel.goSee"), on: () => deps.focusCard(item.id) }); // 165:回执不再写「在底栏「随记」里」(平板 / 横放没有底栏),去向交给「去看看」
            },
          });
        },
      );
      return;
    }
    case "seal":
      // 158 G3 / Q3(X-03 / WM-28):单张归档一点即归 + 6 s 撤销(同桌面;此前要先确认)。「全部归档」那枚才问一次。
      {
        void run((space) => sealTask(space, item.id), {
          // 操作型回执(§3.1):归档可取消(unseal 回 done),撤销=一点回来,
          // 不用去归档册再走一遍「取消归档」。space 取法同 del。
          onCommitted: () => {
            const space = getCurrentSpace();
            actionBar(t("cardpanel.sealed"), t("ui.undo"), () => {
              if (deps.isSwitching() || getCurrentSpace() !== space) return; // 换空间的旧撤销作废
              void (async () => {
                try {
                  await unsealTask(space, item.id);
                } catch (err) {
                  showErr(err);
                  await deps.refresh();
                  return;
                }
                await deps.refresh();
                showUndone(); // 165 / W5 Q6
              })();
            });
          },
          afterSession: () => {
            setState(null);
          },
        });
      }
      return;
    case "copy":
      // 158 G3 / Q11(WM-29):复制这张卡的文字(同桌面卡片的「复制」);不是业务写,面板原样留着。
      void writeClipboard(item.content).then(
        () => showBar(t("cardpanel.textCopied"), true),
        (err) => showBar(t("cardpanel.copyLinkFailed", { error: errDetail(err) })),
      );
      return;
  }
}

/** 写截止的单一写口(月历层的「确定」/「清除」与那一排上的「清除」共用;`next` null = 清)。
 *  层收掉到这里之间面板可能已经换了卡 / 收了面(返回键、远端删了这条)⇒ 按 session 判弃;锁定期不受理写(146 实现审 M1)。
 *  选的就是现在那天 = 没改:不写、不出回执,照「选完回主面」收场。 */
function commitDue(session: PanelState, next: string | null): void {
  if (state !== session || busy || deps.isSwitching() || deps.isCaptureSaving()) return;
  const before = deps.getItem(session.id)?.due_on ?? null;
  if (before === next) {
    setMode(session, "actions");
    const c = currentCard();
    if (c) renderPanel(c);
    return;
  }
  void run((space) => setTaskDue(space, session.id, next), {
    onCommitted: () => dueReceipt(session.id, before, next),
    afterSession: () => setMode(session, "actions"), // 选完就回主面(同状态/优先级)
  });
}

// ---- 截止 / 优先级的回执与撤销(165 / W5 Q5 ★①,查到手机同病)----------------------------------------
// 规范原则 2「每个写操作要么确认、要么能撤销」:换列、归档有「已… 撤销」,同一张操作面上改截止、改优先级却什么都不说、也撤不回。
// ⇒ 改完出一条「已设截止 …」/「已设优先级 …」带【撤销】;撤销 = **再写一次旧值**(截止 / 优先级是卡的字段,不进编辑历史 ——
// core `task::set_due` / `set_priority` 只记 oplog 字段改动,不落版本 ⇒ 撤销不会多出一版,也没有哪一版要抹)。
// ⚠ 旧值是改之前那一刻屏上快照里的值;撤销窗口(6 s)里别处又改了它,撤销照样写回旧值(同撤回为随记的撤销那一形)。

/** 截止日 `YYYY-MM-DD` → 「11月8日」(跨年带年);回执里用,⛔ 不用胶囊那种「7 天后」—— 回执说的是设成了哪一天。 */
function dueDayText(due: string): string {
  const [y, m, d] = due.split("-").map(Number);
  return y === new Date().getFullYear() ? t("ui.dayMonthDay", { m, d }) : t("ui.dayYearMonthDay", { y, m, d });
}

function dueReceipt(id: string, before: string | null, after: string | null): void {
  if (before === after) return;
  const space = getCurrentSpace();
  actionBar(after === null ? t("board.undoDueCleared") : t("board.undoDue", { day: dueDayText(after) }), t("ui.undo"), () =>
    undoField(space, () => setTaskDue(space, id, before)),
  );
}

function priorityReceipt(id: string, before: 1 | 2 | 3 | null, after: 1 | 2 | 3 | null): void {
  if (before === after) return;
  const space = getCurrentSpace();
  const label = PRIORITIES.find((p) => p.key === after)!.label;
  actionBar(after === null ? t("board.undoPriorityCleared") : t("board.undoPriority", { p: label }), t("ui.undo"), () =>
    undoField(space, () => setTaskPriority(space, id, before)),
  );
}

function undoField(space: string, op: () => Promise<unknown>): void {
  if (deps.isSwitching() || getCurrentSpace() !== space) return; // 换空间的旧撤销作废
  void (async () => {
    try {
      await op();
    } catch (err) {
      showErr(err);
      await deps.refresh();
      return;
    }
    await deps.refresh();
    showUndone();
  })();
}

/** 标签新建草稿实时入 state(实现审 H1:真相在 state,重画从 state 画回)。
 *  ⚠ 正文草稿不在这条路上了 —— 它住编辑层,经 editHost.onInput 回来。 */
function onTimelineInput(e: Event) {
  const el = e.target as HTMLElement;
  if (!state || !el.matches("input.tagnew")) return;
  if (deps.isCaptureSaving()) {
    // 锁定期不受理新草稿(146 实现审 M1):tagDraft 变脏会把「记下」后的 refresh
    // 无限延后、新卡落不了 DOM——DOM 回写成 state,不留「看得见、state 没有」的假草稿。
    (el as HTMLInputElement).value = state.tagDraft;
    return;
  }
  state.tagDraft = (el as HTMLInputElement).value;
}

/** 编辑层的动作入口闸 —— 与 `onTimelineClick` 开头那三行**同一条判据**:写在飞 / 切换编排中 /
 *  「记下」在飞时,层上的一切动作整体拒(钮已是禁用态,但遮罩与缩略图不是)。
 *  ⛔ 打字不吃这道闸:草稿实时入 state 是正当的,禁它等于写在飞时把人打的字吞掉。 */
function editBlocked(): boolean {
  return busy || deps.isSwitching() || deps.isCaptureSaving();
}

/** 编辑层回调进来的那一头(层只管 DOM,写库/判弃/确认全在这边)。 */
const editHost: EditHost = {
  onInput: (text) => {
    if (!state || state.mode !== "edit") return;
    // 锁定期不受理新草稿(理由同 onTimelineInput):把框回写成 state,不留假草稿。
    if (deps.isCaptureSaving()) {
      paintEditSheet(editView());
      return;
    }
    state.editDraft = text;
  },
  onSave: () => {
    if (!editBlocked()) void saveEdit();
  },
  onCancel: () => {
    if (!editBlocked()) closeDraft();
  },
  onAddImage: () => {
    if (state && !editBlocked()) void addImages(state.id);
  },
  onPhoto: () => {
    if (state && !editBlocked()) void addPhoto(state.id);
  },
  onDeleteImage: (id) => {
    if (!editBlocked()) toggleDeleteEditImage(id);
  },
  onViewImage: (idx) => {
    const imgs = state?.editImages ?? [];
    if (idx >= 0 && idx < imgs.length) void openViewer(imgs, idx, true);
  },
  // 「改过没有」与 saveEdit 的同值判据**逐字同一条**(任务比 trim 后标题、随记比原字符串):
  // 两边分岔的话会出现「点遮罩被拦住、点保存却说没改」这种自相矛盾的回执。
  isDirty: () => {
    if (!state || state.editDraft === null) return false;
    const item = deps.getItem(state.id);
    if (!item) return false;
    if ((state.editDeletes?.size ?? 0) > 0) return true; // 标了删的图也是改动(148)
    return isTaskStage(item.stage)
      ? state.editDraft.trim() !== item.content
      : state.editDraft !== item.content;
  },
};

/** 卡内「新标签名」按回车 / 键盘右下那颗键 = 新建并打上(165 / W5 A20 / Q9;此前按了没反应也不说话,得去点那枚钮)。
 *  闸与 `onTimelineClick` 开头那几行同一条;IME 组合期的回车是上屏,不是提交(§3.3)。 */
function onTimelineKeydown(e: KeyboardEvent) {
  const el = e.target as HTMLElement;
  if (!el.matches("input.tagnew") || e.key !== "Enter" || e.isComposing) return;
  e.preventDefault();
  if (deps.isSwitching() || deps.isCaptureSaving() || busy || !state) return;
  const card = currentCard();
  if (card) handleAct("tagnew", card);
}

/** 「新标签名」框一获焦、键盘一起,把这一面(连同底下那枚「返回」)整个摆回键盘上方(165 / W5 A20:卡正好停在某一窄段时,
 *  页面只把框滚进来、框下面那排钮落在键盘后面)。等视口真缩了(原生侧 ime inset,527)再量;没等到 resize 就按时兜一次。 */
function onTimelineFocusIn(e: FocusEvent) {
  if (!(e.target as HTMLElement).matches?.("input.tagnew")) return;
  const reveal = (): void => revealPanel();
  window.addEventListener("resize", reveal, { once: true });
  window.setTimeout(() => {
    window.removeEventListener("resize", reveal);
    revealPanel();
  }, 450);
}

export function initCardPanel(d: Deps) {
  deps = d;
  const timeline = $("timeline");
  timeline.addEventListener("click", onTimelineClick);
  timeline.addEventListener("input", onTimelineInput);
  timeline.addEventListener("keydown", onTimelineKeydown);
  timeline.addEventListener("focusin", onTimelineFocusIn);
  let scrollQueued = false;
  const onScroll = (): void => {
    if (!state || scrollQueued) return;
    scrollQueued = true;
    requestAnimationFrame(() => {
      scrollQueued = false;
      collapseIfScrolledAway();
    });
  };
  window.addEventListener("scroll", onScroll, { passive: true });
  // 889:看板上滚的是列 / 看板本身,元素的 scroll 不冒泡 ⇒ 捕获阶段在时间轴上也收。
  timeline.addEventListener("scroll", onScroll, { capture: true, passive: true });
}
