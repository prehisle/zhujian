// 标签管理面(190,安卓精简版):标签列表 + 触摸拖排序(1c)+ 点类型入口(kind)
// + **父子层级(user-44 第六刀)**:`父/子` 前缀分组 —— 子标签收进父行下方一组、只显后缀,
//   父行右侧一枚箭头折叠该组。⭐ 它补的是**这一端自己的不一致**:同一台手机上,筛选条
//   (`filter.ts`)早就分父子、能折叠,标签管理面却把同一批标签摊成一串平铺全名。
//   分组规则不在本文件里 —— 直接 import `filter.ts::groupPills`(本端唯一的一份),
//   ⛔ 别抄第四份(仓里已有三份,`check-filter-parity` 同压)。语义仍是平的:分组只影响
//   排版,改名 / 合并 / 删除 / 计数 / 展开面一律按全名与 id 走,一个字都不感知层级。
// + **点名字改名(514)** + **点色点改颜色 + 面头「新建标签」(user-44 第二刀)**
// + **删除(user-44 第三刀)**:改名态里第三枚「删除」→ 底部全局两拍确认条(cardpanel 同律,
//   不新造确认形)。core 语义 = 只删标签投影,item_topic 链随 FK 级联消失、条目本身不动。
// + **合并(user-44 第四刀,一对一两击式 —— 用户在两候选里拍的,⛔ 别照桌面的批量合并态重做)**:
//   面头「合并」→ 列表换简行,第一击选**要留下的**、第二击选**要并进来的** → 底部两拍确认条。
//   ⚠ 159(W3 走查 Q5,用户拍 ①;WM-21 / X-02)起顺序与桌面一致(桌面先勾的是存续那枚);此前手机先点的是被并掉的,
//   两端正好相反。
//   一次只并一枚(多枚源 = 重复几次);⛔ 刻意不带「顺带改名」(合完点名字改就是,能力已有)。
//   core 语义 = 源的链转挂目标(集合并,目标已有的不重复)、源 tombstone,单事务。
// 全部走 core 已审的 oplog topic 命令,跨端 LWW(与桌面互通,189 已验)。
//
// 纪律同 panes.ts:load 取定 {space,seq},迟到响应弃;写 in-flight 禁重入(busy 置灰);
// **拖动/编辑态(类型/改名/颜色/新建)进行中不被动重载**(topicsInteracting →
// main.ts refreshActivePane 躲开,免远端刷新把正在拖/正在填的行从脚下拆掉)。
import {
  createTopic,
  deleteTopic,
  getCurrentSpace,
  listBoardColumns,
  listTasks,
  listTopicsFull,
  mergeTopics,
  reorderTopic,
  setTopicColor,
  setTopicKind,
  updateTopic,
  type TaskItem,
  type TopicTreeItem,
} from "./api";
import { setColumns, stageLabel } from "./columns";
import { docTitle } from "./docs";
import { groupPills } from "./filter";
import { t } from "./i18n";
import { tagPaint } from "../../shared/tag-paint";
import { $, confirmBar, confirmDanger, contentHtml, esc, fmtWhen, showBar } from "./ui";
import { errDetail, showErr } from "./err";

type Deps = {
  /** 顺序变 → 主视图卡片 chip 顺序跟随(chip 按 position 序);改类型无妨顺手重拉。 */
  refreshTimeline: () => Promise<void>;
  /** 切换编排中:屏上是旧空间的数据,一律不受理写/拖。 */
  isSwitching: () => boolean;
};

let deps: Deps;
let seq = 0;
let busy = false; // 写(排序/类型/名/色/建)在飞:全行置灰、禁重入
let rows: TopicTreeItem[] = [];
let counts = new Map<string, number>(); // topic id → 挂载合计(想法 + 任务)
let tasksByTopic = new Map<string, TaskItem[]>(); // topic id → 挂着它的任务(展开面按它列)
// 展开着「名下想法 + 任务」的那一行(user-44 第五刀);null = 一行都没展开。
// ⛔ **刻意与桌面不同**:桌面那份是 Set(可同时展开多枚),这一端是至多一枚 —— 360 宽的
// 屏上摊开两三份内容就只剩滚动了,而这一族既有的编辑态(改名/颜色/类型)本来就都是互斥的单开。
// ⚠ 它**不进 topicsInteracting**:只读、不怕被后台刷新重画(重画按 id 套回来即可)。
let expandedId: string | null = null;
// 把子标签组**收起来**的那些父标签(user-44 第六刀)。⭐ 默认展开(不在集里 = 显子行),
// 与桌面标签视图同、与本端**筛选条相反** —— 判据是这两处的活儿不同:筛选条上是一行横向
// pill,子标签展开会把父挤出屏,而这里是竖列表、且它是**管理**面,默认藏起来的行等于
// 没有改名 / 删除入口。⚠ 它与 expandedId 同属只读 UI 偏好,不进 topicsInteracting
// (后台刷新重画后按 id 套回来即可)。
const collapsedKids = new Set<string>();
let kindEditId: string | null = null; // 正在编辑类型的行(渲染成 input 形态)
let renameId: string | null = null; // 正在改名的行(整行换成改名形,514)
let colorEditId: string | null = null; // 正在挑颜色的行(整行换成调色板,user-44 第二刀)
let creating = false; // 「新建标签」输入行开着(渲在列表顶,user-44 第二刀)
// 新建 / 改名输入框里正打着的字,和它下面那行红字(159 / W3 A13,WM-05 / WM-23 / X-13)。
// ⭐ 写失败(重名)时**行不收、字留着**、红字在框下说原因(同桌面);此前一报错行就收了,刚打的字没了、
// 改名退回原名,重名那句还挂在顶部提示条上带「出错:」。整面每次 render 都重建 innerHTML ⇒ 字得存在这里、画的时候放回去。
let nameDraft = "";
let nameErr: string | null = null;
let merging = false; // 合并态开着(列表换简行,user-44 第四刀)
let mergeKeepId: string | null = null; // 第一击选中的、要留下的那枚(null = 还在第一击;159 / Q5 起与桌面同序)
let dragging = false; // 拖排序进行中

// 调色板:与桌面 src/tag-color.ts 的 TAG_COLORS **同一组八色、同一顺序**,加色/改色两边一起动
// (没有闸压这两份 —— 色值存库存的是 hex,调色板漂了最坏是两端候选不同,已挂色的标签不受影响)。
// 画出来是哪一枚由 shared/tag-paint.ts 换算,加色要连那张表与 palettes.css 的 --tag-* 一起加。
// ⛔ 颜色名刻意不带:触屏没有 tooltip,桌面那份的 name 字段今天也无人读。
const PALETTE = [
  "#c0563f", "#cc8b3c", "#7f8b3a", "#3f8272",
  "#3f7a99", "#6b5b95", "#a8577e", "#7a7166",
];

/** 拖动 / 编辑态(类型/改名/颜色/新建/合并)进行中:远端变更不被动重载(免拆掉正在操作的行)。 */
export function topicsInteracting(): boolean {
  return dragging || kindEditId !== null || renameId !== null || colorEditId !== null || creating || merging;
}

export async function loadTopics(): Promise<void> {
  const space = getCurrentSpace();
  const s = ++seq;
  const box = $("topics-list");
  if (!rows.length) box.innerHTML = `<p class="muted empty">${t("topics.loading")}</p>`;
  try {
    // 合计口径(随记 notes + 长文 docs + 任务交叉,三类互斥,0042):只显想法数会让「只挂在任务上」的标签显 0 条、误导。
    // 列与行同批取(user-44 第五刀):展开面每条任务要印「它在哪一列」,而列名来自库
    // (B-f 第 1 段)。⛔ 别指望主时间轴那轮已经登记过 —— 首轮 refresh 失败时 columns 是空的,
    // 那会让 stageLabel 对每条任务都答 undefined(判例逐字同 panes.ts 的回收站那批)。
    const [tree, tasks, cols] = await Promise.all([
      listTopicsFull(space),
      listTasks(space),
      listBoardColumns(space),
    ]);
    if (space !== getCurrentSpace() || s !== seq) return;
    setColumns(cols);
    const c = new Map<string, number>();
    const byTopic = new Map<string, TaskItem[]>();
    for (const t of tree) c.set(t.id, t.notes.length + t.docs.length);
    for (const task of tasks) {
      // M:N —— 一条任务挂几枚标签就在几枚下面各列一次(同桌面 tasksByTopic 的形)。
      for (const tp of task.topics) {
        c.set(tp.id, (c.get(tp.id) ?? 0) + 1);
        const arr = byTopic.get(tp.id) ?? [];
        arr.push(task);
        byTopic.set(tp.id, arr);
      }
    }
    rows = tree;
    counts = c;
    tasksByTopic = byTopic;
    // 展开着的那枚标签可能已经不在了(自己刚删的、合并掉的、对端动过)⇒ 展开态跟着作废
    // (判例同 panes.ts 的 trashOpenId)。⛔ 别留着 —— 它下一拍会去 tasksByTopic 里查一个死 id。
    if (expandedId !== null && !tree.some((r) => r.id === expandedId)) expandedId = null;
    // 159:改名失败后行不再收(A13)⇒ 编辑态可能比从前活得久,它指着的那枚若已不在(对端删了 / 合并了),
    // 编辑态一并作废 —— ⛔ 留着的话那行画不出来、`topicsInteracting()` 却恒真,后台刷新从此被挡在门外。
    const gone = (id: string | null): boolean => id !== null && !tree.some((r) => r.id === id);
    if (gone(renameId)) {
      renameId = null;
      nameErr = null;
    }
    if (gone(colorEditId)) colorEditId = null;
    if (gone(kindEditId)) kindEditId = null;
    render();
  } catch (err) {
    if (space !== getCurrentSpace() || s !== seq) return;
    box.innerHTML = `<p class="empty warn-ink">${t("topics.loadFailed", { error: esc(errDetail(err)) })}</p>`;
  }
}

function render(): void {
  const box = $("topics-list");
  // 「合并」入口按数据显形(411/D1 惯例):<2 枚没得并就整个藏,⛔ 别留着让它点了没反应;
  // 合并态中也藏(提示行已表明在态中,取消是唯一出口,免双入口)。「新建」在合并态中同藏 ——
  // 它点下去 render 走合并分支、输入行渲不出来 = 点了没反应,正是上一句禁的那形。
  $("topics-merge").hidden = rows.length < 2 || merging;
  $("topics-new").hidden = merging;
  // 合并态:列表换成简行(整行一击即选,手柄/色钮/类型全让位 —— 视觉即语义,
  // 免得钮还长着钮样、点下去却是选行)。提示行随阶段变:选源 → 选目标(带源名)。
  if (merging) {
    const keep = mergeKeepId === null ? null : rows.find((r) => r.id === mergeKeepId);
    const hint = keep
      ? t("topics.mergePickInto", { name: keep.title })
      : t("topics.mergePickKeep");
    box.innerHTML =
      `<article class="trow mhint"><span class="mhint-txt">${esc(hint)}</span>
        <button data-merge-cancel="1" class="ghost">${t("topics.mergeCancel")}</button></article>` +
      rows
        .map(
          (tp) => `<article class="trow mrow${tp.id === mergeKeepId ? " mkeep" : ""}${busy ? " off" : ""}" data-topic="${esc(tp.id)}">
        <span class="mname">${esc(tp.title)}</span>
        <span class="tcount">${countsText(tp)}</span>
      </article>`,
        )
        .join("");
    return;
  }
  if (!rows.length && !creating) {
    box.innerHTML = `<p class="muted empty">${t("topics.empty")}</p>`;
    return;
  }
  // 新建行(user-44 第二刀):渲在列表顶,与改名行同形(.tn-edit)。第一个标签也从这儿建
  // (rows 为空 + creating 时只渲它,不渲空态)。
  const createRow = creating
    ? `<article class="trow${busy ? " off" : ""}" data-create-row="1">
        <span class="tn-edit">
          <input class="tn-input" value="${esc(nameDraft)}" placeholder="${t("topics.newPh")}"
                 autocapitalize="off" autocomplete="off" />${errLine()}
          <button data-create-save="1" class="tn-save">${t("topics.newSave")}</button>
          <button data-create-cancel="1" class="ghost">${t("topics.newCancel")}</button>
        </span>
      </article>`
    : "";
  // 父子分组(user-44 第六刀):顶层行照旧,有子标签的紧跟一个 .tkids 组(缩进 + 左导轨,
  // 与展开面 .tbody 同一套「这是上面那行的从属内容」的视觉语汇)。⛔ 折叠靠 `hidden` 属性,
  // 别新造一个裸类名 —— 604 真机那条(`.empty` 被两个语义共用)就是这么咬人的。
  box.innerHTML =
    createRow +
    groupPills(rows)
      .map(
        (g) =>
          rowHtml(g.parent, g.parent.title, g.kids.length) +
          (g.kids.length
            ? `<div class="tkids"${collapsedKids.has(g.parent.id) ? " hidden" : ""}>${g.kids
                .map((k) => rowHtml(k.topic, k.label, 0))
                .join("")}</div>`
            : ""),
      )
      .join("");
}

/** 新建 / 改名框下面那行红字(A13);没有就空串。`role="alert"` 让读屏器念出来。 */
function errLine(): string {
  return nameErr === null ? "" : `<span class="tn-err" role="alert">${esc(nameErr)}</span>`;
}

/** 行上的计数(159 / W3 Q12,WM-27 / X-11):照桌面分开写「19 条随记 · 4 个任务」(有长文才多一段)。
 *  此前写合计「23 项」,和随记页标签条的 19、看板的 4 对不上,读不出那 23 是怎么来的。 */
/** 行上只写**总数**(907 T12,用户拍):随记 + 长文 + 卡片之和,0 就什么也不写(只剩那枚「›」)。分开的说法
 *  (`countsText`)留给读屏(aria-label)与合并态那一行;点进去的那一层照旧分段列着。 */
function countTotal(tp: TopicTreeItem): string {
  const n = tp.notes.length + tp.docs.length + (tasksByTopic.get(tp.id)?.length ?? 0);
  return n > 0 ? String(n) : "";
}

function countsText(tp: TopicTreeItem): string {
  const tasks = tasksByTopic.get(tp.id)?.length ?? 0;
  return tp.docs.length > 0
    ? t("topics.countsDocs", { ideas: tp.notes.length, docs: tp.docs.length, tasks })
    : t("topics.counts", { ideas: tp.notes.length, tasks });
}

// 一个标签行(+ 它的展开面)。`label` 是**列表里显示的名字** —— 子行只显后缀;⛔ 别处一律
// 仍用全名 tp.title(改名输入框、删除 / 合并话术、拖排序的 id 都不感知层级)。
// `kidCount > 0` 的父行在名字右侧多一枚折叠箭头。
function rowHtml(tp: TopicTreeItem, label: string, kidCount: number): string {
  // 改名态:整行只剩改名 UI(手柄/计数/类型让位)——标签名可以很长,输入框要拿满整行,
  // 而 `.tk-input` 那个 8.5em 是给「类型」这种短词的。⛔ 别把两个编辑态并排渲。
  // ⚠ 输入框里是**全名**(子行也是):改名写的就是全名,把 `父/` 抹掉正是「移出这一组」
  // 这个真操作 —— 只显后缀会让它变成一次静默的移组。
  // ⭐ 「+ 类型」住在这儿(用户面 85 ⑤,渐进式披露):从前每一行常驻一枚,21 行就是 21 枚
  // 「+ 类型」,而类型是少数人才用的分组;改名态本来就是「这一行的编辑面」(删除也住这儿),
  // 没有类型的标签从这儿进类型编辑态。已有类型的行在常态就露着徽记(那是数据),不重复给入口。
  // ⚠ 版式因此是两行(输入框独占一行、四枚钮一行):一行摆不下 —— 四枚钮 + 三个 gap 会把
  // 输入框压到 60px 上下,判据与读数在 index.html `.tn-edit` 那条规则头上。
  if (tp.id === renameId) {
    const kindEntry = tp.kind
      ? ""
      : `<button class="tk-add" data-kind-edit="${esc(tp.id)}">${t("topics.kindAdd")}</button>`;
    return `<article class="trow${busy ? " off" : ""}" data-topic="${esc(tp.id)}">
          <span class="tn-edit">
            <input class="tn-input" value="${esc(nameDraft)}" placeholder="${t("topics.renamePh")}"
                   autocapitalize="off" autocomplete="off" />${errLine()}
            <button data-rename-save="${esc(tp.id)}" class="tn-save">${t("topics.renameSave")}</button>
            <button data-rename-cancel="1" class="ghost">${t("topics.renameCancel")}</button>
            <button data-del="${esc(tp.id)}" class="tn-del">${t("topics.deleteBtn")}</button>
            ${kindEntry}
          </span>
        </article>${bodyHtml(tp)}`;
  }
  // 颜色编辑态:整行换成调色板(8 色 + 无色 + 取消),点色块即写(saveColor)。
  // current 标在当前色上;「无色」块在没挂色时标 current。
  // ⭐ 159(W3 走查 Q12,WM-31):调色板上头**留着标签名**(独占一行,同类型编辑态留名那条判例)——此前整行换成色板,
  // 名字不见了,看不出在给哪一枚改色(§2.3「名字是本该留下的那一样」)。
  if (tp.id === colorEditId) {
    const cur = tp.color ?? null;
    const swatches = PALETTE.map(
      (hex) =>
        `<button class="tc-swatch${cur === hex ? " current" : ""}" data-swatch="${hex}"
                     style="--tc:${tagPaint(hex)}" aria-label="${hex}"></button>`,
    ).join("");
    return `<article class="trow${busy ? " off" : ""}" data-topic="${esc(tp.id)}">
          <span class="tc-edit">
            <span class="mname tc-name">${esc(label)}</span>
            ${swatches}
            <button class="tc-swatch none${cur === null ? " current" : ""}" data-swatch="">${t("topics.colorNone")}</button>
            <button class="tc-cancel" data-color-cancel="1">${t("topics.colorCancel")}</button>
          </span>
        </article>${bodyHtml(tp)}`;
  }
  // 类型编辑态(632 补把它并回上面两态那一形):**整行让位**给编辑 UI,手柄 / 色点 / 计数收起来。
  // ⚠ 但**名字要留着、且是静态文字不是钮**:改名态的输入框里就是名字、改色态整行是色板,
  // 唯独这一态输入框里装的是「类型」⇒ 不留名字就不知道在给哪一枚设。名字复用 `.mname`
  // (合并行那个只读名字,同一件事 —— ⛔ 别新造第四个只读名字类)。
  // ⛔ **这不是新加的态**,是把一个漏了让位的态并回来:此前它保留整行,手柄 + 名字 + 色点 +
  // 计数 + 输入框 + 两枚钮全挤在 360 宽里 ⇒ 真机实测**内容 341 / 可用 332 = 溢出 9px**,
  // 而被压掉的恰恰是 `.tname`(**0 宽**)—— 本该留下的那一样反而先没了。
  // ⚠ 让位腾出的约 100px 正是 `.tk-edit` 把 gap 抬到 12 的前提(判据在 index.html 那条注释里):
  // 不让位就抬 gap,溢出从 9 变 21、整页开始横向滚(632 补 实测,当场退回)。
  if (tp.id === kindEditId) {
    // 159(W3 走查 Q12,WD-35 / WM-30):框下一行小字说「类型」是干什么的 —— 此前两端都没说,页尾却提到它。
    return `<article class="trow tk-row${busy ? " off" : ""}" data-topic="${esc(tp.id)}">
          <span class="mname">${esc(label)}</span>
          <span class="tk-edit">
            <input class="tk-input" value="${esc(tp.kind ?? "")}" placeholder="${t("topics.kindPh")}"
                   autocapitalize="off" autocomplete="off" maxlength="40" />
            <button data-kind-save="${esc(tp.id)}" class="tn-save">${t("topics.kindSave")}</button>
            <button data-kind-clear="${esc(tp.id)}" class="ghost">${t("topics.kindClear")}</button>
          </span>
          <p class="tk-hint">${t("topics.kindHint")}</p>
        </article>${bodyHtml(tp)}`;
  }
  // 类型徽记只在有类型时渲(是数据);没有类型的行不再常驻「+ 类型」—— 入口挪进改名态(见上)。
  const kindZone = tp.kind ? `<button class="tk-badge" data-kind-edit="${esc(tp.id)}">${esc(tp.kind)}</button>` : "";
  // 折叠箭头:**紧贴名字末尾**(同筛选条 —— 那边的 .fcaret 也是挂在父 pill 尾上)。
  // ⛔ 别塞到行首:那要给**每一行**都留一个空槽才对得齐名字列,而没有子标签的行占多数。
  // ⚠ 「紧贴」要靠 `.has-kids` 把 `.tname` 从 `flex:1` 换成 `flex:0 1 auto`、余量交给 `.tgap`
  // —— 名字撑满整列时箭头会被推到名字列的右端,**浮在一片空白里、离它说明的那个名字半屏远**
  // (真机第一版就是这样,屏上根本认不出它属于谁 = 又一处隐藏能力,判例:用户面 49)。
  const collapsed = collapsedKids.has(tp.id);
  const caret =
    kidCount > 0
      ? `<button class="tkid-caret" data-kids="${esc(tp.id)}" aria-expanded="${!collapsed}"
                aria-label="${collapsed ? t("topics.kidsExpand", { n: kidCount }) : t("topics.kidsCollapse", { n: kidCount })}">${
                  collapsed ? "▸" : "▾"
                }</button><span class="tgap"></span>`
      : "";
  // 色钮常驻(无色渲空圈)—— 无色标签也要有改色入口;.tdot 记号与筛选 pill 的 .fdot 共形。
  return `<article class="trow${kidCount > 0 ? " has-kids" : ""}${busy ? " off" : ""}" data-topic="${esc(tp.id)}">
        <span class="thandle" data-drag="${esc(tp.id)}" aria-label="${t("topics.dragHint")}">⠿</span>
        <button class="tname" data-rename="${esc(tp.id)}" title="${t("topics.renameHint")}">${esc(label)}</button>
        ${caret}
        <button class="tcolor" data-color="${esc(tp.id)}" aria-label="${t("topics.colorHint")}">${
          tp.color ? `<i class="tdot" style="--tc:${esc(tagPaint(tp.color))}"></i>` : `<i class="tdot none"></i>`
        }</button>
        <button class="tcount" data-expand="${esc(tp.id)}" aria-expanded="${tp.id === expandedId}"
                title="${t("topics.expandHint")}" aria-label="${esc(countsText(tp))}">${countTotal(tp)}</button>
        ${kindZone}
      </article>${bodyHtml(tp)}`;
}

// ---- 展开面(user-44 第五刀):点计数看这枚标签名下有什么 ----------------------
// **纯只读,刻意没有任何动作**(同桌面那份的取舍:标签面只用来翻,要动手去看板上动)。
// ⛔ 别顺手在这儿加「点一下跳到那张卡」——跨面跳转要新造回来的路,不是本刀的范围。
//
// ⚠ **到期日 / 优先级刻意不显**:那两样要 `dueLabel`/`dueState`(住 main.ts,模块私有),
// 而 main.ts 已经 import 了本文件 ⇒ 反向 import 是循环;抄一份过来就是**同一段日期逻辑的
// 第三份复制品**(桌面 tasktime.ts / 安卓 main.ts 已有两份)。判「不值」记 backlog,别在
// 这里顺手抄。列名走 columns.ts 的 stageLabel —— 那是既有的共享读侧,不新增复制品。
function bodyHtml(tp: TopicTreeItem): string {
  if (tp.id !== expandedId) return "";
  // 随记那行(159 / W3 A16,WM-11):正文走卡片同一个渲染件(`contentHtml` 只读形)—— 待办项画成方框,
  // 不露「- [ ]」「- [x]」;整条仍是一行省略(`.tb-text` 不换行),长条目不会整段摊开。
  const notes = tp.notes
    .map(
      (n) => `<article class="tb-item">
        <p class="tb-text">${contentHtml(n.content, false)}</p>
        <time class="tb-when">${esc(fmtWhen(n.created_at))}</time>
      </article>`,
    )
    .join("");
  // 长文只列题目(第一行非空字,同长文面列表),⛔ 不进 Markdown 渲染器(§3:只有长文阅读 / 预览渲染)。
  const docs = tp.docs
    .map(
      (n) => `<article class="tb-item">
        <p class="tb-text">${esc(docTitle(n.content) || t("docs.untitled"))}</p>
        <time class="tb-when">${esc(fmtWhen(n.created_at))}</time>
      </article>`,
    )
    .join("");
  const tasks = (tasksByTopic.get(tp.id) ?? [])
    .map((task) => {
      // 列名查不到 = 这张卡待在一个不是任务列的 stage 上(FK + is_live_task_column 保证不可达)。
      // ⛔ 不静默显 stage id、也不退化成「灵感」—— 响亮抛(逐字同桌面 topics.ts 那格的取舍)。
      // ⚠ 抛在 render 里:loadTopics 那条路被它的 catch 接住显「标签读取失败」,是响亮的。
      const col = stageLabel(task.status);
      if (col === undefined) throw new Error(`task ${task.id} sits in unknown column ${task.status}`);
      // 任务的正文同样可能带清单(卡片上画成方框)⇒ 同随记那行走 `contentHtml`,不露「- [ ]」(159 / A16)。
      return `<article class="tb-item">
        <p class="tb-text">${contentHtml(task.title, false)}</p>
        <span class="tb-col">${esc(col)}</span>
      </article>`;
    })
    .join("");
  const sec = (label: string, inner: string, empty: string): string =>
    `<section class="tb-sec"><h3 class="tb-h">${label}</h3>${inner || `<p class="tb-empty">${empty}</p>`}</section>`;
  return `<div class="tbody" data-body="${esc(tp.id)}">
    ${sec(t("topics.bodyIdeas", { n: tp.notes.length }), notes, t("topics.bodyNoIdeas"))}
    ${tp.docs.length > 0 ? sec(t("topics.bodyDocs", { n: tp.docs.length }), docs, "") : ""}
    ${sec(t("topics.bodyTasks", { n: tasksByTopic.get(tp.id)?.length ?? 0 }), tasks, t("topics.bodyNoTasks"))}
  </div>`;
}

// ---- 类型编辑(自由文本;存/清/Esc 取消/Enter 存) --------------------------

async function saveKind(id: string, clear = false): Promise<void> {
  if (busy) return;
  const inp = $("topics-list").querySelector<HTMLInputElement>(".tk-input");
  const raw = clear ? "" : (inp?.value ?? "").trim();
  const kind = raw === "" ? null : raw;
  const space = getCurrentSpace();
  busy = true;
  kindEditId = null; // 收编辑态(render 置灰;失败在 finally 重载恢复真相)
  render();
  try {
    await setTopicKind(space, id, kind);
    if (space === getCurrentSpace()) showBar(kind ? t("topics.kindSet") : t("topics.kindCleared"), true);
  } catch (err) {
    if (space === getCurrentSpace()) showErr(err);
  } finally {
    busy = false;
    if (space === getCurrentSpace()) {
      await loadTopics();
      void deps.refreshTimeline();
    }
  }
}

// ---- 改名(514;点名字进,Enter/存 落库,Esc/取消 退出) ----------------------
//
// ⛔ **不做前端预校验**(fail-fast 铁律):重名 / 超长 / 不存在,core 的 `rename_topic`
// 各有自己的话(「标签「X」已存在」/…),原样端给用户比这边猜一遍准。前端只拦两格:
// 「一个字没改」(那不是校验,是**别发一趟没意义的写**)与「空着」(159 / A13:core 那句是「主题标题不能为空」,
// 说的是内部名词;桌面这一格同样前端拦、说「标签名不能为空」)。
// ⭐ 失败时**留在改名态、字留着、红字在框下**(A13,同桌面);core 的原话不加「出错:」前缀(Q12,WM-33)。
async function saveRename(id: string): Promise<void> {
  if (busy) return;
  const inp = $("topics-list").querySelector<HTMLInputElement>(".tn-input");
  if (inp) nameDraft = inp.value;
  const title = nameDraft.trim();
  const before = rows.find((r) => r.id === id)?.title ?? "";
  if (title === before) {
    // 没改:直接退出编辑态,不发写(也不弹「已改名」那句假消息)。
    renameId = null;
    nameErr = null;
    render();
    return;
  }
  if (title === "") {
    nameErr = t("topics.nameRequired");
    render();
    focusNameInput();
    return;
  }
  const space = getCurrentSpace();
  busy = true;
  nameErr = null;
  render(); // 行照旧是改名形,只是置灰(`.off`)
  let ok = false;
  try {
    await updateTopic(space, id, title);
    ok = true;
    if (space === getCurrentSpace()) {
      renameId = null;
      showBar(t("topics.renamed"), true);
    }
  } catch (err) {
    if (space === getCurrentSpace()) nameErr = errDetail(err);
  } finally {
    busy = false;
    if (space === getCurrentSpace()) {
      await loadTopics();
      if (!ok && renameId === id) focusNameInput();
      // 名字进了卡片 chip,主视图要跟着重画(同 saveKind/commitReorder)。
      void deps.refreshTimeline();
    }
  }
}

/** 把焦点还给新建 / 改名那只框,光标落在字尾(A13:失败后接着改)。 */
function focusNameInput(): void {
  const inp = $("topics-list").querySelector<HTMLInputElement>(".tn-input");
  if (!inp) return;
  inp.focus();
  inp.setSelectionRange(inp.value.length, inp.value.length);
}

// ---- 删除(user-44 第三刀;改名态里的「删除」→ 底部两拍确认条) ---------------
//
// 第一拍先把改名态收掉再弹确认条:取消 / 6s 超时自动收之后行已是常态,零残留;
// 也免得确认条挂着时用户又去点「存」造出两个在飞语境。话术带名字与挂载数
// (0 挂载用简版 —— 「0 项」是句空话),但**不做前端预拦**:挂多少都能删,
// core 语义就是链级联摘掉、条目不动。

function askDelete(id: string): void {
  if (busy || deps.isSwitching()) return;
  const row = rows.find((r) => r.id === id);
  if (!row) return;
  const n = counts.get(id) ?? 0;
  const space = getCurrentSpace();
  renameId = null;
  render();
  confirmDanger(
    n > 0
      ? t("topics.deleteQ", { name: row.title, n })
      : t("topics.deleteQEmpty", { name: row.title }),
    t("topics.deleteYes"),
    () => void doDelete(space, id),
  );
}

async function doDelete(space: string, id: string): Promise<void> {
  // 第二拍复核语境未变(cardpanel 同律):确认条挂着时切了空间/进了别的写,旧确认作废。
  if (busy || deps.isSwitching() || space !== getCurrentSpace()) return;
  busy = true;
  render();
  try {
    await deleteTopic(space, id);
    if (space === getCurrentSpace()) showBar(t("topics.deleted"), true);
  } catch (err) {
    if (space === getCurrentSpace()) showErr(err);
  } finally {
    busy = false;
    if (space === getCurrentSpace()) {
      await loadTopics();
      // 卡片 chip / 筛选 pills 都挂着这枚标签,删了要跟着摘(refreshTimeline 唯一重拉处)。
      void deps.refreshTimeline();
    }
  }
}

// ---- 合并(user-44 第四刀;一对一两击:第一击源、第二击目标 → 两拍确认) ------
//
// 第二击后**先收合并态再弹确认条**(同删除第一拍的纪律):取消 / 6s 超时后列表已是
// 常态,零残留。方向 = **先点的留下、后点的并进来**(159 / Q5 起与桌面同序:桌面先勾的是存续那枚);
// 点错方向的代价只是「留下的名字不对」,改名能力已有、挂载零丢失 —— 这也是敢做两击不做勾选批量的底气。

function startMerge(): void {
  if (busy || deps.isSwitching()) return;
  merging = true;
  mergeKeepId = null;
  renameId = null; // 五个编辑态互斥:同一时刻只开一处
  kindEditId = null;
  colorEditId = null;
  creating = false;
  nameErr = null;
  render();
}

function exitMerge(): void {
  merging = false;
  mergeKeepId = null;
}

function pickMerge(id: string): void {
  if (busy || deps.isSwitching()) return;
  if (mergeKeepId === null) {
    mergeKeepId = id; // 第一击:要留下的那枚
    render();
    return;
  }
  if (id === mergeKeepId) {
    mergeKeepId = null; // 点自己 = 撤销第一击,回到选「留下」那一步
    render();
    return;
  }
  const keep = rows.find((r) => r.id === mergeKeepId);
  const src = rows.find((r) => r.id === id); // 第二击:并进来、随后删掉的那枚
  if (!src || !keep) return;
  const n = counts.get(src.id) ?? 0;
  const space = getCurrentSpace();
  const keepId = keep.id;
  exitMerge();
  render();
  confirmBar(
    n > 0
      ? t("topics.mergeQ", { source: src.title, target: keep.title, n })
      : t("topics.mergeQEmpty", { source: src.title, target: keep.title }),
    t("topics.mergeYes"),
    () => void doMerge(space, id, keepId),
  );
}

async function doMerge(space: string, sourceId: string, targetId: string): Promise<void> {
  // 第二拍复核语境未变(同 doDelete):确认条挂着时切了空间/进了别的写,旧确认作废。
  if (busy || deps.isSwitching() || space !== getCurrentSpace()) return;
  busy = true;
  render();
  try {
    await mergeTopics(space, [sourceId], targetId, null);
    if (space === getCurrentSpace()) showBar(t("topics.merged"), true);
  } catch (err) {
    if (space === getCurrentSpace()) showErr(err);
  } finally {
    busy = false;
    if (space === getCurrentSpace()) {
      await loadTopics();
      // 源的挂载全转到目标,卡片 chip / 筛选 pills 都要跟着换(refreshTimeline 唯一重拉处)。
      void deps.refreshTimeline();
    }
  }
}

// ---- 颜色(user-44 第二刀;点色点开调色板,点色块即写) ----------------------
//
// 与 saveKind 同构:busy 置灰、先收编辑态、失败 showError、finally 重载恢复真相。
// 改色后 refreshTimeline 必须跟 —— 卡片 chip / 筛选 pill / 打标签面三处都在读 color。
async function saveColor(id: string, hex: string | null): Promise<void> {
  if (busy) return;
  const space = getCurrentSpace();
  busy = true;
  colorEditId = null;
  render();
  try {
    await setTopicColor(space, id, hex);
    if (space === getCurrentSpace()) showBar(hex ? t("topics.colorSet") : t("topics.colorCleared"), true);
  } catch (err) {
    if (space === getCurrentSpace()) showErr(err);
  } finally {
    busy = false;
    if (space === getCurrentSpace()) {
      await loadTopics();
      void deps.refreshTimeline();
    }
  }
}

// ---- 新建标签(user-44 第二刀;面头钮开输入行,Enter/「建」落库) --------------
//
// ⛔ 不做前端预校验(同 saveRename 那条纪律):重名/超长交给 core 的 create_topic 原样说。
// 只拦空名 —— 那不是校验,是别发一趟必拒的写(空名 core 必拒)。
// ⭐ 159(W3 A13,WM-05 / WM-23 / X-13):空名也要说一声(框下红字「标签名不能为空」,同桌面)—— 此前拦法是
// 「留在原地、不弹错」,点了什么都不发生;重名失败时行不收、字留着、红字说原因(此前行一收,打的字就没了)。
async function doCreate(): Promise<void> {
  if (busy) return;
  const inp = $("topics-list").querySelector<HTMLInputElement>(".tn-input");
  if (inp) nameDraft = inp.value;
  const title = nameDraft.trim();
  if (!title) {
    nameErr = t("topics.nameRequired");
    render();
    focusNameInput();
    return;
  }
  const space = getCurrentSpace();
  busy = true;
  nameErr = null;
  render(); // 行照旧是新建形,只是置灰(`.off`)
  let newId: string | null = null;
  try {
    newId = await createTopic(space, title);
    if (space === getCurrentSpace()) {
      creating = false;
      nameDraft = "";
      showBar(t("topics.created"), true);
    }
  } catch (err) {
    if (space === getCurrentSpace()) nameErr = errDetail(err);
  } finally {
    busy = false;
    if (space === getCurrentSpace()) {
      await loadTopics();
      if (newId !== null) revealRow(newId);
      else if (creating) focusNameInput();
      // 新标签要进筛选条的全量 pills(计 0 也显)——那份数据只在 refreshTimeline 里重拉。
      void deps.refreshTimeline();
    }
  }
}

/** 新建的那枚滚到眼前并闪一下(159 / W3 Q12,WM-32):它按顺序排在列表最末、常在一屏之外,
 *  此前建完只有一句「已建标签」、眼前看不到它。落在一个收起的子标签组里就先把那组展开。 */
function revealRow(id: string): void {
  const box = $("topics-list");
  const parent = groupPills(rows).find((g) => g.kids.some((k) => k.topic.id === id))?.parent.id;
  if (parent !== undefined && collapsedKids.has(parent)) {
    collapsedKids.delete(parent);
    render();
  }
  const row = box.querySelector<HTMLElement>(`.trow[data-topic="${CSS.escape(id)}"]`);
  if (!row) return;
  row.scrollIntoView({ block: "center", behavior: "smooth" });
  row.classList.add("flash");
  row.addEventListener("animationend", () => row.classList.remove("flash"), { once: true });
}

function startCreate(): void {
  if (busy || deps.isSwitching()) return;
  creating = true;
  nameDraft = "";
  nameErr = null;
  renameId = null;
  kindEditId = null;
  colorEditId = null; // 五个编辑态互斥(合并态中本钮已藏,这行是防御)
  exitMerge();
  render();
  const inp = $("topics-list").querySelector<HTMLInputElement>(".tn-input");
  inp?.focus();
}

function onClick(e: Event): void {
  const el = e.target as HTMLElement;
  // 合并态吞掉列表内全部点击:整行一击即选,别的入口(改名/调色/类型)全让位。
  if (merging) {
    if (el.closest("[data-merge-cancel]")) {
      exitMerge();
      render();
      return;
    }
    const rowId = el.closest<HTMLElement>(".trow")?.dataset.topic;
    if (rowId) pickMerge(rowId);
    return;
  }
  // 折叠 / 展开子标签组(user-44 第六刀)。⛔ 与下面那个「展开名下内容」是**两根轴**,
  // 别并到一枚钮上(一枚钮担两义会让「展开」有两种意思)。
  const kidsFor = el.closest<HTMLElement>("[data-kids]")?.dataset.kids;
  if (kidsFor) {
    if (busy || deps.isSwitching()) return;
    if (collapsedKids.has(kidsFor)) collapsedKids.delete(kidsFor);
    else {
      collapsedKids.add(kidsFor);
      // ⛔ 收起时必须把**落在这一组里**的编辑态一并收掉:那一行藏起来了而状态还开着,
      // topicsInteracting() 就恒真 —— 后台刷新从此被永久挡在门外,而屏上一点看不出来
      // (同族判例:loadTopics 里「展开的标签已经不在了 ⇒ 展开态跟着作废」)。
      // ⚠ 只收这一组的,别一刀清空:三个编辑态是单开的,清掉不相干那行等于吃掉用户
      // 正在填的字。
      const kids = groupPills(rows).find((g) => g.parent.id === kidsFor)?.kids ?? [];
      const inGroup = (id: string | null): boolean => id !== null && kids.some((k) => k.topic.id === id);
      if (inGroup(renameId)) renameId = null;
      if (inGroup(colorEditId)) colorEditId = null;
      if (inGroup(kindEditId)) kindEditId = null;
    }
    render();
    return;
  }
  // 展开 / 收起「名下想法 + 任务」(user-44 第五刀)。至多一枚展开 ⇒ 点别行即换过去。
  // ⚠ 与三个编辑态**不互斥**:它是只读的,展开着改名/调色都不冲突(改名行 + 下面那份内容
  // 一起看反而有用 —— 删除确认那句「N 项只摘掉这枚标签」正想让人看清是哪 N 项)。
  // busy/切换中一律不受理:那时整行是 `.off` 灰态,同 .tname / .tcolor 的既有纪律。
  const expandFor = el.closest<HTMLElement>("[data-expand]")?.dataset.expand;
  if (expandFor) {
    if (busy || deps.isSwitching()) return;
    expandedId = expandedId === expandFor ? null : expandFor;
    render();
    return;
  }
  const renameFor = el.closest<HTMLElement>("[data-rename]")?.dataset.rename;
  if (renameFor) {
    if (busy || deps.isSwitching()) return;
    renameId = renameFor;
    nameDraft = rows.find((r) => r.id === renameFor)?.title ?? ""; // 框里是全名(见 rowHtml 改名态那条)
    nameErr = null;
    kindEditId = null; // 四个编辑态互斥:同一时刻只开一处
    colorEditId = null;
    creating = false;
    render();
    const inp = $("topics-list").querySelector<HTMLInputElement>(".tn-input");
    inp?.focus();
    inp?.select();
    return;
  }
  const renameSaveId = el.closest<HTMLElement>("[data-rename-save]")?.dataset.renameSave;
  if (renameSaveId) {
    void saveRename(renameSaveId);
    return;
  }
  if (el.closest("[data-rename-cancel]")) {
    renameId = null;
    nameErr = null;
    render();
    return;
  }
  const delId = el.closest<HTMLElement>("[data-del]")?.dataset.del;
  if (delId) {
    askDelete(delId);
    return;
  }
  const colorFor = el.closest<HTMLElement>("[data-color]")?.dataset.color;
  if (colorFor) {
    if (busy || deps.isSwitching()) return;
    colorEditId = colorFor;
    renameId = null; // 互斥(同上)
    kindEditId = null;
    creating = false;
    render();
    return;
  }
  const swatch = el.closest<HTMLElement>("[data-swatch]");
  if (swatch) {
    // 行 id 从宿主行取(色块行渲在 data-topic 行里);"" = 无色块 ⇒ 清色。
    const rowId = swatch.closest<HTMLElement>(".trow")?.dataset.topic;
    if (rowId) void saveColor(rowId, swatch.dataset.swatch || null);
    return;
  }
  if (el.closest("[data-color-cancel]")) {
    colorEditId = null;
    render();
    return;
  }
  if (el.closest("[data-create-save]")) {
    void doCreate();
    return;
  }
  if (el.closest("[data-create-cancel]")) {
    creating = false;
    nameErr = null;
    render();
    return;
  }
  const editId = el.closest<HTMLElement>("[data-kind-edit]")?.dataset.kindEdit;
  if (editId) {
    if (busy || deps.isSwitching()) return;
    kindEditId = editId;
    renameId = null; // 互斥(同上)
    colorEditId = null;
    creating = false;
    render();
    $("topics-list").querySelector<HTMLInputElement>(".tk-input")?.focus();
    return;
  }
  const saveId = el.closest<HTMLElement>("[data-kind-save]")?.dataset.kindSave;
  if (saveId) {
    void saveKind(saveId);
    return;
  }
  const clearId = el.closest<HTMLElement>("[data-kind-clear]")?.dataset.kindClear;
  if (clearId) void saveKind(clearId, true);
}

function onKeydown(e: Event): void {
  const ke = e as KeyboardEvent;
  if (ke.isComposing) return; // IME 组合期的 Enter 是上屏,不是保存
  if (merging) {
    // 合并态没有输入框,只认 Esc 退出(有实体键盘时;触屏走提示行的「取消」钮)。
    if (ke.key === "Escape") {
      exitMerge();
      render();
    }
    return;
  }
  if (creating) {
    if (ke.key === "Escape") {
      creating = false;
      nameErr = null;
      render();
    } else if (ke.key === "Enter") {
      void doCreate();
    }
    return;
  }
  if (renameId !== null) {
    if (ke.key === "Escape") {
      renameId = null;
      nameErr = null;
      render();
    } else if (ke.key === "Enter") {
      void saveRename(renameId);
    }
    return;
  }
  if (colorEditId !== null) {
    // 调色板没有输入框,只认 Esc 退出(有实体键盘时;触屏走「取消」钮)。
    if (ke.key === "Escape") {
      colorEditId = null;
      render();
    }
    return;
  }
  if (kindEditId === null) return;
  if (ke.key === "Escape") {
    kindEditId = null;
    render();
  } else if (ke.key === "Enter") {
    void saveKind(kindEditId);
  }
}

// ---- 触摸拖排序(pointer;按住左侧手柄纵向拖,松手落库) ----------------------

function initDrag(box: HTMLElement): void {
  let drag: {
    id: string;
    row: HTMLElement;
    pointerId: number;
    startY: number;
    line: HTMLElement;
  } | null = null;

  // **同层兄弟**(含被拖那一枚,DOM 序 == position 序)。⚠ 只认带 data-topic 的行 ——
  // 新建行(data-create-row)也是 .trow 但不是标签,混进邻居会让 `dataset.topic!`
  // 拿到 undefined 当锚点发给 reorder;.tbody / .tkids 这两个容器同样滤掉。
  // ⭐ user-44 第六刀:层 = DOM 父容器(`#topics-list` 或某个 `.tkids`),故只在同一个
  // parentElement 里取邻居就够。⛔ **必须限层** —— 顶层与子层各自的 DOM 序才等于 position
  // 序,跨层取到的 prev/next 会是「父在子后」这类逆序,`key_between` 当场 Err(桌面
  // src/topics.ts 那条注释判过同一格,它的做法是跨层拖放整个忽略)。
  // ⚠ 这一端不忽略而是**夹住**:拖出组外时落点收敛到本层两端 —— 触屏没有精准落点,
  // 忽略掉等于「拖了半天什么也没发生」,而夹住给出的 prev/next 仍是同层的,恒合法。
  const layerRows = (row: HTMLElement): HTMLElement[] =>
    [...(row.parentElement?.children ?? [])].filter(
      (r): r is HTMLElement => r instanceof HTMLElement && r.classList.contains("trow") && !!r.dataset.topic,
    );

  // 按指针 y(视口坐标)找插入间隙:第一个「中线在 y 之下」的行即后邻居 next,其前一
  // 行即 prev。都不满足 = 插到列尾。beforeEl 供 drop-line 定位。**判定必须用视口坐标
  // (getBoundingClientRect)** —— 指针 clientY 是视口系,而 offsetTop 是相对 #topics-list
  // 的文档系(列表在页面中部/滚动过时两者差一截),混用会指向错行。
  function targetGap(y: number): {
    prev: string | null;
    next: string | null;
    beforeEl: HTMLElement | null;
  } {
    const others = drag ? layerRows(drag.row).filter((r) => r !== drag!.row) : [];
    let idx = others.length;
    for (let i = 0; i < others.length; i++) {
      const b = others[i].getBoundingClientRect();
      if (y < b.top + b.height / 2) {
        idx = i;
        break;
      }
    }
    return {
      prev: idx > 0 ? others[idx - 1].dataset.topic! : null,
      next: idx < others.length ? others[idx].dataset.topic! : null,
      beforeEl: idx < others.length ? others[idx] : null,
    };
  }

  function positionLine(y: number): void {
    if (!drag) return;
    const { beforeEl } = targetGap(y);
    const others = layerRows(drag.row).filter((r) => r !== drag!.row);
    const top = beforeEl
      ? beforeEl.offsetTop
      : others.length
        ? others[others.length - 1].offsetTop + others[others.length - 1].offsetHeight
        : 0;
    drag.line.style.top = `${top}px`;
  }

  box.addEventListener("pointerdown", (e) => {
    if (busy || deps.isSwitching() || drag) return;
    const handle = (e.target as HTMLElement).closest<HTMLElement>("[data-drag]");
    if (!handle) return;
    const row = handle.closest<HTMLElement>(".trow");
    if (!row) return;
    e.preventDefault(); // 手柄上不触发原生滚动/文本选择
    dragging = true;
    const line = document.createElement("div");
    // 子层的落点线跟着组一起缩进(否则它横在导轨左边,读起来像在顶层落)。⚠ 线仍挂在
    // #topics-list 上(定位基是它:`position: relative`)——⛔ 别把 .tkids 也设成定位元素,
    // 那会让 positionLine 的 offsetTop 换一个原点。
    line.className = row.parentElement === box ? "drop-line" : "drop-line in-kids";
    box.appendChild(line);
    drag = { id: handle.dataset.drag!, row, pointerId: e.pointerId, startY: e.clientY, line };
    row.classList.add("dragging");
    try {
      handle.setPointerCapture(e.pointerId);
    } catch {
      /* 指针非活动:忽略,timeline 上照收冒泡 */
    }
    positionLine(e.clientY);
  });

  box.addEventListener("pointermove", (e) => {
    if (!drag || e.pointerId !== drag.pointerId) return;
    drag.row.style.transform = `translateY(${e.clientY - drag.startY}px)`;
    positionLine(e.clientY);
  });

  function endDrag(e: PointerEvent, cancelled: boolean): void {
    if (!drag || e.pointerId !== drag.pointerId) return;
    const { id, row, line } = drag;
    const { prev, next } = targetGap(e.clientY);
    // 现有邻居要在 row 还在原位时读(下面才清 drag)。⛔ 别再拿 `rows` 的扁平序算 ——
    // user-44 第六刀起它与屏上的行序不再一一对应(子标签收在父行下方的组里),扁平序里
    // 一枚顶层标签的邻居可能是**别人家的子标签**,那样「原地未动」这一格恒判假。
    const all = layerRows(row);
    const cur = all.indexOf(row);
    const curPrev = cur > 0 ? all[cur - 1].dataset.topic! : null;
    const curNext = cur >= 0 && cur < all.length - 1 ? all[cur + 1].dataset.topic! : null;
    row.style.transform = "";
    row.classList.remove("dragging");
    line.remove();
    drag = null;
    dragging = false;
    // prev/next 已排除拖动行本身,故只需拒「原地未动」:落点两侧恰是拖动行现有邻居。
    if (cancelled) return;
    if (prev === curPrev && next === curNext) return; // 没挪
    void commitReorder(id, prev, next);
  }

  box.addEventListener("pointerup", (e) => endDrag(e, false));
  box.addEventListener("pointercancel", (e) => endDrag(e, true));
}

async function commitReorder(id: string, prev: string | null, next: string | null): Promise<void> {
  if (deps.isSwitching()) return;
  const space = getCurrentSpace();
  busy = true;
  render();
  try {
    await reorderTopic(space, id, prev, next);
  } catch (err) {
    if (space === getCurrentSpace()) showErr(err);
  } finally {
    busy = false;
    if (space === getCurrentSpace()) {
      await loadTopics();
      void deps.refreshTimeline();
    }
  }
}

/** 切空间:清陈旧内容 + 作废在途查询(面随 pane 关闭,重开时现读)。 */
export function resetTopicsForSpaceChange(): void {
  seq++;
  rows = [];
  counts = new Map();
  tasksByTopic = new Map();
  expandedId = null; // 展开的是上一个空间的标签,跟着作废
  collapsedKids.clear(); // 同上:收起的是上一个空间那些父标签的 id
  kindEditId = null;
  renameId = null;
  colorEditId = null;
  creating = false;
  merging = false;
  mergeKeepId = null;
  nameDraft = "";
  nameErr = null;
  dragging = false;
  $("topics-list").innerHTML = "";
  $("topics-merge").hidden = true; // 下次 loadTopics→render 按新空间的 rows 重定
  $("topics-new").hidden = false; // 合并态中切空间:别把「新建」藏丢
}

export function initTopicsPane(d: Deps): void {
  deps = d;
  const box = $("topics-list");
  box.addEventListener("click", onClick);
  box.addEventListener("keydown", onKeydown);
  // 新建 / 改名框里的字随打随记(A13:失败后重画时放回去);一动笔,上一回那行红字就收(它说的是上一个名字)。
  box.addEventListener("input", (e) => {
    const inp = (e.target as HTMLElement).closest<HTMLInputElement>(".tn-input");
    if (!inp) return;
    nameDraft = inp.value;
    if (nameErr !== null) {
      nameErr = null;
      box.querySelector(".tn-err")?.remove();
    }
  });
  $("topics-new").addEventListener("click", startCreate);
  $("topics-merge").addEventListener("click", startMerge);
  initDrag(box);
}
