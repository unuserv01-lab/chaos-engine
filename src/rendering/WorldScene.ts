import Phaser from "phaser";
import type { NPC, WorldState } from "../core/types";
import {
  TILE_SIZE,
  readTerrain,
  buildTerrainGrid,
  type TerrainGrid,
} from "../interface/projection";
import { getBiomeAt } from "../world/terrain/biomes";
import {
  createSpriteTextures,
  createTerrainMapTexture,
  npcTextureKey,
  playerTextureKey,
  terrainMapTextureKey,
  tileTextureKey,
  tileVariantIndex,
  villageTextureKey,
} from "./sprites";
import {
  AttackFlashTracker,
  MovementAnimator,
  selectionPulseAlpha,
  waterFrameAt,
} from "./animator";
import { loadSettings } from "../interface/settings";
import {
  keyToDelta,
  stepToward,
  isWaterTile,
  inBounds,
  clampToBounds,
  type TilePos,
} from "./movement";

export interface SceneHooks {
  getPlayerNpc(): NPC | undefined;
  tryMovePlayer(dx: number, dy: number): boolean;
  onTalkRequest(npcId: string): void;
  isMortal(): boolean;
}

export class WorldScene extends Phaser.Scene {
  private readonly world: WorldState;
  private hooks: SceneHooks | undefined;
  private onSelectNpc: ((npcId: string) => void) | undefined;

  private graphics: Phaser.GameObjects.Graphics | undefined;
  private statusText: Phaser.GameObjects.Text | undefined;
  private selectedNpc: string = "npc_0001";

  private terrain: TerrainGrid | null = null;
  private terrainSeed: number = -1;

  // Pixel-art sprite objects (Tahap E, E1). Terrain is one composited
  // image, villages are static images, NPCs are one image each, synced
  // per frame in drawWorld(). The Graphics object below draws only the
  // selection / player / move-target outlines.
  private terrainImage: Phaser.GameObjects.Image | undefined;
  private npcImages = new Map<string, Phaser.GameObjects.Image>();

  // E2 animation state (render-only; the simulation is never touched).
  // MovementAnimator glides NPCs tile-to-tile, AttackFlashTracker turns
  // new COMBAT events into short flashes, and waterTiles overlays the
  // composited terrain map with per-tile water images so the shimmer can
  // flip frames without repainting the whole map (see buildWaterOverlays).
  private readonly animator = new MovementAnimator();
  private readonly flashTracker = new AttackFlashTracker();
  private waterTiles: { img: Phaser.GameObjects.Image; variant: number }[] =
    [];
  private waterFrame = 0;
  private reduceMotion = false;
  private settingsCheckedAt = -1000;

  private pointerDownX: number = 0;
  private pointerDownY: number = 0;
  private dragged: boolean = false;
  private isPanning: boolean = false;

  private moveTarget: { x: number; y: number } | null = null;

  constructor(
    world: WorldState,
    hooksOrOnSelect?: SceneHooks | ((npcId: string) => void),
    onSelectNpc?: (npcId: string) => void,
  ) {
    super({ key: "WorldScene" });
    this.world = world;
    if (typeof hooksOrOnSelect === "function") {
      this.hooks = undefined;
      this.onSelectNpc = hooksOrOnSelect;
    } else {
      this.hooks = hooksOrOnSelect;
      this.onSelectNpc = onSelectNpc;
    }
  }

  create(): void {
    this.cameras.main.setBackgroundColor("#111713");

    this.graphics = this.add.graphics();
    this.graphics.setDepth(3);

    this.statusText = this.add
      .text(8, 8, "", {
        fontFamily: "monospace",
        fontSize: "12px",
        color: "#e4e8d8",
        backgroundColor: "#18221c",
        padding: { x: 6, y: 4 },
      })
      .setScrollFactor(0)
      .setDepth(10);

    this.resolveTerrain();
    this.buildSpriteTextures();
    this.reduceMotion = loadSettings().reduceMotion;
    if (this.terrain !== null) {
      this.terrainImage = this.add
        .image(0, 0, terrainMapTextureKey())
        .setOrigin(0, 0)
        .setDepth(0);
    }
    for (const village of this.world.villages) {
      this.add
        .image(
          village.x * TILE_SIZE + TILE_SIZE / 2,
          village.y * TILE_SIZE + TILE_SIZE / 2,
          villageTextureKey(),
        )
        .setDepth(1);
    }

    const mapWidth = this.world.mapWidth * TILE_SIZE;
    const mapHeight = this.world.mapHeight * TILE_SIZE;
    this.cameras.main.setBounds(0, 0, mapWidth, mapHeight);

    if (this.hooks?.isMortal() === true) {
      this.centerOnPlayer();
    } else {
      this.cameras.main.centerOn(mapWidth / 2, mapHeight / 2);
    }

    this.input.on(
      "wheel",
      (
        pointer: Phaser.Input.Pointer,
        _over: Phaser.GameObjects.GameObject[],
        _dx: number,
        dy: number,
      ) => {
        const factor = dy > 0 ? 1.15 : 1 / 1.15;
        this.applyZoom(
          this.cameras.main.zoom * factor,
          pointer.x,
          pointer.y,
        );
      },
    );

    this.input.on("pointerdown", (pointer: Phaser.Input.Pointer) => {
      this.pointerDownX = pointer.x;
      this.pointerDownY = pointer.y;
      this.dragged = false;
      this.isPanning = false;
    });

    this.input.on("pointermove", (pointer: Phaser.Input.Pointer) => {
      if (!pointer.isDown) return;
      const dx = pointer.x - this.pointerDownX;
      const dy = pointer.y - this.pointerDownY;
      if (!this.dragged && Math.abs(dx) + Math.abs(dy) > 4) {
        this.dragged = true;
        this.isPanning = this.hooks?.isMortal() !== true;
      }
      if (this.isPanning) {
        const cam = this.cameras.main;
        cam.scrollX -= (pointer.x - pointer.prevPosition.x) / cam.zoom;
        cam.scrollY -= (pointer.y - pointer.prevPosition.y) / cam.zoom;
      }
    });

    this.input.on("pointerup", (pointer: Phaser.Input.Pointer) => {
      const wasPanning = this.isPanning;
      const wasDragged = this.dragged;
      this.isPanning = false;
      this.dragged = false;

      if (wasDragged && wasPanning) return;

      const cam = this.cameras.main;
      const worldX = pointer.x / cam.zoom + cam.scrollX;
      const worldY = pointer.y / cam.zoom + cam.scrollY;
      const tileX = Math.floor(worldX / TILE_SIZE);
      const tileY = Math.floor(worldY / TILE_SIZE);

      const nearest = this.findNearestLivingNpc(tileX, tileY);

      if (this.hooks?.isMortal() === true) {
        const player = this.hooks.getPlayerNpc();
        if (
          nearest !== undefined &&
          player !== undefined &&
          Math.abs(nearest.x - player.x) + Math.abs(nearest.y - player.y) <= 1 &&
          nearest.id !== player.id
        ) {
          this.hooks.onTalkRequest(nearest.id);
        } else {
          this.setMoveTarget(tileX, tileY);
        }
      }

      if (nearest !== undefined && nearest.id !== this.selectedNpc) {
        this.selectedNpc = nearest.id;
        this.onSelectNpc?.(nearest.id);
      }
    });

    this.input.keyboard?.on(
      "keydown",
      (event: KeyboardEvent) => {
        if (this.hooks?.isMortal() !== true) return;
        const target = event.target as HTMLElement | null;
        if (target !== null) {
          const tag = target.tagName;
          if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
            return;
          }
        }
        const delta = keyToDelta(event.key);
        if (delta === null) return;
        this.clearMoveTarget();
        this.hooks.tryMovePlayer(delta.dx, delta.dy);
      },
    );

    this.drawWorld(0);
  }

  update(time: number): void {
    // Re-read settings at most twice a second: reduceMotion must take
    // effect without a reload, but storage reads + JSON.parse every frame
    // would be wasteful.
    if (time - this.settingsCheckedAt > 500) {
      this.settingsCheckedAt = time;
      this.reduceMotion = loadSettings().reduceMotion;
    }

    if (this.world.seed !== this.terrainSeed) {
      this.resolveTerrain();
      this.rebuildTerrainMap();
    }

    if (this.hooks?.isMortal() === true) {
      this.stepMoveTarget();
      this.followPlayer();
    }

    // Water shimmer: flip the overlay frames only when the slow timer
    // says so (waterFrameAt is a pure function of the clock). Frozen
    // while reduceMotion is on.
    const frame = this.reduceMotion ? 0 : waterFrameAt(time);
    if (frame !== this.waterFrame) {
      this.waterFrame = frame;
      for (const w of this.waterTiles) {
        w.img.setTexture(tileTextureKey("water", w.variant, frame));
      }
    }

    this.drawWorld(time);

    if (this.statusText !== undefined) {
      const lines: string[] = [
        `CHAOS ENGINE | DAY ${this.world.day}`,
        `POPULATION ${this.world.npcs.filter((n) => n.alive).length} | EVENTS ${this.world.events.length}`,
      ];
      const selected = this.world.npcs.find((n) => n.id === this.selectedNpc);
      if (selected !== undefined) {
        lines.push(
          `SELECTED ${selected.name} · ${selected.profession} · HUNGER ${selected.needs.hunger}`,
        );
      } else {
        lines.push("NO NPC");
      }
      if (this.hooks?.isMortal() === true) {
        const player = this.hooks.getPlayerNpc();
        if (player !== undefined) {
          lines.push(`YOU ${player.name} · (${player.x}, ${player.y})`);
        } else {
          lines.push("YOU — (dead)");
        }
      }
      this.statusText.setText(lines.join("\n"));
    }
  }

  public zoomIn(): void {
    this.applyZoom(this.cameras.main.zoom * 1.25);
  }

  public zoomOut(): void {
    this.applyZoom(this.cameras.main.zoom / 1.25);
  }

  public resetCamera(): void {
    this.cameras.main.setZoom(1);
    this.cameras.main.centerOn(
      (this.world.mapWidth * TILE_SIZE) / 2,
      (this.world.mapHeight * TILE_SIZE) / 2,
    );
  }

  public getCameraZoom(): number {
    return Math.round(this.cameras.main.zoom * 100) / 100;
  }

  public getSelectedNpcId(): string {
    return this.selectedNpc;
  }

  public setSelectedNpcId(id: string): void {
    if (this.world.npcs.some((n) => n.id === id)) {
      this.selectedNpc = id;
    }
  }

  public setMoveTarget(x: number, y: number): void {
    const clamped = clampToBounds(this.world.mapWidth, this.world.mapHeight, { x, y });
    if (isWaterTile(this.world.seed, clamped.x, clamped.y)) return;
    const player = this.hooks?.getPlayerNpc();
    if (player !== undefined && player.x === clamped.x && player.y === clamped.y) {
      return;
    }
    this.moveTarget = { x: clamped.x, y: clamped.y };
  }

  public clearMoveTarget(): void {
    this.moveTarget = null;
  }

  public getMoveTarget(): { x: number; y: number } | null {
    return this.moveTarget;
  }

  public centerOnPlayer(): void {
    const player = this.hooks?.getPlayerNpc();
    if (player === undefined) return;
    const cam = this.cameras.main;
    cam.centerOn(
      player.x * TILE_SIZE + TILE_SIZE / 2,
      player.y * TILE_SIZE + TILE_SIZE / 2,
    );
  }

  private buildSpriteTextures(): void {
    createSpriteTextures(this.textures);
    this.rebuildTerrainMap();
  }

  private rebuildTerrainMap(): void {
    if (this.terrain === null) return;
    createTerrainMapTexture(this.textures, this.terrain, this.world.seed);
    this.terrainImage?.setTexture(terrainMapTextureKey());
    this.buildWaterOverlays();
  }

  /**
   * Water shimmer approach (E2 decision): the terrain is ONE composited
   * image (`e1-terrain-map`), so animating water inside it would mean
   * repainting the whole 768x768 canvas every ~600 ms. Instead, one small
   * 12x12 image is overlaid on every water tile (666 on the default seed,
   * measured with vite-node), at the same depth as the terrain image and
   * created after it so it draws on top. A shimmer flip is then just a
   * `setTexture` per water tile — no canvas repaint, no new allocations.
   * Rebuilt whenever the terrain map is rebuilt (seed change).
   */
  private buildWaterOverlays(): void {
    for (const w of this.waterTiles) w.img.destroy();
    this.waterTiles = [];
    if (this.terrain === null) return;
    for (let ty = 0; ty < this.terrain.height; ty++) {
      for (let tx = 0; tx < this.terrain.width; tx++) {
        if (this.terrain.tiles[ty][tx] !== "water") continue;
        const variant = tileVariantIndex(this.world.seed, tx, ty);
        const img = this.add
          .image(
            tx * TILE_SIZE + TILE_SIZE / 2,
            ty * TILE_SIZE + TILE_SIZE / 2,
            tileTextureKey("water", variant, this.waterFrame),
          )
          .setDepth(0);
        this.waterTiles.push({ img, variant });
      }
    }
  }

  private resolveTerrain(): void {
    const seed = this.world.seed;
    this.terrain =
      readTerrain(this.world) ??
      buildTerrainGrid(seed, this.world.mapWidth, this.world.mapHeight, getBiomeAt);
    this.terrainSeed = seed;
  }

  private applyZoom(target: number, screenX?: number, screenY?: number): void {
    const cam = this.cameras.main;
    const clamped = Phaser.Math.Clamp(target, 0.5, 4);
    if (screenX !== undefined && screenY !== undefined) {
      const worldX = screenX / cam.zoom + cam.scrollX;
      const worldY = screenY / cam.zoom + cam.scrollY;
      cam.setZoom(clamped);
      cam.scrollX = worldX - screenX / clamped;
      cam.scrollY = worldY - screenY / clamped;
    } else {
      cam.setZoom(clamped);
    }
  }

  private findNearestLivingNpc(tileX: number, tileY: number): NPC | undefined {
    let best: NPC | undefined;
    let bestDist = Infinity;
    for (const npc of this.world.npcs) {
      if (!npc.alive) continue;
      const d = Math.abs(npc.x - tileX) + Math.abs(npc.y - tileY);
      if (d < bestDist) {
        bestDist = d;
        best = npc;
      }
    }
    return best;
  }

  private stepMoveTarget(): void {
    if (this.moveTarget === null) return;
    const player = this.hooks?.getPlayerNpc();
    if (player === undefined) {
      this.clearMoveTarget();
      return;
    }
    const from: TilePos = { x: player.x, y: player.y };
    const step = stepToward(from, this.moveTarget, (x, y) => {
      if (!inBounds(this.world.mapWidth, this.world.mapHeight, x, y)) return true;
      return isWaterTile(this.world.seed, x, y);
    });
    if (step === null) {
      this.clearMoveTarget();
      return;
    }
    const dx = step.x - player.x;
    const dy = step.y - player.y;
    if (dx === 0 && dy === 0) {
      this.clearMoveTarget();
      return;
    }
    const moved = this.hooks?.tryMovePlayer(dx, dy) ?? false;
    if (!moved) {
      this.clearMoveTarget();
    }
  }

  private followPlayer(): void {
    const player = this.hooks?.getPlayerNpc();
    if (player === undefined) return;
    const cam = this.cameras.main;
    const targetScrollX =
      player.x * TILE_SIZE + TILE_SIZE / 2 - cam.width / 2;
    const targetScrollY =
      player.y * TILE_SIZE + TILE_SIZE / 2 - cam.height / 2;
    cam.scrollX += (targetScrollX - cam.scrollX) * 0.2;
    cam.scrollY += (targetScrollY - cam.scrollY) * 0.2;
  }

  /**
   * Keep one sprite image per living NPC, reusing images across frames.
   * Dead NPCs are never drawn (their images are hidden). The player gets
   * the distinct gold-trimmed robe sprite. Positions come from the E2
   * MovementAnimator (smooth 150 ms glide toward the sim position, snap
   * when reduceMotion is on); the walk frame alternates 0/1 while moving
   * and rests at 0 when idle. Render-only: world state is never touched.
   */
  private syncNpcSprites(nowMs: number): void {
    const player = this.hooks?.getPlayerNpc();
    const seen = new Set<string>();
    for (const npc of this.world.npcs) {
      if (!npc.alive) continue;
      seen.add(npc.id);
      const isPlayer = player !== undefined && npc.id === player.id;
      const anim = this.animator.update(
        npc.id,
        { x: npc.x, y: npc.y },
        nowMs,
        this.reduceMotion,
      );
      const key = isPlayer
        ? playerTextureKey(anim.frame)
        : npcTextureKey(npc.profession, anim.frame);
      let img = this.npcImages.get(npc.id);
      if (img === undefined) {
        img = this.add.image(0, 0, key).setDepth(2);
        this.npcImages.set(npc.id, img);
      }
      img.setTexture(key);
      img.setPosition(
        anim.x * TILE_SIZE + TILE_SIZE / 2,
        anim.y * TILE_SIZE + TILE_SIZE / 2,
      );
      img.setVisible(true);
    }
    for (const [id, img] of this.npcImages) {
      if (!seen.has(id)) img.setVisible(false);
    }
    this.animator.prune(seen);
  }

  private drawWorld(nowMs: number): void {
    const g = this.graphics;
    if (g === undefined) return;
    g.clear();

    // Terrain, villages and NPCs are sprite images (see create() and
    // syncNpcSprites()); the Graphics object draws only the overlays.
    this.syncNpcSprites(nowMs);

    // Attack flashes: new COMBAT events become a short red flash on the
    // defender's tile, fading out over ATTACK_FLASH_DURATION_MS.
    this.flashTracker.scanEvents(this.world.events, nowMs, (npcId) => {
      const npc = this.world.npcs.find((n) => n.id === npcId);
      return npc === undefined ? undefined : { x: npc.x, y: npc.y };
    });
    for (const flash of this.flashTracker.activeFlashes(nowMs)) {
      g.fillStyle(0xff3b30, flash.alpha);
      g.fillRect(
        flash.x * TILE_SIZE,
        flash.y * TILE_SIZE,
        TILE_SIZE,
        TILE_SIZE,
      );
      g.lineStyle(1, 0xffffff, flash.alpha);
      g.strokeRect(
        flash.x * TILE_SIZE + 0.5,
        flash.y * TILE_SIZE + 0.5,
        TILE_SIZE - 1,
        TILE_SIZE - 1,
      );
    }

    const player = this.hooks?.getPlayerNpc();
    if (player !== undefined) {
      g.lineStyle(2, 0xe7d59c, 1);
      g.strokeRect(
        player.x * TILE_SIZE - 6,
        player.y * TILE_SIZE - 6,
        12,
        12,
      );
    }

    const selected = this.world.npcs.find((n) => n.id === this.selectedNpc);
    if (selected !== undefined && selected.alive) {
      // Selection outline pulses gently; steady at full alpha when
      // reduceMotion is on.
      g.lineStyle(
        2,
        0xffffff,
        selectionPulseAlpha(nowMs, this.reduceMotion),
      );
      g.strokeRect(
        selected.x * TILE_SIZE - 5,
        selected.y * TILE_SIZE - 5,
        10,
        10,
      );
    }

    if (this.moveTarget !== null) {
      g.lineStyle(2, 0xe7d59c, 1);
      g.strokeRect(
        this.moveTarget.x * TILE_SIZE - 4,
        this.moveTarget.y * TILE_SIZE - 4,
        8,
        8,
      );
    }
  }
}
