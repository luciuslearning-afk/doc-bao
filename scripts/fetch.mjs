// Lấy tin từ các RSS trong sources.json, tải sẵn nội dung bài để đọc trong app.
// Ghi ra: site/news.json (danh sách tin) và site/a/<id>.json (nội dung từng bài).
// Thư mục cache/ được GitHub Actions giữ lại giữa các lần chạy để khỏi tải lại bài cũ.
import { readFile, writeFile, mkdir, readdir, rm, copyFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { extract } from './article.mjs';

const ROOT = new URL('../', import.meta.url);
const MAX_ITEMS = 2500;
const ARTICLE_HOURS = 30 * 24;  // tải sẵn nội dung mọi bài còn trong danh sách, trừ bài quá 30 ngày
const MAX_NEW_ARTICLES = 500;   // tối đa mỗi lần chạy
const KEEP_DAYS = 4;            // bài đã rời danh sách và cũ hơn thì xoá khỏi cache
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
// Một số feed ghi giờ Việt Nam không kèm múi giờ (vd "12/20/2026 7:32:00 AM")
export function parseDate(raw) {
  raw = (raw || '').trim();
  const m = raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4}) (\d{1,2}):(\d{2})(?::(\d{2}))? ?([AP]M)?$/i);
  if (m) {
    let h = +m[4] % 12; if (/p/i.test(m[7] || '')) h += 12; if (!m[7]) h = +m[4];
    return new Date(Date.UTC(+m[3], +m[1] - 1, +m[2], h - 7, +m[5], +(m[6] || 0)));
  }
  let d = new Date(raw);
  // Không có múi giờ: hiểu là giờ Việt Nam (UTC+7), bất kể máy chạy ở múi nào
  if (!isNaN(d) && !/((GMT|UTC|Z)([+-]\d{1,4})?|[ECMP][SD]T|[+-]\d{2}:?\d{2})$/i.test(raw)) d = new Date(d.getTime() - d.getTimezoneOffset() * 60e3 - 7 * 3600e3);
  return d;
}
const strip = html => decode(html.replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
export const idOf = link => createHash('sha1').update(link.split('?')[0]).digest('hex').slice(0, 12);

// Feed Atom (vd The Verge): <entry> thay cho <item>
function parseAtom(xml) {
  const items = [];
  for (const m of xml.matchAll(/<entry[\s>][\s\S]*?<\/entry>/gi)) {
    const it = m[0];
    const link = decode((it.match(/<link[^>]*rel=["']alternate["'][^>]*href=["']([^"']+)/i) || it.match(/<link[^>]*href=["']([^"']+)/i) || [])[1] || '').trim();
    if (!link) continue;
    let body = tag(it, 'summary') || tag(it, 'content');
    if (/&lt;/.test(body)) body = decode(body);
    const image = attr(it, 'media:thumbnail', 'url') || attr(it, 'media:content', 'url') || attr(body, 'img', 'src');
    const d = parseDate(tag(it, 'published') || tag(it, 'updated'));
    items.push({
      title: strip(tag(it, 'title')),
      link,
      summary: strip(body).slice(0, 400),
      image: /^https?:/.test(image) ? image : '',
      date: isNaN(d) ? null : d.toISOString(),
    });
  }
  return items;
}

export function parseFeed(xml) {
  if (!/<item[\s>]/i.test(xml) && /<entry[\s>]/i.test(xml)) return parseAtom(xml);
  const items = [];
  for (const m of xml.matchAll(/<item[\s>][\s\S]*?<\/item>/gi)) {
    const it = m[0];
    let descRaw = tag(it, 'description');
    if (/&lt;/.test(descRaw)) descRaw = decode(descRaw);   // HTML bị mã hoá, không dùng CDATA
    const link = decode(tag(it, 'link') || attr(it, 'link', 'href')).trim();
    if (!link) continue;
    const image =
      attr(it, 'enclosure', 'url') ||
      attr(it, 'media:content', 'url') ||
      attr(it, 'media:thumbnail', 'url') ||
      attr(descRaw, 'img', 'data-src') ||
      attr(descRaw, 'img', 'src');
    const d = parseDate(tag(it, 'pubDate') || tag(it, 'dc:date'));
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
async function getText(url, timeout = 20000) {
  const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'text/html,application/xml,*/*' }, signal: AbortSignal.timeout(timeout) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.text();
}
async function getItems(url) {
  let err;
  for (let n = 0; n < 3; n++) {
    if (n) await sleep(2000 * n);
    try {
      const items = parseFeed(await getText(url));
      if (items.length) return items;
      err = new Error('feed rỗng');
    } catch (e) { err = e; }
  }
  throw err;
}
// Chạy hàng đợi với số luồng giới hạn
async function pool(list, n, fn) {
  const q = [...list];
  await Promise.all(Array.from({ length: n }, async () => { for (let x; (x = q.shift());) await fn(x); }));
}
const readJson = async (u, d) => { try { return JSON.parse(await readFile(u, 'utf8')); } catch { return d; } };

async function main() {
  const { sources, chuyen_muc = [], ai = {} } = JSON.parse(await readFile(new URL('sources.json', ROOT), 'utf8'));
  const byLink = new Map();
  const report = [];
  const jobs = sources.flatMap(s => s.feeds.map(f => ({ source: s.name, ...f })));
  await pool(jobs, 2, async j => {
    try {
      const items = await getItems(j.url);
      report.push(`OK   ${j.source} / ${j.cat}: ${items.length}`);
      for (const it of items) {
        const key = it.link.split('?')[0];
        const old = byLink.get(key);
        if (old) { if (!old.cats.includes(j.cat)) old.cats.push(j.cat); continue; }
        byLink.set(key, { id: idOf(it.link), ...it, source: j.source, cats: [j.cat] });
      }
    } catch (e) {
      report.push(`LỖI ${j.source} / ${j.cat}: ${e.message}`);
    }
  });
  console.log(report.sort().join('\n'));
  const items = [...byLink.values()]
    .filter(i => i.title)
    .sort((a, b) => (b.date || '').localeCompare(a.date || ''))
    .slice(0, MAX_ITEMS);
  if (!items.length) { console.error('Không lấy được tin nào'); process.exit(1); }

  // ---- Nội dung bài ----
  const cacheDir = new URL('cache/articles/', ROOT), outDir = new URL('site/a/', ROOT);
  await mkdir(cacheDir, { recursive: true }); await mkdir(outDir, { recursive: true });
  const have = new Set((await readdir(cacheDir)).map(f => f.replace('.json', '')));
  const fails = await readJson(new URL('cache/fails.json', ROOT), {});
  const now = Date.now(), cutoff = now - ARTICLE_HOURS * 3600e3;
  const want = items.filter(i => i.date && Date.parse(i.date) > cutoff && !have.has(i.id) && !(fails[i.id] > now - (Date.parse(i.date) > now - 48 * 3600e3 ? 1 : 24) * 3600e3));
  let ok = 0, bad = 0;
  await pool(want.slice(0, MAX_NEW_ARTICLES), 3, async i => {
    try {
      let html;
      try { html = await getText(i.link, 20000); } catch { await sleep(3000); html = await getText(i.link, 20000); }
      const a = extract(html, i.link);
      if (!a) throw new Error('không có nội dung chữ');
      await writeFile(new URL(i.id + '.json', cacheDir), JSON.stringify({ id: i.id, date: i.date, ...a }));
      have.add(i.id); ok++; delete fails[i.id];
    } catch { fails[i.id] = now; bad++; }
  });
  console.log(`Nội dung bài: tải mới ${ok}, lỗi/bỏ qua ${bad}, đã có ${have.size}`);
  // Dọn cache cũ, chép bài sang site/; bài vừa rời danh sách vẫn giữ thêm KEEP_DAYS ngày để mở từ tin chính hay từ app chưa làm mới không bị trống
  const keepIds = new Set(items.map(i => i.id)), ogImage = new Map();
  for (const f of await readdir(cacheDir)) {
    const id = f.replace('.json', '');
    const a = await readJson(new URL(f, cacheDir), null);
    if (!a || (!keepIds.has(id) && Date.parse(a.date) < now - KEEP_DAYS * 86400e3)) { await rm(new URL(f, cacheDir)); have.delete(id); continue; }
    if (a.image) ogImage.set(id, a.image);
    await copyFile(new URL(f, cacheDir), new URL(f, outDir));
  }
  for (const k in fails) if (fails[k] < now - KEEP_DAYS * 86400e3) delete fails[k];
  await writeFile(new URL('cache/fails.json', ROOT), JSON.stringify(fails));
  for (const i of items) { if (have.has(i.id)) i.full = 1; if (!i.image && ogImage.has(i.id)) i.image = ogImage.get(i.id); }

  await writeFile(new URL('site/news.json', ROOT), JSON.stringify({
    updated: new Date().toISOString(),
    sources: sources.map(s => s.name),
    cfg: { worker: ai.worker_url || '', intl: sources.filter(s => s.quoc_te).map(s => s.name) },   // trạm Cloudflare Worker cho nút tóm tắt bài
    cats: [...new Set([...chuyen_muc, ...jobs.map(j => j.cat)])].filter(c => jobs.some(j => j.cat === c)),
    items,
  }));
  console.log(`Đã ghi ${items.length} tin`);
}

if (import.meta.url === `file://${process.argv[1]}`) main();
