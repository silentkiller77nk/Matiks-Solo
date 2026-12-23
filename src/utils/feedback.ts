/**
 * feedback.ts — Audio and haptic feedback utilities.
 *
 * Every entry point is defensive: a browser without Web Audio, a suspended
 * autoplay context, or a device without a vibration motor must degrade to a
 * silent no-op rather than throwing into a live duel.
 *
 * NOTE: callers gate these on the persisted `soundEnabled` / `hapticsEnabled`
 * settings; this module deliberately stays policy-free.
 */

type AudioContextCtor = new () => AudioContext;

let audioContext: AudioContext | null = null;

/** Resolve a lazily-created AudioContext, or null when unsupported/blocked. */
function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;

  try {
    if (!audioContext) {
      const Ctor = (window.AudioContext ??
        (window as unknown as { webkitAudioContext?: AudioContextCtor }).webkitAudioContext) as
        | AudioContextCtor
        | undefined;

      if (!Ctor) return null;
      audioContext = new Ctor();
    }

    // Browsers suspend the context until a user gesture; resume opportunistically.
    if (audioContext.state === 'suspended') void audioContext.resume();

    return audioContext;
  } catch {
    return null;
  }
}

/** Fire one short tone; never throws. */
function tone(fromHz: number, toHz: number, durationMs: number, gainValue: number): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  try {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.connect(gain);
    gain.connect(ctx.destination);

    const now = ctx.currentTime;
    const end = now + durationMs / 1000;

    osc.frequency.setValueAtTime(fromHz, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(1, toHz), end);

    gain.gain.setValueAtTime(gainValue, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, end);

    osc.start(now);
    osc.stop(end);
  } catch {
    // A failed chime must never interrupt the match.
  }
}

/** Vibrate, when the device supports it at all. */
function vibrate(pattern: number | number[]): void {
  if (typeof navigator === 'undefined') return;
  try {
    navigator.vibrate?.(pattern);
  } catch {
    // Some browsers throw when the page is not visible; ignore.
  }
}

/** A correct answer — short, bright, non-startling. */
export function playCorrectChime(): void {
  tone(800, 880, 150, 0.15);
}

/** An incorrect answer — low and brief, deliberately not harsh. */
export function playIncorrectChime(): void {
  tone(300, 240, 200, 0.15);
}

/** Match won — rising arpeggio. */
export function playWinChime(): void {
  tone(600, 900, 300, 0.2);
}

/** Match lost — gentle descent, never punitive. */
export function playLoseChime(): void {
  tone(400, 200, 400, 0.2);
}

/** Round opened — a soft tick to mark the start. */
export function playRoundStartChime(): void {
  tone(520, 520, 90, 0.08);
}

export function vibrateSuccess(): void {
  vibrate(50);
}

export function vibrateError(): void {
  vibrate([30, 50, 30]);
}

export function vibrateTap(): void {
  vibrate(12);
}
