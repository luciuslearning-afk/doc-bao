/* Tìm bong bóng thoại trên máy, ở luồng riêng. Nhận các mảnh 448x448 của một trang, trả khung [x0,y0,x1,y1,điểm,loại]
   loại 0 = bong bóng, 1 = chữ trong bong bóng, 2 = chữ ngoài bong bóng */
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
onmessage = async ({ data: { id, w, h, tiles } }) => {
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
    postMessage({ id, boxes: keep });
  } catch (e) { postMessage({ id, boxes: [], error: String(e?.message || e) }); }
};
