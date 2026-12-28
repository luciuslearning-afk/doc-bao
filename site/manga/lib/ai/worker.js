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
/* thứ tự đọc: cắt trang dọc theo khe giữa các khung tranh (khe có thể nghiêng), hàng trên trước, trong hàng thì theo chiều đọc; trong một khung thì gần góc bắt đầu trước.
   g = ảnh xám w x h, B = khung [x0,y0,x1,y1] cùng tỉ lệ; trả về thứ tự các chỉ số */
function readOrder(g,w,h,B,rtl){
  const cx=B.map(b=>(b[0]+b[2])/2),cy=B.map(b=>(b[1]+b[3])/2),out=[];
  const skip=new Uint8Array(w*h);for(const b of B)for(let y=Math.max(0,b[1]|0);y<Math.min(h,b[3]);y++)skip.fill(1,y*w+Math.max(0,b[0]|0),y*w+Math.min(w,Math.ceil(b[2])));
  const at=(l,v)=>l[0]+l[1]*v;   // đường thẳng: giá trị tại 0 và độ nghiêng
  /* đường cắt tốt nhất: hor = cắt ngang */
  function cut(R,ids,hor){
    const [p0,p1,q0,q1]=hor?[R.t,R.b,R.l,R.r]:[R.l,R.r,R.t,R.b],Q=hor?w:h,P=hor?h:w,m=(at(q0,P/2)+at(q1,P/2))/2,lo=at(p0,m),hi=at(p1,m),gap=P*.05,smax=hor?.2:.36,st=hor?.02:.03;let best=null;
    for(let a=Math.ceil(lo+gap);a<hi-gap;a++)for(let s=-smax;s<=smax+1e-9;s+=st){
      const c=[a-s*m,s],from=Math.max(0,at(q0,a)),to=Math.min(Q-1,at(q1,a)),n=Math.max(12,Math.min(70,(to-from)/2|0));let wh=0,bl=0,no=0,bad=0;const lim=n*.05;
      for(let k=0;k<=n;k++){const q=from+(to-from)*k/n,p=Math.round(at(c,q));if(p<=at(p0,q)||p>=at(p1,q)||p<0||p>=P){bad=1e9;break}const i=hor?p*w+(q|0):(q|0)*w+p;if(skip[i]){no++;continue}const v=g[i];if(v>=222)wh++;else if(v<=34)bl++;if(k+1-no-Math.max(wh,bl)>lim){bad=1e9;break}}
      if(bad||no>n*.5)continue;
      let x=0;for(const i of ids)x+=(hor?cy[i]:cx[i])<at(c,hor?cx[i]:cy[i]);const sep=x>0&&x<ids.length;
      let hit=0;for(const i of ids){const u=hor?[B[i][1],B[i][3],cx[i]]:[B[i][0],B[i][2],cy[i]],v=at(c,u[2]);if(v>u[0]&&v<u[1])hit+=Math.min(v-u[0],u[1]-v)/(u[1]-u[0])}
      const score=(sep?1:0)-hit*1.5-no/n*.6-Math.abs(s)*.4-(n+1-no-Math.max(wh,bl))/n;
      if(!best||score>best.score)best={c,score}}
    return best&&best.c}
  (function go(R,ids,d){
    if(ids.length<2)return void out.push(...ids);
    if(d<14)for(const hor of[true,false]){const c=cut(R,ids,hor);if(!c)continue;const f=ids.filter(i=>(hor?cy[i]:cx[i])<at(c,hor?cx[i]:cy[i])),s=ids.filter(i=>!f.includes(i));
      const A=hor?{...R,b:c}:{...R,r:c},C=hor?{...R,t:c}:{...R,l:c};if(hor||!rtl){go(A,f,d+1);go(C,s,d+1)}else{go(C,s,d+1);go(A,f,d+1)}return}
    const X=rtl?Math.max(...ids.map(i=>B[i][2])):Math.min(...ids.map(i=>B[i][0])),Y=Math.min(...ids.map(i=>B[i][1])),D=i=>Math.hypot(rtl?X-B[i][2]:B[i][0]-X,B[i][1]-Y);
    out.push(...ids.sort((a,b)=>D(a)-D(b)))
  })({l:[0,0],r:[w,0],t:[0,0],b:[h,0]},B.map((_,i)=>i),0);
  return out}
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
function sequence(K, w, h, gray) {
  const L = worth(K, w, h), id = L.map(b => K.indexOf(b));
  if (!gray) { const o = L.map((_, i) => i).sort((a, b) => L[a][1] + L[a][3] - L[b][1] - L[b][3]).map(i => id[i]); return { rtl: o, ltr: o }; }   // dải cuộn dài: từ trên xuống
  const kx = gray.w / w, ky = gray.h / h, B = L.map(b => [b[0] * kx, b[1] * ky, b[2] * kx, b[3] * ky]), g = new Uint8Array(gray.buf);
  return { rtl: readOrder(g, gray.w, gray.h, B, true).map(i => id[i]), ltr: readOrder(g, gray.w, gray.h, B, false).map(i => id[i]) };
}
onmessage = async ({ data: { id, w, h, tiles, gray } }) => {
  try {
    const s = await ready, all = [];
    for (const t of tiles) {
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
    const keep = [];
    for (const b of all) if (keep.every(k => { if (k[5] !== b[5]) return true; const [i, m] = over(k, b); return i < .45 && m < (b[6] ? .6 : .85); })) keep.push(b);
    postMessage({ id, boxes: keep, seq: sequence(keep, w, h, gray) });
  } catch (e) { postMessage({ id, boxes: [], seq: {}, error: String(e?.message || e) }); }
};
