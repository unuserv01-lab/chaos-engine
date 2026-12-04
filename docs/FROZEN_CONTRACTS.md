# FROZEN CONTRACTS — CHAOS ENGINE P0 → P1

Frozen by Muse (chief architect), 2 Dec 2026 ~21:30 WIB, before Phase A.
These contracts are LOCKED. No agent changes them without Muse's approval.
Propose changes in your report; do not edit the frozen files yourself.

## 1. Ownership map (no two agents edit the same files)

| Agent | Owns (may create/edit) | Must NOT touch |
|-------|------------------------|----------------|
| 01 World | `src/world/**` | `src/core/seed.ts` (frozen), `src/core/types.ts` (propose only) |
| 02 NPC | `src/simulation/agents/**` | `src/core/types.ts` (propose only), `src/simulation/engine.ts` |
| 03 Economy | `src/simulation/economy/**` | `src/core/types.ts` (propose only), `src/simulation/engine.ts` |
| 04 Civilization | `src/simulation/politics/**`, `src/simulation/beliefs/**` (new) | `src/core/types.ts` (propose only), `src/simulation/engine.ts` |
| 05 Renderer | `src/rendering/**`, `src/interface/**` (new), `public/assets/**`, `src/main.ts` | `src/simulation/**`, `src/world/**`, `src/core/**` |
| 06 Persistence | `src/persistence/**` | `src/core/types.ts` (propose only) |
| 07 QA | `tests/**`, `benchmark/**` (new), `docs/QA/**` (new) | `src/**` (never edit source) |

Shared: `docs/MUSE_COMMAND.md`, `docs/GDD.md`, `docs/ARCHITECTURE.md`,
`docs/MODULE_CONTRACTS.md`, `docs/ACCEPTANCE_CRITERIA.md` — read-only for all agents.

## 2. Frozen files (nobody edits without Muse approval)

- `src/core/types.ts` — WorldState v1, NPC, Village, Faction, WorldEvent, Needs,
  Memory, Profession (6), Resource (8), GameMode. Version stays `1` in P1.
  New fields must be OPTIONAL and proposed to Muse first.
- `src/core/seed.ts` — SeededRandom (LCG) is the ONLY randomness source in
  simulation. Algorithm frozen.
- `src/simulation/contracts.ts` — WorldSystem `{ id, step(context) }`,
  SimulationContext `{ world, rng, emit }`, WorldCommand / CommandResult.
- `src/simulation/engine.ts` — owned by Muse. Agents deliver system functions;
  Muse wires the step order.
- `package.json`, `tsconfig.json`, `vite.config.ts` — frozen (no new deps in P1).

## 3. Frozen facts (from P0, verified 2 Dec 21:20)

- Default seed `731942`. Map 64x64. 100 NPCs, 2 villages
  (Ashford 17,19; Mossreach 47,43), 3 factions, 6 professions.
- Same seed + same steps = identical state (reproducibility test passes).
- `npm test` 3/3 passes; `npm run build` passes (after 1-line fix: unused NPC
  import removed from agentSystem.ts).
- `npm install` already done (57 packages). Do NOT run it again.
- No git repository in this project yet. No git operations.

## 4. Frozen step order (engine.stepDay, P1)

1. agents → 2. economy → 3. politics → 4. beliefs → 5. history (append-only)
Observer / player input enters ONLY through validated `WorldCommand` objects,
never by direct state mutation from UI code.

## 5. Event rules (append-only history)

- Every consequential action emits an event. No silent state changes.
- Event id: `event_######` from `world.nextEventNumber++`. `day` = `world.day`.
- `data` holds plain values only (string | number | boolean).
- Cap 5000 events stays (archive layer is a later milestone, not P1).
- NPC knowledge comes ONLY from witnessed events, communication, or records.

## 6. Hard rules for all agents

- TypeScript strict mode. No `any` in new simulation code.
- NO `Math.random` anywhere in `src/simulation`, `src/world`, `src/core`.
- NO Phaser / DOM / browser imports in simulation or world modules.
  Renderer receives a READ-ONLY projection and never mutates world state.
- No hidden global state. No new dependencies.
- Every new module exports its public interface with a doc comment and has a
  vitest test.
- New systems follow the existing function pattern:
  `simulateX(world, rng, emit)` / `simulateX(world, emit)` — see
  `agentSystem.ts` and `economySystem.ts`. Implement `WorldSystem` from
  `contracts.ts` where it fits.
- Verify your own work: `npx tsc --noEmit` and
  `npx vitest run tests/<your-test-file>` only. Do NOT run full `npm run build`
  or full `npm test` in parallel with other agents (dist/ clash) — full
  build/test is Muse's job at integration (Phase B).

## 7. Report format (each agent, on completion)

1. Files created/modified. 2. Architecture decisions. 3. Tests written.
4. Tests executed (command + result). 5. Known bugs. 6. Performance
observations. 7. Remaining work. 8. Assumptions + unresolved dependencies
(incl. any type/contract change you NEED from Muse).

## 8. Lebrel / DeepSeek rules (Agents 01, 02, 04, 05 only)

- Do ALL code generation through the Lebrel helper, one file per call:
  `python3 ~/workspace/custom-connectors/custom.lebrel/bin/lebrel_chat.py --prompt "<full file spec: path, purpose, existing context, exact requirements>" --max-tokens 4000`
  Default model is `lebrel/deepseek-v4.1-flash-uncensored`. Write the returned
  code to the file, then type-check it yourself.
- Max 4 DeepSeek agents run concurrently (verified by test 2 Dec 21:22:
  7 concurrent → 3 hit HTTP 429 "concurrency limit exceeded").
- On HTTP 429: do NOT retry that call. Continue with non-Lebrel work
  (tests, docs, verification) and report the unfinished part.
- Log every Lebrel call in your own file:
  `~/workspace/lebrel-burn/out/chaos-engine/agent-0X-calls.md`
  (model, rough token estimate, rough cost). Lebrel hard stop: 3 Dec 22:00 WIB.

## 9. AMENDMENTS — 2 Dec 2026 ~21:30 WIB (pesan ChatGPT + Tuan)

1. **Agent 07 harus independen.** QA tidak boleh sekadar menjalankan tes
   buatan agen lain. Tulis tes adversarial sendiri — aktif mencoba merusak
   modul agen lain (edge case, pelanggaran determinisme, mutasi state dari
   renderer, dsb).
2. **Muse satu-satunya integrator.** Jangan merge hasil agen secara membabi
   buta. Audit kompatibilitas dulu, lalu jalankan regression test, baru merge.
3. **Prioritaskan hasil sebelum deadline Lebrel (3 Des 22:00 WIB).**
   Jangan kejar banyak fitur jika fondasi simulasi belum stabil. Sedikit
   fitur yang teruji > banyak fitur yang rapuh.
4. **Tiap agen wajib menyerahkan TIGA hal (Tuan): kode, bukti pengujian
   (perintah + hasil test), dan daftar keterbatasan.** Laporan "selesai" saja
   TIDAK diterima.
5. **Keputusan penting (Tuan): Agent 04 JANGAN membangun politik terlalu
   jauh sebelum Agent 02 menyediakan model NPC dan relasi.** Civilization
   harus tumbuh dari perilaku penduduk, bukan sistem politik yang berdiri
   sendiri. Agent 04: bangun interface + kerangka minimal yang membaca
   perilaku NPC; logika politik dalam menunggu model Agent 02.

## 10. P2.1 — LIVING WORLD STABILITY (2 Des 2026 ~21:53 WIB, perintah Tuan)

Tujuan: BUKAN menambah fitur — memastikan dunia benar-benar memiliki
ekosistem yang stabil, dinamis, dan menghasilkan perilaku emergen.

### 10.1 P1 dibekukan
- P1 di-commit dan di-tag `p1` (git repo dibuat 2 Des 21:53). Baseline
  terdokumentasi di `docs/P1_BASELINE.md` (175/175 test; benchmark 100/500/
  1000 hari; kepunahan 10.000 hari di 5 seed: 1813–1874).
- JANGAN mengubah baseline pengujian lama tanpa dokumentasi. Bila sebuah
  test lama harus diubah karena perilaku baru yang benar, jelaskan alasannya
  di laporan + komentar test (seperti yang Muse lakukan di integrasi P1).

### 10.2 Agen aktif P2.1 (agen lain TIDAK menambah fitur baru dulu)
| Agent | Tugas | Owns |
|-------|-------|------|
| 02 NPC | Perbaiki Utility AI + social trap | `src/simulation/agents/**` |
| 03 Economy | Ekonomi + balancing | `src/simulation/economy/**` |
| 07 QA | QA independen, stress test, benchmark | `tests/**`, `benchmark/**`, `docs/QA/**` (never `src/**`) |
| Muse | Arsitektur, integrasi, audit, keputusan final, git | `src/simulation/engine.ts`, integrasi |

### 10.3 Social trap — akar masalah (dari laporan P1 §4 Temuan 2)
- `SOCIALIZE = 25 + min(10, closeTies)` vs `WORK ≈ 30`. Relasi menumpuk
  (CHAT +2, HELP +8) → SOCIALIZE naik ke 35 → mengalahkan WORK → NPC
  berhenti bekerja → makanan runtuh → kepunahan ~hari 1813–1874 di semua seed.
- Agent 02 wajib: audit Utility AI (khususnya skor SOCIALIZE dan WORK);
  terapkan diminishing returns pada bonus relasi; tambahkan respons terhadap
  kelangkaan sumber daya (stok desa sudah menjadi input `chooseAction`);
  pastikan NPC tidak terkunci permanen pada satu aksi.
- SOCIALIZE harus tetap hidup di awal (OBS-07: NPC_BEFRIENDED 0x di 1000
  hari live) — perbaikan tidak boleh membunuh perilaku sosial.

### 10.4 Rebalance ekonomi — hindari dua ekstrem
- Agent 03 wajib: evaluasi produksi, konsumsi, foraging, kapasitas stok,
  dan distribusi sumber daya. Jangan menyelesaikan masalah hanya dengan
  menaikkan produksi secara brutal. Setiap perubahan angka harus punya alasan
  kausal + bukti bahwa perilaku dunia menjadi lebih masuk akal.
- Koordinasi: 03 TIDAK mengubah scoring Agent 02; 02 TIDAK mengubah
  konstanta ekonomi Agent 03. Bila keduanya bersentuhan (misal bonus
  scarcity WORK vs angka demand), laporkan dampaknya ke Muse — Muse yang
  memutuskan.

### 10.5 Benchmark independen (Agent 07)
- Minimal 5 seed × 10.000 hari, 5 skenario: (a) damai; (b) produktivitas
  rendah; (c) gangguan produksi pangan; (d) populasi awal berbeda;
  (e) pemulihan setelah krisis. Skenario diimplementasi di level harness
  (manipulasi state dunia sebelum/saat stepping) — TIDAK butuh perubahan
  production code.
- Catat setiap 100 hari: populasi, makanan, produksi, konsumsi, kematian,
  distribusi aksi NPC, dan event. Tulis hasil ke `benchmark/results/`.
- Benchmark final dijalankan di atas kode TERINTEGRASI (setelah Muse
  mengintegrasikan hasil 02 + 03). Harness harus siap sebelum integrasi
  selesai.

### 10.6 Kriteria penerimaan P2.1 (Tuan)
1. Tidak ada kepunahan akibat cacat scoring atau ekonomi.
2. Krisis tetap mungkin terjadi.
3. Mekanisme pemulihan bekerja dan dapat dibuktikan.
4. Tidak ada aksi NPC yang mendominasi tanpa batas.
5. Determinisme tetap terjaga.
6. Seluruh regression test dan adversarial test lolos.

### 10.7 LARANGAN (Tuan)
- JANGAN mengubah formula hanya demi membuat benchmark hijau. Semua
  perubahan harus punya alasan kausal dan bukti bahwa perilaku dunia menjadi
  lebih masuk akal.

### 10.8 Format laporan tiap agen (4 hal, Tuan)
Kode + bukti pengujian (perintah + hasil) + daftar keterbatasan + dampak
perubahan terhadap sistem lain. Laporan "selesai" saja TIDAK diterima.

### 10.9 Aturan berhenti (Tuan)
Setelah P2.1 lolos, BERHENTI dan laporkan hasil. JANGAN otomatis masuk
P2.2 tanpa persetujuan Owner.

## 11. MANDAT PLAYABLE — GAME UTUH (2 Des 2026 ~22:31 WIB, perintah Tuan)

Target BERUBAH: dari fondasi simulasi menjadi GAME UTUH YANG PLAYABLE.
Muse mendapat mandat melanjutkan sampai Definition of Done tercapai, tanpa
meminta persetujuan Owner per milestone/keputusan teknis rutin. Detail penuh:
`docs/ROADMAP_PLAYABLE.md`. Aturan berhenti §10.9 DICABUT oleh mandat ini —
milestone berjalan otomatis dan berurutan. Laporkan hanya hambatan yang butuh
keputusan Owner; laporan final tunggal saat DoD tercapai.

### 11.1 Tahap A — Playable Core (SEDANG BERJALAN)
Movement, interaksi, Mortal, Observer, inventory, NPC interaction, UI utama.

| Agent | Tugas | Owns |
|-------|-------|------|
| 02 NPC | Dialog + interaksi NPC + rutinitas/wander NPC | `src/simulation/agents/**`, `src/simulation/dialogue/**` (new) |
| 04 Civilization | Observer WorldCommand: validasi + eksekusi + konsekuensi + sejarah | `src/simulation/commands/**` (new) |
| 05 Renderer | Movement input + kamera follow + HUD + panel UI (dialog/inventory) | `src/rendering/**`, `src/interface/**`, `src/main.ts` |
| 06 Persistence | Game save envelope (world + player) + save/load API + autosave | `src/persistence/**` |
| 09 Player (NEW) | Player state, movement logic, inventory, aksi pemain (work/talk/take/give) | `src/player/**` (new) |
| 07 QA | QA independen Tahap A: flow test + adversarial + playtest checklist | `tests/**`, `benchmark/**`, `docs/QA/**` (never `src/**`) |
| Muse | Arsitektur, integrasi, audit, keputusan final, git | `src/simulation/engine.ts`, `src/core/types.ts`, integrasi |

### 11.2 Kontrak Tahap A (beku — perubahan hanya lewat Muse)
- **Player adalah satu NPC.** `world.mode === "mortal"` berarti kamera +
  kontrol mengikuti NPC pertama yang hidup ("kamu"). Posisi pemain =
  posisi NPC itu (`x, y`). Movement mengubah posisi NPC pemain, BUKAN
  state lain. Kematian NPC pemain = pilih NPC hidup lain sebagai "kamu"
  (dunia TIDAK reset) — implementasi pemilihan ulang di Tahap A; warisan/
  legacy menyusul Tahap C.
- **Movement real-time, simulasi tetap tick harian.** Movement (WASD/panah +
  klik) terjadi di layer Phaser dan langsung terlihat; aksi yang memengaruhi
  sim (talk/work/take/give/command) lewat fungsi tervalidasi (bukan mutasi
  mentah dari UI) dan diterapkan segera ke state dengan event bila
  konsekuensial. Step order engine TIDAK berubah (agents → economy →
  politics → beliefs).
- **Collision:** tile air (biome water) tidak bisa dilalui pemain. NPC lain
  tetap di posisinya (wander Agent 02 hanya di dalam radius desa).
- **PlayerState (BARU, di `src/core/types.ts`, disetujui Muse):**
  `PlayerState { npcId: string; inventory: Partial<Record<Resource, number>>;
  gold: number; reputation: Record<string, number>; }` — inventory pemain
  TERPISAH dari stok desa. Semua field opsional di save envelope v2.
- **GameSave envelope v2 (Agent 06):** `{ version: 2; world: WorldState;
  player: PlayerState; savedDay: number; }` — save P1 (v1, world saja) tetap
  terbaca (player default). Save/load via LocalStorageAdapter; autosave tiap
  10 hari simulasi + saat pause.
- **Dialogue (Agent 02):** deterministik dari state NPC (tanpa LLM di dalam
  game). `DialogueLine { speakerId, text, topic, effects? }`. Topik: sapa,
  tanya kabar (needs/relasi), tanya desa (stok), tanya faksi. Talk: relasi
  +2 (cooldown 1 hari per pasangan), memory HELP/CHAT bila relevan.
- **WorldCommand (Agent 04):** sesuai `src/simulation/contracts.ts` —
  `WorldCommand { type: string; actorId?: string; payload: Record<string,
  string | number | boolean> }` (targetId/amount/resource ada di `payload`,
  BUKAN di root). Hasil: `CommandResult { accepted, reason?, events }`.
  Tahap A: `GRANT_FOOD`, `GRANT_GOLD`, `BLESS_VILLAGE`, `CURSE_VILLAGE`,
  `SPAWN_RESOURCE`. Setiap command:
  validasi (target ada, data valid) → eksekusi → event sejarah
  (`OBSERVER_INTERVENTION`) → konsekuensi (misal BLESS: +stok, -reputasi
  faksi lain / biaya gold pemain Observer?). Command TIDAK BOLEH mengubah
  `world.seed`, menghapus NPC, atau menulis langsung tanpa event.
- **Inventory (Agent 09):** take (ambil dari stok desa, maks 5/hari/desa —
  anti-exploit), give (beri ke NPC: relasi +5), eat/drink dari inventory
  (efek sama seperti EAT/DRINK sim), work (di desa: produksi profesi pemain
  1 hari → gold + stok desa; cooldown harian). Semua aksi log sebagai event
  bila konsekuensial (TAKE/GIVE/WORK memberi event; EAT/DRINK diam seperti P1).
- **UI (Agent 05):** HUD (hari, makanan/air/gold pemain, populasi, mode);
  panel inventory (lihat/pakai); panel dialog (pilih topik + jawaban);
  panel Observer (daftar command + target); menu (pause, save, load,
  kecepatan, new world); panel inspector tetap. Semua panel DOM (bukan
  Phaser) seperti P1. Placeholder asset (kotak/warna) BOLEH — pixel-art final
  Tahap E.
- **Determinisme:** aksi pemain adalah INPUT, bukan RNG. Replay deterministik
  berlaku untuk sim tanpa aksi pemain (seperti P1). Save/load round-trip
  harus bit-identik (kecuali `nextEventNumber` naik seiring event baru).

### 11.3 Kriteria penerimaan Tahap A
1. Pemain bergerak (WASD/panah + klik) dengan collision air; kamera mengikuti.
2. Talk ke NPC menampilkan dialog deterministik + relasi naik +2 (cooldown).
3. Work di desa memberi gold + stok; take/give inventory berfungsi.
4. Mode Mortal dan Observer benar-benar berbeda dan berfungsi (Observer:
   kamera bebas + inspect + command tervalidasi + tercatat di sejarah).
5. Save/load berfungsi setelah reload browser (round-trip test).
6. HUD + menu + panel berfungsi; tidak ada error console.
7. Full suite + build lolos; determinisme P1 terjaga (tanpa aksi pemain).

### 11.4 Aturan kerja (berlaku semua tahap sampai DoD)
- Setiap agen: kode + bukti pengujian + keterbatasan + dampak ke sistem lain.
- LARANGAN: jangan mengubah formula hanya demi membuat test/benchmark hijau;
  jangan klaim fitur selesai bila hanya interface/placeholder tanpa
  implementasi.
- Lebrel/DeepSeek HARD STOP 3 Des 22:00 WIB — codegen DeepSeek Tahap A
  harus selesai sebelum itu; setelahnya agen berjalan dengan token Muse.
- Max 4 agen DeepSeek bersamaan (terverifikasi 2 Des 21:22).
- QA independen menguji hasil agen DAN integrasi; Muse satu-satunya integrator.
- Bila satu fitur terhambat, kerjakan bagian lain yang tidak bergantung.
- Progres dicatat di `docs/ROADMAP_PLAYABLE.md` (log), bukan laporan panjang.

## 12. Tahap B — Living World (DIMULAI 2 Des 2026 ~23:12 WIB, mandat playable)

Tahap A selesai (commit 5952e89, tag tahap-a, 402/402, playtest 9/9).
Tahap B membuat sinyal-sinyal P1/P2.1 BERAKIBAT + menambah siklus hidup yang
belum ada: musim/cuaca, kelahiran/penuaan, migrasi, pemberontakan, perdagangan
antar-desa, relasi yang hidup, dan sejarah yang bisa dibaca. DoD butir 5:
ekonomi, politik, ekologi, dan konflik saling memengaruhi.

### 12.1 Audit kesenjangan (Muse, 2 Des 23:12 — sudah diverifikasi di kode)
- ADA: produksi/konsumsi desa, harga (priceOf), sinyal FAMINE/DROUGHT/
  FOOD_SHORTAGE (cooldown 10 hari), diplomasi (skor + TREATY_SIGNED),
  pengaruh faksi + REBELLION_RISK, relasi -100..100, event 38 tipe.
- BELUM ADA: musim/cuaca (tidak ada efek mekanis), kelahiran (populasi
  hanya berkurang), penuaan (age tidak pernah berubah), migrasi (villageId
  tidak pernah berubah), perdagangan antar-desa (stok tidak pernah pindah
  desa; priceOf hanya dipakai di data event), pemberontakan (REBELLION_RISK
  tidak pernah berakibat), efek perjanjian (TREATY_SIGNED hanya event),
  decay relasi (talk +2/hari tanpa batas), kronik sejarah (event terpotong
  di cap 5000, tidak ada ringkasan permanen).

### 12.2 Aturan beku Tahap B (perubahan hanya lewat Muse)
- Determinisme: semua acak baru via SeededRandom yang diturunkan dari
  (seed, day, salt) — pola engine: `new SeededRandom(seed + day * K)`.
  LARANGAN: Math.random, Date.now di kode simulasi.
- WorldState.version tetap 1. TIDAK ada field baru yang wajib: field baru
  di NPC/WorldState HANYA opsional (old save → undefined → dianggap kosong).
  GameSave v2 harus tetap round-trip dunia dengan field baru.
- Urutan step (Muse yang wiring di engine.ts, agen JANGAN edit engine.ts):
  seasons (hitung, murni) → agents → economy (pakai multiplier musim) →
  lifecycle → migration → politics → beliefs. Agen serahkan modul +
  `simulateX(world, rng, emit)` + catatan integrasi; Muse yang sambung.
- Stabilitas: benchmark 10.000 hari — 20 skenario yang selamat di P2.1/Tahap A
  TIDAK BOLEH punah baru (gate regresi). 10 skenario yang punah by construction
  boleh membaik (kelahiran menyelamatkan) atau tetap punah; catat hasilnya.
- Populasi: kelahiran dibatasi makanan + cap desa (agen pilih cap dalam
  [60, 80]/desa, dokumentasikan). Migrasi max 2/hari/desa. Pemberontakan
  cooldown 30 hari/faksi. Perdagangan max 10 unit/resource/hari/pasangan desa.
- Emas: perdagangan TIDAK mencetak emas — emas pindah antar treasury faksi
  (faction.treasury). Bila pembeli tak mampu, transfer dibatasi kemampuan bayar.
- Event type baru (nama beku, WorldEvent.type adalah string bebas):
  SEASON_CHANGED, BIRTH, DEATH_OLD_AGE, MIGRATION_STARTED,
  MIGRATION_ARRIVED, REBELLION, TRADE, RELATION_DECAYED.
- UI: kronik harus bisa dibaca di browser (Observer + Mortal).
- Tiap agen: kode + test sendiri + lolos `npx tsc --noEmit` + tidak merusak
  402 test yang ada (jalankan full suite sebelum lapor, atau minimal
  test terkait + tsc; Muse verifikasi ulang full suite).
- Max 4 agen DeepSeek bersamaan; tiap agen ≤ 8 panggilan DeepSeek.
  Lebrel HARD STOP 3 Des 22:00 WIB.

### 12.3 Kontrak per agen
- **B1 Musim & cuaca** — file baru `src/simulation/ecology/seasons.ts`.
  `seasonOf(day): Season` (tahun 120 hari = 4 musim × 30 hari, dari day saja,
  tanpa seed); `weatherOf(seed, day)` (cerah/hujan/badai, seeded);
  `seasonMultipliers(season): { food, water, ... }` (gathering ×[0.5, 1.3],
  angka exact dipilih + didokumentasikan). Emit SEASON_CHANGED saat musim
  berganti. Ekonomi memakai multiplier (catatan integrasi: di mana
  economySystem menerapkan multiplier). Test: determinisme murni,
  pergantian musim di hari 31/61/91, multiplier di batas.
- **B2 Siklus hidup** — file baru `src/simulation/lifecycle/lifecycle.ts`.
  `simulateLifecycle(world, rng, emit)`. Penuaan: +1 age tiap 120 hari.
  Kematian usia tua: risiko mulai age 70, naik dengan umur, deterministik,
  event DEATH_OLD_AGE. Kelahiran: butuh (a) stok makanan desa di atas
  ambang, (b) sepasang dewasa (age ≥ 16) satu desa dengan relasi mutual
  ≥ FRIEND, (c) populasi desa di bawah cap. Anak: age 0, NPC baru dengan
  id unik deterministik = max id numerik yang ada + 1, nama dari daftar
  tetap + seed, belum bisa bekerja sampai age 16 (profesi ditetapkan saat
  dewasa, deterministik). Emit BIRTH. Test: kelahiran saat surplus, tidak
  lahir saat kelaparan/cap, penuaan + kematian usia tua, id unik.
- **B3 Migrasi** — file baru `src/simulation/migration/migration.ts`.
  `simulateMigration(world, rng, emit)`. Dorong: desa asal FAMINE/
  FOOD_SHORTAGE dalam 10 hari terakhir, atau relasi faksi asal bermusuhan.
  Tarik: desa tujuan surplus + ada relasi di sana. Max 2 migran/hari/desa.
  Relokasi instan + event MIGRATION_STARTED (from/to) dan
  MIGRATION_ARRIVED; posisi baru di dekat pusat desa tujuan; villageId
  berubah; keluarga TIDAK ikut (satu NPC per keputusan, dokumentasikan).
  Test: migrasi saat kelaparan, tidak migrasi saat sejahtera, cap harian,
  villageId + posisi konsisten.
- **B4 Politik berakibat** — perluas `src/simulation/politics/politics.ts`
  (file ini milik agen ini saja). Pemberontakan: bila legitimasi faksi
  (deriveLegitimacy) di bawah ambang DAN REBELLION_RISK untuk faksi itu
  dalam 30 hari terakhir → desa faksi itu pindah ke faksi rival dengan
  influence tertinggi; emit REBELLION + FACTION_INFLUENCE_CHANGED;
  cooldown 30 hari/faksi. Perjanjian: TREATY_SIGNED harus punya SATU efek
  mekanis nyata (pilih + dokumentasikan, mis. sekutu berbagi makanan saat
  kelaparan atau legitimasi sekutu ikut dihitung) — bukan sekadar event.
  Test: pemberontakan saat legitimasi rendah + risiko baru, tidak
  memberontak saat legitimasi tinggi, cooldown, efek perjanjian terukur.
- **B5 Perdagangan antar-desa** — file baru `src/simulation/economy/trade.ts`.
  `simulateTrade(world, rng, emit)`. Bila desa A surplus resource X dan
  desa B kekurangan X: transfer min(surplus, defisit, 10) unit dengan harga
  priceOf; emas pindah antar faction.treasury (tanpa mencetak emas);
  urutan deterministik (id desa). Emit TRADE (resource, amount, price,
  from, to). Test: transfer saat surplus vs defisit, tidak ada transfer
  saat dua-duanya cukup, emas kekal (total treasury tidak berubah),
  harga naik saat langka.
- **B6 Relasi hidup** — perluas `src/simulation/agents/relationships.ts`
  (file ini milik agen ini saja; bila perlu sentuh agentSystem.ts, catat
  diff minimal di laporan). Decay: relasi bergerak ke 0 max 1/hari, hanya
  bila |rel| ≥ 10 dan tanpa interaksi (CHAT/RELATION_CHANGED) antar
  pasangan itu selama ≥ 120 hari (DECAY_IDLE_DAYS — amandemen 3 Des 2026,
  B8 QA: 5 hari membuat semua bond mentok ~20 sehingga FRIEND tak pernah
  tercapai; 120 hari terverifikasi: decay hidup, FRIEND tercapai); ikatan
  mutual (kedua sisi ≥ 12) tidak pernah decay di bawah 12
  (MUTUAL_BOND_FLOOR = ambang kelahiran); emit RELATION_DECAYED bila
  melewati ambang status. Efek FRIEND (≥ 50): NPC teman yang berdekatan
  memberi 1 food otomatis saat NPC lain kelaparan (hunger ≥ 90), event
  HELP. Efek ENEMY (≤ -50): talkTo menolak (return null + alasan) — agen
  ini implementasikan penolakan di dialogue.ts bila perlu, catat diff-nya.
  Test: decay setelah 120 hari tanpa interaksi, tidak decay bila ada
  interaksi, HELP saat kelaparan, talk ditolak musuh.
- **B7 Kronik + UI** — file baru `src/simulation/history/chronicle.ts` +
  `src/interface/chroniclePanel.ts` (HTML builder, agen ini yang tulis).
  `recordChronicle(world, event)` atau `buildChronicle(world)`: ringkasan
  permanen event BESAR saja — NPC_DIED (dengan penyebab di data),
  DEATH_OLD_AGE (amandemen 3 Des 2026, B8 QA: mati usia tua hanya
  meng-emit DEATH_OLD_AGE, jadi tanpa ini kematian paling umum dalam run
  10.000 hari tak tercatat), BIRTH,
  MIGRATION_ARRIVED, REBELLION, TREATY_SIGNED, FAMINE, DROUGHT,
  SEASON_CHANGED, COMBAT, RAID, QUEST_OFFERED, LEGACY (amandemen 4 Des
  2026, disetujui Owner: kronik harus menampilkan pertarungan, serangan
  faksi, quest yang ditawarkan, dan warisan; LEGACY sebelumnya hanya masuk
  ledger lewat main.ts, kini juga lewat recordChronicle)
  (daftar beku; TRADE dan event rutin TIDAK masuk).
  Entry {day, year, season, text} via formatEventLine; simpan di field
  opsional baru `WorldState.chronicle?` (cap 200, tertua dibuang); tampil
  di browser — Observer (panel) + Mortal (menu) — newest-first, ~20
  terlihat. Test: hanya event besar tercatat, cap 200, round-trip save,
  HTML lolos render (tanpa browser: string contains day + text).

### 12.4 Kriteria penerimaan Tahap B
1. Musim mengubah produksi (winter food turun) dan terlihat di event/UI.
2. Populasi bisa pulih lewat kelahiran; NPC menua dan mati usia tua.
3. NPC pindah desa saat kelaparan; desa tujuan menerima mereka.
4. Pemberontakan benar-benar memindahkan desa antar faksi; perjanjian
   punya efek mekanis yang terukur.
5. Desa berdagang: stok pindah, emas pindah, total emas kekal.
6. Relasi meluruh tanpa interaksi; teman menolong, musuh menolak bicara.
7. Kronik bisa dibaca di browser; peristiwa besar 100 hari lalu masih ada.
8. Full suite + build lolos; stabilitas 10.000 hari: 20/20 skenario
   selamat tidak punah baru; determinisme P1 terjaga (tanpa aksi pemain).
9. Playtest manual Tahap B (checklist + laporan di docs/QA/) lulus.
