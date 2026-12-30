import common from '@ohos.app.ability.common';

/**
 * 页面 → ArkTS 的第四座桥:系统「字体大小」现在放大了几倍(#114)。挂成页面里的 `window.__zhujianFont`。
 *
 * 网页组件自己不跟系统的字体大小,Rust 侧也够不着(`ArkHelper` 没那一格)⇒ 页面开头那段脚本
 * (`ohos/src-tauri/src/lib.rs::text_size`)来这里问一次,乘上朱简自己那四档。人在系统设置里改了,
 * 由 `EntryAbility.onConfigurationUpdate` 送进页面。
 */
export class FontBridge {
  private ctx: common.UIAbilityContext;

  constructor(ctx: common.UIAbilityContext) {
    this.ctx = ctx;
  }

  /** ⚠ 名字与 `lib.rs::text_size` 里那一处绑死;同步接口,页面当场就拿到数(晚一拍 = 字号跳一下)。 */
  scale(): number {
    return this.ctx.config.fontSizeScale ?? 1;
  }
}
