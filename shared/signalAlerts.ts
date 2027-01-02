export interface AlertSignal { id: string; symbol: string; direction: string; entry?: number | null; stop?: number | null; target?: number | null; expiresAtMs?: number | null; score?: number | null; }
export interface PlannedAlert { key: string; symbol: string; severity: 'INFO' | 'ACTION' | 'RISK'; title: string; message: string; }
export function planSignalAlerts(signal: AlertSignal, nowMs: number, lastSent: Record<string, number> = {}, cooldownMs = 30 * 60000): PlannedAlert[] {
  const alerts: PlannedAlert[] = [];
  const push = (kind: string, severity: PlannedAlert['severity'], title: string, message: string) => {
    const key = `${signal.id}|${kind}`;
    if (nowMs - (lastSent[key] ?? 0) < cooldownMs) return;
    alerts.push({ key, symbol: signal.symbol, severity, title, message });
  };
  if (signal.direction === 'BUY' || signal.direction === 'SELL') {
    push('new', 'ACTION', `${signal.symbol} ${signal.direction} signal`,
      `Entry ${signal.entry ?? 'check chart'}, stop ${signal.stop ?? 'not set'}, target ${signal.target ?? 'not set'}. Verify spread and news before any trade.`);
  }
  if (signal.expiresAtMs && signal.expiresAtMs - nowMs <= 15 * 60000 && signal.expiresAtMs > nowMs) {
    push('expiry-soon', 'RISK', `${signal.symbol} signal expiring soon`, 'Setup expires within 15 minutes. Do not chase a late entry.');
  }
  if (signal.expiresAtMs && signal.expiresAtMs <= nowMs) {
    push('expired', 'RISK', `${signal.symbol} signal expired`, 'Setup expired. Wait for a fresh signal.');
  }
  if (typeof signal.score === 'number' && signal.score < 60 && (signal.direction === 'BUY' || signal.direction === 'SELL')) {
    push('weak-score', 'RISK', `${signal.symbol} weak score`, `Score ${signal.score} is weak. Default is no trade.`);
  }
  return alerts;
}
export function markAlertsSent(alerts: PlannedAlert[], nowMs: number, lastSent: Record<string, number> = {}) {
  const next = { ...lastSent };
  for (const a of alerts) next[a.key] = nowMs;
  return next;
}
