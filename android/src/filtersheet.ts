// 筛选条的屏底层(#161,用户 2026-12-28 拿着手机说「看板\列\标签占用了大量的空间」,看图四选一拍「收成一排」):
// 条上只留一排,换看板与筛选都收到这里 —— 一座层两张脸,一次只露一张,返回键账本上也只算一层:
//  · boards = 换看板(点条上的「任务 ▾」):一行一块,当前那块加粗带 ✓(样子同「更多…」那张菜单);
//  · panel  = 筛选(点条上的「筛选」):按文字找、类型、全部标签。
//
// 分工同 moresheet.ts / datepick.ts(⛔ 别揉到一起):本层只管开合与返回键守门条目;里头画什么、点了怎样全在 main.ts。
// 关层两条路:UI(选了一项 / 点遮罩 / 回车)→ `closeFilterSheet()`(收 DOM + settleHistory);
// 返回键 → main.ts 的 popstate 已弹掉条目 ⇒ `closeFilterSheetNow()`(只收 DOM)。两者都幂等。
import { t } from "./i18n";
import { createKbSheet, type KbSheet } from "./kbsheet";
import { $ } from "./ui";

export type FilterFace = "boards" | "panel";

type Deps = {
  /** 开层压一枚返回键守门条目(main.ts 的层账本)。 */
  pushLayer: () => void;
  /** UI 主动收层后平掉那枚条目;popstate 关的层⛔不许调。 */
  settleHistory: () => void;
};

let deps: Deps;
let kb: KbSheet | null = null;
let opened = false;

/** 顶上至少留这么一条背景(手机横放、键盘起着时可见区比层矮 ⇒ 层按它夹高、层里滚;数同选日期那一层)。 */
const RESERVE_TOP = 40;

export function isFilterSheetOpen(): boolean {
  return opened;
}

/** 收层的 DOM 部分:popstate(返回键)与 UI 关层共用;history 账目由调用方处置。幂等。
 *  ⚠ 那张脸留着不藏:藏了层当场矮一截,滑下去那 0.22 秒看着就是一跳。 */
export function closeFilterSheetNow(): void {
  if (!opened) return;
  opened = false;
  kb?.close();
}

/** UI 主动收层:顺带平掉守门条目。层没开就是 no-op(返回键那条路已先收掉)。 */
export function closeFilterSheet(): void {
  if (!opened) return;
  closeFilterSheetNow();
  deps.settleHistory();
}

export function openFilterSheet(face: FilterFace): void {
  if (opened) return;
  opened = true;
  $("filter-boards").hidden = face !== "boards";
  $("filter-panel").hidden = face !== "panel";
  const sheet = $("filter-sheet");
  sheet.setAttribute("aria-label", face === "boards" ? t("boards.axis") : t("shell.filter"));
  sheet.scrollTop = 0;
  kb?.open();
  deps.pushLayer(); // 返回键第一本能 = 关掉这层
}

export function initFilterSheet(d: Deps): void {
  deps = d;
  kb = createKbSheet({
    sheet: $("filter-sheet"),
    scrim: $("filter-scrim"),
    input: $("filter-text"),
    reserveTop: RESERVE_TOP,
    minHeight: 0, // 写字框在层顶:手机横放、键盘起着时也得露着
    onDismiss: closeFilterSheet, // 点遮罩 = 收层;挑好的照旧生效
  });
}
