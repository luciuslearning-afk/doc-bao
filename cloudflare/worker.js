// Trạm trung gian cho nút "Tóm tắt ý chính" trong app.
// App (trình duyệt) không gọi thẳng được API AI vì API chặn CORS, nên gọi qua đây.
// Secrets trên Cloudflare (workflow worker.yml tự đặt): AI_API_KEY, APP_PASS.
const BASE = 'https://aikeygiare.id.vn/v1';
const MODELS = ['gemini-4-hydrogen', 'gemini-4-carbon', 'gemini-4-neon'];

const PROMPT =
  'Bạn tóm tắt bài báo cho người đọc bận rộn. Viết 5–8 gạch đầu dòng tiếng Việt có dấu, mỗi dòng bắt đầu bằng "- ", ' +
  'mỗi dòng một ý, tối đa 30 chữ: chuyện gì xảy ra, ai liên quan, con số và mốc thời gian chính, nguyên nhân, diễn biến; ' +
  'dòng cuối nêu ý nghĩa hoặc tác động. Chỉ dùng thông tin trong bài, không thêm nhận xét. Bài tiếng Anh cũng tóm tắt bằng tiếng Việt. ' +
  'Chỉ trả về các gạch đầu dòng, không có tiêu đề hay lời dẫn.';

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

    const { title = '', text = '' } = await req.json().catch(() => ({}));
    if (String(text).length < 200) return json({ error: 'Bài quá ngắn để tóm tắt' }, 400);
    const key = String(env.AI_API_KEY || '').replace(/\s+/g, '');
    let last = '';
    for (const model of MODELS) {
      try {
        const r = await fetch((env.AI_BASE_URL || BASE) + '/chat/completions', {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model, max_tokens: 12000, temperature: 0.2,
            messages: [{ role: 'system', content: PROMPT }, { role: 'user', content: `Tiêu đề: ${String(title).slice(0, 300)}\n\n${String(text).slice(0, 16000)}` }],
          }),
        });
        const body = await r.json().catch(() => ({}));
        if (!r.ok) { last = `${model}: ${r.status} ${body.error?.code || ''}`; if (r.status === 401) break; continue; }
        const out = body.choices?.[0]?.message?.content || '';
        const bullets = out.split('\n').map(l => l.replace(/^\s*(?:[-*•–]|\d+[.)])\s*/, '').replace(/\*\*/g, '').trim()).filter(l => l.length > 3);
        if (bullets.length) return json({ bullets, model: body.model || model });
        last = `${model}: trả về rỗng`;
      } catch (e) { last = `${model}: ${e.message}`; }
    }
    return json({ error: 'AI lỗi: ' + last }, 502);
  },
};
