# Muui

Web bypass skip link: 24 platform, 68 domain. Cepat dan tanpa ribet.
Made by Mujotz.

## Update v1.4.5
- **Sfl.gl (SafelinkU)** masuk: link `sfl.gl/...` (atau aliasnya saja, mis. `PdKKCb`) langsung ke tujuan tanpa countdown. Engine-nya adaptasi sflGl v2.0 ke format Muui; kalau sfl.gl kena Cloudflare challenge atau koneksinya putus, alias yang sama otomatis dicoba lewat mirror `khaddavi.net` lalu `safelinku.com`. UI tidak diubah selain data platformnya (kartu, orbit, teks berjalan, dan hitungan domain ngikut otomatis).

## Update v1.4.4
- **Sub2Unlock & Sub4Unlock** pakai bypass.vip dulu, baca langsung jadi cadangan. Wajib isi `BYPASSVIP_API_KEY`; kalau kosong, otomatis baca langsung seperti v1.4.1.
- Catatan: `sub2unlock.io` belum tercantum di daftar situs bypass.vip (yang ada: sub2unlock.com, sub2unlock.net, sub4unlock.io).

## Update v1.4.1
- **Sub2Unlock.io & Sub4Unlock.io**: dicoba dari beberapa arah (YouTube, Google, langsung), dan halaman blog perantaranya ikut dibaca karena tombol tujuannya bisa ada di situ.
- Tombol **Salin log** di hasil, buat lapor kalau ada link yang gagal.

## Update v1.4.0
- **Sub2Unlock.io langsung ke link akhir.** Blog perantara (mis. `dusarisalary.com`) nggak pernah lagi dianggap tujuan. Kalau hasilnya masih shortlink lain, diterusin otomatis.
- **16 platform baru** dari daftar [bypass.vip](https://github.com/bypass-vip/bypass.vip), plus `sub2unlock.com` dan `sub2unlock.net`. Yang sudah ada (Linkvertise, Work.ink, Lootlabs/AdMaven) nggak diubah.
- **Situs paste** menampilkan isi teksnya, lengkap dengan tombol salin.
- Jalur cadangan lewat API premium bypass.vip (opsional, isi `BYPASSVIP_API_KEY`).

## Struktur
```
muui/
├─ public/
│  ├─ index.html     ← UI (HTML+CSS+JS satu file) + popup saluran WhatsApp & TikTok + section Update (orbit & teks berjalan)
│  ├─ logo.png       ← logo Muui (full, buat og:image)
│  ├─ logo-256.png   ← logo ringan 256px dipakai di halaman
│  ├─ icon-192.png   ← icon (apple-touch-icon)
│  └─ favicon.png    ← favicon tab browser
├─ api/bypass.js     ← serverless function Vercel: POST /api/bypass
├─ api/verify.js     ← verifikasi Cloudflare Turnstile (GET config, POST token)
├─ lib/turnstile.js  ← helper Turnstile + pass bertanda tangan (10 menit)
├─ lib/scraper.js    ← scraper asli (tidak diubah): Linkvertise, Work.ink, Lootlabs, LockR, AdMaven
├─ lib/engines/      ← engine tambahan, didaftarkan di index.js
│  ├─ sub2unlock.js  ← sub2unlock.io & sub4unlock.io (lewatin blog perantara)
│  ├─ unlock.js      ← rekonise, boost.ink, mboost, sub2get, social-unlock, dll
│  ├─ shortener.js   ← bit.ly, tinyurl, t.co, dan pemendek lain
│  ├─ sflgl.js       ← sfl.gl (SafelinkU) + fallback mirror khaddavi.net/safelinku.com
│  ├─ paste.js       ← pastebin, rentry, justpaste.it, dan paste lain
│  ├─ bypassvip.js   ← API premium bypass.vip (cadangan)
│  └─ move2link.js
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

## API bypass.vip (opsional)
API gratis `api.bypass.vip/bypass` yang ada di README mereka **sudah ditutup** (balasannya "success" tapi isinya cuma pengumuman).
Muui pakai versi premiumnya, dan cuma sebagai cadangan kalau baca langsung gagal:
1. Beli kredit di https://bypass.vip/premium.
2. Isi env `BYPASSVIP_API_KEY` di Vercel, lalu Redeploy.

Tanpa key, Cuty.io, Paster, dan Mendationforc cuma dicoba lewat resolver umum (labelnya "partial"), jadi hasilnya nggak pasti.

## Nambah platform
1. Buat file engine di `lib/engines/`, lalu daftarkan di `ENGINES` pada `lib/engines/index.js`.
2. Tambah datanya di `PLATFORMS` pada `public/index.html`. Kartu, orbit, teks berjalan, dan jumlah domain ikut berubah otomatis.

## Platform lagi eror (popup)
Tambah `down: true` di `PLATFORMS` (`public/index.html`) dan `ENGINES` (`lib/engines/index.js`).

## Catatan engine baru
- **Move2Link**: link banyak langkah dikerjakan bertahap. Server membalas `status: "pending"` + `resume`, lalu halaman mengirim ulang `{ url, resume }` sampai selesai.
- **Sub2Unlock.io**: link dibuka sebagai pengunjung dari YouTube/Google/langsung → ikut ke blog perantara → tombol tujuan dicari di blog dan di sub2unlock. Kalau tetap mentok, hasilnya error `STUCK_HOP`, bukan link blog. Blog perantara baru bisa ditambah di `HOPS` pada `lib/engines/sub2unlock.js`.
- **Sfl.gl**: chain asli SafelinkU (redirect.php → token anti-bot → verify → go → tujuan) tanpa API pihak ketiga. Sesi selalu fresh tiap request (opsi Fresh di UI tetap buat lewati cache Muui). Link yang sudah dihapus dibalas jelas sebagai link tidak ditemukan.
- **Rekonise**: API-nya punya jeda sekitar 11 detik, jadi memang agak lama.
- Situs yang menampilkan verifikasi Cloudflare/captcha: pengguna diarahkan membuka link-nya sendiri.
- **Bicolink**: wajib verifikasi manusia, jadi cuma dikenali dan diarahkan untuk dibuka langsung.
