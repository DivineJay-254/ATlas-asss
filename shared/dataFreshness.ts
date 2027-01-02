export type FreshnessStatus = 'FRESH' | 'STALE' | 'UNAVAILABLE' | 'CLOCK_SKEW';
export interface FreshnessInput { lastCloseMs: number | null; nowMs: number; timeframeMinutes: number; maxAgeBars?: number; feedHealthy?: boolean; }
export function assessFreshness(input: FreshnessInput): { status: FreshnessStatus; ageMinutes: number | null; maxAgeMinutes: number; allowSignal: boolean; reason: string } {
  const maxAgeMinutes = input.timeframeMinutes * (input.maxAgeBars ?? 2) + 2;
  if (input.feedHealthy === false || input.lastCloseMs === null || !Number.isFinite(input.lastCloseMs)) {
    return { status:'UNAVAILABLE', ageMinutes:null, maxAgeMinutes, allowSignal:false, reason:'Price feed unavailable. Signals suppressed.' };
  }
  const ageMinutes = (input.nowMs - input.lastCloseMs) / 60000;
  if (ageMinutes < -2) return { status:'CLOCK_SKEW', ageMinutes, maxAgeMinutes, allowSignal:false, reason:'Candle time is in the future. Signals suppressed.' };
  if (ageMinutes > maxAgeMinutes) return { status:'STALE', ageMinutes, maxAgeMinutes, allowSignal:false, reason:`Last closed candle is ${Math.round(ageMinutes)} minutes old. Signals suppressed.` };
  return { status:'FRESH', ageMinutes, maxAgeMinutes, allowSignal:true, reason:'Closed candle data is fresh.' };
}
export function crossCheckPrices(primary: number | null, secondary: number | null, maxDiffPct = 0.15): { ok: boolean; diffPct: number | null; reason: string } {
  if (!primary || !secondary || primary <= 0 || secondary <= 0) return { ok:false, diffPct:null, reason:'Second price source missing. Treat signal as unverified.' };
  const diffPct = Math.abs(primary-secondary)/primary*100;
  return diffPct <= maxDiffPct
    ? { ok:true, diffPct, reason:'Price sources agree.' }
    : { ok:false, diffPct, reason:`Price sources disagree by ${diffPct.toFixed(3)} percent. Signals suppressed.` };
}
