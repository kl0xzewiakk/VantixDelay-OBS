'use strict';
const fs = require('fs'), path = require('path'), http = require('http'), net = require('net'), crypto = require('crypto');
const { P, A, B, HTTP, custom, own, dir, until, sleep, desk, DOCK, shot, state, post, ask, open, close, log, service, fresh, test, assert } = require.main.exports;
const TABS = [['overlay', 200], ['help', 930], ['settings', 860]];
const ADD = { x: 190, y: 895 };
const active = async () => (await ask('GetStreamStatus')).outputActive;
const offline = () => until('offline', async () => !await active() && (await state()).state === 'offline');
const live = () => until('live', async () => (await state()).state === 'live');
const unchanged = (s = custom) => { assert.equal(service().settings.server, s.settings.server); assert.equal(service().settings.key, s.settings.key); };
const twitch = { type: 'rtmp_common', settings: { service: 'Twitch', server: custom.settings.server, key: 'live_twitch', bwtest: false } };

test('The first start shows the panel and takes over the settings of the app', async () => {
  await open(custom);
  assert(/\[VantixDelay\] version .* loaded/.test(log()), 'not in the log');
  const s = await state(); assert.equal(s.app, 'VantixDelay OBS');
  assert.deepEqual(s.destinations.map(d => d.id), ['obs', 'extra', 'twitch'], 'the platforms of the app were not taken over');
  assert(!JSON.stringify(s).includes('live_secret'), 'the key is in the state');
  assert((await desk({ do: 'list' })).some(w => w[0] === DOCK && w[2]), 'the panel is hidden');
  await shot('0-obs', 'OBS '); await shot('1-offline');
});
test('Typing in the panel, the settings, and the overlay in a scene', async () => {
  const [w, h] = await desk({ do: 'size', win: DOCK }), PANEL = 'VantixDelayPanel', iw = Math.min(w - 28, 440), y = Math.max(0, Math.min(60, (h - 428) / 3)) + 234;
  await desk({ do: 'click', win: DOCK, x: 14 + (iw - iw * 0.36 - 8) / 2, y }); await sleep(300);
  for (const key of [0x32, 0x35, 13]) await desk({ do: 'key', win: 'Edit', key });
  await until('25 s', async () => (await state()).lastDelay === 25); await shot('1b-typed');
  await desk({ do: 'click', win: DOCK, x: w - 40, y: h - 18 }); await until('settings', () => desk({ do: 'size', win: PANEL })); await sleep(500);
  await shot('7-multi', PANEL);
  for (const [n, x] of TABS) { await desk({ do: 'click', win: PANEL, x, y: 25 }); await sleep(400); await shot('7-' + n, PANEL); }
  // A taller window shows the whole page, with the button that adds the overlay.
  await desk({ do: 'click', win: PANEL, x: 200, y: 25 }); await desk({ do: 'move', win: PANEL, w: 960, h: 1300 }); await sleep(500); await shot('7-overlay-all', PANEL);
  await desk({ do: 'click', win: PANEL, ...ADD }); const scene = (await ask('GetSceneList')).currentProgramSceneName;
  const item = await until('overlay in the scene', async () => (await ask('GetSceneItemList', { sceneName: scene })).sceneItems.find(i => i.sourceName === 'VantixDelay Overlay' && i.sceneItemTransform.sourceWidth));
  assert.equal(item.inputKind, 'browser_source'); assert(item.sceneItemEnabled); assert.equal(item.sceneItemTransform.sourceWidth, 1280);
  await desk({ do: 'click', win: PANEL, ...ADD }); await sleep(300); assert.equal((await ask('GetSceneItemList', { sceneName: scene })).sceneItems.length, 1, 'added twice');
  await sleep(1500); await shot('8-scene', 'OBS '); await desk({ do: 'close', win: PANEL }); await until('settings closed', async () => !await desk({ do: 'size', win: PANEL }));
  await post('/api/config', '{"op":"set","lastDelay":3}'); await post('/api/delay', '{"seconds":3}'); await post('/api/delay', '{"seconds":0}');
});
test('A stream goes through the plugin with the real key', async () => {
  await ask('StartStream'); await until('platform', () => A.keys.length); await live();
  assert.deepEqual(A.keys, ['live_secret']); unchanged();
  const g = await ask('GetStreamServiceSettings'); assert.equal(g.streamServiceSettings.server, custom.settings.server, 'OBS did not get its own service back');
  await sleep(1500); await shot('2-live'); assert((await state()).bytesOut > 1000);
});
test('Delay, ARM, GO and back to live', async () => {
  await post('/api/delay', '{"seconds":4}'); await until('delayed', async () => { const s = await state(); return s.state === 'delayed' && s.current >= 3; }, 20000);
  await shot('3-delayed');
  await post('/api/arm', '{"seconds":7}'); assert.equal((await state()).armedDelay, 7); await shot('4-armed');
  await post('/api/go'); await until('longer', async () => (await state()).current >= 6, 20000);
  await post('/api/live'); await live();
  assert.equal(A.connects, 1, 'the platform connection was dropped');
});
test('A second platform at the same time', async () => {
  const edit = x => post('/api/config', JSON.stringify({ op: 'edit', ...x }));
  fresh(B); assert.equal(await edit({ id: 'obs', enabled: false }), 400); assert.equal(await edit({ id: 'extra', key: 'second', enabled: true }), 200);
  await until('second platform', () => B.keys.length); assert.deepEqual(B.keys, ['second']); assert.equal(A.connects, 1);
});
test('After a lost connection OBS comes back through the plugin', async () => {
  fresh(A); for (const s of A.socks) s.destroy();
  await until('platform again', () => A.keys.length); assert.deepEqual(A.keys, ['live_secret']);
});
test('Stop and start again', async () => {
  await ask('StopStream'); await offline(); await until('ended', () => A.ended >= 1);
  fresh(A); await ask('StartStream'); await until('second stream', () => A.keys.length); assert.deepEqual(A.keys, ['live_secret']); await live(); unchanged();
  await ask('StopStream'); await offline();
});
test('OBS closes while it is live, and nothing is left changed', async () => {
  fresh(A); await ask('StartStream'); await live();
  assert.equal(await close(), 0, 'OBS crashed'); unchanged();
  assert(/memory leaks: [01]\b/.test(log()), log().slice(-300));
  await open(custom, { keep: true }); assert((await desk({ do: 'list' })).some(w => w[0] === DOCK && w[2]), 'the panel did not stay'); assert.equal(await close(), 0);
});
test('Advanced output, a listed service, and a new version', async () => {
  const zip = zipOf('vantixdelay-obs/bin/64bit/vantixdelay-obs.dll', next()); let got = 0;
  const gh = http.createServer((q, r) => { if (q.url === '/z') { got++; return r.end(zip); } r.end(JSON.stringify({ tag_name: 'v99.0.0', assets: [{ name: 'VantixDelay-OBS-99.0.0-win64.zip', digest: 'sha256:' + crypto.createHash('sha256').update(zip).digest('hex'), browser_download_url: 'http://127.0.0.1:19630/z' }] })); }).listen(19630, '127.0.0.1');
  fresh(A); await open(twitch, { mode: 'Advanced' });
  const d = (await state()).destinations[0]; assert.equal(d.platform, 'twitch'); assert.equal(d.name, 'Twitch');
  await ask('StartStream'); await until('platform', () => A.keys.length); await live();
  assert.deepEqual(A.keys, ['live_twitch']); unchanged(twitch);
  await sleep(6000); assert.equal(got, 0, 'it updated during a stream');
  await ask('StopStream'); await offline();
  await until('update', () => fs.existsSync(dll + '.old') && fs.readFileSync(dll).equals(next()), 30000);
  await shot('5-updated'); assert.equal(await close(), 0); gh.close();
  fs.copyFileSync(path.join(__dirname, '..', 'dist', 'vantixdelay-obs', 'bin', '64bit', 'vantixdelay-obs.dll'), dll);
});
test('Streams it cannot delay still work, and it says why', async () => {
  const app = net.createServer(s => s.on('error', () => {})).listen(19620, '127.0.0.1'); // something that looks like the running app
  await open({ type: 'rtmp_custom', settings: { server: 'rtmp://127.0.0.1:19620/live', key: 'vantixdelay-local-key' } });
  await ask('StartStream'); await until('notice', async () => /VantixDelay app/.test((await state()).error)); unchanged({ settings: { server: 'rtmp://127.0.0.1:19620/live', key: 'vantixdelay-local-key' } });
  await shot('6-app'); assert.equal((await state()).streaming, false);
  await ask('StopStream').catch(() => {}); app.close(); await until('stopped', async () => !await active());
  // The app is closed: its platforms get the stream.
  fresh(B); await ask('StartStream'); await until('platform of the app', () => B.keys.length); await live(); await ask('StopStream'); await offline();
  assert.equal(await close(), 0);
  await open({ type: 'rtmp_custom', settings: { server: 'srt://127.0.0.1:19640', key: '' } });
  assert(/another RTMP service/.test((await state()).error)); assert.equal(await close(), 0);
});

// ---- the next version: the same file with another version number in it ----
const dll = path.join(dir, 'obs-plugins', '64bit', 'vantixdelay-obs.dll');
let made;
function next() {
  if (made) return made;
  made = fs.readFileSync(path.join(__dirname, '..', 'dist', 'vantixdelay-obs', 'bin', '64bit', 'vantixdelay-obs.dll'));
  const at = made.indexOf(Buffer.from([0xbd, 0x04, 0xef, 0xfe])); assert(at > 0, 'no version in the file');
  for (const o of [8, 16]) { made.writeUInt32LE(99 << 16, at + o); made.writeUInt32LE(0, at + o + 4); }
  return made;
}
function zipOf(name, data) { // stored, one file
  const crc = require('zlib').crc32(data), h = Buffer.alloc(26), n = Buffer.from(name);
  h.writeUInt16LE(20, 0); h.writeUInt32LE(crc, 10); h.writeUInt32LE(data.length, 14); h.writeUInt32LE(data.length, 18); h.writeUInt16LE(n.length, 22);
  const local = Buffer.concat([Buffer.from('PK\x03\x04'), h, n, data]), c = Buffer.concat([Buffer.from('PK\x01\x02\x14\x00', 'latin1'), h, Buffer.alloc(14), n]);
  const e = Buffer.alloc(18); e.writeUInt16LE(1, 4); e.writeUInt16LE(1, 6); e.writeUInt32LE(c.length, 8); e.writeUInt32LE(local.length, 12);
  return Buffer.concat([local, c, Buffer.from('PK\x05\x06'), e]);
}
