# CHAOS ENGINE — P1 BASELINE (beku, 2 Des 2026 ~21:50 WIB)

Baseline ini adalah kondisi P1 persis seperti yang dilaporkan di
`~/workspace/your_files/laporan-tunggal-chaos-engine-p0-p1-2026-12-02.txt`.
Di-commit + di-tag `p1`. Perubahan apa pun di P2.1 harus diukur terhadap
baseline ini, dan baseline test lama tidak boleh diubah tanpa dokumentasi.

## Status P1 (terverifikasi independen oleh Muse)

- `npm run build`: BERHASIL (7,21 dtk; hanya warning ukuran chunk Phaser).
- `npm test`: 175/175 LOLOS, 15 file. `npx tsc --noEmit`: bersih, 0 error.
- Per-file: world 3/3, world-gen 20/20, agents 23/23, economy 10/10,
  politics 11/11, beliefs 8/8, interface 25/25, persistence 20/20,
  determinism 8/8, persistence-qa 6/6, regression 10/10, quality-gates 8/8,
  adversarial 8/8, economy-qa 14/14, benchmark 1/1.

## Benchmark P1 (seed 731942, 100 NPC)

| Hari | Total ms | ms/hari | Hidup | Event |
|-----:|---------:|--------:|------:|------:|
| 100  |   96,4   |  0,964  | 100/100 | 33 |
| 500  |  345,0   |  0,690  | 100/100 | 305 |
| 1000 |  836,7   |  0,837  | 100/100 | 637 |
|10000 | 3121,0   |  0,312  | 0/100   | 3573 |

## Kepunahan 10.000 hari P1 (cacat yang harus diperbaiki P2.1)

Semua 5 seed punah di hari yang hampir sama (struktural, bukan varians):
731942 -> 1874; 1234 -> 1813; 99 -> 1865; 42 -> 1843; 7 -> 1869.

Akar (dari kode utility.ts): skor SOCIALIZE = 25 + min(10, closeTies).
Seiring relasi menumpuk, SOCIALIZE naik ke 35 dan mengalahkan WORK (~30).
NPC berhenti bekerja, produksi makanan runtuh, kelaparan massal.
Target P2.1: TIDAK ADA kepunahan dari cacat scoring/ekonomi di 10.000 hari,
di 5 seed, di 5 skenario — sementara krisis tetap mungkin terjadi.

## Fakta beku P1

- Seed default 731942; peta 64x64; 100 NPC; 2 desa (Ashford 17,19 +
  Mossreach 47,43); 3 faksi; cap event 5000; cap stok 300/desa.
- Step order: agents -> economy -> politics -> beliefs.
- Demand makanan 0,5/kapita/hari; foraging 0,1/kapita/hari (rebalance
  Agent 03, dikonfirmasi Muse — lihat OBS-13).
- Harga derived (priceOf); terrain derived (getBiomeAt); types.ts v1 beku.
