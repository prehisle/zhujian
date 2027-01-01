// 成批改用户看得见的字:两端字典 + 壳里的静态原文一次改完,并列出谁还在引用旧句子。写法见 skill zhujian-copy。
//
// 用法:node scripts/copy-apply.mjs <树> <表.mjs> [--write]     不带 --write 只核不写
// 表:  export default { "键": ["中文", "英文(可省,省了不动)"], "D:键": […], "A:键": […] }
//       不带前缀 = 两端有这个键的都改;D: 只改桌面,A: 只改手机。
// --write 时在表旁边落一份 <表>.pairs.json(改前改后),做对照页用。
// 末尾那串「文件:行」是还含旧句子片段的测试 / 文档 / Rust:按片段找,会多报,逐条看;Rust 那些是 err.ts 的锚,别改。
import fs from "node:fs"; import path from "node:path"; import {execFileSync} from "node:child_process"; import {pathToFileURL} from "node:url";
const [root,tab,w]=process.argv.slice(2); const map=(await import(pathToFileURL(path.resolve(tab)))).default;
const ends={D:"src/locales",A:"android/src/locales"}, shells={D:["index.html","notebook.html","lightbox.html"],A:["android/index.html"]};
const LINE=/^(\s*"([\w.]+)": \{ zh: )"((?:[^"\\]|\\.)*)", en: "((?:[^"\\]|\\.)*)"( \},?.*)$/;
const ph=s=>(s.match(/\{[\w|]+\}/g)||[]).map(x=>x.replace(/\|.*/,"}")).sort().filter((x,i,a)=>a.indexOf(x)===i).join();
const hit=new Set(), pairs=[]; let n=0;
for(const [e,dir] of Object.entries(ends)){
  const sh=Object.fromEntries(shells[e].map(f=>[f,fs.readFileSync(path.join(root,f),"utf8")]));
  for(const f of fs.readdirSync(path.join(root,dir))){ const p=path.join(root,dir,f); const L=fs.readFileSync(p,"utf8").split("\n"); let ch=0;
    L.forEach((l,i)=>{const m=l.match(LINE); if(!m) return; const k=m[2]; const mk=map[`${e}:${k}`]?`${e}:${k}`:map[k]?k:null; if(!mk) return; hit.add(mk);
      const [zh,en]=map[mk]; if(ph(zh)!==ph(m[3])) console.log("占位符不同",e,k,ph(m[3]),"→",ph(zh));
      if(zh===m[3]&&(!en||en===m[4])) return; pairs.push({e,k,old:m[3],zh,oldEn:m[4],en:en??null}); n++; ch=1;
      L[i]=`${m[1]}"${zh}", en: "${en??m[4]}"${m[5]}`;
      for(const s in sh) sh[s]=sh[s].split("\n").map(x=>x.includes(`="${k}"`)?x.split(m[3]).join(zh):x).join("\n"); });
    if(ch&&w) fs.writeFileSync(p,L.join("\n")); }
  if(w) for(const s in sh) fs.writeFileSync(path.join(root,s),sh[s]);
}
for(const p of pairs) if(p.e==="A"){const d=pairs.find(q=>q.e==="D"&&q.k===p.k&&q.zh===p.zh&&q.old!==p.old); if(d) console.log("两端原来说得不一样,却换成了同一句(分开写,别丢了哪一端特有的意思)",p.k);}
for(const [k,[zh]] of Object.entries(map)) if([...zh].length>40) console.log(`偏长 ${[...zh].length} 字`,k,"—— 删得掉就删,后果和隐私除外");
for(const k in map) if(!hit.has(k)) console.log("没这个键",k);
console.log("改",n,"句"); if(w) fs.writeFileSync(tab.replace(/\.mjs$/,".pairs.json"),JSON.stringify(pairs,null,1));
// 旧句子还被谁引用
const files=execFileSync("git",["-C",root,"ls-files"],{encoding:"utf8",maxBuffer:1e8}).split("\n").filter(f=>/^(e2e|scripts|src|android\/src|mobile|ohos|docs\/user-guide|site|readme|core\/src|src-tauri\/src|\.claude)/.test(f)&&/\.(js|mjs|ts|md|html|rs|ps1)$/.test(f)&&!/locales\/|site-(app|cool)/.test(f));
const seen=new Set();
for(const f of files){ let t; try{t=fs.readFileSync(path.join(root,f),"utf8")}catch{continue} t.split("\n").forEach((l,i)=>{ if(/^\s*(\/\/|\*|\/\*|#)/.test(l)) return;
  for(const p of pairs){ const frags=p.old.split(/\{\w+\}|[,。:;()?!]/).map(s=>s.trim()).filter(s=>s.length>=6&&!p.zh.includes(s)); const h=frags.find(s=>l.includes(s)); if(h){const key=f+i; if(seen.has(key)) return; seen.add(key); console.log(`${f}:${i+1} [${p.k}] «${h}»`);} } }); }
