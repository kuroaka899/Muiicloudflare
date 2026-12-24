import { bypass, detectPlatform } from '../lib/scraper.js';
import { describe, findEngine, runEngine } from '../lib/engines/index.js';
import { verifyPass } from '../lib/turnstile.js';

// Rate limit sederhana per instance (bukan pengganti rate limit beneran)
const hits = new Map();
const WINDOW_MS = 60_000;
const MAX_PER_WINDOW = 12;

function limited(ip) {
  const now = Date.now();
  const list = (hits.get(ip) || []).filter((t) => now - t < WINDOW_MS);
  list.push(now);
  hits.set(ip, list);
  return list.length > MAX_PER_WINDOW;
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');

  if (req.method === 'GET' && req.query?.detect) {
    const target = String(req.query.detect);
    const native = findEngine(target);
    return res.status(200).json(native ? describe(native.engine) : detectPlatform(target));
  }

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ status: 'error', error: { message: 'Method not allowed' } });
  }

  // Wajib lolos Cloudflare Turnstile (pass dari /api/verify). Nonaktif kalau env belum diisi.
  if (!verifyPass(req.headers['x-muui-pass'])) {
    return res.status(403).json({
      status: 'error',
      error: { code: 'CAPTCHA_REQUIRED', message: 'Verifikasi dulu ya.' },
    });
  }

  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'anon';
  if (limited(ip)) {
    return res.status(429).json({
      status: 'error',
      error: { code: 'RATE_LIMITED', message: 'Terlalu banyak request, tunggu sebentar ya.' },
    });
  }

  const body = typeof req.body === 'string' ? safeJson(req.body) : req.body || {};
  const url = String(body.url || '').trim();
  if (!url || url.length > 2048) {
    return res.status(400).json({
      status: 'error',
      error: { code: 'INVALID_URL', message: 'Masukkan link yang valid.' },
    });
  }

  try {
    // Platform di lib/engines punya engine sendiri; sisanya lewat scraper lama.
    const native = findEngine(url);
    if (native) {
      return res.status(200).json(
        await runEngine(native, { fresh: Boolean(body.fresh), resume: typeof body.resume === 'string' ? body.resume : '' }),
      );
    }

    const out = await bypass(url, {
      fresh: Boolean(body.fresh),
      timeout: 55_000, // di bawah maxDuration Vercel
      probe: true,
    });

    // Kirim data yang dipakai UI saja (trace dibatasi biar ringan)
    return res.status(200).json({
      status: out.status,
      platform: out.platform,
      result: out.result,
      redirect: { count: out.redirect?.count, history: out.redirect?.history?.slice(0, 12) },
      engine: {
        status: out.engine?.status,
        processing_time: out.engine?.processing_time,
        processing_attempts: out.engine?.processing_attempts,
        challenge: out.engine?.challenge,
        handler: out.engine?.handler,
        trace: out.engine?.trace?.slice(-20),
      },
      cache: { status: out.cache?.status },
      error: out.error,
    });
  } catch (error) {
    return res.status(500).json({
      status: 'error',
      error: { code: 'UNEXPECTED_ERROR', message: error?.message || 'Server error' },
    });
  }
}

function safeJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return {};
  }
}
