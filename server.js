// Server lokal tanpa Vercel: `npm i && npm run local` lalu buka http://localhost:3000
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import handler from './api/bypass.js';
import verifyHandler from './api/verify.js';

const root = path.dirname(fileURLToPath(import.meta.url));
const pub = path.join(root, 'public');
const PORT = process.env.PORT || 3000;

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.apk': 'application/vnd.android.package-archive',
};

http
  .createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host}`);
    if (url.pathname === '/api/bypass' || url.pathname === '/api/verify') {
      let raw = '';
      for await (const chunk of req) raw += chunk;
      req.body = raw;
      req.query = Object.fromEntries(url.searchParams);
      res.status = (code) => ((res.statusCode = code), res);
      res.json = (data) => {
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify(data));
      };
      return (url.pathname === '/api/verify' ? verifyHandler : handler)(req, res);
    }

    // File statis dari folder public/ (index.html, logo.png, favicon.png, dst)
    let rel;
    try {
      rel = decodeURIComponent(url.pathname);
    } catch {
      res.statusCode = 400;
      return res.end('Bad request');
    }
    if (rel === '/' || rel === '') rel = '/index.html';
    const file = path.join(pub, path.normalize(rel));
    if (file !== pub && !file.startsWith(pub + path.sep)) {
      res.statusCode = 403;
      return res.end('Forbidden');
    }
    try {
      const data = await fs.readFile(file);
      const ext = path.extname(file).toLowerCase();
      res.setHeader('Content-Type', TYPES[ext] || 'application/octet-stream');
      if (ext !== '.html') res.setHeader('Cache-Control', 'public, max-age=3600');
      // APK langsung terunduh saat link dibuka
      if (ext === '.apk') res.setHeader('Content-Disposition', `attachment; filename="${path.basename(file)}"`);
      res.end(data);
    } catch {
      res.statusCode = 404;
      res.end('Not found');
    }
  })
  .listen(PORT, () => console.log(`Muui jalan di http://localhost:${PORT}`));
