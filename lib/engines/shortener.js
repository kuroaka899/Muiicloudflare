// Pemendek URL biasa: ikuti redirect sampai keluar dari daftar pemendek.
import { checkStatus, fail, hostOf, isHost, isHttp, request, unescapeHtml } from './util.js';

export const HOSTS = [
  'bit.ly', 'tinyurl.com', 't.co', 'is.gd', 'v.gd', 'goo.gl', 't.ly', 'rebrand.ly',
  'cl.gy', 'rkns.link', 'shorter.me', 'tiny.cc', 'tinylink.onl',
];
const isShort = (u) => HOSTS.some((h) => isHost(u, h));
// t.co cuma ngasih redirect asli ke klien non-browser; ke browser isinya halaman HTML.
const PLAIN_UA = 'curl/8.5.0';

export function fromHtml(html, base) {
  const list = [
    /<meta[^>]*http-equiv=["']?refresh["']?[^>]*content=["'][^"']*url=([^"'\s>]+)/i,
    /location(?:\.href|\.replace|\.assign)?\s*[=(]\s*["'](https?:[^"']+)["']/i,
  ];
  for (const re of list) {
    const raw = re.exec(html)?.[1];
    if (!raw) continue;
    try {
      const u = new URL(unescapeHtml(raw).replace(/\\\//g, '/'), base).toString();
      if (isHttp(u) && hostOf(u) !== hostOf(base)) return u;
    } catch { /* lanjut pola berikutnya */ }
  }
  return null;
}

// is.gd & v.gd punya API resmi buat baca tujuan
async function official(link) {
  const host = ['is.gd', 'v.gd'].find((h) => isHost(link, h));
  if (!host) return null;
  const r = await request(`https://${host}/forward.php?format=json&shorturl=${encodeURIComponent(link)}`);
  try {
    const u = JSON.parse(r.text)?.url;
    return isHttp(u) ? u : null;
  } catch {
    return null;
  }
}

export async function resolve(link, { trace }) {
  if (new URL(link).pathname === '/') fail('bad_input', 'kode link kosong');
  let cur = link;
  for (let i = 0; i < 8; i++) {
    let next = await official(cur).catch(() => null);
    if (!next) {
      const r = await request(cur, { headers: { 'user-agent': PLAIN_UA } });
      if (r.status >= 300 && r.status < 400 && r.location) next = new URL(r.location, cur).toString();
      else {
        checkStatus(r, hostOf(cur));
        next = fromHtml(r.text, cur);
      }
    }
    if (!next) fail('parse_changed', `${hostOf(cur)} tidak mengalihkan ke mana-mana`);
    trace.push(`${hostOf(cur)} -> ${hostOf(next)}`);
    // Redirect ke beranda pemendeknya sendiri = kode link tidak ada
    if (hostOf(next) === hostOf(cur) && new URL(next).pathname === '/') fail('not_found');
    if (!isShort(next)) return { url: next };
    cur = next;
  }
  return fail('parse_changed', 'terlalu banyak redirect');
}
