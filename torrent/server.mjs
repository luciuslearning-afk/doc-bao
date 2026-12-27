// Tải torrent bằng aria2, xong thì đẩy lên folder Google Drive đã chọn rồi xoá bản trong máy.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { Drive, NeedAuth } from './drive.mjs';

const PORT = Number(process.env.PORT || 8899);
const DATA = path.resolve(process.env.DATA_DIR || path.join(import.meta.dirname, 'data'));
const DL = path.join(DATA, 'downloads');
const RPC_PORT = Number(process.env.RPC_PORT || 6801);
const BT_PORT = process.env.BT_PORT || '6881';

await fs.mkdir(DL, { recursive: true });
const saver = file => {
  let chain = Promise.resolve();
  return get => (chain = chain.catch(() => {}).then(async () => {
    await fs.writeFile(file + '.tmp', JSON.stringify(get(), null, 1), { mode: 0o600 });
    await fs.rename(file + '.tmp', file);
  }));
};
const load = async (file, def) => {
  try { return JSON.parse(await fs.readFile(file, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return def; throw e; }
};
const CFG = path.join(DATA, 'config.json'), JOBS = path.join(DATA, 'jobs.json');
const config = await load(CFG, {}), jobs = await load(JOBS, []);
const writeCfg = saver(CFG), writeJobs = saver(JOBS);
const saveCfg = () => writeCfg(() => config);
// _live là trạng thái tạm (tốc độ, gid…), không ghi xuống đĩa
const saveJobs = () => writeJobs(() => jobs.map(({ _live, ...j }) => j));

const drive = new Drive(config, saveCfg, `http://localhost:${PORT}/`);
const live = j => (j._live ||= {});
const dirOf = j => path.join(DL, j.id);

/* ---------- aria2 ---------- */
const secret = crypto.randomBytes(24).toString('hex');
let aria, stopping = false;
async function startAria() {
  const conf = path.join(DATA, 'aria2.conf');
  await fs.writeFile(conf, Object.entries({
    'enable-rpc': true, 'rpc-listen-all': false, 'rpc-listen-port': RPC_PORT, 'rpc-secret': secret, 'rpc-max-request-size': '32M',
    'listen-port': BT_PORT, 'dht-listen-port': BT_PORT, 'dht-file-path': path.join(DATA, 'dht.dat'), 'dht-file-path6': path.join(DATA, 'dht6.dat'),
    'seed-time': 0, 'max-concurrent-downloads': 3, 'bt-save-metadata': true, 'bt-load-saved-metadata': true,
    'file-allocation': 'none', 'disk-cache': '64M', 'quiet': true, 'stop-with-process': process.pid,
    // Android không có /etc/resolv.conf, để hệ điều hành tự tra tên miền
    ...(process.platform === 'android' && { 'async-dns': false }),
  }).map(([k, v]) => `${k}=${v}`).join('\n'), { mode: 0o600 });
  aria = spawn(process.env.ARIA2C || 'aria2c', ['--conf-path=' + conf], { stdio: ['ignore', 'ignore', 'inherit'] });
  aria.on('error', e => {
    console.error(e.code === 'ENOENT' ? 'Chưa cài aria2 (Android: pkg install aria2, macOS: brew install aria2, Ubuntu: apt install aria2, Windows: winget install aria2.aria2)' : e.message);
    process.exit(1);
  });
  aria.on('exit', () => {
    if (stopping) return;
    console.error('aria2 dừng đột ngột, mở lại sau 2 giây');
    for (const j of jobs) delete live(j).gid;
    setTimeout(startAria, 2000);
  });
}
async function rpc(method, ...params) {
  const r = await fetch(`http://127.0.0.1:${RPC_PORT}/jsonrpc`, {
    method: 'POST', signal: AbortSignal.timeout(20000),
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'aria2.' + method, params: ['token:' + secret, ...params] }),
  });
  const j = await r.json();
  if (j.error) throw Object.assign(new Error(j.error.message), { aria: true });
  return j.result;
}

const ARIA_ERR = { 9: 'Ổ đĩa trong máy không đủ chỗ.', 12: 'Torrent này đang được tải ở mục khác.' };
function fail(j, msg) { j.state = 'error'; j.error = msg; delete live(j).gid; }

async function begin(j) {
  const dir = dirOf(j);
  await fs.mkdir(dir, { recursive: true });
  const names = await fs.readdir(dir, { recursive: true });
  const opt = { dir };
  // Có dữ liệu mà mất file điều khiển .aria2: phải dò lại từng mảnh. Còn file điều khiển thì tải tiếp luôn.
  if (names.some(n => !n.endsWith('.torrent')) && !names.some(n => n.endsWith('.aria2'))) opt['check-integrity'] = 'true';
  return j.magnet ? rpc('addUri', [j.magnet], opt)
    : rpc('addTorrent', (await fs.readFile(path.join(DATA, j.id + '.torrent'))).toString('base64'), [], opt);
}

// Dừng tạm (hoặc bỏ hẳn nếu đã xoá). Magnet vừa đổi sang gid mới thì lần theo gid đó.
async function halt(j) {
  const l = live(j);
  if (!l.gid) return;
  const s = await rpc('tellStatus', l.gid, ['followedBy']).catch(() => null);
  if (s?.followedBy?.length) l.gid = s.followedBy[0];
  await rpc(j.state === 'removed' ? 'forceRemove' : 'forcePause', l.gid).catch(() => {});
}

const KEYS = ['gid', 'status', 'totalLength', 'completedLength', 'downloadSpeed', 'connections', 'numSeeders', 'followedBy', 'errorCode', 'errorMessage', 'bittorrent', 'verifiedLength'];
async function track(j) {
  const l = live(j);
  if (!l.gid) {
    l.gid = await begin(j);
    if (j.state !== 'downloading') await halt(j); // bị dừng hoặc xoá đúng lúc đang thêm
    return;
  }
  const gid = l.gid, s = await rpc('tellStatus', gid, KEYS);
  if (j.state !== 'downloading' || l.gid !== gid) return; // vừa bị dừng hoặc xoá
  if (s.followedBy?.length) { l.gid = s.followedBy[0]; return; } // magnet đã lấy xong thông tin, chuyển sang bản tải thật
  const meta = !s.bittorrent?.info; // còn đang tìm thông tin torrent
  if (s.bittorrent?.info?.name && j.name !== s.bittorrent.info.name) { j.name = s.bittorrent.info.name; saveJobs(); }
  Object.assign(l, { meta, speed: +s.downloadSpeed, peers: +s.connections, checking: s.verifiedLength != null });
  if (!meta) Object.assign(j, { size: +s.totalLength, got: +s.completedLength });
  if (s.status === 'error' || s.status === 'removed') {
    fail(j, ARIA_ERR[s.errorCode] || 'Tải lỗi: ' + (s.errorMessage || 'mã ' + s.errorCode));
    return saveJobs();
  }
  if (!meta && !l.roomOk) {
    const { bavail, bsize } = await fs.statfs(DL);
    if (j.size - j.got > bavail * bsize) {
      await rpc('forceRemove', gid).catch(() => {});
      fail(j, `Ổ đĩa trong máy không đủ chỗ: cần ${gb(j.size - j.got)}, còn ${gb(bavail * bsize)}.`);
      return saveJobs();
    }
    l.roomOk = true;
  }
  if (s.status === 'complete' && !meta) {
    const root = dirOf(j), files = [];
    for (const f of await rpc('getFiles', gid)) {
      const rel = path.relative(root, path.resolve(f.path));
      if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) throw new Error('Torrent có đường dẫn lạ, không tải lên.');
      files.push({ path: rel.split(path.sep).join('/'), size: +f.length });
    }
    Object.assign(j, { files, got: j.size, state: 'queued' });
    delete l.gid;
    await saveJobs();
    pump();
  }
}
const gb = n => (n / 1e9).toFixed(1).replace('.', ',') + ' GB';

async function loop() {
  for (const j of jobs.filter(j => j.state === 'downloading')) {
    try { await track(j); } catch (e) {
      if (e.aria && live(j).gid && /not found/i.test(e.message)) delete live(j).gid;
      else if (e.aria || !(e.cause || e.name === 'TimeoutError')) { fail(j, 'Tải lỗi: ' + e.message); saveJobs(); }
      // còn lại: aria2 chưa mở xong, vòng sau thử lại
    }
  }
  for (const j of jobs.filter(j => j.state === 'uploading')) {
    const l = live(j), sent = l.sent || 0;
    l.speed = 0.7 * (l.speed || 0) + 0.3 * Math.max(0, sent - (l.last ?? sent));
    l.last = sent;
  }
  setTimeout(loop, 1000);
}

/* ---------- tải lên Drive, lần lượt từng torrent ---------- */
let busy = false;
async function pump() {
  if (busy) return;
  busy = true;
  try {
    for (let j; drive.connected && (j = jobs.find(j => j.state === 'queued'));) await push(j);
  } finally { busy = false; }
}
async function push(j) {
  const l = live(j), ac = l.abort = new AbortController();
  j.state = 'uploading';
  Object.assign(l, { speed: 0, last: undefined, note: '' });
  const opt = { signal: ac.signal, tries: Infinity, note: t => { l.note = t; } };
  const folders = new Map([['', j.folder.id]]);
  try {
    let base = 0;
    for (const f of j.files) {
      l.sent = base;
      if (!f.done) {
        const parts = f.path.split('/').slice(0, -1);
        let key = '', parent = j.folder.id;
        for (const p of parts) {
          key += '/' + p;
          if (!folders.has(key)) folders.set(key, await drive.ensureFolder(parent, p, opt));
          parent = folders.get(key);
        }
        const full = path.join(dirOf(j), ...f.path.split('/'));
        if (!(await fs.lstat(full)).isFile()) throw new Error('Không đọc được file ' + f.path);
        l.file = f.path;
        await drive.upload(full, parent, { ...opt, progress: n => { l.sent = base + n; } });
        f.done = true;
        await saveJobs();
      }
      base += f.size;
    }
    Object.assign(j, { state: 'done', kept: !!config.keep });
    await saveJobs();
    await clean(j);
  } catch (e) {
    if (ac.signal.aborted) return;
    if (e instanceof NeedAuth) j.state = 'queued';
    else { console.error(j.name, e); fail(j, e.message); }
    await saveJobs();
  } finally { delete l.abort; }
}
const clean = async j => {
  if (!j.kept) await fs.rm(dirOf(j), { recursive: true, force: true, maxRetries: 5 });
  await fs.rm(path.join(DATA, j.id + '.torrent'), { force: true });
};

/* ---------- API ---------- */
class Bad extends Error {}
const view = j => {
  const l = live(j), size = j.size || 0, up = j.state === 'uploading';
  return {
    id: j.id, name: j.name, state: j.state, size, folder: j.folder, error: j.error, kept: j.kept ? dirOf(j) : '',
    done: up ? l.sent || 0 : j.got || 0, speed: ['downloading', 'uploading'].includes(j.state) ? l.speed || 0 : 0,
    peers: l.peers || 0, meta: l.meta ?? !size, checking: !!l.checking, note: l.note || '', file: up ? l.file : '',
  };
};
const actions = {
  async state() {
    const { bavail, bsize } = await fs.statfs(DL);
    return { hasClient: !!config.client_id, connected: drive.connected, email: config.email, folder: config.folder, keep: !!config.keep, free: bavail * bsize, jobs: jobs.map(view).reverse() };
  },
  async client({ id, secret }) {
    id = String(id || '').trim(); secret = String(secret || '').trim();
    if (!/^[\w-]+\.apps\.googleusercontent\.com$/.test(id)) throw new Bad('Client ID phải kết thúc bằng .apps.googleusercontent.com');
    if (!secret) throw new Bad('Thiếu Client secret.');
    Object.assign(config, { client_id: id, client_secret: secret });
    delete config.refresh_token;
    drive.access = null;
    await saveCfg();
  },
  async connect() {
    if (!config.client_id) throw new Bad('Chưa nhập Client ID.');
    return { url: drive.authUrl() };
  },
  async keep({ on }) {
    config.keep = !!on;
    await saveCfg();
  },
  async folder({ link }) {
    config.folder = await drive.checkFolder(link);
    await saveCfg();
    return config.folder;
  },
  async add({ magnet, torrent, name }) {
    const { folder } = config;
    if (!folder) throw new Bad('Chưa chọn folder Drive.');
    const j = { id: crypto.randomBytes(8).toString('hex'), folder, state: 'downloading', added: Date.now() };
    if (torrent) {
      const b = Buffer.from(String(torrent), 'base64');
      if (b[0] !== 0x64 || !b.includes('4:info')) throw new Bad('File này không phải .torrent.');
      await fs.writeFile(path.join(DATA, j.id + '.torrent'), b);
      j.name = String(name || 'Torrent').replace(/\.torrent$/i, '');
    } else {
      magnet = String(magnet || '').trim();
      if (!/^magnet:\?\S*xt=urn:btih:([a-f\d]{40}|[a-z2-7]{32})(&|$)/i.test(magnet)) throw new Bad('Link magnet không đúng (phải bắt đầu bằng magnet:?xt=urn:btih:…).');
      j.magnet = magnet;
      j.name = new URL(magnet).searchParams.get('dn') || 'Đang tìm tên torrent…';
    }
    jobs.push(j);
    await saveJobs();
  },
  async pause({ id }) {
    const j = need(id);
    if (j.state !== 'downloading') return;
    j.state = 'paused';
    await halt(j);
    await saveJobs();
  },
  async resume({ id }) {
    const j = need(id);
    if (!['paused', 'error'].includes(j.state)) return;
    if (live(j).gid) await rpc('unpause', live(j).gid).catch(() => { delete live(j).gid; });
    delete j.error;
    delete live(j).roomOk;
    j.state = j.files ? 'queued' : 'downloading';
    await saveJobs();
    pump();
  },
  async remove({ id }) {
    const j = need(id), l = live(j);
    jobs.splice(jobs.indexOf(j), 1);
    j.state = 'removed';
    l.abort?.abort();
    if (l.gid) {
      await halt(j);
      await new Promise(r => setTimeout(r, 500)); // đợi aria2 đóng file
    }
    await saveJobs();
    await clean(j);
  },
};
const need = id => { const j = jobs.find(j => j.id === id); if (!j) throw new Bad('Mục này không còn.'); return j; };

/* ---------- web ---------- */
async function body(req) {
  const parts = []; let n = 0;
  for await (const b of req) { if ((n += b.length) > 24e6) throw new Bad('File quá lớn.'); parts.push(b); }
  try { return JSON.parse(Buffer.concat(parts).toString() || '{}') || {}; } catch { throw new Bad('Dữ liệu gửi lên không đọc được.'); }
}
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const json = (code, v) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(v ?? {})); };
  try {
    // Chỉ nhận đúng địa chỉ này, để trang web lạ không trỏ tên miền của họ vào app được
    if (![`localhost:${PORT}`, `127.0.0.1:${PORT}`].includes(req.headers.host)) return json(403, { error: 'Yêu cầu bị từ chối.' });
    if (url.pathname === '/' && req.method === 'GET') {
      let msg = '';
      if (url.searchParams.has('state')) { // Google trả về sau khi đăng nhập; mã state dùng một lần
        try { await drive.finishAuth(url.searchParams); pump(); } catch (e) { msg = e.message; }
        res.writeHead(303, { location: '/' + (msg ? '#' + encodeURIComponent(msg) : '') });
        return res.end();
      }
      res.writeHead(200, {
        'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff',
        'content-security-policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'",
      });
      return res.end(await fs.readFile(path.join(import.meta.dirname, 'index.html')));
    }
    const name = url.pathname.match(/^\/api\/(\w+)$/)?.[1];
    if (!name) return json(404, { error: 'Không có trang này.' });
    // Header riêng này trang web khác không gửi kèm được, nên chặn được yêu cầu giả mạo
    if (req.method !== 'POST' || req.headers['x-app'] !== '1') return json(403, { error: 'Yêu cầu bị từ chối.' });
    if (!Object.hasOwn(actions, name)) return json(404, { error: 'Không có lệnh này.' });
    json(200, await actions[name](await body(req)));
  } catch (e) {
    if (!(e instanceof Bad)) console.error(e.message);
    if (!res.headersSent) json(400, { error: e.message });
  }
});

for (const j of jobs) if (j.state === 'uploading') j.state = 'queued';
for (const j of jobs) if (j.state === 'done') clean(j).catch(() => {});
const openBrowser = url => {
  const [cmd, ...args] = { android: ['termux-open-url', url], darwin: ['open', url], win32: ['cmd', '/c', 'start', '', url] }[process.platform] || ['xdg-open', url];
  spawn(cmd, args, { stdio: 'ignore' }).on('error', () => {});
};
// App đang chạy sẵn thì chỉ mở trình duyệt, không chạy bản thứ hai chung dữ liệu
if (await new Promise(r => { const s = net.connect(PORT, '127.0.0.1', () => { s.destroy(); r(true); }).on('error', () => r(false)); })) {
  console.log(`Cổng ${PORT} đang được dùng, có lẽ app đã chạy sẵn: http://localhost:${PORT}`);
  if (process.argv.includes('--open')) openBrowser(`http://localhost:${PORT}`);
  process.exit(process.argv.includes('--open') ? 0 : 1);
}
await startAria();
server.listen(PORT, '127.0.0.1', () => {
  const url = `http://localhost:${PORT}`;
  console.log(`App đang chạy ở ${url}. Tắt app: bấm Ctrl+C. Lần sau mở lại sẽ chạy tiếp phần dở.`);
  if (process.argv.includes('--open')) openBrowser(url);
});
loop();
pump();
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => {
  if (stopping) return;
  stopping = true;
  aria.once('exit', () => process.exit(0)); // aria2 ghi lại tiến độ trước khi thoát
  aria.kill('SIGTERM');
  setTimeout(() => process.exit(0), 8000);
});
