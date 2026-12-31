// A fake OBS and a fake platform, written independently of the C# RTMP code.
'use strict';
const net = require('net'), fs = require('fs'), path = require('path');

// Written before any command runs: a profile on the default port could otherwise reach the user's own running app.
function profile(home, rtmpPort, httpPort, dests = ['twitch', 'tiktok', 'kick']) {
  fs.mkdirSync(home, { recursive: true });
  fs.writeFileSync(path.join(home, 'config.json'), JSON.stringify({ rtmpPort, httpPort, destinations: dests.map(id => ({ id, platform: id, url: '', enabled: id === 'twitch' })) }));
}

// ---- AMF0 / chunks ----
const str = s => { const b = Buffer.from(s), h = Buffer.alloc(3); h[0] = 2; h.writeUInt16BE(b.length, 1); return Buffer.concat([h, b]); };
const num = n => { const b = Buffer.alloc(9); b.writeDoubleBE(n, 1); return b; };
const NUL = Buffer.from([5]);
const obj = o => Buffer.concat([Buffer.from([3]), ...Object.entries(o).flatMap(([k, v]) => [str(k).subarray(1), typeof v === 'number' ? num(v) : str(v)]), Buffer.from([0, 0, 9])]);
function chunk(csid, type, ts, sid, body, size) {
  const ext = ts >= 0xffffff, h = Buffer.alloc(12 + (ext ? 4 : 0));
  h[0] = csid; h.writeUIntBE(ext ? 0xffffff : ts, 1, 3); h.writeUIntBE(body.length, 4, 3); h[7] = type; h.writeUInt32LE(sid, 8); if (ext) h.writeUInt32BE(ts, 12);
  const out = [h, body.subarray(0, size)];
  for (let i = size; i < body.length; i += size) { out.push(Buffer.from([0xc0 | csid])); if (ext) out.push(h.subarray(12, 16)); out.push(body.subarray(i, i + size)); }
  return Buffer.concat(out);
}
class Reader { // incremental chunk parser
  constructor(on) { this.on = on; this.b = Buffer.alloc(0); this.size = 128; this.st = {}; }
  push(d) {
    this.b = Buffer.concat([this.b, d]);
    for (;;) {
      const b = this.b; if (b.length < 1) return;
      const fmt = b[0] >> 6, id = b[0] & 63; let p = 1; const s = this.st[id] || (this.st[id] = { parts: [], got: 0, ts: 0 });
      const hl = [11, 7, 3, 0][fmt]; if (b.length < p + hl) return;
      let len = s.len, type = s.type, t = 0, ext = s.ext;
      if (fmt < 3) { t = b.readUIntBE(p, 3); ext = t === 0xffffff; } if (fmt < 2) { len = b.readUIntBE(p + 3, 3); type = b[p + 6]; } p += hl;
      if (ext) { if (b.length < p + 4) return; if (fmt < 3) t = b.readUInt32BE(p); p += 4; }
      const n = Math.min(this.size, len - s.got); if (b.length < p + n) return;
      if (fmt === 0) s.ts = t; else if (fmt < 3) s.ts += t;
      Object.assign(s, { len, type, ext }); s.parts.push(b.subarray(p, p + n)); s.got += n; this.b = b.subarray(p + n);
      if (s.got === len) { const m = Buffer.concat(s.parts); s.parts = []; s.got = 0; if (type === 1) this.size = m.readUInt32BE(0); else this.on(type, s.ts, m); }
    }
  }
}
const cmdName = m => m.subarray(3, 3 + m.readUInt16BE(1)).toString();

// ---- fake platform ----
function platform(port, { reject } = {}) {
  const p = { frames: [], audio: [], vod: [], vodHeaders: 0, connects: 0, keys: [], socks: new Set(), ended: 0, headers: [], reject };
  p.srv = net.createServer(sock => {
    p.connects++; p.socks.add(sock); sock.on('error', () => {}); sock.on('close', () => p.socks.delete(sock));
    let stage = 0, buf = Buffer.alloc(0); const send = (t, sid, b) => sock.write(chunk(3, t, 0, sid, b, 128));
    const rd = new Reader((type, ts, m) => {
      if (type === 20) {
        const c = cmdName(m), tx = m.readDoubleBE(4 + c.length);
        if (c === 'connect') send(20, 0, Buffer.concat([str('_result'), num(tx), obj({ a: 1 }), obj({ code: 'NetConnection.Connect.Success' })]));
        if (c === 'createStream') send(20, 0, Buffer.concat([str('_result'), num(tx), NUL, num(1)]));
        if (c === 'publish') {
          const o = 4 + c.length + 8 + 1 + 1; p.keys.push(m.subarray(o + 2, o + 2 + m.readUInt16BE(o)).toString());
          send(20, 1, Buffer.concat([str('onStatus'), num(0), NUL, obj(p.reject ? { level: 'error', code: 'NetStream.Publish.BadName', description: 'bad key' } : { level: 'status', code: 'NetStream.Publish.Start' })]));
          // Ask for a pong; VantixDelay must keep the stream running through it.
          sock.write(chunk(2, 4, 0, 0, Buffer.from([0, 6, 0, 0, 0, 9]), 128));
        }
        if (c === 'deleteStream') p.ended++;
      } else if (type === 4 && m.readUInt16BE(0) === 7) p.pong = m.readUInt32BE(2);
      else if (type === 8 && m[0] === 0x95) { if (m[1] === 0) p.vodHeaders++; else p.vod.push({ ts, n: m.readUInt32BE(7) }); }
      else if (type === 9 && m[1] === 1) p.frames.push({ at: Date.now(), ts, key: m[0] >> 4 === 1, n: m.readUInt32BE(5), shown: ts + m.readUIntBE(2, 3), len: m.length, ok: m[m.length - 1] === (m.readUInt32BE(5) & 255) });
      else if (type === 9 || type === 18 || (type === 8 && m[1] === 0)) p.headers.push(type);
      else if (type === 8) { p.lastAudio = ts; p.audio.push({ at: Date.now(), ts, n: m.readUInt32BE(2) }); }
    });
    sock.on('data', d => {
      if (stage === 2) return rd.push(d);
      buf = Buffer.concat([buf, d]);
      if (stage === 0 && buf.length >= 1537) { sock.write(Buffer.concat([Buffer.from([3]), Buffer.alloc(1536, 1), buf.subarray(1, 1537)])); buf = buf.subarray(1537); stage = 1; }
      if (stage === 1 && buf.length >= 1536) { stage = 2; rd.push(buf.subarray(1536)); }
    });
  }).listen(port, '127.0.0.1');
  return p;
}

// ---- fake OBS: 30 fps, 1 s keyframes ----
async function obs({ port, key = 'obs-key', fps = 30, gop = 30, kbps = 800, t0 = 0, jitter = 0, aac = false, bframes = false, vod = false } = {}) {
  const s = net.connect(port, '127.0.0.1'); s.on('error', () => {}); let stage = 0, buf = Buffer.alloc(0), wait = {}; const o = { sent: {}, n: 0, stall: 0 };
  const rd = new Reader((t, ts, m) => { if (t === 20) { const c = cmdName(m); if (wait[c]) wait[c](m); } });
  const until = c => new Promise(r => { wait[c] = r; });
  const hs = new Promise(r => { s.on('data', d => { if (stage) return rd.push(d); buf = Buffer.concat([buf, d]); if (buf.length >= 3073) { stage = 1; s.write(buf.subarray(1, 1537)); r(); rd.push(buf.subarray(3073)); } }); });
  s.write(Buffer.concat([Buffer.from([3]), Buffer.alloc(1536, 7)])); await hs;
  s.write(chunk(2, 1, 0, 0, Buffer.from([0, 0, 16, 0]), 128)); const w = (id, t, ts, sid, b) => s.write(chunk(id, t, ts, sid, b, 4096));
  let r = until('_result'); w(3, 20, 0, 0, Buffer.concat([str('connect'), num(1), obj({ app: 'live', tcUrl: 'rtmp://127.0.0.1/live' })])); await r;
  r = until('_result'); w(3, 20, 0, 0, Buffer.concat([str('createStream'), num(4), NUL])); await r;
  r = until('onStatus'); w(8, 20, 0, 1, Buffer.concat([str('publish'), num(5), NUL, str(key), str('live')])); const reply = await r;
  o.rejected = reply.includes('BadName'); if (o.rejected) { s.destroy(); return o; }
  w(4, 18, 0, 1, Buffer.concat([str('@setDataFrame'), str('onMetaData'), obj({ width: 1920 })]));
  w(4, 8, t0, 1, Buffer.from([0xaf, 0, 0x12, 0x10])); w(4, 9, t0, 1, Buffer.from([0x17, 0, 0, 0, 0, 1]));
  if (vod) w(4, 8, t0, 1, Buffer.from('\x95\x00mp4a\x01\x12\x10', 'latin1')); // the Twitch VOD track, as OBS 30.2 and later send it
  const size = Math.round(kbps * 125 / fps), start = Date.now();
  // aac: 1024-sample packets at 48 kHz on their own clock, as OBS sends them. jitter: hold data back for up to this many ms.
  let an = 0, hold = 0; const audio = (n, ts) => { const b = Buffer.alloc(210); b[0] = 0xaf; b[1] = 1; b.writeUInt32BE(n, 2); w(4, 8, ts, 1, b); if (vod) { const v = Buffer.alloc(120); v.write("\x95\x01mp4a\x01", "latin1"); v.writeUInt32BE(n, 7); w(4, 8, ts, 1, v); } };
  // bframes: sent as I P B B P B B, so each P goes out before the two frames shown ahead of it. The GOP is closed.
  const show = i => i === 0 || i > gop - 1 - (gop - 1) % 3 ? 1 : i % 3 === 1 ? 3 : 0;
  let tick = start; const timer = setInterval(() => {
    o.stall = Math.max(o.stall, Date.now() - tick); tick = Date.now(); // longest pause of this fake OBS itself
    if (jitter) { if (Date.now() < hold) return; if (Math.random() < 0.3) hold = Date.now() + Math.random() * jitter; }
    while (o.n * 1000 / fps <= Date.now() - start) {
      const n = o.n++, key = n % gop === 0, b = Buffer.alloc(key ? size * 4 : size, 5); b[0] = key ? 0x17 : 0x27; b[1] = 1; b.writeUIntBE(bframes ? Math.round(show(n % gop) * 1000 / fps) : 0, 2, 3); b.writeUInt32BE(n, 5); b[b.length - 1] = n & 255;
      const ts = t0 + Math.round(n * 1000 / fps); if (aac) while (an * 1024 / 48 <= n * 1000 / fps) { audio(an, t0 + Math.round(an * 1024 / 48)); an++; }
      w(4, 9, ts, 1, b); if (!aac) audio(n, ts); o.sent[n] = Date.now();
    }
  }, 5);
  o.stop = () => { clearInterval(timer); w(3, 20, 0, 0, Buffer.concat([str('deleteStream'), num(6), NUL, num(1)])); s.end(); };
  return o;
}
module.exports = { obs, platform, profile };
