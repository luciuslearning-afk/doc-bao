/* Giải nén RAR, 7z… bằng 7-Zip (gói npm 7z-wasm 1.2.0), chạy ở luồng riêng để màn hình không đứng. Nhận một Blob, trả các ảnh bên trong. */
importScripts('7zz.umd.js');
const KEEP = ['jpg', 'jpeg', 'png', 'webp', 'gif', 'avif', 'bmp', 'tar'];
onmessage = async e => {
  const log = [];
  try {
    const z = await SevenZip({ print: s => log.push(s), printErr: s => log.push(s), stdin: () => null });
    z.FS.mkdir('/in'); z.FS.mkdir('/out');
    z.FS.mount(z.WORKERFS, { blobs: [{ name: 'a', data: e.data }] }, '/in');   // đọc dần từ Blob, không chép cả file vào bộ nhớ
    const m = new Uint8Array(await e.data.slice(0, 2).arrayBuffer()), oneFile = (m[0] === 0x42 && m[1] === 0x5a) || (m[0] === 0xfd && m[1] === 0x37);   // bz2, xz: bên trong là một file tar không tên
    try { z.callMain(['x', '/in/a', '-o/out', '-y', '-p', '-ssc-', ...(oneFile ? [] : KEEP.map(x => '-ir!*.' + x))]); } catch (x) { log.push(String(x?.message || x)); }
    let n = 0;
    const walk = d => {
      for (const f of z.FS.readdir(d)) {
        if (f === '.' || f === '..') continue;
        const p = d + '/' + f, st = z.FS.stat(p);
        if (z.FS.isDir(st.mode)) { walk(p); continue; }
        if (st.size) { const u = z.FS.readFile(p); postMessage({ name: p.slice(5), buf: u.buffer }, [u.buffer]); n++; }
        z.FS.unlink(p);
      }
    };
    walk('/out');
    postMessage({ done: n, pass: !n && /password|encrypted/i.test(log.join('\n')) });
  } catch (x) { postMessage({ done: 0, error: String(x?.message || x) }); }
};
