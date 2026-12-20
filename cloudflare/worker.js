// Trạm trung gian cho nút "Tóm tắt ý chính" trong app.
// App (trình duyệt) không gọi thẳng được API AI vì API chặn CORS, nên gọi qua đây.
// Secrets trên Cloudflare (workflow worker.yml tự đặt): AI_API_KEY, APP_PASS.
const BASE = 'https://aikeygiare.id.vn/v1';
const MODELS = ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-4-5'];   // đổi gói thì tự dùng model gói cho phép

const PROMPT =
  'Bạn tóm tắt bài báo cho người đọc bận rộn. Viết 5–8 gạch đầu dòng tiếng Việt có dấu, mỗi dòng bắt đầu bằng "- ", ' +
  'mỗi dòng một ý, tối đa 30 chữ: chuyện gì xảy ra, ai liên quan, con số và mốc thời gian chính, nguyên nhân, diễn biến; ' +
  'dòng cuối nêu ý nghĩa hoặc tác động. Chỉ dùng thông tin trong bài, không thêm nhận xét. Bài tiếng Anh cũng tóm tắt bằng tiếng Việt. ' +
  'Chỉ trả về các gạch đầu dòng, không có tiêu đề hay lời dẫn.';

const ASK =
  'Bạn là trợ lý giúp người đọc hiểu sâu bài báo họ đang đọc. Trả lời bằng tiếng Việt có dấu, rõ ràng, súc tích (thường dưới 150 chữ; ' +
  'dùng gạch đầu dòng "- " khi liệt kê). Dựa trước hết vào nội dung bài. Được bổ sung bối cảnh, giải thích thuật ngữ hoặc kiến thức nền phổ biến, ' +
  'nhưng phần nào không có trong bài thì mở đầu bằng "Ngoài bài:". Không bịa số liệu, tên người hay sự kiện; không chắc thì nói không chắc. ' +
  'Bài tiếng Anh vẫn trả lời bằng tiếng Việt.';

export default {
  async fetch(req, env) {
    const cors = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, X-App-Pass',
      'Access-Control-Max-Age': '86400',
    };
    const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...cors, 'Content-Type': 'application/json; charset=utf-8' } });
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (req.method !== 'POST') return json({ error: 'Chỉ nhận POST' }, 405);
    if (!env.APP_PASS || req.headers.get('X-App-Pass') !== env.APP_PASS) return json({ error: 'Sai mật khẩu' }, 401);

    const { title = '', text = '', question = '', history = [] } = await req.json().catch(() => ({}));
    if (String(text).length < 200) return json({ error: 'Bài quá ngắn để tóm tắt' }, 400);
    const ask = String(question).trim().slice(0, 600);
    const article = `Tiêu đề: ${String(title).slice(0, 300)}\n\n${String(text).slice(0, 16000)}`;
    const messages = ask
      ? [{ role: 'system', content: ASK }, { role: 'user', content: 'Bài báo đang đọc:\n\n' + article }, { role: 'assistant', content: 'Tôi đã đọc bài. Bạn muốn hỏi gì?' },
         ...(Array.isArray(history) ? history.slice(-8) : []).filter(m => m && (m.role === 'user' || m.role === 'assistant') && m.content)
           .map(m => ({ role: m.role, content: String(m.content).slice(0, 3000) })),
         { role: 'user', content: ask }]
      : [{ role: 'system', content: PROMPT }, { role: 'user', content: article }];
    const key = String(env.AI_API_KEY || '').replace(/\s+/g, '');
    const base = env.AI_BASE_URL || BASE;
    const models = [...MODELS];
    let last = '', extended = false;
    for (let i = 0; i < models.length && i < 6; i++) {
      const model = models[i];
      try {
        const r = await fetch(base + '/chat/completions', {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model, max_tokens: 12000, temperature: 0.2,
            messages,
          }),
        });
        const body = await r.json().catch(() => ({}));
        if (!r.ok) {
          last = `${model}: ${r.status} ${body.error?.code || ''}`;
          if (r.status === 401) break;
          if (r.status === 403 && !extended) {
            extended = true;
            try {
              const ids = ((await (await fetch(base + '/models', { headers: { Authorization: 'Bearer ' + key } })).json()).data || []).map(x => x.id);
              const rank = m => /haiku|flash|mini|sonnet/i.test(m) ? 0 : 1;
              models.push(...ids.filter(m => !models.includes(m)).sort((a, b) => rank(a) - rank(b)).slice(0, 3));
            } catch {}
          }
          continue;
        }
        const out = body.choices?.[0]?.message?.content || '';
        if (ask) { if (out.trim()) return json({ answer: out.trim(), model: body.model || model }); last = `${model}: trả về rỗng`; continue; }
        const bullets = out.split('\n').map(l => l.replace(/^\s*(?:[-*•–]|\d+[.)])\s*/, '').replace(/\*\*/g, '').trim()).filter(l => l.length > 3);
        if (bullets.length) return json({ bullets, model: body.model || model });
        last = `${model}: trả về rỗng`;
      } catch (e) { last = `${model}: ${e.message}`; }
    }
    return json({ error: 'AI lỗi: ' + last }, 502);
  },
};
