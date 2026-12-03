# Kempis

Kode sumber Kempis versi 7 untuk hosting mandiri. Halaman, mesin kompresi, font PDF, dan pembaca pratinjau sudah tersedia dalam paket ini. Kompresi berlangsung di browser pengunjung. Untuk menjalankan situs, cukup gunakan hosting file statis.

## Cloudflare Pages

1. Masuk ke dashboard Cloudflare dan buka **Workers & Pages**.
2. Pilih **Create application**, lalu opsi **Pages** atau **Get started** untuk Pages. Pilih **Drag and drop your files**.
3. Beri nama proyek dan seret ZIP Kempis yang masih utuh ke area unggah. Pilih **Deploy site**.
4. Buka alamat `.pages.dev` yang diberikan Cloudflare. Untuk memperbarui situs, gunakan **Create a new deployment** pada proyek yang sama.

[Panduan resmi Cloudflare Pages](https://developers.cloudflare.com/pages/get-started/direct-upload/)

## GitHub Pages

1. Buat repositori publik baru di GitHub untuk menggunakan GitHub Pages pada paket Free. Pilih branch `main`. Kamu bisa mencentang **Add a README file** untuk membuat commit awal.
2. Clone repositori itu melalui GitHub Desktop atau Git. Ekstrak **isi** ZIP ini langsung ke folder repo. Pastikan `index.html`, `.nojekyll`, `assets/`, dan `vendor/` berada di sebelah `README.md`. Bila diminta saat menyalin, gunakan README dari ZIP ini.
3. Di GitHub Desktop, commit semua file ke `main` lalu klik **Push origin**. Cara ini dapat mengirim semua aset PDF dalam satu commit.
4. Di halaman repo GitHub, buka **Settings → Pages → Build and deployment**. Pilih **Deploy from a branch**, lalu **main** dan **/(root)**. Klik **Save**.
5. Setelah publikasi selesai, klik **Visit site** di pengaturan Pages. Bagikan alamat situs itu ke pengguna.

[Panduan resmi GitHub Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)

## Cek setelah dipasang

Buka **Coba file contoh → Kompres sekarang → Lihat hasil**. Periksa pratinjau dan unduh hasilnya. Untuk PDF pindai, perbesar bagian dengan tulisan tangan, lalu bandingkan **Asli** dan **Hasil** sebelum mengunduh. Dua batas hasil berlaku bersamaan, yaitu maksimal 20% dari ukuran awal dan maksimal 5.000.000 byte.

## Menjalankan di komputer

Dari folder yang berisi `index.html`, jalankan `py -m http.server 8080 --bind 127.0.0.1` di Windows dengan Python terpasang. Di macOS atau Linux, gunakan `python3 -m http.server 8080 --bind 127.0.0.1`. Buka `http://localhost:8080/` agar worker dan modul pratinjau dimuat melalui HTTP.

## Mengedit dan menguji

- `index.html`, `style.css`, dan `app.js` mengatur tampilan dan antrean file.
- `codec-worker.js` menangani kompresi. File `scan-pdf.js`, `ink-detail.js` dan `fax-mask.js` menangani halaman PDF pindai dan detail tinta.
- `preview.js`, `preview-archive.js`, serta `vendor/pdfjs/` menangani pratinjau. Pertahankan struktur folder `vendor/` beserta lisensinya saat memindahkan situs.
- Untuk menjalankan tes dari folder utama dengan Node.js 22 atau lebih baru, gunakan `node --test tests/hd-images.cjs tests/office-packages.cjs tests/output-limits.cjs`. Node hanya diperlukan untuk menjalankan tes ini.
