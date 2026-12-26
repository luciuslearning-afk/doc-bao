// So cách dịch cũ và mới trên bài thật (nhánh thử). In vài đoạn để đọc so sánh.
import { readFile } from 'node:fs/promises'; import { JSDOM } from 'jsdom'; import { extract } from './article.mjs'; import { parseFeed } from './fetch.mjs'; import { apiKey } from './digest.mjs'; import { dichMessages } from '../cloudflare/dich.js';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36', B = 'https://aikeygiare.id.vn/v1/chat/completions';
const get = async u => (await fetch(u, { headers: { 'User-Agent': UA } })).text();
const OLD = (await readFile('cloudflare/worker.js', 'utf8')).match(/const TRANSLATE =\n([\s\S]*?);\nconst UA/)[1]; const oldP = new Function('return ' + OLD)();
const parse = t => { const o = {}; for (const m of t.replace(/<ghichu>[\s\S]*?<\/ghichu>/, '').matchAll(/\[\[(\d+)\]\]\s*([\s\S]*?)(?=\[\[\d+\]\]|$)/g)) o[m[1]] = m[2].trim(); return o; };
async function call(messages, stream, extra = {}) { const t0 = Date.now(); const r = await fetch(B, { method: 'POST', headers: { Authorization: 'Bearer ' + apiKey(), 'Content-Type': 'application/json' }, body: JSON.stringify({ model: 'claude-opus-5-5', max_tokens: 24000, messages, stream, ...extra }) });
  if (!stream) { const j = await r.json(); return { t: j.choices?.[0]?.message?.content || JSON.stringify(j).slice(0, 300), s: (Date.now() - t0) / 1000, u: j.usage }; }
  let buf = '', t = '', first = 0, n = 0, u, fin; const dec = new TextDecoder(); for await (const c of r.body) { buf += dec.decode(c, { stream: true }); let k; while ((k = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, k).trim(); buf = buf.slice(k + 1); if (!l.startsWith('data:') || l.includes('[DONE]')) continue; try { const j = JSON.parse(l.slice(5)); u = j.usage || u; fin = j.choices?.[0]?.finish_reason || fin; const d = j.choices?.[0]?.delta?.content || ''; if (d) { n++; t += d; if (!first && /\[\[2\]\]/.test(t)) first = (Date.now() - t0) / 1000; } } catch {} } }
  return { t, s: (Date.now() - t0) / 1000, first, n, u, fin, ct: r.headers.get('content-type'), st: r.status, raw: t ? '' : buf.slice(0, 300) }; }
const tc = parseFeed(await get('https://techcrunch.com/feed/')), cn = parseFeed(await get('https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=100003114'));
const picks = [tc.find(i => /Anthropic/i.test(i.title) && /agent/i.test(i.title)), tc.find(i => /pace-quit/i.test(i.title)), cn[1]].filter(Boolean);
const out = await Promise.all(picks.map(async (it, q) => { const a = extract(await get(it.link), it.link), d = new JSDOM(a.html).window.document, parts = [a.lead, ...[...d.querySelectorAll('p,h2,h3,h4,li')].filter(e => !e.querySelector('p,li,img')).map(e => e.textContent.replace(/\s+/g, ' ').trim())].filter(Boolean).slice(0, 22);
  const [n, h] = await Promise.all([call(dichMessages(it.title, parts), true), call(dichMessages(it.title, parts), true, { reasoning_effort: 'high' })]), nv = parse(n.t), hv = parse(h.t);
  const info = x => `${x.s}s, đoạn đầu ${x.first}s, HTTP ${x.st}, ra ${x.u?.completion_tokens}, dừng ${x.fin} ${x.raw}`;
  const o = [`##### ${it.title} — ${parts.length} đoạn`, `THƯỜNG ${info(n)} | CAO ${info(h)}`];
  parts.slice(0, 11).forEach((t, k) => { if (t.length > 90) o.push(`[${k + 1}] THƯỜNG: ${nv[k + 1]}`, `    CAO: ${hv[k + 1]}`); }); return o.join('\n'); }));
console.log('BATDAU\n' + out.join('\n\n') + '\nKETTHUC');
