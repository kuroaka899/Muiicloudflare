// Daftar engine tambahan. Mau nambah platform? Buat file engine baru lalu daftarkan di sini
// (dan di daftar PLATFORMS pada public/index.html, teks berjalannya ikut otomatis).
import { bypass as legacyBypass, detectPlatform } from '../scraper.js';
import { EngineError, hostOf, isHost, isHttp, probe } from './util.js';
import * as bypassvip from './bypassvip.js';
import * as move2link from './move2link.js';
import * as paste from './paste.js';
import * as sflgl from './sflgl.js';
import * as shortener from './shortener.js';
import * as sub2unlock from './sub2unlock.js';
import * as unlock from './unlock.js';

// Opsi tiap engine:
//   run    : pembaca langsung (tanpa API pihak ketiga)
//   backup : kalau run gagal / tidak ada, coba bypass.vip (butuh BYPASSVIP_API_KEY) lalu resolver umum
//   vipFirst: pakai bypass.vip DULU, pembaca langsung jadi cadangan. Tanpa API key, langsung ke run
//   chain  : kalau hasilnya masih shortlink, terusin otomatis sampai link akhir
//   reject : hasil jalur cadangan yang harus ditolak (mis. blog perantara Sub2Unlock)
//   text   : hasilnya boleh berupa teks (situs paste)
//   down   : lagi eror, link-nya nggak diproses. Hapus kalau sudah normal (juga di public/index.html)
//   manual : situsnya wajib verifikasi manusia, diarahkan untuk dibuka langsung
const ENGINES = [
  { id: 'move2link', name: 'Move2Link', aliases: ['move2link.co', 'move2link.com', 'siendu.com'], run: move2link.resolve },
  { id: 'sub2unlock', name: 'Sub2Unlock', aliases: ['sub2unlock.io'], run: sub2unlock.resolve, vipFirst: true, chain: true, backup: true, reject: sub2unlock.isHop, partial: true },
  { id: 'bicolink', name: 'Bicolink', aliases: ['bicolink.com'], manual: true },

  // --- v1.4.0: dari daftar bypass.vip ---
  { id: 'sub2unlock', name: 'Sub2Unlock', aliases: ['sub2unlock.com', 'sub2unlock.net'], run: unlock.resolve, vipFirst: true, chain: true, backup: true, partial: true },
  { id: 'sub4unlock', name: 'Sub4Unlock', aliases: ['sub4unlock.io'], run: sub2unlock.resolve, vipFirst: true, chain: true, backup: true, reject: sub2unlock.isHop, partial: true },
  { id: 'rekonise', name: 'Rekonise', aliases: ['rekonise.com'], run: unlock.resolve, backup: true },
  { id: 'boostink', name: 'Boost.ink', aliases: ['boost.ink'], run: unlock.resolve, backup: true },
  { id: 'mboost', name: 'MBoost', aliases: ['mboost.me', 'bst.gg', 'booo.st'], run: unlock.resolve, backup: true },
  { id: 'sub2get', name: 'Sub2Get', aliases: ['sub2get.com'], run: unlock.resolve, backup: true },
  { id: 'socialunlock', name: 'Social-Unlock', aliases: ['social-unlock.com'], run: unlock.resolve, backup: true },
  { id: 'socialwolvez', name: 'SocialWolvez', aliases: ['socialwolvez.com'], run: unlock.resolve, backup: true },
  { id: 'ytsubme', name: 'YTSubMe', aliases: ['ytsubme.com'], run: unlock.resolve, backup: true },
  { id: 'adfocus', name: 'AdFoc.us', aliases: ['adfoc.us'], run: unlock.resolve, backup: true },
  { id: 'subfinal', name: 'SubFinal', aliases: ['subfinal.com'], run: unlock.resolve, backup: true },
  { id: 'unlocknow', name: 'UnlockNow', aliases: ['unlocknow.net'], run: unlock.resolve, backup: true },
  // Tiga ini butuh browser/captcha, jadi cuma lewat jalur cadangan
  { id: 'cuty', name: 'Cuty.io', aliases: ['cuty.io', 'cety.io'], backup: true },
  { id: 'paster', name: 'Paster', aliases: ['paster.so', 'paster.gg'], backup: true, text: true },
  { id: 'mendationforc', name: 'Mendationforc', aliases: ['mendationforc.info'], backup: true },
  { id: 'shortener', name: 'Pemendek URL', aliases: shortener.HOSTS, run: shortener.resolve },
  // Sfl.gl (SafelinkU): mirror khaddavi.net/safelinku.com cuma jalur cadangan di dalam
  // engine-nya, jadi domain yang dikenali tetap sfl.gl saja. chain: tujuan yang masih
  // shortlink diterusin otomatis.
  { id: 'sflgl', name: 'Sfl.gl', aliases: ['sfl.gl'], run: sflgl.resolve, chain: true },
  {
    id: 'paste', name: 'Situs Paste', text: true, run: paste.resolve, backup: true,
    aliases: ['pastebin.com', 'rentry.org', 'justpaste.it', 'paste-drop.com', 'pastecanyon.com', 'pastehill.com', 'pastemode.com'],
  },
];

const BUDGET_MS = 50_000; // di bawah maxDuration Vercel (60 detik)
const TOTAL_MS = 56_000; // batas total termasuk jalur cadangan
const MAX_CHAIN = 4;
const CACHE_MS = 10 * 60_000;
const cache = new Map();

function remember(url, result) {
  cache.set(url, { at: Date.now(), result });
  if (cache.size > 300) cache.delete(cache.keys().next().value);
}

export function normalize(input) {
  let raw = String(input || '').trim();
  // Alias sfl.gl saja (mis. "PdKKCb") juga diterima, sama seperti script aslinya.
  if (/^[A-Za-z0-9_-]{4,12}$/.test(raw)) return `https://sfl.gl/${raw}`;
  if (raw.startsWith('//')) raw = 'https:' + raw;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) raw = 'https://' + raw;
  try {
    const u = new URL(raw);
    if (!/^https?:$/.test(u.protocol)) return null;
    u.protocol = 'https:';
    return u.toString();
  } catch {
    return null;
  }
}

export function findEngine(input) {
  const url = normalize(input);
  const engine = url && ENGINES.find((e) => e.aliases.some((a) => isHost(url, a)));
  return engine ? { engine, url } : null;
}

export function describe(engine) {
  return {
    id: engine.id,
    name: engine.name,
    domain: engine.aliases[0],
    aliases: [...engine.aliases],
    detection_status: 'success',
    support_status: engine.down ? 'down' : engine.manual ? 'manual' : engine.partial ? 'partial' : 'supported',
  };
}

const limit = (promise, ms) => {
  let timer;
  const stop = new Promise((_, rej) => { timer = setTimeout(() => rej(new EngineError('timeout')), ms); });
  return Promise.race([promise, stop]).finally(() => clearTimeout(timer));
};

// Resolver lama (lib/scraper.js) buat platform yang memang ditanganinya, atau sebagai cadangan terakhir.
async function viaLegacy(url, { trace, fresh, until }) {
  const left = until - Date.now();
  if (left < 8000) throw new EngineError('timeout');
  const out = await limit(legacyBypass(url, { fresh, timeout: left - 1500, probe: false }), left);
  const dest = out?.result?.final_url;
  if (out?.status !== 'success' || !isHttp(dest) || hostOf(dest) === hostOf(url)) {
    throw new EngineError('not_supported', out?.error?.message);
  }
  trace.push(`Link tujuan didapat dari resolver umum (${hostOf(dest)})`);
  return { url: dest };
}

// Satu link lewat satu engine: pembaca langsung dulu, baru jalur cadangan.
async function solve(engine, url, ctx) {
  const { trace, fresh, resume, started } = ctx;
  const until = started + TOTAL_MS;
  let first = null;
  const accept = (out) => {
    if (out.url && engine.reject?.(out.url, url)) throw new EngineError('stuck_hop', hostOf(out.url));
    return out;
  };
  const premium = async () => {
    try {
      return accept(await bypassvip.resolve(url, {
        trace, fresh, allowText: Boolean(engine.text), timeout: Math.min(25_000, until - Date.now() - 1000),
      }));
    } catch (e) {
      trace.push(`bypass.vip gagal: ${e?.detail || e?.message}`);
      return null;
    }
  };
  if (engine.vipFirst && !resume) {
    if (bypassvip.enabled()) {
      const out = await premium();
      if (out) return out;
    } else trace.push('BYPASSVIP_API_KEY belum diisi, jadi dibaca langsung');
  }
  if (engine.run) {
    try {
      const left = Math.min(started + BUDGET_MS, until) - Date.now();
      return await limit(engine.run(url, { trace, resume, deadline: started + BUDGET_MS }), Math.max(left, 0) + 1000);
    } catch (e) {
      if (!(e instanceof EngineError)) {
        console.error('[engine]', engine.id, e);
        e = new EngineError('parse_changed');
      }
      // Link salah/terhapus nggak perlu dicoba lewat jalur lain
      if (!engine.backup || ['bad_input', 'not_found', 'expired'].includes(e.kind)) throw e;
      first = e;
      trace.push(`Baca langsung gagal: ${e.message}`);
    }
  }
  if (!engine.vipFirst && bypassvip.enabled() && until - Date.now() > 6000) {
    const out = await premium();
    if (out) return out;
  }
  try {
    return accept(await viaLegacy(url, { trace, fresh, until }));
  } catch (e) {
    trace.push('Resolver umum juga belum bisa');
    throw first || (e instanceof EngineError ? e : new EngineError('not_supported'));
  }
}

// Hasilnya masih shortlink? Terusin sampai link akhir.
async function follow(url, ctx) {
  const { trace, fresh, started } = ctx;
  const seen = new Set();
  let cur = url;
  let stopped = false;
  for (let i = 0; i < MAX_CHAIN && !seen.has(cur); i++) {
    seen.add(cur);
    const next = findEngine(cur);
    if (next?.engine.id === 'paste' || next?.engine.manual || next?.engine.down) break; // sudah tujuan / nggak bisa diproses
    const known = !next && detectPlatform(cur).detection_status === 'success';
    if (!next && !known) break;
    trace.push(`Masih shortlink (${hostOf(cur)}), diterusin`);
    try {
      const out = next
        ? await solve(next.engine, next.url, { ...ctx, resume: '' })
        : await viaLegacy(cur, { trace, fresh, until: started + TOTAL_MS });
      if (out.pending) return { ...out, next_url: next.url };
      if (!out.url) break;
      cur = out.url;
    } catch (e) {
      trace.push(`Berhenti di ${hostOf(cur)}: ${e?.message}`);
      stopped = true;
      break;
    }
  }
  return { url: cur, stopped };
}

export async function runEngine({ engine, url }, { fresh = false, resume = '' } = {}) {
  const started = Date.now();
  const trace = [];
  const reply = (extra) => ({
    platform: describe(engine),
    engine: {
      processing_time: Date.now() - started,
      trace: trace.slice(-60).map((m) => ({ trace_message: m })),
    },
    ...extra,
  });

  if (engine.down) {
    return reply({ status: 'error', error: { code: 'PLATFORM_DOWN', message: `${engine.name} sedang eror, coba lagi nanti ya.` } });
  }

  if (engine.manual) {
    const e = new EngineError('need_human');
    return reply({ status: 'error', error: { code: 'NEED_HUMAN', message: e.message, open_url: url } });
  }

  const hit = !fresh && !resume && cache.get(url);
  if (hit && Date.now() - hit.at < CACHE_MS) {
    return reply({ status: 'success', result: hit.result, cache: { status: 'hit' } });
  }

  try {
    const ctx = { trace, fresh, resume, started };
    let out = await solve(engine, url, ctx);
    if (engine.chain && out.url) out = await follow(out.url, ctx);
    if (out.pending) {
      return reply({
        status: 'pending',
        resume: out.resume,
        progress: { step: out.step, total: out.total },
        ...(out.next_url ? { next_url: out.next_url } : {}),
      });
    }
    if (out.text) {
      const result = { final_url: null, text: out.text };
      remember(url, result);
      return reply({ status: 'success', result, cache: { status: 'miss' } });
    }
    // Sisa waktu dipakai buat cek halaman tujuan, maksimal 6 detik (dan tidak melewati batas Vercel).
    const left = Math.max(0, Math.min(6000, started + TOTAL_MS + 1500 - Date.now()));
    const checked = await Promise.race([
      probe(out.url),
      new Promise((r) => { setTimeout(r, left, { final_url_status: 'unknown' }).unref?.(); }),
    ]);
    const result = { final_url: out.url, ...checked, ...(out.stopped ? { incomplete: true } : {}) };
    if (!out.stopped) remember(url, result);
    return reply({ status: 'success', result, cache: { status: 'miss' } });
  } catch (e) {
    const known = e instanceof EngineError;
    if (!known) console.error('[engine]', engine.id, e);
    const err = known ? e : new EngineError('parse_changed');
    return reply({
      status: 'error',
      error: {
        code: err.kind.toUpperCase(),
        message: err.message,
        diagnostic_message: err.detail || undefined,
        ...(err.kind === 'need_human' ? { open_url: url } : {}),
      },
    });
  }
}
