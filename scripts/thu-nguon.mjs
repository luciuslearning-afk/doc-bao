import { parseFeed } from './fetch.mjs'; import { extract } from './article.mjs';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const get = async u => { const r = await fetch(u, { headers: { 'User-Agent': UA, Accept: 'text/html,application/xml,*/*' }, signal: AbortSignal.timeout(20000) }); if (!r.ok) throw new Error('HTTP ' + r.status); return r.text(); };
const F = { sd: ['https://www.sciencedaily.com/rss/top/science.xml', 'https://www.sciencedaily.com/rss/all.xml', 'https://www.sciencedaily.com/rss/top/technology.xml'], tc: ['https://techcrunch.com/feed/'],
  ve: ['tin-moi', 'tai-chinh', 'chung-khoan', 'kinh-te-so', 'dia-oc', 'thi-truong', 'the-gioi', 'nhip-cau-doanh-nghiep', 'tieu-diem', 'dau-tu', 'kinh-te-the-gioi', 'doanh-nghiep-niem-yet'].map(x => `https://vneconomy.vn/${x}.rss`) };
const one = async (g, u) => { const o = [`## ${u}`];
  try { const x = await get(u), it = parseFeed(x); o.push(`${it.length} tin; pubDate gốc: ${(x.match(/<pubDate>(.*?)<\/pubDate>/g) || []).slice(0, 2).join(' ')}; trong 24h: ${it.filter(i => i.date && Date.now() - Date.parse(i.date) < 864e5).length}; 48h: ${it.filter(i => i.date && Date.now() - Date.parse(i.date) < 1728e5).length}`);
    for (const i of it.slice(0, 3)) o.push(`- ${i.date} | ${i.title} | ${i.link} | ảnh ${!!i.image} | ${i.summary.slice(0, 120)}`);
    if (/top\/science|techcrunch|tin-moi|tai-chinh/.test(u)) for (const i of it.slice(0, 3)) { try { const h = await get(i.link), a = extract(h, i.link); o.push(a ? `  BÀI ${a.words} chữ, ảnh ${!!a.image}, ${(a.html.match(/<p>/g) || []).length} đoạn\n   lead: ${a.lead.slice(0, 160)}\n   đầu: ${a.html.slice(0, 350)}\n   cuối: ${a.html.slice(-450)}` : '  BÀI: không bóc được, html ' + h.length); } catch (e) { o.push('  BÀI lỗi ' + e.message); } }
  } catch (e) { o.push('LỖI ' + e.message); } return o.join('\n'); };
for (const l of await Promise.all(Object.entries(F).flatMap(([g, us]) => us.map(u => one(g, u))))) console.log(l);
