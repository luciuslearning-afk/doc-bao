/* Tìm bong bóng thoại trên máy, ở luồng riêng. Nhận các mảnh 448x448 của một trang, trả khung [x0,y0,x1,y1,điểm,loại]
   loại 0 = bong bóng, 1 = chữ trong bong bóng, 2 = chữ ngoài bong bóng. seq = thứ tự đọc (rtl, ltr).
   Sửa file này thì tăng số ?n ở index.html */
import * as ort from './ort.mjs';
ort.env.wasm.numThreads = 1;
/* GitHub Pages coi mọi file là mới sau mỗi lần đăng, nên tự giữ bản đã tải. Đổi file thì tăng số KEEP. */
const N = 448, KEEP = 'tu-manga-ai-1';
async function file(name) {
  const u = new URL('./' + name, import.meta.url).href;let c = null;
  try { c = await caches.open(KEEP); const hit = await c.match(u); if (hit) return await hit.arrayBuffer(); } catch {}
  const r = await fetch(u); if (!r.ok) throw Error(name + ' ' + r.status);
  const b = await r.arrayBuffer(); try { await c?.put(u, new Response(b)); } catch {}
  return b;
}
const ready = (async () => {
  const [wasm, model] = await Promise.all([file('ort.wasm'), file('bubble.onnx')]);
  caches.keys().then(l => l.filter(k => k.startsWith('tu-manga-ai-') && k !== KEEP).forEach(k => caches.delete(k))).catch(() => {});
  ort.env.wasm.wasmBinary = wasm;
  return ort.InferenceSession.create(new Uint8Array(model), { executionProviders: ['wasm'] });
})();
ready.then(() => postMessage({ ready: 1 }), e => postMessage({ fail: String(e?.message || e) }));
const over = (a, b) => {
  const i = Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
  const A = (a[2] - a[0]) * (a[3] - a[1]), B = (b[2] - b[0]) * (b[3] - b[1]);
  return [i / (A + B - i + 1e-6), i / (Math.min(A, B) + 1e-6)];
};
/* tìm khung tranh. page = ảnh RGBA cạnh chia hết cho 32, k = tỉ lệ so với trang gốc */
let pan = null;
const panel = () => pan ??= file('panel.onnx').then(b => ort.InferenceSession.create(new Uint8Array(b), { executionProviders: ['wasm'] })).catch(e => { pan = null; throw e; });
async function panels({ w, h, k, buf }) {
  const s = await panel(), u = new Uint8ClampedArray(buf), n = w * h, f = new Float32Array(3 * n), P = [];
  for (let i = 0; i < n; i++) { f[i] = (u[i * 4 + 2] - 103.53) / 57.375; f[n + i] = (u[i * 4 + 1] - 116.28) / 57.12; f[2 * n + i] = (u[i * 4] - 123.675) / 58.395; }
  const o = await s.run({ input: new ort.Tensor('float32', f, [1, 3, h, w]) });
  [8, 16, 32].forEach((st, l) => {
    const [, , H, W] = o['c' + l].dims, c = o['c' + l].data, d = o['r' + l].data, m = H * W;
    for (let i = 0; i < m; i++) { const p = 1 / (1 + Math.exp(-c[m + i])); if (p < .35) continue; const x = i % W * st, y = (i / W | 0) * st; P.push([(x - d[i]) / k, (y - d[m + i]) / k, (x + d[2 * m + i]) / k, (y + d[3 * m + i]) / k, p]); }
  });
  return tidyPanels(P);
}
/* bỏ khung thừa: trùng khung chắc hơn, trùm lên các khung khác, hoặc điểm thấp mà phần lớn đã nằm trong khung khác. P = [x0,y0,x1,y1,điểm] */
function tidyPanels(P){
  const ar=b=>(b[2]-b[0])*(b[3]-b[1]),X=(a,b)=>Math.max(0,Math.min(a[2],b[2])-Math.max(a[0],b[0]))*Math.max(0,Math.min(a[3],b[3])-Math.max(a[1],b[1])),K=[];
  for(const b of[...P].sort((a,b)=>b[4]-a[4])){
    let on=0,cover=0,ok=true;for(const q of K){const x=X(b,q);if(x/(ar(b)+ar(q)-x)>.5){ok=false;break}on+=x;if(x/ar(q)>.8)cover+=ar(q)}
    if(ok&&!(cover>ar(b)*.5)&&!(on>ar(b)*.45&&b[4]<.7))K.push(b)}
  return K}
/* two = bề ngang ảnh nếu là ảnh chụp cả hai trang sách: đọc hết một trang rồi mới sang trang kia.
   xếp các khung tranh: cắt thành hàng (trên trước), không cắt được thì cắt thành cột (theo chiều đọc). Khung nghiêng hơi lấn nhau vẫn được */
function orderPanels(P,rtl,two){
  const inside=(a,b)=>Math.max(0,Math.min(a[2],b[2])-Math.max(a[0],b[0]))*Math.max(0,Math.min(a[3],b[3])-Math.max(a[1],b[1]))/((a[2]-a[0])*(a[3]-a[1])+1e-6),ar=b=>(b[2]-b[0])*(b[3]-b[1]);
  const kid=new Map;P.forEach((a,i)=>{let m=-1;P.forEach((b,j)=>{if(i!==j&&ar(b)>ar(a)*1.3&&inside(a,b)>.8&&(m<0||ar(b)<ar(P[m])))m=j});if(m>=0)kid.set(i,m)});
  const best=(ids,a,b)=>{let r=null;for(const e of ids.flatMap(i=>[P[i][a],P[i][b]])){let c=0,n=0;for(const i of ids){const lo=P[i][a],hi=P[i][b],f=Math.min(1,Math.max(0,(e-lo)/(hi-lo)));c=Math.max(c,Math.min(f,1-f));if(f>=.5)n++}if(n&&n<ids.length&&(!r||c<r.c-1e-6))r={c,e}}return r};
  const out=[],put=i=>{const k=[...kid].filter(([,m])=>m===i).map(([c])=>c),A=[],Z=[];for(const c of k){const p=P[i],x=((P[c][0]+P[c][2])/2-p[0])/(p[2]-p[0]),y=((P[c][1]+P[c][3])/2-p[1])/(p[3]-p[1]);((rtl?1-x:x)+y<.8?A:Z).push(c)}
    const s=(a,b)=>P[a][1]-P[b][1];A.sort(s).forEach(put);out.push(i);Z.sort(s).forEach(put)};
  (function go(ids){
    if(ids.length<2)return void ids.forEach(put);
    const h=best(ids,1,3),v=best(ids,0,2);let hor=null;if(two&&v&&v.c<=.08&&Math.abs(v.e/two-.5)<.07)hor=false;else for(const t of[.06,.12,.2,.3,.51]){if(h&&h.c<=t){hor=true;break}if(v&&v.c<=t){hor=false;break}}
    if(hor===null)return void ids.sort((a,b)=>P[a][1]-P[b][1]).forEach(put);
    const e=hor?h.e:v.e,a=hor?1:0,b=hor?3:2,f=ids.filter(i=>(e-P[i][a])/(P[i][b]-P[i][a])>=.5),s=ids.filter(i=>!f.includes(i));
    if(hor||!rtl){go(f);go(s)}else{go(s);go(f)}
  })(P.map((_,i)=>i).filter(i=>!kid.has(i)));
  return out}
/* thứ tự bong bóng: khung nào chứa nhiều nhất thì thuộc khung đó (bằng nhau thì khung nhỏ), hết khung này mới sang khung kế */
function orderBubbles(B,P,rtl,two){
  const po=orderPanels(P,rtl,two),rank=[];po.forEach((p,k)=>rank[p]=k);const ar=b=>(b[2]-b[0])*(b[3]-b[1]);
  const own=B.map(b=>{let m=-1,s=0;P.forEach((p,j)=>{const o=Math.max(0,Math.min(b[2],p[2])-Math.max(b[0],p[0]))*Math.max(0,Math.min(b[3],p[3])-Math.max(b[1],p[1]))/ar(b),v=o>.9?2-ar(p)/1e9:o;if(o>.05&&v>s){s=v;m=j}});
    if(m<0){let d=1e9;const x=(b[0]+b[2])/2,y=(b[1]+b[3])/2;P.forEach((p,j)=>{const q=Math.hypot(Math.max(p[0]-x,0,x-p[2]),Math.max(p[1]-y,0,y-p[3]));if(q<d){d=q;m=j}})}return m});
  const g=new Map;own.forEach((p,i)=>g.set(p,[...g.get(p)||[],i]));
  return[...g.keys()].sort((a,b)=>rank[a]-rank[b]).flatMap(p=>{const l=g.get(p),X=rtl?Math.max(...l.map(i=>B[i][2])):Math.min(...l.map(i=>B[i][0])),Y=Math.min(...l.map(i=>B[i][1])),D=i=>Math.hypot(rtl?X-B[i][2]:B[i][0]-X,B[i][1]-Y);return l.sort((a,b)=>D(a)-D(b))})}
/* khung nào đáng nhảy tới: bong bóng, chữ mà AI không thấy viền bong bóng, và lời dẫn đủ lớn; bỏ khung trùng nhau, số trang */
function worth(K, w, h) {
  const A = b => (b[2] - b[0]) * (b[3] - b[1]) / (w * h), inn = (a, b) => over(a, b)[1];
  let bub = K.filter(b => b[5] === 0 && A(b) > .001);
  bub = bub.filter(b => { const i = bub.filter(o => o !== b && inn(o, b) > .85), small = i.filter(o => A(o) < A(b)); return small.length > 1 || i.length === small.length || i.some(o => bub.filter(q => q !== o && A(q) < A(o) && inn(q, o) > .85).length > 1); });
  bub = bub.filter(b => bub.filter(o => o !== b && A(o) < A(b) && inn(o, b) > .85).length < 2);
  const out = [...bub];
  for (const b of K.filter(b => b[5] === 1 && A(b) > .001).concat(K.filter(b => b[5] === 2 && A(b) > .0035 && b[4] > .45))) if (out.every(o => inn(o, b) < .5)) out.push(b);
  return out;
}
function sequence(K, w, h, P) {
  const L = worth(K, w, h), id = L.map(b => K.indexOf(b));
  if (!P) { const o = L.map((_, i) => i).sort((a, b) => L[a][1] + L[a][3] - L[b][1] - L[b][3]).map(i => id[i]); return { rtl: o, ltr: o }; }   // dải cuộn dài: từ trên xuống
  if (!P.length) P = [[0, 0, w, h, 1]];
  const two = w > h * 1.15 ? w : 0;
  return { rtl: orderBubbles(L, P, true, two).map(i => id[i]), ltr: orderBubbles(L, P, false, two).map(i => id[i]) };
}
/* next = cần thứ tự đọc; boxes = khung đã tìm từ trước thì khỏi tìm lại; load = chỉ tải sẵn mô hình khung tranh */
onmessage = async ({ data: { id, w, h, tiles, boxes, page, next, load } }) => {
  if (load) return panel().then(() => postMessage({ id }), e => postMessage({ id, error: String(e?.message || e) }));
  try {
    const s = await ready, all = [];
    for (const t of boxes ? [] : tiles) {
      const u = new Uint8ClampedArray(t.buf), f = new Float32Array(3 * N * N);
      for (let i = 0, n = N * N; i < n; i++) { f[i] = u[i * 4 + 2]; f[n + i] = u[i * 4 + 1]; f[2 * n + i] = u[i * 4]; }
      const o = (await s.run({ [s.inputNames[0]]: new ort.Tensor('float32', f, [1, 3, N, N]) }))[s.outputNames[0]].data;
      for (let p = 0; p < o.length; p += 8) {
        const c = o[p + 5] >= o[p + 6] && o[p + 5] >= o[p + 7] ? 0 : o[p + 6] >= o[p + 7] ? 1 : 2, sc = o[p + 4] * o[p + 5 + c];
        if (sc < .3) continue;
        const x0 = (o[p] - o[p + 2] / 2) / t.k, y0 = (o[p + 1] - o[p + 3] / 2) / t.k, x1 = x0 + o[p + 2] / t.k, y1 = y0 + o[p + 3] / t.k, e = 4 / t.k;
        const cut = (x0 < e && t.x > 0) || (y0 < e && t.y > 0) || (x1 > t.w - e && t.x + t.w < w) || (y1 > t.h - e && t.y + t.h < h);
        all.push([x0 + t.x, y0 + t.y, x1 + t.x, y1 + t.y, sc, c, cut]);
      }
    }
    all.sort((a, b) => a[6] - b[6] || b[4] - a[4]);   // khung bị cắt ở mép mảnh xét sau cùng
    const keep = boxes || [];
    if (!boxes)
    for (const b of all) if (keep.every(k => { if (k[5] !== b[5]) return true; const [i, m] = over(k, b); return i < .45 && m < (b[6] ? .6 : .85); })) keep.push(b);
    let seq = null, noPanel = false;
    if (next) try { seq = sequence(keep, w, h, page && await panels(page)); } catch { noPanel = true; }
    postMessage({ id, boxes: keep, seq, noPanel });
  } catch (e) { postMessage({ id, error: String(e?.message || e) }); }
};
