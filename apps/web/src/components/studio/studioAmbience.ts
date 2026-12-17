export type StudioAmbience = "off" | "hush" | "rain";

const LEVEL = 0.16;
const FADE_SECONDS = 1.6;
const LOOP_SECONDS = 6;

/** Brown noise: each sample drifts a little from the last, which sounds like a low room hush. */
function fillBrown(samples: Float32Array): void {
  let last = 0;
  for (let index = 0; index < samples.length; index += 1) {
    last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02;
    samples[index] = last * 3.5;
  }
}

/** Pink noise (Paul Kellet's filter), which a band-pass turns into steady rain. */
function fillPink(samples: Float32Array): void {
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  for (let index = 0; index < samples.length; index += 1) {
    const white = Math.random() * 2 - 1;
    b0 = 0.99765 * b0 + white * 0.099046;
    b1 = 0.963 * b1 + white * 0.2965164;
    b2 = 0.57 * b2 + white * 1.0526913;
    samples[index] = (b0 + b1 + b2 + white * 0.1848) * 0.22;
  }
}

/** Ends on the samples it starts with, so the loop has no click at its seam. */
function crossfadeLoop(samples: Float32Array, overlap: number): void {
  for (let index = 0; index < overlap; index += 1) {
    const mix = index / overlap;
    const tail = samples.length - overlap + index;
    samples[tail] = samples[tail]! * (1 - mix) + samples[index]! * mix;
  }
}

interface Playing {
  readonly kind: Exclude<StudioAmbience, "off">;
  readonly source: AudioBufferSourceNode;
  readonly gain: GainNode;
}

/**
 * A quiet generated soundscape for writing: no audio files, one looping noise buffer. A browser
 * only lets a page start sound from a gesture, so `set` is called from the click that picks it.
 */
class AmbiencePlayer {
  private context: AudioContext | null = null;
  private playing: Playing | null = null;

  set(kind: StudioAmbience): void {
    if (this.playing?.kind === kind) return;
    this.stop();
    if (kind === "off" || typeof AudioContext === "undefined") return;
    const context = (this.context ??= new AudioContext());
    void context.resume();
    const buffer = context.createBuffer(1, context.sampleRate * LOOP_SECONDS, context.sampleRate);
    const samples = buffer.getChannelData(0);
    if (kind === "hush") fillBrown(samples);
    else fillPink(samples);
    crossfadeLoop(samples, Math.floor(context.sampleRate / 4));
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    const filter = context.createBiquadFilter();
    filter.type = kind === "hush" ? "lowpass" : "bandpass";
    filter.frequency.value = kind === "hush" ? 520 : 1400;
    filter.Q.value = kind === "hush" ? 0.5 : 0.35;
    const gain = context.createGain();
    gain.gain.setValueAtTime(0, context.currentTime);
    gain.gain.linearRampToValueAtTime(LEVEL, context.currentTime + FADE_SECONDS);
    source.connect(filter).connect(gain).connect(context.destination);
    source.start();
    this.playing = { kind, source, gain };
  }

  stop(): void {
    const { playing, context } = this;
    this.playing = null;
    if (!playing || !context) return;
    const end = context.currentTime + 0.4;
    playing.gain.gain.cancelScheduledValues(context.currentTime);
    playing.gain.gain.setValueAtTime(playing.gain.gain.value, context.currentTime);
    playing.gain.gain.linearRampToValueAtTime(0, end);
    playing.source.stop(end);
    // An idle context still holds the audio device; the next sound resumes it.
    playing.source.onended = () => {
      if (this.playing === null) void context.suspend();
    };
  }
}

export const studioAmbience = new AmbiencePlayer();
