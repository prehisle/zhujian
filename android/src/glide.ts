// 页面自己在滚、手没碰它的那一阵,先别把占位的卡换成真的(#158;shared/lazy-cards.ts 的 `wait`)。
//
// 由头是苹果:点一下屏顶的状态栏,系统让整页一路滑回顶。路上换一批卡,高矮一变、上面又没有占位的可以找平,就得挪一下滚动位 ——
// 苹果的内核一挪就把这一趟掐掉(iPad 上量到过:从 12 万像素深处点一下,停在 2 万 7)。⇒ 停稳了再换。
// 顶上那几十张恒是真卡 ⇒ 滑到头不会看见空的。
// 手带起来的(按着、刚甩出去、触控板、键盘)照旧边滚边换:那种看得见路上的卡,不换就一路都是空的。

/** 这么久(毫秒)没再滚才算停。 */
const STILL = 150;
/** 手离开屏这么久以内起的滚动,还算手带的。 */
const FLING = 500;

let touching = false;
let touched = -Infinity;
let rolled = -Infinity;
/** 停了几帧了。 */
let idle = 0;
let moving = false;
/** 眼下这一趟是页面自己滚的。 */
let own = false;
const waiting = new Set<() => void>();

function flush(): void {
  own = false;
  for (const go of waiting) go();
  waiting.clear();
}

// 页面忙不过来时一帧能拖几百毫秒,光看钟会把它当成停了 ⇒ 还要连着几帧都没滚。
function frame(): void {
  idle++;
  if (idle < 4 || performance.now() - rolled < STILL) {
    requestAnimationFrame(frame);
    return;
  }
  moving = false;
  flush();
}

const ear = { capture: true, passive: true };
addEventListener(
  "scroll",
  () => {
    const now = performance.now();
    if (!moving) {
      moving = true;
      own = !touching && now - touched > FLING;
      requestAnimationFrame(frame);
    }
    rolled = now;
    idle = 0;
  },
  ear,
);
function hand(): void {
  touched = performance.now();
  flush();
}
for (const type of ["wheel", "keydown"]) addEventListener(type, hand, ear);
for (const type of ["touchstart", "touchend", "touchcancel"] as const)
  addEventListener(
    type,
    (e) => {
      touching = e.touches.length > 0;
      hand();
    },
    ear,
  );

/** 此刻是不是页面自己在滚。是就记下 `again`,停稳了(或手伸过来了)叫它一次。 */
export function gliding(again: () => void): boolean {
  if (own) waiting.add(again);
  return own;
}
