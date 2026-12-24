// 长按清单里的一项、上下拖,换它的位置(#27;桌面是悬停出把手,919)。挪的是一整块(这一项 + 缩在它底下的几行),
// 只在同一段、同一级的兄弟项之间换 —— 文本怎么挪住 shared/checklist.ts::moveChecklistBlock,重画与写库归 main.ts。
//
// 按的是那一项的**方框**:这一小块本来就空着 —— 卡片长按(carddrag.ts)与横滑(swipe.ts)都绕开 `.ckbox`,点一下 = 勾。
//  ① 按住不动 LONG_PRESS_MS 才拿起;拿起之前手指挪出 SLOP 就放弃,照旧滚页面。
//  ② 拿起之后页面不许跟着滚:`#timeline` 上一直挂着一只非被动的 touchmove(⛔ 别等拿起了才挂,见 carddrag.ts 头注②)。
//  ③ 拿起又原地松手 = 没拖过:不写库,也不吞那一记点击 —— 按得慢一点的人照样勾得上。
// 拿起之后:那一行浮一份替身停在手指上方(不盖着落点),要一起走的几行淡在原位;落点 = 一条朱砂横线(与拖卡同一条)。
import { checklistSiblings, moveChecklistBlock, type ChecklistBlock } from "../../shared/checklist";
import { band, edgeSpeed, EDGE, haptic, LONG_PRESS_MS, SLOP } from "./carddrag";
import { columnOf, columnView, scrollByFor } from "./boardscroll";

type Deps = {
  isSwitching: () => boolean;
  /** 屏上那张卡此刻的正文(含还没写完的勾)。 */
  contentOf: (id: string) => string | undefined;
  onMoved: (id: string, next: string) => void;
  /** 放下了(挪没挪成都叫):补上拖着期间被延后的刷新。 */
  onDone: () => void;
};

const GHOST_GAP = 10; // 替身的底边离手指这么远:落点线离手指至多半行,画在它的字下面

/** 一块在屏上的那几行。 */
type Rows = { line: number; rows: HTMLElement[] };

let deps: Deps;
let pending: { box: HTMLElement; pointerId: number; x: number; y: number; timer: number } | null = null;
let drag: {
  id: string;
  body: HTMLElement;
  me: Rows;
  others: Rows[];
  pointerId: number;
  startY: number;
  y: number;
  moved: boolean;
  ghost: HTMLElement;
  mark: HTMLElement;
  raf: number;
  target: { line: number; place: "before" | "after" } | null;
} | null = null;
let swallowUntil = 0; // 拖过的那一指抬起来,浏览器可能补一记点击(鼠标会):这么久之内的那一记不算数

/** 手里拿着清单的一项吗(main.ts 的刷新据此延后)。 */
export const isCkDragging = (): boolean => drag !== null;

function cancelPending(): void {
  if (!pending) return;
  clearTimeout(pending.timer);
  pending = null;
}

function rowsOf(body: HTMLElement, b: ChecklistBlock): Rows {
  const rows = [...body.querySelectorAll<HTMLElement>(".ckbox[data-ck]")]
    .filter((x) => Number(x.dataset.ck) >= b.line && Number(x.dataset.ck) < b.end)
    .map((x) => x.closest<HTMLElement>(".ckline")!);
  return { line: b.line, rows };
}

const topOf = (b: Rows): number => b.rows[0].getBoundingClientRect().top;
const bottomOf = (b: Rows): number => b.rows[b.rows.length - 1].getBoundingClientRect().bottom;

function lift(): void {
  if (!pending) return;
  const { box, pointerId, y } = pending;
  pending = null;
  const card = box.closest<HTMLElement>("article.card[data-id]");
  const body = box.closest<HTMLElement>(".content");
  if (!card || !body || !card.isConnected || deps.isSwitching()) return;
  const id = card.dataset.id!;
  const line = Number(box.dataset.ck);
  const sibs = checklistSiblings(deps.contentOf(id) ?? "", line);
  if (sibs === null || sibs.length < 2) return; // 没有同级的可换
  const blocks = sibs.map((b) => rowsOf(body, b));
  const me = blocks.find((b) => b.line === line)!;
  const r = me.rows[0].getBoundingClientRect();
  const ghost = document.createElement("div");
  ghost.className = "ck-ghost";
  ghost.inert = true;
  ghost.append(me.rows[0].cloneNode(true));
  ghost.style.left = `${r.left}px`;
  ghost.style.width = `${r.width}px`;
  card.append(ghost); // 挂在卡里:底色跟着这张卡(有的卡染了色)
  ghost.style.top = `${y - ghost.offsetHeight - GHOST_GAP}px`;
  for (const x of me.rows) x.classList.add("ck-src");
  const mark = document.createElement("div");
  mark.className = "drag-line";
  mark.hidden = true;
  document.body.append(mark);
  drag = { id, body, me, others: blocks.filter((b) => b !== me), pointerId, startY: y, y, moved: false, ghost, mark, raf: 0, target: null };
  haptic();
  frame();
}

/** 每帧:清单伸出屏外时屏边自动滚 → 替身跟手 → 重算落点。 */
function frame(): void {
  if (!drag) return;
  const { body, others, ghost, mark, y } = drag;
  const col = columnOf(body);
  const v = col ? columnView(col) : band();
  // 折起来的长卡:夹线底下的兄弟看不见,不当落点,也不为它们滚屏。
  const fold = body.getBoundingClientRect().bottom + 1;
  const seen = others.filter((b) => b.rows[0].getBoundingClientRect().bottom <= fold);
  const speed = edgeSpeed(y, v.top, v.bottom, Math.min(EDGE, (v.bottom - v.top) / 4));
  if (speed < 0 ? seen.some((b) => topOf(b) < v.top) : speed > 0 && seen.some((b) => bottomOf(b) > v.bottom)) {
    scrollByFor(body, Math.round(speed));
  }
  ghost.style.transform = `translateY(${y - drag.startY}px)`;
  drag.target = null;
  let at: { y: number; row: HTMLElement } | null = null;
  for (const b of seen) {
    const [top, bottom] = [topOf(b), bottomOf(b)];
    const before = (top + bottom) / 2 > y;
    drag.target = { line: b.line, place: before ? "before" : "after" };
    at = { y: before ? top : bottom, row: b.rows[0] };
    if (before) break;
  }
  mark.hidden = at === null || at.y < v.top || at.y > v.bottom;
  if (at !== null) {
    const left = at.row.querySelector(".ckbox")!.getBoundingClientRect().left;
    mark.style.left = `${Math.round(left)}px`;
    mark.style.top = `${Math.round(at.y) - 1}px`;
    mark.style.width = `${Math.round(at.row.getBoundingClientRect().right - left)}px`;
  }
  drag.raf = requestAnimationFrame(frame);
}

function endDrag(commit: boolean): void {
  if (!drag) return;
  const { id, me, moved, ghost, mark, raf, target } = drag;
  cancelAnimationFrame(raf);
  ghost.remove();
  mark.remove();
  for (const x of me.rows) x.classList.remove("ck-src");
  drag = null;
  if (moved) swallowUntil = performance.now() + 400;
  // 正文现取现挪:拖着的时候另一根手指可能又勾了一枚(行号不变,字变了)。
  const text = deps.contentOf(id);
  const next = commit && moved && target !== null && text !== undefined ? moveChecklistBlock(text, me.line, target.line, target.place) : null;
  if (next !== null) deps.onMoved(id, next);
  deps.onDone();
}

export function initCkDrag(d: Deps): void {
  deps = d;
  const timeline = document.getElementById("timeline")!;

  timeline.addEventListener("pointerdown", (e) => {
    cancelPending();
    swallowUntil = 0;
    if (drag || !e.isPrimary || e.button !== 0 || deps.isSwitching()) return;
    const box = (e.target as HTMLElement).closest<HTMLElement>(".ckbox[data-ck]");
    if (box === null) return;
    pending = { box, pointerId: e.pointerId, x: e.clientX, y: e.clientY, timer: window.setTimeout(lift, LONG_PRESS_MS) };
  });
  document.addEventListener("pointermove", (e) => {
    if (pending && e.pointerId === pending.pointerId) {
      if (Math.hypot(e.clientX - pending.x, e.clientY - pending.y) > SLOP) cancelPending();
    } else if (drag && e.pointerId === drag.pointerId) {
      drag.y = e.clientY;
      if (Math.abs(drag.y - drag.startY) > SLOP) drag.moved = true;
    }
  });
  document.addEventListener("pointerup", (e) => {
    if (pending && e.pointerId === pending.pointerId) cancelPending();
    if (drag && e.pointerId === drag.pointerId) endDrag(true);
  });
  document.addEventListener("pointercancel", (e) => {
    if (pending && e.pointerId === pending.pointerId) cancelPending();
    if (drag && e.pointerId === drag.pointerId) endDrag(false);
  });
  timeline.addEventListener("touchmove", (e) => drag && e.preventDefault(), { passive: false });
  timeline.addEventListener("contextmenu", (e) => {
    if (pending || drag) e.preventDefault();
  });
  timeline.addEventListener(
    "click",
    (e) => {
      if (performance.now() > swallowUntil) return;
      swallowUntil = 0;
      e.stopImmediatePropagation();
      e.preventDefault();
    },
    true,
  );
}
