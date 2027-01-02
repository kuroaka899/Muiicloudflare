// Situs "social unlock" & ad-link dari daftar bypass.vip yang tujuannya bisa dibaca langsung,
// tanpa API pihak ketiga. Tiap situs punya pembaca sendiri, lalu ada pola umum sebagai cadangan.
// Kalau tidak ada sinyal yang jelas, hasilnya gagal: lebih baik gagal daripada ngasih link asal.
import { checkStatus, decodeUrl, fail, hostOf, isHost, isHttp, request, sleep, unescapeHtml } from './util.js';

const HTML = 'text/html,application/xhtml+xml,*/*;q=0.8';
const fix = (s) => unescapeHtml(String(s || '')).replace(/\\u0026/g, '&').replace(/\\+\//g, '/').replace(/\\+$/, '').trim();
const lastPart = (u) => new URL(u).pathname.split('/').filter(Boolean).pop() || '';

async function page(url, referer) {
  let cur = url;
  for (let i = 0; i < 5; i++) {
    const r = await request(cur, { headers: { accept: HTML, referer: referer || new URL(url).origin + '/' } });
    if (r.status >= 300 && r.status < 400 && r.location) {
      const next = new URL(r.location, cur).toString();
      if (hostOf(next) !== hostOf(cur)) return { out: next, html: '', url: cur };
      cur = next;
      continue;
    }
    checkStatus(r, hostOf(cur));
    return { html: r.text, url: cur };
  }
  return fail('parse_changed', 'terlalu banyak redirect');
}

// Tag <a> berdasarkan id atau class, urutan atributnya bebas.
export function anchor(html, name) {
  const mark = new RegExp(`\\b(?:id|class)=["'](?:[^"']*\\s)?${name}(?:\\s[^"']*)?["']`, 'i');
  for (const m of html.matchAll(/<a\b[^>]*>/gi)) {
    if (!mark.test(m[0])) continue;
    const href = fix(/\bhref=["']([^"']+)["']/i.exec(m[0])?.[1]);
    if (isHttp(href)) return href;
  }
  return null;
}
const grab = (html, re) => {
  const u = fix(re.exec(html)?.[1]);
  return isHttp(u) ? u : null;
};
const jsonKey = (html, keys) => grab(html, new RegExp(`\\\\?["'](?:${keys})\\\\?["']\\s*:\\s*\\\\?["'](https?:[^"'\\s<>]+)`, 'i'));

// Pola umum. Hanya sinyal kuat (nama kunci/atribut yang jelas-jelas tujuan), bukan "link luar pertama".
export function common(html) {
  const direct =
    jsonKey(html, 'unlocked_link|targeturl|target_url|destination|destination_url|target_link|final_url') ||
    grab(html, /attr\(\s*["']href["']\s*,\s*["'](https?:[^"']+)["']/i) ||
    grab(html, /(?:var|let|const)\s+(?:dest|destination|target|targetUrl|final_?url|redirect_?url|click_url)\s*=\s*["'](https?:[^"']+)["']/i) ||
    ['get-?link', 'thegetlink', 'link', 'unlock-?link', 'link-success-button'].map((n) => anchor(html, n)).find(Boolean);
  if (direct) return direct;
  for (const m of html.matchAll(/atob\(\s*["']([A-Za-z0-9+/=_-]{16,})["']\s*\)/g)) {
    const u = decodeUrl(m[1]);
    if (u) return u;
  }
  return null;
}

const byHtml = (read) => async (link) => {
  const p = await page(link);
  return p.out || read(p.html, p.url) || common(p.html);
};

// boost.ink, bst.gg, booo.st, mboost.me: base64 di atribut <script>, atau data Next.js (targeturl)
export function boost(html) {
  const t = jsonKey(html, 'targeturl');
  if (t) return t;
  for (const tag of html.matchAll(/<script\b[^>]*>/gi)) {
    for (const a of tag[0].matchAll(/\s[\w-]+=["']([^"']{12,})["']/g)) {
      const u = decodeUrl(a[1]);
      if (u) return u;
    }
  }
  return grab(html, /\bkekw=["']([^"']+)["']/i) || decodeUrl(/\bkekw=["']([^"']+)["']/i.exec(html)?.[1]);
}

// Rekonise: API resminya baru ngasih link setelah jeda sekitar 11 detik.
async function rekonise(link, { trace, deadline }) {
  const slug = lastPart(link);
  if (!slug) fail('bad_input', 'kode link kosong');
  const api = `https://api.rekonise.com/social-unlocks/${encodeURIComponent(slug)}`;
  const headers = { accept: 'application/json', origin: 'https://rekonise.com', referer: `https://rekonise.com/${slug}` };
  const read = (r) => { try { return JSON.parse(r.text) || {}; } catch { return {}; } };

  const info = await request(api, { headers });
  checkStatus(info, 'rekonise');
  const d = read(info);
  if (isHttp(d.url)) return d.url;
  if (!d.unlock_token) fail('parse_changed', 'token rekonise kosong');
  trace.push('Token Rekonise didapat, nunggu jeda 11 detik');
  await sleep(11_200);
  for (let i = 0; i < 4 && Date.now() + 8000 < deadline; i++) {
    const r = await request(`${api}/unlock?token=${encodeURIComponent(d.unlock_token)}`, { headers });
    const u = read(r).url;
    if (isHttp(u)) return u;
    if (r.status === 404 || r.status === 410) fail('not_found');
    await sleep(3500);
  }
  return fail('parse_changed', 'rekonise tidak membalas link');
}

// sub2unlock.com: data Next.js (unlocked_link), versi lamanya di /link/unlock/<kode>
async function sub2unlockCom(link) {
  const key = (h) => jsonKey(h, 'unlocked_link');
  const a = await page(link);
  const first = a.out || key(a.html) || anchor(a.html, 'link');
  if (first) return first;
  const b = await page(`https://sub2unlock.com/link/unlock/${lastPart(link)}`, link);
  return b.out || key(b.html) || anchor(b.html, 'link') || common(b.html);
}

const sub2unlockNet = byHtml(
  (h) =>
    anchor(h, 'theGetLink') ||
    grab(h, /attr\(\s*["']href["']\s*,\s*["'](https?:[^"']+)["']/i) ||
    grab(h, /id=["']the(?:LinkID|GetLink)["'][^>]*>\s*(https?:[^<\s]+)/i),
);

async function ytsubme(link) {
  const u = new URL(link);
  const id = u.searchParams.get('urlid');
  if (id) {
    const r = await request(`https://www.ytsubme.com/dashboard/api/s2u_links.php?mode=s2uGetLink&code=${encodeURIComponent(id)}`, {
      headers: { accept: 'application/json', referer: link },
    });
    const t = jsonKey(r.text, 'target') || jsonKey(r.text, 'return_url');
    if (t) return t;
  }
  return byHtml((h) => anchor(h, 'link'))(link);
}

async function socialUnlock(link) {
  const a = await page(link);
  const u = a.out || common(a.html);
  if (u) return u;
  const b = await page(`https://social-unlock.com/redirect/${lastPart(link)}`, link);
  return b.out || common(b.html);
}

const READERS = {
  'rekonise.com': rekonise,
  'boost.ink': byHtml(boost),
  'mboost.me': byHtml(boost),
  'bst.gg': byHtml(boost),
  'booo.st': byHtml(boost),
  'sub2unlock.com': sub2unlockCom,
  'sub2unlock.net': sub2unlockNet,
  'sub2get.com': byHtml((h) => anchor(h, 'updateHiddenUnlocks')),
  'ytsubme.com': ytsubme,
  'social-unlock.com': socialUnlock,
  // data halaman Next.js: \"url\":\"https:...\"
  'socialwolvez.com': byHtml((h) => jsonKey(h, 'url')),
  'adfoc.us': byHtml((h) => grab(h, /click_url\s*=\s*["'](https?:[^"']+)["']/i) || anchor(h, 'skip')),
  'subfinal.com': byHtml(() => null),
  'unlocknow.net': byHtml(() => null),
};

export async function resolve(link, ctx) {
  const site = Object.keys(READERS).find((h) => isHost(link, h));
  if (!site) fail('not_supported');
  const url = await READERS[site](link, ctx);
  if (!isHttp(url) || isHost(url, site)) fail('parse_changed', `link tujuan tidak ada di halaman ${site}`);
  ctx.trace.push(`Link tujuan ketemu di ${site}`);
  return { url };
}
