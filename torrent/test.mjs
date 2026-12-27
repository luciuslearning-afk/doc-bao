// Chạy thử cả đường đi trong máy: tracker + máy seed + Google Drive giả hay lỗi. Cần aria2c. Chạy: node --test test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { folderId } from './drive.mjs';

const wait = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, what, ms = 60000) => { for (const t = Date.now(); Date.now() - t < ms; await wait(200)) { const v = await fn(); if (v) return v; } throw new Error('Quá giờ: ' + what); };
const benc = v => Buffer.isBuffer(v) ? Buffer.concat([Buffer.from(v.length + ':'), v]) : typeof v === 'string' ? benc(Buffer.from(v)) : typeof v === 'number' ? Buffer.from(`i${v}e`)
  : Array.isArray(v) ? Buffer.concat([Buffer.from('l'), ...v.map(benc), Buffer.from('e')])
  : Buffer.concat([Buffer.from('d'), ...Object.keys(v).sort().flatMap(k => [benc(k), benc(v[k])]), Buffer.from('e')]);
const md5 = b => crypto.createHash('md5').update(b).digest('hex');
const listen = (h, port = 0) => new Promise(r => { const s = http.createServer(h).listen(port, '127.0.0.1', () => r(s)); });
const T = await fs.mkdtemp(path.join(os.tmpdir(), 'tai-'));
const kids = [];

/* Google giả: cứ vài mảnh lại trả 503, nhận thiếu, hoặc quên phiên */
const nodes = new Map([['FOLDERFOLDER', { id: 'FOLDERFOLDER', name: 'Phim', mimeType: 'application/vnd.google-apps.folder' }]]);
const sess = new Map(), seen = { fail: 0, partial: 0, lost: 0 };
let puts = 0, revoked = false;
const google = await listen(async (req, res) => {
  const parts = []; for await (const b of req) parts.push(b);
  const body = Buffer.concat(parts), u = new URL(req.url, 'http://x');
  const out = (c, v, h = {}) => { res.writeHead(c, h); res.end(v === undefined ? '' : JSON.stringify(v)); };
  if (u.pathname === '/token') return revoked ? out(400, { error: 'invalid_grant' }) : out(200, { access_token: 'A', refresh_token: 'R', expires_in: 3600, scope: 'https://www.googleapis.com/auth/drive' });
  if (req.headers.authorization !== 'Bearer A') return out(401, {});
  if (u.pathname.endsWith('/about')) return out(200, { user: { emailAddress: 'a@example.com' } });
  if (u.pathname === '/upload/drive/v3/files') {
    const id = crypto.randomUUID(); sess.set(id, { meta: JSON.parse(body), size: +req.headers['x-upload-content-length'], data: Buffer.alloc(0) });
    return out(200, {}, { location: `http://127.0.0.1:${google.address().port}/sess/${id}` });
  }
  if (u.pathname.startsWith('/sess/')) {
    const s = sess.get(u.pathname.slice(6)); if (!s) return out(404, {});
    const [, from, , total] = req.headers['content-range'].match(/^bytes (?:(\d+)-(\d+)|\*)\/(\d+)$/);
    assert.equal(+total, s.size);
    if (from !== undefined) {
      assert.equal(+from, s.data.length, 'gửi sai vị trí');
      const n = ++puts;
      if (n === 7) { seen.lost++; sess.clear(); return out(404, {}); }
      if (n % 5 === 2) { seen.fail++; s.data = Buffer.concat([s.data, body]); return out(503, {}); } // nhận rồi nhưng trả lỗi
      if (n % 5 === 4) { seen.partial++; s.data = Buffer.concat([s.data, body.subarray(0, 1000)]); } else s.data = Buffer.concat([s.data, body]);
    }
    if (s.data.length < s.size) return out(308, undefined, s.data.length ? { range: `bytes=0-${s.data.length - 1}` } : {});
    const id = crypto.randomUUID(); nodes.set(id, { id, ...s.meta, size: String(s.size), md5Checksum: md5(s.data) });
    return out(200, nodes.get(id));
  }
  if (req.method === 'POST') { const id = crypto.randomUUID(); nodes.set(id, { id, ...JSON.parse(body), size: '0' }); return out(200, { id }); }
  if (u.pathname === '/drive/v3/files') {
    const m = u.searchParams.get('q').match(/^'(.+?)' in parents and name = '(.*)' and trashed = false and mimeType (!?=)/);
    const name = m[2].replace(/\\(.)/g, '$1');
    return out(200, { files: [...nodes.values()].filter(n => n.parents?.[0] === m[1] && n.name === name && (n.mimeType === 'application/vnd.google-apps.folder') === (m[3] === '=')) });
  }
  const n = nodes.get(u.pathname.split('/').pop());
  n ? out(200, { ...n, capabilities: { canAddChildren: true } }) : out(404, { error: { errors: [{ reason: 'notFound' }] } });
});
const tree = () => Object.fromEntries([...nodes.values()].filter(n => n.parents && !n.mimeType?.includes('folder')).map(n => {
  let p = n.name; for (let x = nodes.get(n.parents[0]); x?.parents; x = nodes.get(x.parents[0])) p = x.name + '/' + p; return [p, n.md5Checksum || 'rỗng'];
}));

/* Tracker và torrent mẫu */
const SEED = 16991, tracker = await listen((q, r) => r.end(benc({ interval: 5, peers: Buffer.from([127, 0, 0, 1, SEED >> 8, SEED & 255]) })));
const announce = `http://127.0.0.1:${tracker.address().port}/announce`;
async function torrent(name, files) {
  const PL = 262144, all = Buffer.concat(files.map(f => f[1])), pieces = [];
  for (let i = 0; i < all.length; i += PL) pieces.push(crypto.createHash('sha1').update(all.subarray(i, i + PL)).digest());
  const info = { name, 'piece length': PL, pieces: Buffer.concat(pieces), files: files.map(([p, b]) => ({ length: b.length, path: p.split('/') })) };
  for (const [p, b] of files) if (!p.includes('..')) { const f = path.join(T, 'seed', name, p); await fs.mkdir(path.dirname(f), { recursive: true }); await fs.writeFile(f, b); }
  const t = benc({ announce, info });
  await fs.writeFile(path.join(T, name + '.torrent'), t);
  return { t, hash: crypto.createHash('sha1').update(benc(info)).digest('hex') };
}
const rnd = n => crypto.randomBytes(n);
const A = [["Phần 1/Tập 'một'.mkv", rnd(9_000_000)], ['Phần 1/phụ đề.srt', rnd(500)], ['trống.txt', Buffer.alloc(0)], ['bìa.jpg', rnd(700_000)]], B = [['b.bin', rnd(12_000_000)]];
const tA = await torrent('Bộ phim A', A), tB = await torrent('B', B);
const seeder = spawn('aria2c', ['--no-conf', '-d', path.join(T, 'seed'), '--listen-port', String(SEED), '--enable-dht=false', '--check-integrity', '--seed-ratio=0', '--max-overall-upload-limit=4M', '-q', path.join(T, 'Bộ phim A.torrent'), path.join(T, 'B.torrent')]);
kids.push(seeder);

const PORT = 18899, URL_ = `http://127.0.0.1:${PORT}`;
const G = `http://127.0.0.1:${google.address().port}`;
const api = async (n, d = {}, h = { 'x-app': '1' }) => { const r = await fetch(`${URL_}/api/${n}`, { method: 'POST', headers: h, body: JSON.stringify(d) }); return { code: r.status, ...await r.json() }; };
async function start() {
  const p = spawn(process.execPath, ['server.mjs'], { cwd: import.meta.dirname, stdio: 'inherit', env: { ...process.env, PORT, DATA_DIR: path.join(T, 'data'), RPC_PORT: 16801, BT_PORT: '16881', DRIVE_API: G, TOKEN_URL: G + '/token', RETRY_MS: 20, CHUNK: 1048576 } });
  kids.push(p);
  await until(() => fetch(URL_).then(() => true, () => false), 'mở app');
  return p;
}
const stop = p => new Promise(r => { p.once('exit', r); p.kill('SIGTERM'); });
test.after(async () => { for (const k of kids) k.kill('SIGKILL'); google.close(); tracker.close(); await fs.rm(T, { recursive: true, force: true, maxRetries: 5 }); setTimeout(() => process.exit(), 500).unref(); });

test('đọc link folder', () => {
  assert.equal(folderId('https://drive.google.com/drive/u/0/folders/1AbC_d-efGhijk?usp=sharing'), '1AbC_d-efGhijk');
  assert.equal(folderId('https://drive.google.com/open?id=1AbC_d-efGhijk'), '1AbC_d-efGhijk');
  assert.equal(folderId('xin chào'), null);
});

test('từ torrent tới Drive', async t => {
  let srv = await start();
  await t.test('chặn người lạ', async () => {
    assert.equal((await api('state', {}, {})).code, 403);
    const lạ = await new Promise(r => http.get({ host: '127.0.0.1', port: PORT, headers: { host: 'trang-la.com' } }, r));
    lạ.resume();
    assert.equal(lạ.statusCode, 403);
    assert.equal((await api('state')).code, 200);
    assert.equal((await api('constructor')).code, 404);
  });
  await t.test('nối Google và chọn folder', async () => {
    await api('client', { id: 'x.apps.googleusercontent.com', secret: 's' });
    const u = new URL((await api('connect')).url);
    assert.equal(u.searchParams.get('redirect_uri'), `http://localhost:${PORT}/`);
    const về = async s => (await fetch(`${URL_}/?state=${s}&code=1`, { redirect: 'manual' })).headers.get('location');
    assert.match(await về('sai'), /^\/#/);
    assert.equal(await về(u.searchParams.get('state')), '/');
    assert.equal((await api('folder', { link: 'https://drive.google.com/drive/folders/KHONGCOFOLDER' })).code, 400);
    assert.equal((await api('folder', { link: 'https://drive.google.com/drive/folders/FOLDERFOLDER' })).name, 'Phim');
  });
  const job = async n => (await api('state')).jobs.find(j => j.name === n);
  await t.test('magnet, tạm dừng, tắt app giữa chừng rồi chạy tiếp', async () => {
    assert.equal((await api('add', { magnet: 'magnet:?xt=sai' })).code, 400);
    assert.equal((await api('add', { magnet: `magnet:?xt=urn:btih:${tA.hash}&dn=A&tr=${encodeURIComponent(announce)}` })).code, 200);
    const j = await until(async () => { const j = await job('Bộ phim A'); return j?.done > 0 && j; }, 'bắt đầu tải');
    await api('pause', { id: j.id });
    await wait(2500);
    const a = (await job('Bộ phim A')).done; await wait(1500);
    assert.equal((await job('Bộ phim A')).done, a);
    assert.equal((await job('Bộ phim A')).state, 'paused');
    await api('resume', { id: j.id });
    await wait(500);
    await stop(srv); srv = await start();
    const d = await until(async () => { const j = await job('Bộ phim A'); return ['done', 'error'].includes(j.state) && j; }, 'lên Drive');
    assert.equal(d.state, 'done', d.error);
    assert.deepEqual(tree(), Object.fromEntries(A.map(([p, b]) => ['Bộ phim A/' + p, b.length ? md5(b) : 'rỗng'])));
    assert.ok(seen.fail && seen.partial && seen.lost, JSON.stringify(seen));
    await until(async () => !(await fs.readdir(path.join(T, 'data/downloads'))).length, 'xoá bản trong máy', 5000);
  });
  await t.test('file .torrent, Google huỷ phiên giữa chừng rồi đăng nhập lại', async () => {
    await api('add', { torrent: tB.t.toString('base64'), name: 'B.torrent' });
    revoked = true;
    await stop(srv); srv = await start(); // mất access token đang nhớ
    await until(async () => { const s = await api('state'); return !s.connected && s.jobs[0].state === 'queued'; }, 'chờ đăng nhập lại');
    revoked = false;
    const u = new URL((await api('connect')).url);
    const r = await fetch(`${URL_}/?state=${u.searchParams.get('state')}&code=1`, { redirect: 'manual' });
    assert.equal(r.headers.get('location'), '/');
    await until(async () => (await job('B')).state === 'done', 'lên Drive');
    assert.equal(tree()['B/b.bin'], md5(B[0][1]));
  });
  await t.test('tải lại torrent cũ không tạo bản trùng', async () => {
    const n = nodes.size;
    await api('remove', { id: (await job('B')).id });
    await api('keep', { on: true });
    await api('add', { torrent: tB.t.toString('base64'), name: 'B.torrent' });
    await until(async () => (await job('B'))?.state === 'done', 'xong');
    assert.equal(nodes.size, n);
    const { id, kept } = await job('B');
    await api('remove', { id });
    assert.equal(md5(await fs.readFile(path.join(kept, 'B/b.bin'))), md5(B[0][1]), 'bật Giữ lại thì bản trong máy còn nguyên');
    await fs.rm(kept, { recursive: true });
  });
  await t.test('huỷ thì dọn sạch; torrent có đường dẫn lạ bị chặn', async () => {
    const x = await torrent('X', [['../../../../thoat.txt', rnd(100)]]);
    await api('add', { torrent: x.t.toString('base64'), name: 'xau.torrent' });
    await until(async () => (await api('state')).jobs[0].state === 'error', 'báo lỗi');
    await api('remove', { id: (await api('state')).jobs[0].id });
    await api('add', { torrent: benc({ announce, info: { name: 'ma', 'piece length': 262144, pieces: rnd(20), length: 1000 } }).toString('base64'), name: 'ma' });
    await wait(2500);
    await api('remove', { id: (await api('state')).jobs[0].id });
    assert.deepEqual(await fs.readdir(path.join(T, 'data/downloads')), []);
    assert.equal((await fs.readdir(path.join(T, 'data'))).filter(f => f.endsWith('.torrent')).length, 0);
  });
  await stop(srv);
});
