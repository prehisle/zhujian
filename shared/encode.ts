/** 把画布编成 JPEG / PNG。编不出来回 null。
 *  ⚠ Chromium 编这两种是**趁页面空闲**一小段一小段编的,而页面一静下来它往往就不再给空闲 ⇒ 干等到它自己的保底时限。
 *  真正干活只要 0.1–0.3 秒的一张:手机上(vivo)恒 4 秒多、偶尔 13 秒,云端的 Windows 上 1–6 秒(#158)。
 *  编的时候一直要着帧,空闲就一直有。⛔ 别处要编这两种也走这里,别直接叫 `toBlob`(WebP 不走空闲那条,不用管)。 */
export function encodeCanvas(c: HTMLCanvasElement, type: "image/jpeg" | "image/png", quality?: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    let going = true;
    c.toBlob(
      (blob) => {
        going = false;
        resolve(blob);
      },
      type,
      quality,
    );
    const tick = (): void => {
      if (going) requestAnimationFrame(tick);
    };
    tick();
  });
}
