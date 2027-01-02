// Situs paste: ambil isi teksnya. Kalau isinya cuma satu link, link itu yang jadi hasilnya.
import * as cheerio from 'cheerio';
import { checkStatus, fail, hostOf, isChallenge, isHost, request } from './util.js';

const MAX_TEXT = 200_000;
const isHtml = (r) => /html/i.test(r.headers.get('content-type') || '') || /^\s*<(?:!doctype|html)/i.test(r.text);

const RAW = {
  'pastebin.com': (id) => [`https://pastebin.com/raw/${id}`],
  'rentry.org': (id) => [`https://rentry.org/${id}/raw`],
  'justpaste.it': () => [],
};
const rawFor = (host, id) => (RAW[host] ? RAW[host](id) : [`https://${host}/raw/${id}`]);

export function readHtml(html) {
  const $ = cheerio.load(html);
  $('script,style,noscript').remove();
  // Baris baru di HTML ikut dipertahankan
  $('br').replaceWith('\n');
  for (const sel of ['#articleContent', '.entry-text article', '.entry-text', 'textarea', 'pre', '.paste-content', '#paste', '.content-body']) {
    const el = $(sel).filter((_, e) => $(e).text().trim().length > 0).first();
    if (!el.length) continue;
    el.find('p,div,li,h1,h2,h3,h4').each((_, e) => { $(e).append('\n'); });
    const text = el.text().replace(/\r/g, '').replace(/\n{3,}/g, '\n\n').trim();
    if (text) return text;
  }
  return null;
}

export async function resolve(link, { trace }) {
  const u = new URL(link);
  const host = hostOf(link);
  const parts = u.pathname.split('/').filter(Boolean);
  const id = host === 'pastebin.com' || !/^raw$/i.test(parts[1] || '') ? parts[parts.length - 1] : parts[0];
  if (!id) fail('bad_input', 'kode paste kosong');

  let text = null;
  for (const raw of rawFor(host, encodeURIComponent(id))) {
    const r = await request(raw, { headers: { accept: 'text/plain,*/*;q=0.5', referer: link } }).catch(() => null);
    if (r?.status === 200 && !isHtml(r) && !isChallenge(r.text) && r.text.trim()) {
      text = r.text.replace(/\r/g, '').trim();
      break;
    }
  }
  if (!text) {
    let cur = link;
    let r;
    for (let i = 0; i < 4; i++) {
      r = await request(cur, { headers: { accept: 'text/html,*/*;q=0.8' } });
      if (!(r.status >= 300 && r.status < 400 && r.location)) break;
      cur = new URL(r.location, cur).toString();
      if (!isHost(cur, host)) fail('not_found');
    }
    checkStatus(r, host);
    text = isHtml(r) ? readHtml(r.text) : r.text.trim();
  }
  if (!text) fail('parse_changed', `isi paste ${host} tidak kebaca`);
  trace.push(`Isi paste kebaca (${text.length} karakter)`);
  if (/^https?:\/\/\S+$/i.test(text)) return { url: text };
  return { text: text.slice(0, MAX_TEXT) };
}
