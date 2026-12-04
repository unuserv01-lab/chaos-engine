/**
 * E3 audio tests (vitest env node — no real AudioContext).
 * A minimal fake AudioContext records node creation so we can assert that
 * sounds are (not) produced, without any real audio hardware.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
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

class FakeAudioParam {
  value = 0;
  setCalls = 0;
  rampCalls = 0;
  setValueAtTime(value: number, _time: number): void {
    this.value = value;
    this.setCalls++;
  }
  linearRampToValueAtTime(_value: number, _time: number): void {
    this.rampCalls++;
  }
  exponentialRampToValueAtTime(value: number, _time: number): void {
    this.value = value;
    this.rampCalls++;
  }
}

class FakeAudioNode {
  connectCalls = 0;
  disconnectCalls = 0;
  connect(_dest: unknown): void {
    this.connectCalls++;
  }
  disconnect(): void {
    this.disconnectCalls++;
  }
}

class FakeOscillator extends FakeAudioNode {
  type: OscillatorType = "sine";
  frequency = new FakeAudioParam();
  started = false;
  stopped = false;
  start(): void {
    this.started = true;
  }
  stop(): void {
    this.stopped = true;
  }
}

class FakeGain extends FakeAudioNode {
  gain = new FakeAudioParam();
}

class FakeBufferSource extends FakeAudioNode {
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

class FakeFilter extends FakeAudioNode {
  type: BiquadFilterType = "lowpass";
  frequency = new FakeAudioParam();
}

class FakeAudioBuffer {
  readonly numberOfChannels: number;
  readonly length: number;
  readonly sampleRate: number;
  private channel: Float32Array;
  constructor(channels: number, length: number, sampleRate: number) {
    this.numberOfChannels = channels;
    this.length = length;
    this.sampleRate = sampleRate;
    this.channel = new Float32Array(length);
  }
  getChannelData(_channel: number): Float32Array {
    return this.channel;
  }
}

class FakeAudioContext {
  static instances: FakeAudioContext[] = [];
  readonly sampleRate = 44100;
  readonly currentTime = 0;
  state: AudioContextState = "running";
  destination = new FakeAudioNode();
  oscillators: FakeOscillator[] = [];
  gains: FakeGain[] = [];
  sources: FakeBufferSource[] = [];
  filters: FakeFilter[] = [];
  resumeCalls = 0;
  buffers: FakeAudioBuffer[] = [];

  constructor() {
    FakeAudioContext.instances.push(this);
  }
  resume(): Promise<void> {
    this.resumeCalls++;
    this.state = "running";
    return Promise.resolve();
  }
  createOscillator(): FakeOscillator {
    const osc = new FakeOscillator();
    this.oscillators.push(osc);
    return osc;
  }
  createGain(): FakeGain {
    const gain = new FakeGain();
    this.gains.push(gain);
    return gain;
  }
  createBufferSource(): FakeBufferSource {
    const src = new FakeBufferSource();
    this.sources.push(src);
    return src;
  }
  createBiquadFilter(): FakeFilter {
    const filter = new FakeFilter();
    this.filters.push(filter);
    return filter;
  }
  createBuffer(channels: number, length: number, sampleRate: number): FakeAudioBuffer {
    const buffer = new FakeAudioBuffer(channels, length, sampleRate);
    this.buffers.push(buffer);
    return buffer;
  }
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

function latestCtx(): FakeAudioContext {
  const found = FakeAudioContext.instances[FakeAudioContext.instances.length - 1];
  if (found === undefined) throw new Error("no FakeAudioContext created");
  return found;
}

describe("audio without AudioContext (node env, no stub)", () => {
  it("playSfx without init does not throw", () => {
    for (const name of ALL_SFX) {
      expect(() => playSfx(name)).not.toThrow();
    }
  });

  it("ensureAudio without AudioContext does not throw and stays silent", () => {
    expect(() => ensureAudio()).not.toThrow();
    expect(() => playSfx("click")).not.toThrow();
  });

  it("startAmbient/stopAmbient without AudioContext do not throw", () => {
    expect(() => startAmbient()).not.toThrow();
    expect(() => stopAmbient()).not.toThrow();
  });
});

describe("audio with stubbed AudioContext", () => {
  beforeAll(() => {
    (globalThis as unknown as { AudioContext: typeof AudioContext }).AudioContext =
      FakeAudioContext as unknown as typeof AudioContext;
  });

  afterAll(() => {
    delete (globalThis as unknown as { AudioContext?: typeof AudioContext }).AudioContext;
    stopAmbient();
  });

  beforeEach(() => {
    setAudioEnabled(true);
    setAudioVolume(0.5);
  });

  it("ensureAudio creates a context and playSfx builds nodes", () => {
    ensureAudio();
    const ctx = latestCtx();
    const oscBefore = ctx.oscillators.length;
    playSfx("click");
    expect(ctx.oscillators.length).toBeGreaterThan(oscBefore);
    const osc = ctx.oscillators[ctx.oscillators.length - 1];
    expect(osc?.started).toBe(true);
  });

  it("every SFX name plays without throwing and produces nodes", () => {
    ensureAudio();
    const ctx = latestCtx();
    for (const name of ALL_SFX) {
      const oscBefore = ctx.oscillators.length;
      const srcBefore = ctx.sources.length;
      expect(() => playSfx(name)).not.toThrow();
      expect(ctx.oscillators.length + ctx.sources.length).toBeGreaterThan(
        oscBefore + srcBefore,
      );
    }
  });

  it("mute silences everything: playSfx creates no nodes while disabled", () => {
    ensureAudio();
    setAudioEnabled(false);
    expect(isAudioEnabled()).toBe(false);
    const ctx = latestCtx();
    const oscBefore = ctx.oscillators.length;
    const srcBefore = ctx.sources.length;
    for (const name of ALL_SFX) {
      playSfx(name);
    }
    expect(ctx.oscillators.length).toBe(oscBefore);
    expect(ctx.sources.length).toBe(srcBefore);
    // Re-enable restores sound.
    setAudioEnabled(true);
    expect(isAudioEnabled()).toBe(true);
    playSfx("click");
    expect(ctx.oscillators.length).toBeGreaterThan(oscBefore);
  });

  it("volume clamps to 0..1", () => {
    setAudioVolume(-0.5);
    expect(getAudioVolume()).toBe(0);
    setAudioVolume(2);
    expect(getAudioVolume()).toBe(1);
    setAudioVolume(0.7);
    expect(getAudioVolume()).toBe(0.7);
    setAudioVolume(0);
    expect(getAudioVolume()).toBe(0);
    setAudioVolume(1);
    expect(getAudioVolume()).toBe(1);
  });

  it("volume NaN is ignored", () => {
    setAudioVolume(0.4);
    setAudioVolume(Number.NaN);
    expect(getAudioVolume()).toBe(0.4);
  });

  it("enabled toggle is consistent", () => {
    setAudioEnabled(false);
    expect(isAudioEnabled()).toBe(false);
    setAudioEnabled(true);
    expect(isAudioEnabled()).toBe(true);
    setAudioEnabled(true);
    expect(isAudioEnabled()).toBe(true);
  });

  it("master gain follows mute and volume", () => {
    ensureAudio();
    const ctx = latestCtx();
    const master = ctx.gains[0];
    expect(master).toBeDefined();
    setAudioVolume(0.8);
    expect(master?.gain.value).toBe(0.8);
    setAudioEnabled(false);
    expect(master?.gain.value).toBe(0);
    setAudioEnabled(true);
    expect(master?.gain.value).toBe(0.8);
  });

  it("startAmbient starts a looping noise source; stopAmbient stops it", () => {
    ensureAudio();
    const ctx = latestCtx();
    startAmbient();
    const src = ctx.sources[ctx.sources.length - 1];
    expect(src?.loop).toBe(true);
    expect(src?.started).toBe(true);
    expect(ctx.filters.length).toBeGreaterThan(0);
    // Second start is idempotent: no new source.
    const srcCount = ctx.sources.length;
    startAmbient();
    expect(ctx.sources.length).toBe(srcCount);
    stopAmbient();
    expect(src?.stopped).toBe(true);
    // Restart after stop works.
    startAmbient();
    expect(ctx.sources.length).toBeGreaterThan(srcCount);
    stopAmbient();
  });

  it("ensureAudio resumes a suspended context", () => {
    ensureAudio();
    const ctx = latestCtx();
    ctx.state = "suspended";
    ensureAudio();
    expect(ctx.resumeCalls).toBeGreaterThan(0);
    expect(ctx.state).toBe("running");
  });
});

describe("makeWhiteNoise (deterministic, no global RNG)", () => {
  it("two calls with the same seed produce identical samples", () => {
    const a = makeWhiteNoise(1024);
    const b = makeWhiteNoise(1024);
    expect(a.length).toBe(1024);
    expect(Array.from(a)).toEqual(Array.from(b));
  });

  it("samples stay in [-1, 1] and are not constant", () => {
    const data = makeWhiteNoise(4096);
    let min = 1;
    let max = -1;
    for (const v of data) {
      expect(v).toBeGreaterThanOrEqual(-1);
      expect(v).toBeLessThanOrEqual(1);
      if (v < min) min = v;
      if (v > max) max = v;
    }
    expect(min).toBeLessThan(-0.5);
    expect(max).toBeGreaterThan(0.5);
  });

  it("different seeds produce different noise", () => {
    const a = makeWhiteNoise(256, 1);
    const b = makeWhiteNoise(256, 2);
    expect(Array.from(a)).not.toEqual(Array.from(b));
  });

  it("zero and negative lengths produce an empty buffer", () => {
    expect(makeWhiteNoise(0).length).toBe(0);
    expect(makeWhiteNoise(-5).length).toBe(0);
  });
});
