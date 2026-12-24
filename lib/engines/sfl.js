// SFL / SafelinkU (sfl.gl)
// Alur asli situs: shortlink -> form redirect -> sesi -> /api/verify -> /api/go -> halaman file.
import { EngineError, fail, hostOf, httpsRequest, isChallenge, isHost, isHttp, sleep, unescapeHtml } from './util.js';

const TT_TTL = 240_000;
const HTML = 'text/html,application/xhtml+xml,*/*;q=0.8';
const DEST_TEXT = /download|get\s*link|continue|lanjut|kembali|click\s*here/i;
const SOCIAL = /^https?:\/\/(www\.)?(safelinku|facebook|twitter|x|t|khaddavi)\.(com|me|net|id)\b/i;
let tokenCache = { value: '', at: 0 };

const jar = (lines) => {
  const m = {};
  for (const line of lines) {
    const pair = line.split(';')[0];
    const i = pair.indexOf('=');
    if (i > 0) m[pair.slice(0, i).trim()] = pair.slice(i + 1).trim();
  }
  return m;
};
const json = (r) => {
  try { return JSON.parse(r.text); } catch { return null; }
};
function check(where, r) {
  const kind =
    r.status === 404 ? 'not_found'
    : r.status >= 500 ? 'service_down'
    : [403, 419, 422, 429].includes(r.status) ? 'ip_blocked'
    : 'parse_changed';
  const e = new EngineError(kind, `${where} http ${r.status}`);
  e.status = r.status;
  throw e;
}
const attr = (html, name) =>
  unescapeHtml(new RegExp(`name="${name}"[^>]*\\bvalue="([^"]+)"`, 'i').exec(html)?.[1] || '');

function pageDest(html, pageHost) {
  let best = { url: null, score: 0 };
  for (const m of html.matchAll(/<a\s[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)) {
    const href = unescapeHtml(m[1]);
    if (!isHttp(href) || SOCIAL.test(href)) continue;
    let score = 0;
    if (DEST_TEXT.test(m[2].replace(/<[^>]+>/g, ' '))) score += 3;
    if (/\.(js|zip|apk|mp4|mp3|pdf|png|jpe?g|txt|xml)(\?|$)/i.test(href)) score += 2;
    if (hostOf(href) !== pageHost) score += 1;
    if (score > best.score) best = { url: href, score };
  }
  if (best.url) return best.url;
  const loc = /location\.href\s*=\s*["']([^"']+)["']/i.exec(html)?.[1]?.replace(/\\\//g, '/');
  return isHttp(loc) ? loc : null;
}

async function once(link, trace, depth, forceNew) {
  const a = await httpsRequest(link, { headers: { accept: HTML } });
  if (isChallenge(a.text)) fail('need_human', 'halaman verifikasi Cloudflare');
  if (a.status !== 200) check('sfl.gl', a);
  const action = unescapeHtml(/<form[^>]*\baction="([^"]+)"/i.exec(a.text)?.[1] || '');
  const rayId = attr(a.text, 'ray_id');
  const alias = attr(a.text, 'alias');
  if (!isHttp(action) || !rayId || !alias) fail('parse_changed', 'form sfl.gl tidak ditemukan');
  trace.push('Halaman SFL kebaca');

  const hop = new URL(action);
  const origin = hop.origin;
  hop.search = new URLSearchParams({ ray_id: rayId, alias }).toString();
  const b = await httpsRequest(hop.toString(), { headers: { accept: HTML, referer: link } });
  if (b.status !== 302 && b.status !== 200) check('redirect', b);
  const session = jar(b.setCookie).__session;
  if (!b.headers.location || !session) fail('parse_changed', 'redirect tanpa sesi');
  const slug = new URL(b.headers.location, origin).toString();
  trace.push(`Sesi dibuat di ${hostOf(slug)}`);

  const freshToken = async () => {
    const r = await httpsRequest(slug, { headers: { accept: HTML, cookie: `__session=${session}` } });
    if (r.status !== 200) check('slug', r);
    const tt = jar(r.setCookie).tt;
    if (!tt) fail('parse_changed', 'cookie sesi kosong');
    tokenCache = { value: tt, at: Date.now() };
    return tt;
  };
  let tt = !forceNew && Date.now() - tokenCache.at < TT_TTL ? tokenCache.value : '';
  if (!tt) tt = await freshToken();

  const post = (path, body) =>
    httpsRequest(new URL(path, origin).toString(), {
      method: 'POST',
      headers: {
        accept: 'application/json', origin, referer: slug,
        'x-requested-with': 'XMLHttpRequest', cookie: `__session=${session}; tt=${tt}`,
      },
      body: JSON.stringify(body),
    });

  let v = await post('/api/verify', { _a: 0 });
  if (v.status === 419 || v.status === 422) {
    tt = await freshToken();
    v = await post('/api/verify', { _a: 0 });
  }
  if (v.status !== 200) check('verify', v);

  const go = async () => {
    const key = Math.floor(Math.random() * 1000);
    const r = await post('/api/go', { key, size: `${(1920 + key) * 2}.${(1080 + key) * 2}`, ado: null });
    return { r, url: r.status === 200 ? json(r)?.url : null };
  };
  let g = await go();
  if (!g.url) {
    await post('/api/session', { _token: 'slf' });
    await post('/api/verify', { _a: 0 });
    g = await go();
  }
  if (!g.url) check('go', g.r);
  let url = unescapeHtml(g.url);
  trace.push('Link lanjutan didapat');

  // Halaman file milik SFL sendiri -> ambil tujuan aslinya
  for (let d = depth; d < 5 && isHost(url, 'sfl.gl'); d++) {
    const f = await httpsRequest(url, { headers: { accept: HTML, referer: slug } });
    if (f.status !== 200 || !/text\/html/i.test(String(f.headers['content-type']))) break;
    const next = pageDest(f.text, hostOf(url));
    if (!next) break;
    if (isHost(next, 'sfl.gl') && !/\/ready\/go/.test(next)) return once(next, trace, d + 1, false);
    url = next;
  }
  if (!isHttp(url)) fail('parse_changed', 'tujuan bukan link http');
  return { url };
}

export async function resolve(link, { trace }) {
  let last;
  for (let round = 0; round < 3; round++) {
    try {
      return await once(link, trace, 0, round > 0);
    } catch (e) {
      last = e;
      if (![419, 422, 429].includes(e?.status) && e?.kind !== 'network') throw e;
      tokenCache = { value: '', at: 0 };
      if (round < 2) {
        trace.push('Dicoba ulang');
        await sleep(700 * (round + 1));
      }
    }
  }
  throw last;
}
