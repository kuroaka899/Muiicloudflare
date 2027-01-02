// Cloudflare Turnstile: verifikasi token + "pass" bertanda tangan (stateless, cocok untuk Vercel).
// Env yang dibutuhkan:
//   TURNSTILE_SITE_KEY   (publik, dikirim ke browser lewat GET /api/verify)
//   TURNSTILE_SECRET_KEY (rahasia, hanya di server)
// Kalau salah satu kosong, captcha otomatis nonaktif (berguna untuk dev lokal).
import crypto from 'node:crypto';

const PASS_TTL_MS = 10 * 60 * 1000; // setelah lolos captcha, bebas bypass 10 menit

export const siteKey = () => process.env.TURNSTILE_SITE_KEY || '';
export const enabled = () => Boolean(process.env.TURNSTILE_SECRET_KEY && process.env.TURNSTILE_SITE_KEY);

function sign(payload) {
  return crypto.createHmac('sha256', process.env.TURNSTILE_SECRET_KEY).update(payload).digest('base64url');
}

export function issuePass() {
  const exp = String(Date.now() + PASS_TTL_MS);
  return { pass: `${exp}.${sign(exp)}`, expiresIn: PASS_TTL_MS };
}

export function verifyPass(pass) {
  if (!enabled()) return true;
  if (typeof pass !== 'string') return false;
  const [exp, sig] = pass.split('.');
  if (!exp || !sig || Number(exp) < Date.now()) return false;
  const good = sign(exp);
  const a = Buffer.from(sig);
  const b = Buffer.from(good);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export async function verifyToken(token, ip) {
  if (!token || typeof token !== 'string' || token.length > 2048) return false;
  const form = new URLSearchParams({ secret: process.env.TURNSTILE_SECRET_KEY, response: token });
  if (ip && ip !== 'anon') form.append('remoteip', ip);
  try {
    const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(10_000),
    });
    const data = await r.json();
    return data.success === true;
  } catch {
    return false;
  }
}
