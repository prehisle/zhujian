/** 一张图的字节 → base64(不带 `data:` 那段头),过桥给 `add_item_image`。
 *  ⛔ 别换回「逐段 fromCharCode 再 btoa」:一张 6 MB 的照片,手机上要 0.36 秒(电脑 0.13 秒)、全压在页面脚本上;
 *  交给浏览器自己转是 0.07 秒(0.014 秒),结果逐字相同(#158)。 */
export function toBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const url = reader.result as string;
      resolve(url.slice(url.indexOf(",") + 1));
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}
