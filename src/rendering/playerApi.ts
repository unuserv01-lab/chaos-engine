import type { WorldState, PlayerState, NPC, Profession, Resource } from "../core/types";
import { defaultPlayerState } from "../core/types";
import type { WorldCommand, CommandResult } from "../simulation/contracts";
import { getBiomeAt } from "../world/terrain/biomes";
import type { PersistenceAdapter } from "../persistence/adapter";
import type { StorageAdapter } from "../persistence/gameSave";
import { saveWorld, loadWorld } from "../persistence/save";
import { getPlayerCharacter } from "../interface/playerCharacter";

export interface DialogueLine {
  speakerId: string;
  text: string;
  topic: string;
}

export interface PlayerApi {
  createPlayer(world: WorldState): PlayerState;
  getPlayerNpc(world: WorldState, player: PlayerState): NPC | undefined;
  movePlayer(world: WorldState, player: PlayerState, dx: number, dy: number): boolean;
  reselectPlayer(world: WorldState, player: PlayerState): PlayerState;
  talkTo(world: WorldState, player: PlayerState, npcId: string): DialogueLine[] | null;
  workAtVillage(
    world: WorldState,
    player: PlayerState,
    villageId: string,
  ): { ok: boolean; reason?: string; goldEarned?: number };
  takeFromVillage(
    world: WorldState,
    player: PlayerState,
    villageId: string,
    resource: Resource,
    amount: number,
  ): { ok: boolean; reason?: string };
  giveToNpc(
    world: WorldState,
    player: PlayerState,
    npcId: string,
    resource: Resource,
    amount: number,
  ): { ok: boolean; reason?: string };
  eatFromInventory(world: WorldState, player: PlayerState): { ok: boolean; reason?: string };
  drinkFromInventory(world: WorldState, player: PlayerState): { ok: boolean; reason?: string };
  addItem(player: PlayerState, resource: Resource, amount: number): void;
  removeItem(player: PlayerState, resource: Resource, amount: number): boolean;
  hasItem(player: PlayerState, resource: Resource, amount: number): boolean;
  generateDialogueLines(world: WorldState, npc: NPC, playerNpc: NPC): DialogueLine[];
  executeCommand(world: WorldState, command: WorldCommand): CommandResult;
  saveGame(adapter: StorageAdapter, world: WorldState, player: PlayerState): Promise<void>;
  loadGame(adapter: StorageAdapter): Promise<{ world: WorldState; player: PlayerState } | null>;
  maybeAutosave(
    adapter: StorageAdapter,
    world: WorldState,
    player: PlayerState,
    lastAutosaveDay: number,
  ): Promise<number>;
}

function isAlive(npc: NPC): boolean {
  return npc.alive === true;
}

function firstLivingNpc(world: WorldState): NPC | undefined {
  for (const npc of world.npcs) {
    if (isAlive(npc)) return npc;
  }
  return undefined;
}

function fallbackCreatePlayer(world: WorldState): PlayerState {
  const npc = getPlayerCharacter(world);
  if (!npc) throw new Error("no living NPC");
  return defaultPlayerState(npc.id);
}

function fallbackGetPlayerNpc(world: WorldState, player: PlayerState): NPC | undefined {
  for (const npc of world.npcs) {
    if (npc.id === player.npcId && isAlive(npc)) return npc;
  }
  return firstLivingNpc(world);
}

const PLAYER_SYNC_PROFESSIONS: readonly Profession[] = [
  "farmer",
  "merchant",
  "hunter",
  "miner",
  "guard",
  "craftsman",
];

/**
 * ONE-CHARACTER RULE (FROZEN_CONTRACTS §11.2):
 * The player IS one NPC. `player.inventory`/`player.equipment`/`player.skills`
 * and the player NPC's `inventory`/`equipment`/`skills` are two mirrors of ONE
 * character's possessions, so they must be kept in agreement by an explicit
 * sync around each engine step:
 *   - `syncPlayerToNpc` BEFORE the step (Mortal mode only, caller decides),
 *   - `syncNpcToPlayer` AFTER the step (both modes, caller decides).
 *
 * MAX SKILL RULE:
 * When syncing skills player -> NPC, each profession XP on the NPC becomes
 * `max(npcXp, playerXp)` — the higher value wins. The NPC's XP is never
 * lowered by the player's lower value.
 */
export function syncPlayerToNpc(world: WorldState, player: PlayerState): void {
  const npc = world.npcs.find((n) => n.id === player.npcId);
  if (!npc) return;

  npc.inventory = { ...player.inventory };
  npc.equipment = player.equipment ? { ...player.equipment } : undefined;

  if (player.skills !== undefined) {
    npc.skills = npc.skills ?? {};
    for (const prof of PLAYER_SYNC_PROFESSIONS) {
      const playerXp = player.skills[prof];
      if (playerXp !== undefined) {
        npc.skills[prof] = Math.max(npc.skills[prof] ?? 0, playerXp);
      }
    }
  }
}

/**
 * POST-step sync: mirrors the player NPC's possessions back onto the player.
 * Both modes (caller decides). No-op only if the player NPC is missing.
 *
 * Deliberately copies from a DEAD NPC too — exactly like the old main.ts
 * inline block. This is load-bearing for the legacy step below it: the
 * heir inherits `player.inventory`, which must be the corpse's POST-step
 * pockets. Skipping a dead NPC would hand the heir the PRE-step pockets
 * instead, duplicating anything the engine consumed from the body during
 * the death step (e.g. auto-fed food) — breaking the Tahap C no-duplication
 * property (C6-04). Coordinator decision, Tahap D integration.
 */
export function syncNpcToPlayer(world: WorldState, player: PlayerState): void {
  const npc = world.npcs.find((n) => n.id === player.npcId);
  if (!npc) return;

  player.inventory = { ...npc.inventory };
  player.equipment = npc.equipment ? { ...npc.equipment } : undefined;
  player.skills = npc.skills ? { ...npc.skills } : undefined;
}

function fallbackMovePlayer(
  world: WorldState,
  player: PlayerState,
  dx: number,
  dy: number,
): boolean {
  if (![-1, 0, 1].includes(dx) || ![-1, 0, 1].includes(dy)) return false;
  if (Math.abs(dx) + Math.abs(dy) !== 1) return false;
  const npc = fallbackGetPlayerNpc(world, player);
  if (!npc || !isAlive(npc)) return false;
  const tx = npc.x + dx;
  const ty = npc.y + dy;
  if (tx < 0 || ty < 0) return false;
  if (tx >= world.mapWidth || ty >= world.mapHeight) return false;
  if (getBiomeAt(world.seed, tx, ty) === "water") return false;
  npc.x = tx;
  npc.y = ty;
  return true;
}

function fallbackReselectPlayer(world: WorldState, player: PlayerState): PlayerState {
  for (const npc of world.npcs) {
    if (npc.id === player.npcId && isAlive(npc)) return player;
  }
  const next = firstLivingNpc(world);
  if (!next) return player;
  return { ...player, npcId: next.id };
}

function fallbackTalkTo(
  _world: WorldState,
  _player: PlayerState,
  _npcId: string,
): DialogueLine[] | null {
  return null;
}

function fallbackWorkAtVillage(
  _world: WorldState,
  _player: PlayerState,
  _villageId: string,
): { ok: boolean; reason?: string; goldEarned?: number } {
  return { ok: false, reason: "work is not available yet" };
}

function fallbackTakeFromVillage(
  _world: WorldState,
  _player: PlayerState,
  _villageId: string,
  _resource: Resource,
  _amount: number,
): { ok: boolean; reason?: string } {
  return { ok: false, reason: "take is not available yet" };
}

function fallbackGiveToNpc(
  _world: WorldState,
  _player: PlayerState,
  _npcId: string,
  _resource: Resource,
  _amount: number,
): { ok: boolean; reason?: string } {
  return { ok: false, reason: "give is not available yet" };
}

function fallbackEatFromInventory(
  _world: WorldState,
  player: PlayerState,
): { ok: boolean; reason?: string } {
  if ((player.inventory.food ?? 0) > 0) {
    player.inventory.food = (player.inventory.food ?? 0) - 1;
    return { ok: true };
  }
  return { ok: false, reason: "no food in inventory" };
}

function fallbackDrinkFromInventory(
  _world: WorldState,
  player: PlayerState,
): { ok: boolean; reason?: string } {
  if ((player.inventory.water ?? 0) > 0) {
    player.inventory.water = (player.inventory.water ?? 0) - 1;
    return { ok: true };
  }
  return { ok: false, reason: "no water in inventory" };
}

function fallbackAddItem(player: PlayerState, resource: Resource, amount: number): void {
  if (amount <= 0) return;
  player.inventory[resource] = (player.inventory[resource] ?? 0) + amount;
}

function fallbackRemoveItem(player: PlayerState, resource: Resource, amount: number): boolean {
  if (amount <= 0) return false;
  const held = player.inventory[resource] ?? 0;
  if (held < amount) return false;
  player.inventory[resource] = held - amount;
  return true;
}

function fallbackHasItem(player: PlayerState, resource: Resource, amount: number): boolean {
  return (player.inventory[resource] ?? 0) >= amount;
}

function fallbackGenerateDialogueLines(
  _world: WorldState,
  _npc: NPC,
  _playerNpc: NPC,
): DialogueLine[] {
  return [];
}

function fallbackExecuteCommand(_world: WorldState, _command: WorldCommand): CommandResult {
  return { accepted: false, reason: "commands are not available yet", events: [] };
}

async function fallbackSaveGame(
  _adapter: PersistenceAdapter,
  world: WorldState,
  _player: PlayerState,
): Promise<void> {
  // The P1 sync shim persists the world only; player state is NOT saved by v1.
  saveWorld(world);
}

async function fallbackLoadGame(
  _adapter: PersistenceAdapter,
): Promise<{ world: WorldState; player: PlayerState } | null> {
  const world = loadWorld();
  if (!world) return null;
  const player = fallbackCreatePlayer(world);
  return { world, player };
}

type PlayerModule = {
  createPlayer?: (world: WorldState) => PlayerState;
  getPlayerNpc?: (world: WorldState, player: PlayerState) => NPC | undefined;
  movePlayer?: (world: WorldState, player: PlayerState, dx: number, dy: number) => boolean;
  reselectPlayer?: (world: WorldState, player: PlayerState) => PlayerState;
};

type ActionsModule = {
  talkTo?: (world: WorldState, player: PlayerState, npcId: string) => DialogueLine[] | null;
  workAtVillage?: (
    world: WorldState,
    player: PlayerState,
    villageId: string,
  ) => { ok: boolean; reason?: string; goldEarned?: number };
  takeFromVillage?: (
    world: WorldState,
    player: PlayerState,
    villageId: string,
    resource: Resource,
    amount: number,
  ) => { ok: boolean; reason?: string };
  giveToNpc?: (
    world: WorldState,
    player: PlayerState,
    npcId: string,
    resource: Resource,
    amount: number,
  ) => { ok: boolean; reason?: string };
  eatFromInventory?: (world: WorldState, player: PlayerState) => { ok: boolean; reason?: string };
  drinkFromInventory?: (world: WorldState, player: PlayerState) => { ok: boolean; reason?: string };
};

type InventoryModule = {
  addItem?: (player: PlayerState, resource: Resource, amount: number) => void;
  removeItem?: (player: PlayerState, resource: Resource, amount: number) => boolean;
  hasItem?: (player: PlayerState, resource: Resource, amount: number) => boolean;
};

type DialogueModule = {
  generateDialogueLines?: (world: WorldState, npc: NPC, playerNpc: NPC) => DialogueLine[];
};

type CommandsModule = {
  executeCommand?: (world: WorldState, command: WorldCommand) => CommandResult;
};

type GameSaveModule = {
  saveGame?: (
    adapter: StorageAdapter,
    world: WorldState,
    player: PlayerState,
  ) => Promise<void>;
  loadGame?: (
    adapter: StorageAdapter,
  ) => Promise<{ world: WorldState; player: PlayerState } | null>;
  maybeAutosave?: (
    adapter: StorageAdapter,
    world: WorldState,
    player: PlayerState,
    lastAutosaveDay: number,
  ) => Promise<number>;
};

async function fallbackMaybeAutosave(
  _adapter: StorageAdapter,
  _world: WorldState,
  _player: PlayerState,
  lastAutosaveDay: number,
): Promise<number> {
  return lastAutosaveDay;
}

/**
 * Runs a dynamic import and returns null when it fails. The importer MUST be
 * an arrow function wrapping a literal `import("...")` call — Vite/Rollup
 * can only bundle dynamic imports with literal specifiers. A variable path
 * (or `/* @vite-ignore *\/`) leaves a bare relative import in the production
 * bundle, which 404s at runtime and silently drops to the fallbacks.
 */
async function tryImport<T>(importer: () => Promise<T>): Promise<T | null> {
  try {
    return await importer();
  } catch {
    return null;
  }
}

let cachedApi: PlayerApi | null = null;

function buildApi(
  playerMod: PlayerModule | null,
  actionsMod: ActionsModule | null,
  inventoryMod: InventoryModule | null,
  dialogueMod: DialogueModule | null,
  commandsMod: CommandsModule | null,
  gameSaveMod: GameSaveModule | null,
): PlayerApi {
  const createPlayer =
    playerMod && typeof playerMod.createPlayer === "function"
      ? playerMod.createPlayer
      : fallbackCreatePlayer;
  const getPlayerNpc =
    playerMod && typeof playerMod.getPlayerNpc === "function"
      ? playerMod.getPlayerNpc
      : fallbackGetPlayerNpc;
  const movePlayer =
    playerMod && typeof playerMod.movePlayer === "function"
      ? playerMod.movePlayer
      : fallbackMovePlayer;
  const reselectPlayer =
    playerMod && typeof playerMod.reselectPlayer === "function"
      ? playerMod.reselectPlayer
      : fallbackReselectPlayer;

  const talkTo =
    actionsMod && typeof actionsMod.talkTo === "function" ? actionsMod.talkTo : fallbackTalkTo;
  const workAtVillage =
    actionsMod && typeof actionsMod.workAtVillage === "function"
      ? actionsMod.workAtVillage
      : fallbackWorkAtVillage;
  const takeFromVillage =
    actionsMod && typeof actionsMod.takeFromVillage === "function"
      ? actionsMod.takeFromVillage
      : fallbackTakeFromVillage;
  const giveToNpc =
    actionsMod && typeof actionsMod.giveToNpc === "function"
      ? actionsMod.giveToNpc
      : fallbackGiveToNpc;
  const eatFromInventory =
    actionsMod && typeof actionsMod.eatFromInventory === "function"
      ? actionsMod.eatFromInventory
      : fallbackEatFromInventory;
  const drinkFromInventory =
    actionsMod && typeof actionsMod.drinkFromInventory === "function"
      ? actionsMod.drinkFromInventory
      : fallbackDrinkFromInventory;

  const addItem =
    inventoryMod && typeof inventoryMod.addItem === "function"
      ? inventoryMod.addItem
      : fallbackAddItem;
  const removeItem =
    inventoryMod && typeof inventoryMod.removeItem === "function"
      ? inventoryMod.removeItem
      : fallbackRemoveItem;
  const hasItem =
    inventoryMod && typeof inventoryMod.hasItem === "function"
      ? inventoryMod.hasItem
      : fallbackHasItem;

  const generateDialogueLines =
    dialogueMod && typeof dialogueMod.generateDialogueLines === "function"
      ? dialogueMod.generateDialogueLines
      : fallbackGenerateDialogueLines;

  const executeCommand =
    commandsMod && typeof commandsMod.executeCommand === "function"
      ? commandsMod.executeCommand
      : fallbackExecuteCommand;

  const saveGame =
    gameSaveMod && typeof gameSaveMod.saveGame === "function"
      ? gameSaveMod.saveGame
      : fallbackSaveGame;
  const loadGame =
    gameSaveMod && typeof gameSaveMod.loadGame === "function"
      ? gameSaveMod.loadGame
      : fallbackLoadGame;
  const maybeAutosave =
    gameSaveMod && typeof gameSaveMod.maybeAutosave === "function"
      ? gameSaveMod.maybeAutosave
      : fallbackMaybeAutosave;

  return {
    createPlayer,
    getPlayerNpc,
    movePlayer,
    reselectPlayer,
    talkTo,
    workAtVillage,
    takeFromVillage,
    giveToNpc,
    eatFromInventory,
    drinkFromInventory,
    addItem,
    removeItem,
    hasItem,
    generateDialogueLines,
    executeCommand,
    saveGame,
    loadGame,
    maybeAutosave,
  };
}

export async function loadPlayerApi(): Promise<PlayerApi> {
  if (cachedApi) return cachedApi;

  const playerMod = await tryImport<PlayerModule>(() => import("../player/player"));
  const actionsMod = await tryImport<ActionsModule>(() => import("../player/actions"));
  const inventoryMod = await tryImport<InventoryModule>(() => import("../player/inventory"));
  const dialogueMod = await tryImport<DialogueModule>(() => import("../simulation/dialogue/dialogue"));
  const commandsMod = await tryImport<CommandsModule>(() => import("../simulation/commands/commands"));
  const gameSaveMod = await tryImport<GameSaveModule>(() => import("../persistence/gameSave"));

  // Tahap A integration decision: fail LOUDLY when a module cannot load.
  // The silent "not available yet" fallbacks in buildApi used to hide a
  // broken bundle (talk/work/take/give/commands silently dead, saves
  // silently losing the player). A missing module now stops the boot with
  // a clear error instead of a half-working game. The fallbacks below are
  // unreachable safety nets, kept only so buildApi stays total.
  if (!playerMod || !actionsMod || !inventoryMod || !dialogueMod || !commandsMod || !gameSaveMod) {
    throw new Error("CHAOS ENGINE failed to load a game module — the game cannot start");
  }

  const api = buildApi(
    playerMod,
    actionsMod,
    inventoryMod,
    dialogueMod,
    commandsMod,
    gameSaveMod,
  );
  cachedApi = api;
  return api;
}

export function isPlayerApiReady(): boolean {
  return cachedApi !== null;
}
