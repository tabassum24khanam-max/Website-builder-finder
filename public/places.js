// Finds the place a person typed. The page uses it (a visitor's own address is
// not throttled), and so does the server when the page had no answer.
//
// OpenStreetMap alone gets districts wrong: for "Al Olaya, Riyadh" it puts a
// village 160 km away first, because that lies in Riyadh Region, and the real
// district is spelled "Al `Ulayya". So a small place that is not in the city that
// was typed is looked for once more inside that city, by its Arabic (local) name.
(function () {
  const tidy = v => String(v || '').replace(/\s+(governorate|region|province|emirate|division|municipality)$/i, '').trim();
  const bare = v => String(v || '').replace(/(^|[\s,،-])حي\s+/g, '$1').replace(/\s+(district|neighbou?rhood)$/i, '').trim(); // "Al Malqa District", "حي الملقا"
  const plain = v => bare(tidy(v)).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f'`’‘ʿʾ]/g, '').replace(/-/g, ' ').replace(/^(al|ar|as|ash|ad|an|at|az|el) /, '').trim();
  const LATIN = /^[\u0000-\u024f]*$/, title = v => (/[A-Z]/.test(v) ? v : v.replace(/(^|[\s-])[a-z]/g, c => c.toUpperCase()));
  const CLOSE = [.35, .3]; // degrees around a city's middle, about 35 km

  function read(x) {
    const ink = v => String(v).replace(/[`ʿʾ]/g, ''), a = Object.fromEntries(Object.entries(x.address || {}).map(([k, v]) => [k, ink(v)])), [s, n, w, e] = (x.boundingbox || []).map(Number);
    return {
      name: ink(x.name || String(x.display_name).split(',')[0]), local: (x.namedetails || {}).name || '', full: x.display_name, address: a, lat: +x.lat, lng: +x.lon,
      wide: /^(country|state|region|province)$/.test(x.addresstype) && (n - s > 1 || e - w > 1.5), // Texas, not Singapore
      small: !/^(country|state|region|province|administrative|county|city|town|municipality)$/.test(x.addresstype),
      area: /^(place|boundary|landuse)$/.test(x.class), // not a street or a shop of that name
      known: +x.importance >= .3, // has a Wikipedia page
    };
  }

  // One question a second at most: that is OpenStreetMap's rule.
  let free = 0;
  async function ask(q, around, only, headers) {
    const wait = Math.max(0, free - Date.now());
    if (wait > 5000) throw new Error('too many look-ups at once');
    free = Date.now() + wait + 1100;
    if (wait) await new Promise(r => setTimeout(r, wait));
    const [x, y] = CLOSE, box = around ? `&viewbox=${[around.lng - x, around.lat + y, around.lng + x, around.lat - y].map(v => v.toFixed(2))}${only ? '&bounded=1' : ''}` : '';
    const r = await fetch(`https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(q)}&format=json&limit=5&addressdetails=1&namedetails=1&accept-language=en${box}`, { headers, signal: AbortSignal.timeout(6000) });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return (await r.json()).map(read);
  }
  const cities = new Map();
  async function findCity(q, headers) {
    if (!cities.has(q)) cities.set(q, (await ask(q, null, false, headers)).find(c => !c.small && !c.wide)); // "Riyadh" is a region too
    return cities.get(q);
  }

  const close = (p, c) => Math.abs(p.lng - c.lng) <= CLOSE[0] && Math.abs(p.lat - c.lat) <= CLOSE[1];
  const cityNames = p => [p.address.city, p.address.town, p.address.municipality, p.address.county, p.address.state_district].filter(Boolean).map(plain);

  // "Al Olaya, Riyadh", "Al Olaya Riyadh" and "Riyadh, Al Olaya" -> ["Al Olaya", "Riyadh"]
  function split(q, found) {
    const names = found.flatMap(p => [...cityNames(p), plain(p.address.state)]).filter(Boolean);
    const country = found.map(p => p.address.country).find(c => c && q.toLowerCase().endsWith(c.toLowerCase()) && q.length > c.length);
    if (country) q = q.slice(0, -country.length).replace(/[\s,]+$/, '');
    const end = country ? ', ' + country : '';
    const [part, ...rest] = q.split(/\s*[,،]\s*|\s+[-–]\s+/).filter(Boolean), city = rest.join(', ');
    const cityFirst = names.includes(plain(part)) ? !names.includes(plain(rest[0])) : /^حي\s/.test(rest[0]) && !/^حي\s/.test(part); // "الرياض - حي العليا"
    if (city) return cityFirst ? [city, part + end] : [part, city + end];
    const words = q.split(/\s+/);
    for (let i = 1; i < words.length; i++) {
      const a = words.slice(0, i).join(' '), b = words.slice(i).join(' ');
      if (names.includes(plain(b))) return [a, b + end];
      if (names.includes(plain(a))) return [b, a + end];
    }
    if (words.length > 1 && !LATIN.test(q)) return [words.slice(0, -1).join(' '), words[words.length - 1]]; // "العليا الرياض"
    return [q, ''];
  }

  // Best match first. [] when nothing is called that (or only something far from
  // the city that was typed). Throws when OpenStreetMap does not answer.
  async function findPlaces(q, { near, headers } = {}) {
    near = near && { lat: +near.lat, lng: +near.lng };
    const found = await ask(bare(q), near, false, headers), top = found[0];
    if (top && !top.small) return found;
    try {
      const [part, city] = split(q, found).map(bare);
      if (city && top && top.area && cityNames(top).includes(plain(city.split(',')[0]))) return found;
      const middle = city ? await findCity(city, headers) : near;
      if (!middle || (top && top.area && close(top, middle))) return found;
      const twin = found.find(p => p.local && plain(p.name) === plain(part)), word = twin ? bare(twin.local) : part;
      const there = (await ask(word, middle, true, headers)).filter(p => p.area);
      const named = p => plain(p.name) === plain(part), typed = p => (LATIN.test(part) ? { ...p, name: title(part) } : p);
      const same = there.filter(p => named(p) || bare(p.local) === word);
      if (same.length) return [...same.map(typed), ...found].slice(0, 5);
      // A shop or an embassy whose address matched: right spot, wrong name.
      const usual = found.map(p => (p.area || named(p) ? p : typed(p)));
      if (!city || (top && (top.known || close(top, middle)))) return usual;
      return there.length ? [...there, ...usual].slice(0, 5) : [];
    } catch (_) { return found; }
  }

  const api = { findPlaces, tidyPlace: tidy };
  if (typeof module === 'object' && module.exports) module.exports = api; else Object.assign(window, api);
})();
