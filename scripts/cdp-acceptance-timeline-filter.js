// @cdp-run phase  —— 三步:-seed → reload → 本体 → -cleanup
// 时间轴筛选(灵感/看板两面,与桌面同源三维:kind→topics→text)真机验收 · 验证。
// ①-③ 按类型筛选(190/192);④-⑩ 标签多选走「或」+ 父子折叠(229,追齐桌面 219/221);
// ⑤b 筛着标签时卡上那枚 chip 照常显示(157 G4 / P10 起;此前追齐桌面 218 是藏掉)。
// ⑪ 收成一排(#161):条上只有一排,「筛选」点开屏底一层(按文字找 / 类型 / 全部标签),底下一行写在筛什么、一枚「不筛了」。
// 三步流程之中:假设已 evalfile cdp-acceptance-timeline-filter-seed.js 播种
// 且随后 reload(app 重读 timeline+list_topics_full)。点类型 pill 走 onFilterPick→
// projectTimeline 同步重投影,无需再 reload。evalfile 跑,pass=true 才算过。只读+点击,
// 不删数据(删净跑 -cleanup)。
// ⚠ ⑪ 起整只是 **async** 的(要等那一层开合);android-cdp.mjs 的 Runtime.evaluate 带 awaitPromise,返回形状不变。
//
// ⚠ **原生半截(页内验不了,每轮改了那一层就得手跑一次)**:真点「筛选」→ 真点写字框 → 键盘起来时框露在键盘上面;
//   返回键第一下收键盘、第二下收层(`adb shell input keyevent 4`);手机横放、键盘起着时框也露着(filtersheet.ts 的 minHeight)。
(async () => {
  const out = { pass: false, steps: [] };
  const ok = (name, cond, extra) => {
    out.steps.push({ name, ok: !!cond, ...(extra ? { extra } : {}) });
    return !!cond;
  };
  const click = (el) => el.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  const kindPills = () => [...document.querySelectorAll("#filter-kinds .fpill")];
  const topicPills = () => [...document.querySelectorAll("#filter-topics .fpill")];
  const cardTexts = () =>
    [...document.querySelectorAll("#timeline [data-id] .content")].map((c) => c.textContent);
  const findKind = (t) => kindPills().find((p) => p.textContent.includes(t));
  const findTopic = (t) => topicPills().find((p) => p.textContent.includes(t));
  const shows = (t) => cardTexts().some((c) => c.includes(t));

  // 前置:在灵感面、类型行已出现(播种生效)。
  const mode = document.querySelector("#bottombar [data-mode].active")?.dataset.mode;
  if (!ok("在灵感面", mode === "ideas")) return JSON.stringify(out);
  // ⚠ **本资产的期望表通篇钉的是中文文案**,而界面语言默认跟系统走(i18n.ts:navigator.language)。
  // 英文机上它会红成一片「类型行没出现」,读起来像播种失败 —— 先把这一格单独分出来,
  // 是语言不对就说是语言不对(skill「跑既有资产」§3:别拿资产的红当产品的红)。
  if (kindPills().some((p) => p.textContent.includes("All kinds"))) {
    ok(
      "前置:界面语言是中文(期望表钉的是中文文案)",
      false,
      "当前是英文 ⇒ 本资产没跑。先 localStorage.setItem('zhujian.lang','zh') + reload,验完设回 auto",
    );
    return JSON.stringify(out);
  }
  if (!ok("类型行出现(全部类型 + 人名)", !!findKind("全部类型") && !!findKind("人名")))
    return JSON.stringify(out);
  ok("人名 pill 计数=2(挂人名标签的灵感数)", findKind("人名")?.textContent.includes("2"));

  // ① 选「人名」→ 列表缩到挂人名标签的灵感、项目灵感消失;标签 pill 收到人名类内
  //    (张三/李四在、无标签 pill 消失、项目标签消失)。
  click(findKind("人名"));
  ok("选人名:张三/李四在、项目消失", shows("FFV-想到张三") && shows("FFV-想到李四") && !shows("FFV-想到项目"));
  ok("选人名:标签行收到人名类(有张三/李四)", !!findTopic("FFV-张三") && !!findTopic("FFV-李四"));
  ok("选人名:无「无标签」pill", !topicPills().some((p) => p.textContent.includes("无标签")));
  ok("选人名:无项目标签 pill", !findTopic("FFV-项目甲"));
  ok("选人名:「人名」pill 高亮", findKind("人名")?.classList.contains("active"));

  // ② 类型内再钻到「张三」→ 只剩张三那条。
  click(findTopic("FFV-张三"));
  ok("钻到张三:只剩张三", shows("FFV-想到张三") && !shows("FFV-想到李四") && !shows("FFV-想到项目"));
  ok("张三 pill 高亮", findTopic("FFV-张三")?.classList.contains("active"));

  // ③ 回「全部类型」→ 恢复全量(项目灵感回来、无标签 pill 回来、标签轴归零)。
  click(findKind("全部类型"));
  ok("回全部类型:项目灵感回来", shows("FFV-想到项目") && shows("FFV-想到张三"));
  ok("回全部类型:无标签 pill 回来", topicPills().some((p) => p.textContent.includes("无标签")));
  ok("回全部类型:全部类型 pill 高亮", findKind("全部类型")?.classList.contains("active"));

  // ---- 229:标签多选走「或」+ 父子折叠(安卓追齐桌面 219/221)----
  const seed = JSON.parse(localStorage.getItem("__ffv_seed") || "null");
  if (!ok("读到播种 ids(seed.named)", !!seed?.named)) return JSON.stringify(out);
  const { home, kid1, kid2 } = seed.named;
  const byId = (id) => document.querySelector(`#filter-topics .fpill[data-topic-id="${id}"]`);
  const findAll = () => topicPills().find((p) => p.textContent.includes("所有"));
  const findNone = () => topicPills().find((p) => p.textContent.includes("无标签"));

  // ④ 多选并集:张三 + 李四 同时选中 → 两条都在、项目那条不在;两枚 pill 同时高亮。
  click(findTopic("FFV-张三"));
  click(findTopic("FFV-李四"));
  ok("多选:张三+李四两条都在", shows("FFV-想到张三") && shows("FFV-想到李四"));
  ok("多选:项目那条被排除", !shows("FFV-想到项目"));
  ok(
    "多选:两枚 pill 同时高亮",
    findTopic("FFV-张三")?.classList.contains("active") &&
      findTopic("FFV-李四")?.classList.contains("active"),
  );
  ok("多选:「所有」不高亮", !findAll()?.classList.contains("active"));
  // 再点张三 = 切出选集(只剩李四)。
  click(findTopic("FFV-张三"));
  ok("再点张三:切出选集,只剩李四", shows("FFV-想到李四") && !shows("FFV-想到张三"));

  // ⑤ 「无标签」与具体标签互斥(一个条目不可能既无标签又挂着某标签)。
  click(findNone());
  ok("选无标签:李四 pill 不再高亮", !findTopic("FFV-李四")?.classList.contains("active"));
  ok("选无标签:无标签 pill 高亮", findNone()?.classList.contains("active"));
  click(findTopic("FFV-李四"));
  ok("再选李四:无标签 pill 取消高亮", !findNone()?.classList.contains("active"));
  click(findAll());
  ok("点「所有」:清空选集、恢复全量", findAll()?.classList.contains("active") && shows("FFV-想到项目"));

  // ⑤b 157 G4 / P10 起反过来:筛着标签时卡上那枚胶囊**照常显示**(218 起藏掉它,用户读成「被摘了」)。
  //    单选、多选都一样。种子里 FFV-想到张三 挂两标签(张三+项目甲)、FFV-想到李四 只挂李四。
  const cardChips = (marker) => {
    const card = [...document.querySelectorAll("#timeline [data-id]")].find((c) =>
      c.querySelector(".content")?.textContent.includes(marker));
    return card ? [...card.querySelectorAll(".chip")].map((c) => c.textContent) : null;
  };
  click(findTopic("FFV-李四"));
  ok("单选李四:那枚李四 chip 照常在", cardChips("FFV-想到李四")?.some((t) => t.includes("FFV-李四")));
  click(findAll());
  click(findTopic("FFV-张三"));
  const zc = cardChips("FFV-想到张三");
  ok("单选张三:两枚 chip 都在", !!zc && zc.some((t) => t.includes("FFV-张三")) && zc.some((t) => t.includes("FFV-项目甲")), zc);
  click(findTopic("FFV-李四")); // 追加李四 → 变多选
  const zc2 = cardChips("FFV-想到张三");
  ok(
    "多选:张三卡同名 chip 回来(凭哪个标签入选是信息)",
    !!zc2 && zc2.some((t) => t.includes("FFV-张三")) && zc2.some((t) => t.includes("FFV-项目甲")),
    zc2,
  );
  ok("多选:李四卡 chip 也在", cardChips("FFV-想到李四")?.some((t) => t.includes("FFV-李四")));
  click(findAll());
  ok("清回所有:chip 全量回来", cardChips("FFV-想到李四")?.some((t) => t.includes("FFV-李四")));

  // ⑥ 父子折叠:父 FFV-家 出 pill 并带箭头;两子默认收起(在 DOM 里但 .hidden)。
  const parentPill = byId(home);
  if (!ok("父标签 FFV-家 出 pill", !!parentPill)) return JSON.stringify(out);
  const caret = parentPill.querySelector(".fcaret");
  ok("父 pill 带折叠箭头", !!caret);
  ok("默认收起:箭头是 ▸", caret?.textContent === "▸");
  ok(
    "默认收起:两子 pill 存在但 .hidden",
    byId(kid1)?.classList.contains("hidden") && byId(kid2)?.classList.contains("hidden"),
  );
  ok("子 pill 挂 .child + data-parent=父 id", byId(kid1)?.classList.contains("child") && byId(kid1)?.dataset.parent === home);
  ok("子 pill 只显后缀(买菜,不是全名)", byId(kid1)?.textContent.includes("买菜") && !byId(kid1)?.textContent.includes("FFV-家/"));

  // ⑦ 点箭头展开 → 子 pill 露出、箭头翻 ▾;**且不重投影**(展开不是筛选:列表内容不变)。
  const beforeExpand = cardTexts().length;
  click(caret);
  ok("点箭头:两子 pill 露出", !byId(kid1)?.classList.contains("hidden") && !byId(kid2)?.classList.contains("hidden"));
  ok("点箭头:箭头翻 ▾", parentPill.querySelector(".fcaret")?.textContent === "▾");
  ok("点箭头:列表条数不变(展开不是筛选)", cardTexts().length === beforeExpand);
  ok("点箭头:没顺带把父标签筛上(父 pill 未高亮)", !byId(home)?.classList.contains("active"));

  // ⑧ 展开态下点子标签「买菜」→ 只剩那条;收起父标签后,选中的子 pill 仍可见(活筛不藏)。
  click(byId(kid1));
  ok("点子标签买菜:只剩那条", shows("FFV-该买菜了") && !shows("FFV-灯泡坏了") && !shows("FFV-家务总览"));
  const caret2 = byId(home)?.querySelector(".fcaret");
  click(caret2);
  ok("收起父标签:选中的买菜仍可见", !byId(kid1)?.classList.contains("hidden"));
  ok("收起父标签:没选中的修灯藏起来", byId(kid2)?.classList.contains("hidden"));

  // ⑨ 箭头命中盒按手指给足(桌面那枚 1px padding 的小箭头在触屏点不中):≥26×28,
  //    且不外溢父 pill(否则抢邻座 pill 的点击)。量条上那一枚(「筛选」那一层没开过时里头量不出数)。
  const barPill = document.querySelector(`#filter-quick .fpill[data-topic-id="${home}"]`);
  const cbox = barPill?.querySelector(".fcaret")?.getBoundingClientRect();
  const pbox = barPill?.getBoundingClientRect();
  ok("箭头命中盒 ≥26×28", cbox && cbox.width >= 26 && cbox.height >= 28, cbox && { w: +cbox.width.toFixed(1), h: +cbox.height.toFixed(1) });
  ok("箭头不外溢父 pill", cbox && pbox && cbox.right <= pbox.right + 0.5 && cbox.top >= pbox.top - 0.5 && cbox.bottom <= pbox.bottom + 0.5);

  // ⑩ 收场:清回「所有」,别把筛选留在用户脸上。
  click(findAll());
  ok("收场:回到不筛", findAll()?.classList.contains("active") && shows("FFV-想到项目"));

  // ---- ⑪ 收成一排(#161:用户拿着手机说「看板\列\标签占用了大量的空间」,看图拍的)------------------
  // 此前这里验的是「标签行摊开 / 收起 + 过滤框收窄」(用户面 36 / 906 / 907)—— 那几样连同它们的钮都没有了。
  const $ = (id) => document.getElementById(id);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (fn, ms = 1500) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      if (fn()) return true;
      await sleep(40);
    }
    return false;
  };
  const bar = $("filterbar");
  const layer = $("filter-sheet");
  const layerOpen = () => layer.classList.contains("open");
  const quick = $("filter-quick");
  const quickById = (id) => quick.querySelector(`.fpill[data-topic-id="${id}"]`);
  const ids = (box) => [...box.querySelectorAll(".fpill")].map((p) => p.dataset.topicId ?? p.textContent).join("|");
  const seen = [...bar.querySelector(".fbar").children].filter((e) => e.offsetWidth > 0);
  const mids = seen.map((e) => { const r = e.getBoundingClientRect(); return r.top + r.height / 2; });
  ok("⑪ 条上只有一排(露着的几样中线对齐),没在筛时没有第二行", Math.max(...mids) - Math.min(...mids) <= 1.5 && $("filter-now").hidden, { mids, h: Math.round(bar.offsetHeight) });
  ok("⑪ 随记面条上那一排就是标签(与「筛选」里那份逐枚相同)", ids(quick) === ids($("filter-topics")));
  ok("⑪ 随记面没有「任务 ▾」和各列", $("filter-board").hidden && $("filter-stages").childElementCount === 0);

  click($("filter-open"));
  ok("⑪ 点「筛选」:屏底那一层开了,露的是筛选那张脸", (await until(layerOpen)) && !$("filter-panel").hidden && $("filter-boards").hidden);
  await sleep(400); // 等滑上来
  const outside = topicPills()
    .filter((p) => !p.classList.contains("hidden"))
    .filter((p) => {
      const r = p.getBoundingClientRect();
      return r.right > window.innerWidth + 1 || r.left < -1;
    }).length;
  ok("⑪ 层里每一枚标签横向都在屏内(折行,不横划)", outside === 0 && getComputedStyle($("filter-topics")).flexWrap === "wrap", { outside });

  // 换类型不收层(只是把下面这批标签收窄,多半还要接着点);点标签 = 找到了,收层。
  click(findKind("人名"));
  ok("⑪ 换类型:层不收、标签收到那一类里", layerOpen() && !!findTopic("FFV-张三") && !findTopic("FFV-项目甲"));
  click(findTopic("FFV-张三"));
  ok("⑪ 点一枚标签:收层、列表已经筛好", (await until(() => !layerOpen())) && shows("FFV-想到张三") && !shows("FFV-想到李四"));
  const sum = $("filter-sum").textContent;
  ok("⑪ 底下那一行写着筛出几条、哪枚标签、哪个类型", !$("filter-now").hidden && sum === "筛出 1 条 · 标签「FFV-张三」 · 类型「人名」", { sum });
  ok("⑪ 「筛选」那枚变红", $("filter-open").classList.contains("active"));
  click($("filter-off"));
  ok("⑪ 「不筛了」:全回来、那一行收起、「筛选」不红", shows("FFV-想到项目") && $("filter-now").hidden && !$("filter-open").classList.contains("active") && findKind("全部类型").classList.contains("active"));

  // 父标签的箭头:两处各有一枚,展开着没有共用一份 ⇒ 点哪一处,另一处都跟上。
  const childShown = (box) => { const k = box.querySelector(`.fpill[data-topic-id="${kid1}"]`); return !!k && !k.classList.contains("hidden"); };
  const arrows = () => [quickById(home), byId(home)].map((p) => p.querySelector(".fcaret").textContent).join("");
  ok("⑪ 前置:两处都收着", !childShown(quick) && !childShown($("filter-topics")) && arrows() === "▸▸", { arrows: arrows() });
  click(quickById(home).querySelector(".fcaret"));
  await sleep(60);
  ok("⑪ 点条上的箭头:两处都展开", childShown(quick) && childShown($("filter-topics")) && arrows() === "▾▾", { arrows: arrows() });
  click(byId(home).querySelector(".fcaret"));
  await sleep(60);
  ok("⑪ 点层里的箭头:两处都收回", !childShown(quick) && !childShown($("filter-topics")) && arrows() === "▸▸", { arrows: arrows() });

  // 返回键只收层、不动筛选;回车 = 看结果(没到点的那一趟去抖当场投影)+ 收层;组字期的回车不算。
  click($("filter-open"));
  await until(layerOpen);
  ok("⑪ 返回键收的是这一层", window.__zhujianHandleBack() === true && (await until(() => !layerOpen())));
  await sleep(300);
  click($("filter-open"));
  await until(layerOpen);
  const ft = $("filter-text");
  ft.value = "买菜";
  ft.dispatchEvent(new Event("input", { bubbles: true }));
  ft.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, isComposing: true }));
  ok("⑪ 组字期的回车是上屏,不收层", layerOpen());
  ft.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  ok("⑪ 回车:当场出结果并收层", (await until(() => !layerOpen())) && shows("FFV-该买菜了") && !shows("FFV-灯泡坏了"));
  ok("⑪ 底下那一行写着在找哪几个字", $("filter-sum").textContent.endsWith("含「买菜」"), { sum: $("filter-sum").textContent });
  click($("filter-off"));
  ok("⑪ 「不筛了」把写的字也清掉", ft.value === "" && shows("FFV-灯泡坏了"));

  // ---- ⑫ 零计数 pill 的 margin + 筛选条常驻(604)--------------------------------
  //  ⓑ 族展开时子标签那行上下各撑出 40px(用户面 71 第二格,599 立账时根因没查)。根因:
  //     通用空态块那条 `.empty { margin: 40px 0 }` 命中了**计数为 0 的 pill**(499 起它也
  //     挂 `.empty`)⇒ 收窄成 `p.empty`。**必须连正面对照一起判**,否则把那条整个删掉
  //     这一格照样绿。
  //  ⓒ 往下看几屏后想改筛选只能一路滚回顶(604 用户报)⇒ `#filterbar` 改 sticky。
  // ⓑ 当场造两枚探针:判的是**CSS 命中面**,不依赖这一趟种子里恰好有没有零计数标签。
  const zprobe = document.createElement("button");
  zprobe.className = "fpill empty child";
  const pprobe = document.createElement("p");
  pprobe.className = "muted empty";
  quick.append(zprobe, pprobe);
  const zcs = getComputedStyle(zprobe);
  const pcs = getComputedStyle(pprobe);
  ok("⑫ⓑ 零计数 pill 不吃通用空态那条 margin:40px", zcs.marginTop === "0px" && zcs.marginBottom === "0px", {
    mt: zcs.marginTop,
    mb: zcs.marginBottom,
  });
  ok("⑫ⓑ 正面对照:真空态块 <p class='muted empty'> 仍保有 margin:40px", pcs.marginTop === "40px", {
    mt: pcs.marginTop,
  });
  zprobe.remove();
  pprobe.remove();

  // ⓒ `top` 吃的是 JS 量出来的 `--head-h`(顶栏高含 env(safe-area-inset-top),CSS 写不死)。
  // ⇒ 这一格顺带钉住了 JS 那半真的跑了:没跑就回落到 `0px`,当场红。
  const bcs = getComputedStyle(bar);
  const headH = document.querySelector("header").getBoundingClientRect().height;
  ok("⑫ⓒ 筛选条常驻(position:sticky)", bcs.position === "sticky", bcs.position);
  ok("⑫ⓒ 贴在顶栏下沿(top = 量出来的顶栏高,不是写死的 0)", Math.abs(parseFloat(bcs.top) - headH) <= 1.5, {
    top: bcs.top,
    headH: Math.round(headH * 10) / 10,
  });

  out.pass = out.steps.every((s) => s.ok);
  return JSON.stringify(out);
})();
