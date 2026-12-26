// Bài thử trên nhánh tạm: chạy fetch.mjs thật với 3 nguồn mới rồi soi kết quả
import { readFile, writeFile } from 'node:fs/promises'; import { execSync } from 'node:child_process';
const s = JSON.parse(await readFile('sources.json')); s.sources = s.sources.filter(x => ['VnEconomy', 'TechCrunch', 'ScienceDaily'].includes(x.name)); await writeFile('sources.json', JSON.stringify(s));
console.log(execSync('node scripts/fetch.mjs').toString());
const n = JSON.parse(await readFile('site/news.json')), now = Date.now(); console.log('mục:', n.cats.join(', '));
for (const src of n.sources) { const it = n.items.filter(i => i.source === src), r = it.filter(i => now - Date.parse(i.date) < 1728e5), full = r.filter(i => i.full);
  console.log(`## ${src}: ${it.length} tin, 48h ${r.length}, đọc được trong app ${full.length}, có ảnh ${full.filter(i => i.image).length}, giờ ở tương lai ${it.filter(i => Date.parse(i.date) > now + 6e4).length}, mới nhất ${it[0]?.date}`);
  console.log('  không đọc được:', r.filter(i => !i.full).map(i => i.link).slice(0, 5).join(' ') || 'không có');
  let dup = 0, ad = 0, short = 0; for (const i of full) { const a = JSON.parse(await readFile(`site/a/${i.id}.json`)), t = a.html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(); if (a.lead && t.startsWith(a.lead.slice(0, 40))) dup++; if (/When you purchase through/.test(a.html)) ad++; if (a.words < 120) short++; }
  console.log(`  lặp mở đầu ${dup}, còn quảng cáo ${ad}, bài quá ngắn ${short}; ảnh mẫu ${[...new Set(full.map(i => i.image))].slice(0, 3).join(' ')}`);
  const a = full[0] && JSON.parse(await readFile(`site/a/${full[0].id}.json`)); if (a) console.log('  mẫu:', a.lead.slice(0, 100), '||', a.html.slice(0, 260), '…', a.html.slice(-160)); }
