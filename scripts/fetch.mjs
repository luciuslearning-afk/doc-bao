// Lấy tin từ các RSS trong sources.json, ghi ra site/news.json. Không cần thư viện ngoài (Node 20+).
import { readFile, writeFile, mkdir } from 'node:fs/promises';

const MAX_ITEMS = 1500;
// UA máy tính: VnExpress trả feed rỗng cho UA điện thoại
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const decode = s => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
  if (e[0] === '#') return String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : +e.slice(1));
  return ENT[e.toLowerCase()] ?? m;
});
const unCdata = s => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
const tag = (xml, name) => {
  const m = xml.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i'));
  return m ? unCdata(m[1]).trim() : '';
};
const attr = (xml, name, a) => {
  const m = xml.match(new RegExp(`<${name}\\s[^>]*${a}=["']([^"']+)["']`, 'i'));
  return m ? decode(m[1]) : '';
};
const strip = html => decode(html.replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();

export function parseFeed(xml) {
  const items = [];
  for (const m of xml.matchAll(/<item[\s>][\s\S]*?<\/item>/gi)) {
    const it = m[0];
    let descRaw = tag(it, 'description');
    // Một số báo mã hoá HTML trong description (không dùng CDATA)
    if (/&lt;/.test(descRaw)) descRaw = decode(descRaw);
    const link = decode(tag(it, 'link') || attr(it, 'link', 'href')).trim();
    if (!link) continue;
    const image =
      attr(it, 'enclosure', 'url') ||
      attr(it, 'media:content', 'url') ||
      attr(it, 'media:thumbnail', 'url') ||
      attr(descRaw, 'img', 'data-src') ||
      attr(descRaw, 'img', 'src');
    const d = new Date(tag(it, 'pubDate') || tag(it, 'dc:date'));
    items.push({
      title: strip(tag(it, 'title')),
      link,
      summary: strip(descRaw).slice(0, 400),
      image: /^https?:/.test(image) ? image : '',
      date: isNaN(d) ? null : d.toISOString(),
    });
  }
  return items;
}

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function getItems(url) {
  let err;
  for (let n = 0; n < 3; n++) {
    if (n) await sleep(2000 * n);
    try {
      const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/rss+xml,application/xml,text/xml,*/*' }, signal: AbortSignal.timeout(20000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const items = parseFeed(await r.text());
      if (items.length) return items;
      err = new Error('feed rỗng');
    } catch (e) { err = e; }
  }
  throw err;
}

async function main() {
  const { sources } = JSON.parse(await readFile(new URL('../sources.json', import.meta.url), 'utf8'));
  const byLink = new Map();
  const report = [];
  const jobs = sources.flatMap(s => s.feeds.map(f => ({ source: s.name, ...f })));
  // Lấy lần lượt từng báo (2 feed một lúc) để không bị chặn vì gọi dồn dập
  const queue = [...jobs];
  await Promise.all([0, 1].map(async () => { for (let j; (j = queue.shift());) {
    try {
      const items = await getItems(j.url);
      report.push(`OK   ${j.source} / ${j.cat}: ${items.length}`);
      for (const it of items) {
        const key = it.link.split('?')[0];
        const old = byLink.get(key);
        if (old) { if (!old.cats.includes(j.cat)) old.cats.push(j.cat); continue; }
        byLink.set(key, { ...it, source: j.source, cats: [j.cat] });
      }
    } catch (e) {
      report.push(`LỖI ${j.source} / ${j.cat}: ${e.message}`);
    }
  } }));
  console.log(report.sort().join('\n'));
  const items = [...byLink.values()]
    .filter(i => i.title)
    .sort((a, b) => (b.date || '').localeCompare(a.date || ''))
    .slice(0, MAX_ITEMS);
  if (!items.length) { console.error('Không lấy được tin nào'); process.exit(1); }
  await mkdir(new URL('../site/', import.meta.url), { recursive: true });
  await writeFile(new URL('../site/news.json', import.meta.url), JSON.stringify({
    updated: new Date().toISOString(),
    sources: sources.map(s => s.name),
    cats: [...new Set(jobs.map(j => j.cat))],
    items,
  }));
  console.log(`Đã ghi ${items.length} bài`);
}

if (import.meta.url === `file://${process.argv[1]}`) main();
