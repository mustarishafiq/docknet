# DockNet

[English](README.md)

Membaca berat daripada indicator weighbridge, menunggu berat stabil, kemudian menyimpan weigh in dan weigh out.

![Demo: lori ditimbang masuk dengan muatan, kemudian keluar kosong, dan tiket menunjukkan berat bersih](docs/images/demo.gif)

- Skrin bertukar hijau hanya apabila berat stabil dan boleh disimpan
- Lori, tank dan treler, dengan berat setiap kontena dan barang di dalamnya
- Senarai yard untuk kontena dan badan yang ditinggalkan, boleh diambil oleh mana-mana lori
- Berat pemandu setiap minggu, ditolak daripada berat lori
- Giliran dengan slot masa, dan skrin luar yang memberitahu pemandu bila perlu masuk
- Pesanan (PO/DO) dengan baki, dan amaran apabila lori melebihi had muatan
- Kamera yang menyimpan gambar setiap timbangan dan mengisi plat
- Lampu isyarat dan palang, melalui relay rangkaian
- Harga, invois dan penyata pembekal, sebagai PDF, melalui emel atau WhatsApp
- Beberapa weighbridge dan cawangan dalam satu sistem
- [API dan webhook](docs/API.md) untuk sistem lain, dan backup disulitkan di luar PC
- Senarai lori dengan berat kosong biasa, dan amaran apabila beratnya lari jauh
- Senarai syarikat dan produk yang mencari ejaan berganda dan menggabungkannya
- Pembetulan tiket tanpa menyentuh berat, dan rekod siapa buat apa
- Tiket, slip cetak, CSV dan ringkasan harian, dalam English dan Melayu
- Berfungsi tanpa internet, pada PC di sebelah weighbridge

Nama dan angka dalam gambar ialah data contoh. Lebih banyak gambar ada dalam [README English](README.md).

## Mula

1. Pasang Node.js 22.13 atau lebih baharu pada PC yang bersambung dengan indicator.
2. Windows: klik dua kali `start.bat`. Sistem lain: `npm install` kemudian `npm start`.
3. Buka http://localhost:8080 dan cipta akaun admin.

Sistem bermula dengan simulator. Untuk PC atau telefon lain dalam rangkaian yang sama, set `HOST=0.0.0.0` sebelum mula. Trafik tidak disulitkan (HTTP), jadi guna dalam rangkaian dalaman sahaja.

### Naik taraf

1. Tutup sistem lama dan simpan satu salinan folder `data`.
2. Ekstrak versi baharu ke folder baharu, kemudian salin folder `data` lama ke dalamnya.
3. Buka `start.bat` dalam folder baharu. Database dikemas kini sendiri. Pemasangan pertama dalam folder baharu perlu internet.

| Variable | Asal | Kegunaan |
|---|---|---|
| `HOST` | `127.0.0.1` | Alamat server |
| `PORT` | `8080` | Port web |
| `DATA_DIR` | `./data` | Lokasi database dan backup |

## Bahasa dan nama sistem

- Bahasa asal ialah English. Tukar kepada **Melayu** pada halaman log masuk, di menu sisi, atau di **More** pada telefon. Pilihan disimpan pada browser itu sahaja.
- Slip dan CSV mengikut bahasa yang sedang dipilih.
- Nama sistem dan nama syarikat boleh ditukar di **Tetapan > Umum**. Slip menggunakan nama syarikat.
- Terjemahan disimpan dalam `public/lang.js`.

## Sambung indicator sebenar

1. Pasang kabel serial/USB dan tetapkan output indicator kepada *continuous*. Tutup perisian lain yang menggunakan port COM yang sama.
2. Buka **Tetapan > Weighbridge**, pilih **Indicator sebenar** dan port, kemudian tekan **Kesan tetapan automatik**.
3. Bandingkan berat yang dijumpai dengan paparan indicator, kemudian tekan **Betul, guna tetapan ini**.

Jika tidak dijumpai, buka **Tetapan serial manual** dan isi nilai daripada manual indicator. **Data mentah** menunjukkan apa yang diterima.

Sebelum digunakan untuk urusan sebenar, bandingkan paparan sistem dengan paparan indicator untuk beberapa berat, termasuk kosong dan bermuatan penuh.

## Lori, treler, kontena dan tank

- **Lori dan tank:** dua timbangan, masuk dan keluar. Berat barang ialah bezanya.
- **Treler / kontena:** timbang setiap kali muatan berubah, dan pilih apa yang ada pada lori ketika itu. Kepala lori, badan dan setiap kontena ialah unit berasingan. Kontena atau badan yang ditinggalkan muncul di **Yard** dan boleh diambil oleh mana-mana lori, termasuk lori yang sama.
- Berat barang = berat berisi - berat kosong bagi unit yang sama. Kepala lori ditimbang pada setiap lawatan, jadi perbezaan antara lori tidak menjejaskan kiraan.
- Jika badan dan kontena ditinggalkan serta diambil bersama, berat barang masih dapat dikira walaupun kedua-duanya tidak pernah ditimbang berasingan.
- Untuk berat setiap satu bagi dua kontena, tinggalkan atau ambil satu demi satu dan timbang selepas setiap satu. Jika tidak cukup timbangan, sistem menyatakan apa yang belum diketahui dan tidak meneka.

## Pemandu

- Daftar pemandu dan timbang mereka setiap minggu di halaman **Pemandu**. Pemandu yang beratnya sudah tujuh hari ditanda **Perlu timbang**. Operator boleh rekod berat; tukar nama dan nyahaktifkan untuk admin sahaja.
- Pilih pemandu pada setiap timbangan. Beratnya ditolak daripada berat lori. Tanda **Pemandu turun semasa ditimbang** jika tiada pemandu di atas lori.
- Tiket menyimpan berat pemandu pada masa itu. Kemas kini mingguan tidak mengubah tiket lama atau lori yang masih di dalam.
- Pemandu yang sama masuk dan keluar tidak mengubah berat barang. Jika pemandu bertukar atau turun, bezanya dikira.
- Jika berat salah seorang pemandu belum ada, berat pemandu tidak ditolak langsung dan sistem memberi amaran apabila ia menjejaskan kiraan.

## Senarai

- **Lori**, **syarikat** dan **produk** diisi sendiri apabila lori ditimbang. Selepas naik taraf, senarai bermula dengan semua yang ada dalam tiket lama.
- Berat kosong biasa ialah nilai tengah lima lawatan terakhir, selepas sekurang-kurangnya dua lawatan. Admin boleh daftarkan berat tetap. Bagi treler, ini berat kepala sahaja.
- Jika berat kosong lari lebih 300 kg, sistem bertanya sebelum menyimpan. Had ini boleh ditukar di **Tetapan > Umum**.
- Nama mengikut ejaan dalam senarai, jadi huruf besar atau jarak lebih tidak lagi mencipta syarikat kedua. Nama yang hampir sama ditunjuk semasa menaip.
- **Mungkin nama yang sama** menunjukkan nama yang serupa. Gabungan menukar semua tiket lama dan laporan kepada satu nama dan tidak boleh dibatalkan.
- Operator boleh lihat senarai. Hanya admin boleh mengubahnya.

## Beberapa weighbridge

- Tambah di **Tetapan > Weighbridge**, setiap satu dengan indicator, kamera, lampu dan awalan tiket sendiri. Indicator mesti bersambung dengan PC yang menjalankan DockNet.
- Lori boleh weigh in di satu weighbridge dan weigh out di weighbridge lain.
- Isi **Cawangan** jika tempatnya berbeza. Giliran diasingkan mengikut cawangan, dan rekod serta ringkasan boleh ditapis.
- Dua tapak yang berjauhan perlu DockNet masing-masing, kecuali isyarat serial indicator sampai ke PC yang sama (contohnya melalui penukar serial ke rangkaian dengan port COM maya).

## Giliran dan pesanan

- **Giliran:** tempah slot masa untuk lori, atau tekan **Lori sampai** untuk beri nombor. **Panggil** memaparkan nombor di skrin luar. Selepas weigh in, lori keluar daripada giliran.
- **Pesanan:** pilih pesanan semasa weigh in. Halaman itu menunjukkan jumlah yang sudah dihantar dan bakinya. Isi berat pada DO untuk melihat bezanya.
- **Had muatan:** tetapkan bagi setiap jenis kenderaan di **Tetapan > Umum**, atau bagi satu lori dalam **Senarai**. Had ialah untuk lori dan muatan sekali. Boleh tetapkan supaya hanya admin melepaskan lori yang lebih muatan.
- Setiap modul boleh ditutup di **Tetapan > Umum**.

## Kamera, lampu dan palang

- **Kamera:** isi alamat snapshot (JPEG) di **Tetapan > Weighbridge**. Gambar disimpan dalam `data/photos` pada setiap timbangan.
- **Bacaan plat** perlukan salah satu: kamera yang membaca plat sendiri dan menghantarnya kepada DockNet, atau servis pembaca plat seperti Plate Recognizer. Jika guna servis, gambar dihantar ke sana. Operator sentiasa boleh membetulkan plat.
- **Lampu dan palang:** satu arahan setiap baris untuk relay rangkaian, `http://...` atau `modbus://alamat/unit/coil/on` (`on`, `off` atau `pulse`).
- **DockNet hanya menghantar arahan buka. Palang mesti ada sensor keselamatan (loop atau photocell) dan pengawal sendiri supaya tidak menutup ke atas lori atau orang.**
- **Skrin luar:** buka pautannya pada TV atau tablet. Ia menunjukkan berat, arahan kepada pemandu dan giliran seterusnya.

## Harga, invois dan penghantaran

- Tetapkan harga setan bagi setiap produk, bagi satu syarikat, atau pada pesanan. **Invois > Belum diinvois** mengumpulkan tiket yang belum masuk invois.
- Invois yang sudah dikeluarkan kekal dengan harga dan cukainya. Jika salah, batalkan dan keluarkan yang baharu. Tiket dalam invois tidak boleh dibatalkan selagi invois itu belum dibatalkan.
- Belian menjadi penyata pembekal untuk bayaran.
- Invois ialah PDF. **Ia tidak dihantar ke MyInvois (e-Invois LHDN)**; guna sistem akaun anda untuk itu.
- Emel perlukan server emel sendiri (SMTP) di **Tetapan > Penghantaran**. DockNet boleh mengemel slip apabila lori keluar dan laporan setiap hari. WhatsApp dibuka dengan butiran siap ditulis untuk dihantar.

## Pembetulan dan sejarah

- **Betulkan butiran** pada tiket mengubah plat, urusan, syarikat, produk, nombor DO dan catatan. Berat, masa dan pemandu tidak boleh diubah: batalkan tiket dan timbang semula.
- Operator boleh betulkan tiket selagi lori masih di dalam. Tiket yang selesai perlu admin dan sebab.
- Tiket ditanda **Dibetulkan** dan menyimpan nilai lama. Slip menunjukkan siapa yang membetulkan dan bila.
- **Tetapan > Sejarah** (admin) menyenaraikan setiap timbangan, pembetulan, pembatalan, perubahan senarai, perubahan tetapan dan log masuk, dengan tapisan tarikh, jenis dan orang.

## Cara berat disahkan

- Frame rosak atau tidak lengkap ditolak. Checksum disemak bagi format yang memilikinya.
- Median tiga bacaan membuang satu bacaan yang melompat akibat gangguan.
- Berat mesti kekal dalam toleransi sepanjang tempoh stabil.
- Server mengambil berat sendiri. Browser tidak boleh menghantar nilai berat, kecuali entri manual oleh admin yang ditanda pada tiket.
- Selepas simpan, kenderaan mesti turun sebelum berat seterusnya boleh direkod.

## Data

Database: `data/weighbridge.db`. Backup harian: `data/backup/` (30 terakhir).

Sediakan salinan di luar PC di **Tetapan > Backup**: folder Google Drive, OneDrive atau rangkaian, storan S3 (Cloudflare R2, Backblaze B2, Wasabi, Amazon S3) atau WebDAV (Nextcloud). Dengan password backup, salinan disulitkan. Tanpa password itu ia tidak boleh dibuka, jadi simpan di tempat selamat. Gambar tidak termasuk dalam backup; salin `data/photos` sendiri jika perlu.

Untuk pulihkan, hentikan DockNet dan jalankan ini dalam foldernya:

```sh
npm run restore -- fail-backup data/restored.db "password backup"
```

Kemudian tukar nama `data/weighbridge.db` untuk menyimpannya, padam `weighbridge.db-wal` dan `weighbridge.db-shm` jika ada, dan tukar nama `restored.db` kepada `weighbridge.db`. Mulakan DockNet semula.

Test: `npm test`

## Lesen

[MIT](LICENSE). Font Onest kekal di bawah lesennya sendiri, [SIL Open Font License 1.1](public/onest-LICENSE.txt).
