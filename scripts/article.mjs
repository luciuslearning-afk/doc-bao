// Bóc nội dung bài báo thành HTML gọn (chỉ chữ, tiêu đề phụ, ảnh) để đọc ngay trong app.
import { JSDOM, VirtualConsole } from 'jsdom';
import { Readability } from '@mozilla/readability';

// Quy tắc riêng cho từng báo; báo khác dùng Readability.
const RULES = [
  { host: 'vnexpress.net', body: 'article.fck_detail', lead: 'p.description', drop: 'h1, p.description, .box-tinlienquan, [data-vid], .box_brief_info, .list-news, .width_common.box-banner' },
  { host: 'cafef.vn', body: '.detail-content[data-role=content], .detail-content', lead: 'h2.sapo, .sapo', drop: '[type=RelatedNewsBox], .link-content-footer, .VCSortableInPreviewMode[type=VideoStream]' },
  { host: 'tuoitre.vn', body: '.detail-content[data-role=content]', lead: '.detail-sapo', drop: '[type=RelatedNewsBox], [type=VideoStream], .relate-container, .VCCorpBox, .kbwscwl-relatedbox' },
];

const SKIP = new Set(['SCRIPT', 'STYLE', 'IFRAME', 'VIDEO', 'AUDIO', 'NOSCRIPT', 'BUTTON', 'FORM', 'INPUT', 'SVG', 'svg', 'OBJECT', 'EMBED', 'TEMPLATE', 'SELECT']);
const BLOCK = new Set(['P', 'H2', 'H3', 'H4', 'BLOCKQUOTE', 'UL', 'OL', 'LI', 'FIGURE', 'FIGCAPTION', 'TABLE', 'TBODY', 'TR', 'TD', 'TH']);
const INLINE = new Set(['STRONG', 'B', 'EM', 'I']);
const esc = s => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function imgSrc(el, base) {
  const raw = el.getAttribute('data-original') || el.getAttribute('data-src') || el.getAttribute('src') || '';
  if (!raw || raw.startsWith('data:')) return '';
  const w = +el.getAttribute('width') || 0;
  if (w && w < 160) return '';                                // icon, ảnh tác giả
  if (/avatar|logo|icon|author/i.test(raw)) return '';
  try { return new URL(raw, base).href; } catch { return ''; }
}

function clean(node, base) {
  let out = '';
  for (const n of node.childNodes) {
    if (n.nodeType === 3) { out += esc(n.textContent.replace(/\s+/g, ' ')); continue; }
    if (n.nodeType !== 1 || SKIP.has(n.tagName)) continue;
    const t = n.tagName;
    if (t === 'IMG') { const s = imgSrc(n, base); if (s) out += `<img src="${esc(s)}" alt="" loading="lazy" referrerpolicy="no-referrer">`; continue; }
    if (t === 'BR') { out += '<br>'; continue; }
    if (t === 'H1') { out += `<h2>${clean(n, base)}</h2>`; continue; }
    const inner = clean(n, base);
    if (BLOCK.has(t)) {
      if (!inner.replace(/<br>|\s|&nbsp;/g, '')) continue;
      const tag = t.toLowerCase();
      out += `<${tag}>${inner.trim()}</${tag}>`;
    } else if (INLINE.has(t)) {
      out += inner.trim() ? `<${t.toLowerCase()}>${inner}</${t.toLowerCase()}>` : '';
    } else out += inner;                                     // div, span, a, section… bỏ thẻ, giữ nội dung
  }
  return out;
}

export function extract(html, url) {
  const vc = new VirtualConsole();                           // tắt cảnh báo CSS của jsdom
  const doc = new JSDOM(html, { url, virtualConsole: vc }).window.document;
  const host = new URL(url).hostname.replace(/^www\./, '');
  const rule = RULES.find(r => host.endsWith(r.host));
  let body, lead = '';
  if (rule) {
    body = doc.querySelector(rule.body);
    const le = doc.querySelector(rule.lead);
    le?.querySelectorAll('.location-stamp').forEach(e => e.append(' - '));
    lead = le?.textContent.replace(/\s+/g, ' ').trim() || '';
    if (body) body.querySelectorAll(rule.drop).forEach(e => e.remove());
  }
  if (!body) {
    const r = new Readability(doc.cloneNode(true)).parse();
    if (!r) return null;
    body = new JSDOM(r.content).window.document.body;
    lead = lead || (r.excerpt || '').trim();
  }
  let out = clean(body, url).replace(/(<br>\s*){2,}/g, '<br>');
  out = out.replace(/<p>(?:<em>)?When you purchase through links in our articles[\s\S]*?<\/p>/g, '');   // câu quảng cáo cuối bài TechCrunch
  const text = out.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  if (text.length < 200) return null;                        // bài video/ảnh, không có chữ
  // Bỏ đoạn mở đầu nếu trùng sapo
  if (lead) out = out.replace(new RegExp('^\\s*<(p|h[2-4])>' + esc(lead).slice(0, 40).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '[\\s\\S]*?</\\1>'), m => m.replace(/<[^>]+>/g, '').length > lead.length + 60 ? m : '');   // đoạn dài hơn hẳn sapo thì giữ, khỏi mất chữ
  const og = doc.querySelector('meta[property="og:image"], meta[name="twitter:image"]')?.getAttribute('content') || '';
  return { lead, html: out, words: text.split(' ').length, image: /^https?:/.test(og) ? og : '' };
}
