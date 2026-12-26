// Gọi AI tóm tắt các tin chính trong 24 giờ qua, gộp tin trùng giữa các báo.
// Ghi ra site/digest.json. Hai kiểu kết nối (chọn ở sources.json → ai.provider):
//   "openai"    : API chuẩn OpenAI (vd aikeygiare.id.vn), khoá ở secret AI_API_KEY
//   "anthropic" : Claude API, khoá ở secret ANTHROPIC_API_KEY
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import Anthropic from '@anthropic-ai/sdk';

const ROOT = new URL('../', import.meta.url);
const CACHE = new URL('cache/digest.json', ROOT);
const OUT = new URL('site/digest.json', ROOT);
const HIST = new URL('cache/digest-hist.json', ROOT);   // tin chính đã đăng 3 ngày gần nhất, để không đăng lại tin cũ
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
          pham_vi: { type: 'string', enum: ['trong_nuoc', 'quoc_te'], description: 'Theo nơi xảy ra sự kiện, không theo tờ báo' },
          ids: { type: 'array', items: { type: 'string' }, description: 'id của mọi bài nói về chuyện này, mọi báo' },
          trung: { type: 'string', description: 'Mã tin đã đăng (T1, T2…) nói về cùng sự kiện; chuỗi rỗng nếu chưa đăng' },
          dien_bien: { type: 'string', description: 'Khi trung khác rỗng: diễn biến mới thật sự so với tin đã đăng; chuỗi rỗng nếu chỉ là báo khác đưa lại' },
        },
        required: ['tieu_de', 'tom_tat', 'chu_de', 'pham_vi', 'ids', 'trung', 'dien_bien'],
        additionalProperties: false,
      },
    },
  },
  required: ['tong_quan', 'tin'],
  additionalProperties: false,
};

// Mốc giờ tóm tắt gần nhất đã qua (giờ Việt Nam, UTC+7), trả về mốc thời gian (ms)
function lastSlot(hours, now = Date.now()) {
  const vn = new Date(now + 7 * 3600e3);            // đọc các trường UTC của vn = giờ Việt Nam
  const day0 = Date.UTC(vn.getUTCFullYear(), vn.getUTCMonth(), vn.getUTCDate()) - 7 * 3600e3;
  let best = -Infinity;
  for (const d of [day0 - 86400e3, day0]) for (const h of hours) { const t = d + h * 3600e3; if (t <= now && t > best) best = t; }
  return best;
}

// Hai tiêu đề gần như giống nhau (so theo từ): lưới an toàn khi AI quên đánh dấu tin trùng
const words = t => new Set(String(t).toLowerCase().match(/[\p{L}\p{N}]+/gu) || []);
export function similar(a, b) {
  const x = words(a), y = words(b);
  let n = 0; for (const w of x) if (y.has(w)) n++;
  return n >= 4 && n / (x.size + y.size - n) >= 0.6;
}

// Ghép tin AI vừa chọn với tin đã đăng. posted: danh sách đưa cho AI (T1 = posted[0]…), mỗi mục có thể là tin hôm nay (nằm trong kept) hoặc tin ngày trước.
// - Trùng, không có diễn biến mới (báo khác đưa lại): hôm nay → lặng lẽ thêm nguồn vào tin cũ; ngày trước → bỏ.
// - Trùng, có diễn biến mới: hôm nay → cập nhật tin cũ tại chỗ; ngày trước → đăng như tin mới.
export function mergeStories(fresh, posted, kept, now) {
  const added = [], updated = [], merged = [], dropped = [];
  const share = (a, b) => (a.refs || []).some(r => b.refs.some(x => x.id === r.id));
  for (const { trung, dien_bien, ...f } of fresh) {
    const m = /^T(\d+)$/i.exec(String(trung || '').trim());
    const byAi = m && posted[m[1] - 1];
    const old = byAi || posted.find(p => share(p, f)) || posted.find(p => similar(p.title, f.title)) || added.find(p => share(p, f) || similar(p.title, f.title));
    if (!old) { added.push(f); continue; }
    const news = byAi ? String(dien_bien || '').trim() : '';
    const inToday = kept.includes(old) || added.includes(old);
    if (!inToday) { if (news) added.push(f); else dropped.push([f, old]); continue; }
    const ids = new Set(old.refs.map(r => r.id));
    old.refs = [...old.refs, ...f.refs.filter(r => !ids.has(r.id))];
    if (news) { Object.assign(old, { title: f.title, summary: f.summary, cat: f.cat, updated: now }); updated.push(old); }
    else merged.push([f, old]);                       // giữ nguyên "updated": tin đã xem không nhảy lên lại
  }
  return { added, updated, merged, dropped };
}

// Giữ đúng tỷ lệ trong nước / quốc tế mỗi đợt: AI đưa dư vài tin dự phòng (theo thứ tự ưu tiên), cắt bớt sau khi đã loại tin trùng.
// Tin bị cắt không được ghi nhớ nên đợt sau vẫn có thể được chọn.
export function takeQuota(added, home, intl) {
  let h = 0, q = 0;
  const kept = added.filter(s => s.intl ? q++ < intl : h++ < home);
  return { kept, cut: added.filter(s => !kept.includes(s)) };
}

// Khoá dán vào GitHub Secrets hay bị ngắt dòng/dính khoảng trắng (copy từ Telegram): bỏ hết khoảng trắng
export function apiKey() {
  const raw = (process.env.AI_API_KEY || '').replace(/\s+/g, '');
  return (raw.match(/mk-[A-Za-z0-9_.-]+/) || [raw])[0];   // bỏ "Bearer", dấu nháy… nếu lỡ dán kèm
}

// Lấy JSON từ câu trả lời (bỏ ```json … ``` nếu model tự thêm)
function parseJson(text) {
  const t = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
  try { return JSON.parse(t); } catch {}
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  return JSON.parse(t.slice(a, b + 1));
}

// Danh sách model khoá được dùng (GET /models), ưu tiên dòng cân bằng giá/chất lượng.
async function allowedModels(base) {
  try {
    const r = await fetch(base + '/models', { headers: { Authorization: 'Bearer ' + apiKey() }, signal: AbortSignal.timeout(20000) });
    const ids = ((await r.json()).data || []).map(x => x.id);
    const rank = m => /sonnet|flash|pro|gpt-5(?!.*mini)/i.test(m) ? 0 : /opus/i.test(m) ? 1 : 2;
    return ids.sort((a, b) => rank(a) - rank(b));
  } catch { return []; }
}

// API chuẩn OpenAI (/chat/completions). Thử lần lượt các model trong ai.models.
async function callOpenAI(cfg, system, user) {
  const base = (cfg.base_url || 'https://api.openai.com/v1').replace(/\/$/, '');
  const models = [...(cfg.models?.length ? cfg.models : [cfg.model])];
  let extended = false;
  const shape = 'Chỉ trả về JSON đúng dạng: {"tong_quan": string (1 câu tóm gọn ngày hôm nay), "tin": [{"tieu_de": string (dưới 14 chữ), "tom_tat": string (2-3 câu: chuyện gì, ai, con số chính, vì sao đáng chú ý), "chu_de": string, "pham_vi": "trong_nuoc" hoặc "quoc_te", "ids": [string], "trung": string (mã T… của tin đã đăng cùng sự kiện, "" nếu chưa đăng), "dien_bien": string (diễn biến mới thật sự so với tin đã đăng, "" nếu không có)}]}. Không viết gì ngoài JSON.';
  let why = '', waits = 0;
  for (let mi = 0; mi < models.length; mi++) {
    const model = models[mi];
    for (const jsonMode of [true, false]) {             // một số model không nhận response_format
      try {
        const res = await fetch(base + '/chat/completions', {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + apiKey(), 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model, max_tokens: 32000, temperature: 0.3,
            ...(jsonMode ? { response_format: { type: 'json_object' } } : {}),
            messages: [{ role: 'system', content: system + ' ' + shape }, { role: 'user', content: user }],
          }),
          signal: AbortSignal.timeout(180000),
        });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) {
          why = `${model}: HTTP ${res.status} ${body.error?.code || ''} ${body.error?.message || ''}`.trim();
          console.log('Lỗi AI', why);
          if (res.status === 401 || res.status === 402) return { why };   // sai khoá / hết tiền: thử model khác cũng vô ích
          if (res.status === 429 && waits < 6) {                         // nhà cung cấp báo gọi quá nhanh: chờ rồi thử lại cùng model
            const sec = Math.min(60, Math.max(5, +res.headers.get('retry-after') || 0) * 2 ** Math.min(waits, 3));
            waits++; console.log(`Bị giới hạn tần suất, chờ ${sec}s rồi thử lại (${waits}/6)`);
            await new Promise(r => setTimeout(r, sec * 1000)); mi--; break;
          }
          if (res.status === 403 && !extended) {                         // gói không có model này: thêm các model gói cho phép
            extended = true;
            const more = await allowedModels(base);
            const add = more.filter(m => !models.includes(m)).slice(0, 3);
            if (add.length) { console.log('Gói cho phép:', more.join(', '), '→ thử thêm', add.join(', ')); models.push(...add); }
          }
          if (res.status === 400 && jsonMode) continue;                  // thử lại không có response_format
          break;                                                         // sang model kế tiếp
        }
        const c = body.choices?.[0], text = c?.message?.content || '';
        const r = { text, model: body.model || model, inTok: body.usage?.prompt_tokens, outTok: body.usage?.completion_tokens };
        if (c?.finish_reason === 'length') {
          // Bị cắt: vẫn dùng nếu JSON đã trọn vẹn, không thì thử model khác
          try { parseJson(text); return r; } catch {}
          why = `${model}: hết max_tokens (vào ${r.inTok}, ra ${r.outTok}, nội dung ${text.length} ký tự)`;
          console.log('Lỗi AI', why); break;
        }
        if (!text) { why = `${model}: trả về rỗng`; console.log('Lỗi AI', why); break; }
        return r;
      } catch (e) { why = `${model}: ${e.message}`; console.log('Lỗi AI', why); break; }
    }
  }
  return { why };
}

async function callClaude(cfg, system, user) {
  const client = new Anthropic();
  const res = await client.beta.messages.create({
    model: cfg.model || 'claude-opus-5-5',
    max_tokens: 16000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA } },
    system,
    messages: [{ role: 'user', content: user }],
  });
  if (res.stop_reason === 'refusal' || res.stop_reason === 'max_tokens') return { why: `Claude dừng: ${res.stop_reason}` };
  return { text: res.content.filter(b => b.type === 'text').map(b => b.text).join(''), model: res.model, inTok: res.usage.input_tokens, outTok: res.usage.output_tokens };
}

const CAT_ALIAS = { 'Chứng khoán': 'Kinh doanh', 'Thời sự': 'Xã hội', 'Pháp luật': 'Xã hội', 'Sức khỏe': 'Khoa học', 'Thế giới': 'Chính trị' };
export { lastSlot };
// Bản gọn của tin đã đăng để nhớ qua ngày
const slim = s => ({ title: s.title, summary: s.summary, first: s.first, refs: (s.refs || []).map(r => ({ id: r.id })) });

async function main() {
  const conf = JSON.parse(await readFile(new URL('sources.json', ROOT), 'utf8')), cfg = conf.ai || {};
  const foreign = new Set((conf.sources || []).filter(s => s.quoc_te).map(s => s.name));   // báo nước ngoài
  const news = await readJson(new URL('site/news.json', ROOT), null);
  const prev = await readJson(CACHE, null);
  await mkdir(new URL('cache/', ROOT), { recursive: true });
  const keepPrev = async why => { console.log(why); if (prev) await writeFile(OUT, JSON.stringify(prev)); };

  const provider = cfg.provider || 'anthropic';
  const keyName = provider === 'openai' ? 'AI_API_KEY' : 'ANTHROPIC_API_KEY';
  if (!process.env[keyName]) return keepPrev(`Chưa có ${keyName}, bỏ qua tóm tắt AI`);
  const slot = lastSlot(cfg.gio_tom_tat || [8, 12, 15, 18, 21]);
  if (prev && Date.parse(prev.updated) >= slot && !process.env.FORCE_DIGEST)
    return keepPrev(`Đã tóm tắt sau mốc ${new Date(slot).toISOString()}, dùng lại bản cũ`);

  const vnDay = t => new Date(t + 7 * 3600e3).toISOString().slice(0, 10);
  const vnTime = t => new Date(Date.parse(t) + 7 * 3600e3).toISOString().replace(/^\d+-(\d+)-(\d+)T(\d+:\d+).*/, '$3 $2/$1');
  const today = vnDay(Date.now());
  // Tin chính đã đăng hôm nay (giờ Việt Nam): giữ lại, tin mới đẩy lên trên; sang ngày mới thì xoá khỏi trang nhưng vẫn nhớ để không đăng lại
  const kept = (prev?.stories || []).map(s => ({ ...s, first: s.first || prev.updated }))
    .filter(s => vnDay(Date.parse(s.first)) === today)
    .map(s => ({ ...s, cat: CAT_ALIAS[s.cat] || s.cat }));
  const isKept = h => kept.some(k => k.first === h.first && k.refs[0]?.id === h.refs[0]?.id);
  const past = [...(await readJson(HIST, [])), ...(prev?.stories || []).map(s => slim({ ...s, first: s.first || prev.updated }))]
    .filter((h, i, all) => Date.parse(h.first) > Date.now() - 72 * 3600e3 && !isKept(h) && all.findIndex(x => x.first === h.first && x.title === h.title) === i);
  const posted = [...kept, ...past];

  const since = Date.now() - 24 * 3600e3;
  const used = new Set(posted.flatMap(s => s.refs.map(r => r.id)));                       // bài đã nằm trong tin đã đăng: khỏi đưa lại cho AI
  const items = news.items.filter(i => i.date && Date.parse(i.date) > since && !used.has(i.id));
  const byId = new Map(items.map(i => [i.id, i]));
  const line = i => `[${i.id}] ${vnTime(i.date)} · ${i.source} · ${i.cats.join('/')} · ${i.title} — ${i.summary.slice(0, 160)}`;
  const lines = 'BÁO VIỆT NAM:\n' + items.filter(i => !foreign.has(i.source)).map(line).join('\n') + '\n\nBÁO QUỐC TẾ:\n' + items.filter(i => foreign.has(i.source)).map(line).join('\n');
  const nHome = cfg.tin_trong_nuoc ?? 7, nIntl = cfg.tin_quoc_te ?? 3;
  const already = posted.length
    ? ` Người đọc ĐÃ XEM các tin chính trong mục "TIN ĐÃ ĐĂNG" (mã T1, T2…). Báo khác đưa lại, đưa muộn, viết lại hay phân tích thêm về cùng sự kiện đó KHÔNG phải tin mới: đừng chọn. ` +
      'Chỉ chọn lại khi có diễn biến mới thật quan trọng (kết quả, quyết định, con số thay đổi hẳn): khi đó ghi mã tin vào "trung" và nói rõ điều mới trong "dien_bien". ' +
      'So theo sự kiện chứ không theo câu chữ: tiêu đề khác, ngôn ngữ khác, số liệu làm tròn khác vẫn là trùng. ' +
      `Trước khi chọn mỗi tin, đối chiếu với toàn bộ TIN ĐÃ ĐĂNG; ${prev ? `ưu tiên sự kiện được đưa lần đầu sau ${vnTime(prev.updated)}. ` : ''}` +
      `Không đủ tin mới đáng kể thì trả ít hơn, có thể trả danh sách rỗng. tong_quan vẫn tóm gọn cả ngày.`
    : '';
  // Chuyên mục riêng cho tin chính, theo thứ tự ưu tiên của người đọc
  const DCATS = 'Công nghệ (AI, phần mềm, thiết bị, internet, viễn thông), Khoa học (nghiên cứu, y tế, sức khỏe, môi trường, vũ trụ), ' +
    'Kinh doanh (kinh tế, tài chính, chứng khoán, doanh nghiệp, bất động sản), Xã hội (đời sống, giáo dục, pháp luật, giao thông, tai nạn, thời tiết), ' +
    'Chính trị (chính trị trong nước, quốc tế, ngoại giao, quân sự, xung đột), Thể thao, Giải trí';
  const system =
    'Bạn là biên tập viên tin tức tiếng Việt. Từ danh sách bài báo được cho (mỗi dòng: [id] giờ đăng · báo · chuyên mục · tiêu đề — tóm tắt), ' +
    `chọn các sự kiện đáng chú ý nhất trong ngày đối với người đọc Việt Nam: tối đa ${nHome + 2} tin trong nước và ${nIntl + 2} tin quốc tế, mỗi nhóm xếp theo thứ tự ưu tiên (chỉ ${nHome} tin trong nước và ${nIntl} tin quốc tế đầu tiên được đăng, phần dư để dự phòng khi trùng). ` +
    'pham_vi tính theo nơi xảy ra sự kiện, không theo tờ báo: "trong_nuoc" là chuyện ở Việt Nam hoặc liên quan trực tiếp tới Việt Nam; "quoc_te" là chuyện ở nước ngoài, kể cả khi do báo Việt Nam đưa. ' +
    'Tin quốc tế: ưu tiên CÔNG NGHỆ lên đầu (AI, phần mềm, chip, thiết bị, startup, an ninh mạng), rồi tới Khoa học, sau đó mới tới kinh tế và chính trị thế giới; một sự kiện thế giới thật sự lớn có thể chiếm một chỗ. ' +
    'Hãy đọc kỹ mục BÁO QUỐC TẾ: tin công nghệ, khoa học ở đó thường chỉ có một báo đưa, vẫn chọn nếu đáng chú ý, không đòi nhiều báo cùng đưa; bỏ bài quảng cáo, giảm giá, đánh giá sản phẩm, bài tổng kết hay ý kiến cá nhân. ' +
    'Gộp các bài cùng nói về một sự kiện (kể cả khác báo) vào một mục và liệt kê đủ id của chúng. ' +
    'Tin trong nước: ưu tiên tin được nhiều bài/nhiều báo đưa và có tác động lớn; người đọc quan tâm nhất tới Công nghệ, rồi Khoa học, Kinh doanh, Xã hội, Chính trị; tránh tin giải trí vụn vặt trừ khi thật nổi bật. ' +
    'Chỉ dùng thông tin có trong danh sách, không suy đoán thêm. Viết trung tính, rõ ràng, tiếng Việt có dấu; bài tiếng Anh (CNBC, The Verge, Ars Technica, TechCrunch, ScienceDaily…) cũng tóm tắt bằng tiếng Việt. ' +
    `chu_de chọn đúng tên một nhóm trong: ${DCATS}.` + already;
  const shown = posted.map((s, i) => `T${i + 1} (${vnTime(s.first)}) ${s.title} — ${String(s.summary).slice(0, 140)}`).join('\n');
  const user = `Thời điểm: ${new Date().toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}\n\n` + (shown ? `TIN ĐÃ ĐĂNG:\n${shown}\n\n` : '') + `BÀI BÁO:\n${lines}`;

  if (provider === 'openai') {                       // chẩn đoán khoá mà không in ra khoá
    const raw = process.env.AI_API_KEY, k = apiKey();
    // Chẩn đoán khoá mà không in khoá ra log
    console.log(`Khoá: dài ${raw.length}, dùng ${k.length} ký tự; mk-live-: ${k.startsWith('mk-live-')}; có khoảng trắng: ${/\s/.test(raw)}; có "Bearer": ${/bearer/i.test(raw)}; có dấu nháy: ${/["'`]/.test(raw)}; ký tự khác chữ/số/-/_: ${/[^A-Za-z0-9_-]/.test(k)}`);
    try {
      const base = (cfg.base_url || '').replace(/\/$/, '');
      const m = await fetch(base + '/models', { headers: { Authorization: 'Bearer ' + k }, signal: AbortSignal.timeout(20000) });
      const j = await m.json().catch(() => ({}));
      console.log(`Kiểm tra /models: HTTP ${m.status}` + (m.ok ? `, khoá dùng được ${(j.data || []).length} model: ${(j.data || []).map(x => x.id).slice(0, 10).join(', ')}` : ` ${j.error?.code || ''}`));
    } catch (e) { console.log('Kiểm tra /models lỗi:', e.message); }
  }
  const r = provider === 'openai' ? await callOpenAI(cfg, system, user) : await callClaude(cfg, system, user);
  if (!r.text) return keepPrev(r.why || 'AI không trả về nội dung');
  let out;
  try { out = parseJson(r.text); } catch { return keepPrev('Kết quả AI không phải JSON hợp lệ'); }
  if (!Array.isArray(out.tin)) return keepPrev('Kết quả AI thiếu danh sách tin');

  const now = new Date().toISOString();
  const fresh = out.tin.map(t => {
    const refs = [...new Set(t.ids)].map(id => byId.get(id)).filter(Boolean)
      .sort((a, b) => (b.full || 0) - (a.full || 0) || (b.date || '').localeCompare(a.date || ''));
    return {
      title: String(t.tieu_de), summary: String(t.tom_tat), cat: (c => CAT_ALIAS[c] || c)(String(t.chu_de).replace(/\s*\(.*$/, '').trim()), first: now, updated: now,
      trung: t.trung, dien_bien: t.dien_bien,
      intl: /quoc|quốc/i.test(t.pham_vi || '') || (!t.pham_vi && refs.length > 0 && refs.every(r => foreign.has(r.source))),
      image: refs.find(r => r.image)?.image || '',
      refs: refs.map(r => ({ id: r.id, source: r.source, title: r.title, link: r.link, date: r.date, full: r.full || 0, summary: r.summary })),
    };
  }).filter(s => s.refs.length);
  const { added: all, updated, merged, dropped } = mergeStories(fresh, posted, kept, now);
  const { kept: added, cut } = takeQuota(all, nHome, nIntl);
  const digest = {
    updated: now,
    model: r.model,
    overview: String(out.tong_quan || prev?.overview || ''),
    stories: [...added, ...kept].slice(0, 60),
  };
  console.log(`Thêm ${added.length} tin chính mới (trong nước ${added.filter(s => !s.intl).length}, quốc tế ${added.filter(s => s.intl).length}, để dành ${cut.length}), cập nhật ${updated.length}, gộp ${merged.length} tin trùng, bỏ ${dropped.length} tin cũ, giữ ${kept.length} tin đã đăng hôm nay (đối chiếu ${posted.length} tin đã đăng 3 ngày)`);
  for (const st of updated) console.log(`  ↻ cập nhật: ${st.title}`);
  for (const st of cut) console.log(`  - để dành: ${st.intl ? 'QT' : 'VN'} [${st.cat}] ${st.title}`);
  for (const [f, o] of [...merged, ...dropped]) console.log(`  × trùng: ${f.title} = ${o.title}`);
  await writeFile(CACHE, JSON.stringify(digest));
  await writeFile(HIST, JSON.stringify([...past, ...added.map(slim), ...kept.map(slim)]));
  await writeFile(OUT, JSON.stringify(digest));
  console.log('Tổng quan:', digest.overview);
  for (const st of added) console.log(`  • ${st.intl ? 'QT' : 'VN'} [${st.cat}] ${st.title} (${[...new Set(st.refs.map(r => r.source))].join(', ')}: ${st.refs.length} bài)\n    ${st.summary}`);
  console.log(`Tóm tắt ${digest.stories.length} tin chính bằng ${r.model}, ${items.length} bài đầu vào, token vào/ra: ${r.inTok}/${r.outTok}`);
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch(async e => {
  // Lỗi AI không được làm hỏng cả trang: giữ bản tóm tắt cũ
  console.error('Lỗi tóm tắt AI:', e instanceof Anthropic.APIError ? `${e.status} ${e.message}` : e.message);
  const prev = await readJson(CACHE, null);
  if (prev) await writeFile(OUT, JSON.stringify(prev));
});
