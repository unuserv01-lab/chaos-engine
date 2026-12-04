import type { WorldState, WorldEvent } from "../core/types";
import type { SeededRandom } from "../core/seed";

/** Every simulation module receives world state and emits domain events.
 * Implementations must be deterministic and must not import Phaser or browser APIs.
 */
export interface WorldSystem {
  readonly id: string;
  step(context: SimulationContext): void;
}

export interface SimulationContext {
  world: WorldState;
  rng: SeededRandom;
  emit(event: Omit<WorldEvent, "id" | "day"> & { id?: string; day?: number }): void;
}

/** Player interventions are commands, not direct state mutation from the UI. */
export interface WorldCommand {
  readonly type: string;
  readonly actorId?: string;
  readonly payload: Record<string, string | number | boolean>;
}

export interface CommandResult {
  accepted: boolean;
  reason?: string;
  events: WorldEvent[];
}
