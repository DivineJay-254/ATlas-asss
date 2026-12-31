import type { AppNotification } from '../../shared/types.ts';

const SOUND_ENABLED_KEY = 'atlas.sound.enabled.v1';

let audioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  if (!audioCtx) {
    try {
      audioCtx = new Ctx();
    } catch {
      return null;
    }
  }
  return audioCtx;
}

export function loadSoundEnabled(): boolean {
  try {
    const raw = localStorage.getItem(SOUND_ENABLED_KEY);
    if (raw === null) return true;
    return raw === '1' || raw === 'true';
  } catch {
    return true;
  }
}

export function saveSoundEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(SOUND_ENABLED_KEY, enabled ? '1' : '0');
  } catch {
    // ignore storage errors
  }
}

/**
 * Unlocks Web Audio on the user's first click/tap so live alerts can ring automatically.
 */
export function unlockDoorbellAudio(): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  if (ctx.state === 'suspended') {
    void ctx.resume().catch(() => {});
  }
}

function playBellTone(
  ctx: AudioContext,
  freq: number,
  startTime: number,
  duration: number,
  peakGain: number,
): void {
  // Fundamental warm bell tone
  const osc1 = ctx.createOscillator();
  const gain1 = ctx.createGain();
  osc1.type = 'sine';
  osc1.frequency.setValueAtTime(freq, startTime);

  gain1.gain.setValueAtTime(0.0001, startTime);
  gain1.gain.exponentialRampToValueAtTime(peakGain, startTime + 0.015);
  gain1.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

  osc1.connect(gain1);
  gain1.connect(ctx.destination);

  // Subtle brassy harmonic overtone (classic mechanical chime feel)
  const osc2 = ctx.createOscillator();
  const gain2 = ctx.createGain();
  osc2.type = 'triangle';
  osc2.frequency.setValueAtTime(freq * 2, startTime);

  gain2.gain.setValueAtTime(0.0001, startTime);
  gain2.gain.exponentialRampToValueAtTime(peakGain * 0.22, startTime + 0.012);
  gain2.gain.exponentialRampToValueAtTime(0.0001, startTime + duration * 0.45);

  osc2.connect(gain2);
  gain2.connect(ctx.destination);

  osc1.start(startTime);
  osc2.start(startTime);
  osc1.stop(startTime + duration + 0.05);
  osc2.stop(startTime + duration + 0.05);
}

/**
 * Plays a realistic warm "Ding-Dong" doorbell sound via Web Audio API (no external files needed).
 * - 'trade': Classic resonant E5 → C5 double chime for clean BUY/SELL setups
 * - 'news': Slightly brighter G5 → D5 chime for news & blackout warnings
 * - 'result': Soft single A5 bell chime for verified WIN/LOSS/DRAW updates
 */
export function playDoorbellChime(kind: 'trade' | 'news' | 'result' = 'trade'): boolean {
  const ctx = getAudioContext();
  if (!ctx) return false;

  try {
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
    const now = ctx.currentTime + 0.02;

    if (kind === 'trade') {
      // Classic "Ding-Dong" doorbell (E5 -> C5)
      playBellTone(ctx, 659.25, now, 0.95, 0.36);
      playBellTone(ctx, 523.25, now + 0.42, 1.35, 0.34);
    } else if (kind === 'news') {
      // Bright news doorbell (G5 -> D5)
      playBellTone(ctx, 783.99, now, 0.75, 0.28);
      playBellTone(ctx, 587.33, now + 0.34, 1.05, 0.24);
    } else {
      // Soft single bell chime for outcome verification
      playBellTone(ctx, 880, now, 0.65, 0.18);
    }
    return true;
  } catch {
    return false;
  }
}

export function getDoorbellKindForAlert(
  type: AppNotification['type'],
): 'trade' | 'news' | 'result' | null {
  if (type === 'BUY' || type === 'SELL') return 'trade';
  if (type === 'NEWS' || type === 'NO TRADE' || type === 'NO TRADE TODAY') return 'news';
  if (type === 'WIN' || type === 'LOSS' || type === 'DRAW') return 'result';
  return null;
}
