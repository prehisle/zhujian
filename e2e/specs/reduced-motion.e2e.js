import { goNotebook } from "./support.js";

// 系统关掉动画时(Windows 的「动画效果」、macOS 的「减弱动态效果」),theme.css 把过渡压到 0.01ms。没写过渡的元素默认是「什么都过渡、
// 用时 0」⇒ 只改用时,它们就真开始过渡,改完尺寸马上去量,量到的还是改之前的(#75:云端那几台 Windows 关着动画,五例红都是它)。
// 机器上开没开动画不由这里定 ⇒ 把那条规则的内容原样再铺一遍,等于开着「减弱」。
describe("系统关掉动画时", () => {
  before(async () => {
    await goNotebook("inbox");
    const found = await browser.execute(() => {
      const inner = [];
      for (const sheet of document.styleSheets)
        for (const rule of sheet.cssRules)
          if (rule instanceof CSSMediaRule && rule.conditionText.includes("prefers-reduced-motion")) inner.push(...[...rule.cssRules].map((r) => r.cssText));
      const style = document.createElement("style");
      style.id = "zz-motion";
      style.textContent = `${inner.join("\n")}\n.zz-fade { transition: opacity 0.3s; }`;
      document.head.append(style);
      return inner.length;
    });
    expect(found).toBeGreaterThan(0); // 前置:真找到了那条规则
  });
  after(async () => {
    await browser.execute(() => {
      document.querySelector("#zz-motion").remove();
      document.querySelector(".zz-box")?.remove();
    });
  });

  it("没写过渡的元素:改完尺寸、位置马上量,量到的就是新的", async () => {
    const r = await browser.execute(async () => {
      const box = document.createElement("div");
      box.className = "zz-box";
      box.style.cssText = "position: fixed; left: 0; top: 0; width: 100px; height: 10px;";
      document.body.append(box);
      const frame = () => new Promise((ok) => requestAnimationFrame(() => ok()));
      const stale = { width: 0, transform: 0 };
      for (let i = 1; i <= 10; i++) {
        await frame(); // 先画出来一回:从没画过的元素不起过渡
        box.style.width = `${100 + i * 10}px`;
        if (Math.round(box.getBoundingClientRect().width) !== 100 + i * 10) stale.width++;
        await frame();
        box.style.transform = `translateX(${i * 10}px)`;
        if (Math.round(box.getBoundingClientRect().left) !== i * 10) stale.transform++;
      }
      return { stale, duration: parseFloat(getComputedStyle(box).transitionDuration) };
    });
    expect(r.duration).toBeGreaterThan(0); // 前置:那条规则真盖在它身上
    expect(r.stale).toEqual({ width: 0, transform: 0 });
  });

  it("自己写了过渡的元素:「过渡完了」那一声照旧来", async () => {
    const r = await browser.execute(async () => {
      const box = document.querySelector(".zz-box");
      box.classList.add("zz-fade");
      const frame = () => new Promise((ok) => requestAnimationFrame(() => ok()));
      await frame();
      await frame();
      const ended = new Promise((ok) => {
        box.addEventListener("transitionend", (e) => ok(e.propertyName), { once: true });
        setTimeout(() => ok("没来"), 2000);
      });
      box.style.opacity = "0.5";
      return { ended: await ended, duration: parseFloat(getComputedStyle(box).transitionDuration) };
    });
    expect(r.duration).toBeLessThan(0.001); // 前置:用时真被压短了
    expect(r.ended).toBe("opacity");
  });
});
