// Instagram finder — strict handle verification, data from Serper snippets only.
// Never calls instagram.com directly (that hangs on cloud IPs). Prefers a handle
// already discovered during enrichment; only spends an extra search if needed.

const {
  serper, httpGet, verifyHandle, parseFollowers, parsePosts,
  bestPhone, extractEmail, normalizePhone, getCountryCode, cleanSearchName,
} = require('./util');
const { isAbout } = require('./identity');

async function findInstagram({ name, city, country, websiteUrl, hint, noSearch = false }, log) {
  const result = {
    handle: null, url: null, followers: null, posts: null,
    postsPerMonth: null, lastPost: null, bio: null, phoneFromBio: null, emailFromBio: null,
  };

  // 1. Handle already found during enrichment — TRUSTED without re-verifying:
  //    it's either lifted straight off the business's own Maps listing
  //    (first-party) or already passed verifyHandle at the source. Re-running
  //    verifyHandle here was the "on" bug — a short/generic business name
  //    (e.g. "ON") can never pass name-core verification, so a real,
  //    first-party handle got silently discarded and re-searched for nothing.
  if (hint && hint.handle) {
    result.handle = hint.handle;
    result.url = hint.url || `https://www.instagram.com/${hint.handle}/`;
    result.followers = hint.followers || null;
    result.posts = hint.posts || null;
    result.bio = hint.bio || null;
  }

  // 2. The Maps "website" is itself an Instagram page — also first-party
  //    (it's the URL the business itself listed as its site), so trust it too.
  if (!result.handle && websiteUrl) {
    const m = websiteUrl.match(/instagram\.com\/([A-Za-z0-9._]{2,30})\/?/i);
    if (m) {
      result.handle = m[1];
      result.url = `https://www.instagram.com/${m[1]}/`;
    }
  }

  // 3. Scrape the business website (if any) for an Instagram link.
  if (!result.handle && websiteUrl && !/instagram\.com/i.test(websiteUrl)) {
    try {
      const html = await httpGet(websiteUrl, { timeoutMs: 6000 });
      for (const m of html.matchAll(/instagram\.com\/([A-Za-z0-9._]{2,30})/gi)) {
        if (verifyHandle(m[1], name, [city, country].filter(Boolean).join(' '))) {
          result.handle = m[1];
          result.url = `https://www.instagram.com/${m[1]}/`;
          log(`📸 Instagram found on website: @${m[1]}`);
          break;
        }
      }
    } catch {}
  }

  // 4. Targeted search as a last resort (works keyless — serper() degrades to
  //    the free DDG/Bing engine when the key is missing or out of credits).
  if (!result.handle && !noSearch) { // the app itself passes noSearch: its look-ups were already read for this
    try {
      const found = await searchInstagram(name, city, country, log);
      if (found) Object.assign(result, found);
    } catch {}
  }

  if (!result.handle) {
    log(`📸 No verified Instagram for ${name}`);
    return result;
  }

  // Mine the bio/snippet for a phone + email (bios often list both).
  if (result.bio) {
    result.phoneFromBio = normalizePhone(bestPhone(result.bio));
    result.emailFromBio = extractEmail(result.bio);
    if (result.phoneFromBio) log(`📞 Phone from IG bio: ${result.phoneFromBio}`);
    if (result.emailFromBio) log(`📬 Email from IG bio: ${result.emailFromBio}`);
  }

  return result;
}

const IG_RESERVED = new Set(['p', 'reel', 'reels', 'tv', 'stories', 'explore', 'accounts', 'about', 'help', 'legal', 'press', 'api', 'blog', 'developers', 'privacy', 'safety', 'support', 'directory', 'challenge', 'popular', 'web', 'emails', 'session']);

async function searchInstagram(name, city, country, log) {
  const loc = [city, country].filter(Boolean).join(' ');
  // A NATURAL query ("Name City instagram") returns the actual profile; a
  // `site:instagram.com` query returns nothing via Serper/Google (verified).
  // Like a human researcher, retry with a different phrasing when the first
  // query surfaces nothing usable — the second angle often does.
  const queries = [
    `${cleanSearchName(name) || name} ${loc} instagram`,
    `${cleanSearchName(name) || name} ${city || ''} instagram profile`.replace(/\s+/g, ' ').trim(),
  ];
  for (const q of queries) {
    const found = await searchInstagramOnce(q, name, city, country, log).catch(() => null);
    if (found) return found;
  }
  return null;
}

async function searchInstagramOnce(q, name, city, country, log) {
  const data = await serper('/search', {
    q, gl: getCountryCode(country), hl: 'en', num: 10,
  }, process.env.SERPER_API_KEY, 10000);
  return instagramFromResults(data.organic, name, city, country, log);
}

// Picks THIS business's Instagram out of search results already fetched (no request).
function instagramFromResults(organic, name, city, country, log = () => {}) {
  const area = [city, country].filter(Boolean).join(' ');
  for (const r of (organic || [])) {
    const snippet = `${r.title || ''} ${r.snippet || ''}`;

    // Handle from the profile URL first, else the "Name (@handle) • Instagram" form.
    const um = (r.link || '').match(/instagram\.com\/([A-Za-z0-9._]{2,30})\/?/i);
    let handle = (um && !IG_RESERVED.has(um[1].toLowerCase())) ? um[1] : null;
    if (!handle) {
      const tm = snippet.match(/\(@([A-Za-z0-9._]{2,30})\)/);
      if (tm) handle = tm[1];
    }
    if (!handle || IG_RESERVED.has(handle.toLowerCase())) continue;

    // Accept on a verified Latin name-core match (≥4-char core), OR — for
    // non-Latin/Arabic names that can't be core-matched — when a distinctive
    // (brand, non-generic) token of the name appears in the result text. This
    // recovers اريكة/شاي وريد while rejecting هدج→@jadeel.sa and ARA→@arabica.
    // The text-token fallback is ONLY for names with no Latin core. For Latin
    // names it let a reviewer's/influencer's post that merely mentions the
    // business (and its phone number) be attributed to the business.
    const hasLatinCore = (String(name).match(/[a-z]/gi) || []).length >= 3;
    if (!verifyHandle(handle, name, area) && (hasLatinCore || !isAbout(name, snippet, area))) continue;
    log(`📸 Verified Instagram: @${handle}`);
    return {
      handle,
      url: `https://www.instagram.com/${handle}/`,
      followers: parseFollowers(snippet),
      posts: parsePosts(snippet),
      bio: snippet.slice(0, 300),
    };
  }
  return null;
}

module.exports = { findInstagram, instagramFromResults };
