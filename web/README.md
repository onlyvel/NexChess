# NexChess web (PWA)

NexChess sebagai aplikasi web yang dapat dibuka dan dipasang langsung dari peramban
Android, tanpa APK dan tanpa proses signing. **Stockfish 19 tetap berjalan sepenuhnya di
perangkat**, jadi analisis tetap bekerja saat tidak ada internet. Aplikasi Android di
folder induk tidak diubah dan tetap menjadi cara utama memakai NexChess di Android.

## Cara kerja offline

Mesinnya adalah Stockfish 19 yang sama dengan yang dipakai aplikasi Android, dikompilasi
ke WebAssembly oleh proyek stockfish.js. Dari beberapa rasa build yang tersedia, yang
di-vendor di sini adalah **lite single-threaded**:

| | Lite single-thread | Full single-thread |
|---|---|---|
| Ukuran WASM | sekitar 1,8 MB | sekitar 99 MB |
| Perlu `SharedArrayBuffer` | tidak | tidak |
| Perlu header COOP/COEP | tidak | tidak |
| Bisa dicache untuk offline | ya, masuk akal | terlalu besar untuk praktis |

Arti praktisnya: tidak ada konfigurasi server khusus, tidak ada header cross-origin
isolation, dan seluruh aplikasi beserta mesinnya (sekitar 2,1 MB) masuk cache service
worker pada kunjungan pertama. Setelah itu aplikasi terbuka dan menganalisis tanpa
jaringan. Jaringan syaratnya hanya HTTPS (atau `localhost`), karena service worker tidak
berjalan di HTTP biasa.

## Isi folder

```
web/
  index.html            aplikasi satu halaman
  manifest.json         manifest PWA (nama, ikon, standalone, warna)
  sw.js                 service worker: precache shell + mesin, fallback offline
  css/app.css           tema gelap, responsif dari ponsel sampai desktop
  js/
    app.js              perekat: papan, mesin, model analisis, panel
    rules.js            pembungkus chess.js: langkah sah, FEN, notasi, perft
    analysis.js         port domain: skor, kualitas langkah, ancaman, panah, verdict
    engine.js           klien UCI lewat Web Worker, parser baris `info`
    board.js            papan interaktif, highlight, panah SVG
    floating.js         panel analisis mengambang (ringkas / diperluas)
  vendor/chess.js       chess.js 1.4.0, tidak diubah
  engine/               Stockfish 19 lite-single (.js, .wasm) + teks lisensi
  assets/icons/         ikon PWA yang dibuat oleh tools/make-icons.mjs
  tools/make-icons.mjs  pembuat ikon tanpa dependensi
  tests/                lihat "Tes" di bawah
  build.mjs             validasi + rakit dist/
  serve.mjs             server lokal dengan MIME yang benar
```

## Menjalankan di lokal

Butuh Node 20 atau lebih baru.

```bash
cd web
npm install                 # hanya puppeteer-core, untuk tes peramban
npm run serve               # http://localhost:8080
```

`serve.mjs` mengirim `application/wasm` untuk mesin dan header service worker, jadi cache
offline bisa diuji persis seperti di hosting statis. `python3 -m http.server` juga bisa,
tetapi `Content-Type` untuk `.wasm` akan salah sehingga mesin memakai jalur yang lebih
lambat, dan service worker tidak akan mendaftar di HTTP biasa kalau bukan localhost.

## Memasang di Android

1. Buka URL aplikasi di Chrome Android.
2. Ketuk menu ⋮ lalu **Tambahkan ke layar utama** / **Instal aplikasi**.
3. Aplikasi muncul di launcher sebagai NexChess dan terbuka tanpa bilah alamat
   (`display: standalone`).
4. Untuk memastikan offline: matikan data dan Wi-Fi, lalu buka NexChess dari launcher dan
   tekan **Mulai analisis**. Mesin tetap bekerja.

Di desktop, Chrome dan Edge menampilkan ikon instal di bilah alamat.

## Tes

```bash
cd web
npm test                    # 34 tes: aturan, analisis, dan struktur PWA
npm run test:browser        # end-to-end di Chromium sungguhan (butuh Chrome/Chromium)
npm run build               # validasi, lalu rakit dist/
```

`npm test` menjalankan tiga berkas:

- `tests/rules.test.mjs` - perft pada posisi acuan (startpos, Kiwipete, posisi en passant,
  posisi promosi) sehingga castling, en passant dan promosi benar-benar terbukti; plus
  FEN, notasi, status permainan dan penolakan FEN yang tidak sah.
- `tests/analysis.test.mjs` - format skor, urutan mate di atas materi, penjagaan ambang
  batas supaya tangganya tidak terbalik, klasifikasi langkah, langkah Book, ancaman
  (buah tergantung, buah yang bisa dibalas, raja diserang), dangerous replies, panah yang
  selalu sah di posisi itu, bilah evaluasi, dan model panel mengambang.
- `tests/pwa.test.mjs` - manifest memuat yang dibutuhkan prompt instal, ikon benar-benar
  ada dengan ukuran piksel yang diklaim, setiap berkas di daftar precache ada dan tidak
  kosong, `index.html` memuat manifest dan modulnya, semua `id` yang dicari aplikasi ada di
  halaman, loader mesin menemukan `.wasm` di sebelahnya, dan berkas lisensi pihak ketiga
  ikut serta.

`npm run test:browser` adalah satu-satunya tes yang menjalankan bagian yang tidak bisa
diuji Node: Web Worker, mesin WebAssembly, service worker dan cache offline. Skrip ini
menyajikan `web/` lewat HTTP, mengendalikan Chromium, lalu **mematikan jaringan dan
memuat ulang halaman** untuk membuktikan analisis tetap berjalan. Skrinsyotnya ditulis ke
`dist/e2e-screenshots/`. Setel `PUPPETEER_EXECUTABLE_PATH` bila Chrome tidak ditemukan
otomatis. Tanpa Chrome, jalankan dengan `--allow-skip` agar keluar dengan kode 0.

## Build dan deploy

```bash
npm run build               # menulis ../dist (boleh diubah: --out <dir>)
```

Tidak ada bundler. `build.mjs` lebih dulu memvalidasi manifest, daftar precache, ikon dan
rujukan di `index.html`, lalu menyalin berkas yang boleh dideploy ke `dist/` berikut
sebuah `_headers` (hosting yang memahaminya akan mengirim `application/wasm`). Hasilnya
sekitar 2,1 MB, dan seluruhnya statis: tidak ada proses server yang dibutuhkan.

### GitHub Pages

**Tidak tersedia untuk repositori ini.** `onlyvel/NexChess` bersifat privat dan akun
`onlyvel` memakai paket Free. GitHub Pages untuk repositori privat hanya tersedia pada
paket Pro/Team/Enterprise, dan percobaan mengaktifkannya ditolak dengan HTTP 422
("Your current plan does not support GitHub Pages for this repository").

Job `deploy-pages` di `.github/workflows/web-pwa.yml` sudah disiapkan dan akan berjalan
begitu Pages tersedia. Untuk mengaktifkannya, pilih salah satu:

1. Ubah repositori menjadi publik - Settings → General → Danger Zone → Change visibility.
   Ini juga membuat kode dan riwayatnya dapat dibaca siapa pun.
2. Tingkatkan paket akun ke Pro (atau pindahkan repositori ke organisasi berbayar).
3. Setelah itu, set variabel repositori `NEXCHESS_PAGES_ENABLED` ke `true`
   (Settings → Secrets and variables → Actions → Variables), lalu jalankan workflow
   **Web PWA**. URL-nya menjadi `https://onlyvel.github.io/NexChess/`.

### Alternatif hosting (tanpa GitHub Pages)

Semua opsi di bawah ini adalah hosting statis: cukup unggah isi `dist/`, tidak ada
konfigurasi build khusus, dan tidak ada akun GitHub yang perlu diubah. Masing-masing
mewajibkan HTTPS, dan itu memang syarat agar service worker serta pemasangan PWA bekerja.

| Opsi | Cara | Catatan |
|---|---|---|
| Cloudflare Pages | `npx wrangler pages deploy dist` | Butuh login Cloudflare. Kuota gratis besar, HTTPS otomatis. |
| Netlify | `npx netlify-cli deploy --dir=dist --prod` | Butuh login Netlify. Bisa juga seret folder `dist` ke app.netlify.com/drop. |
| Vercel | `npx vercel deploy --prod dist` | Butuh login Vercel. |
| Firebase Hosting | `firebase deploy --only hosting` | Butuh proyek Firebase. |
| Hosting/VPS sendiri | unggah `dist/` sebagai berkas statis | Pastikan `.wasm` dikirim sebagai `application/wasm`. |
| Jaringan lokal | `npm run serve -- --port 8080` lalu buka `http://<ip-lan>:8080` | Pemasangan PWA hanya jalan di `localhost` atau HTTPS, jadi ini untuk mencoba, bukan memasang. |

Selama salah satu akun tersebut belum dihubungkan, tidak ada URL publik yang bisa
dilaporkan; artefak `dist` dari workflow **Web PWA** (bagian Artifacts) bisa diunduh dan
diunggah ke salah satu opsi di atas tanpa build ulang.

## Kesetaraan fitur dengan aplikasi Android

| Fitur | Di web |
|---|---|
| Papan interaktif, langkah sah penuh | ya, validasi dari chess.js |
| Stockfish 19 offline | ya, WASM di dalam Web Worker |
| Evaluasi, kedalaman, skor mate | ya |
| Multi-PV | ya, 1-4 variasi |
| Panah rekomendasi + jejak lanjutan | ya, SVG di atas papan, selalu dicek ke langkah sah |
| Deteksi ancaman dari aturan catur | ya, tersedia sebelum hasil pertama |
| Penilaian kualitas langkah + ambang batas | ya, tangga dan kedalaman minimum yang sama |
| Buku pembukaan kecil | ya, empat posisi yang sama |
| Panel mengambang | ya, sebagai panel di dalam halaman (lihat batas di bawah) |
| Impor/salin FEN, undo, reset, putar papan | ya |
| Riwayat permainan tersimpan | belum, sama seperti Android |

### Batas yang perlu diketahui

- **Panel mengambang tidak bisa menutupi aplikasi lain.** Aplikasi web tidak boleh
  menggambar di atas aplikasi lain; izin seperti `SYSTEM_ALERT_WINDOW` tidak ada padanannya
  di peramban. Yang dipertahankan adalah isi dan mode panelnya (ringkas/diperluas) sebagai
  panel yang bisa digeser di dalam halaman NexChess.
- Deteksi ancaman sedalam satu langkah, sama seperti Android: fork yang butuh langkah diam
  lebih dulu tidak terlihat, nilai materi memakai perkiraan 1/3/3/5/9, dan uji balas
  menangkap hanya satu penangkapan dan satu balasan.
- Verdict bergantung pada kedalaman kedua pencarian; kedalaman minimum bisa diatur di
  panel pengaturan.
- Memuat ulang halaman menghapus permainan yang sedang berjalan, karena permainan hanya
  hidup di memori.

## Lisensi dan pihak ketiga

NexChess berlisensi **GPL-3.0** (`../LICENSE`), karena Stockfish didistribusikan bersama
aplikasi ini. Stockfish 19 yang dipakai di sini adalah build WebAssembly dari proyek
stockfish.js; teks lisensinya ikut dikirim sebagai `engine/Stockfish-Copying.txt`.
chess.js 1.4.0 (BSD-2-Clause) disertakan tanpa perubahan sebagai modul ES. Rinciannya ada
di `../THIRD_PARTY.md`.

## Fair play

NexChess untuk belajar, meninjau permainan sendiri, dan analisis lain yang diizinkan.
Memakai bantuan mesin saat pertandingan langsung melawan orang lain adalah kecurangan dan
melanggar aturan platform catur.
