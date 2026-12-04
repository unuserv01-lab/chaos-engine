/**
 * CHAOS ENGINE — quality gates as automated static checks (Agent 07, QA).
 *
 * These gates encode the hard rules from docs/FROZEN_CONTRACTS.md §6 and
 * docs/ACCEPTANCE_CRITERIA.md ("Quality gates") by READING the source
 * files — they fail the moment a simulation module breaks the rules, no
 * matter which agent wrote it. They check imports and API usage, not bare
 * words: the word "Phaser" in a comment (contracts.ts) must NOT trip them.
 *
 * Scope: src/simulation, src/world, src/core. Renderer (src/rendering),
 * the app shell (src/main.ts) and the persistence adapter
 * (src/persistence) are ALLOWED to touch Phaser/DOM/localStorage — the
 * gates assert that access stays confined there.
 */
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SRC = fileURLToPath(new URL("../src", import.meta.url));

/** Recursively collect .ts files under `dir` (relative paths from src/). */
function collectTs(dir: string, base = dir): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      out.push(...collectTs(full, base));
    } else if (entry.endsWith(".ts")) {
      out.push(full.slice(base.length + 1));
    }
  }
  return out;
}

function read(rel: string): string {
  return readFileSync(join(SRC, rel), "utf8");
}

/** Import specifiers in a file (both `from "x"` and `import "x"` forms). */
function importSpecifiers(source: string): string[] {
  const found: string[] = [];
  for (const m of source.matchAll(/from\s+["']([^"']+)["']/g)) found.push(m[1]);
  for (const m of source.matchAll(/import\s+["']([^"']+)["']/g)) found.push(m[1]);
  return found;
}

const SIM_DIRS = ["simulation", "world", "core"];
const simFiles = SIM_DIRS.flatMap((d) => collectTs(join(SRC, d)).map((f) => `${d}/${f}`));
const allSrcFiles = collectTs(SRC);

describe("quality gates — static source checks", () => {
  it("no Math.random anywhere in src/ (all randomness must come from SeededRandom)", () => {
    const offenders = allSrcFiles.filter((f) => /\bMath\.random\s*\(/.test(read(f)));
    expect(offenders).toEqual([]);
  });

  it("no Phaser import in simulation / world / core modules", () => {
    const offenders = simFiles.filter((f) =>
      importSpecifiers(read(f)).some((spec) => spec === "phaser" || spec.startsWith("phaser/")),
    );
    expect(offenders).toEqual([]);
  });

  it("no browser globals (localStorage / window / document / navigator / fetch) in simulation / world / core", () => {
    const offenders = simFiles.filter((f) =>
      /\b(localStorage|window|document|navigator)\b/.test(read(f)) || /\bfetch\s*\(/.test(read(f)),
    );
    expect(offenders).toEqual([]);
  });

  it("no Date.now() in simulation / world / core (determinism: wall-clock time is UI-only)", () => {
    const offenders = simFiles.filter((f) => /\bDate\.now\s*\(/.test(read(f)));
    expect(offenders).toEqual([]);
  });

  it("simulation / world / core import only relative paths (no bare package imports)", () => {
    const offenders: string[] = [];
    for (const f of simFiles) {
      const bare = importSpecifiers(read(f)).filter((spec) => !spec.startsWith("."));
      if (bare.length > 0) offenders.push(`${f}: ${bare.join(", ")}`);
    }
    expect(offenders).toEqual([]);
  });

  it("localStorage is confined to src/persistence (the only browser adapter)", () => {
    const users = allSrcFiles.filter((f) => /\blocalStorage\b/.test(read(f)));
    expect(users.length).toBeGreaterThan(0); // the adapter itself must exist
    for (const f of users) {
      expect(f.startsWith("persistence/")).toBe(true);
    }
  });

  it("frozen contract: WorldState version stays 1 (types.ts)", () => {
    const types = read("core/types.ts");
    expect(types).toMatch(/version:\s*1\b/);
    expect(types).not.toMatch(/version:\s*2\b/);
  });

  it("frozen step order: agents run before economy in engine.ts", () => {
    const engine = read("simulation/engine.ts");
    const agentsAt = engine.indexOf("simulateAgents");
    const economyAt = engine.indexOf("simulateEconomy");
    expect(agentsAt).toBeGreaterThan(-1);
    expect(economyAt).toBeGreaterThan(-1);
    expect(agentsAt).toBeLessThan(economyAt);
  });
});
