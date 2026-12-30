// 看板页头「筛选」那一块(#116,用户 2026-12-23 看图拍板):过滤框 + 类型 / 标签 / 记于三排 pill 平时收着,点「筛选」
// 才出;正在筛什么由标题旁那一排小块说,点一下就去掉那一条。此前这三排常摆在卡片上方,占掉窗口近五分之一。
//
// 本件只管「这一块怎么开合、小块怎么画」;pill 画哪些、怎么算,照旧是 filter-bar.ts 那几只(随记页共用、有门禁压着),
// 筛选状态照旧住 board.ts。
//
// 同一个节点有两种摆法 —— pill 只此一份,拖放接线也只接一遍:
//   · 弹层:贴在「筛选」钮底下;
//   · 标签条(`.as-strip`):拖起一张卡片时盖住页头那一带、只留标签,拖上去 = 给这张卡打上它。
import { tagPaint } from "../shared/tag-paint";
import { el, holdKeyboard, type KeyboardHold } from "./dom";
import { t } from "./i18n";

/** 正在生效的一条(标题旁的一枚小块)。`neutral` = 它不是筛选(「顺序」不在手动那一档),不铺选中那层淡底。 */
export type Cond = { label: string; color?: string | null; neutral?: boolean; title?: string; off: () => void };

export type FilterPop = {
  close(restoreFocus?: boolean): void;
  /** 重画 pill 走这里:画完焦点还给同一枚。 */
  repaint(draw: () => void): void;
  /** 标题旁那一排小块。 */
  conds(list: Cond[]): void;
  /** 页头变了形,开着的话重新贴到钮底下。`resized` = 页头的宽变了;只是换了档 / 换了字的话,钮上下没挪就不动 —— 窄窗里点中第一枚
   *  标签,右边几枚钮收字、「筛选」横着挪几十像素,弹层跟着走的话手底下那枚 pill 就跑了。 */
  place(resized: boolean): void;
  /** 拖起 / 放下一张卡片。 */
  strip(on: boolean): void;
  /** 从弹层里拖一枚标签出去:弹层先隐去,让出底下的卡片;放下再回来。 */
  lift(on: boolean): void;
};

const GAP = 6; // 弹层离钮底
const EDGE = 12; // 弹层离窗口边(与本列左缘)至少这么远

export function wireFilterPop(o: {
  view: HTMLElement;
  header: HTMLElement;
  btn: HTMLButtonElement;
  pop: HTMLElement;
  input: HTMLInputElement;
  chips: HTMLElement;
}): FilterPop {
  const { view, header, btn, pop, input, chips } = o;
  let hold: KeyboardHold | null = null; // 非空 = 弹层开着
  let clicked: (() => HTMLElement | null) | null = null; // 刚点的那枚 pill(重画之后还认得回来)
  let chipAt: number | null = null; // 刚点掉的是第几枚小块
  let placedTop = 0;

  function place(resized: boolean): void {
    if (hold === null) return;
    const v = view.getBoundingClientRect();
    const b = btn.getBoundingClientRect();
    const top = b.bottom + GAP;
    if (!resized && top === placedTop) return;
    placedTop = top;
    pop.style.top = `${top}px`;
    pop.style.left = `${Math.max(v.left + EDGE, b.right - pop.offsetWidth)}px`; // 右缘对齐钮;页头折成两行时钮在左边,钳住别出列
    pop.style.maxHeight = `calc(100vh - ${top + EDGE}px)`; // 标签多就在里面滚
  }

  function open(): void {
    if (hold !== null) return;
    pop.hidden = false;
    hold = holdKeyboard(pop, pop, {
      // 过滤框里有字时,这一下 Esc 是清字(wireFilterInput),不关;空着再按才关。
      onEscape: () => {
        if (!escClears) close(true);
      },
      focus: input,
    });
    place(true);
    btn.classList.add("on");
    btn.setAttribute("aria-expanded", "true");
    document.addEventListener("mousedown", onDown, true);
  }
  function close(restoreFocus = false): void {
    if (hold === null) return;
    hold.release(false);
    hold = null;
    document.removeEventListener("mousedown", onDown, true);
    pop.hidden = true;
    pop.classList.remove("lifted"); // 拖标签拖到一半、那枚 pill 被重画换掉了 ⇒ 它的 dragend 等不到;不清的话下次点开是一块看不见的弹层
    btn.classList.remove("on");
    btn.setAttribute("aria-expanded", "false");
    if (restoreFocus) btn.focus({ preventScroll: true });
  }
  btn.addEventListener("click", () => (hold === null ? open() : close(true)));

  // 点别处就收。标题旁的小块不算「别处」:开着弹层点掉一条,弹层留着接着挑。
  function onDown(e: MouseEvent): void {
    const n = e.target as Node;
    if (!pop.contains(n) && !btn.contains(n) && !chips.contains(n)) close();
  }
  // 捕获相:赶在过滤框自己那只 Esc 清字之前,看一眼里面有没有字。
  let escClears = false;
  pop.addEventListener(
    "keydown",
    (e) => {
      if (e.key === "Escape") escClears = e.target === input && input.value !== "";
    },
    true,
  );

  /** 记下这一枚 pill,返回「重画之后去哪儿找它」。 */
  function mark(n: Element | null): (() => HTMLElement | null) | null {
    const pill = n?.closest<HTMLElement>(".tf-pill") ?? null;
    const bar = pill?.parentElement ?? null;
    if (pill === null || bar === null || !pop.contains(bar)) return null;
    const id = pill.dataset.topicId;
    if (id !== undefined) return () => bar.querySelector<HTMLElement>(`.tf-pill[data-topic-id="${id}"]`);
    const at = [...bar.querySelectorAll(".tf-pill")].indexOf(pill);
    return () => bar.querySelectorAll<HTMLElement>(".tf-pill")[at] ?? null;
  }
  // ⚠ 靠点击记、不只看焦点:mac 的 WebKit 点一枚钮,焦点并不落到它身上。
  pop.addEventListener("click", (e) => (clicked = mark(e.target as Element)), true);

  return {
    close,
    place,
    // pill 每次重画都是新的一批,旧的那枚带着焦点一起没了 ⇒ 焦点掉到页面上:Esc 关不掉这一块,
    // N / R / G 与卡片单键也漏到看板上去。
    repaint(draw) {
      const back = mark(document.activeElement) ?? clicked;
      clicked = null;
      draw();
      if (hold === null || pop.contains(document.activeElement)) return;
      back?.()?.focus({ preventScroll: true });
      if (!pop.contains(document.activeElement)) input.focus({ preventScroll: true }); // 那枚没了 / 收在父标签里
    },
    conds(list) {
      chips.replaceChildren(
        ...list.map((c, i) => {
          const b = el("button", { className: c.neutral ? "hchip neutral" : "hchip", type: "button", title: c.title ?? t("board.condOff") });
          if (c.color) {
            const dot = el("span", { className: "tf-dot" });
            dot.style.setProperty("--tag-color", tagPaint(c.color));
            b.append(dot);
          }
          b.append(el("span", { className: "flabel", textContent: c.label }), el("span", { className: "hchip-x", textContent: "×", ariaHidden: "true" }));
          b.addEventListener("click", () => {
            chipAt = i;
            c.off();
          });
          return b;
        }),
      );
      // 点掉一枚:焦点接到下一枚;没有了就回「筛选」钮(弹层开着就回过滤框)。
      if (chipAt === null) return;
      const next = chips.children[Math.min(chipAt, list.length - 1)] as HTMLElement | undefined;
      chipAt = null;
      (hold !== null ? input : (next ?? btn)).focus({ preventScroll: true });
    },
    strip(on) {
      if (on === pop.classList.contains("as-strip")) return;
      if (on) {
        close();
        if (pop.querySelector(".tf-pill[data-topic-id]") === null) return; // 这块看板上没有标签可打
        const h = header.getBoundingClientRect();
        pop.style.cssText = `left:${h.left}px;top:${h.top}px;width:${h.width}px;min-height:${h.height}px;padding:${getComputedStyle(header).padding}`;
      } else {
        pop.style.cssText = "";
      }
      pop.classList.toggle("as-strip", on);
      pop.hidden = !on;
    },
    lift(on) {
      pop.classList.toggle("lifted", on);
    },
  };
}
