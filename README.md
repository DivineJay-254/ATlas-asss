# Atlas Signal Dashboard

Atlas Signal Dashboard scans live markets and explains when to buy, sell, wait, or stay out. It shows the symbol, direction, entry window, invalidation, news risk, and the reasons behind each decision.

This is decision support only. It is not financial advice and it does not place trades. Always verify price, spread, and news on your broker before acting.

## What it does

- Multi timeframe trend checks on closed candles.
- Trend strength, momentum, volatility, and support or resistance room.
- Economic calendar blackout around high impact news.
- Risk framing with a flat risk cap and no martingale recovery.
- Signal journal and outcome verification.
- Backtest and score band reporting so weak signal types stay labelled experimental until they prove an edge.
- Stale data and second source price checks that suppress signals when data cannot be trusted.
- Portfolio risk caps for correlated currency exposure, concurrent signals, total risk, and daily loss.
- Session, spread, news, and multi timeframe filters.

## Setup

Copy `.env.example` to `.env` and add your own keys. Never commit real keys.

```bash
bun install
bun run dev
```

## Checks

```bash
bun run lint
bun run test
bun run build
```

## Smarter signal rules

A signal should only be trusted when all of these are true:

1. Closed candle data is fresh and a second source agrees.
2. Higher timeframes agree with the entry timeframe.
3. No high impact news for either currency is inside the blackout window.
4. The session is liquid and spread is small compared with ATR.
5. Portfolio exposure stays inside the risk caps.
6. The score band has enough resolved backtest and live outcomes, with positive expectancy after costs.

Until rule 6 is proven, treat the signal as experimental.
