// API bypass.vip (https://bypass.vip) sebagai cadangan.
// API gratisnya (/bypass) sudah ditutup: balasannya tetap "success" tapi isinya pengumuman, bukan link.
// Jadi yang dipakai endpoint premium, aktif hanya kalau env BYPASSVIP_API_KEY diisi.
import { fail, isHttp, request } from './util.js';

const API = 'https://api.bypass.vip/premium';
const key = () => (process.env.BYPASSVIP_API_KEY || '').trim();
export const enabled = () => Boolean(key());

// Pengumuman/iklan dari API-nya, bukan hasil bypass
const NOTICE = /free api|shut ?down|leechers|bypass\.vip\/discord/i;

export async function resolve(link, { trace, fresh, timeout = 25_000, allowText = false }) {
  if (!enabled()) fail('not_supported', 'BYPASSVIP_API_KEY belum diisi');
  const r = await request(`${API}/${fresh ? 'refresh' : 'bypass'}?url=${encodeURIComponent(link)}`, {
    headers: { accept: 'application/json', 'x-api-key': key() },
    timeout,
  });
  if (r.status === 401 || r.status === 403) fail('not_supported', 'API key bypass.vip ditolak');
  if (r.status === 429) fail('ip_blocked', 'bypass.vip http 429');
  let j = null;
  try { j = JSON.parse(r.text); } catch { /* bukan json */ }
  const out = typeof j?.result === 'string' ? j.result.trim() : '';
  if (j?.status !== 'success' || !out || NOTICE.test(out)) {
    fail('parse_changed', `bypass.vip: ${String(j?.message || out || `http ${r.status}`).slice(0, 120)}`);
  }
  if (!/\s/.test(out) && isHttp(out)) {
    trace.push('Link tujuan didapat dari bypass.vip');
    return { url: out };
  }
  if (allowText) {
    trace.push('Isi paste didapat dari bypass.vip');
    return { text: out };
  }
  return fail('parse_changed', 'bypass.vip tidak membalas link');
}
