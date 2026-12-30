// 长列表先占位、快看到了才真画(#158),两端共用。
//
// 随记、看板、归档、回收站、搜索、长文、点开的标签,都是把整串卡片一次画完:几千条时打开一次、记一条都要卡一两秒,而屏上
// 一次只看得见十来张。⇒ 每一列靠前的 `FIRST` 张照旧直接画;其余先放一张空的占位卡,离视口一屏半以内才换成真的。
//
// 占位卡站在真卡的位置上、带着同一个类名和同一个 id ⇒ 靠 DOM 顺序干活的那些(拖放落点、列内重排、按 id 找卡、还原滚动位)
// 不用知道它的存在。⛔ 别改成「滚到底再接着往后加」:那样列里就少一截,拖放与重排全得改看数据,滚动条也没法一把拉到最老那条。
//
// 高度:画过的记得住(重画之后一样高,人正看着的地方不挪);没画过的按画过的那些的平均数给。
//
// 有入场动画的列表要把两种卡排除在外(`:not([data-late], [data-lazy])`)。后来换上的真卡(`data-late`)不是新来的;而且挂着位移
// 动画的卡(`both`,播完也还算挂着)浏览器不拿来当准星 ⇒ 往回滚时上面一换高,眼前就跟着跳(搜索结果量到过一跳 191 像素)。
// 占位的(`data-lazy`)更不许:三千张空卡各起一份动画,搜一下就卡 0.3 秒。

/** 从眼前到最上面,路上还有没画的吗。有就别滑着回顶:占位的一张张换成真的,高矮一变,动画就停在半路
 *  (量过:从 4 万像素深处点一下回顶,停在 2 万 5)。 */
export const blanksAbove = (box: ParentNode): boolean => [...box.querySelectorAll("[data-lazy]")].some((b) => b.getBoundingClientRect().top < 0);

/** 每一列靠前的这么多张不占位。几十条的列表因此与没有这一层时逐字相同。 */
const FIRST = 40;
/** 还没画过任何一张时的高。只活到第一次量出平均数。 */
const GUESS = 90;

/** 画过的卡(和替别人找平过的占位,见 `seen`)各多高,按卡的宽各记一份(看板列与回收站不一样宽,来回切时各用各的)。住在调用方那里:切走再回来、整列重画,
 *  滚动位都落在原处。 */
export type LazyMemo = { width: number; sizes: Map<number, { avg: number; known: Map<string, number> }> };
export const lazyMemo = (): LazyMemo => ({ width: 0, sizes: new Map() });

export type LazyOptions = {
  /** 这一趟用哪一份记高。同一个列表有几种样子(筛着 / 没筛)、又要回到原来滚到的地方,就各给一份:筛着时量到的高混进没筛那份,
   *  那边原来按平均数占位的就变了高,原处不再是原处。 */
  memo: () => LazyMemo;
  /** 一张卡(占位的、真的都算)的选择器。 */
  card: string;
  id: (card: HTMLElement) => string;
  /** 往回滚时按住谁(上面换了高,它得留在原处)。缺省 = 只认卡;卡与卡之间还夹着别的行的(标签页)把那些行也写进来。 */
  hold?: string;
  /** 并排几栏一起滚的(手机那份前端在宽屏上):一栏的选择器。一栏里换了高只推得动自己那一栏,一整块的高 = 最高的那一栏
   *  ⇒ 当成一串来找平的话,几栏各跳各的(三栏量到过:往回滚两百多下跳了 59 下,一下几百像素)。 */
  lane?: string;
  /** 此刻先别换。返回 true 就先放着,等能换了由它叫一次 `again`(手机那份前端的 glide.ts)。 */
  wait?: (again: () => void) => boolean;
  /** 这张卡在谁里头滚;null = 整页。 */
  scroller: (card: HTMLElement) => HTMLElement | null;
  /** 这几张真卡刚进文档(头一批、后来换上的都走这里):量折叠、装缩略图。 */
  drawn: (cards: HTMLElement[]) => void;
  /** 眼前上方换了高,滚动位跟着挪了 `dy`(手没动):按滚动方向办事的那些要把它扣掉。 */
  moved?: (scroller: HTMLElement | null, dy: number) => void;
};

export type LazyCards = {
  /** 这一列的第 `i` 张(从 0 数)。返回 null = 现在就画;否则是占位卡的行内样式,调用方拿它造一张挂着 `data-lazy`、
   *  类名与 id 同真卡的空卡。`must` = 排在再后面也要真的(跳转落点、正开着留言 / 操作面的那张)。 */
  far(i: number, id: string, draw: () => HTMLElement, must?: boolean): string | null;
  /** 整串进了文档以后叫一次。`place` = 把滚动位摆到该在的地方;占位换成真卡后高矮会变,所以每换一批再摆一次。 */
  settle(box: HTMLElement, place: () => void): void;
  /** 重画之前、视图撤走之前叫(旧卡还在文档里):记下真卡此刻多高,上一批占位作废。 */
  reset(box: HTMLElement): void;
  /** 这一张马上要用真的(滚过去、挂高亮):还是占位就当场画。 */
  real(id: string): void;
  /** 键盘要从 `card` 挪到前一张 / 后一张(`null` = 没选中,从最后那张进来):那张还占着位就当场画,画了返回 true。⛔ 别指望滚到了
   *  再画:按住 ↓ 不放时键跑在画的前头(卡高的话一屏半才两三张),会停在原地、或一下跳到隔壁列去。 */
  beside(card: HTMLElement | null, step: 1 | -1): boolean;
  /** 没有重画、只是程序把滚动位挪了一下(藏着的一面重新露出来、跳到落点):眼前还是占位的当场画好。`place` 同 settle 那枚。 */
  look(place: () => void): void;
};

export function lazyCards(o: LazyOptions): LazyCards {
  let waiting = new Map<string, () => HTMLElement>();
  let blanks = new Map<string, HTMLElement>();
  const eyes = new Map<HTMLElement | null, IntersectionObserver>();
  // 不是每张占位都盯:八千张的时候,真手机上光是盯着它们,每一帧就要 17 毫秒。⇒ 从上到下连成串(`watch`),隔一屏盯一张;哪张进了范围,
  // 就把它两头、到下一张盯着的为止的一起换。范围有四屏高,总有一张在里面 ⇒ 一把拉到哪儿都漏不掉。
  type Spot = { line: HTMLElement[]; i: number };
  let spots = new Map<HTMLElement, Spot>();
  /** 它在哪一串的第几个。小块里替整块站着的只有一栏,别的栏不在串上:自己算一串。 */
  const spot = (b: HTMLElement): Spot => spots.get(b) ?? { line: [b], i: 0 };
  let posts = new Set<HTMLElement>();
  /** 还占着位(没换成真的,也不是上一批画的)。 */
  const empty = (b: HTMLElement): boolean => blanks.get(o.id(b)) === b;

  const view = (root: HTMLElement | null): { top: number; bottom: number } =>
    root === null ? { top: 0, bottom: window.innerHeight } : root.getBoundingClientRect();

  function fill(near: HTMLElement[]): void {
    const cards = near.map((blank) => {
      const id = o.id(blank);
      const draw = waiting.get(id);
      if (!draw) throw new Error(`占位卡没有登记怎么画:${id}`);
      waiting.delete(id);
      blanks.delete(id);
      posts.delete(blank);
      eyes.get(o.scroller(blank))?.unobserve(blank);
      const card = draw();
      card.dataset.late = "";
      blank.replaceWith(card);
      return card;
    });
    o.drawn(cards);
    note(cards);
    // 画好的和空着的交界处恒有人盯:盯着的那张随整块一起换走了,原来归它管的那几张不能没人管(露到眼前了还是空的)。
    for (const b of near) {
      const { line, i } = spot(b);
      for (const c of [line[i - 1], line[i + 1]]) if (c && empty(c)) post(c);
    }
  }

  function post(b: HTMLElement): void {
    if (posts.has(b)) return;
    posts.add(b);
    eyes.get(o.scroller(b))!.observe(b);
  }

  /** 记下真卡此刻多高。⚠ 换上那一刻就记,别等到重画前:重画时列表可能正藏着(手机上开着一面时同步来了一条),那时量不出来。 */
  function note(cards: HTMLElement[]): void {
    const seen = cards.filter((c) => c.offsetHeight > 0);
    if (seen.length === 0) return;
    const { known } = atWidth(seen[0].offsetWidth);
    // 要带小数的:一张差零点几,上面隔着几百张就差出一整张卡。
    for (const c of seen) known.set(o.id(c), c.getBoundingClientRect().height);
  }

  /** 从 `list`(上到下)里还没画的那些身上,由下往上让出 `by` 像素;负的 = 垫高。返回还差多少。
   *  让过的高要记住:重画时它还得这么高,不然眼前又要跳。 */
  function give(list: HTMLElement[], by: number): number {
    const size = atWidth(o.memo().width);
    const least = (size.avg || GUESS) / 2; // 一张最多让到这么矮:让光了的话,往后一滚就是一大堆同时进来
    for (let k = list.length - 1; k >= 0 && Math.abs(by) >= 1; k--) {
      const b = list[k];
      if (!empty(b)) continue;
      const h = parseFloat(b.style.height);
      const to = Math.max(h - by, Math.min(h, least));
      if (to === h) continue; // 早让到底了
      b.style.height = `${to}px`;
      size.known.set(o.id(b), to);
      by -= h - to;
      if (to > h) post(b); // 垫高了的自己也盯上:它一张能有大半屏高,还等上面那张来报信的话,露到眼前了都没换
    }
    return by;
  }

  const lanesOf = (block: HTMLElement): HTMLElement[] => [...block.querySelectorAll<HTMLElement>(o.lane!)];
  const cardsIn = (lane: HTMLElement): HTMLElement[] => [...lane.querySelectorAll<HTMLElement>(o.card)];
  /** 这些卡各在哪一整块里(不分栏 = 没有)。 */
  const blocksOf = (cards: HTMLElement[]): HTMLElement[] => {
    if (o.lane === undefined) return [];
    const lane = o.lane;
    return [...new Set(cards.flatMap((c) => c.closest(lane)?.parentElement ?? []))];
  };

  const emptyIn = (block: HTMLElement): HTMLElement[] => [...block.querySelectorAll<HTMLElement>("[data-lazy]")];

  /** 并排几栏的,一块里剩得不多了就整块一起换:等它露出半截再换,几栏各差各的高,眼前总有一栏要跳。 */
  function whole(near: HTMLElement[]): HTMLElement[] {
    const more = blocksOf(near).map(emptyIn).filter((left) => left.length <= FIRST);
    return [...new Set([...near, ...more.flat()])];
  }

  /** 没画过的先按多高放。并排几栏的照一排一排算:一块有多高看最高的那一栏,按一张张的平均数放,每一块都矮一截,越往上差得越多。 */
  function typical(real: HTMLElement[]): number {
    const sum = (cards: HTMLElement[]): number => cards.reduce((n, c) => n + c.offsetHeight, 0);
    const done = blocksOf(real).filter((b) => emptyIn(b).length === 0).map((b) => lanesOf(b).map(cardsIn));
    if (done.length === 0) return sum(real) / real.length;
    const all = (one: (cards: HTMLElement[]) => number): number => done.reduce((n, cols) => n + Math.max(...cols.map(one)), 0);
    return all(sum) / all((cards) => cards.length);
  }

  /** 上面的都让到底了,只好挪一下滚动位 ⇒ 趁这一下把欠的还清:没画的照画过的放回平常那么高。不然到顶之前,每换一批都得再挪一下。 */
  function repay(root: HTMLElement | null, list: HTMLElement[]): void {
    const real = [...(root ?? document).querySelectorAll<HTMLElement>(o.card)].filter((c) => c.dataset.lazy === undefined && c.offsetHeight > 0);
    const h = typical(real);
    const { known } = atWidth(o.memo().width);
    for (const b of list.filter(empty)) {
      b.style.height = `${h}px`;
      known.set(o.id(b), h);
    }
  }

  /** 挑出盯着哪几张。⚠ 一路往下接着数,别一节一节(一个日子一节)各数各的:天天记一两条、攒了几年的,那样差不多张张都得盯。 */
  function watch(box: HTMLElement): void {
    const strings: HTMLElement[][] = [];
    let ends = new Map<HTMLElement | null, HTMLElement[]>(); // 每个滚动框里,接着往下数的那一串
    const join = (cards: HTMLElement[]): void => {
      const root = o.scroller(cards[0]);
      let s = ends.get(root);
      if (!s) {
        ends.set(root, (s = []));
        strings.push(s);
      }
      s.push(...cards);
    };
    const laned = o.lane !== undefined && box.querySelector(o.lane) !== null;
    const done = new Set<HTMLElement>();
    for (const b of blanks.values()) {
      const block = laned ? blocksOf([b])[0] : undefined;
      if (!block) join([b]);
      else if (!done.has(block)) {
        done.add(block);
        const cols = lanesOf(block).map((l) => cardsIn(l).filter(empty)).filter((c) => c.length > 0);
        if (cols.flat().length <= FIRST) {
          // 小块反正整块一起换(`whole`):垂得最低的那一栏替整块站着就够了
          const end = (c: HTMLElement[]): number => c[c.length - 1].getBoundingClientRect().bottom;
          join(cols.reduce((a, c) => (end(c) > end(a) ? c : a)));
        } else {
          strings.push(...cols);
          ends = new Map();
        }
      }
    }
    for (const s of strings) {
      const root = o.scroller(s[0]);
      // 藏着的一面量不出谁在哪儿:张张都盯
      const screen = s[0].getBoundingClientRect().height === 0 ? 0 : (root ?? document.documentElement).clientHeight;
      if (!eyes.has(root)) eyes.set(root, new IntersectionObserver((es) => seen(root, es), { root, rootMargin: "150% 0px" }));
      let last = -Infinity;
      s.forEach((b, i) => {
        spots.set(b, { line: s, i });
        const { top } = b.getBoundingClientRect();
        if (top - last < screen && i < s.length - 1) return;
        last = top;
        post(b);
      });
    }
  }

  /** 刚才叫先别换的那一阵过去了:此刻在范围里的重新报一遍。 */
  function again(): void {
    for (const b of posts) {
      const eye = eyes.get(o.scroller(b))!;
      eye.unobserve(b);
      eye.observe(b);
    }
  }

  /** 盯着的这一张管的那几张:两头各到下一张盯着的(或者画好了的)为止。 */
  function run(b: HTMLElement): HTMLElement[] {
    const { line, i } = spot(b);
    const free = (c: HTMLElement): boolean => empty(c) && !posts.has(c);
    let from = i;
    let to = i + 1;
    while (from > 0 && free(line[from - 1])) from--;
    while (to < line.length && free(line[to])) to++;
    return line.slice(from, to);
  }

  /** 滚着滚着进了一屏半以内的。 */
  function seen(root: HTMLElement | null, entries: IntersectionObserverEntry[]): void {
    const here = entries.filter((e) => e.isIntersecting).map((e) => e.target as HTMLElement).filter(empty);
    if (here.length === 0 || o.wait?.(again)) return;
    let near = whole([...new Set(here.flatMap(run))]);
    const box = root ?? document.scrollingElement!;
    const y = box.scrollTop;
    if (y + box.clientHeight >= box.scrollHeight - 1) {
      // 一把拉到了底:要的就是底。真卡比占位的高,底就往下挪 ⇒ 换完还停在底上。
      fill(near);
      box.scrollTop = box.scrollHeight;
    } else {
      const { top } = view(root);
      const out = (c: HTMLElement): boolean => c.getBoundingClientRect().bottom > top;
      if (near.every(out)) return fill(near);
      // 再往上剩得不多了就一次换完:一批一批换的话,那几张占位的让到底也抵不掉差的那截,到顶之前每换一批都得挪一下滚动位。
      // (一大块分几栏的不在这儿管:得几栏一起换完,见 `whole`。)
      const rest = [...new Set(here.map(spot).flatMap(({ line, i }) => line.slice(0, i).filter(empty)))];
      if (rest.length <= FIRST && blocksOf(rest).every((b) => emptyIn(b).length <= FIRST)) near = whole([...new Set([...rest, ...near])]);
      const above = near.filter((b) => !out(b));
      // 往回滚:换的是眼前上方的那几张,高矮一变下面就跟着挪 ⇒ 记住眼前那张在哪儿,换完看它挪了没有。Chromium 多半已经自己按住了
      // (读那一下就按),WebKit 不会;Chromium 也有不按的时候:眼前那张自己正好在同一刻变了宽(缩略图到了)。
      // 并排几栏的:认出眼前头一块(整块都要换的不算),里头每一栏各记一张。
      const hold = (cards: HTMLElement[]): HTMLElement | undefined => {
        const last = Math.max(...above.map((b) => cards.indexOf(b)));
        return cards.slice(last + 1).find((c) => !near.includes(c) && out(c));
      };
      const blocks = o.lane === undefined ? [] : [...new Set([...document.querySelectorAll<HTMLElement>(o.lane)].filter((l) => l.querySelector(o.card)).map((l) => l.parentElement!))];
      const block = blocks.find((b) => out(b) && lanesOf(b).some((l) => hold(cardsIn(l))));
      const lanes = block ? lanesOf(block).map(cardsIn) : [[...(root ?? document).querySelectorAll<HTMLElement>(o.hold ?? o.card)]];
      const holds = lanes.map(hold);
      if (!holds.some((c) => c)) return fill(near);
      const at = (c: HTMLElement): number => c.getBoundingClientRect().top + box.scrollTop; // 在整串里的位置,不管此刻滚到哪
      const was = holds.map((c) => c && at(c));
      const edge = block && at(block);
      fill(near);
      // 差的那一截先从更上面还没画的占位身上找平(它们高一点矮一点没人看得见),滚动位就不用动。⛔ 别一上来就挪滚动位:苹果和 Linux 的
      // 内核一挪就把正滑着的那一下掐掉(三千条里按 Home / End 停在半路,按六下 PageUp 只走三四下的路),Chromium 则把终点一起挪走。
      let sunk = 0; // 眼前这一整块还是低了多少(上面没得让了):几栏一样多,留给滚动位
      if (block) {
        // 先把眼前这一整块摆回原处:从更上面那些块身上让,每一栏都摆到该有的高。
        const ups = blocks.slice(0, blocks.indexOf(block));
        let by = at(block) - edge!;
        for (let k = ups.length - 1; k >= 0 && Math.abs(by) >= 1; k--) {
          const cols = lanesOf(ups[k]);
          const tall = cols.map((l) => l.getBoundingClientRect().height);
          const want = Math.max(...tall) - by;
          by = Math.max(...cols.map((l, i) => want + give(cardsIn(l), tall[i] - want))) - want;
        }
        if (Math.abs(by) >= 1) repay(root, ups.flatMap(emptyIn));
        sunk = at(block) - edge!;
      }
      // 再每一栏各自找平。
      const over = holds.map((c, i) => (c ? lanes[i].slice(0, lanes[i].indexOf(c)) : []));
      const left = holds.map((c, i) => (c ? give(over[i], at(c) - was[i]! - sunk) : 0));
      const k = left.findIndex((by) => Math.abs(by) >= 1);
      if (k >= 0) {
        // 这一栏上面没有占位的了。别的栏还有的,反着垫一下,各自留在原处。
        if (block) left.forEach((by, i) => Math.abs(by) < 1 && give(over[i], -left[k]));
        else repay(root, over[0]);
      }
      // 找不平的,这才挪滚动位。
      const i = k >= 0 ? k : holds.findIndex((c) => c);
      const dy = at(holds[i]!) - box.scrollTop - (was[i]! - y);
      if (Math.abs(dy) >= 1) box.scrollBy(0, dy);
    }
    if (box.scrollTop !== y) o.moved?.(root, box.scrollTop - y);
  }

  /** 这一趟的卡是这么宽:取那一份。 */
  function atWidth(width: number): { avg: number; known: Map<string, number> } {
    const memo = o.memo();
    memo.width = width;
    let s = memo.sizes.get(width);
    if (!s) {
      if (memo.sizes.size >= 8) memo.sizes.clear(); // 一路拖窗口边攒出来的,早用不着了
      memo.sizes.set(width, (s = { avg: 0, known: new Map() }));
    }
    return s;
  }

  const heightOf = (id: string): number => {
    const memo = o.memo();
    const s = memo.sizes.get(memo.width);
    return s?.known.get(id) ?? (s?.avg || GUESS);
  };

  /** 眼前这几屏当场画好,不然先闪一下空卡。换进来的多半比占位的矮或高 ⇒ 再摆一次、再看一眼。 */
  function look(place: () => void): void {
    for (let k = 0; k < 6; k++) {
      const views = new Map<HTMLElement | null, { top: number; bottom: number }>();
      const near = [...blanks.values()].filter((b) => {
        const r = b.getBoundingClientRect();
        if (r.height === 0) return false; // 藏着的一面
        const root = o.scroller(b);
        let v = views.get(root);
        if (!v) views.set(root, (v = view(root)));
        const ahead = (v.bottom - v.top) / 2;
        return r.bottom > v.top - ahead && r.top < v.bottom + ahead;
      });
      if (near.length === 0) return;
      fill(whole(near));
      place();
    }
  }

  return {
    far(i, id, draw, must = false) {
      if (i < FIRST || must) return null;
      waiting.set(id, draw);
      return `box-sizing:border-box;height:${heightOf(id)}px`;
    },
    settle(box, place) {
      const real: HTMLElement[] = [];
      for (const c of box.querySelectorAll<HTMLElement>(o.card)) {
        if (c.dataset.lazy === undefined) real.push(c);
        else blanks.set(o.id(c), c);
      }
      o.drawn(real);
      if (blanks.size === 0) return place();
      const was = o.memo().width;
      const width = real[0].offsetWidth; // 每一列靠前的都是真卡 ⇒ 有占位的就一定有真的
      // 0 = 这一面此刻藏着,量不出来:高先照上一次的给,露出来那一下由调用方重画或叫 look
      if (width > 0) {
        const size = atWidth(width);
        if (width !== was || size.avg === 0) {
          if (size.avg === 0) size.avg = Math.round(typical(real));
          for (const [id, b] of blanks) b.style.height = `${heightOf(id)}px`;
        }
      }
      place();
      look(place);
      watch(box);
    },
    reset(box) {
      for (const eye of eyes.values()) eye.disconnect();
      eyes.clear();
      waiting = new Map();
      blanks = new Map();
      posts = new Set();
      spots = new Map();
      note([...box.querySelectorAll<HTMLElement>(o.card)].filter((c) => c.dataset.lazy === undefined));
    },
    real(id) {
      const b = blanks.get(id);
      if (b) fill(whole([b]));
    },
    beside(card, step) {
      const all = [...document.querySelectorAll<HTMLElement>(o.card)];
      const b = card === null ? all[all.length - 1] : all[all.indexOf(card) + step];
      if (!b || !empty(b)) return false;
      fill(whole([b]));
      return true;
    },
    look,
  };
}
