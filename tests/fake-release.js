// Serves a zip as the latest GitHub release, for the installer test: node tests/fake-release.js <zip> <port>
'use strict';
const http = require('http'), fs = require('fs'), crypto = require('crypto');
const zip = fs.readFileSync(process.argv[2]), port = +process.argv[3], digest = 'sha256:' + crypto.createHash('sha256').update(zip).digest('hex');
http.createServer((q, r) => {
  if (q.url === '/z') return r.end(zip);
  r.setHeader('Content-Type', 'application/json');
  r.end(JSON.stringify({ tag_name: 'v99.0.0', assets: [{ name: 'VantixDelay-OBS-99.0.0-win64.zip', digest, browser_download_url: `http://127.0.0.1:${port}/z` }] }));
}).listen(port, '127.0.0.1');
