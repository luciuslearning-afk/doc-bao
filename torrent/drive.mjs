// Đăng nhập Google và tải file lên Drive (resumable upload, nối tiếp được khi rớt mạng, so md5 khi xong).
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const API = process.env.DRIVE_API || 'https://www.googleapis.com';
const TOKEN_URL = process.env.TOKEN_URL || 'https://oauth2.googleapis.com/token';
const RETRY_MS = Number(process.env.RETRY_MS || 2000);
const CHUNK = Number(process.env.CHUNK || 32 * 1024 * 1024); // Drive bắt buộc bội số của 256 KB
const FOLDER = 'application/vnd.google-apps.folder';

export class NeedAuth extends Error {}
class Transient extends Error {}
class SessionLost extends Error {}

const REASONS = {
  storageQuotaExceeded: 'Google Drive đã hết dung lượng.',
  teamDriveFileLimitExceeded: 'Bộ nhớ dùng chung đã đầy số file cho phép.',
  insufficientFilePermissions: 'Tài khoản này không có quyền ghi vào folder đã chọn.',
  accessNotConfigured: 'Project Google Cloud chưa bật Google Drive API.',
  notFound: 'Không thấy folder trên Drive (đã xoá, hoặc tài khoản này không mở được).',
};

export const folderId = s => {
  s = String(s || '').trim();
  const m = s.match(/\/folders\/([\w-]+)/) || s.match(/[?&]id=([\w-]+)/) || s.match(/^([\w-]{10,}|root)$/);
  return m?.[1] || null;
};

const q = s => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;

export class Drive {
  constructor(config, save, redirect) {
    Object.assign(this, { config, save, redirect, access: null, expires: 0, pending: null });
  }
  get connected() { return !!this.config.refresh_token; }

  authUrl() {
    const verifier = crypto.randomBytes(32).toString('base64url');
    this.pending = { state: crypto.randomBytes(16).toString('hex'), verifier };
    return 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({
      client_id: this.config.client_id, redirect_uri: this.redirect, response_type: 'code',
      scope: 'https://www.googleapis.com/auth/drive', access_type: 'offline', prompt: 'consent',
      state: this.pending.state, code_challenge_method: 'S256',
      code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'),
    });
  }

  async finishAuth(params) {
    if (!this.pending || params.get('state') !== this.pending.state) throw new Error('Phiên đăng nhập đã cũ, bấm Kết nối Google Drive lại.');
    if (params.get('error')) throw new Error('Google từ chối đăng nhập: ' + params.get('error'));
    const { verifier } = this.pending;
    const t = await this.token({ grant_type: 'authorization_code', code: params.get('code') || '', redirect_uri: this.redirect, code_verifier: verifier });
    if (!t.refresh_token) throw new Error('Google không trả refresh token, thử kết nối lại.');
    if (t.scope && !t.scope.split(' ').includes('https://www.googleapis.com/auth/drive')) throw new Error('Bạn chưa tick quyền truy cập Google Drive ở màn hình Google.');
    this.pending = null;
    this.config.refresh_token = t.refresh_token;
    const about = await this.api('GET', '/drive/v3/about?fields=user(emailAddress)').catch(() => null);
    this.config.email = about?.user?.emailAddress || '';
    await this.save();
  }

  async token(body) {
    let r;
    try {
      r = await fetch(TOKEN_URL, {
        method: 'POST', signal: AbortSignal.timeout(30000),
        body: new URLSearchParams({ client_id: this.config.client_id, client_secret: this.config.client_secret, ...body }),
      });
    } catch { throw new Transient('Không nối được tới Google'); }
    if (r.status >= 500 || r.status === 429) throw new Transient('Google đang bận');
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      if (j.error === 'invalid_grant' && body.grant_type === 'refresh_token') {
        delete this.config.refresh_token;
        await this.save();
        throw new NeedAuth('Google đã huỷ phiên đăng nhập, cần kết nối lại.');
      }
      throw new Error('Google báo lỗi: ' + (j.error_description || j.error || r.status));
    }
    this.access = j.access_token;
    this.expires = Date.now() + (j.expires_in - 120) * 1000;
    return j;
  }

  // Một lượt gọi. Lỗi tạm thời ném Transient để nơi gọi tự thử lại.
  async raw(method, url, { headers = {}, body, signal, timeout = 60000 } = {}) {
    if (!this.connected) throw new NeedAuth('Chưa kết nối Google Drive.');
    if (!this.access || Date.now() > this.expires) await this.token({ grant_type: 'refresh_token', refresh_token: this.config.refresh_token });
    const limit = AbortSignal.timeout(timeout);
    let r;
    try {
      r = await fetch(url.startsWith('http') ? url : API + url, {
        method, body, redirect: 'manual', headers: { authorization: 'Bearer ' + this.access, ...headers },
        signal: signal ? AbortSignal.any([signal, limit]) : limit,
      });
    } catch (e) {
      signal?.throwIfAborted();
      throw new Transient('Mất kết nối tới Google Drive');
    }
    if (r.ok || r.status === 308) return r;
    const text = await r.text().catch(() => '');
    let err = {};
    try { err = JSON.parse(text).error || {}; } catch {}
    const reason = err.errors?.[0]?.reason || '';
    if (r.status === 401) { this.access = null; throw new Transient('Phiên Google hết hạn'); }
    if (r.status >= 500 || r.status === 429 || r.status === 408 || /rateLimit|uploadLimit|dailyLimit/i.test(reason)) {
      throw new Transient(r.status >= 500 ? 'Google Drive đang lỗi' : 'Google Drive đang giới hạn (tối đa 750 GB mỗi ngày)');
    }
    throw Object.assign(new Error(REASONS[reason] || `Drive báo lỗi ${r.status}: ${err.message || 'không rõ'}`), { status: r.status });
  }

  // Thử lại lỗi tạm thời: giãn dần tới 5 phút một lần. tries = Infinity khi đang tải lên nền.
  async retry(fn, { signal, note, tries = 3 } = {}) {
    for (let n = 1; ; n++) {
      try { const v = await fn(); note?.(''); return v; } catch (e) {
        if (!(e instanceof Transient) || n >= tries) throw e;
        const wait = Math.min(RETRY_MS * 2 ** (n - 1), 300000);
        note?.(`${e.message}, thử lại sau ${Math.round(wait / 1000)} giây`);
        await sleep(wait, null, { signal });
      }
    }
  }

  api(method, url, body, opt = {}) {
    return this.retry(async () => {
      const r = await this.raw(method, url, { signal: opt.signal, body: body && JSON.stringify(body), headers: body ? { 'content-type': 'application/json' } : {} });
      return r.status === 204 ? null : r.json();
    }, opt);
  }

  async checkFolder(link) {
    const id = folderId(link);
    if (!id) throw new Error('Link folder không đúng. Dán link dạng https://drive.google.com/drive/folders/…');
    const f = await this.api('GET', `/drive/v3/files/${id}?supportsAllDrives=true&fields=id,name,mimeType,trashed,capabilities(canAddChildren)`);
    if (f.mimeType !== FOLDER) throw new Error('Link này là file, không phải folder.');
    if (f.trashed) throw new Error('Folder này đang nằm trong thùng rác.');
    if (!f.capabilities?.canAddChildren) throw new Error(REASONS.insufficientFilePermissions);
    return { id: f.id, name: f.name };
  }

  async find(parent, name, extra, opt) {
    const query = `${q(parent)} in parents and name = ${q(name)} and trashed = false and mimeType ${extra} ${q(FOLDER)}`;
    const r = await this.api('GET', '/drive/v3/files?' + new URLSearchParams({
      q: query, fields: 'files(id,name,size,md5Checksum)', pageSize: '100', supportsAllDrives: 'true', includeItemsFromAllDrives: 'true',
    }), null, opt);
    return r.files.filter(f => f.name === name); // Drive so tên không phân biệt hoa thường
  }

  async ensureFolder(parent, name, opt) {
    const [f] = await this.find(parent, name, '=', opt);
    return f?.id || (await this.api('POST', '/drive/v3/files?supportsAllDrives=true&fields=id', { name, mimeType: FOLDER, parents: [parent] }, opt)).id;
  }

  // Tải một file lên parent. Đã có sẵn bản giống hệt (cùng md5) thì bỏ qua.
  async upload(file, parent, opt = {}) {
    const name = path.basename(file), { size } = await fs.stat(file);
    const o = { tries: Infinity, ...opt };
    const same = (await this.find(parent, name, '!=', o)).filter(f => Number(f.size) === size && f.md5Checksum);
    if (same.length) {
      const md5 = await md5File(file, opt.signal);
      const hit = same.find(f => f.md5Checksum === md5);
      if (hit) { opt.progress?.(size); return hit.id; }
    }
    const meta = { name, parents: [parent] };
    if (!size) return (await this.api('POST', '/drive/v3/files?supportsAllDrives=true&fields=id', { ...meta, mimeType: 'application/octet-stream' }, o)).id;
    for (let bad = 0; ;) {
      try {
        const { done, md5 } = await this.send(file, size, meta, o);
        if (!done.md5Checksum || done.md5Checksum === md5) return done.id;
        await this.api('DELETE', `/drive/v3/files/${done.id}?supportsAllDrives=true`, null, o);
        if (++bad >= 3) throw new Error(`File ${name} lên Drive bị sai lệch 3 lần, đã dừng.`);
      } catch (e) {
        if (!(e instanceof SessionLost)) throw e;
        await sleep(RETRY_MS, null, { signal: opt.signal });
      }
      opt.progress?.(0);
    }
  }

  async send(file, size, meta, o) {
    const start = await this.retry(() => this.raw('POST', '/upload/drive/v3/files?uploadType=resumable&supportsAllDrives=true&fields=id,md5Checksum', {
      signal: o.signal, body: JSON.stringify(meta),
      headers: { 'content-type': 'application/json; charset=UTF-8', 'x-upload-content-length': String(size), 'x-upload-content-type': 'application/octet-stream' },
    }), o);
    const url = start.headers.get('location');
    const hash = crypto.createHash('md5'), fh = await fs.open(file);
    try {
      let at = 0, buf = null, unsure = false;
      const read = async () => {
        const b = Buffer.allocUnsafe(Math.min(CHUNK, size - at));
        for (let n = 0; n < b.length;) {
          const { bytesRead } = await fh.read(b, n, b.length - n, at + n);
          if (!bytesRead) throw new Error('File trong máy bị thay đổi khi đang tải lên.');
          n += bytesRead;
        }
        return b;
      };
      for (;;) {
        buf ||= await read();
        const r = await this.retry(async () => {
          const ask = unsure; // sau khi rớt mạng, hỏi Drive đã nhận tới đâu rồi mới gửi tiếp
          unsure = true;
          try {
            return await this.raw('PUT', url, {
              signal: o.signal, timeout: 1800000, body: ask ? undefined : buf,
              headers: { 'content-range': ask ? `bytes */${size}` : `bytes ${at}-${at + buf.length - 1}/${size}` },
            });
          } catch (e) {
            if (e.status === 404 || e.status === 410) throw new SessionLost();
            throw e;
          }
        }, o);
        unsure = false;
        if (r.status !== 308) {
          hash.update(buf);
          o.progress?.(size);
          return { done: await r.json(), md5: hash.digest('hex') };
        }
        await r.body?.cancel();
        const got = r.headers.get('range')?.match(/-(\d+)$/), next = got ? Number(got[1]) + 1 : 0;
        if (next < at || next > at + buf.length) throw new SessionLost();
        hash.update(buf.subarray(0, next - at));
        buf = next === at + buf.length ? null : next > at ? buf.subarray(next - at) : buf;
        at = next;
        if (at >= size) throw new SessionLost();
        o.progress?.(at);
      }
    } finally { await fh.close(); }
  }
}

async function md5File(file, signal) {
  const h = crypto.createHash('md5'), fh = await fs.open(file);
  try { for await (const b of fh.createReadStream({ highWaterMark: 1 << 20, signal })) h.update(b); } finally { await fh.close().catch(() => {}); }
  return h.digest('hex');
}
