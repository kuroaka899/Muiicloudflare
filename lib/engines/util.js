// Helper bersama untuk semua engine tambahan di folder ini.
import https from 'node:https';
import zlib from 'node:zlib';

export const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const MESSAGES = {
  bad_input: 'Format link-nya belum pas, cek lagi ya.',
  not_found: 'Link-nya nggak ditemukan, mungkin udah dihapus.',
  expired: 'Sesi link ini udah kedaluwarsa, coba bypass lagi dari link awalnya.',
  need_human: 'Situs ini minta verifikasi manusia. Buka link-nya langsung lalu selesaikan verifikasinya ya.',
  ip_blocked: 'Situsnya lagi nolak permintaan dari server Muui, coba lagi beberapa saat.',
  service_down: 'Situs shortlink-nya lagi down, coba lagi nanti.',
  network: 'Nggak bisa nyambung ke situs shortlink-nya, coba lagi sebentar.',
  timeout: 'Prosesnya kelamaan, coba lagi sebentar ya.',
  parse_changed: 'Tampilan situsnya berubah, jadi link tujuannya belum kebaca.',
  stuck_hop: 'Link ini mentok di situs perantara, jadi link akhirnya belum kebaca. Coba lagi sebentar ya.',
  not_supported: 'Platform ini belum bisa ditembus sekarang, coba lagi nanti ya.',
};

export class EngineError extends Error {
  constructor(kind, detail) {
    super(MESSAGES[kind] || 'Bypass gagal, coba lagi.');
    this.kind = kind;
    this.detail = detail ? String(detail).replace(/\s+/g, ' ').trim().slice(0, 200) : '';
  }
}
export const fail = (kind, detail) => {
  throw new EngineError(kind, detail);
};

export const hostOf = (u) => {
  try {
    return new URL(u).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
};
export const isHost = (u, domain) => {
  const h = hostOf(u);
  return h === domain || h.endsWith('.' + domain);
};
export const isHttp = (u) => /^https?:\/\/[^/]/i.test(String(u || ''));
export const unescapeHtml = (s) =>
  String(s ?? '')
    .replace(/&amp;/g, '&')
    .replace(/&#0?38;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'");
export const isChallenge = (html) =>
  /<title>\s*Just a moment|__cf_chl_opt|cf-browser-verification/i.test(String(html || ''));

// Alamat lokal/privat tidak boleh diakses server.
export function isPrivateUrl(u) {
  let h;
  try {
    h = new URL(u).hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  } catch {
    return true;
  }
  if (!h || h === 'localhost' || /\.(localhost|local|internal)$/.test(h) || h.includes(':')) return true;
  const m = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(h);
  if (!m) return !h.includes('.');
  const a = +m[1];
  const b = +m[2];
  return (
    a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || (a === 198 && (b === 18 || b === 19))
  );
}

export async function request(url, opt = {}) {
  if (isPrivateUrl(url)) fail('bad_input', 'alamat tidak diizinkan');
  let res;
  let text;
  try {
    res = await fetch(url, {
      method: opt.method || 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(opt.timeout || 15_000),
      headers: { 'user-agent': UA, accept: '*/*', ...(opt.headers || {}) },
      body: opt.body,
    });
    text = await readText(res, opt.maxBytes || 1024 * 1024);
  } catch (e) {
    fail(e?.name === 'TimeoutError' ? 'timeout' : 'network', e?.cause?.code || e?.message);
  }
  return {
    status: res.status,
    headers: res.headers,
    setCookie: res.headers.getSetCookie?.() || [],
    location: res.headers.get('location') || '',
    text,
  };
}

// Penyimpan cookie sederhana, dipisah per domain.
export function cookieJar() {
  const store = new Map();
  return {
    save(url, lines = []) {
      const host = hostOf(url);
      const mine = store.get(host) || new Map();
      for (const line of lines) {
        const pair = line.split(';')[0];
        const i = pair.indexOf('=');
        if (i > 0) mine.set(pair.slice(0, i).trim(), pair.slice(i + 1).trim());
      }
      store.set(host, mine);
    },
    header(url) {
      const mine = store.get(hostOf(url));
      return mine?.size ? [...mine].map(([k, v]) => `${k}=${v}`).join('; ') : '';
    },
  };
}

// base64 -> URL, atau null kalau isinya bukan link.
export function decodeUrl(value) {
  const raw = String(value || '').trim();
  if (raw.length < 12 || !/^[A-Za-z0-9+/_-]+={0,2}$/.test(raw)) return null;
  const out = Buffer.from(raw, 'base64').toString('utf8').trim();
  return /^https?:\/\/[^\s"'<>\uFFFD]+$/i.test(out) ? out : null;
}

// Melempar error yang sesuai untuk status HTTP yang gagal.
export function checkStatus(r, where = '') {
  if (r.status === 404 || r.status === 410) fail('not_found');
  if (isChallenge(r.text)) fail('need_human', 'halaman verifikasi Cloudflare');
  if (r.status === 401 || r.status === 403 || r.status === 429) fail('ip_blocked', `${where} http ${r.status}`);
  if (r.status >= 500) fail('service_down', `${where} http ${r.status}`);
  if (r.status >= 400) fail('parse_changed', `${where} http ${r.status}`);
}

async function readText(res, max) {
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks = [];
  let size = 0;
  while (size < max) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.length;
  }
  reader.cancel().catch(() => {});
  return Buffer.concat(chunks).toString('utf8');
}

// Buka halaman persis seperti browser membuka link (header navigasi lengkap).
// fetch() bawaan Node menandai dirinya sebagai "cors", dan sebagian situs membalas beda karena itu.
const CH = '"Chromium";v="140", "Google Chrome";v="140", "Not?A_Brand";v="24"';
export function browserOpen(url, { referer = '', cookie = '', mobile = true, method = 'GET', body = '', headers = {}, timeout = 12_000, maxBytes = 1024 * 1024 } = {}) {
  const u = new URL(url);
  if (u.protocol === 'http:') u.protocol = 'https:';
  if (isPrivateUrl(u.href)) return Promise.reject(new EngineError('bad_input', 'alamat tidak diizinkan'));
  const site = !referer ? 'none' : hostOf(referer) === hostOf(u.href) ? 'same-origin' : 'cross-site';
  return new Promise((resolve, reject) => {
    const bad = (e) => reject(new EngineError(e?.message === 'timeout' ? 'timeout' : 'network', `${u.hostname} ${e?.code || e?.message}`));
    const req = https.request(
      u,
      {
        method,
        headers: {
          'sec-ch-ua': CH,
          'sec-ch-ua-mobile': mobile ? '?1' : '?0',
          'sec-ch-ua-platform': mobile ? '"Android"' : '"Windows"',
          'upgrade-insecure-requests': '1',
          'user-agent': mobile
            ? 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36'
            : 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36',
          accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
          'sec-fetch-site': site,
          'sec-fetch-mode': 'navigate',
          'sec-fetch-user': '?1',
          'sec-fetch-dest': 'document',
          ...(referer ? { referer } : {}),
          'accept-encoding': 'gzip, deflate, br',
          'accept-language': 'id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7',
          ...(cookie ? { cookie } : {}),
          ...(body ? { 'content-length': Buffer.byteLength(body) } : {}),
          ...headers,
        },
      },
      (res) => {
        const enc = String(res.headers['content-encoding'] || '');
        const un = /br/.test(enc) ? zlib.createBrotliDecompress() : /gzip|deflate/.test(enc) ? zlib.createUnzip() : null;
        const src = un ? res.pipe(un) : res;
        const chunks = [];
        let size = 0;
        const done = () =>
          resolve({
            status: res.statusCode,
            headers: res.headers,
            setCookie: res.headers['set-cookie'] || [],
            location: res.headers.location || '',
            text: Buffer.concat(chunks).toString('utf8'),
          });
        src.on('data', (c) => {
          chunks.push(c);
          size += c.length;
          if (size >= maxBytes) { done(); req.destroy(); }
        });
        src.on('end', done);
        src.on('error', (e) => (size ? done() : bad(e)));
        res.on('error', bad);
      },
    );
    req.on('error', bad);
    req.setTimeout(timeout, () => req.destroy(new Error('timeout')));
    req.end(body || undefined);
  });
}

// Dipakai SFL: butuh HTTP/1.1 dan akses langsung ke Set-Cookie.
const agent = new https.Agent({ keepAlive: true, maxSockets: 8 });
function httpsOnce(url, opt) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const body = opt.body ? Buffer.from(opt.body) : null;
    const req = https.request(
      {
        agent,
        family: 4,
        hostname: u.hostname,
        port: u.port || 443,
        servername: u.hostname,
        method: opt.method || 'GET',
        path: u.pathname + u.search,
        headers: {
          'user-agent': UA,
          host: u.host,
          accept: '*/*',
          ...(opt.headers || {}),
          ...(body ? { 'content-type': 'application/json', 'content-length': body.length } : {}),
        },
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('error', reject);
        res.on('end', () =>
          resolve({
            status: res.statusCode,
            headers: res.headers,
            setCookie: res.headers['set-cookie'] || [],
            text: Buffer.concat(chunks).toString('utf8'),
          }),
        );
      },
    );
    req.on('error', reject);
    req.setTimeout(12_000, () => req.destroy(new Error('timeout')));
    req.end(body || undefined);
  });
}
export async function httpsRequest(url, opt = {}) {
  if (!/^https:/i.test(url) || isPrivateUrl(url)) fail('parse_changed', 'alamat tidak valid');
  let last;
  for (let i = 0; i < 2; i++) {
    try {
      return await httpsOnce(url, opt);
    } catch (e) {
      last = e;
      await sleep(250);
    }
  }
  return fail('network', last?.code || last?.message);
}

// Cek singkat halaman tujuan (status + judul). Gagal cek bukan berarti bypass gagal.
export async function probe(url) {
  const out = { final_url_status: 'unknown', final_response_code: null, destination_title: null };
  try {
    let cur = url;
    for (let i = 0; i < 5; i++) {
      const r = await request(cur, { timeout: 6000, maxBytes: 96 * 1024, headers: { accept: 'text/html,*/*;q=0.8' } });
      if (r.status >= 300 && r.status < 400 && r.location) {
        cur = new URL(r.location, cur).toString();
        continue;
      }
      out.final_response_code = r.status;
      out.final_url_status =
        r.status < 400 ? 'reachable'
        : [401, 403, 429].includes(r.status) ? 'restricted'
        : [404, 410].includes(r.status) ? 'missing'
        : 'unreachable';
      const t = /html/i.test(r.headers.get('content-type') || '') && /<title[^>]*>([^<]{1,300})<\/title>/i.exec(r.text);
      if (t && r.status < 400) out.destination_title = unescapeHtml(t[1]).replace(/\s+/g, ' ').trim() || null;
      break;
    }
  } catch {
    // biarkan "unknown"
  }
  return out;
}
