// Packs the plugin the way OBS wants it: node tests/zip.js <zip>. Compress-Archive of Windows PowerShell writes "\" into names, which is not a valid zip.
'use strict';
const fs = require('fs'), path = require('path'), zlib = require('zlib'), root = path.join(__dirname, '..');
const files = [['vantixdelay-obs/bin/64bit/vantixdelay-obs.dll', 'dist/vantixdelay-obs/bin/64bit/vantixdelay-obs.dll'], ['README.md', 'README.md'], ['LICENSE', 'LICENSE']];
const out = [], dir = []; let at = 0;
for (const [name, file] of files) {
  const data = fs.readFileSync(path.join(root, file)), z = zlib.deflateRawSync(data, { level: 9 }), n = Buffer.from(name), h = Buffer.alloc(26);
  h.writeUInt16LE(20, 0); h.writeUInt16LE(8, 4); h.writeUInt16LE(0x5c21, 8); h.writeUInt32LE(zlib.crc32(data), 10); h.writeUInt32LE(z.length, 14); h.writeUInt32LE(data.length, 18); h.writeUInt16LE(n.length, 22);
  const end = Buffer.alloc(14); end.writeUInt32LE(at, 10);
  out.push(Buffer.from('PK\x03\x04'), h, n, z); dir.push(Buffer.from('PK\x01\x02\x14\x00'), h, end, n); at += 30 + n.length + z.length;
}
const d = Buffer.concat(dir), e = Buffer.alloc(22); e.write('PK\x05\x06', 'latin1'); e.writeUInt16LE(files.length, 8); e.writeUInt16LE(files.length, 10); e.writeUInt32LE(d.length, 12); e.writeUInt32LE(at, 16);
fs.writeFileSync(process.argv[2], Buffer.concat([...out, d, e]));
