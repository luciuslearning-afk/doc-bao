// Dịch tựa bài của báo nước ngoài (nguồn có "quoc_te": true) sang tiếng Việt, ghi thẳng vào site/news.json: title = tiếng Việt, en = tựa gốc.
// Mỗi tựa chỉ dịch 1 lần (nhớ ở cache/titles.json). Lỗi thì giữ tựa gốc, lần chạy sau dịch tiếp. Nội dung bài dịch lúc mở bài, qua Cloudflare Worker.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { apiKey } from './digest.mjs';

const ROOT = new URL('../', import.meta.url), NEWS = new URL('site/news.json', ROOT), CACHE = new URL('cache/titles.json', ROOT);
const readJson = async (u, d) => { try { return JSON.parse(await readFile(u, 'utf8')); } catch { return d; } };
const BATCH = 50, MAX = 400, KEEP = 14 * 86400e3;
const SYSTEM =
  'Bạn là biên tập viên báo tiếng Việt. Dịch các tựa báo tiếng Anh sang tiếng Việt có dấu: tự nhiên như tựa báo Việt Nam, đúng nghĩa, gọn, không thêm bớt ý, không giật tít. ' +
  'Giữ nguyên tên riêng, tên công ty, tên sản phẩm và con số; chỉ viết hoa chữ đầu câu và tên riêng. ' +
  'Mỗi tựa có mã dạng [[1]]. Trả về đúng từng ấy dòng, mỗi dòng gồm mã rồi bản dịch, ví dụ "[[1]] Bản dịch". Không viết gì khác.';

// "[[1]] …" → { 1: '…' }
export function parseNumbered(text) {
  const out = {};
  for (const m of String(text).matchAll(/\[\[(\d+)\]\]\s*([\s\S]*?)(?=\[\[\d+\]\]|$)/g)) if (m[2].trim()) out[m[1]] = m[2].trim();
  return out;
}

async function ask(cfg, user) {
  let why = '', waits = 0;
  for (let i = 0; i < cfg.models.length; i++) {
    try {
      const r = await fetch(cfg.base_url.replace(/\/$/, '') + '/chat/completions', {
        method: 'POST', headers: { Authorization: 'Bearer ' + apiKey(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: cfg.models[i], max_tokens: 12000, messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: user }] }),
        signal: AbortSignal.timeout(90000),
      });
      const b = await r.json().catch(() => ({}));
      if (r.ok && b.choices?.[0]?.message?.content) return { text: b.choices[0].message.content, model: b.model || cfg.models[i] };
      why = `${cfg.models[i]}: HTTP ${r.status} ${b.error?.code || ''}`;
      if (r.status === 429 && waits++ < 2) { await new Promise(z => setTimeout(z, 15000)); i--; }
    } catch (e) { why = `${cfg.models[i]}: ${e.message}`; }
  }
  throw new Error(why);
}

async function main() {
  const conf = JSON.parse(await readFile(new URL('sources.json', ROOT), 'utf8')), cfg = conf.ai || {};
  const foreign = new Set(conf.sources.filter(s => s.quoc_te).map(s => s.name));
  const news = await readJson(NEWS, null); if (!news) return;
  const known = await readJson(CACHE, {}), items = news.items.filter(i => foreign.has(i.source)), now = Date.now();
  const todo = items.filter(i => known[i.id]?.en !== i.title).slice(0, MAX);
  if (todo.length && process.env.AI_API_KEY && cfg.provider === 'openai') {
    const batches = []; for (let k = 0; k < todo.length; k += BATCH) batches.push(todo.slice(k, k + BATCH));
    let ok = 0, model = '';
    const work = async () => { for (let b; (b = batches.shift());) {
      try {
        const r = await ask(cfg, b.map((i, k) => `[[${k + 1}]] ${i.title.replace(/\s+/g, ' ')}`).join('\n')), vi = parseNumbered(r.text); model = r.model;
        b.forEach((i, k) => { const t = vi[k + 1]?.replace(/\s+/g, ' '); if (t && t.length < 300) { known[i.id] = { en: i.title, vi: t }; ok++; } });
      } catch (e) { console.log('Lỗi dịch tựa:', e.message); }
    } };
    await Promise.all([work(), work()]);
    console.log(`Dịch tựa: ${ok}/${todo.length} tựa mới bằng ${model}`);
  } else console.log(`Dịch tựa: ${todo.length} tựa mới chưa dịch`);
  let n = 0;
  for (const i of items) { const k = known[i.id]; if (k?.en === i.title) { i.en = i.title; i.title = k.vi; k.t = now; n++; } }
  for (const id in known) if (!(known[id].t > now - KEEP)) delete known[id];
  await mkdir(new URL('cache/', ROOT), { recursive: true });
  await writeFile(CACHE, JSON.stringify(known)); await writeFile(NEWS, JSON.stringify(news));
  console.log(`Tựa tiếng Việt: ${n}/${items.length} tin báo nước ngoài`);
  for (const i of items.filter(i => i.en).slice(0, 6)) console.log(`  ${i.en}\n    → ${i.title}`);
}
if (import.meta.url === `file://${process.argv[1]}`) main().catch(e => console.error('Lỗi dịch tựa:', e.message));
