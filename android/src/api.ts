// 全功能底座(119)的前端调用层:安卓壳业务命令的类型与包装,单一真相源。
// UI 各工序接线时从这里 import,不再手写 invoke 字符串。
// **豁免边界**:app 级/空间管理命令(join_space/activate_space/create_space/reset_space/
// rename_space/take_* 等,不收目标 space_id 或以空间为操作对象)不进本层,裸写在 main.ts
// ——「业务命令进层、空间管理留壳」是 119 的界定;此前两个文件头都写「一律」,与实践各说各话。
//
// 两条纪律(全部来自 117 五轮 codex 审的结论,勿回退):
// - **业务包装一律显式收 `space` 参数**(读写皆然)且**正常 resolve/reject**:调用方
//   显式带「点击/发起那一刻的空间」,响应回来自行判弃(`space !== getCurrentSpace()`
//   = 弃)。117 审出 sinvoke 的「永不决议」会毒化 single-flight 闸/pending 表
//   (refresh 在飞闸、取图去重表被悬挂 Promise 堵死),业务路不再用它。
// - `sinvoke`(自动注入当前空间 + 迟到响应永不决议)只留给**孤立的状态类读**
//   (sync_status/db_info——fire-and-forget 渲染,没有 finally/闸依赖)。
//
// currentSpace 影子(后端 foreground 的镜像)也在此:main.ts 切换/对账时写入,
// 所有读方(包括 main.ts 的判弃逻辑)从这里取。
import { invoke } from "./ipc";
import { t } from "./i18n";
import type { Board, BoardColumn } from "./columns";

export const MAIN_SPACE = "main";

let currentSpace = MAIN_SPACE;

/** 后端 foreground 的影子。只有切换编排/对账代码可以写(main.ts);业务代码只读。 */
export function getCurrentSpace(): string {
  return currentSpace;
}

export function setCurrentSpace(id: string): void {
  currentSpace = id;
}

// ---- 空间列表(picker / chip 共用;调用层单一真相源,main.ts 从此 import) ----------

export type SpaceInfo = { id: string; name: string | null; configured: boolean; current: boolean };

/** 空间展示名(main=默认空间;无名非 main 带 ID 尾缀——space-entry-plan §3.6:
 *  加入的空间可能源侧从未命名,多个无名空间必须可辨识)。 */
export function spaceLabel(s: { id: string; name: string | null }): string {
  return s.name ?? (s.id === MAIN_SPACE ? t("api.defaultSpace") : t("api.unnamedSpace", { id: s.id.slice(-4) }));
}

/** 全部空间(主库恒第一)。命令不带 space。 */
export const listSpaces = () => invoke<SpaceInfo[]>("list_spaces");

/** 给一条条目生成「复制链接」用的深链接(152;与桌面 `src/deeplink.ts::buildItemDeepLink`
 *  同形,消费在 main.ts 的 pullDeepLink)。空间已配同步 → `acc=` 账户号(发到别的设备也能开);
 *  否则 `space=` 空间 id(只本机可解,不假装能开)。账户号取 sync_status —— 手机的
 *  SpaceInfo 不带它。 */
export async function itemDeepLink(space: string, itemId: string): Promise<string> {
  const s = await invoke<{ account_id: string | null }>("sync_status", { spaceId: space });
  const key = s.account_id ? `acc=${encodeURIComponent(s.account_id)}` : `space=${encodeURIComponent(space)}`;
  return `zhujian://open?${key}&item=${encodeURIComponent(itemId)}`;
}

/** 状态类读的统一入口:注入当前 spaceId;响应回来时空间已切换 = 迟到响应,连同
 *  错误一起丢弃(永不决议)。⚠ 业务读写不走它(见文件头纪律),别扩大使用面。 */
export function sinvoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const space = currentSpace;
  return invoke<T>(cmd, { ...args, spaceId: space }).then(
    (r) => (currentSpace === space ? r : new Promise<T>(() => {})),
    (e: unknown) => (currentSpace === space ? Promise.reject(e) : new Promise<T>(() => {})),
  );
}

// ---- 类型(与安卓壳 lib.rs 的 DTO 逐字段一致;后者又与桌面壳同形) ----------------

// 值域钉死在类型上(codex 119 一审 L1):**优先级 / 搜索视图词**写错在 tsc 就死,不等真机
// 才被 Rust 拒;词汇表与 core 的 CHECK 约束同源。
// ⛔ **stage 那两枚已经不在这条规矩里了**,见下:
// ⭐ **B-f 第 1 段起 stage 不再是闭集**:`items.stage` 指向 `board_column` 一行的身份,
// 任务列可由用户增删改名(board-columns-plan)⇒ 这里**不能**再写成四值联合。
// ⚠ 119 一审 L1 当年靠这个联合做编译期穷尽检查,那道保险随之失效 —— 换来的守卫是
// `columns.ts` 那个唯一登记处:凡「这是不是任务列 / 它叫什么 / 能不能落卡」一律问它,
// 查不到就**响亮抛**(不写兜底)。⛔ 别为了找回 tsc 那道检查把四值表抄回来。
export type TaskStatus = string;
export type IdeaStage = "inbox" | "filed";
/** items.stage(时间轴行原样透传;值域 = board_column 的 id)。 */
export type ItemStage = string;
/** 搜索命中的视图词汇(repo::view_status)。 */
export type SearchStatus = "inbox" | "processed" | "doc" | "task" | "archived" | "sealed";
export type TaskPriority = 1 | 2 | 3;

export type TopicItem = { id: string; title: string; color: string | null };
/** 一张配图:取字节用的 id +「图N」编号(core `repo::ImageRef`)。 */
export type ImageMeta = { id: string; seq: number };
export type TimelineItem = {
  id: string;
  content: string;
  created_at: string;
  stage: ItemStage;
  /** 主归属(0042,core 的单一定义;时间轴只有活条目 ⇒ 三值之一)。⭐ 分桶一律按它,
   *  ⛔ 别再凭 stage 推「非任务就是随记」(longform-plan §1)。 */
  kind: "idea" | "doc" | "task";
  /** 任务行的当前真值(卡片面板直读,不另拼 list_tasks);灵感行恒 null。 */
  due_on: string | null;
  priority: TaskPriority | null;
  /** 完成时刻(RFC3339,0030 done_at):done 行据它显示「完成于」;灵感/未完成行 null。 */
  done_at: string | null;
  /** 出生设备(0033 born_device),null = 未知(0033 前的存量行)。经 identity.ts 翻成
   *  署名 chip;只在「不是本机」且「那台起过别名」时显。 */
  born_device: string | null;
  /** 卡片颜色标记(0040 items.color):`#RRGGBB` 或 null = 无色。经 ui.ts::cardTint 画淡底(用户面 110)。 */
  color: string | null;
  /** 改过没有(157 G4 / P5,core `repo::revised_sql`):卡上标「改过」。 */
  revised: boolean;
  topics: TopicItem[];
  images: ImageMeta[];
};
/** 统一回收站的一行(stage=冻结在入站前的原 stage;archived_at=删除时间轴)。 */
export type TrashItem = {
  id: string;
  content: string;
  created_at: string;
  archived_at: string;
  stage: ItemStage;
  /** 卡片颜色标记(0040),同 TimelineItem.color。 */
  color: string | null;
  /** 长文标记(0042):回收站保留长文属性,只拿它画「长文」小标(还原后它回的是长文)。 */
  doc_at: string | null;
  topics: TopicItem[];
  /** 它自己的配图(宿主进回收站时图不算删,还原后都在)。 */
  images: ImageMeta[];
};
/** 一条灵感(回收站行冻结在入站前的 stage)。 */
export type IdeaItem = {
  id: string;
  content: string;
  created_at: string;
  stage: IdeaStage;
  /** 长文标记(0042):`listDocs` 恒非空,活跃随记恒 null。 */
  doc_at: string | null;
  /** 现在这一版写成的那一刻(历史目录里最新那一版被换下的时刻);没改过 = null。 */
  revised_at: string | null;
  topics: TopicItem[];
};
/** 一张看板卡(title=content、status=stage 的桌面前端契约)。 */
export type TaskItem = {
  id: string;
  title: string;
  status: TaskStatus;
  due_on: string | null;
  priority: TaskPriority | null;
  sealed_at: string | null;
  /** 完成时刻(RFC3339,0030 done_at),null = 未知老卡。归档册按 done_at ?? sealed_at
   *  显示/排序(完成日优先)。只增不清。 */
  done_at: string | null;
  /** 卡片颜色标记(0040),同 TimelineItem.color;归档册画它。 */
  color: string | null;
  topics: TopicItem[];
};
export type TopicNoteItem = { id: string; content: string; created_at: string };
export type TopicTreeItem = {
  id: string;
  title: string;
  color: string | null;
  /** 手动排序键(0031 frindex)或 null=未定序——标签管理面据它排序/拖动定位。 */
  position: string | null;
  /** 标签类型自由文本(0031)或 null=无类型。 */
  kind: string | null;
  /** 挂这枚标签的活跃随记(0042 起不含长文)。 */
  notes: TopicNoteItem[];
  /** 挂这枚标签的长文(0042;随记 / 长文 / 任务三类互斥)。 */
  docs: TopicNoteItem[];
};
export type SearchHitItem = {
  id: string;
  content: string;
  created_at: string;
  status: SearchStatus;
  topics: string[];
  /** true = 当前正文里没凑齐所有词、只在改过的旧版本里凑齐(W3 A4,core `repo::SearchHit`;壳 `mobile/src/shell.rs`
   *  213e3c7a 起恒带)。卡上画的是现在的正文 ⇒ 里面没有那个词、不标红,得另说一声(panes.ts renderHits)。 */
  history_only: boolean;
  /** 只在回收站命中(`status === "archived"`)上有值:还原后回哪一类(core `repo::trash_kind`,W3 Q12);其余 null。
   *  213e3c7a 起命令面恒带 ⇒ 回收站命中缺它 = 契约断了,渲染处响亮抛(不猜)。 */
  trash_kind: "task" | "doc" | "idea" | null;
};
/** 编辑历史目录的一版(longform-plan §4):只有元数据,⛔ 不带正文 —— 点开才经 revisionTexts 取。 */
export type RevisionMeta = { revision_id: number; archived_at: string; chars: number };
export type RevisionCatalog = { entries: RevisionMeta[]; total: number; has_more: boolean };
/** 版本选择:当前正文 / 最新一版历史(= 上一版,与 current 同快照解析)/ 指定的一版。 */
export type VersionPick = "current" | "latest" | { rev: number };
export type VersionText = { revision_id: number | null; archived_at: string | null; content: string };
export type IdeaStats = { captured_week: number; born_inbox: number; converted: number };

// ---- 读(显式 space;调用方自行判弃迟到响应) ------------------------------------

export const listTimeline = (space: string) =>
  invoke<TimelineItem[]>("list_timeline", { spaceId: space });

/** 全部看板列(含已删的),已由 core 按 (position, id) 排好(B-f 第 1 段)。
 *  ⛔ 拿到之后交给 `columns.ts` 的 setColumns 统一登记,别在调用处自己解读。 */
export const listBoardColumns = (space: string) =>
  invoke<BoardColumn[]>("list_board_columns", { spaceId: space });

/** 全部看板(含已删的,收容区靠它说来处),core 已按 (position, id) 排好(0043)。
 *  ⛔ 同 listBoardColumns:交给 `columns.ts` 的 setBoards 统一登记;角色(落点 / 完成列)只读它给的。 */
export const listBoards = (space: string) => invoke<Board[]>("list_boards", { spaceId: space });

export const listIdeas = (space: string) => invoke<IdeaItem[]>("list_ideas", { spaceId: space });

/** 长文列表(0042):主归属 = 长文的全部活条目,最近成为长文的在前。 */
export const listDocs = (space: string) => invoke<IdeaItem[]>("list_docs", { spaceId: space });

/** 设备身份面(0033,identity-plan §2.3):本机是哪台 + 见过哪些设备(含别名)。
 *  ⚠ 名册口径是「见过的设备」,不是「当前在册的设备」。 */
export type DeviceIdentity = {
  this_device: string;
  devices: { device_id: string; alias: string | null }[];
};
export const deviceIdentity = (space: string) =>
  invoke<DeviceIdentity>("device_identity", { spaceId: space });

/** 起/改/清设备别名。alias 传 null 或空白 = 清名。**进同步**(与明暗/字号刻意不同)。 */
export const setDeviceAlias = (space: string, deviceId: string, alias: string | null) =>
  invoke<void>("set_device_alias", { spaceId: space, deviceId, alias });

/** 灵感回收站(archived_at 轴)。 */
export const listArchivedIdeas = (space: string) =>
  invoke<IdeaItem[]>("list_archived", { spaceId: space });

/** weekStart = 按本地周一 00:00 换算的 UTC RFC3339(后端从不算本地时间)。 */
export const ideaStats = (space: string, weekStart: string) =>
  invoke<IdeaStats>("idea_stats", { spaceId: space, weekStart });

/** 全局搜索(连历史、覆盖灵感/任务/回收站/归档册)。空词后端响亮拒。 */
export const searchNotes = (space: string, query: string) =>
  invoke<SearchHitItem[]>("search_notes", { spaceId: space, query });

/** 历史目录一页(新的在前);`before` = 上一页最后一条的 revision_id,null = 第一页。 */
export const listRevisions = (space: string, id: string, before: number | null) =>
  invoke<RevisionCatalog>("list_revisions", { spaceId: space, id, before });

/** 取两版全文,按给的顺序返回;版本不在 / 不属于这一条 / 条目已彻底删除 = 报错。 */
export const revisionTexts = (space: string, id: string, a: VersionPick, b: VersionPick) =>
  invoke<{ a: VersionText; b: VersionText }>("revision_texts", { spaceId: space, id, a, b });

export const listTasks = (space: string) => invoke<TaskItem[]>("list_tasks", { spaceId: space });

/** 统一回收站(灵感+任务合并,最近删除在前)。 */
export const listTrash = (space: string) => invoke<TrashItem[]>("list_trash", { spaceId: space });

export const listArchivedTasks = (space: string) =>
  invoke<TaskItem[]>("list_archived_tasks", { spaceId: space });

export const listSealedTasks = (space: string) =>
  invoke<TaskItem[]>("list_sealed_tasks", { spaceId: space });

/** 成就册按看板分组的条数(core `board::sealed_counts_by_board`):**含已删看板**;`board_id = null` 那组 = 封存行的 stage
 *  不是任务列,如实单列、不并进任何看板。只有条数 > 0 的组(没出现 = 这块看板没有成就)。 */
export type SealedCount = { board_id: string | null; n: number };
export const sealedCountsByBoard = (space: string) =>
  invoke<SealedCount[]>("sealed_counts_by_board", { spaceId: space });

export const listTopics = (space: string) => invoke<TopicItem[]>("list_topics", { spaceId: space });

/** 按标签浏览(只含名下有灵感的标签)。 */
export const listTopicTree = (space: string) =>
  invoke<TopicTreeItem[]>("list_topic_tree", { spaceId: space });

/** 标签管理视图(含空标签)。 */
export const listTopicsFull = (space: string) =>
  invoke<TopicTreeItem[]>("list_topics_full", { spaceId: space });

export const listItemImages = (space: string, itemId: string) =>
  invoke<ImageMeta[]>("list_item_images", { spaceId: space, itemId });

/** 一张图的字节(`data:` URL)。全尺寸不小,取回后按需降采样、勿囤原图(117)。 */
export const getItemImage = (space: string, imageId: string) =>
  invoke<string>("get_item_image", { spaceId: space, imageId });

/** 后端缩略图响应(镜像 lib.rs `ThumbData`)。`thumb=false` = 本地派生表未命中、`url` 是
 *  全尺寸,该自己缩一次再回存(规格 token 不出 core,前端不碰)。 */
export type ThumbData = { url: string; thumb: boolean };

/** 一张图的**缩略图**(0032 派生表;命中只过来几 KB,未命中回退全尺寸)。 */
export const getItemThumb = (space: string, imageId: string) =>
  invoke<ThumbData>("get_item_thumb", { spaceId: space, imageId });

/** 回存算好的缩略图(惰性填充)。失败无害 —— 下次再算,调用方 catch 掉即可。 */
export const putItemThumb = (space: string, imageId: string, dataB64: string) =>
  invoke<void>("put_item_thumb", { spaceId: space, imageId, dataB64 });

// ---- 写(显式 space = 「点击那一刻看到的空间」;后端 coord 复核,切换中响亮拒) ----

export const captureIdea = (space: string, content: string) =>
  invoke<string>("capture_idea", { spaceId: space, content });

/** 新建一篇长文(同一事务 create 随记 + set doc_at),返回新 id。 */
export const captureDoc = (space: string, content: string) =>
  invoke<string>("capture_doc", { spaceId: space, content });

/** 展开成长文(`on = true`)/ 收回随记(`on = false`):只翻 doc_at,不进编辑历史。 */
export const setDoc = (space: string, id: string, on: boolean) =>
  invoke<void>("set_doc", { spaceId: space, id, on });

/** 记一条待办:落 `boardId` 那块看板的落点列首(0043;null = 默认看板)。 */
export const captureTodo = (space: string, content: string, boardId: string | null) =>
  invoke<string>("capture_todo", { spaceId: space, content, boardId });

/** 勾「标完成」:流转到卡所在看板**解析后的完成列**(纯分类看板 core 拒,UI 本就不出勾)。 */
export const completeTask = (space: string, id: string) =>
  invoke<void>("complete_task", { spaceId: space, id });

/** 编辑条目正文(全 stage;旧版本自动入历史)。 */
export const editNote = (space: string, id: string, content: string) =>
  invoke<void>("edit_note", { spaceId: space, id, content });

/** 灵感删除 = 进回收站。 */
export const archiveNote = (space: string, id: string) =>
  invoke<void>("archive_note", { spaceId: space, id });

export const restoreNote = (space: string, id: string) =>
  invoke<void>("restore_note", { spaceId: space, id });

/** 彻底删除(仅回收站内;UI 须二次确认)。 */
export const purgeNote = (space: string, id: string) =>
  invoke<void>("purge_note", { spaceId: space, id });

/** 清空灵感回收站,返回删除条数。 */
export const purgeArchived = (space: string) =>
  invoke<number>("purge_archived", { spaceId: space });

/** 灵感转待办(翻 stage 零副本)。返回任务 id。`boardId` = 「放进看板」点名那块(null = 默认看板)。 */
export const promoteNoteToTask = (space: string, id: string, title: string, boardId: string | null = null) =>
  invoke<string>("promote_note_to_task", { spaceId: space, id, title, boardId, expectedColumn: null });

/** 「撤回为随记」的**撤销**:转回原来那块看板,且只在它的落点仍是撤回前那一列时才转 —— 否则 core 在写事务里拒、
 *  什么都不写(core `promote_back_to`;⛔ 别在前端先读再发,那不原子 —— 883 codex 实现审二轮 M1)。 */
export const promoteBackTo = (space: string, id: string, title: string, boardId: string, expectedColumn: string) =>
  invoke<string>("promote_note_to_task", { spaceId: space, id, title, boardId, expectedColumn });

/** 跨看板挪卡:落对方看板的落点列首;收容区里的卡也走这条出来(0043,用户拍 ⑥)。 */
export const moveTaskToBoard = (space: string, id: string, boardId: string) =>
  invoke<void>("move_task_to_board", { spaceId: space, id, boardId });

/** 待办撤回为灵感(仅卡所在看板的落点列)。 */
export const revertTaskToInbox = (space: string, id: string) =>
  invoke<void>("revert_task_to_inbox", { spaceId: space, id });

/** 给灵感挂标签:topicId 与 newTitle 二选一。返回标签 id。 */
export const fileNoteToTopic = (
  space: string,
  id: string,
  topicId: string | null,
  newTitle: string | null,
) => invoke<string>("file_note_to_topic", { spaceId: space, id, topicId, newTitle });

/** 摘掉灵感的一个标签(幂等;摘掉最后一个会把「已整理」退回「未归类」)。 */
export const removeNoteTopic = (space: string, id: string, topicId: string) =>
  invoke<void>("remove_note_topic", { spaceId: space, id, topicId });

/** 新建任务(生而 todo、置列首;可带截止/优先级/标签)。返回 id。 */
export const createTask = (
  space: string,
  title: string,
  dueOn: string | null,
  priority: number | null,
  topicId: string | null,
) => invoke<string>("create_task", { spaceId: space, title, dueOn, priority, topicId });

export const renameTask = (space: string, id: string, title: string) =>
  invoke<void>("rename_task", { spaceId: space, id, title });

/** 任务换列。 */
export const updateTaskStatus = (space: string, id: string, to: TaskStatus) =>
  invoke<void>("update_task_status", { spaceId: space, id, to });

/** 拖动排序(无过滤强契约路;orderedIds = 目标列完整新序,baseTargetIds = 拖前序)。 */
export const reorderTask = (
  space: string,
  id: string,
  fromStatus: TaskStatus,
  toStatus: TaskStatus,
  baseTargetIds: string[],
  orderedIds: string[],
) =>
  invoke<void>("reorder_task", { spaceId: space, id, fromStatus, toStatus, baseTargetIds, orderedIds });

/** 过滤视图下的拖动排序(可见子集,后端 visible-merge)。 */
export const reorderTaskVisible = (
  space: string,
  id: string,
  fromStatus: TaskStatus,
  toStatus: TaskStatus,
  baseVisibleIds: string[],
  visibleAfter: string[],
) =>
  invoke<void>("reorder_task_visible", {
    spaceId: space,
    id,
    fromStatus,
    toStatus,
    baseVisibleIds,
    visibleAfter,
  });

/** 设/清截止日(`YYYY-MM-DD` 本地日历日,null=清)。 */
export const setTaskDue = (space: string, id: string, dueOn: string | null) =>
  invoke<void>("set_task_due", { spaceId: space, id, dueOn });

/** 设/清优先级(1/2/3=低/中/高,null=未设)。 */
export const setTaskPriority = (space: string, id: string, priority: TaskPriority | null) =>
  invoke<void>("set_task_priority", { spaceId: space, id, priority });

export const addTaskTopic = (space: string, id: string, topicId: string) =>
  invoke<void>("add_task_topic", { spaceId: space, id, topicId });

/** 按标题给任务挂标签(同名复用、缺则新建,原子)。返回标签 id。 */
export const addTaskTopicByTitle = (space: string, id: string, title: string) =>
  invoke<string>("add_task_topic_by_title", { spaceId: space, id, title });

export const removeTaskTopic = (space: string, id: string, topicId: string) =>
  invoke<void>("remove_task_topic", { spaceId: space, id, topicId });

/** 任务删除 = 进回收站。 */
export const archiveTask = (space: string, id: string) =>
  invoke<void>("archive_task", { spaceId: space, id });

export const restoreTask = (space: string, id: string) =>
  invoke<void>("restore_task", { spaceId: space, id });

/** 彻底删除(仅回收站内;UI 须二次确认)。 */
export const purgeTask = (space: string, id: string) =>
  invoke<void>("purge_task", { spaceId: space, id });

/** 清空任务回收站,返回删除条数。 */
export const purgeArchivedTasks = (space: string) =>
  invoke<number>("purge_archived_tasks", { spaceId: space });

/** 已完成任务入成就册(可查不可删)。 */
export const sealTask = (space: string, id: string) =>
  invoke<void>("seal_task", { spaceId: space, id });

/** 一键归档 `boardId` 那块看板的完成列,返回条数(0043:按看板;没有完成列 core 拒)。 */
export const sealDoneTasks = (space: string, boardId: string) =>
  invoke<number>("seal_done_tasks", { spaceId: space, boardId });

/** 取消归档:回看板「已完成」列末尾。 */
export const unsealTask = (space: string, id: string) =>
  invoke<void>("unseal_task", { spaceId: space, id });

/** 新建标签。返回 id。 */
export const createTopic = (space: string, title: string) =>
  invoke<string>("create_topic", { spaceId: space, title });

// ⚠ 下面这几个标签写包装里,**颜色 / 删除 / 合并三个至今 UI 端无调用点**:190/258 拍板
// 「重命名/删除/合并/颜色仍只桌面有(克制,不搬)」,包装是 119 命令面 1:1 搬运时随
// Rust 命令带进来的、留作命令面对称。日后要做入口直接接线;巡查双端能力对齐时别把
// 它们误读成「已具备入口、只差接线」,也别当死代码删(有主的登记项)。
// ⭐ **514 起 `updateTopic` 不在此列了** —— 用户 2026-08-28 拍板「只做重命名」,
// 标签面点名字即改名(`topics.ts`)。⛔ **别顺手把另外三个也接上**:删除与合并是
// **破坏性且合并不可撤**,搬到触屏上要重想确认形 = 新造动作表(backlog 用户面 44)。
/** 标签改名(514 起安卓也有入口:标签面点名字)。 */
export const updateTopic = (space: string, id: string, title: string) =>
  invoke<void>("update_topic", { spaceId: space, id, title });

/** 设/清标签颜色(`#RRGGBB`,null=清)。 */
export const setTopicColor = (space: string, id: string, color: string | null) =>
  invoke<void>("set_topic_color", { spaceId: space, id, color });

/** 删标签(条目本身不动)。 */
export const deleteTopic = (space: string, id: string) =>
  invoke<void>("delete_topic", { spaceId: space, id });

/** 合并标签(来源并入目标,可顺带改名)。返回目标 id。 */
export const mergeTopics = (
  space: string,
  sourceIds: string[],
  targetId: string,
  newTitle: string | null,
) => invoke<string>("merge_topics", { spaceId: space, sourceIds, targetId, newTitle });

/** 标签手动重排(0031):把 id 挪到 prevId(null=列首)与 nextId(null=列尾)之间。 */
export const reorderTopic = (
  space: string,
  id: string,
  prevId: string | null,
  nextId: string | null,
) => invoke<void>("reorder_topic", { spaceId: space, id, prevId, nextId });

/** 设/清标签类型自由文本(0031;null=清)。 */
export const setTopicKind = (space: string, id: string, kind: string | null) =>
  invoke<void>("set_topic_kind", { spaceId: space, id, kind });

/** 挂一张图(dataB64 = 字节的 base64)。返回它的 id 与「图N」编号。 */
export const addItemImage = (space: string, itemId: string, mime: string, dataB64: string) =>
  invoke<ImageMeta>("add_item_image", { spaceId: space, itemId, mime, dataB64 });

/** 删一张图 = 进回收站(用户面 149;编号照占,可还原回原号)。 */
export const deleteItemImage = (space: string, imageId: string) =>
  invoke<void>("delete_item_image", { spaceId: space, imageId });

/** 回收站里的已删配图,按宿主归组(core `repo::RemovedImageGroup`,两壳契约同源)。 */
export type RemovedImage = ImageMeta & { removed_at: string };
export type RemovedGroup = { item_id: string; stage: string; content: string; images: RemovedImage[] };
/** 手机一屏回收站取全部(`"all"`);桌面两页才分灵感 / 任务。 */
export const listRemovedImages = (space: string) =>
  invoke<RemovedGroup[]>("list_removed_images", { spaceId: space, scope: "all" });
/** 从回收站还原一张图,回到原编号。 */
export const restoreItemImage = (space: string, imageId: string) =>
  invoke<void>("restore_item_image", { spaceId: space, imageId });
/** 回收站里彻底删除一张图(只收已删的图)。 */
export const purgeItemImage = (space: string, imageId: string) =>
  invoke<void>("purge_item_image", { spaceId: space, imageId });

// ---- 条目留言(identity-plan §4,0035;命令面 315 已备好,这里是第③笔的调用层) -----
//
// 两个类型是 core `comments::Comment` / `CommentPage` 的镜像(两壳都直接返回 core 的类型,
// 故全仓只有桌面 `src/item-comments.ts` 与这里两份 TS 抄写,字段名即 Rust 字段名)。

export type Comment = {
  id: string;
  content: string;
  created_at: string;
  /** 出生设备,null = 作者未知(唯一来源是跨空间搬迁 §4.5)。经 identity.ts 的
   *  `authorLabel` 翻成人话——口径与卡片署名 chip 刻意不同,见那里。 */
  born_device: string | null;
};

/** 一页留言(最近优先)。`next_cursor` 是 `(created_at, id)` 元组,serde 序列化成数组
 *  ——原样收下、原样传回,前端不解释它的内部结构。 */
export type CommentPage = {
  rows: Comment[];
  next_cursor: [string, string] | null;
  has_more: boolean;
};

/** 写一条留言。四道校验(非空 / 200 KiB / 宿主在 / 500 软闸)全在后端,前端不预判。 */
export const addItemComment = (space: string, itemId: string, content: string) =>
  invoke<string>("add_item_comment", { spaceId: space, itemId, content });

/** 销毁一条留言(**不进回收站**;UI 两拍确认兜)。行不在 = 幂等 no-op。 */
export const deleteItemComment = (space: string, id: string) =>
  invoke<void>("delete_item_comment", { spaceId: space, id });

/** 一页留言。cursor = 上一页的 next_cursor,null = 第一页。 */
export const listItemComments = (
  space: string,
  itemId: string,
  cursor: [string, string] | null,
) => invoke<CommentPage>("list_item_comments", { spaceId: space, itemId, cursor });

/** core `comments::CommentBadge` 的镜像(0038:留言数 + 有没有本机没看过的)。 */
export type CommentBadgeInfo = { n: number; unread: boolean };

/** 每条目徽章聚合(留言数 + 未读):一次聚合读,零留言的条目不在返回里。 */
export const itemCommentCounts = (space: string) =>
  invoke<Record<string, CommentBadgeInfo>>("item_comment_counts", { spaceId: space });

/** 推进一条条目的留言已读水位(0038,留言层第一页渲染成功后调)。纯本地簿记,
 *  不发 op;后端「全部同步」相位下会静默跳过,下次开层再推,无损。 */
export const markItemCommentsSeen = (space: string, itemId: string, seenId: string) =>
  invoke<void>("mark_item_comments_seen", { spaceId: space, itemId, seenId });

// ---- 同步:创号 / 邀请(phone-space-plan,与桌面对称;写类命令显式 space、正常决议) ----

/** 创号结果:core 一旦提交,「已创建」就是事实;post-commit 阶段(目录刷新/上线 poke)
 *  的失败只在 post_commit_error 旁路报告,绝不把整条命令说成失败。不带任何密钥材料
 *  (曾经的 `recovery_code` 连同强制仪式整个拆掉,backlog 用户面 125)。 */
export type CreateAccountOutcome = {
  post_commit_error: string | null;
};

/** 创建同步账户(账户首台;open-signup 无感创号——账户 ULID 由 core 自生成,
 *  无码)。即使空间已切走也要把「已创建」与 post_commit_error 说出来:账户已提交是事实。 */
export const syncCreateAccount = (space: string, serverUrl: string) =>
  invoke<CreateAccountOutcome>("sync_create_account", { spaceId: space, serverUrl });

/** 出码结果:码与服务器地址同 runtime 原子取(实现审 M3——前端自己从状态缓存拼
 *  server_url,切空间窗口里会给出「新空间的码 + 旧空间的地址」)。 */
export type PairStartOutcome = { code: string; server_url: string };

/** 发起配对(老设备侧,出配对码)。出码页两项都要展示,对方两项都要填。超时
 *  所有权在 core(开槽 15s/码 TTL 10 分钟)。 */
export const syncPairStart = (space: string) =>
  invoke<PairStartOutcome>("sync_pair_start", { spaceId: space });

/** 应码配对(新设备侧,输入对方出的码;同一流程的另一半,与 syncPairStart 并排)。 */
export const syncPairJoin = (space: string, serverUrl: string, code: string) =>
  invoke<void>("sync_pair_join", { spaceId: space, serverUrl, code });

// ---- 跨空间移动(cross-space-move-plan §2.7 安卓入口;镜像桌面 src/space.ts) ----

/** 移动结果五分道(core::move_item::MoveResult 的 JSON 镜像;字段名由 core 的
 *  move_result_serde_contract 测试钉死,谁改 Rust 变体名那测即红)。UI 按 outcome
 *  分道:moved 卡离场;copied_but_source_* 保留源卡+登记;两预检拒各有话术。 */
export type MoveResult =
  | { outcome: "moved"; new_id: string; source_already_gone: boolean }
  | { outcome: "copied_but_source_kept"; new_id: string; reason: string }
  | { outcome: "copied_but_source_unconfirmed"; new_id: string; error: string }
  | { outcome: "images_pending"; count: number }
  | { outcome: "dangling_refs"; seqs: number[] };

/** 把 sourceSpaceId 的一条条目移进 targetSpaceId。**刻意用 raw invoke、不走 sinvoke
 *  决议丢弃包装**——移动期间切走空间的话,sinvoke 把响应变永不决议,部分成功(目标
 *  已建)就永远写不进登记、诱导用户重跑造第二份(桌面二审教训)。这里恒决议,迟到
 *  语义由调用方按登记处理。 */
export const moveItemToSpace = (sourceSpaceId: string, targetSpaceId: string, itemId: string) =>
  invoke<MoveResult>("move_item_to_space", {
    spaceId: sourceSpaceId,
    targetSpaceId,
    itemId,
  });

// 部分成功登记(kept/unconfirmed = 目标已建、源仍在/未知):这个事实独立于任何 DOM——
// 取消、重画、切空间、重启都不能让它消失,否则用户重跑造第二份。localStorage 持久化,
// 键 `${源空间}/${itemId}`,值 = 给用户看的原话。
const MOVE_PARTIAL_KEY = "zhujian.move-partial";

function loadMovePartials(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(MOVE_PARTIAL_KEY) ?? "{}") as Record<string, string>;
  } catch {
    return {};
  }
}

export function movePartialMark(spaceId: string, itemId: string, message: string): void {
  const m = loadMovePartials();
  m[`${spaceId}/${itemId}`] = message;
  localStorage.setItem(MOVE_PARTIAL_KEY, JSON.stringify(m));
}

export function movePartialNote(itemId: string, spaceId = getCurrentSpace()): string | null {
  return loadMovePartials()[`${spaceId}/${itemId}`] ?? null;
}

export function movePartialClear(itemId: string, spaceId = getCurrentSpace()): void {
  const m = loadMovePartials();
  delete m[`${spaceId}/${itemId}`];
  localStorage.setItem(MOVE_PARTIAL_KEY, JSON.stringify(m));
}

/** 移动目标的可辨识标签:重名空间(多端并发合法产物)必须能分清——main 缀
 *  「(默认空间)」、其余缀 ULID 尾 6 位;选错目标 = 源条目与编辑历史白删,不能让
 *  用户对两个一样的按钮赌运气。不重名时就是 spaceLabel 原样。 */
export function distinctSpaceLabels(list: SpaceInfo[]): Map<string, string> {
  const count = new Map<string, number>();
  for (const s of list) {
    const base = spaceLabel(s);
    count.set(base, (count.get(base) ?? 0) + 1);
  }
  return new Map(
    list.map((s) => {
      const base = spaceLabel(s);
      if ((count.get(base) ?? 0) <= 1) return [s.id, base] as const;
      const tail = s.id === MAIN_SPACE ? t("api.mainSuffix") : ` · ${s.id.slice(-6)}`;
      return [s.id, `${base}${tail}`] as const;
    }),
  );
}
