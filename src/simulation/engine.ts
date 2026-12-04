import type { WorldState, WorldEvent } from "../core/types";
import { SeededRandom } from "../core/seed";
import { simulateSeasons } from "./ecology/seasons";
import { simulateRelationships } from "./agents/relationships";
import { simulateAgents } from "./agents/agentSystem";
import { simulateEconomy } from "./economy/economySystem";
import { simulateTrade } from "./economy/trade";
import { simulateCrafting } from "./crafting/crafting";
import { simulateProgression } from "./progression/progression";
import { simulateLifecycle } from "./lifecycle/lifecycle";
import { simulateCombat } from "./combat/combat";
import { simulateMigration } from "./migration/migration";
import { simulatePolitics } from "./politics/politics";
import { simulateFactionConflict } from "./conflict/factionConflict";
import { simulateBeliefs } from "./beliefs/beliefs";
import { simulateQuests } from "./quests/quests";
import { settleDeadNpcInventory } from "./legacy/legacy";
import { recordChronicle } from "./history/chronicle";
import { archiveOverflow, emptyArchive } from "../persistence/archive";

/**
 * Phase B integration (Muse, chief architect, 2 Dec 2026 ~21:45 WIB).
 *
 * Frozen step order (FROZEN_CONTRACTS §4): agents → economy → politics → beliefs.
 * Politics and beliefs are wired now that Agent 02's live NPC model exists
 * (Agent 04's gate was opened 21:35 WIB).
 *
 * Tahap B integration (Muse, 2 Dec 2026 ~23:36 WIB, FROZEN_CONTRACTS §12.2):
 * seasons → agents → economy → lifecycle → migration → politics → beliefs.
 * Seasons are pure (derived from seed + day) and must run first so the
 * economy phase can apply their gathering multipliers (already wired
 * inside economySystem.ts by Agent B1). Lifecycle runs after economy
 * (birth food threshold reads post-economy stock) and before migration
 * (migrants carry their true age). Politics already contains B4's
 * treaty aid + rebellion resolution internally — no engine change for it.
 *
 * Tahap B Wave 2 integration (Muse, 3 Dec 2026 ~15:00 WIB):
 * seasons → relationships → agents → economy → trade → lifecycle →
 * migration → politics → beliefs. Relationships run right after seasons
 * (B6's recommendation): a friend-fed NPC chooses the day's action with
 * lower hunger, and decayed ties already weigh into SOCIALIZE peer
 * choice; help-before-decay inside the function means a pair fed today
 * does not also decay today. Trade runs right after economy (B5's
 * recommendation): bought food counts for lifecycle's food gate and
 * migration's stock check on the same day's fresh stock. The chronicle
 * records every emitted event right after the ledger push (B7's hook).
 *
 * Tahap C integration (coordinator, 4 Des 2026 ~03:10 WIB):
 * seasons → relationships → agents → economy → trade → crafting →
 * progression → lifecycle → combat → migration → politics → conflict →
 * beliefs → quests. Crafting runs before progression so the equipped-
 * craftsman extra-XP proxy sees same-day crafts; combat runs after
 * lifecycle (dead NPCs don't fight; newborns have no enemies yet) and
 * before migration (dead NPCs don't migrate); conflict runs after
 * politics (it reads the diplomatic relations politics just updated);
 * quests run last (they only read stocks/events). After beliefs, the
 * engine settles the inventories of NPCs that died this step into their
 * village stock — EXCEPT the player NPC (excludeNpcId, Mortal only),
 * whose pockets move with the player via the legacy flow in main.ts.
 *
 * OBS-05 fix (QA adversarial test): the RNG is derived FRESH inside stepDay
 * from (seed, day) instead of being held as construction-time state, so two
 * interleaved engines on one world can no longer silently diverge.
 */
export class SimulationEngine {
  /**
   * NPC id excluded from wandering (the player NPC, whose position is
   * player-controlled). Set by the game shell (main.ts): the player npcId
   * in Mortal mode, undefined in Observer mode (there the player NPC
   * lives its own life). Defaults to undefined (P1 behaviour: all wander).
   */
  public excludeNpcId?: string;

  constructor(private world: WorldState) {}

  stepDay(): void {
    const rng = new SeededRandom(this.world.seed + this.world.day * 17);
    const emitted: WorldEvent[] = [];
    const emit = (event: WorldEvent) => emitted.push(event);
    // Tahap C: NPCs alive at step start, for the death-settlement sweep.
    const aliveBefore = new Set(
      this.world.npcs.filter((n) => n.alive).map((n) => n.id),
    );

    simulateSeasons(this.world, emit);
    simulateRelationships(this.world, emit);
    simulateAgents(
      this.world,
      rng,
      emit,
      this.excludeNpcId ? { excludeNpcId: this.excludeNpcId } : undefined,
    );
    simulateEconomy(this.world, emit);
    simulateTrade(this.world, rng, emit);
    simulateCrafting(this.world, rng, emit);
    simulateProgression(this.world, rng, emit);
    simulateLifecycle(this.world, rng, emit);
    simulateCombat(this.world, rng, emit);
    simulateMigration(
      this.world,
      rng,
      emit,
      this.excludeNpcId ? { excludeNpcId: this.excludeNpcId } : undefined,
    );
    simulatePolitics(this.world, rng, emit);
    simulateFactionConflict(this.world, rng, emit);
    simulateBeliefs(this.world, emit);
    simulateQuests(this.world, rng, emit);

    // Tahap C (legacy): a dead NPC's carried inventory returns to its
    // village stock. The player NPC is excluded in Mortal mode — its
    // pockets ARE the player's inventory and move with the legacy flow
    // in main.ts; settling them here as well would duplicate the items.
    for (const npc of this.world.npcs) {
      if (
        aliveBefore.has(npc.id) &&
        !npc.alive &&
        npc.id !== this.excludeNpcId
      ) {
        settleDeadNpcInventory(this.world, npc);
      }
    }

    this.world.events.push(...emitted);
    for (const event of emitted) recordChronicle(this.world, event);
    this.world.tick += 1;
    this.world.day += 1;

    // Tahap D (archive): the 5000-event live cap stays, but the overflow is
    // no longer dropped — it moves into world.eventArchive (best-effort
    // full history; the archive itself caps at 20000, see archive.ts).
    // The archive is a pure deterministic function of the event stream,
    // so the trajectory, the stability gate and determinism are unchanged.
    if (this.world.events.length > 5000) {
      const archived = archiveOverflow(
        this.world.events,
        this.world.eventArchive ?? emptyArchive(),
      );
      this.world.events = archived.kept;
      this.world.eventArchive = archived.archive;
    }
  }
}
