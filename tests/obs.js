// Runs the plugin in a real OBS and streams to a fake platform on this PC. It needs a copy of the OBS folder:
//   node tests/obs.js <folder with the copy> [folder for pictures]
// That copy is started in portable mode, on a desktop of its own, so your own OBS and its settings are never touched.
'use strict';
const fs = require('fs'), path = require('path'), assert = require('assert'), http = require('http');
const { spawn } = require('child_process');
const { platform } = require('./fakes');
const dir = path.resolve(process.argv[2] || '../obs-test'), pics = process.argv[3], WS = 4477, HTTP = 7789, sleep = ms => new Promise(r => setTimeout(r, ms));
const conf = path.join(dir, 'config', 'obs-studio'), prof = path.join(conf, 'basic', 'profiles', 'Test'), own = path.join(conf, 'plugin_config', 'vantixdelay-obs');
const put = (f, s) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof s === 'string' ? s : JSON.stringify(s)); };
async function until(what, f, ms = 15000) { for (const end = Date.now() + ms; ;) { let v; try { v = await f(); } catch {} if (v) return v; if (Date.now() > end) throw new Error('timed out: ' + what); await sleep(100); } }

const app = path.join(dir, 'config', 'app'); // stands in for the settings of the app
process.env.VANTIXDELAY_HOME = app; process.env.VANTIXDELAY_UPDATE_URL = 'http://127.0.0.1:19630/latest';
const py = spawn('python', [path.join(__dirname, 'desk.py')], { stdio: ['pipe', 'pipe', 'inherit'] }), waiting = []; let rest = '';
py.stdout.on('data', d => { rest += d; for (let i; (i = rest.indexOf('\n')) >= 0; rest = rest.slice(i + 1)) waiting.shift()(JSON.parse(rest.slice(0, i))); });
const desk = c => new Promise(r => { waiting.push(r); py.stdin.write(JSON.stringify(c) + '\n'); });
const DOCK = 'VantixDelayDock', shot = async (n, win = DOCK) => { if (pics) await desk({ do: 'shot', win, file: path.join(path.resolve(pics), n + '.png') }); };

const get = p => new Promise((r, j) => http.get({ host: '127.0.0.1', port: HTTP, path: p }, x => { let s = ''; x.on('data', d => s += d); x.on('end', () => r(s)); }).on('error', j));
const state = async () => JSON.parse(await get('/api/status'));
const post = (p, b = '') => new Promise((r, j) => { const q = http.request({ host: '127.0.0.1', port: HTTP, path: p, method: 'POST' }, x => { x.resume(); x.on('end', () => r(x.statusCode)); }); q.on('error', j); q.end(b); });

let ws, n = 0, calls = {};
async function connect() {
  ws = new WebSocket(`ws://127.0.0.1:${WS}`);
  await new Promise((r, j) => { ws.onerror = j; ws.onmessage = e => { const m = JSON.parse(e.data); if (m.op === 0) ws.send(JSON.stringify({ op: 1, d: { rpcVersion: 1, eventSubscriptions: 0 } })); if (m.op === 2) r(); if (m.op === 7) { calls[m.d.requestId](m.d); delete calls[m.d.requestId]; } }; });
}
const ask = (requestType, requestData = {}) => new Promise((r, j) => { const requestId = String(++n); calls[requestId] = d => d.requestStatus.result ? r(d.responseData) : j(new Error(requestType + ': ' + d.requestStatus.comment)); ws.send(JSON.stringify({ op: 6, d: { requestType, requestId, requestData } })); });

function settings(service, mode) {
  put(path.join(conf, 'user.ini'), '[General]\nFirstRun=true\nConfirmOnExit=false\n[Basic]\nProfile=Test\nProfileDir=Test\nSceneCollection=Test\nSceneCollectionFile=Test\nConfigOnNewProfile=false\n[BasicWindow]\nSysTrayEnabled=false\n');
  put(path.join(conf, 'global.ini'), '[General]\nEnableAutoUpdates=false\nInfoIncrement=99\nMaxLogs=10\n');
  put(path.join(prof, 'basic.ini'), `[General]\nName=Test\n[Output]\nMode=${mode}\nDelayEnable=false\nReconnect=true\nRetryDelay=1\nMaxRetries=20\n[SimpleOutput]\nVBitrate=700\nABitrate=96\nStreamEncoder=x264\nPreset=ultrafast\n[AdvOut]\nEncoder=obs_x264\nTrackIndex=1\nVodTrackIndex=2\nTrack1Bitrate=96\n[Video]\nBaseCX=1280\nBaseCY=720\nOutputCX=640\nOutputCY=360\nFPSCommon=30\n[Audio]\nSampleRate=48000\n`);
  put(path.join(prof, 'streamEncoder.json'), { rate_control: 'CBR', bitrate: 700, preset: 'ultrafast', keyint_sec: 2 });
  put(path.join(prof, 'service.json'), service);
  put(path.join(conf, 'plugin_config', 'obs-websocket', 'config.json'), { alerts_enabled: false, auth_required: false, first_load: false, server_enabled: true, server_password: 'unused-here', server_port: WS });
}
async function open(service, { mode = 'Simple', keep = false } = {}) {
  if (!keep) settings(service, mode);
  const pid = await desk({ do: 'start', cwd: path.join(dir, 'bin', '64bit'), cmd: `"${path.join(dir, 'bin', '64bit', 'obs64.exe')}" --portable --multi --disable-updater --disable-shutdown-check --disable-missing-files-check` });
  assert(pid, 'OBS did not start');
  await until('websocket', async () => { await connect(); return true; }, 40000); await until('panel', () => state());
  await until('OBS ready', () => ask('GetSceneList'), 20000);
  await sleep(700);
}
async function close() {
  try { ws.close(); } catch {}
  await until('close', async () => { const l = await desk({ do: 'dismiss' }); if (l.length) { if (process.env.SHOW) console.log(l); await sleep(300); } await desk({ do: 'close', win: 'OBS ' }); return (await desk({ do: 'exit', ms: 1500 })) !== null; }, 20000);
  return desk({ do: 'exit' });
}
const log = () => { const l = path.join(conf, 'logs'); return fs.readFileSync(path.join(l, fs.readdirSync(l).sort().pop()), 'utf8'); };
const service = () => JSON.parse(fs.readFileSync(path.join(prof, 'service.json'), 'utf8'));

const tests = []; const test = (name, f) => tests.push([name, f]);
const P = 19610, A = platform(P), B = platform(P + 1);
const custom = { type: 'rtmp_custom', settings: { server: `rtmp://127.0.0.1:${P}/app`, key: 'live_secret', use_auth: false, bwtest: false } };
const fresh = p => { p.keys.length = p.frames.length = 0; p.connects = p.ended = 0; };

module.exports = { dir, P, A, B, HTTP, custom, own, conf, prof, put, until, sleep, desk, DOCK, shot, get, state, post, ask, open, close, log, service, fresh, test, assert };
async function main() {
  require('./obs-tests');
  if (!conf.includes("obs-test") && !fs.existsSync(path.join(dir, "bin"))) throw new Error("no OBS copy in " + dir);
  fs.rmSync(conf, { recursive: true, force: true }); // the test copy's own settings
  fs.rmSync(app, { recursive: true, force: true });
  put(path.join(app, 'config.json'), { httpPort: 7788, rtmpPort: 1935, lang: 'en', lastDelay: 3, streamLag: 0, accent: 'green', destinations: [{ id: 'extra', platform: 'custom', name: 'Second', url: `rtmp://127.0.0.1:${P + 1}/app`, enabled: false }, { id: 'twitch', platform: 'twitch', name: 'Twitch', url: '', enabled: false }] });
  fs.mkdirSync(path.join(dir, 'obs-plugins', '64bit'), { recursive: true });
  fs.copyFileSync(path.join(__dirname, '..', 'dist', 'vantixdelay-obs', 'bin', '64bit', 'vantixdelay-obs.dll'), path.join(dir, 'obs-plugins', '64bit', 'vantixdelay-obs.dll'));
  let failed = 0;
  for (const [name, f] of tests) {
    const t = Date.now();
    try { await f(); console.log(`ok    ${name} (${((Date.now() - t) / 1000).toFixed(1)}s)`); }
    catch (e) { failed++; console.log(`FAIL  ${name}\n      ${e.stack}`); break; }
  }
  if (failed) { try { console.log(log().split('\n').filter(l => /Vantix|error|fail|stream/i.test(l)).slice(-25).join('\n')); console.log(JSON.stringify(await desk({ do: 'list' }))); } catch {} await desk({ do: 'kill' }); }
  py.stdin.end();
  console.log(failed ? 'FAILED' : `${tests.length} passed`); process.exit(failed);
}
if (require.main === module) main();
