/**
 * E6 independent QA — adversarial audio tests (Tahap E, E3 surface).
 *
 * Hand-written by the QA agent with a fresh minimal fake AudioContext
 * (same shape as the E3 suite's, written independently). Probes volume
 * extremes, invalid SFX names, a throwing AudioContext constructor,
 * ambient start/stop idempotency and ordering, and makeWhiteNoise edge
 * lengths. The audio module keeps process-wide singleton state, so every
 * test restores the enabled/volume defaults it found.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from "vitest";
import {
  ensureAudio,
  playSfx,
  setAudioEnabled,
  setAudioVolume,
  isAudioEnabled,
  getAudioVolume,
  startAmbient,
  stopAmbient,
  makeWhiteNoise,
  type SfxName,
} from "../src/rendering/audio";

class FakeParam {
  value = 0;
  setValueAtTime(value: number, _t: number): void {
    this.value = value;
  }
  exponentialRampToValueAtTime(value: number, _t: number): void {
    this.value = value;
  }
  linearRampToValueAtTime(_v: number, _t: number): void {}
}

class FakeNode {
  connect(_dest: unknown): void {}
  disconnect(): void {}
}

class FakeOsc extends FakeNode {
  type: OscillatorType = "sine";
  frequency = new FakeParam();
  started = false;
  stopped = false;
  start(): void {
    this.started = true;
  }
  stop(): void {
    this.stopped = true;
  }
}

class FakeGainNode extends FakeNode {
  gain = new FakeParam();
}

class FakeSource extends FakeNode {
  buffer: unknown = null;
  loop = false;
  started = false;
  stopped = false;
  start(): void {
    this.started = true;
  }
  stop(): void {
    this.stopped = true;
  }
}

class FakeFilterNode extends FakeNode {
  type: BiquadFilterType = "lowpass";
  frequency = new FakeParam();
}

class FakeBuffer {
  private channel: Float32Array;
  constructor(
    readonly numberOfChannels: number,
    readonly length: number,
    readonly sampleRate: number,
  ) {
    this.channel = new Float32Array(length);
  }
  getChannelData(_ch: number): Float32Array {
    return this.channel;
  }
}

class FakeCtx {
  static instances: FakeCtx[] = [];
  readonly sampleRate = 44100;
  readonly currentTime = 0;
  state: AudioContextState = "running";
  destination = new FakeNode();
  oscillators: FakeOsc[] = [];
  gains: FakeGainNode[] = [];
  sources: FakeSource[] = [];
  filters: FakeFilterNode[] = [];
  buffers: FakeBuffer[] = [];
  resumeCalls = 0;
  constructor() {
    FakeCtx.instances.push(this);
  }
  resume(): Promise<void> {
    this.resumeCalls++;
    this.state = "running";
    return Promise.resolve();
  }
  createOscillator(): FakeOsc {
    const o = new FakeOsc();
    this.oscillators.push(o);
    return o;
  }
  createGain(): FakeGainNode {
    const g = new FakeGainNode();
    this.gains.push(g);
    return g;
  }
  createBufferSource(): FakeSource {
    const s = new FakeSource();
    this.sources.push(s);
    return s;
  }
  createBiquadFilter(): FakeFilterNode {
    const f = new FakeFilterNode();
    this.filters.push(f);
    return f;
  }
  createBuffer(ch: number, len: number, rate: number): FakeBuffer {
    const b = new FakeBuffer(ch, len, rate);
    this.buffers.push(b);
    return b;
  }
}

function latestCtx(): FakeCtx {
  const found = FakeCtx.instances[FakeCtx.instances.length - 1];
  if (found === undefined) throw new Error("no FakeCtx created");
  return found;
}

const ALL_SFX: SfxName[] = [
  "click",
  "move",
  "talk",
  "craft",
  "attack",
  "quest",
  "day",
  "error",
  "save",
  "death",
];

describe("qa-e6 audio — volume extremes", () => {
  afterEach(() => {
    setAudioEnabled(true);
    setAudioVolume(0.5);
  });

  it("Infinity clamps to 1 and -Infinity clamps to 0", () => {
    setAudioVolume(Number.POSITIVE_INFINITY);
    expect(getAudioVolume()).toBe(1);
    setAudioVolume(Number.NEGATIVE_INFINITY);
    expect(getAudioVolume()).toBe(0);
  });

  it("NaN is ignored and the previous volume survives", () => {
    setAudioVolume(0.7);
    setAudioVolume(Number.NaN);
    expect(getAudioVolume()).toBe(0.7);
  });

  it("a string volume is coerced by Math.min/max — documents runtime coercion", () => {
    setAudioVolume("0.25" as unknown as number);
    expect(getAudioVolume()).toBe(0.25);
  });

  it("volume survives a mute/unmute round-trip", () => {
    setAudioVolume(0.8);
    setAudioEnabled(false);
    expect(getAudioVolume()).toBe(0.8);
    expect(isAudioEnabled()).toBe(false);
    setAudioEnabled(true);
    expect(getAudioVolume()).toBe(0.8);
  });

  it("setAudioEnabled is idempotent", () => {
    setAudioEnabled(false);
    setAudioEnabled(false);
    expect(isAudioEnabled()).toBe(false);
    setAudioEnabled(true);
    setAudioEnabled(true);
    expect(isAudioEnabled()).toBe(true);
  });
});

describe("qa-e6 audio — no-AudioContext safety", () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
    setAudioEnabled(true);
    setAudioVolume(0.5);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    setAudioEnabled(true);
    setAudioVolume(0.5);
  });

  it("playSfx before ensureAudio never throws, for every name", () => {
    for (const name of ALL_SFX) {
      expect(() => playSfx(name)).not.toThrow();
    }
  });

  it("an invalid SFX name is a silent no-op, not a throw", () => {
    expect(() => playSfx("explosion" as unknown as SfxName)).not.toThrow();
    expect(() => playSfx("" as unknown as SfxName)).not.toThrow();
    expect(() => playSfx(undefined as unknown as SfxName)).not.toThrow();
  });

  it("start/stop ambient before any audio context never throws", () => {
    expect(() => startAmbient()).not.toThrow();
    expect(() => stopAmbient()).not.toThrow();
    expect(() => startAmbient()).not.toThrow();
    expect(() => stopAmbient()).not.toThrow();
  });

  it("a throwing AudioContext constructor is swallowed and stays silent", () => {
    vi.stubGlobal(
      "AudioContext",
      class {
        constructor() {
          throw new Error("no audio device");
        }
      },
    );
    expect(() => ensureAudio()).not.toThrow();
    expect(() => playSfx("click")).not.toThrow();
    expect(() => startAmbient()).not.toThrow();
    expect(() => stopAmbient()).not.toThrow();
  });
});

describe("qa-e6 audio — stubbed AudioContext behaviour", () => {
  // NOTE: the audio module holds ONE process-wide AudioContext singleton,
  // so the fake instance list is reset once here, not per test — resetting
  // per test would hide the already-created context from latestCtx().
  beforeAll(() => {
    FakeCtx.instances = [];
  });
  beforeEach(() => {
    vi.stubGlobal("AudioContext", FakeCtx);
    setAudioEnabled(true);
    setAudioVolume(0.5);
    ensureAudio();
  });
  afterEach(() => {
    stopAmbient();
    setAudioEnabled(true);
    setAudioVolume(0.5);
    vi.unstubAllGlobals();
  });

  it("every SFX name creates at least one node; mute creates none", () => {
    for (const name of ALL_SFX) {
      const ctx = latestCtx();
      const before = ctx.oscillators.length + ctx.sources.length;
      playSfx(name);
      const after = ctx.oscillators.length + ctx.sources.length;
      expect(after).toBeGreaterThan(before);
    }
    setAudioEnabled(false);
    const ctx = latestCtx();
    const before = ctx.oscillators.length + ctx.sources.length;
    for (const name of ALL_SFX) playSfx(name);
    expect(ctx.oscillators.length + ctx.sources.length).toBe(before);
  });

  it("startAmbient is idempotent: a second call starts no second loop", () => {
    startAmbient();
    const first = latestCtx().sources.length;
    expect(first).toBeGreaterThan(0);
    startAmbient();
    startAmbient();
    expect(latestCtx().sources.length).toBe(first);
  });

  it("stopAmbient stops the loop and a restart starts exactly one new loop", () => {
    const ctx = latestCtx();
    const startedBefore = ctx.sources.filter((s) => s.started).length;
    const stoppedBefore = ctx.sources.filter((s) => s.stopped).length;
    startAmbient();
    expect(ctx.sources.filter((s) => s.started).length).toBe(startedBefore + 1);
    stopAmbient();
    expect(ctx.sources.filter((s) => s.stopped).length).toBe(stoppedBefore + 1);
    stopAmbient(); // second stop is a no-op
    expect(ctx.sources.filter((s) => s.stopped).length).toBe(stoppedBefore + 1);
    startAmbient();
    expect(ctx.sources.filter((s) => s.started).length).toBe(startedBefore + 2);
  });

  it("stopAmbient before startAmbient starts no source", () => {
    const ctx = latestCtx();
    const before = ctx.sources.length;
    expect(() => stopAmbient()).not.toThrow();
    expect(ctx.sources.length).toBe(before);
  });

  it("the ambient loop source is marked looping", () => {
    const ctx = latestCtx();
    const loopedBefore = ctx.sources.filter((s) => s.loop).length;
    startAmbient();
    const looped = ctx.sources.filter((s) => s.loop);
    expect(looped.length).toBe(loopedBefore + 1);
  });

  it("volume 0 still creates nodes (gain handles silence, not the guard)", () => {
    setAudioVolume(0);
    const ctx = latestCtx();
    const before = ctx.oscillators.length;
    playSfx("click");
    expect(ctx.oscillators.length).toBeGreaterThan(before);
  });
});

describe("qa-e6 audio — makeWhiteNoise edge lengths", () => {
  it("fractional lengths floor", () => {
    expect(makeWhiteNoise(2.9).length).toBe(2);
    expect(makeWhiteNoise(0.5).length).toBe(0);
  });

  it("negative and NaN lengths produce an empty buffer, not a throw", () => {
    expect(makeWhiteNoise(-5).length).toBe(0);
    expect(makeWhiteNoise(Number.NaN).length).toBe(0);
  });

  it("same seed + same length is deterministic; different lengths share a prefix", () => {
    const a = makeWhiteNoise(100, 1234);
    const b = makeWhiteNoise(100, 1234);
    expect(a).toEqual(b);
    const short = makeWhiteNoise(10, 1234);
    expect(Array.from(short)).toEqual(Array.from(a.slice(0, 10)));
  });

  it("samples stay in [-1, 1] for a long buffer", () => {
    const noise = makeWhiteNoise(100_000);
    for (let i = 0; i < noise.length; i++) {
      expect(noise[i]).toBeGreaterThanOrEqual(-1);
      expect(noise[i]).toBeLessThanOrEqual(1);
    }
  });
});
