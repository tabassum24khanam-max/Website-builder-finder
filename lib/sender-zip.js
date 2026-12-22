// Packs sender/ (the free backup sender, a small Chrome add-on) into a zip that
// already knows this app's address. Files are stored uncompressed.
const fs = require('fs');
const path = require('path');
const { crc32 } = require('zlib');
const DIR = path.join(__dirname, '..', 'sender');

function senderZip(appUrl) {
  const parts = [], index = []; let at = 0;
  for (const f of fs.readdirSync(DIR).sort()) {
    const name = Buffer.from('leadhunter-sender/' + f);
    const data = Buffer.from(fs.readFileSync(path.join(DIR, f), 'utf8').replaceAll('__APP__', appUrl));
    const h = Buffer.alloc(26); // the fields both headers share
    h.writeUInt16LE(20, 0); h.writeUInt16LE(0x21, 8); // version; date 1980-01-01
    h.writeUInt32LE(crc32(data), 10); h.writeUInt32LE(data.length, 14); h.writeUInt32LE(data.length, 18); h.writeUInt16LE(name.length, 22);
    parts.push(Buffer.from('PK\x03\x04', 'latin1'), h, name, data);
    const tail = Buffer.alloc(14); tail.writeUInt32LE(at, 10);
    index.push(Buffer.from('PK\x01\x02\x14\x00', 'latin1'), h, tail.subarray(0, 14), name);
    at += 30 + name.length + data.length;
  }
  const dir = Buffer.concat(index), end = Buffer.alloc(22), n = index.length / 4;
  end.write('PK\x05\x06', 0, 'latin1'); end.writeUInt16LE(n, 8); end.writeUInt16LE(n, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, dir, end]);
}
module.exports = { senderZip };
