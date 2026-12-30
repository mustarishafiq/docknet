# DockNet

[English](README.md)

Membaca berat daripada indicator weighbridge, menunggu berat stabil, kemudian menyimpan weigh in dan weigh out.

![Demo: lori ditimbang masuk dengan muatan, kemudian keluar kosong, dan tiket menunjukkan berat bersih](docs/images/demo.gif)

- Skrin bertukar hijau hanya apabila berat stabil dan boleh disimpan
- Lori, tank dan treler, dengan berat setiap kontena dan barang di dalamnya
- Potongan lembapan, kotoran atau pembungkusan, ikut peratus atau kg, dipaparkan pada slip
- Timbang sekali untuk lori tetap, guna berat kosong yang sudah direkod
- Senarai yard untuk kontena dan badan yang ditinggalkan, boleh diambil oleh mana-mana lori
- Berat pemandu setiap minggu, ditolak daripada berat lori
- Giliran dengan slot masa, dan skrin luar yang memberitahu pemandu bila perlu masuk
- Pesanan (PO/DO) dengan baki, dan amaran apabila lori melebihi had muatan
- Kamera yang menyimpan gambar setiap timbangan dan mengisi plat
- Lampu isyarat dan palang, melalui relay rangkaian
- Harga, invois dan penyata pembekal, sebagai PDF, melalui emel atau WhatsApp
- Penyata pelanggan yang menunjukkan berapa lama setiap jumlah tertunggak
- Eksport invois ke SQL Account, AutoCount, Xero dan QuickBooks
- Halaman peribadi untuk setiap pelanggan, dengan muatan, pesanan, invois dan penyatanya sendiri
- Skrin sentuh untuk pemandu menimbang sendiri
- Slip, invois dan penyata dihantar sendiri melalui WhatsApp, daripada nombor perniagaan anda
- Bayaran separa dengan cara bayaran dan resit bernombor, serta baki pada setiap invois
- E-invois dihantar terus ke MyInvois LHDN: jualan, nota kredit, debit dan bayaran balik, belian self-billed dan satu invois gabungan setiap bulan, dengan kod QR pada PDF
- Beberapa weighbridge dan cawangan dalam satu sistem, dan halaman ibu pejabat untuk tapak yang berjauhan
- [API dan webhook](docs/API.md) untuk sistem lain, dan backup rekod serta gambar yang disulitkan di luar PC
- Senarai lori dengan berat kosong biasa, dan amaran apabila beratnya lari jauh
- Peringatan sebelum cukai jalan, PUSPAKOM, lesen memandu dan sijil penentukuran tamat
- Senarai syarikat dan produk yang mencari ejaan berganda dan menggabungkannya
- Pembetulan tiket tanpa menyentuh berat, dan rekod siapa buat apa
- Laporan ikut produk, syarikat, lori, pemandu, hari, bulan atau jam, dalam PDF atau Excel
- Lima peranan pengguna: admin, penyelia, operator, akaun dan pemerhati
- English dan Melayu, pada skrin dan setiap dokumen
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

- Daftar pemandu dan timbang mereka setiap minggu di halaman **Pemandu**. Pemandu yang beratnya sudah tujuh hari ditanda **Perlu timbang**. Operator boleh rekod berat; tukar nama dan nyahaktifkan perlu peranan yang boleh mengubah senarai.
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
- Operator boleh lihat senarai. Admin, penyelia dan akaun boleh mengubahnya.

## Beberapa weighbridge

- Tambah di **Tetapan > Weighbridge**, setiap satu dengan indicator, kamera, lampu dan awalan tiket sendiri. Indicator mesti bersambung dengan PC yang menjalankan DockNet.
- Lori boleh weigh in di satu weighbridge dan weigh out di weighbridge lain.
- Isi **Cawangan** jika tempatnya berbeza. Giliran diasingkan mengikut cawangan, dan rekod serta ringkasan boleh ditapis.

## Ibu pejabat dan tapak yang berjauhan

Setiap tapak menjalankan DockNet sendiri, jadi timbangan tetap berjalan walaupun internet terputus. Semua tapak menghantar rekod ke satu ibu pejabat, yang memaparkan semuanya di halaman **Tapak**: berat semasa, tiket, yard, invois dan jumlah.

1. Di ibu pejabat, buka **Tetapan > Ibu pejabat**, pilih **Ibu pejabat** dan simpan. Di halaman **Tapak**, tekan **Tambah tapak** dan salin kuncinya.
2. Di tapak, buka **Tetapan > Ibu pejabat**, pilih **Tapak**, kemudian isi alamat ibu pejabat dan kunci itu.
3. Rekod lama dihantar dahulu. Selepas itu, perubahan sampai dalam beberapa saat. Selepas internet terputus, tapak menyambung semula sendiri.

- Tapak yang menyambung ke ibu pejabat, jadi hanya ibu pejabat perlu alamat yang boleh dicapai. Melalui internet, guna VPN (seperti Tailscale) atau letakkan DockNet di belakang reverse proxy HTTPS. Jangan buka port HTTP biasa ke internet.
- Ibu pejabat boleh menghantar syarikat, produk dan harga ke semua tapak.
- Rekod tapak hanya boleh dilihat di ibu pejabat. Betulkan di tapak itu sendiri.
- Gambar kamera kekal di tapak.

## Potongan, timbang sekali dan tarikh tamat

- **Potongan:** isi peratus, kg atau kedua-duanya semasa weigh out. Tetapkan potongan biasa bagi sesuatu produk di **Senarai > Produk** dan ia diisi sendiri. Bagi kontena, tetapkan di **Yard**. Slip menunjukkan berat sebelum dan selepas potongan. Selepas tiket selesai, hanya admin atau penyelia boleh mengubahnya, dengan sebab.
- **Timbang sekali:** apabila lori tetap masuk dengan muatan, hidupkan **Timbang sekali sahaja** untuk guna berat kosongnya yang sudah direkod. Lori tidak perlu ditimbang kosong. Slip menyatakan berat kosong itu direkod lebih awal, dan bila. Tetapkan berapa hari berat itu boleh diguna di **Tetapan > Umum**. 0 mematikannya.
- **Tarikh tamat:** isi pada setiap lori, pemandu dan weighbridge. **Senarai > Tarikh tamat** menunjukkan apa yang perlu diperbaharui, operator nampak peringatan semasa lori itu ditimbang, dan laporan harian menyenaraikannya.

## Giliran dan pesanan

- **Giliran:** tempah slot masa untuk lori, atau tekan **Lori sampai** untuk beri nombor. **Panggil** memaparkan nombor di skrin luar. Selepas weigh in, lori keluar daripada giliran.
- **Pesanan:** pilih pesanan semasa weigh in. Halaman itu menunjukkan jumlah yang sudah dihantar dan bakinya. Isi berat pada DO untuk melihat bezanya.
- **Had muatan:** tetapkan bagi setiap jenis kenderaan di **Tetapan > Umum**, atau bagi satu lori dalam **Senarai**. Had ialah untuk lori dan muatan sekali. Boleh tetapkan supaya hanya admin atau penyelia melepaskan lori yang lebih muatan.
- Setiap modul boleh ditutup di **Tetapan > Umum**.

## Kamera, lampu dan palang

- **Kamera:** isi alamat snapshot (JPEG) di **Tetapan > Weighbridge**. Gambar disimpan dalam `data/photos` pada setiap timbangan.
- **Bacaan plat** perlukan salah satu: kamera yang membaca plat sendiri dan menghantarnya kepada DockNet, atau servis pembaca plat seperti Plate Recognizer. Jika guna servis, gambar dihantar ke sana. Operator sentiasa boleh membetulkan plat.
- **Lampu dan palang:** satu arahan setiap baris untuk relay rangkaian, `http://...` atau `modbus://alamat/unit/coil/on` (`on`, `off` atau `pulse`).
- **DockNet hanya menghantar arahan buka. Palang mesti ada sensor keselamatan (loop atau photocell) dan pengawal sendiri supaya tidak menutup ke atas lori atau orang.**
- **Skrin luar:** buka pautannya pada TV atau tablet. Ia menunjukkan berat, arahan kepada pemandu dan giliran seterusnya.

## Kiosk pemandu

1. Buka **Tetapan > Weighbridge**, pilih **Skrin pemandu**, kemudian di bawah **Kiosk pemandu** pilih di mana pemandu berada: dalam lori, atau di luar.
2. Buka pautan kiosk pada skrin sentuh di sebelah weighbridge.

- Pemandu menaip plat, memilih hantar atau ambil barang, syarikat dan produk, kemudian menekan **Weigh in sekarang**. Semasa keluar, plat sahaja yang perlu.
- Berat datang daripada indicator, sama seperti operator. Pemandu tidak boleh memasukkan berat.
- Treler, lori lebih muatan dan apa-apa yang perlukan keputusan diserahkan kepada operator, dan tiada apa direkodkan.
- Sesiapa yang ada pautan boleh menggunakan kiosk. Tekan **Buat pautan baharu** jika pautan itu tersebar.

## Harga, invois dan penghantaran

- Tetapkan harga satu tan bagi setiap produk, bagi satu syarikat, atau pada pesanan. **Invois > Belum diinvois** mengumpulkan tiket yang belum masuk invois.
- Invois yang sudah dikeluarkan kekal dengan harga dan cukainya. Jika salah, batalkan, atau tekan **Pelarasan** untuk keluarkan nota kredit, debit atau bayaran balik. Tiket dalam invois tidak boleh dibatalkan selagi invois itu belum dibatalkan.
- **Bayaran:** tekan **Rekod bayaran** pada invois untuk jumlah penuh atau sebahagian. Setiap bayaran ada resit sendiri untuk dihantar. Bayaran yang tersilap boleh dibatalkan dengan sebab, dan nombornya tidak diguna semula.
- Belian menjadi penyata pembekal untuk bayaran.
- Emel perlukan server emel sendiri (SMTP) di **Tetapan > Penghantaran**. DockNet boleh mengemel slip apabila lori keluar dan laporan setiap hari. WhatsApp dibuka dengan butiran siap ditulis untuk dihantar.

### Penyata dan baki

**Invois > Baki** menyenaraikan siapa berhutang dengan anda dan siapa yang anda hutang, dikumpulkan ikut berapa hari sudah lewat. Buka syarikat untuk penyatanya, kemudian hantar, cetak atau simpan sebagai Excel.

### Sistem perakaunan

Tekan **Eksport** di halaman **Invois**, pilih sistem dan tempoh, dan isi kod akaun sekali sahaja. SQL Account dan AutoCount mendapat fail Excel, Xero dan QuickBooks mendapat CSV, dan ada fail Excel biasa untuk sistem lain. Setiap muatan ialah satu baris, dan jumlahnya sama dengan invois hingga ke sen.

- Kali pertama, bandingkan lajur pada skrin import dan cuba dengan satu invois. Lajur invois QuickBooks sama dengan contoh rasmi Intuit. Yang lain belum disemak dengan templat rasmi.
- SQL Account: buka fail dalam [program import Excel](https://docs.sql.com.my/sqlacc/miscellaneous/acc-xls-mdb-import) miliknya, satu helaian pada satu masa, dan padankan lajur dengan menariknya. SQL Account mengenakan bayaran untuk fail yang melebihi 100 baris.
- QuickBooks Online menerima sehingga 100 invois dan 1,000 baris dalam satu fail, dan tidak menerima nota kredit. DockNet memberi amaran jika fail terlalu besar, dan memberitahu berapa nota yang perlu dimasukkan sendiri. Hidupkan custom transaction numbers dahulu, jika tidak nombor invois anda akan diganti.

### WhatsApp automatik

DockNet boleh menghantar slip apabila lori keluar, invois apabila dikeluarkan, dan penyata pada 1 hari bulan. Ini menggunakan WhatsApp Cloud API daripada Meta, yang mengenakan bayaran untuk mesej.

1. Di Meta for Developers, tambah WhatsApp pada aplikasi perniagaan. Salin **phone number ID** dan **access token** yang kekal.
2. Isi kedua-duanya di **Tetapan > Penghantaran** dan tekan **Uji**.
3. Tekan **Templat mesej** dan tambah empat teks itu dalam WhatsApp Manager. Meta perlu meluluskannya sebelum boleh dihantar.
4. Hidupkan apa yang hendak dihantar. Ia pergi ke nombor telefon syarikat yang disimpan dalam **Senarai**.

### Portal pelanggan

Buka syarikat dalam **Senarai** dan tekan **Buat pautan**. Dengan pautan itu, syarikat melihat muatan, slip, pesanan, invois dan penyatanya sendiri, dan tiada apa tentang syarikat lain. Tiada password, jadi hantar kepada syarikat itu sahaja. Pautan boleh diganti atau dimatikan bila-bila masa.

Pelanggan di luar rangkaian perlukan alamat yang sampai ke PC ini. Letakkan DockNet di belakang reverse proxy HTTPS atau tunnel, kemudian isi alamatnya di **Tetapan > Sambungan**.

## MyInvois (e-Invois LHDN)

1. Di portal MyInvois, daftar sistem ERP anda untuk dapatkan Client ID dan Client Secret. Portal ujian (preprod) menggunakan yang berasingan.
2. Buka **Tetapan > MyInvois**, pilih **Uji**, isi kedua-duanya dan lengkapkan butiran cukai syarikat anda. Tekan **Uji sambungan**.
3. Isi butiran cukai setiap pelanggan di **Senarai > Syarikat**, atau terus daripada invois. TIN boleh disemak dengan LHDN.
4. Buka invois dan tekan **Hantar ke MyInvois**, atau hidupkan penghantaran sebaik invois dikeluarkan.
5. Apabila invois ujian diterima, tukar ke **Sebenar** dengan Client ID dan Client Secret sebenar.

- Apabila LHDN menerima invois, PDF mendapat kod QR dan ID e-invois. Jika tidak, DockNet tunjukkan sebabnya supaya boleh dibetulkan dan dihantar semula.
- Jika internet terputus semasa menghantar, DockNet semak dahulu sama ada LHDN sudah menerima invois itu sebelum menghantar semula.
- Membatalkan invois yang sah turut membatalkannya di LHDN, dan ini hanya boleh dalam tempoh 72 jam. Selepas itu, DockNet menawarkan nota kredit.
- **Pelarasan:** buka invois, tekan **Pelarasan**, kemudian pilih nota. Invois mesti sah di LHDN sebelum notanya dihantar.
  - **Nota kredit:** mengurangkan jumlah yang perlu dibayar, untuk muatan tertentu atau sejumlah wang. Muatan yang dikredit boleh diinvois semula jika anda pilih.
  - **Nota debit:** menambah caj, dengan tarikh bayaran dan status bayarannya sendiri.
  - **Nota bayaran balik:** mengesahkan wang sudah dipulangkan. Invois mesti ditanda sudah bayar dahulu. DockNet tidak memindahkan wang itu.
- **Self-billed:** biasanya pembekal mengeluarkan e-invois sendiri. Untuk pembekal yang tidak berniaga, atau dari luar negara, hidupkan self-billed dalam butiran cukai syarikat itu, kemudian hantar penyata pembekal.
- **Gabungan:** untuk pembeli yang tidak meminta e-invois, **Invois > Gabungan** memasukkan invois dan tiket tunai bulan itu ke dalam satu e-invois. LHDN mahukannya dalam 7 hari selepas bulan tamat. Jualan melebihi RM10,000 perlu e-invois sendiri, kecuali perniagaan anda masih dalam tempoh kelonggaran LHDN (**Tetapan > MyInvois**).
- Semua ini mengikut [Garis Panduan Khusus e-Invois](https://www.hasil.gov.my/wp-content/uploads/irbm-e-invoice-specific-guideline.pdf) LHDN versi 4.7. Hanya dokumen dalam RM dihantar.
- DockNet menggunakan e-invois versi 1.0 yang tidak perlukan sijil digital. LHDN merancang untuk menamatkan versi itu pada tarikh yang belum diumumkan.
- Sahkan jenis cukai, kod MSIC dan kod klasifikasi dengan akauntan anda.

## Pengguna dan peranan

Tambah pengguna di **Tetapan > Pengguna**.

| Peranan | Boleh buat |
|---|---|
| Admin | Semua perkara, termasuk tetapan dan pengguna |
| Penyelia | Penimbangan, berat manual, pembetulan, senarai dan pesanan |
| Operator | Penimbangan, giliran dan yard |
| Akaun | Harga, invois, bayaran, eksport, senarai dan pesanan. Tiada penimbangan |
| Pemerhati | Lihat rekod dan laporan sahaja |

## Pembetulan dan sejarah

- **Betulkan butiran** pada tiket mengubah plat, urusan, syarikat, produk, nombor DO dan catatan. Berat, masa dan pemandu tidak boleh diubah: batalkan tiket dan timbang semula.
- Operator boleh betulkan tiket selagi lori masih di dalam. Tiket yang selesai perlu admin atau penyelia, dan sebab.
- Tiket ditanda **Dibetulkan** dan menyimpan nilai lama. Slip menunjukkan siapa yang membetulkan dan bila.
- **Tetapan > Sejarah** (admin) menyenaraikan setiap timbangan, pembetulan, pembatalan, perubahan senarai, perubahan tetapan dan log masuk, dengan tapisan tarikh, jenis dan orang.

## Cara berat disahkan

- Frame rosak atau tidak lengkap ditolak. Checksum disemak bagi format yang memilikinya.
- Median tiga bacaan membuang satu bacaan yang melompat akibat gangguan.
- Berat mesti kekal dalam toleransi sepanjang tempoh stabil.
- Server mengambil berat sendiri. Browser tidak boleh menghantar nilai berat, kecuali entri manual oleh admin atau penyelia, yang ditanda pada tiket.
- Selepas simpan, kenderaan mesti turun sebelum berat seterusnya boleh direkod.

## Data

Database: `data/weighbridge.db`. Backup harian: `data/backup/` (30 terakhir).

Sediakan salinan di luar PC di **Tetapan > Backup**: folder Google Drive, OneDrive atau rangkaian, storan S3 (Cloudflare R2, Backblaze B2, Wasabi, Amazon S3) atau WebDAV (Nextcloud). Dengan password backup, salinan disulitkan. Tanpa password itu ia tidak boleh dibuka, jadi simpan di tempat selamat. Beberapa tapak boleh berkongsi satu tempat backup: setiap DockNet meletakkan kod sendiri pada nama fail. Hidupkan **Salin gambar kamera sekali** untuk sertakan gambar. Gambar baharu disalin dalam seminit, dan salinannya kekal walaupun gambar lama dipadam daripada PC.

Untuk pulihkan, hentikan DockNet dan jalankan ini dalam foldernya:

```sh
npm run restore -- fail-backup data/restored.db "password backup"
```

Kemudian tukar nama `data/weighbridge.db` untuk menyimpannya, padam `weighbridge.db-wal` dan `weighbridge.db-shm` jika ada, dan tukar nama `restored.db` kepada `weighbridge.db`. Mulakan DockNet semula. Jika gambar turut disalin, buka **Tetapan > Backup** dan tekan **Ambil semula**.

Test: `npm test`

## Lesen

[MIT](LICENSE). Font Onest kekal di bawah lesennya sendiri, [SIL Open Font License 1.1](public/onest-LICENSE.txt).
