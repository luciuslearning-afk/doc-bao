// Gọi Claude tóm tắt các tin chính trong 24 giờ qua, gộp tin trùng giữa các báo.
// Ghi ra site/digest.json. Bỏ qua nếu chưa có ANTHROPIC_API_KEY.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import Anthropic from '@anthropic-ai/sdk';

const ROOT = new URL('../', import.meta.url);
const CACHE = new URL('cache/digest.json', ROOT);
const OUT = new URL('site/digest.json', ROOT);
const readJson = async (u, d) => { try { return JSON.parse(await readFile(u, 'utf8')); } catch { return d; } };

const SCHEMA = {
  type: 'object',
  properties: {
    tong_quan: { type: 'string', description: 'Một câu tóm gọn bức tranh tin tức trong ngày' },
    tin: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          tieu_de: { type: 'string', description: 'Tiêu đề ngắn, trung tính, dưới 14 chữ' },
          tom_tat: { type: 'string', description: '2-3 câu: chuyện gì, ai, con số chính, vì sao đáng chú ý' },
          chu_de: { type: 'string', description: 'Một trong các chuyên mục được cho' },
          ids: { type: 'array', items: { type: 'string' }, description: 'id của mọi bài nói về chuyện này, mọi báo' },
        },
        required: ['tieu_de', 'tom_tat', 'chu_de', 'ids'],
        additionalProperties: false,
      },
    },
  },
  required: ['tong_quan', 'tin'],
  additionalProperties: false,
};

async function main() {
  const cfg = JSON.parse(await readFile(new URL('sources.json', ROOT), 'utf8')).ai || {};
  const news = await readJson(new URL('site/news.json', ROOT), null);
  const prev = await readJson(CACHE, null);
  await mkdir(new URL('cache/', ROOT), { recursive: true });
  const keepPrev = async why => { console.log(why); if (prev) await writeFile(OUT, JSON.stringify(prev)); };

  if (!process.env.ANTHROPIC_API_KEY) return keepPrev('Chưa có ANTHROPIC_API_KEY, bỏ qua tóm tắt AI');
  const everyH = cfg.moi_bao_nhieu_gio ?? 3;
  if (prev && Date.now() - Date.parse(prev.updated) < everyH * 3600e3 && !process.env.FORCE_DIGEST)
    return keepPrev(`Tóm tắt còn mới (${prev.updated}), dùng lại`);

  const since = Date.now() - 24 * 3600e3;
  const items = news.items.filter(i => i.date && Date.parse(i.date) > since);
  const byId = new Map(items.map(i => [i.id, i]));
  const lines = items.map(i => `[${i.id}] ${i.source} · ${i.cats.join('/')} · ${i.title} — ${i.summary.slice(0, 160)}`).join('\n');
  const n = cfg.so_tin_chinh ?? 10;

  const client = new Anthropic();
  const res = await client.beta.messages.create({
    model: cfg.model || 'claude-opus-5-5',
    max_tokens: 16000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA } },
    system:
      'Bạn là biên tập viên tin tức tiếng Việt. Từ danh sách bài báo được cho (mỗi dòng: [id] báo · chuyên mục · tiêu đề — tóm tắt), ' +
      `chọn ${n} sự kiện quan trọng nhất trong ngày đối với người đọc Việt Nam, xếp từ quan trọng nhất. ` +
      'Gộp các bài cùng nói về một sự kiện (kể cả khác báo) vào một mục và liệt kê đủ id của chúng. ' +
      'Ưu tiên tin được nhiều bài/nhiều báo đưa, tin thời sự, kinh tế, thế giới có tác động lớn; tránh tin giải trí vụn vặt trừ khi thật nổi bật. ' +
      'Chỉ dùng thông tin có trong danh sách, không suy đoán thêm. Viết trung tính, rõ ràng, tiếng Việt có dấu. ' +
      `chu_de chọn trong: ${news.cats.join(', ')}.`,
    messages: [{ role: 'user', content: `Thời điểm: ${new Date().toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}\n\n${lines}` }],
  });
  if (res.stop_reason === 'refusal' || res.stop_reason === 'max_tokens') return keepPrev(`Claude dừng: ${res.stop_reason}`);
  const text = res.content.filter(b => b.type === 'text').map(b => b.text).join('');
  let out;
  try { out = JSON.parse(text); } catch { return keepPrev('Kết quả AI không phải JSON hợp lệ'); }
  if (!Array.isArray(out.tin)) return keepPrev('Kết quả AI thiếu danh sách tin');

  const digest = {
    updated: new Date().toISOString(),
    model: res.model,
    overview: String(out.tong_quan || ''),
    stories: out.tin.map(t => {
      const refs = [...new Set(t.ids)].map(id => byId.get(id)).filter(Boolean)
        .sort((a, b) => (b.full || 0) - (a.full || 0) || (b.date || '').localeCompare(a.date || ''));
      return {
        title: String(t.tieu_de), summary: String(t.tom_tat), cat: String(t.chu_de),
        image: refs.find(r => r.image)?.image || '',
        refs: refs.map(r => ({ id: r.id, source: r.source, title: r.title, link: r.link, date: r.date, full: r.full || 0 })),
      };
    }).filter(s => s.refs.length),
  };
  await writeFile(CACHE, JSON.stringify(digest));
  await writeFile(OUT, JSON.stringify(digest));
  console.log(`Tóm tắt ${digest.stories.length} tin chính, ${items.length} bài đầu vào, token vào/ra: ${res.usage.input_tokens}/${res.usage.output_tokens}`);
}

main().catch(async e => {
  // Lỗi AI không được làm hỏng cả trang: giữ bản tóm tắt cũ
  console.error('Lỗi tóm tắt AI:', e instanceof Anthropic.APIError ? `${e.status} ${e.message}` : e.message);
  const prev = await readJson(CACHE, null);
  if (prev) await writeFile(OUT, JSON.stringify(prev));
});
