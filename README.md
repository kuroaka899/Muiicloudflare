# Muui

Web bypass skip link (Linkvertise, Work.ink, Lootlabs, LockR, AdMaven). Cepat dan tanpa ribet.
Made by Mujotz.

## Struktur
```
muui/
├─ public/
│  ├─ index.html     ← UI (HTML+CSS+JS satu file) + popup saluran WhatsApp & TikTok + section Download APK
│  ├─ logo.png       ← logo Muui (full, buat og:image)
│  ├─ logo-256.png   ← logo ringan 256px dipakai di halaman
│  ├─ icon-192.png   ← icon (apple-touch-icon)
│  ├─ favicon.png    ← favicon tab browser
│  └─ Muui-Shortlinks.apk ← aplikasi Android (diunduh langsung dari tombol Download APK)
├─ api/bypass.js     ← serverless function Vercel: POST /api/bypass
├─ api/verify.js     ← verifikasi Cloudflare Turnstile (GET config, POST token)
├─ lib/turnstile.js  ← helper Turnstile + pass bertanda tangan (10 menit)
├─ lib/scraper.js    ← scraper asli (tidak diubah)
├─ server.js         ← server lokal tanpa Vercel
├─ vercel.json       ← maxDuration 60 detik
└─ package.json      ← dependency: cheerio
```

## Jalanin lokal
```
npm install
npm run local        # buka http://localhost:3000
```

## Deploy ke Vercel
1. Push folder ini ke GitHub.
2. Import di vercel.com → Framework: Other → Deploy. Selesai.

## API
`POST /api/bypass`  body: `{ "url": "https://...", "fresh": false }`
Balasan: `status`, `platform`, `result.final_url`, `engine.trace`, `error`.
`GET /api/bypass?detect=<url>` → cek platform saja.

## Edit popup
Link saluran WhatsApp dan TikTok (@yydxg6f, ditampilkan sebagai "TikTok Muui") ada di blok `<div class="pop" id="pop">` di `public/index.html`.
Popup muncul setiap web dibuka (bisa ditutup dengan tombol ✕, "Nanti aja deh", klik di luar kartu, atau Esc).

## Cloudflare Turnstile (captcha)
Captcha muncul sebagai popup saat tombol **Bypass** ditekan. Setelah lolos, pengguna bebas bypass selama 10 menit (tidak diminta captcha tiap link).

1. Cloudflare Dashboard → **Turnstile** → **Add widget** → mode **Managed**.
2. Hostname: `localhost` + domain Vercel kamu (mis. `muui.vercel.app`).
3. Isi env di Vercel (**Settings → Environment Variables**), lalu **Redeploy**:
   - `TURNSTILE_SITE_KEY`
   - `TURNSTILE_SECRET_KEY`
4. Lokal: `cp .env.example .env`, isi key, lalu `export $(cat .env | xargs) && npm run local`.

Kalau kedua env kosong, captcha otomatis nonaktif. Untuk tes pakai dummy key Cloudflare:
site `1x00000000000000000000AA` / secret `1x0000000000000000000000000000000AA` (selalu lolos).

## Download APK
File APK ada di `public/Muui-Shortlinks.apk` (v2.2.3). Semua tombol **Download APK** mengarah ke `/Muui-Shortlinks.apk`
dengan atribut `download`, jadi file langsung terunduh tanpa captcha. Header `Content-Disposition: attachment` diatur di `vercel.json`
(Vercel) dan `server.js` (lokal).
Ganti versi: timpa file itu dengan APK baru (nama tetap), lalu ubah teks versi/ukuran di blok `<section id="apk">`.
