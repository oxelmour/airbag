# Airbag: ringkasan keputusan (draft)

Status: hasil sesi grilling 1 Desember 2026. Desain UI belum dibahas.
Deadline submission: Selasa 8 Desember 2026, 16:00 ET (= Rabu 9 Desember, 04:00 WIB).

## Produk

- Airbag adalah asuransi wick untuk trader perps di Solana. Jika harga oracle menyentuh batas dalam masa cover, vault membayar trader.
- Secara teknis Airbag adalah touch market. Siapa pun boleh membeli cover, dengan atau tanpa posisi perps.
- Persona utama: trader retail perps yang trading dari HP. Desain mobile-first.
- Track: main track Solana Foundation saja (tanpa pm-AMM atau PREDICT).
- Pitch: "One Airbag for every perp on Solana." Satu alamat wallet, semua posisi dari beberapa DEX, lindungi dengan sekali klik.

## Market dan cover

| Hal | Keputusan |
|---|---|
| Aset | SOL, BTC, ETH, ditambah DEMO-SOL |
| Arah | cover long membayar saat harga turun ke batas, cover short membayar saat harga naik ke batas |
| Durasi | program menerima 15 menit sampai 7 hari. Preset UI: 15m, 1h, 4h, 24h, 3d, 7d. DEMO: 5 menit |
| Nilai klaim | maksimal 100% dari margin, maksimal 1.000 aUSDC per cover |
| Batas default | harga likuidasi digeser 0,5% ke arah harga sekarang (buffer basis risk). User bisa men-drag batas di chart |
| Jarak minimum | 1% dari harga sekarang |
| Premi minimum | 0,10 aUSDC |
| Jeda aktivasi | 2 menit setelah dibeli |
| Data basi | pembelian ditolak jika feed lebih tua dari 120 detik |
| Bentuk cover | akun program yang terikat ke pembeli, tidak bisa dipindahkan. Rent kembali ke pembeli saat ditutup |

## Harga premi

- Rumus peluang menyentuh batas: `P = 2 × (1 − Φ(ln(S/B) / (σ × √T)))`.
- Dihitung on-chain dengan fixed-point (crate `optfix`, `norm_cdf` sekitar 1,3k CU, perhitungan penuh sekitar 9k CU).
- Premi = P × nilai klaim × 1,25. Fee protokol 0%.
- Volatilitas ditulis keeper ke akun config, dibatasi program pada 40–200% per tahun.

## Oracle dan pemicu

- Dua oracle: Pyth dan Chainlink Data Feeds. Cover terpicu jika salah satunya menyentuh batas.
- Program memeriksa owner akun feed dan feed ID sebelum membaca.
- Harga Pyth ditolak jika confidence lebih dari 2% dari harga (diputuskan 4 Des).
- Entri tape dengan waktu setelah jam on-chain tidak bisa memicu cover sampai jam mencapai waktu itu.
- Price tape: keeper memanggil `observe` tiap 3 detik dalam satu transaksi untuk 6 feed (3 aset × 2 oracle). Harga yang tidak berubah dan aset tanpa cover aktif dilewati. `publish_time` duplikat atau lebih tua ditolak.
- Tape: ring buffer 2.048 entri per aset, 16 byte per entri (harga, waktu, sumber). Ada 4 tape (SOL, BTC, ETH, DEMO).
- `trigger`: siapa pun boleh memanggil, tanpa hadiah. Program memeriksa tape, lalu membayar langsung ke wallet pemilik cover.
- DEMO-SOL memakai oracle milik kita. Tombol "Simulate wick" menaruh harga sedikit melewati batas cover yang dipilih, lalu mengembalikannya setelah 30 detik. Siapa pun boleh menekan. Hanya memengaruhi vault DEMO.
- Untuk mainnet nanti: median dari minimal 3 sumber oracle.

## Vault

- Satu vault utama untuk SOL, BTC, ETH di kedua arah. Vault DEMO terpisah.
- Cap eksposur: 25% dana vault per aset per arah.
- Setiap cover mengunci dana klaimnya, jadi vault selalu bisa membayar.
- Premi langsung menambah nilai vault. LP hanya bisa menarik dana yang tidak terkunci, tanpa masa tunggu.
- Share LP dicatat di akun program, bukan token SPL.
- Modal awal: 100.000 aUSDC (vault utama), 10.000 aUSDC (vault DEMO).

## Keamanan dan wewenang

- Admin hanya bisa: mengubah parameter dalam batas yang ditulis di kode (margin premi 10–50%, cap 10–50%, rentang volatilitas), menambah aset dan alamat feed, dan pause.
- Admin tidak bisa: memilih atau membatalkan klaim, menarik dana LP, menghentikan `trigger`, `expire`, atau penarikan dana yang tidak terkunci.
- Pause hanya menghentikan pembelian cover baru.
- Hanya upgrade authority program yang boleh memanggil `initialize_config` (diputuskan 4 Des, setelah audit #83).
- Kunci keeper terpisah dari admin. Keeper hanya bisa `observe`, `trigger`, `expire`, `set_volatility` (dalam batas 40–200%).
- Program upgradeable selama hackathon (disebut terus terang di README). Mainnet: upgrade authority ke multisig.

## Token dan wallet

- Mint sendiri bernama aUSDC. Program menerima mint apa pun dengan 6 desimal (mainnet: USDC asli). Faucet Circle tidak dipakai (20 USDC per 2 jam, reCAPTCHA).
- Burner wallet di localStorage, dengan tombol "Export key". Phantom dan wallet lain lewat Wallet Standard.
- Faucet: 1.000 aUSDC dan 0,01 SOL per burner. Jika SOL devnet menipis, backend menjadi sponsored fee payer.

## Integrasi perp DEX (impor posisi)

- Adapter per DEX mengubah response ke format bersama: `{venue, asset, side, size, entry, liqPrice, marginMode, liqPriceSource}`.
- Browser memanggil `/api/positions?wallet=` di Vercel. Server memanggil semua adapter paralel.
- MVP: Jupiter, Pacifica, Phoenix. Stretch: BULK, Bullet, Raydium Perps. Dilewati: GMTrade (tanpa REST, volume didominasi forex), Velocity/ex-Drift (pendaftaran ditutup), Flash Trade dan Adrena (sudah tutup).
- Input manual tetap jalur utama untuk juri.
- Cross margin: app memeriksa posisi tiap 60 detik. Jika harga likuidasi bergeser melewati batas Airbag, tampilkan peringatan dan tombol "Re-cover". Batas lama tidak diubah otomatis.
- Aset di luar SOL, BTC, ETH tetap ditampilkan dengan label "Coverage coming soon".
- Petunjuk alamat wallet: Phoenix (login email/Google memakai wallet buatan Phoenix), Bullet (wallet Privy bisa berbeda), Pacifica (hanya akun utama terbaca).
- Label sumber harga likuidasi per DEX, contoh Jupiter: "Jupiter oracle (Pyth Lazer + Chainlink + RedStone)".

## Stack dan hosting

| Bagian | Pilihan |
|---|---|
| Program | Rust + **Pinocchio** (final, tidak pindah ke Anchor). Mulai dari template resmi `pinocchio-counter`. `optfix` untuk `norm_cdf` (dicek Day 0 bisa build untuk SBF; jika tidak, tulis aproksimasi sendiri). Tes LiteSVM |
| Oracle parsing | Manual untuk Pyth PriceUpdateV2 dan Chainlink, setelah cek owner dan discriminator. Data akun asli devnet disimpan sebagai fixture tes |
| Validasi | Daftar periksa per instruksi (signer, writable, owner, PDA). Setiap baris punya tes negatif di LiteSVM |
| IDL dan client | Codama macros → IDL → client TS `@solana/kit` (cadangan: web3.js v1) |
| Web | SvelteKit (Svelte 5 runes), Tailwind, `@sveltejs/adapter-vercel`, di Vercel |
| Chart | LayerChart (dipakai di Protect, diterima 4 Des). Rencana awal TradeCanvas / lightweight-charts tidak dipakai |
| Faucet, proxy RPC, impor posisi | server route SvelteKit di Vercel (`/api/faucet`, `/api/rpc` dengan whitelist method dan rate limit, `/api/positions`) |
| Rate limit faucet | Upstash Redis (gratis) per IP dan per wallet, plus Cloudflare Turnstile mode invisible |
| Keeper | Cloudflare Durable Object, alarm tiap 3 detik. Kunci di Worker secret. Cadangan: laptop dengan `pm2` |
| Indexer | Program memancarkan event (buy, trigger, expire, deposit, withdraw). Keeper menyimpannya di SQLite Durable Object dan menyediakan endpoint JSON untuk riwayat, statistik, dan status |
| Pemantauan | Endpoint `/health` keeper. Indikator "Keeper: live / delayed" di UI |
| Analytics | Vercel Web Analytics + angka on-chain dari indexer |
| CI | GitHub Actions: build program, LiteSVM, clippy, svelte-check, Vitest, Prettier. Deploy web lewat Vercel–GitHub, keeper lewat `wrangler deploy` |
| Domain | subdomain gratis `*.vercel.app` |
| Toolchain | Solana CLI (Agave) stabil terbaru, versi dikunci di Day 0 (`rust-toolchain.toml`) |

Struktur repo (monorepo, pnpm workspaces):

```
programs/airbag/   → program Pinocchio (Rust)
app/               → SvelteKit (web, faucet, proxy RPC, impor posisi)
keeper/            → Cloudflare Worker + Durable Object
packages/sdk/      → TS bersama: PDA, client Codama, rumus premi TS, adapter DEX, tipe
```

Rumus premi ada di Rust dan TS. Satu file golden vectors (JSON) dites di keduanya; selisih lebih dari 0,01 aUSDC membuat tes gagal.

## Tes

- LiteSVM: harga premi, cap 25%, data basi, jeda aktivasi, `observe` duplikat, trigger, expire, penarikan LP, batas wewenang admin dan keeper, pause.
- Satu tes end-to-end di devnet sebelum Day 5.
- Lingkungan dev (diputuskan 4 Des): semua dijalankan dulu di Surfpool lokal (fork devnet) di laptop. Setelah lolos, deploy baru ke devnet dengan program ID dan keypair milik owner. Deploy Muse (`DRG6k…`) dibuang.

## Budget SOL devnet (target sekitar 8–9 SOL dengan Pinocchio, dikumpulkan user)

| Kebutuhan | Perkiraan |
|---|---|
| Deploy program (Pinocchio, perkiraan) | di bawah 1 SOL |
| 4 price tape | ~0,9 SOL |
| Fee `observe` | ~1–2 SOL |
| Faucet burner (~100 user) | ~1 SOL |
| Vault, mint, config, cadangan | ~1 SOL |

## Keterbatasan yang dijelaskan di submission

- Wick yang lebih singkat dari interval update oracle (Chainlink ~3 detik, Pyth 32–77 detik di devnet) bisa tidak tertangkap.
- Basis risk: tidak ada DEX besar yang melikuidasi dengan harga Pyth atau Chainlink murni.
- Sponsor feed Pyth di devnet tidak terdokumentasi. Feed Chainlink devnet ditandai "hidden". DEMO-SOL jadi cadangan.
- Pemicu "salah satu oracle" lebih mudah dimanipulasi daripada median. Cukup untuk devnet.
- Jika keeper mati lebih lama dari kapasitas tape, wick periode itu tidak bisa dibuktikan.
- LP yang masuk belakangan tidak ikut premi lama, tapi ikut menanggung klaim cover lama.
- Keeper (volatilitas) dan admin (upgrade) adalah titik kepercayaan.

## Fakta teknis (dicek 1 Desember 2026)

Pyth (devnet):
- Receiver: `rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ` (legacy), `rec2HHDDnjLfj4kE7VyEtFA1HPGQLK33259532cRyHp` (Core Compatible).
- SOL/USD feed ID: `0xef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d`.
- SOL: `7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE` (legacy shard 0, ~32 detik).
- BTC: `APgzQGGdv2qCgBkX6aHVkrGePtBVDDg68GiqaM7rmtf5` (Core Compatible shard 0, ~77 detik).
- ETH: `7odryi4WfoMFHtv2eubdMgP1pqQMmdiXSK1N2tqZ2nRH` (Core Compatible shard 0, ~77 detik).

Chainlink Data Feeds (devnet, owner `HEvSKofvBgfaexv23kMabbYqxasxU3mQ4ibBMEmJWHny`, ~3 detik):
- SOL: `99B2bTijsU6f1GCT73HmdR7HCFFjGMBcPZY6jZ96ynrR`
- BTC: `6PxBx93S8x3tno1TsFZwT5VqP8drrRCbCXygEXYNkFJe`
- ETH: `669U43LNHx7LsVj95uYksnhXUfWKDsdzVqev3V4Jpw3P`

API posisi perp DEX (tanpa auth):
- Jupiter: `GET https://perps-api.jup.ag/v2/positions?walletAddress=` (nilai USD dikali 1e6).
- Pacifica: `GET https://api.pacifica.fi/api/v1/positions?account=` (cross margin: `GET /api/v1/account?account=`).
- Phoenix: `GET https://perp-api.phoenix.trade/v1/trader/state/{wallet}` (ukuran dalam lots, lihat `/v1/view/exchange/market/{sym}`).
- BULK: `POST https://mainnet-api1.bulk.trade/api/v1/account` body `{"type":"fullAccount","user":"<wallet>"}`.
- Bullet: `GET https://tradingapi.bullet.xyz/fapi/v2/positionRisk?address=`.
- Raydium/Orderly: `POST https://api.orderly.org/v1/public/query` body `{"type":"accountState","address":"<wallet>","broker_id":"raydium"}`.

## Desain (landing page, dikonfirmasi 3 Des 2026)

- Figma: file "Airbag — Design References", page "Landing — Airbag". Empat frame: Desktop Light/Dark (1440) dan Mobile Light/Dark (390). Fondasi di page "Foundation — Baseten" (variabel `Baseten / *`, text style `Baseten/*`).
- Arah visual: gaya Baseten (kotak tanpa radius, garis 1 px, tag `::` mono, tabel header mono, footer hitam dengan wordmark besar), aksen gold `#FFBE4D`, font Geist (pengganti Beausite) dan Geist Mono untuk angka.
- Ilustrasi: Hairline. `design/hairline/cushion.js` (figure custom "Cushion", kandidat hero) plus figure bawaan vault dan padlock.
- Angka di landing (harga, premi, statistik vault) adalah contoh dan diberi label "Example numbers, not live".
- Variabel `illustration/*` di `Baseten / Semantic` dipertahankan supaya garis Hairline terlihat di mode Dark.
- Nav desktop tanpa "Docs" (ada di footer).
- Catatan Baseten: `docs/design/baseten-reference.md`.

### Layar aplikasi (Figma page "App — Airbag", mobile 390 px, Light dan Dark)

- **Protect:** impor wallet atau input manual, daftar posisi dengan harga likuidasi dan sumber oracle-nya, chart dengan garis limit yang bisa di-drag (default 0,5% di dalam harga likuidasi), jendela 15M sampai 7D, slider payout, quote, tombol beli. Aset di luar SOL, BTC, ETH tampil sebagai "Coverage soon".
- **My Airbags:** status keeper, cover yang siap diklaim di atas, cover aktif dan pending dengan meter jarak ke limit, riwayat. Ditambah pie alokasi payout per market (`MarketAllocationPie`, permintaan owner, dipertahankan 4 Des).
- **Vault:** statistik, deposit dan withdraw, rincian dana yang terkunci, catatan cara LP untung dan rugi, eksposur per aset dan sisi, aktivitas.
- **Simulate (DEMO-SOL):** langkah Buy, Active, Wick, Paid, chart dengan titik sentuh, tombol "Simulate wick" dan "Reset demo".
- **Burner wallet:** alamat, saldo SOL dan aUSDC, tombol faucet, peringatan kunci hanya ada di browser, tombol export key, opsi Phantom.
- Tab bar bawah: Protect, Airbags, Vault, Demo. Angka contoh pada layar adalah ilustrasi.
- Versi desktop (1440 px) dari kelima layar ada di baris bawah page yang sama ("App Desktop · ...", Light dan Dark). Navigasi atas memakai empat tab, kolom kiri 880 px dan kolom kanan 464 px.

## Belum dibahas

1. Desain layar aplikasi (Protect, My Airbags, Vault, Simulate). Landing page sudah selesai.
2. Cerita submission dan naskah video demo (sekitar Day 5).

## Langkah berikutnya

1. Desain layar aplikasi di Figma (Protect, My Airbags, Vault, Simulate).
2. Jalankan `/to-spec`, lalu `/to-tickets`. Repo, label, dan `docs/agents/` sudah siap.
3. Day 0: cek feed, uji TradeCanvas, cek `optfix` build untuk SBF, setup template `pinocchio-counter`, kunci versi toolchain, kumpulkan SOL.
