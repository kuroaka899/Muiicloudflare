// Sfl.gl (SafelinkU): lewatin halaman iklan + countdown, langsung ke URL tujuan.
// Diadaptasi dari sflGl v2.0 (VenzioLûx) ke format engine Muui: balasannya { url },
// errornya EngineError berbahasa Indonesia, dan tidak ada link saluran apa pun di sini.
// Kalau sfl.gl kena Cloudflare challenge (atau koneksinya putus), alias yang sama
// otomatis dicoba lewat host mirror khaddavi.net lalu safelinku.com.
// Chain aslinya tetap dipakai: redirect.php -> token anti-bot -> verify -> go -> tujuan.
import crypto from 'node:crypto';
import { EngineError, fail, hostOf, isHttp, isPrivateUrl, sleep } from './util.js';

const UA =
  'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Mobile Safari/537.36';
const MAX_HOPS = 15;
const MAX_BYTES = 1024 * 1024;
const REQUEST_MS = 15_000;
const MIRRORS = ['https://khaddavi.net', 'https://safelinku.com'];

class CookieJar {
  constructor() {
    this.cookies = new Map();
  }
  setFromHeaders(headers) {
    const list =
      typeof headers.getSetCookie === 'function'
        ? headers.getSetCookie()
        : headers.get('set-cookie')
          ? [headers.get('set-cookie')]
          : [];
    for (const raw of list) {
      if (!raw) continue;
      const pair = raw.split(';')[0].trim();
      const i = pair.indexOf('=');
      if (i > 0) this.cookies.set(pair.slice(0, i).trim(), pair.slice(i + 1).trim());
    }
  }
  header() {
    return [...this.cookies.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
  }
  get(name) {
    return this.cookies.get(name);
  }
}

// Header x-* dari server gateway harus dibawa ke request berikutnya.
class HeaderJar {
  constructor() {
    this.map = new Map();
  }
  absorb(headers) {
    for (const [k, v] of headers.entries()) {
      if (['x-session', 'x-dl', 'x-vt', 'x-referer'].includes(k.toLowerCase())) {
        this.map.set(k.toLowerCase(), v);
      }
    }
  }
  toObject() {
    const out = {};
    for (const [k, v] of this.map.entries()) {
      out[k.replace(/(^|-)([a-z])/g, (_, p, c) => p + c.toUpperCase())] = v;
    }
    return out;
  }
}

// Badan respons dibaca sampai habis dan TIDAK di-cancel: sesi SafelinkU terikat
// IP, jadi koneksi ke gateway harus bisa dipakai ulang (keep-alive) supaya IP-nya
// tidak ganti di tengah chain. Cancel di tengah jalan bikin request berikutnya
// membuka koneksi baru, IP berubah, dan server membalas 419 Page expired.
async function readText(res) {
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks = [];
  let size = 0;
  let finished = false;
  try {
    while (size < MAX_BYTES) {
      const { done, value } = await reader.read();
      if (done) {
        finished = true;
        break;
      }
      chunks.push(value);
      size += value.length;
    }
  } catch {
    // Badan respons kepotong di tengah: pakai yang sudah kebaca saja.
  }
  if (!finished) reader.cancel().catch(() => {});
  return Buffer.concat(chunks).toString('utf8');
}

// fetch manual: cookie + header x-* dibawa terus, redirect diikuti sendiri,
// alamat privat ditolak, dan tiap request dibatasi sisa waktu engine.
async function fetchWithJar(url, options, jar, xJar, deadline) {
  let currentUrl = url;
  let method = options.method || 'GET';
  let body = options.body;
  const reqHeaders = {
    'User-Agent': UA,
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7',
    'Accept-Encoding': 'gzip, deflate',
    ...(options.headers || {}),
  };
  for (let hop = 0; ; hop++) {
    if (isPrivateUrl(currentUrl)) fail('bad_input', 'alamat tidak diizinkan');
    const left = deadline - Date.now();
    if (left <= 0) fail('timeout');
    const cookie = jar.header();
    if (cookie) reqHeaders.Cookie = cookie;
    Object.assign(reqHeaders, xJar.toObject());
    let response;
    try {
      response = await fetch(currentUrl, {
        method,
        headers: reqHeaders,
        body,
        redirect: 'manual',
        signal: AbortSignal.timeout(Math.min(REQUEST_MS, left)),
      });
    } catch (e) {
      const timedOut = e?.name === 'TimeoutError' || e?.name === 'AbortError';
      fail(timedOut ? 'timeout' : 'network', e?.cause?.code || e?.message);
    }
    jar.setFromHeaders(response.headers);
    xJar.absorb(response.headers);
    const location = response.headers.get('location');
    if (response.status >= 300 && response.status < 400 && location && hop < MAX_HOPS) {
      await readText(response); // habiskan body biar koneksinya bisa dipakai ulang
      reqHeaders.Referer = currentUrl;
      currentUrl = new URL(location, currentUrl).href;
      method = 'GET';
      body = undefined;
      delete reqHeaders['Content-Type'];
      delete reqHeaders['Content-Length'];
      continue;
    }
    return {
      status: response.status,
      headers: response.headers,
      url: currentUrl,
      text: await readText(response),
    };
  }
}

function sessionToken(rawXsrfCookie) {
  let unquoted = rawXsrfCookie;
  try {
    unquoted = decodeURIComponent(rawXsrfCookie);
  } catch {
    // Cookie-nya bukan persen-encoding yang valid, pakai apa adanya.
  }
  const dummyFp = crypto
    .createHash('sha256')
    .update('webgl:dummy||audio:12.34||canvas:abc||fonts:20||system:8CPU,8GB||env:Asia/Jakarta')
    .digest('hex');
  const suffix = '#' + Buffer.from(dummyFp).toString('base64');
  const base = unquoted.length > 128 ? unquoted.slice(0, 128) : unquoted;
  return base.slice(0, 128 - suffix.length) + suffix;
}

function detectSafelink(html) {
  const form = html.match(/<form[^>]+action=["']([^"']+)["'][^>]*>([\s\S]*?)<\/form>/i);
  const ray = html.match(/name=["']ray_id["']\s+value=["']([^"']+)["']/i);
  const alias = html.match(/name=["']alias["']\s+value=["']([^"']+)["']/i);
  if (!form || !ray) return null;
  return { action: form[1], rayId: ray[1], alias: alias ? alias[1] : null };
}

function extractDestination(html) {
  const patterns = [
    /window\.location\.href\s*=\s*["']([^"']+)["']/i,
    /window\.location\.replace\(\s*["']([^"']+)["']\s*\)/i,
    /location\.href\s*=\s*["']([^"']+)["']/i,
    /location\.replace\(\s*["']([^"']+)["']\s*\)/i,
    /window\.location\s*=\s*["']([^"']+)["']/i,
    /<meta[^>]+http-equiv=["']refresh["'][^>]+content=["'][^"']*url=([^"']+)["']/i,
  ];
  for (const re of patterns) {
    const m = html.match(re);
    if (!m) continue;
    const u = m[1]
      .replace(/\\\//g, '/')
      .replace(/\\u0026/g, '&')
      .replace(/&amp;/g, '&')
      .replace(/\\u003d/g, '=')
      .replace(/\\u003f/g, '?');
    if (/^https?:\/\//i.test(u)) return u;
  }
  return null;
}

function isFinalDestination(url) {
  if (!isHttp(url) || isPrivateUrl(url)) return false;
  if (/sfl\.gl|safelinku|khaddavi|comun\.id|cloudflare|challenge/i.test(url)) return false;
  if (/\/ready\/go|\/redirect\.php|\/api\//i.test(url)) return false;
  return true;
}

// Tujuan boleh berupa sfl.gl lain (link bertingkat): engine index yang nerusin.
const isReturnable = (url) => isFinalDestination(url) || (isHttp(url) && hostOf(url) === 'sfl.gl');

function isChallenge(status, headers, html) {
  if (status === 403 || status === 429 || status === 503) return true;
  if (headers.get('cf-mitigated')) return true;
  const sample = String(html || '').slice(0, 4000);
  return /<title>\s*Just a moment\.\.\.\s*<\/title>|cf-browser-verification|cf_chl_opt|Enable JavaScript and cookies to continue/i.test(
    sample,
  );
}

function parseJson(text, step, status) {
  // 419 = sesi ditolak server (Page expired). Di browser aslinya halaman dimuat
  // ulang; di sini chain-nya diulang dari awal dengan sesi fresh (lihat resolve).
  if (status === 419) fail('expired', `sesi SafelinkU ditolak server di langkah ${step} (419 Page expired)`);
  try {
    return JSON.parse(text);
  } catch {
    fail('parse_changed', `${step} membalas http ${status}, bukan JSON`);
  }
}

// Satu putaran chain SafelinkU dari halaman shortlink yang sudah kebuka.
async function bypassSafelink(shortUrl, html, jar, { trace, deadline }) {
  const xJar = new HeaderJar();
  const sl = detectSafelink(html);
  if (!sl) return null;

  const parsedAction = new URL(sl.action, shortUrl);
  const gateway = `${parsedAction.protocol}//${parsedAction.host}`;
  const aliasParam = sl.alias ? `&alias=${encodeURIComponent(sl.alias)}` : '';
  const redirectUrl = `${gateway}/redirect.php?ray_id=${encodeURIComponent(sl.rayId)}${aliasParam}`;

  const r2 = await fetchWithJar(redirectUrl, { headers: { Referer: shortUrl } }, jar, xJar, deadline);
  let referer = r2.url;
  trace.push(`Chain SafelinkU jalan lewat ${hostOf(gateway)}: redirect -> verify -> go`);

  const apiHeaders = () => {
    const xTok = jar.get('XSRF-TOKEN');
    const h = {
      Origin: gateway,
      Referer: referer,
      'Content-Type': 'application/json',
      Accept: '*/*',
      'X-Requested-With': 'XMLHttpRequest',
      'ngrok-skip-browser-warning': 'true',
      'Idempotency-Key': crypto.randomUUID(),
      'Sec-Fetch-Site': 'same-origin',
      'Sec-Fetch-Mode': 'cors',
      'Sec-Fetch-Dest': 'empty',
    };
    if (xTok) h['X-Token-Auth'] = sessionToken(xTok);
    return h;
  };
  const post = (path, payload) =>
    fetchWithJar(
      `${gateway}${path}`,
      { method: 'POST', headers: apiHeaders(), body: JSON.stringify(payload) },
      jar,
      xJar,
      deadline,
    );

  let xsrf = jar.get('XSRF-TOKEN');
  if (!xsrf) fail('parse_changed', 'sesi SafelinkU tidak memberi token XSRF');

  const s1 = await post('/api/session', { _token: sessionToken(xsrf) });
  if (s1.status === 419) {
    fail('expired', 'sesi SafelinkU ditolak server di langkah session (419 Page expired)');
  }
  referer = s1.url;
  let sessionData = null;
  try {
    sessionData = JSON.parse(s1.text);
  } catch {
    // Balasan session bukan JSON tidak selalu fatal; verify yang menentukan.
  }
  if (sessionData?.captcha || sessionData?.passcode) {
    fail('need_human', 'link ini minta captcha/passcode di halaman SafelinkU');
  }
  // step 2 = halaman kedua: browser langsung ke tombol Go, tanpa verify lagi.
  const step2 = sessionData?.step === 2;

  if (!step2) {
  await sleep(800);
  const v = await post('/api/verify', { _a: 0 });
  const vData = parseJson(v.text, 'verify', v.status);
  if (!vData.target) fail('parse_changed', 'verify tidak memberi target');
  referer = v.url;

  let targetUrl = vData.target;
  if (!/^https?:\/\//i.test(targetUrl)) {
    targetUrl = gateway + (targetUrl.startsWith('/') ? '' : '/') + targetUrl;
  }

  const r3 = await fetchWithJar(targetUrl, { headers: { Referer: referer } }, jar, xJar, deadline);
  referer = r3.url;

  const directFinal = extractDestination(r3.text);
  if (directFinal && isReturnable(directFinal)) return { destination: directFinal };

  await sleep(1000);
  xsrf = jar.get('XSRF-TOKEN') || xsrf;
  const s2 = await post('/api/session', { _token: sessionToken(xsrf) });
  if (s2.status === 419) {
    fail('expired', 'sesi SafelinkU ditolak server di langkah session kedua (419 Page expired)');
  }
  referer = s2.url;
  }

  await sleep(1500);
  const key = Math.floor(Math.random() * 1000);
  const size = `${(1920 + key) * 2}.${(1080 + key) * 2}`;
  const go = await post('/api/go', { key, size, ado: null });
  const goData = parseJson(go.text, 'go', go.status);
  let readyUrl = goData.url;
  if (!readyUrl) {
    const d = extractDestination(go.text);
    if (d && isReturnable(d)) return { destination: d };
    fail('parse_changed', 'go tidak memberi URL tujuan');
  }
  if (!/^https?:\/\//i.test(readyUrl)) readyUrl = new URL(readyUrl, gateway).href;
  try {
    const readyOrigin = new URL(readyUrl).origin;
    const gatewayOrigin = new URL(gateway).origin;
    if (/sfl\.gl/i.test(readyOrigin) && readyOrigin !== gatewayOrigin) {
      const swapped = new URL(readyUrl);
      readyUrl = `${gatewayOrigin}${swapped.pathname}${swapped.search}`;
    }
  } catch {
    // readyUrl sudah dicek bentuknya di atas; kalau tetap aneh, fetch berikutnya yang menolak.
  }
  referer = go.url;

  const r6 = await fetchWithJar(
    readyUrl,
    {
      headers: {
        Referer: referer,
        'Sec-Fetch-Site': 'cross-site',
        'Sec-Fetch-Mode': 'navigate',
        'Sec-Fetch-Dest': 'document',
      },
    },
    jar,
    xJar,
    deadline,
  );

  const finalFromReady = extractDestination(r6.text);
  if (finalFromReady && isReturnable(finalFromReady)) return { destination: finalFromReady };
  if (isFinalDestination(readyUrl)) return { destination: readyUrl };
  fail('parse_changed', 'halaman akhir SafelinkU tidak memberi tujuan');
}

function aliasOf(link) {
  const parts = new URL(link).pathname.split('/').filter(Boolean);
  const raw = parts.length ? parts[parts.length - 1] : '';
  let alias = raw;
  try {
    alias = decodeURIComponent(raw);
  } catch {
    // biarkan apa adanya, validasi di bawah yang memutuskan
  }
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(alias)) fail('bad_input', 'kode link sfl.gl kosong atau tidak valid');
  return alias;
}

// Error mana yang paling jujur dilaporkan kalau semua host gagal.
function pickError(errors) {
  const by = (kind, reached) =>
    errors.find((e) => e.kind === kind && (reached === undefined || Boolean(e.reachedForm) === reached));
  return (
    by('parse_changed', true) || // form ketemu tapi chain berubah: link-nya ada
    by('expired') || // sesi ditolak server (419) walau sudah diulang
    by('not_found') ||
    by('need_human') ||
    by('ip_blocked') ||
    by('service_down') ||
    by('timeout') ||
    by('network') ||
    errors[0] ||
    new EngineError('parse_changed')
  );
}

export async function resolve(link, { trace = [], deadline = Date.now() + 45_000 } = {}) {
  const alias = aliasOf(link);
  const inputHost = hostOf(link);
  const first =
    inputHost === 'khaddavi.net'
      ? 'https://khaddavi.net'
      : inputHost === 'safelinku.com'
        ? 'https://safelinku.com'
        : 'https://sfl.gl';
  const hosts = [...new Set([first, ...MIRRORS, 'https://sfl.gl'])];

  // Dua putaran maksimal, putaran kedua cuma kalau semuanya gagal koneksi.
  for (let round = 0; round < 2; round++) {
    const errors = [];
    for (const host of hosts) {
      // Sesi yang ditolak (419) diulang dari awal pakai sesi fresh, maksimal
      // 3x per host: di browser aslinya pun halamannya dimuat ulang.
      for (let attempt = 0; attempt < 3; attempt++) {
        if (Date.now() >= deadline) break;
        const candidate = `${host}/${encodeURIComponent(alias)}`;
        const jar = new CookieJar();
        let reachedForm = false;
        try {
          const page = await fetchWithJar(candidate, {}, jar, new HeaderJar(), deadline);
          if (page.status === 404) {
            trace.push(`${hostOf(host)} bilang link-nya tidak ada`);
            errors.push(new EngineError('not_found', 'sfl.gl link not found or already removed'));
            break;
          }
          if (isChallenge(page.status, page.headers, page.text)) {
            trace.push(`${hostOf(host)} kena Cloudflare challenge, coba host berikutnya`);
            errors.push(new EngineError('need_human', `Cloudflare challenge di ${hostOf(host)}`));
            break;
          }
          if (page.status !== 200) {
            trace.push(`${hostOf(host)} membalas http ${page.status}, coba host berikutnya`);
            errors.push(
              new EngineError(page.status >= 500 ? 'service_down' : 'ip_blocked', `${hostOf(host)} http ${page.status}`),
            );
            break;
          }
          if (!detectSafelink(page.text)) {
            trace.push(`Form SafelinkU tidak ketemu di ${hostOf(host)}, coba host berikutnya`);
            errors.push(new EngineError('parse_changed', `form tidak ketemu di ${hostOf(host)}`));
            break;
          }
          reachedForm = true;
          if (attempt === 0) trace.push(`Link sfl.gl/${alias} dibuka lewat ${hostOf(host)}`);
          const res = await bypassSafelink(candidate, page.text, jar, { trace, deadline });
          if (!res || !isReturnable(res.destination)) {
            fail('parse_changed', 'tujuan dari SafelinkU tidak valid');
          }
          trace.push(`Link tujuan didapat (${hostOf(res.destination)})`);
          return { url: res.destination };
        } catch (e) {
          const err = e instanceof EngineError ? e : new EngineError('parse_changed', e?.message);
          if (err.kind === 'bad_input') throw err;
          err.reachedForm = reachedForm;
          if (err.kind === 'expired' && attempt < 2 && deadline - Date.now() > 12_000) {
            trace.push(`Sesi lewat ${hostOf(host)} ditolak server (419), ulang pakai sesi fresh (${attempt + 2}/3)`);
            await sleep(500);
            continue;
          }
          errors.push(err);
          trace.push(`Lewat ${hostOf(host)} belum bisa: ${err.message}`);
          break;
        }
      }
    }
    const chosen = pickError(errors);
    const allNetwork = errors.length && errors.every((e) => ['network', 'timeout'].includes(e.kind));
    if (round === 0 && allNetwork && deadline - Date.now() > 20_000) {
      trace.push('Koneksi ke semua host putus, coba sekali lagi dari awal');
      await sleep(600);
      continue;
    }
    throw chosen;
  }
  fail('network');
}
