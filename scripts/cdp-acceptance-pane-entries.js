// @cdp-run single
// 首用入口分层(408-A2)+ 底栏「回收站/归档册」常在(159 / W3 走查 Q2 起;此前 408-A1 是按数据显形)。
//   node scripts/android-cdp.mjs evalfile scripts/cdp-acceptance-pane-entries.js
// 断言不挑库(有没有存量回收站/归档数据都能跑):两枚钮与分隔线**恒显** —— 开局、删一条后、开面清掉探针后、
//   关面后(不论剩没剩)都在。种探针把两面推着走一圈。
//   ⚠ 159 前这里断的是「钮该显 ⟺ 该面非空 ∨ 该面正开着」(关面后空回收站钮隐),Q2 把那条规矩反过来了。
// A2 只在随记面真是空库时断(有数据就如实记 skip,不算失败)。
(async () => {
  const out = { pass: false, steps: [], skipped: [] };
  const ok = (name, cond) => {
    out.steps.push({ name, ok: !!cond });
    return !!cond;
  };
  const click = (el) => el.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  const until = async (fn, ms = 4000) => {
    const t0 = performance.now();
    for (;;) {
      const v = fn();
      if (v) return v;
      if (performance.now() - t0 > ms) return null;
      await new Promise((r) => setTimeout(r, 80));
    }
  };
  const cb = document.getElementById("confirmbar");
  const btnOf = (pane) => document.querySelector(`#bottombar [data-pane="${pane}"]`);
  const cardOf = (id) => document.querySelector(`#timeline [data-id="${id}"]`);
  // #158:第 40 张以后、离屏幕远的只放着一张空占位 ⇒ 要碰卡里头的东西,先滚过去、等它画出来。
  const drawn = (id) =>
    until(() => {
      const c = cardOf(id);
      if (c?.dataset.lazy === undefined) return c;
      c.scrollIntoView({ block: "center" });
      return null;
    }, 3000);

  // 906:卡左边那枚勾完成的圆圈撤了,「完成」在操作面第一层最前面 ⇒ 开这张卡的操作面、点那一枚(同一条写口,回执照旧)。
  const completeCard = async (id) => {
    if (!cardOf(id)?.querySelector(".panel")) click(cardOf(id).querySelector(".content"));
    const b = await until(() => cardOf(id)?.querySelector('.panel [data-pact="complete"]'), 2000);
    if (!b) return false;
    click(b);
    return true;
  };
  const paneOpen = () => document.body.classList.contains("pane-open");
  // 706 起操作面主面只剩四枚(编辑 / 标签 / 留言·转待办 / 更多…),低频那几件
  // (历史 · 移动 · 撤回 · 归档 · 删除)收在「更多…」子面里。⇒ 先把面板弄回**主面**
  // (判据 = `more` 这枚在不在),主面上没有的再钻一层。⛔ 别写成「恒先点 more」——
  // 主面那四枚在更多面里找不着。
  const inPanel = (id, act) =>
    cardOf(id)?.querySelector(`.panel [data-pact="${act}"]`) ??
    (cardOf(id)?.querySelector(".panel") && document.getElementById("more-sheet").classList.contains("open") ? document.querySelector(`#more-list [data-more-act="${act}"]`) : null); // 906:「更多…」是屏底菜单层 ⇒ 面里没有的那几枚到层里找(#more-list [data-more-act])
  const openAct = async (id, act) => {
    for (let i = 0; i < 4; i++) {
      if (!inPanel(id, "more")) {
        const c = cardOf(id);
        if (!c) return null;
        const back = inPanel(id, "back");
        if (back) click(back); // 停在某张子面上:先回主面
        else click((await drawn(id)).querySelector(".content")); // 面板没开:点正文开它
        await until(() => inPanel(id, "more"), 1500);
        continue;
      }
      const hit = inPanel(id, act);
      if (hit) return hit;
      click(inPanel(id, "more"));
      return await until(() => inPanel(id, act), 1500);
    }
    return null;
  };
  // 回收站行的动作钮**要先点开那一行才存在**(509 / 用户面 51:「恢复 / 彻底删」不再常驻,
  // `panes.ts` 只给 `trashOpenId === r.id` 的那一行渲 `.panel`)。⛔ 别退回「直接 querySelector」——
  // 那正是本资产 639 复跑时当场炸掉的地方(`click(null)`):它 2026-08-16 写成,产品 8-27 改了形,
  // 中间**没有人复跑过它**,于是断了 100 多轮没人知道(550 那条「改了哪个前端文件就复跑盯着它的
  // 既有资产」说的就是这个)。同 `openAct` 的形:点开 → 等 → 拿。
  const trashAct = async (id, act) => {
    const rowOf = () => document.querySelector(`[data-trash="${id}"]`);
    for (let i = 0; i < 3; i++) {
      const hit = rowOf()?.querySelector(`[data-trash-act="${act}"]`);
      if (hit) return hit;
      const r = rowOf();
      if (!r) return null;
      click(r.querySelector(".content") ?? r);
      const got = await until(() => rowOf()?.querySelector(`[data-trash-act="${act}"]`), 1500);
      if (got) return got;
    }
    return null;
  };
  // 归档册同形(`sealedOpenId` 才渲 `[data-unseal]`),同一个坑同一天逮到,写法照抄上面那只。
  const sealedAct = async (id) => {
    const rowOf = () => document.querySelector(`[data-sealed="${id}"]`);
    for (let i = 0; i < 3; i++) {
      const hit = rowOf()?.querySelector(`[data-unseal="${id}"]`);
      if (hit) return hit;
      const r = rowOf();
      if (!r) return null;
      click(r.querySelector(".content") ?? r);
      const got = await until(() => rowOf()?.querySelector(`[data-unseal="${id}"]`), 1500);
      if (got) return got;
    }
    return null;
  };
  // 二拍:点动作钮 → 确认条 → yes,全在一发内连点
  const twoTap = async (btn) => {
    click(btn);
    if (!(await until(() => !cb.hidden, 1500))) return false;
    click(document.getElementById("confirmbar-yes"));
    return true;
  };

  const marker = `【CDP验收】pane显形 ${Date.now()}`;
  let id = null;
  try {
    // ---- 0:切任务面,记初态 ----
    const tasksBtn = document.querySelector('#bottombar [data-mode="tasks"]');
    click(tasksBtn);
    if (!ok("切到任务面", await until(() => tasksBtn.classList.contains("active"), 2000)))
      return JSON.stringify(out);
    out.initial = { trashHidden: btnOf("trash").hidden, sealedHidden: btnOf("sealed").hidden };
    ok("Q2 开局两枚钮与分隔线都在", !btnOf("trash").hidden && !btnOf("sealed").hidden && !document.getElementById("nav-sep").hidden);

    // ---- 1:种探针任务 → 删除 → trash 钮必显 ----
    const ta = document.getElementById("text");
    ta.value = marker;
    click(document.getElementById("save"));
    const card = await until(() =>
      [...document.querySelectorAll("#timeline [data-id]")].find((c) =>
        c.querySelector(".content")?.textContent.includes(marker),
      ),
    );
    if (!ok("探针任务入时间轴", !!card)) return JSON.stringify(out);
    id = card.dataset.id;
    const del = await openAct(id, "del");
    if (!ok("操作面有删除钮", !!del)) return JSON.stringify(out);
    // 902(用户拍 R3)起删卡片一点即删、不弹确认条
    click(del);
    if (!ok("删除一点即删(不弹确认条)", cb.hidden && (await until(() => !cardOf(id), 3000)) !== null)) return JSON.stringify(out);
    ok("删除后 trash 钮显形", (await until(() => !btnOf("trash").hidden, 3000)) !== null);

    // ---- 2:开回收站,只 purge 探针(存量不动),验面开着与关面后钮都在 ----
    click(btnOf("trash"));
    if (!ok("回收站面开了", await until(() => paneOpen(), 2000))) return JSON.stringify(out);
    const probeRow = await until(() => document.querySelector(`[data-trash="${id}"]`), 2500);
    if (!ok("探针在回收站", !!probeRow)) return JSON.stringify(out);
    const purgeBtn = await trashAct(id, "purge");
    if (!ok("探针行点得开、彻底删钮在", !!purgeBtn)) return JSON.stringify(out);
    if (!ok("彻底删二拍成立", await twoTap(purgeBtn))) return JSON.stringify(out);
    await until(() => !document.querySelector(`[data-trash="${id}"]`), 3000);
    const trashLeft = document.querySelectorAll("[data-trash]").length;
    ok("面开着时钮保显(activePane 保护)", !btnOf("trash").hidden);
    // 关面(再点同钮 toggle)→ 159 / Q2 起钮常在,不随剩余数据显隐
    click(btnOf("trash"));
    await until(() => !paneOpen(), 2000);
    // 159 / Q2:空了也常在(此前空回收站关面后钮隐 —— 清空后想再进去没有路)。
    ok(`关面后回收站钮仍在(剩 ${trashLeft} 条)`, !(await until(() => btnOf("trash").hidden, 1200)));

    // ---- 3:归档一条 → sealed 钮显;取消归档 → 按剩余显隐 ----
    ta.value = marker + " 归档探针";
    click(document.getElementById("save"));
    const card2 = await until(() =>
      [...document.querySelectorAll("#timeline [data-id]")].find((c) =>
        c.querySelector(".content")?.textContent.includes("归档探针"),
      ),
    );
    if (!ok("第二探针入轴", !!card2)) return JSON.stringify(out);
    id = card2.dataset.id;
    await completeCard(id); // 完成(906 起走操作面那枚「完成」;407 回执无妨)
    await until(() => cardOf(id)?.classList.contains("done"), 3000);
    const seal = await openAct(id, "seal");
    if (!ok("操作面有入册钮", !!seal)) return JSON.stringify(out);
    click(seal); // 158 G3 / Q3 起单张归档一点即归(+ 6 s 撤销),不再二拍
    ok("归档一点即归、不弹确认条", cb.hidden);
    await until(() => !cardOf(id), 3000);
    ok("归档后 sealed 钮显形", (await until(() => !btnOf("sealed").hidden, 3000)) !== null);
    // 开归档册,取消归档探针(把归档册清回初态;存量归档不动)
    click(btnOf("sealed"));
    await until(() => paneOpen(), 2000);
    if (!ok("归档册里有探针", (await until(() => document.querySelector(`[data-sealed="${id}"]`), 2500)) !== null))
      return JSON.stringify(out);
    const unsealBtn = await sealedAct(id);
    if (!ok("探针行点得开、取消入册钮在", !!unsealBtn)) return JSON.stringify(out);
    click(unsealBtn);
    await until(() => !document.querySelector(`[data-sealed="${id}"]`), 3000);
    // ⛔ 数的是**行**(`[data-sealed]`),不是钮(`[data-unseal]`)—— 钮只长在展开的那一行上,
    //    照旧数钮的话「归档册还剩几条」恒 0,下面那条显隐谓词就永远走空库那一支。
    const sealedLeft = document.querySelectorAll("[data-sealed]").length;
    ok("面开着时 sealed 钮保显", !btnOf("sealed").hidden);
    click(btnOf("sealed"));
    await until(() => !paneOpen(), 2000);
    ok(`关面后归档钮仍在(剩 ${sealedLeft} 条)`, !(await until(() => btnOf("sealed").hidden, 1200)));

    // ---- 4(A2):随记面空库则空态带引导副行 ----
    const ideasBtn = document.querySelector('#bottombar [data-mode="ideas"]');
    click(ideasBtn);
    await until(() => ideasBtn.classList.contains("active"), 2000);
    await new Promise((r) => setTimeout(r, 300));
    const ideaCards = document.querySelectorAll("#timeline [data-id]").length;
    if (ideaCards === 0) {
      const empty = document.querySelector("#timeline .empty");
      ok("A2 空态在场", !!empty);
      ok("A2 空态带引导副行(两行形)", !!empty && empty.innerHTML.includes("<br"));
    } else {
      out.skipped.push(`A2:随记面有 ${ideaCards} 条存量,空态断言跳过`);
    }
    click(tasksBtn);
    await until(() => tasksBtn.classList.contains("active"), 2000);
  } finally {
    // 清场:第二探针此刻是 done 在任务轴,删+彻底删;关掉误留的面
    if (id && cardOf(id)) {
      const del = await openAct(id, "del");
      if (del) {
        click(del);
        await until(() => !cardOf(id));
      }
      if ((await until(() => !btnOf("trash").hidden, 3000)) !== null) {
        click(btnOf("trash"));
        await until(() => paneOpen(), 2000);
        if ((await until(() => document.querySelector(`[data-trash="${id}"]`), 2500)) !== null) {
          const purge = await trashAct(id, "purge"); // ⛔ 同上:钮要先点开那一行才有(509)
          if (purge) {
            await twoTap(purge);
            await until(() => !document.querySelector(`[data-trash="${id}"]`));
          }
        }
        if (paneOpen()) {
          click(btnOf("trash"));
          await until(() => !paneOpen(), 2000);
        }
      }
    }
  }
  ok("清场:探针零残留", !cardOf(id) && !document.querySelector(`[data-trash="${id}"]`));
  out.pass = out.steps.every((s) => s.ok);
  return JSON.stringify(out);
})();
