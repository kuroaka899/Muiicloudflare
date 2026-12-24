import { enabled, siteKey, issuePass, verifyToken } from '../lib/turnstile.js';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');

  // GET: kasih tahu frontend apakah captcha aktif + site key (publik)
  if (req.method === 'GET') {
    return res.status(200).json({ enabled: enabled(), siteKey: enabled() ? siteKey() : '' });
  }

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ success: false });
  }

  if (!enabled()) return res.status(200).json({ success: true, pass: '', expiresIn: 0 });

  const body = typeof req.body === 'string' ? safeJson(req.body) : req.body || {};
  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'anon';

  const ok = await verifyToken(body.token, ip);
  if (!ok) return res.status(403).json({ success: false, error: 'Verifikasi gagal, coba lagi.' });

  return res.status(200).json({ success: true, ...issuePass() });
}

function safeJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return {};
  }
}
