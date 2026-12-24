import { browser, $, expect } from "@wdio/globals";
import { invoke, goNotebook } from "./support.js";

// 拖拽打标签(1a/1b):任务卡拖到标签 pill、或标签 pill 拖到任务卡,松手即打上该标签。
// 合成 HTML5 拖拽(同 board.e2e.js 的 escape hatch):看板从自己的闭包读被拖对象
// (卡片=dragging / 标签=draggingTopic,均在 dragstart 置),故合成事件走的是与真实
// 指针拖拽一模一样的代码路径。落库判据仍是后端 list_tasks(DOM 由拖拽驱动、库是真相)。
async function dragCardToPill(taskTitle, topicId) {
  await browser.execute(
    (title, tid) => {
      const card = [...document.querySelectorAll(".tcard")].find((c) => c.textContent.includes(title));
      const pill = document.querySelector(`.tf-pill[data-topic-id="${tid}"]`);
      const dt = new DataTransfer();
      card.dispatchEvent(new DragEvent("dragstart", { bubbles: true, dataTransfer: dt }));
      pill.dispatchEvent(new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer: dt }));
      pill.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: dt }));
      card.dispatchEvent(new DragEvent("dragend", { bubbles: true, dataTransfer: dt }));
    },
    taskTitle,
    topicId,
  );
}
async function dragPillToCard(topicId, taskTitle) {
  await browser.execute(
    (tid, title) => {
      const pill = document.querySelector(`.tf-pill[data-topic-id="${tid}"]`);
      const card = [...document.querySelectorAll(".tcard")].find((c) => c.textContent.includes(title));
      const dt = new DataTransfer();
      pill.dispatchEvent(new DragEvent("dragstart", { bubbles: true, dataTransfer: dt }));
      card.dispatchEvent(new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer: dt }));
      card.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: dt }));
      pill.dispatchEvent(new DragEvent("dragend", { bubbles: true, dataTransfer: dt }));
    },
    topicId,
    taskTitle,
  );
}

describe("任务看板 · 拖拽打标签(卡 ↔ 标签 pill 双向)", () => {
  const TASK = "E2E-拖签任务";
  const ANCHOR = "E2E-拖签锚点";
  const A = "E2E-拖签-甲";
  const B = "E2E-拖签-乙";
  let idA, idB, taskId;

  // 后端真相:TASK 当前挂的标签名(排序)。
  const tagTitles = async () => {
    const t = (await invoke("list_tasks")).find((x) => x.id === taskId);
    return (t?.topics ?? []).map((tp) => tp.title).sort();
  };

  before(async () => {
    idA = await invoke("create_topic", { title: A });
    idB = await invoke("create_topic", { title: B });
    // 锚点任务同时挂 A、B,让两个 pill 都渲出来(0 计数的标签 pill 会被隐藏)。
    const anchor = await invoke("create_task", { title: ANCHOR, topicId: idA });
    await invoke("add_task_topic", { id: anchor, topicId: idB });
    taskId = await invoke("create_task", { title: TASK, topicId: null }); // 生而无标签
    await goNotebook("board");
    await $(`.tcard*=${TASK}`).waitForExist({ timeout: 10000 });
    await $(`.tf-pill[data-topic-id="${idA}"]`).waitForExist({ timeout: 5000 });
  });

  it("任务卡拖到标签 pill → 打上该标签", async () => {
    expect(await tagTitles()).toEqual([]); // 起点无标签
    await dragCardToPill(TASK, idA);
    await browser.waitUntil(async () => (await tagTitles()).includes(A), {
      timeout: 8000,
      timeoutMsg: "卡→pill 未打上标签",
    });
    expect(await tagTitles()).toEqual([A]);
  });

  it("标签 pill 拖到任务卡 → 打上该标签(与已有共存,不是替换)", async () => {
    await $(`.tf-pill[data-topic-id="${idB}"]`).waitForExist({ timeout: 5000 });
    await dragPillToCard(idB, TASK);
    await browser.waitUntil(async () => (await tagTitles()).includes(B), {
      timeout: 8000,
      timeoutMsg: "pill→卡 未打上标签",
    });
    expect(await tagTitles()).toEqual([A, B].sort());
  });

  it("再拖一个已挂的标签 → 幂等:标签不变、不弹错误横幅", async () => {
    await dragCardToPill(TASK, idA); // A 已在 → dropTagOnTask 里 taskHasTopic 命中,不落库
    await browser.pause(300); // 给「若真误发」一点落库+报错的时间
    expect(await tagTitles()).toEqual([A, B].sort());
    await expect($("#op-err")).not.toBeDisplayed(); // 没走后端 → 没有报错横幅
  });

  it("拖着卡片出了列区(页头的标签、侧栏):刚经过那一列的高亮与插入线收掉,回到列上再亮", async () => {
    const seen = await browser.execute(
      (title, tid) => {
        const card = [...document.querySelectorAll(".tcard")].find((c) => c.textContent.includes(title));
        const col = card.closest(".col").nextElementSibling;
        const dt = new DataTransfer();
        const over = (el) => {
          el.dispatchEvent(new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer: dt }));
          return [document.querySelectorAll(".col-body.drop-hover").length, document.querySelectorAll(".drop-line").length];
        };
        card.dispatchEvent(new DragEvent("dragstart", { bubbles: true, dataTransfer: dt }));
        const pill = document.querySelector(`.tf-pill[data-topic-id="${tid}"]`);
        const out = [over(col), over(pill), over(col), over(document.querySelector(".sidebar"))];
        card.dispatchEvent(new DragEvent("dragend", { bubbles: true, dataTransfer: dt }));
        return out;
      },
      TASK,
      idB,
    );
    expect(seen).toEqual([[1, 1], [0, 0], [1, 1], [0, 0]]);
  });

  it("按在 ⋯ 钮 / 标签 chip 上那一按不拖卡(松开即恢复),按在标题上照拖(用户面 99)", async () => {
    // 静态事实:卡片 draggable=true(手动序下的拖源)。动态事实:mousedown 落在 ⋯ 钮 / 标签 chip
    // 上 ⇒ draggable 临时关掉(这一按归控件自己,手抖挪几像素也不会起拖吞掉点击),mouseup 恢复;
    // 落在标题上 ⇒ 照旧是拖源(看板卡是标题不是正文,划不选是老取舍)。⚠ 这里证的是处理器;
    // 「子元素 draggable=false 挡不住父卡起拖、关掉之后引擎真不起拖」那格是引擎判定,用 CDP 在真
    // WebView2 上量(progress-log 671 补 / 672)。
    const facts = await browser.execute((title) => {
      const card = [...document.querySelectorAll(".tcard")].find((c) => c.textContent.includes(title));
      const down = (sel) => card.querySelector(sel).dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
      const up = () => document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 0 }));
      const out = { atRest: card.draggable };
      down(".hk-btn");
      out.pressedOnMenuBtn = card.draggable;
      up();
      out.releasedAfterMenuBtn = card.draggable;
      down(".chip.topic.set .chip-label");
      out.pressedOnChip = card.draggable;
      up();
      out.releasedAfterChip = card.draggable;
      down(".ttitle");
      out.pressedOnTitle = card.draggable;
      up();
      return out;
    }, TASK);
    expect(facts).toEqual({
      atRest: true,
      pressedOnMenuBtn: false,
      releasedAfterMenuBtn: true,
      pressedOnChip: false,
      releasedAfterChip: true,
      pressedOnTitle: true,
    });
  });
});
