/**
 * Procedural audio for Chaos Engine (Stage E, agent E3).
 *
 * All sound is synthesized with the WebAudio API — no audio files, no new
 * dependencies. The module is safe to import in a Node test environment:
 * every public function is a no-op (never throws) when `AudioContext` is
 * unavailable, and the context itself is created lazily inside
 * `ensureAudio()`, which the UI calls from a user gesture (browser autoplay
 * rules). Agent E4 wires this API into `main.ts`; this module never touches
 * game state.
 */

export type SfxName =
  | "click"
  | "move"
  | "talk"
  | "craft"
  | "attack"
  | "quest"
  | "day"
  | "error"
  | "save"
  | "death";

/** Default master volume (0..1) before the player changes it. */
const DEFAULT_VOLUME = 0.5;
/** Ambient wind level, relative to the master gain. */
const AMBIENT_LEVEL = 0.05;
/** Length in seconds of the cached white-noise buffer. */
const NOISE_BUFFER_SECONDS = 2;

interface ToneSpec {
  /** Start frequency in Hz. */
  freq: number;
  /** Optional end frequency for a slide (linear ramp). */
  freqEnd?: number;
  /** Duration in seconds. */
  duration: number;
  /** Oscillator waveform. */
  type: OscillatorType;
  /** Peak gain (0..1) before the master gain. */
  volume: number;
  /** Delay in seconds from now. */
  delay?: number;
}

interface NoiseSpec {
  /** Duration in seconds. */
  duration: number;
  /** Lowpass cutoff in Hz. */
  filterFreq: number;
  /** Peak gain (0..1) before the master gain. */
  volume: number;
  /** Delay in seconds from now. */
  delay?: number;
}

interface AmbientNodes {
  source: AudioBufferSourceNode;
  gain: GainNode;
  filter: BiquadFilterNode;
  lfo: OscillatorNode;
  lfoGain: GainNode;
}

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let noiseBuffer: AudioBuffer | null = null;
let ambient: AmbientNodes | null = null;
let enabled = true;
let volume = DEFAULT_VOLUME;

function applyMasterGain(): void {
  if (master !== null && ctx !== null) {
    master.gain.value = enabled ? volume : 0;
  }
}

/** Create (or resume) the AudioContext. Call from a user gesture. */
export function ensureAudio(): void {
  try {
    if (ctx === null) {
      const AC = globalThis.AudioContext;
      if (typeof AC === "undefined") return;
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = enabled ? volume : 0;
      master.connect(ctx.destination);
    }
    if (ctx.state === "suspended") {
      void ctx.resume();
    }
  } catch {
    // Audio unavailable (old browser, headless test env): stay silent.
    ctx = null;
    master = null;
  }
}

export function setAudioEnabled(value: boolean): void {
  enabled = value;
  applyMasterGain();
}

export function isAudioEnabled(): boolean {
  return enabled;
}

/** Clamp volume to 0..1. */
export function setAudioVolume(value: number): void {
  if (Number.isNaN(value)) return;
  volume = Math.min(1, Math.max(0, value));
  applyMasterGain();
}

export function getAudioVolume(): number {
  return volume;
}

/**
 * Deterministic white-noise source (mulberry32, fixed seed). The noise
 * buffer must sound like noise but must never depend on the global RNG:
 * the quality gate forbids it anywhere in src/, and a fixed seed keeps
 * the buffer identical on every load. Exported pure so tests can prove
 * determinism.
 */
export function makeWhiteNoise(length: number, seed = 0x9e3779b9): Float32Array {
  const out = new Float32Array(Math.max(0, Math.floor(length)));
  let s = seed | 0;
  for (let i = 0; i < out.length; i++) {
    s = (s + 0x6d2b79f5) | 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    out[i] = (((t ^ (t >>> 14)) >>> 0) / 4294967296) * 2 - 1;
  }
  return out;
}

function getNoiseBuffer(): AudioBuffer | null {
  if (ctx === null) return null;
  if (noiseBuffer !== null) return noiseBuffer;
  try {
    const length = Math.floor(ctx.sampleRate * NOISE_BUFFER_SECONDS);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    data.set(makeWhiteNoise(data.length));
    noiseBuffer = buffer;
    return buffer;
  } catch {
    return null;
  }
}

function playTone(spec: ToneSpec): void {
  if (ctx === null || master === null) return;
  const startAt = ctx.currentTime + (spec.delay ?? 0);
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = spec.type;
  osc.frequency.setValueAtTime(spec.freq, startAt);
  if (spec.freqEnd !== undefined) {
    osc.frequency.exponentialRampToValueAtTime(spec.freqEnd, startAt + spec.duration);
  }
  gain.gain.setValueAtTime(0.0001, startAt);
  gain.gain.exponentialRampToValueAtTime(Math.max(0.0001, spec.volume), startAt + 0.008);
  gain.gain.exponentialRampToValueAtTime(0.0001, startAt + spec.duration);
  osc.connect(gain);
  gain.connect(master);
  osc.start(startAt);
  osc.stop(startAt + spec.duration + 0.05);
}

function playNoise(spec: NoiseSpec): void {
  if (ctx === null || master === null) return;
  const buffer = getNoiseBuffer();
  if (buffer === null) return;
  const startAt = ctx.currentTime + (spec.delay ?? 0);
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  const filter = ctx.createBiquadFilter();
  filter.type = "lowpass";
  filter.frequency.value = spec.filterFreq;
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, startAt);
  gain.gain.exponentialRampToValueAtTime(Math.max(0.0001, spec.volume), startAt + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, startAt + spec.duration);
  source.connect(filter);
  filter.connect(gain);
  gain.connect(master);
  source.start(startAt);
  source.stop(startAt + spec.duration + 0.05);
}

/** Play one synthesized sound effect. No-op when muted or audio is unavailable. */
export function playSfx(name: SfxName): void {
  if (!enabled || ctx === null || master === null) return;
  try {
    switch (name) {
      case "click":
        playTone({ freq: 880, duration: 0.06, type: "square", volume: 0.12 });
        break;
      case "move":
        playTone({ freq: 180, freqEnd: 110, duration: 0.09, type: "sine", volume: 0.1 });
        playNoise({ duration: 0.06, filterFreq: 500, volume: 0.04 });
        break;
      case "talk":
        playTone({ freq: 660, duration: 0.07, type: "sine", volume: 0.14 });
        playTone({ freq: 520, duration: 0.09, type: "sine", volume: 0.14, delay: 0.08 });
        break;
      case "craft":
        playTone({ freq: 1320, duration: 0.25, type: "triangle", volume: 0.16 });
        playTone({ freq: 1760, duration: 0.18, type: "triangle", volume: 0.08, delay: 0.02 });
        break;
      case "attack":
        playNoise({ duration: 0.2, filterFreq: 300, volume: 0.3 });
        playTone({ freq: 90, freqEnd: 40, duration: 0.22, type: "sine", volume: 0.3 });
        break;
      case "quest":
        playTone({ freq: 523, duration: 0.14, type: "sine", volume: 0.16 });
        playTone({ freq: 659, duration: 0.14, type: "sine", volume: 0.16, delay: 0.1 });
        playTone({ freq: 784, duration: 0.14, type: "sine", volume: 0.16, delay: 0.2 });
        playTone({ freq: 1047, duration: 0.3, type: "sine", volume: 0.16, delay: 0.3 });
        break;
      case "day":
        playTone({ freq: 1200, duration: 0.05, type: "sine", volume: 0.08 });
        break;
      case "error":
        playTone({ freq: 140, duration: 0.25, type: "sawtooth", volume: 0.16 });
        playTone({ freq: 110, duration: 0.25, type: "sawtooth", volume: 0.12, delay: 0.05 });
        break;
      case "save":
        playTone({ freq: 880, duration: 0.09, type: "sine", volume: 0.15 });
        playTone({ freq: 1174, duration: 0.16, type: "sine", volume: 0.15, delay: 0.1 });
        break;
      case "death":
        playTone({ freq: 220, freqEnd: 55, duration: 1.2, type: "sine", volume: 0.25 });
        playTone({ freq: 110, duration: 1.0, type: "triangle", volume: 0.12, delay: 0.05 });
        break;
    }
  } catch {
    // A failed effect must never break the game loop.
  }
}

/**
 * Start the ambient wind loop (looped noise buffer through a lowpass
 * filter, with a slow LFO sweeping the cutoff so it breathes). Idempotent.
 * No-op when audio is unavailable; silent while muted.
 */
export function startAmbient(): void {
  ensureAudio();
  if (ctx === null || master === null || ambient !== null) return;
  try {
    const buffer = getNoiseBuffer();
    if (buffer === null) return;
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = 400;
    const gain = ctx.createGain();
    gain.gain.value = AMBIENT_LEVEL;
    const lfo = ctx.createOscillator();
    lfo.type = "sine";
    lfo.frequency.value = 0.07;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 150;
    lfo.connect(lfoGain);
    lfoGain.connect(filter.frequency);
    source.connect(filter);
    filter.connect(gain);
    gain.connect(master);
    source.start();
    lfo.start();
    ambient = { source, gain, filter, lfo, lfoGain };
  } catch {
    ambient = null;
  }
}

/** Stop the ambient wind loop. No-op when it is not running. */
export function stopAmbient(): void {
  if (ambient === null) return;
  try {
    ambient.source.stop();
    ambient.lfo.stop();
    ambient.source.disconnect();
    ambient.lfo.disconnect();
    ambient.lfoGain.disconnect();
    ambient.filter.disconnect();
    ambient.gain.disconnect();
  } catch {
    // Already stopped / disconnected: nothing to clean up.
  }
  ambient = null;
}
