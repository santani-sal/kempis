# Hasil pengujian Kempis lintas browser

8 Desember 2026 · Branch `qa/mobile-browser-20261208`. Versi publik yang dibandingkan berasal dari commit `bfcf50f`. Semua contoh pada pengujian branch ini sintetis.

## Hasil utama

Versi publik berhasil mengompres PDF pada Chromium 141 dan Firefox 142, tetapi halaman PDF gagal digambar saat pengguna membuka pratinjau. Kesalahan yang sama muncul di 54 konfigurasi layar Chromium 141. Branch QA menggunakan distribusi kompatibilitas resmi PDF.js 5.6.205. Setelah perubahan, halaman pertama dan kedua PDF dapat ditampilkan dan diperbesar 200% di ketiga mesin browser lokal.

## Browser dan sistem operasi

| Sistem | Browser | Bukti yang diperiksa |
| --- | --- | --- |
| Emulator Android 14 dengan profil Pixel 7 | Chrome 113 | CSV dan PDF tiga halaman, zoom dan ukuran hasil. Tombol Unduh pada pratinjau disentuh. Arsip PDF 1.578 byte ditemukan di folder Download dan SHA-256 cocok dengan hasil pratinjau. |
| Simulator iPhone 17 Pro, iOS 26.2 | Safari 26.2 | CSV dan PDF, navigasi ke halaman kedua, zoom 200% dan pembacaan byte pada tautan unduh. |
| Simulator iPad Pro 13 inci (M5), iPadOS 26.2 | Safari 26.2 | Skenario yang sama dengan iPhone, pada viewport tablet. |
| Windows | Chrome 158, Edge 158, Firefox 161 | CSV dan PDF, halaman kedua, zoom dan validasi format serta ukuran byte pada tautan unduh. |
| macOS | Safari 27.2 | Skenario CSV dan PDF yang sama. |
| Linux | Brave 1.100.62, Opera 142 | Skenario CSV dan PDF yang sama. |

Pada pengujian langsung terhadap situs publik, Chrome desktop juga berhasil membuka halaman kedua dan mengunduh contoh PDF dalam ZIP. Mode otomatis dapat memberikan ZIP berisi PDF asli saat hasil dalam format PDF sulit mencapai target ukuran.

[Hasil Apple, Windows, dan Android](https://github.com/santani-sal/kempis/actions/runs/47980237463) · [Hasil akhir Brave dan Opera](https://github.com/santani-sal/kempis/actions/runs/47980926082) · [Verifikasi folder Download Android](https://github.com/santani-sal/kempis/actions/runs/47981268467)

## Emulasi lokal dan pemeriksaan isi unduhan

| Mesin browser | Konfigurasi | Skenario file |
| --- | ---: | ---: |
| Chromium 141 | 1 desktop dan 54 profil atau ukuran layar seluler | 143 |
| Firefox 142 | 1 desktop dan 16 ukuran layar sentuh | 56 |
| WebKit 26.0 | 1 desktop dan 76 profil layar seluler | 198 |
| **Total** | **149** | **397** |

Sebanyak 379 skenario menghasilkan file unduhan dan 18 penolakan sesuai harapan untuk PDF rusak atau data yang sudah padat. Setiap hasil unduhan berukuran maksimal 5.000.000 byte dan maksimal 20% dari file awal. Pemeriksaan berkas mencakup isi CSV dalam ZIP, jumlah halaman dan teks PDF, dimensi gambar, serta isi XML pada dokumen Office dan OpenDocument. Sampel PNG dokumen juga diperiksa piksel demi piksel. Tidak ditemukan halaman yang melebar ke samping pada tahap awal, antrean, atau pratinjau yang diperiksa.

CSV dan PDF dicoba di setiap konfigurasi. Sembilan konfigurasi menjalankan 13 skenario yang juga mencakup PNG, JPG, WebP, DOCX, XLSX, PPTX, ODT, ODS, ODP serta kedua penolakan. Angka 149 mencakup orientasi dan ukuran layar berbeda yang memakai mesin browser yang sama.

## Batas pengujian

Tidak ada HP fisik dalam pengujian ini. Penyimpanan ke aplikasi Files pada iOS/iPadOS, Samsung Internet, browser bawaan merek HP lain, browser dalam WhatsApp, dan keterbacaan semua jenis tulisan tangan belum diverifikasi. Pada iPhone dan iPad, pengujian berhenti setelah isi tautan unduh dapat dibaca. Perubahan aplikasi hanya tersedia di branch QA.
