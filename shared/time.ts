export const HALIFAX_TZ = 'America/Halifax';
export const NEW_YORK_TZ = 'America/New_York';

interface DateParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

export function getZonedParts(date: Date, timeZone: string): DateParts {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });

  const parts = formatter.formatToParts(date);
  const map: Record<string, number> = {};
  for (const part of parts) {
    if (part.type !== 'literal') {
      map[part.type] = Number(part.value);
    }
  }
  const hour = map.hour === 24 ? 0 : map.hour;
  return {
    year: map.year,
    month: map.month,
    day: map.day,
    hour,
    minute: map.minute,
    second: map.second,
  };
}

/**
 * Returns the FX trading day key (YYYY-MM-DD) using New York 5:00 PM rollover.
 * Times at or after 17:00 America/New_York belong to the next FX trading date.
 */
export function getNyFxTradingDayKey(timestampMs: number): string {
  const parts = getZonedParts(new Date(timestampMs), NEW_YORK_TZ);
  const dateUtc = new Date(Date.UTC(parts.year, parts.month - 1, parts.day));
  if (parts.hour >= 17) {
    dateUtc.setUTCDate(dateUtc.getUTCDate() + 1);
  }
  const y = dateUtc.getUTCFullYear();
  const m = String(dateUtc.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dateUtc.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Checks whether a timestamp falls inside the Asian session:
 * 7:00 PM (19:00) to 2:00 AM (02:00) America/New_York.
 */
export function isAsianSessionNy(timestampMs: number): boolean {
  const parts = getZonedParts(new Date(timestampMs), NEW_YORK_TZ);
  return parts.hour >= 19 || parts.hour < 2;
}

export function formatHalifaxDateTime(isoOrMs: string | number | null): string {
  if (isoOrMs === null) return 'Unavailable';
  const date = typeof isoOrMs === 'number' ? new Date(isoOrMs) : new Date(isoOrMs);
  if (Number.isNaN(date.getTime())) return 'Unavailable';

  return new Intl.DateTimeFormat('en-CA', {
    timeZone: HALIFAX_TZ,
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
    timeZoneName: 'short',
  }).format(date);
}

export function formatHalifaxTime(isoOrMs: string | number): string {
  const date = typeof isoOrMs === 'number' ? new Date(isoOrMs) : new Date(isoOrMs);
  if (Number.isNaN(date.getTime())) return '--:--';

  return new Intl.DateTimeFormat('en-CA', {
    timeZone: HALIFAX_TZ,
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(date);
}

export function formatHalifaxShortDate(isoOrMs: string | number): string {
  const date = typeof isoOrMs === 'number' ? new Date(isoOrMs) : new Date(isoOrMs);
  if (Number.isNaN(date.getTime())) return '--';

  return new Intl.DateTimeFormat('en-CA', {
    timeZone: HALIFAX_TZ,
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  }).format(date);
}

export function formatPrice(price: number | null | undefined, digits = 5): string {
  if (price === null || price === undefined || Number.isNaN(price)) return '—';
  return price.toFixed(digits);
}

export function formatPips(pips: number | null | undefined): string {
  if (pips === null || pips === undefined || Number.isNaN(pips)) return '—';
  return `${pips.toFixed(1)} pips`;
}

/**
 * Formats a live ticking clock string in America/Halifax with seconds.
 * Example: "Tue, Dec 29 · 3:05:12 PM AST"
 */
export function formatHalifaxLiveClock(date: Date): {
  dateLabel: string;
  timeLabel: string;
  tzLabel: string;
} {
  const dateLabel = new Intl.DateTimeFormat('en-CA', {
    timeZone: HALIFAX_TZ,
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  }).format(date);

  const timeParts = new Intl.DateTimeFormat('en-CA', {
    timeZone: HALIFAX_TZ,
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
    timeZoneName: 'short',
  }).formatToParts(date);

  const tzLabel = timeParts.find((p) => p.type === 'timeZoneName')?.value ?? 'AST';
  const timeLabel = timeParts
    .filter((p) => p.type !== 'timeZoneName')
    .map((p) => p.value)
    .join('')
    .trim();

  return { dateLabel, timeLabel, tzLabel };
}

/**
 * Determines the current FX market session using America/New_York time.
 */
export function getActiveFxSessionNy(date: Date): string {
  const parts = getZonedParts(date, NEW_YORK_TZ);
  const weekday = new Intl.DateTimeFormat('en-US', {
    timeZone: NEW_YORK_TZ,
    weekday: 'short',
  }).format(date);

  // FX weekend closure: Fri 17:00 NY to Sun 17:00 NY
  if (
    weekday === 'Sat' ||
    (weekday === 'Fri' && parts.hour >= 17) ||
    (weekday === 'Sun' && parts.hour < 17)
  ) {
    return 'Market Closed';
  }
  if (parts.hour >= 19 || parts.hour < 2) return 'Asian Session';
  if (parts.hour >= 3 && parts.hour < 8) return 'London Session';
  if (parts.hour >= 8 && parts.hour < 12) return 'London / NY Overlap';
  if (parts.hour >= 12 && parts.hour < 17) return 'New York Session';
  return 'Session Transition';
}

