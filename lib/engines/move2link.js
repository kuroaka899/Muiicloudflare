// Move2Link (move2link.co / siendu.com)
// Alur asli situs: token -> tunggu tiap langkah -> /views/track -> /views/finalize -> URL tujuan.
// Link banyak langkah bisa lebih lama dari batas waktu serverless, jadi hasil sementara
// dikembalikan sebagai { pending, resume } dan dilanjutkan oleh browser.
import { fail, hostOf, isHost, isHttp, request, sleep } from './util.js';

const API = 'https://api.move2link.com/api/v1';
const API_ROOT = 'https://api.move2link.com';
const JWT = /^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const GAP_SINGLE = 5800;
const GAP_MULTI = 12000;
const CALL_RESERVE = 6000; // jatah waktu untuk satu request setelah menunggu
const MAX_STEPS = 24;

export const isToken = (v) => typeof v === 'string' && v.length < 6000 && JWT.test(v);

const payloadOf = (token) => {
  try {
    return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8')) || {};
  } catch {
    return {};
  }
};
const decodeTo = (raw) => {
  const out = Buffer.from(String(raw).trim().replace(/ /g, '+'), 'base64').toString('utf8').trim();
  return isHttp(out) ? out : null;
};
const isM2L = (u) => isHost(u, 'move2link.co') || isHost(u, 'move2link.com');

// go.move2link.co/?to=<base64> bisa bertumpuk
function unwrap(url, trace) {
  let cur = url;
  for (let i = 0; i < 4 && isM2L(cur); i++) {
    const to = new URL(cur).searchParams.get('to');
    if (!to) break;
    const dest = decodeTo(to);
    if (!dest) fail('bad_input', 'parameter to tidak bisa dibaca');
    cur = dest;
    trace.push(`Bungkus link dibuka -> ${hostOf(cur)}`);
  }
  return cur;
}

async function api(path, method, token) {
  const r = await request(API + path, {
    method,
    headers: {
      accept: 'application/json',
      'content-type': 'application/json',
      origin: 'https://move2link.com',
      referer: 'https://move2link.com/',
    },
    body: JSON.stringify({ token, csrf_token: 'x', imps: [] }),
  });
  let j = null;
  try { j = JSON.parse(r.text); } catch { /* bukan json */ }
  const msg = String(j?.status?.error || j?.status?.message || '').trim();
  if ([400, 401, 403].includes(r.status)) {
    fail(/expired|login again|authentication failed/i.test(msg) ? 'expired' : 'ip_blocked', `${path} http ${r.status} ${msg}`);
  }
  if (r.status === 429) fail('ip_blocked', `${path} http 429`);
  if (r.status >= 500) fail('service_down', `${path} http ${r.status}`);
  if (r.status !== 200 || !j) fail('parse_changed', `${path} http ${r.status}`);
  return j.data ?? {};
}

async function runToken(token, ctx) {
  const { trace, deadline } = ctx;
  let cur = token;
  const read = () => {
    const p = payloadOf(cur);
    const step = Number(p.step ?? NaN);
    const max = Number(p.max_step ?? NaN);
    if (!Number.isFinite(step) || step < 0 || !Number.isFinite(max)) fail('parse_changed', 'isi token berubah');
    return { step, max };
  };
  const { max } = read();
  if (max > MAX_STEPS) fail('parse_changed', `langkah terlalu banyak (${max})`);
  const total = Math.max(1, max);
  const pending = (step) => ({ pending: true, resume: cur, step: Math.min(step + 1, total), total });
  const late = (gap) => Date.now() + gap + CALL_RESERVE > deadline;

  for (let i = 0; i <= MAX_STEPS; i++) {
    const { step } = read();
    if (step >= max - 1) {
      const gap = max > 1 ? GAP_MULTI : GAP_SINGLE;
      if (late(gap)) return pending(step);
      await sleep(gap);
      const f = await api('/views/finalize', 'POST', cur);
      const raw = String(f.redirect_url || '').trim();
      if (!isHttp(raw)) fail('parse_changed', 'finalize tanpa redirect_url');
      trace.push(`Langkah ${total}/${total} selesai`);
      return { url: unwrap(raw, trace) };
    }
    if (late(GAP_MULTI)) return pending(step);
    await sleep(GAP_MULTI);
    const d = await api('/views/track', 'PUT', cur);
    const next = String(d.token || '').trim();
    if (!isToken(next) || next === cur) fail('parse_changed', 'token langkah berikutnya kosong');
    cur = next;
    trace.push(`Langkah ${step + 1}/${total} selesai`);
  }
  return fail('parse_changed', 'langkah tidak maju');
}

export async function resolve(link, ctx) {
  const { trace } = ctx;
  if (isToken(ctx.resume)) return runToken(ctx.resume, ctx);

  const u = new URL(link);
  const to = u.searchParams.get('to');
  if (to) {
    const dest = decodeTo(to);
    if (!dest) fail('bad_input', 'parameter to tidak bisa dibaca');
    trace.push('Tujuan dibaca langsung dari link');
    return { url: unwrap(dest, trace) };
  }
  const token = u.searchParams.get('token');
  if (isToken(token)) return runToken(token, ctx);
  if (!isM2L(link)) fail('bad_input', 'link siendu.com harus membawa token');

  const alias = u.pathname.split('/').filter(Boolean)[0];
  if (!alias) fail('bad_input', 'kode link kosong');
  const r = await request(`${API_ROOT}/${alias}`, {
    headers: { accept: 'text/html,*/*;q=0.8' },
  });
  if (r.status === 404 || /\/link-not-found\b/.test(r.location)) fail('not_found');
  if (r.status === 403 || r.status === 429) fail('ip_blocked', `http ${r.status}`);
  if (r.status >= 500) fail('service_down', `http ${r.status}`);
  let next;
  try { next = new URL(r.location, API_ROOT); } catch { /* ditangani di bawah */ }
  const t = r.location && next?.searchParams.get('token');
  if (isToken(t)) {
    trace.push('Token link didapat');
    return runToken(t, ctx);
  }
  const direct = r.location && next?.searchParams.get('to') && decodeTo(next.searchParams.get('to'));
  if (direct) return { url: unwrap(direct, trace) };
  return fail('parse_changed', `http ${r.status}`);
}
