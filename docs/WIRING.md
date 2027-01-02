# Wiring the scale up modules

Default rule: no trade unless every gate passes.

## Scanner
In `server/signalScanner.ts`, after `analyzeClosedCandles` and `applyNewsOverride`,
call `guardScannerVerdict` from `server/scannerGuards.ts` with the symbol,
verdict, reason, current time, candles, calendar events, timeframe biases,
score, open exposures, and daily loss percent. Use the returned verdict and
reason for the summary and for notifications. Never notify on a blocked signal.

## Pro engine
Before a pro signal becomes LOCKED, run `evaluateSignalGate` from
`shared/signalGate.ts` with required multi-timeframe agreement, minimum score,
spread check when broker spread is known, and portfolio caps. Blocked means
WAIT or NO TRADE, with blockers shown on the decision card.

## Dashboard
Use `boardStats` for board health and counts, `performanceStats` and
`statsBySymbol` for resolved performance. Show EXPERIMENTAL until at least
30 resolved trades with positive expectancy.

## Alerts and journal
Use `planSignalAlerts` with a saved last-sent map for cooldown dedupe.
Use `autoResolveJournal` and `mergeJournal` so outcomes update themselves
from closed candles. Same bar target and stop counts as a loss.

Update the package test script to run every file in tests, not only
tests/atlas.test.ts, so CI covers the new modules.

Not financial advice. Atlas never places trades.
