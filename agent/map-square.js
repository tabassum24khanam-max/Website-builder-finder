// One square of the free map: how it is read (a gzipped "vector tile") and how it is kept.
//
// Manhattan is a single square with 45 MB of text in it, and only a few words per business
// are needed. So the text stays where it is, and a word is read when it is asked for. (The
// usual library turns all of it into strings first: 200 MB for a moment, too much for a
// small server.)
const v8 = require('v8');
const gunzip = require('util').promisify(require('zlib').gunzip);

const MAX_BYTES = 90e6; // the busiest squares have about half of this

// The file says at its end how big it will be: one block of that size, and no copies.
// Null for one that is too big to be read here.
async function unpack(packed) {
  const size = packed.readUInt32LE(packed.length - 4);
  if (size > MAX_BYTES) return null;
  const bytes = await gunzip(packed, { chunkSize: size + 64, maxOutputLength: MAX_BYTES });
  if (bytes.length !== size) throw new Error('a square that is not complete');
  return bytes;
}

// The layer `name`, of which only `fields` are wanted:
//   length      how many businesses there are
//   extent      how many steps the square has from side to side
//   go(i)       the i-th one: then x and y say where it is, and read(n) gives its n-th field
function openLayer(bytes, name, fields) {
  let p = 0;
  const num = () => { let b = bytes[p++], v = b & 127, f = 128; while (b > 127) { b = bytes[p++]; v += (b & 127) * f; f *= 128; } return v; };
  const signed = () => { const n = num(); return n % 2 ? -(n + 1) / 2 : n / 2; };
  const skip = tag => { const t = tag & 7; if (t === 0) num(); else if (t === 2) { const n = num(); p += n; } else if (t === 1) p += 8; else if (t === 5) p += 4; else throw new Error('not a map square'); };
  const text = () => { const n = num(), s = bytes.utf8Slice(p, p + n); p += n; return s; };

  const items = [], words = [], wanted = []; // where each business and each word starts; which field a key number is
  let extent = 4096, found = false;
  while (p < bytes.length && !found) {
    const tag = num();
    if (tag !== 26) { skip(tag); continue; }
    const size = num(), end = p + size;
    while (p < end) {
      const t = num();
      if (t === 18) { items.push(p); skip(t); }
      else if (t === 34) { words.push(p); skip(t); }
      else if (t === 26) wanted.push(fields.indexOf(text()));
      else if (t === 10) found = text() === name;
      else if (t === 40) extent = num();
      else skip(t);
    }
    if (!found) { items.length = words.length = wanted.length = 0; extent = 4096; }
  }
  if (!found) return null;

  const mine = new Int32Array(fields.length);
  const layer = {
    length: items.length, extent, x: 0, y: 0,
    go(i) {
      mine.fill(-1); layer.x = layer.y = 0;
      p = items[i];
      const size = num(), end = p + size;
      while (p < end) {
        const t = num();
        if (t === 18) {
          const n = num(), stop = p + n;
          while (p < stop) { const field = wanted[num()], word = num(); if (field >= 0) mine[field] = word; }
        } else if (t === 34) { const n = num(), stop = p + n; num(); layer.x = signed(); layer.y = signed(); p = stop; } // a single point
        else skip(t);
      }
    },
    read(field) {
      if (mine[field] < 0) return undefined;
      p = words[mine[field]];
      const size = num(), end = p + size;
      let value;
      while (p < end) {
        const t = num();
        if (t === 10) value = text();
        else if (t === 21) { value = bytes.readFloatLE(p); p += 4; }
        else if (t === 25) { value = bytes.readDoubleLE(p); p += 8; }
        else if (t === 56) value = num() !== 0;
        else if (t === 48) value = signed();
        else if (t === 32 || t === 40) value = num();
        else skip(t);
      }
      return value;
    },
  };
  return layer;
}

// Keeps the places of a square. Where each one is, its kind, its date and its phone numbers are
// plain numbers, looked through in no time; the rest is text that is read only for the few
// places that count. So Manhattan takes 5 MB instead of 16, and none of it has to be tidied up.
function shelf(max) {
  const lat = new Float64Array(max), lng = new Float64Array(max), kind = new Uint16Array(max), seen = new Uint32Array(max), ends = new Uint32Array(max + 1), numbers = [], owners = [], kinds = new Map();
  let n = 0, text = Buffer.allocUnsafe(1000 + max * 120);
  return {
    add(place, spot) {
      const json = JSON.stringify(place), from = ends[n], need = from + json.length * 3;
      if (need > text.length) { const more = Buffer.allocUnsafe(need * 1.5 | 0); text.copy(more, 0, 0, from); text = more; }
      if (!kinds.has(spot.kind)) kinds.set(spot.kind, kinds.size);
      lat[n] = spot.lat; lng[n] = spot.lng; kind[n] = kinds.get(spot.kind); seen[n] = spot.seen;
      for (const number of spot.numbers) { numbers.push(number); owners.push(n); }
      ends[++n] = from + text.utf8Write(json, from);
    },
    done: () => ready({
      lat: lat.slice(0, n), lng: lng.slice(0, n), kind: kind.slice(0, n), seen: seen.slice(0, n), ends: ends.slice(0, n + 1),
      numbers: Uint32Array.from(numbers), owners: Uint32Array.from(owners), kinds: [...kinds.keys()], text: Buffer.from(text.subarray(0, ends[n])),
    }),
  };
}
// place(i) is what was added, kindOf(i) its kind. `data` is all there is to keep.
function ready(data) {
  const { lat, lng, kind, seen, ends, numbers, owners, kinds, text } = data;
  return {
    data, length: lat.length, lat, lng, seen, numbers, owners, bytes: text.length + 30 * lat.length + 8 * numbers.length,
    kindOf: i => kinds[kind[i]], place: i => JSON.parse(text.utf8Slice(ends[i], ends[i + 1])),
  };
}
const toFile = square => v8.serialize(square.data), fromFile = bytes => ready(v8.deserialize(bytes));

module.exports = { unpack, openLayer, shelf, toFile, fromFile };
