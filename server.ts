import 'dotenv/config';
import path from 'node:path';
import { GoogleGenAI } from '@google/genai';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import {
  getCurrentFeedsSnapshot,
  getNotifications,
  redactSecrets,
  refreshLiveFeeds,
  startFeedScheduler,
  subscribeNotifications,
  subscribeSnapshotUpdates,
  testAllConnections,
} from './server/marketData.ts';
import {
  checkLiveQuotesConnection,
  getLiveUsdcadRate,
  getSignalsBoardSnapshot,
  refreshPrioritySignals,
  startSignalScanner,
  subscribeSignalsUpdates,
} from './server/signalScanner.ts';
import {
  evaluateSymbolOnDemand,
  getProBoardSnapshot,
  startProLifecycle,
  subscribeProUpdates,
} from './server/proLifecycle.ts';
import {
  buildTradingViewWidgetSymbol,
  MARKET_CATALOG,
  MARKET_CATEGORIES,
  TRADINGVIEW_MARKETS_URL,
} from './shared/marketCatalog.ts';
import type {
  HeadlineExplanationResponse,
  HeadlineItem,
} from './shared/types.ts';

const PORT = Number(process.env.PORT || 3000);

// Server-side Gemini client (API key stays strictly on the server)
const geminiAi = process.env.GEMINI_API_KEY
  ? new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    })
  : null;

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '512kb' }));

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.get('/api/health', (_req, res) => {
    const snap = getCurrentFeedsSnapshot();
    res.json({
      ok: true,
      service: 'atlas-signal-server',
      mode: 'signal-only',
      dataSource: 'TRADINGVIEW_WIDGETS',
      feeds: 'BIQUOTE + FINNHUB',
      calendarHealthy: snap.calendarHealthy,
      headlinesHealthy: snap.headlinesHealthy,
      scheduler: snap.scheduler,
    });
  });

  // Live Biquote economic calendar + Finnhub forex/gold news snapshot (charts & signals come from TradingView widgets)
  app.get('/api/feeds/snapshot', async (req, res) => {
    try {
      if (req.query.refresh === '1') {
        await refreshLiveFeeds();
      }
      const snap = getCurrentFeedsSnapshot();
      const cad = getLiveUsdcadRate();
      res.json({
        ...snap,
        usdcadRate: cad.rate,
        usdcadUpdatedIso: cad.updatedIso,
      });
    } catch (err) {
      const message = redactSecrets(
        err instanceof Error ? err.message : 'Unable to load news and calendar feeds.',
        [process.env.FINNHUB_KEY, process.env.GEMINI_API_KEY],
      );
      res.status(500).json({ error: message });
    }
  });

  // Live deterministic 15M closed-candle BUY/SELL/HOLD/NO TRADE signals across all 41 markets
  app.get('/api/signals/all', (_req, res) => {
    res.json(getSignalsBoardSnapshot());
  });

  app.post('/api/signals/refresh', async (_req, res) => {
    try {
      await refreshPrioritySignals();
      res.json(getSignalsBoardSnapshot());
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to refresh priority signals.',
      });
    }
  });

  // ATLAS PRO: Multi-timeframe M5/M15/M30/H1, 8-gate checklist, 3-stage lifecycle & immutable audit ledger
  app.get('/api/pro/state', (_req, res) => {
    res.json(getProBoardSnapshot());
  });

  app.post('/api/pro/evaluate', async (req, res) => {
    const rawSymbol = (req.body as { symbol?: unknown })?.symbol;
    if (typeof rawSymbol !== 'string' || rawSymbol.trim().length < 2 || rawSymbol.trim().length > 24) {
      res.status(400).json({ error: 'Provide a valid market symbol (e.g. EUR/USD, BTC/USD, SPY, or EURUSD_otc).' });
      return;
    }
    const sanitized = rawSymbol.trim().replace(/[^A-Za-z0-9/._\- ]/g, '');
    if (!sanitized) {
      res.status(400).json({ error: 'Invalid characters in market symbol.' });
      return;
    }
    try {
      const record = await evaluateSymbolOnDemand(sanitized);
      res.json({ record, state: getProBoardSnapshot() });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to evaluate symbol.',
      });
    }
  });

  // Push-only SSE stream notifying open clients of feed refreshes and high-impact news alerts
  const handleSseStream: express.RequestHandler = (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    let closed = false;
    const sendUpdate = () => {
      if (closed) return;
      try {
        const snap = getCurrentFeedsSnapshot();
        res.write(
          `event: schedule_update\ndata: ${JSON.stringify({
            nowIso: snap.nowIso,
            calendarHealthy: snap.calendarHealthy,
            headlinesHealthy: snap.headlinesHealthy,
            eurUsdNewsBlocked: snap.eurUsdNewsBlocked,
            goldNewsBlocked: snap.goldNewsBlocked,
          })}\n\n`,
        );
      } catch {
        // Ignore transient write errors
      }
    };

    sendUpdate();
    const unsubscribe = subscribeSnapshotUpdates(() => sendUpdate());
    const unsubscribeAlerts = subscribeNotifications((alert) => {
      if (closed) return;
      try {
        res.write(`event: notification\ndata: ${JSON.stringify(alert)}\n\n`);
      } catch {
        // Ignore transient write errors
      }
    });
    const unsubscribeSignals = subscribeSignalsUpdates(() => {
      if (closed) return;
      try {
        res.write(`event: signals_update\ndata: ${JSON.stringify({ nowIso: new Date().toISOString() })}\n\n`);
      } catch {
        // Ignore transient write errors
      }
    });
    const unsubscribePro = subscribeProUpdates(() => {
      if (closed) return;
      try {
        res.write(`event: pro_update\ndata: ${JSON.stringify({ nowIso: new Date().toISOString() })}\n\n`);
      } catch {
        // Ignore transient write errors
      }
    });
    const keepAliveTimer = setInterval(() => {
      if (!closed) {
        try {
          res.write(': keep-alive\n\n');
        } catch {
          // Ignore transient write errors on disconnect
        }
      }
    }, 20_000);

    req.on('close', () => {
      closed = true;
      unsubscribe();
      unsubscribeAlerts();
      unsubscribeSignals();
      unsubscribePro();
      clearInterval(keepAliveTimer);
      res.end();
    });
  };

  app.get('/api/feeds/stream', handleSseStream);
  app.get('/api/market/stream', handleSseStream);

  // Recent server alerts (Biquote high-impact news reminders)
  app.get('/api/notifications', (_req, res) => {
    res.json({ notifications: getNotifications() });
  });

  // Full TradingView-organized market catalog (41 markets, no API credits required)
  app.get('/api/markets/catalog', (_req, res) => {
    res.json({
      sourceUrl: TRADINGVIEW_MARKETS_URL,
      categories: MARKET_CATEGORIES,
      markets: MARKET_CATALOG.map((m) => ({
        ...m,
        tvWidgetSymbol: buildTradingViewWidgetSymbol(m.symbol),
      })),
    });
  });

  // Real diagnostic endpoint testing Biquote, Finnhub, MarketWatch, Live 15M Candles, and Gemini connectivity
  app.post('/api/connections/test', async (_req, res) => {
    try {
      const [report, liveQuotes] = await Promise.all([
        testAllConnections(),
        checkLiveQuotesConnection(),
      ]);
      report.results.push({
        source: 'livequotes',
        label: 'Live 15M Candles (Signal Scanner)',
        ok: liveQuotes.ok,
        configured: true,
        httpStatus: liveQuotes.httpStatus,
        latencyMs: liveQuotes.latencyMs,
        message: liveQuotes.message,
        checkedAtIso: report.checkedAtIso,
      });
      res.json(report);
    } catch (err) {
      const message = redactSecrets(
        err instanceof Error ? err.message : 'Connection test failed.',
        [process.env.FINNHUB_KEY, process.env.GEMINI_API_KEY],
      );
      res.status(500).json({ error: message });
    }
  });

  // Read-only Gemini headline explainer (never creates, modifies, or approves signals)
  app.post('/api/gemini/explain-headlines', async (req, res) => {
    if (!geminiAi) {
      res.status(503).json({
        error: 'Gemini API key is not configured in Settings > Secrets.',
      });
      return;
    }

    const rawHeadlines = (req.body as { headlines?: unknown })?.headlines;
    if (!Array.isArray(rawHeadlines) || rawHeadlines.length === 0 || rawHeadlines.length > 12) {
      res.status(400).json({ error: 'Provide between 1 and 12 headlines to explain.' });
      return;
    }

    const sanitizedHeadlines: HeadlineItem[] = rawHeadlines
      .filter((h): h is HeadlineItem => {
        if (!h || typeof h !== 'object') return false;
        const item = h as Record<string, unknown>;
        return (
          typeof item.id === 'string' &&
          typeof item.title === 'string' &&
          typeof item.summary === 'string' &&
          typeof item.source === 'string'
        );
      })
      .map((h) => ({
        id: h.id.slice(0, 80),
        time: typeof h.time === 'string' ? h.time.slice(0, 40) : '',
        source: h.source.slice(0, 80),
        title: h.title.slice(0, 240),
        summary: h.summary.slice(0, 500),
      }));

    if (sanitizedHeadlines.length === 0) {
      res.status(400).json({ error: 'No valid headline items provided.' });
      return;
    }

    const systemInstruction = [
      'You are a concise macroeconomic news explainer for a EUR/USD and gold trader.',
      'STRICT RULES:',
      '1. Only summarize and explain the exact headlines provided in the input.',
      '2. NEVER invent news events, prices, forecasts, interest rates, or dates not present in the input.',
      '3. NEVER create, suggest, modify, or approve BUY/SELL/WAIT trading signals, entries, stops, targets, or lot sizes.',
      '4. Use plain, neutral, objective English. Return valid JSON matching the schema.',
    ].join('\n');

    try {
      const interaction = await geminiAi.interactions.create({
        model: 'gemini-helium',
        system_instruction: systemInstruction,
        input: JSON.stringify({ headlines: sanitizedHeadlines }),
        store: false,
        generation_config: {
          thinking_level: 'low',
        },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              summary: {
                type: 'string',
                description: 'A 2-sentence neutral summary of the provided headlines only.',
              },
              explanations: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    headlineId: { type: 'string' },
                    plainExplanation: {
                      type: 'string',
                      description: '1 concise sentence explaining what the headline means without recommending trades.',
                    },
                    relevance: {
                      type: 'string',
                      enum: ['HIGH', 'MEDIUM', 'LOW'],
                    },
                  },
                  required: ['headlineId', 'plainExplanation', 'relevance'],
                },
              },
            },
            required: ['summary', 'explanations'],
          },
        },
      });

      const rawText = interaction.output_text?.trim();
      if (!rawText) {
        res.status(502).json({ error: 'Empty response from headline explainer model.' });
        return;
      }

      const parsed = JSON.parse(rawText) as {
        summary: string;
        explanations: Array<{
          headlineId: string;
          plainExplanation: string;
          relevance: 'HIGH' | 'MEDIUM' | 'LOW';
        }>;
      };

      const payload: HeadlineExplanationResponse = {
        summary: parsed.summary,
        explanations: parsed.explanations,
        disclaimer:
          'Summary generated strictly from the displayed MarketWatch and Finnhub headlines. Gemini never creates, changes, or approves trading signals.',
        model: 'gemini-helium',
        generatedAt: new Date().toISOString(),
      };

      res.json(payload);
    } catch (err) {
      const message = redactSecrets(
        err instanceof Error ? err.message : 'Failed to explain headlines.',
        [process.env.GEMINI_API_KEY],
      );
      console.error('Gemini explain error:', message);
      res.status(502).json({ error: `Headline explanation failed: ${message}` });
    }
  });

  app.use('/api', (req, res) => {
    res.status(404).json({
      error: `API route not found (${req.path}). Hard-refresh the page to load the latest version of ATLAS.`,
    });
  });

  startFeedScheduler();
  startSignalScanner();
  startProLifecycle();

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`ATLAS TradingView server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start ATLAS server:', err);
  process.exit(1);
});
