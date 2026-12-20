// Kiểm tra nhanh feed + bóc bài cho nguồn mới (chạy tay, không dùng trong web)
import { parseFeed } from './fetch.mjs';
import { extract } from './article.mjs';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const get = async u => { const r = await fetch(u, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(20000) }); if (!r.ok) throw new Error('HTTP ' + r.status); return r.text(); };
for (const u of process.argv.slice(2)) {
  try {
    const items = parseFeed(await get(u));
    const f = items[0] || {};
    console.log(`FEED ${u}\n  ${items.length} bài | ảnh: ${items.filter(i => i.image).length} | mới nhất: ${f.date} | ${f.title}\n  tóm tắt: ${(f.summary || '').slice(0, 120)}`);
    for (const it of items.slice(0, 2)) {
      try {
        const a = extract(await get(it.link), it.link);
        console.log(a ? `  BÀI ok ${a.words} chữ, ${(a.html.match(/<img/g) || []).length} ảnh | lead: ${a.lead.slice(0, 80)}\n     ${a.html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 220)}` : `  BÀI không bóc được: ${it.link}`);
      } catch (e) { console.log('  BÀI lỗi', e.message, it.link); }
    }
  } catch (e) { console.log(`FEED LỖI ${u}: ${e.message}`); }
}
