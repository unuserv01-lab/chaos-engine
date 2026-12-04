import type { NPC, Profession, Village, WorldEvent, WorldState } from "../../core/types";
import type { SeededRandom } from "../../core/seed";
import { getRelationship, adjustRelationship } from "../agents/relationships";
import { recordMemory } from "../agents/memory";

/**
 * Lifecycle (Tahap B, Agent B2, 2 Dec 2026).
 *
 * The missing half of the population story: P1/P2.1 NPCs never aged and
 * never had children, so the population could only shrink. This system
 * adds three deterministic life-cycle phases, run once per day by the
 * engine (order: seasons -> agents -> economy -> lifecycle -> migration
 * -> politics -> beliefs; Muse wires it in engine.ts):
 *
 *   1. Aging — every living NPC gains +1 age on each 120-day year
 *      boundary (days 121, 241, ...). Day 1 is excluded: a fresh world
 *      must not age on its first step.
 *   2. Old-age death — from age 70 a daily hazard applies, rising
 *      linearly with age (0.002/year over 69, capped at 0.10/day).
 *      Emits DEATH_OLD_AGE; witnesses in the village record a
 *      DEATH_WITNESSED memory, mirroring the starvation-death path in
 *      agentSystem.ts.
 *   3. Birth — a village with a comfortable food surplus may gain a
 *      child when a pair of adults who are mutual FRIENDs (>= 50 both
 *      ways) lives there. At most 1 birth per village per day, and never
 *      above the village birth cap. Emits BIRTH.
 *
 * Determinism: all randomness comes from the `rng` parameter (the engine
 * derives it fresh per day from seed + day * 17). No Math.random, no
 * Date.now. Iteration order is always the `world.npcs` array order, so
 * the same world + same rng sequence gives the same result.
 *
 * A newborn is a full NPC (age 0) whose profession is assigned at birth
 * from the same deterministic draw, but the profession is LATENT until
 * age 16: the child must not work before adulthood. That gate lives in
 * the agents phase (chooseAction), NOT here — see the integration note
 * in the B2 report; this module only creates the child.
 */

// ---------------------------------------------------------------------------
// Tunables (frozen by FROZEN_CONTRACTS §12.2/§12.3 — change only via Muse)
// ---------------------------------------------------------------------------

/** One in-game year, in days. Aging ticks on days 121, 241, 361, ... */
export const DAYS_PER_YEAR = 120;

/** Age at which an NPC counts as an adult (may parent, may work). */
export const ADULT_AGE = 16;

/** First age at which the old-age hazard applies. */
export const OLD_AGE_START = 70;

/** Daily death chance per year of age above 69: p = BASE * (age - 69). */
export const OLD_AGE_BASE_HAZARD = 0.002;

/** Hard cap on the daily old-age death chance (reached at age 119). */
export const OLD_AGE_MAX_HAZARD = 0.1;

/**
 * Village food stock must be at least this high for a birth to happen.
 *
 * FIX2 (Muse, 3 Des 2026): was 120 — "4x the P1 food-shortage threshold
 * (30) and well below the measured stable equilibrium (~300/village,
 * P2.1)". That equilibrium was measured on the P2.1 world (no seasons,
 * no aging): the Wave 1 world does NOT sit there. Measured fix1
 * equilibria: healthy runs 82-245/village, struggling runs 20-60/village
 * (matrix p21-wave1-fix1). At 120 the threshold sat INSIDE the normal
 * operating range: once food dipped below it, births stopped for
 * thousands of days while old-age deaths continued (peaceful seed 1234:
 * 0 births after day ~2000, extinct day 9724; recovery 731942: 0 births
 * in 3228 days). The world could only shrink — fix1 scored 13/30 vs the
 * 20/30 gate. 60 = 2x the shortage threshold: a village must still be
 * fed above the shortage line to have children (famine villages at 0-30
 * cannot), but the gate is reachable at the measured equilibrium.
 *
 * FIX SAGA (Muse, 3 Des 2026, Wave 2 gate): 60 -> 40. The 60 gate is
 * still too high for a MARGINAL world, for a different reason than
 * fix2's: births need (village pop < 70 cap) AND (food >= threshold) on
 * the SAME day, and in a recovering world those two conditions rarely
 * coincide — the village sits at the 70 cap for thousands of days, and
 * on the rare days deaths drop it to 69, food is usually 40-59
 * (recovery seed 99, fixed run: births frozen at 43-50 for ~3500 days
 * while food oscillated 0-100; the day-4800 food-0 stretch then killed
 * 38 in one 100-day stretch and the run went extinct at day 4958, with 627
 * birth-eligible pairs idle — pairs were NOT the bottleneck, the
 * food gate was). 40 is still above the shortage line (30), so
 * famine villages at 0-30 still cannot have children — the fix2
 * principle is preserved, only the gate opens more often: food 40-59 is
 * "fed, not feasting". Healthy runs are unaffected (cap-limited).
 */
export const BIRTH_FOOD_THRESHOLD = 40;

/**
 * Maximum living population per village at which births still happen.
 * Within the §12.2 band [60, 80]. Starting villages hold 50 NPCs, so a
 * healthy village can grow by up to 20 children before births pause;
 * deaths (old age, starvation) free room again.
 */
export const VILLAGE_BIRTH_CAP = 70;

/** Daily birth chance for one eligible FRIEND pair (~1 child / 50 days). */
export const BIRTH_CHANCE_PER_PAIR_PER_DAY = 0.02;

/** At most this many births per village per day (keeps growth gradual). */
export const MAX_BIRTHS_PER_VILLAGE_PER_DAY = 1;

/**
 * Mutual relationship value at/above which two NPCs count as bonded enough
 * to have a child (low-WARM band: 10..49 — a mutually WARM tie suffices).
 *
 * Integration decision (Muse, 2 Des 2026 ~23:40): this was FRIEND (50) in
 * Agent B2's first version, but live measurement proves 50 is unreachable
 * for NPC-NPC pairs — after 1000 integrated days the strongest mutual
 * relation in the whole world is 28 (relations only rise via SOCIALIZE,
 * ~8% of decisions, spread over ~2500 pairs per village), so births never
 * fired (0 births / 1000 days) and the world could only shrink. At 20,
 * 13 pairs qualify by day 1000 — births happen, stay rare (2%/pair/day,
 * max 1/village/day), and stay gated by food + the village cap.
 *
 * FIX3 (Muse, 3 Des 2026): 20 -> 12. The 20 threshold was calibrated on
 * the FULL world; in a tiny world (20 NPCs, ~45 pairs/village) chats are
 * so rare that the strongest mutual bond measured in 3000 days was 8
 * (tiny seed 1234: 0 births in the whole run, extinct day 5403) — no
 * pair could ever qualify however long the world ran. 12 is just inside
 * WARM (10..49): a genuinely warm mutual tie, not strangers. Combined
 * with CHAT 2 -> 4 (same fix), the observed 4 mutual chats now give 16,
 * above the threshold with margin. Births stay rare and food-gated.
 */
export const BIRTH_BOND_THRESHOLD = 12;

/** Starting parent<->child bond (WARM band: 10..49). */
export const CHILD_PARENT_BOND = 20;

const PROFESSIONS: Profession[] = [
  "farmer",
  "merchant",
  "hunter",
  "miner",
  "guard",
  "craftsman",
];

/**
 * Fixed first-name pool for newborns (distinct from createWorld's pool so
 * a child's name never collides with a founder's by construction of the
 * list; uniqueness of NPCs is by id, never by name).
 */
const CHILD_NAMES = [
  "Wren", "Ash", "Bryn", "Cato", "Delia", "Ember", "Fenn", "Greta",
  "Hale", "Ivo", "Juna", "Kip", "Lark", "Milo", "Nia", "Osric",
  "Pell", "Quinn", "Rosa", "Silas",
] as const;

// ---------------------------------------------------------------------------
// Pure helpers (exported for tests)
// ---------------------------------------------------------------------------

/** True on the days a year boundary is crossed (121, 241, ...), never day 1. */
export function isYearBoundary(day: number): boolean {
  return day > 1 && (day - 1) % DAYS_PER_YEAR === 0;
}

/**
 * Daily chance that an NPC of `age` dies of old age today.
 * 0 below OLD_AGE_START, then +0.002 per year over 69, capped at 0.10.
 * age 70 -> 0.002 (mean ~500 days), age 80 -> 0.022 (~45 days),
 * age 90 -> 0.042 (~24 days), age 119+ -> 0.10 (cap).
 */
export function oldAgeDeathChance(age: number): number {
  if (age < OLD_AGE_START) return 0;
  return Math.min(
    OLD_AGE_MAX_HAZARD,
    OLD_AGE_BASE_HAZARD * (age - (OLD_AGE_START - 1)),
  );
}

/**
 * Next free NPC id: max numeric suffix among ALL NPCs (alive and dead)
 * + 1, zero-padded to 4. Dead ids are never reused, so ids stay unique
 * for the whole life of a world.
 */
export function nextNpcId(world: WorldState): string {
  let max = 0;
  for (const npc of world.npcs) {
    const num = Number(npc.id.slice("npc_".length));
    if (Number.isFinite(num) && num > max) max = num;
  }
  return `npc_${String(max + 1).padStart(4, "0")}`;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

// ---------------------------------------------------------------------------
// Main system
// ---------------------------------------------------------------------------

/**
 * Runs one day of the life cycle: aging, old-age deaths, then births.
 * Mutates `world` (ages, alive flags, new NPCs) and emits events through
 * `emit` (the engine collects them into world.events). Event ids come
 * from `world.nextEventNumber`, exactly like agentSystem.ts.
 */
export function simulateLifecycle(
  world: WorldState,
  rng: SeededRandom,
  emit: (event: WorldEvent) => void,
): void {
  const nextEventId = (): string =>
    `event_${String(world.nextEventNumber++).padStart(6, "0")}`;

  // 1. Aging — one year per 120-day boundary, living NPCs only.
  if (isYearBoundary(world.day)) {
    for (const npc of world.npcs) {
      if (npc.alive) npc.age += 1;
    }
  }

  // 2. Old-age deaths — deterministic roll per elderly NPC, array order.
  for (const npc of world.npcs) {
    if (!npc.alive) continue;
    const chance = oldAgeDeathChance(npc.age);
    if (chance <= 0) continue;
    if (rng.next() >= chance) continue;

    npc.alive = false;
    const deathId = nextEventId();
    emit({
      id: deathId,
      day: world.day,
      type: "DEATH_OLD_AGE",
      actorId: npc.id,
      locationId: npc.villageId,
      data: { age: npc.age, cause: "old_age" },
      consequences: [],
    });
    for (const witness of world.npcs) {
      if (witness.alive && witness.villageId === npc.villageId) {
        recordMemory(witness, {
          eventId: deathId,
          day: world.day,
          type: "DEATH_WITNESSED",
          summary: `Witnessed death of ${npc.name}`,
          importance: 60,
        });
      }
    }
  }

  // 3. Births — per village, at most one per day, food- and cap-gated.
  for (const village of world.villages) {
    if (village.stock.food < BIRTH_FOOD_THRESHOLD) continue;

    let birthsToday = 0;
    const used = new Set<string>();

    // Perf (Wave 1 fix): count once — the old code re-filtered every NPC
    // for each parent candidate (O(n^2)/day). The running count stays
    // exact: nothing else changes alive counts during the birth phase,
    // and each birth increments it, matching the old recount.
    let aliveInVillage = world.npcs.filter(
      (n) => n.alive && n.villageId === village.id,
    ).length;

    for (const parentA of world.npcs) {
      if (birthsToday >= MAX_BIRTHS_PER_VILLAGE_PER_DAY) break;
      if (!parentA.alive || parentA.villageId !== village.id) continue;
      if (parentA.age < ADULT_AGE || used.has(parentA.id)) continue;

      if (aliveInVillage + birthsToday >= VILLAGE_BIRTH_CAP) break;

      const parentB = world.npcs.find(
        (candidate) =>
          candidate.id !== parentA.id &&
          candidate.alive &&
          candidate.villageId === village.id &&
          candidate.age >= ADULT_AGE &&
          !used.has(candidate.id) &&
          getRelationship(parentA, candidate.id) >= BIRTH_BOND_THRESHOLD &&
          getRelationship(candidate, parentA.id) >= BIRTH_BOND_THRESHOLD,
      );
      if (!parentB) continue;

      // A pair is spent for today whether or not the roll succeeds.
      used.add(parentA.id);
      used.add(parentB.id);

      if (rng.next() >= BIRTH_CHANCE_PER_PAIR_PER_DAY) continue;

      const child = makeChild(world, rng, village, parentA);
      world.npcs.push(child);
      birthsToday++;
      aliveInVillage++;

      // Family bond, both directions (the child starts WARM to its parents).
      // Wave 2 (Muse, 3 Des 2026): set via adjustRelationship WITH the day,
      // so the pair's interaction clock is stamped at birth. A direct
      // assignment leaves no lastInteractionDay record, and decay treats
      // "no record" as stale — the newborn's bonds melted toward 9 within
      // days of birth. Measured before this fix: the 100-day world
      // diverged from the fix3 baseline (+1 birth, village_01 food pinned
      // at the 300 cap) and the single-village food drained to 0 over
      // 3000 days. VERIFIED after this fix (probe-wave2-economy, seed
      // 731942): the 100-day trajectory is bit-identical to the fix3
      // baseline again (food 267, 8 births) and the single-village food
      // holds at 115 after 3000 days.
      adjustRelationship(child, parentA.id, CHILD_PARENT_BOND, world.day);
      adjustRelationship(child, parentB.id, CHILD_PARENT_BOND, world.day);
      adjustRelationship(parentA, child.id, CHILD_PARENT_BOND, world.day);
      adjustRelationship(parentB, child.id, CHILD_PARENT_BOND, world.day);

      emit({
        id: nextEventId(),
        day: world.day,
        type: "BIRTH",
        actorId: child.id,
        targetId: parentA.id,
        locationId: village.id,
        data: {
          parentA: parentA.id,
          parentB: parentB.id,
          name: child.name,
        },
        consequences: [],
      });
    }
  }
}

/**
 * Builds a newborn NPC. Position is next to the first parent (clamped to
 * the map); faction comes from the first parent; profession is drawn
 * deterministically now but stays LATENT until age 16 (the agents phase
 * must not let minors WORK — integration note in the B2 report).
 */
function makeChild(
  world: WorldState,
  rng: SeededRandom,
  village: Village,
  parentA: NPC,
): NPC {
  const name =
    `${rng.pick(CHILD_NAMES)} ${String.fromCharCode(65 + rng.int(0, 25))}.`;
  return {
    id: nextNpcId(world),
    name,
    age: 0,
    x: clamp(parentA.x + rng.int(-1, 1), 0, world.mapWidth - 1),
    y: clamp(parentA.y + rng.int(-1, 1), 0, world.mapHeight - 1),
    villageId: village.id,
    factionId: parentA.factionId,
    profession: rng.pick(PROFESSIONS),
    needs: { hunger: 0, thirst: 0, health: 100, safety: 100 },
    inventory: {},
    relationships: {},
    memories: [],
    alive: true,
  };
}
