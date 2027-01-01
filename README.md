# Human Greed Hunter AI

Solana meme-token scanner dengan engine **paper-trading-only** yang berjalan otonom di server (Cloudflare Worker + D1, cron tiap menit).

## Fitur
- Discovery DexScreener khusus Solana (chain lain tidak dapat membuka posisi). Kandidat discovery saat ini berasal dari token profiles/boosts, bukan seluruh launch on-chain; breadth dihitung dari sampel kandidat tersebut dan tidak boleh dianggap sebagai indeks seluruh pasar.\n- **Agentic market reasoning**: enam agen spesialis (Market Regime, Momentum, Order Flow, Liquidity, Security/Risk, Consensus).\n- Market regime Solana: `RISK_ON`, `NEUTRAL`, `RISK_OFF`, berdasarkan breadth token, buy pressure, dan benchmark harga SOL (1h/6h). Benchmark SOL tidak tersedia = entry dikunci.\n- Skor konsensus transparan dengan risk veto; entry paper hanya jika early accumulation ≥68 dan konsensus ≥76, minimal 5 sampel pasar, rezim `RISK_ON`, keamanan `SAFE`, likuiditas ≥$20.000, volume 24 jam ≥$30.000, dan transaksi ≥50.\n- **Early accumulation scoring**: transaksi beli/jual 5m dan 1h, rasio pembeli, akselerasi volume, usia pool, likuiditas, dan batas anti-kejar-harga. Kandidat tanpa data transaksi terbaru tidak boleh masuk paper entry.\n- Data multi-timeframe 5m/1h/6h/24h, deteksi pump-chasing dan anomali volume/likuiditas.
- Cek keamanan via RugCheck dan GoPlus. Hasil UNKNOWN atau RISK diblokir dari entry.
- Wallet simulasi $50, $5 per posisi, maksimal 3 posisi terbuka.
- Stop loss 12%, take profit 25%, batas rugi harian $5 (circuit breaker).
- **Engine menyala otomatis** setelah deploy. Tidak perlu menekan START, dan dashboard tidak perlu dibuka.
- Setiap posisi dicek harganya **langsung per token** setiap cycle, jadi stop loss/take profit tetap jalan walau token sudah tidak masuk daftar scan.
- Kunci (lock) di D1 mencegah dua cycle berjalan bersamaan.
- **Forward signal evaluation**: sinyal early-accumulation pertama dicatat, lalu return pasar diukur 5/15/30/60 menit kemudian; statistik tersedia di `GET /api/signals` dan dashboard. Ini menguji kualitas sinyal terpisah dari P/L paper trade.
- **Log transaksi** setiap BUY dan SELL (tabel `paper_orders`) dan **laporan untung-rugi** lengkap di dashboard dan `GET /api/report`.
- Simulasi biaya **1% per transaksi** (fee + slippage), diatur lewat `SIM_COST_PCT` di `src/index.js` (0 = nonaktif).

## Setup Cloudflare (sekali saja)
1. Database D1 bernama `human-greed-hunter-db` dan `database_id` di `wrangler.toml` sudah terpasang.
2. Deploy command pada build settings:
   `npx wrangler d1 migrations apply human-greed-hunter-db --remote && npx wrangler deploy`
   Migrasi `0001`–`0004` dijalankan otomatis (0002 menambah log transaksi/lock; 0003 menyimpan sinyal dan return forward; 0004 menambah penyimpanan event on-chain Helius).
3. Untuk deploy dari GitHub Actions, tambahkan repository secrets `CLOUDFLARE_API_TOKEN` (izin Account: Workers Scripts Edit + D1 Edit) dan `CLOUDFLARE_ACCOUNT_ID`. Buka **Actions → Deploy Cloudflare Worker → Run workflow**. Workflow menjalankan migrasi D1 0001–0003 lebih dulu, lalu deploy Worker.\n4. Pasang kunci admin: **Worker > Settings > Variables and Secrets > Add** → tipe **Secret**, nama `ADMIN_KEY`, isi dengan kata sandi panjang buatanmu.
   - Tanpa `ADMIN_KEY`, engine **tetap jalan otomatis**, tetapi tombol STOP / LANJUTKAN / RESET ditolak (aman secara default). Jangan masukkan token Cloudflare ke chat atau source code.

Database ID bukan password. Jangan pernah membagikan API token Cloudflare, private key wallet, atau seed phrase.

## Cara kerja
- Cron Trigger menjalankan satu cycle tiap menit selama engine berstatus running.
- Cycle: (1) cek harga posisi terbuka → tutup bila stop loss/take profit atau tidak ada data harga > 1 jam, (2) bila ada slot dan saldo, scan kandidat dan buka posisi baru. Semua aksi tercatat di log transaksi.
- STOP menghentikan cycle berikutnya (cycle yang sedang berjalan boleh selesai). LANJUTKAN menyalakan lagi. RESET menghapus semua riwayat dan mengembalikan saldo ke $50.
- Jika provider data gagal, error dicatat dan dicoba lagi di menit berikutnya.
- Jumlah token yang dicek per scan dibatasi (`SCAN_LIMIT`) supaya muat di batas subrequest paket gratis Cloudflare.


## On-chain intelligence ingestion (tahap awal)
- Endpoint webhook: `POST /api/onchain/helius`; status: `GET /api/onchain/status` and `GET /api/onchain/intelligence`.
- Tambahkan Cloudflare Worker Secret bernama `HELIUS_WEBHOOK_SECRET`. Nilainya harus sama persis dengan `authHeader` yang dikonfigurasi pada webhook Helius; endpoint memeriksa header `Authorization` (fallback `x-helius-secret`).
- Atur webhook Helius untuk jaringan Solana dan URL Worker di atas. Mulai dari transaksi yang relevan dengan token/wallet/program yang dipantau; jangan mengirim semua transaksi jaringan ke Worker.
- Payload dibatasi 1 MB dan maksimal 50 transaksi per request. Signature dideduplikasi di D1. Data yang disimpan dibatasi ke signature, waktu blok, tipe, fee payer, transfer token/native, dan daftar account.
- Endpoint ini hanya mengumpulkan observasi publik. Belum ada wallet graph, penilaian cluster, launchpad parser, atau keputusan live dari event tersebut. Jangan menganggap fee payer selalu pemilik/beneficial owner.
- Setelah migrasi 0004 diterapkan dan secret/webhook disetel, periksa `/api/onchain/status`; jumlah event harus bertambah setelah webhook mengirim transaksi uji.
- Jangan memasukkan private key atau seed phrase ke webhook, GitHub, atau dashboard.

## Autonomous risk planner
- `src/risk-engine.js` menghitung ukuran posisi dengan batas risiko ekuitas, batas ukuran posisi, dan partisipasi likuiditas.
- Mesin exit menyediakan stop-loss, take-profit bertahap, trailing stop, time stop, dan veto jika status keamanan berubah.
- Planner masih berupa modul keputusan murni dan belum mengendalikan posisi paper yang berjalan, belum menandatangani transaksi, dan belum mengirim swap. Integrasi eksekusi harus melalui paper adapter terlebih dahulu.

## Kebijakan biaya swap Jupiter (pra-integrasi)
- `src/swap-fee-policy.js` membentuk konfigurasi fee prioritas adaptif: mode sniper/kondisi padat memilih `veryHigh`, kondisi normal `high`, dan jaringan sepi `medium`. Jupiter memakai estimasi pasar lokal akun yang ditulis transaksi; batas awal fee prioritas 5.000.000 lamports (0,005 SOL), dapat diturunkan sesuai batas risiko wallet. Simulasi compute-unit dan pemeriksaan cadangan SOL wajib dilakukan sebelum transaksi.
- Kebijakan hanya menghasilkan konfigurasi dan keputusan pra-pemeriksaan; belum memanggil Jupiter, wallet, signer, atau RPC untuk mengirim transaksi.
- Jika cadangan SOL tidak cukup, swap diblokir. Untuk kegagalan yang hasilnya ambigu, status signature wajib diperiksa sebelum membuat transaksi baru. Retry harus memakai quote dan transaksi baru, bukan mengirim ulang transaksi bertanda tangan yang sama.
- Fee jaringan bukan satu-satunya biaya: fee DEX/route, biaya akun token baru (rent), dan slippage harus diperiksa dari quote dan simulasi. Tidak ada jaminan transaksi selalu berhasil.

## Batasan penting
Proyek ini tidak mengirim transaksi blockchain, tidak terhubung ke wallet, dan tidak memperdagangkan dana asli. Agentic layer saat ini adalah sistem multi-agen deterministik yang dapat diaudit, bukan LLM terlatih dan bukan prediksi pump. Data awal belum mencakup parsing transaksi launchpad, riwayat funder-wallet graph, kepemilikan top holders, LP lock verification, atau sentimen sosial terukur. Early score hanya menggunakan agregat 5m/1h dari DexScreener, sehingga belum setara dengan intelijen on-chain penuh. Hasil bersih dari pihak ketiga bukan jaminan token aman. Cron berjalan paling cepat tiap menit. Hasil paper trading **tidak menjamin** hasil dengan uang asli: likuiditas, slippage, biaya jaringan, dan latensi nyata bisa jauh lebih buruk. Evaluasi riwayat minimal beberapa minggu sebelum mempertimbangkan versi riil.

## Jalankan lokal
Butuh Node.js 20+.

    npm install
    npm run dev

## API
- `GET /api/health`
- `GET /api/scan` — scan manual (hanya tampilan), mengembalikan market regime dan skor agen
- `GET /api/agents` — ringkasan keputusan multi-agent, market regime, dan 20 kandidat teratas
- `GET /api/report` — laporan lengkap: ringkasan, posisi, per hari, per alasan keluar, log transaksi, riwayat trade
- `GET /api/signals` — statistik return sinyal awal pada horizon 5/15/30/60 menit
- `GET /api/engine` — status engine
- `POST /api/engine` dengan header `x-admin-key` dan body `{"action":"start"}`, `{"action":"stop"}`, atau `{"action":"reset"}`


The intelligence endpoint summarizes only the latest 500 stored webhook events: observed fee payers, token mints, and repeated transfer edges. These are review leads, not wallet ownership attribution or proof of coordinated activity. It does not trigger trading.
