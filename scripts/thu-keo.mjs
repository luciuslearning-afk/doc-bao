// Kiểm tra trạm kéo được bài của từng báo (chạy trong worker.yml). Chỉ in số chữ, không in mật khẩu.
import { readFile } from 'node:fs/promises';
import { extract } from './article.mjs';
const { items, sources } = JSON.parse(await readFile(process.argv[2], 'utf8'));
await Promise.all(sources.map(async s => {
  const i = items.find(i => i.source === s && i.full); if (!i) return console.log(`Kéo bài ${s}: không có bài để thử`);
  try {
    const r = await fetch(process.env.U, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-App-Pass': process.env.P }, body: JSON.stringify({ link: i.link }) });
    const j = await r.json(), a = j.html && extract(j.html, j.url);
    console.log(`Kéo bài ${s}: HTTP ${r.status}, ${a ? a.words + ' chữ' : 'không bóc được'} ${j.error || ''}`);
  } catch (e) { console.log(`Kéo bài ${s}: lỗi ${e.message}`); }
}));
