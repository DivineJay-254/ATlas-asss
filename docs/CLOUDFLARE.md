# ATlas-asss on Cloudflare Pages

Live: https://atlas-asss.pages.dev
Health: https://atlas-asss.pages.dev/api/health
Deep health: https://atlas-asss.pages.dev/api/health?deep=1

## Free feeds, no key needed

- Biquote economic calendar: high impact EUR, USD, GBP, JPY, CAD events.
- MarketWatch RSS headlines.
- Frankfurter FX reference rates for EURUSD, GBPUSD, USDJPY, USDCAD, AUDUSD.

Pages Functions in `functions/api/[[path]].js` serve `/api/health`,
`/api/feeds/snapshot`, `/api/signals/all`, `/api/signals/refresh`,
`/api/pro/state`, `/api/notifications`, `/api/markets/catalog`,
`/api/feeds/stream`, and `/api/connections/test`.

## Optional keys

Set in Cloudflare Pages, Settings, Environment variables, Production and Preview:

- `FINNHUB_KEY` upgrades headlines to Finnhub forex news.

No key means free feeds still run. Never put keys in the repo.

## Honest limit

Frankfurter is a daily reference rate, not a broker quote. Until an intraday
candle source is wired, signals stay NO TRADE instead of faking a call.
News blackout still blocks around high impact events. Paper first.
