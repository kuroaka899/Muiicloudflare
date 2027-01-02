// Sub2Unlock.io & Sub4Unlock.io: langsung ke link akhir, bukan ke situs perantara.
//
// Alur situsnya: link dibuka -> dilempar ke blog perantara. Blog mana & isinya tergantung pengunjung
// datang dari mana (YouTube, Google, atau langsung), dan tombol tujuannya (a.get-link) bisa nempel di
// halaman blog itu, bisa juga di sub2unlock.io. Jadi semua jalur dicoba dan dua-duanya dibaca.
// Blog perantara TIDAK PERNAH dianggap tujuan: kalau mentok, hasilnya gagal, bukan link yang salah.
import * as cheerio from 'cheerio';
import {
  EngineError, browserOpen, checkStatus, cookieJar, decodeUrl, fail, hostOf, isChallenge, isHost, isHttp, sleep, unescapeHtml,
} from './util.js';
import { common } from './unlock.js';

const HOSTS = ['sub2unlock.io', 'sub4unlock.io'];
// Blog perantara yang sudah ketahuan. Yang belum terdaftar tetap dideteksi otomatis.
const HOPS = ['dusarisalary.com', 'bloggingdaze.com', 'foodupe.com'];

const ASSET = /\.(?:css|js|mjs|woff2?|ttf|eot|map|ico|webmanifest)$/i;
const IMAGE = /\.(?:png|jpe?g|gif|webp|svg|xml)$/i;
const NOISE =
  /(?:^|\.)(?:fonts\.googleapis\.com|fonts\.gstatic\.com|googletagmanager\.com|google-analytics\.com|googlesyndication\.com|googleadservices\.com|doubleclick\.net|cloudflareinsights\.com|cloudflare\.com|bootstrapmade\.com|getbootstrap\.com|jsdelivr\.net|unpkg\.com|w3\.org|github\.com|popper\.js\.org|plyr\.io|swiperjs\.com|bootstraptoggle\.com|rizkyrohan\.ai\.id|schema\.org)$/i;
// Link tugas (subscribe/follow), bukan link tujuan
const TASK =
  /(?:^|\.)(?:youtube\.com|youtu\.be|instagram\.com|facebook\.com|twitter\.com|x\.com|tiktok\.com|spotify\.com|twitch\.tv|discord\.gg|t\.me|whatsapp\.com)$/i;

const ours = (u) => HOSTS.some((h) => isHost(u, h));
const isHome = (u) => new URL(u).pathname === '/';
// Redirect langsung ke sini pasti tujuan akhir
const FILES = /(?:^|\.)(?:mediafire\.com|drive\.google\.com|docs\.google\.com|mega\.nz|dropbox\.com|pixeldrain\.com|gofile\.io|krakenfiles\.com|sfile\.(?:mobi|co)|github\.com|pastebin\.com)$/i;
// Perantara: beranda blog, host yang sudah terdaftar, atau alamat yang masih membawa kode link-nya
export const isHop = (u, link) => {
  const code = new URL(link).pathname.split('/').filter(Boolean).pop() || '';
  return isHome(u) || HOPS.some((h) => isHost(u, h)) || (code.length > 3 && u.includes(code));
};

function clean(raw, base) {
  const c = unescapeHtml(raw).trim().replace(/\\u0026/g, '&').replace(/\\\//g, '/');
  if (!c || c.startsWith('#') || /^(?:javascript|mailto|data):/i.test(c)) return null;
  try {
    const u = new URL(c, base);
    return isHttp(u.href) ? u.href : null;
  } catch {
    return null;
  }
}

// Cari link tujuan di HTML. `skip` = daftar host perantara yang tidak boleh ikut kepilih.
export function pick(html, base, skip = []) {
  const usable = (u) =>
    u && !ours(u) && !HOPS.some((h) => isHost(u, h)) && !skip.some((h) => isHost(u, h)) && !ASSET.test(new URL(u).pathname);

  // 1) tombol tujuan: a.get-link, "Unlock Link", "Get Link"
  for (const m of html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const href = /\bhref=["']([^"']+)["']/i.exec(m[1])?.[1];
    if (!href) continue;
    const isBtn =
      /\bclass=["'][^"']*\bget-link\b/i.test(m[1]) || /unlock\s*link|get\s*link/i.test(m[2].replace(/<[^>]+>/g, ' '));
    const u = isBtn && clean(href, base);
    if (usable(u)) return u;
  }
  // 2) redirect / atribut data / string URL di dalam halaman
  const patterns = [
    /<meta[^>]*http-equiv=["']refresh["'][^>]*content=["'][^"']*url=([^"'\s;>]+)/gi,
    /(?:window\.location(?:\.href)?|location\.replace|location\.assign|location\.href)\s*[=(]\s*["']([^"']+)["']/gi,
    /(?:href|action|data-url|data-link|data-href|data-redirect|data-unlock|data-target)=["']([^"']+)["']/gi,
    /["'](https?:\\?\/\\?\/[^"'\s<>]+)["']/gi,
  ];
  for (const re of patterns) {
    for (const m of html.matchAll(re)) {
      const u = clean(m[1], base);
      if (!usable(u)) continue;
      const { hostname, pathname } = new URL(u);
      if (!NOISE.test(hostname) && !TASK.test(hostname) && !IMAGE.test(pathname)) return u;
    }
  }
  return null;
}

// Form "go-link" milik AdLinkFly: isi input tersembunyinya dikirim balik setelah hitungan mundur selesai.
export function goForm(html, base) {
  const $ = cheerio.load(html);
  const form = $('form')
    .filter((_, f) => $(f).attr('id') === 'go-link' || /\/links\/go\b/.test($(f).attr('action') || '') || $(f).find('[name="ad_form_data"]').length > 0)
    .first();
  if (!form.length) return null;
  const body = new URLSearchParams();
  form.find('input[name]').each((_, i) => body.append($(i).attr('name'), $(i).attr('value') || ''));
  const wait = Number(/counter_value["']?\]?\s*[:=]\s*["']?(\d+)/i.exec(html)?.[1] ?? 5);
  return {
    action: new URL(form.attr('action') || '/links/go', base).toString(),
    body: body.toString(),
    wait: Math.min(Math.max(wait, 1), 20) * 1000 + 600,
  };
}

// Tombol a.get-link: tujuannya bisa di href atau di atribut data-*, polos atau base64.
export function getLink(html, base, skip = []) {
  for (const m of html.matchAll(/<(?:a|button)\b[^>]*\bclass=["'][^"']*\bget-link\b[^"']*["'][^>]*>/gi)) {
    for (const a of m[0].matchAll(/\s(?:href|data-[\w-]+)=["']([^"']+)["']/gi)) {
      const u = decodeUrl(a[1]) || (/^https?:/i.test(a[1]) ? clean(a[1], base) : null);
      if (u && !ours(u) && !skip.some((h) => isHost(u, h))) return u;
    }
  }
  return null;
}

// Situsnya membalas beda tergantung pengunjung datang dari mana, jadi dicoba satu-satu.
const VISITORS = [
  { from: 'YouTube (HP)', referer: 'https://www.youtube.com/', mobile: true },
  { from: 'YouTube (laptop)', referer: 'https://www.youtube.com/', mobile: false },
  { from: 'langsung (HP)', referer: '', mobile: true },
  { from: 'Google (HP)', referer: 'https://www.google.com/', mobile: true },
  { from: 'langsung (laptop)', referer: '', mobile: false },
];

// Ringkasan halaman buat log, biar gampang dilacak kalau gagal.
function clues(html) {
  const n = (re) => (html.match(re) || []).length;
  const title = /<title[^>]*>([^<]{1,60})/i.exec(html)?.[1]?.trim() || '-';
  const words = ['get-link', 'locked', 'countdown', 'sub2unlock', 'sub4unlock', 'go-link', 'turnstile', 'recaptcha', 'localStorage', 'document.referrer', 'atob(', 'unlock']
    .filter((w) => html.toLowerCase().includes(w.toLowerCase()));
  return `"${title}" ${Math.round(html.length / 1024)}KB, form ${n(/<form\b/gi)}, tanda: ${words.join(' ') || 'nggak ada'}`;
}
const short = (u) => {
  const x = new URL(u);
  return hostOf(u) + (x.pathname + x.search).slice(0, 60);
};

async function tryAs(visitor, link, ctx, hops) {
  const { trace, deadline } = ctx;
  const jar = cookieJar();
  const opened = new Set();
  let cur = link;
  let referer = visitor.referer;
  let retried = false;
  let direct = null; // redirect ke alamat spesifik di luar: calon tujuan asli

  trace.push(`Coba datang dari ${visitor.from}`);
  for (let i = 0; i < 9; i++) {
    if (Date.now() + 3000 > deadline) fail('timeout');
    const r = await browserOpen(cur, { referer, cookie: jar.header(cur), mobile: visitor.mobile });
    jar.save(cur, r.setCookie);

    if (r.status >= 300 && r.status < 400 && r.location) {
      const next = new URL(r.location, cur).toString();
      const names = r.setCookie.map((c) => c.split('=')[0]).join(',');
      trace.push(`${r.status} ${short(cur)} -> ${short(next)}${names ? ` [cookie ${names}]` : ''}`);
      if (!ours(next)) {
        if (FILES.test(hostOf(next))) return next;
        if (ours(cur)) direct = isHop(next, link) ? null : next;
      }
      cur = next; // seperti browser: asal kunjungan tidak berubah saat dialihkan
      continue;
    }

    const host = hostOf(cur);
    if (r.status >= 400) {
      trace.push(`${host} membalas ${r.status}`);
      if (ours(cur)) checkStatus(r, host);
      return direct;
    }
    if (isChallenge(r.text)) fail('need_human', `${host} minta verifikasi Cloudflare`);

    const mine = ours(cur);
    if (!mine && !hops.includes(host)) hops.push(host);
    let url = getLink(r.text, cur, [host]);
    if (!url) {
      const form = goForm(r.text, cur);
      if (form) url = await submitGo(form, cur, jar, ctx, visitor);
    }
    if (!url && mine) url = pick(r.text, cur, hops);
    if (!url && !mine && !direct) {
      const c = common(r.text);
      if (c && hostOf(c) !== host && !NOISE.test(hostOf(c)) && !TASK.test(hostOf(c))) url = c;
    }
    if (url && !ours(url) && (FILES.test(hostOf(url)) || !isHop(url, link))) return url;
    trace.push(`${host}: ${clues(r.text)}`);
    if (direct && !url) return direct;

    // Jalan lanjutan: tombolnya mengarah ke perantara lain, atau ada link balik ke sub2unlock
    opened.add(cur);
    const back = [...r.text.matchAll(/https?:\\?\/\\?\/[^"'\s<>]+/gi)]
      .map((x) => clean(x[0], cur))
      .find((u) => u && ours(u) && new URL(u).pathname.length > 3 && !/^\/(?:pages|assets|cdn-cgi)\//.test(new URL(u).pathname) && !opened.has(u));
    const next = (url && !opened.has(url) && url) || (!mine && back);
    if (next) {
      referer = cur;
      cur = next;
      continue;
    }
    // Buka lagi link awalnya, kali ini "dari blog", dengan cookie yang sudah kebentuk
    if (!mine && !retried) {
      retried = true;
      referer = cur;
      cur = link;
      continue;
    }
    if (mine && /g-recaptcha|h-captcha|cf-turnstile/i.test(r.text)) fail('need_human', 'halaman minta captcha');
    return null;
  }
  return null;
}

async function submitGo(form, page, jar, { trace, deadline }, visitor) {
  if (hostOf(form.action) !== hostOf(page)) return null;
  for (let i = 0; i < 2; i++) {
    const wait = i ? 5000 : form.wait;
    if (Date.now() + wait + 4000 > deadline) fail('timeout');
    trace.push(`Nunggu hitungan mundur ${Math.round(wait / 1000)} detik`);
    await sleep(wait);
    const r = await browserOpen(form.action, {
      method: 'POST',
      referer: page,
      mobile: visitor.mobile,
      cookie: jar.header(page),
      body: form.body,
      headers: {
        accept: 'application/json, text/javascript, */*; q=0.01',
        'content-type': 'application/x-www-form-urlencoded; charset=UTF-8',
        'x-requested-with': 'XMLHttpRequest',
        'sec-fetch-mode': 'cors',
        'sec-fetch-dest': 'empty',
        origin: new URL(page).origin,
      },
    });
    jar.save(form.action, r.setCookie);
    let j = null;
    try { j = JSON.parse(r.text); } catch { /* bukan json */ }
    if (isHttp(j?.url)) return j.url;
    trace.push(`Form belum ngasih link: ${String(j?.message || `http ${r.status}`).slice(0, 80)}`);
  }
  return null;
}

export async function resolve(link, ctx) {
  const { trace } = ctx;
  const hops = [];
  let last = null;
  for (const visitor of VISITORS) {
    try {
      const url = await tryAs(visitor, link, ctx, hops);
      if (url) {
        trace.push(`Link akhir ketemu: ${hostOf(url)}`);
        return { url };
      }
      last = null;
    } catch (e) {
      if (!(e instanceof EngineError)) throw e;
      if (e.kind === 'not_found' || e.kind === 'timeout') throw e;
      trace.push(`Gagal: ${e.detail || e.message}`);
      last = e;
    }
  }
  throw last || new EngineError(hops.length ? 'stuck_hop' : 'parse_changed', hops.join(', '));
}
