// One line of text in a PDF cell, in any script. PDFKit's built-in font is Latin
// only and PDFKit never orders right-to-left text, so Arabic names used to be
// missing from the PDF. Characters neither font knows (Chinese, Hindi) are left
// out; if nothing remains, the cell points to the Excel file, which has them all.
const path = require('path');
const FONT = path.join(__dirname, '..', 'assets', 'fonts', 'DejaVuSans.ttf');
const LATIN = /^[\x20-\x7e\xa0-\xff\u2013\u2014\u2018\u2019\u201c\u201d\u2022\u2026\u20ac\u2122]*$/;
const RTL = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/;
const NUMBER = /[+(]?[\d\u0660-\u0669\u06f0-\u06f9](?:[\d\u0660-\u0669\u06f0-\u06f9\s.,:/()-]*[\d\u0660-\u0669\u06f0-\u06f9])?/g;
const MIRROR = { '(': ')', ')': '(', '[': ']', ']': '[', '«': '»', '»': '«', '<': '>', '>': '<' };

// The pieces of a line in the order they stand on paper, left to right.
function pieces(text) {
  const dir = [...text].map(c => (RTL.test(c) ? 'R' : /\p{L}/u.test(c) ? 'L' : ''));
  const base = dir.find(Boolean) || 'L';
  for (const m of text.matchAll(NUMBER)) { // numbers always read left to right
    const at = [...text.slice(0, m.index)].length;
    dir.fill('L', at, at + [...m[0]].length);
  }
  const out = [];
  [...text].forEach((c, i) => {
    let d = dir[i];
    if (!d) { // spaces and signs go with their neighbours, or with the line
      const before = dir.slice(0, i).reverse().find(Boolean) || base, after = dir.slice(i).find(Boolean) || base;
      d = before === after ? before : base;
    }
    if (d === 'R') c = MIRROR[c] || c;
    const last = out[out.length - 1];
    if (last && last.d === d) last.t += c; else out.push({ d, t: c });
  });
  return (base === 'R' ? out.reverse() : out).map(p => p.t);
}

function drawCell(doc, value, x, y, width) {
  let text = String(value == null ? '' : value).replace(/\s+/g, ' ').trim().slice(0, 200);
  if (LATIN.test(text)) doc.font('Helvetica');
  else {
    doc.font(FONT);
    const known = [...text].filter(c => doc._font.font.hasGlyphForCodePoint(c.codePointAt(0))).join('').replace(/\s+/g, ' ').trim();
    text = /[\p{L}\p{N}]/u.test(known) ? known : '(see the Excel file)';
  }
  const opt = { lineBreak: false, features: [] }; // features set = PDFKit shapes the whole piece at once, which Arabic needs
  const measure = t => pieces(t).map(p => [p, doc.widthOfString(p, opt)]);
  const total = m => m.reduce((sum, [, w]) => sum + w, 0);
  let line = measure(text);
  if (total(line) > width) {
    const chars = [...text];
    let keep = Math.floor(chars.length * width / total(line));
    const cut = () => measure(chars.slice(0, keep).join('').trim() + '…');
    for (line = cut(); keep > 1 && total(line) > width; line = cut()) keep--;
  }
  for (const [p, w] of line) { doc.text(p, x, y, opt); x += w; }
}

module.exports = { drawCell, pieces };
