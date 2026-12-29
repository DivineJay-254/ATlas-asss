import 'dotenv/config';
import path from 'node:path';
import { GoogleGenAI } from '@google/genai';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import {
  getCurrentGoldSnapshot,
  getCurrentMarketSnapshot,
  getSchedulerStatus,
  redactSecrets,
  runScheduledCycle,
  startMarketScheduler,
  subscribeSnapshotUpdates,
  testAllConnections,
  twelveDataLimiter,
} from './server/marketData.ts';
import {
  ATLAS_RULE_VERSION,
  DEFAULT_RISK_CONFIG,
  DEFAULT_RISK_USAGE,
  evaluateMarketSnapshot,
} from './shared/engine.ts';
import {
  DEFAULT_GOLD_CONFIG,
  evaluateGoldSnapshot,
} from './shared/goldEngine.ts';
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

function parseNullableNumber(
  raw: unknown,
  min: number,
  max: number,
): number | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const n = Number(trimmed);
  if (!Number.isFinite(n) || n < min || n > max) return null;
  return n;
}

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
    res.json({
      ok: true,
      service: 'atlas-signal-server',
      mode: 'signal-only',
      dataSource: 'TWELVE DATA',
      ruleVersion: ATLAS_RULE_VERSION,
      scheduler: getSchedulerStatus(),
      rateLimit: twelveDataLimiter.getStatus(),
    });
  });

  // Live-only snapshot built strictly from closed 5M Twelve Data candles + Biquote calendar + Finnhub news.
  // Broker parameters default to null until explicitly supplied by the user.
  app.get('/api/market/snapshot', async (req, res) => {
    const spreadPips = parseNullableNumber(req.query.spreadPips, 0, 20);
    const commissionPips = parseNullableNumber(req.query.commissionPips, 0, 20);
    const volumeMin = parseNullableNumber(req.query.volumeMin, 0.001, 100);
    const volumeStep = parseNullableNumber(req.query.volumeStep, 0.001, 10);
    const forceRefresh = req.query.refresh === '1';

    try {
      if (forceRefresh) {
        // Explicit manual refresh still obeys strict rate limiter inside marketData.ts
        await runScheduledCycle({
          includeBackfill: false,
          includeUsdcad: true,
          includeCalendar: true,
          includeHeadlines: true,
        });
      }

      const snapshot = getCurrentMarketSnapshot({
        spreadPips,
        commissionPips,
        volumeMin,
        volumeStep,
      });

      const evaluation = evaluateMarketSnapshot(
        snapshot,
        {
          ...DEFAULT_RISK_CONFIG,
          assumedSpreadPips: spreadPips,
          commissionPips,
          volumeMin,
          volumeStep,
        },
        DEFAULT_RISK_USAGE,
      );

      res.json({ snapshot, evaluation });
    } catch (err) {
      const message = redactSecrets(
        err instanceof Error ? err.message : 'Unable to load market data.',
        [
          process.env.TWELVEDATA_KEY,
          process.env.FINNHUB_KEY,
          process.env.GEMINI_API_KEY,
        ],
      );
      res.status(500).json({ error: message });
    }
  });

  // Separate XAU/USD (gold) signal snapshot built strictly from closed 5M Twelve Data candles.
  // Accepts editable ATR multipliers and nullable broker specs (WAIT until all 5 are supplied).
  app.get('/api/market/gold/snapshot', async (req, res) => {
    const forceRefresh = req.query.refresh === '1';
    const contractSize = parseNullableNumber(req.query.contractSize, 0.01, 10000);
    const volumeMin = parseNullableNumber(req.query.volumeMin, 0.001, 100);
    const volumeStep = parseNullableNumber(req.query.volumeStep, 0.001, 10);
    const spreadUsd = parseNullableNumber(req.query.spreadUsd, 0, 100);
    const commissionUsdPerLot = parseNullableNumber(req.query.commissionUsdPerLot, 0, 500);
    const sweepAtrMult = parseNullableNumber(req.query.sweepAtrMult, 0.01, 5) ?? DEFAULT_GOLD_CONFIG.sweepAtrMult;
    const fvgAtrMult = parseNullableNumber(req.query.fvgAtrMult, 0.01, 5) ?? DEFAULT_GOLD_CONFIG.fvgAtrMult;
    const stopAtrMult = parseNullableNumber(req.query.stopAtrMult, 0.01, 5) ?? DEFAULT_GOLD_CONFIG.stopAtrMult;
    const entryToleranceAtrMult =
      parseNullableNumber(req.query.entryToleranceAtrMult, 0.01, 5) ?? DEFAULT_GOLD_CONFIG.entryToleranceAtrMult;
    const paperTestOnly = req.query.paperTestOnly !== '0';

    try {
      if (forceRefresh) {
        await runScheduledCycle({
          includeBackfill: false,
          includeUsdcad: true,
          includeCalendar: true,
          includeHeadlines: true,
        });
      }

      const snapshot = getCurrentGoldSnapshot();
      const evaluation = evaluateGoldSnapshot(
        snapshot,
        {
          ...DEFAULT_GOLD_CONFIG,
          contractSize,
          volumeMin,
          volumeStep,
          spreadUsd,
          commissionUsdPerLot,
          sweepAtrMult,
          fvgAtrMult,
          stopAtrMult,
          entryToleranceAtrMult,
          paperTestOnly,
        },
        DEFAULT_RISK_USAGE,
      );

      res.json({ snapshot, evaluation });
    } catch (err) {
      const message = redactSecrets(
        err instanceof Error ? err.message : 'Unable to load XAU/USD market data.',
        [
          process.env.TWELVEDATA_KEY,
          process.env.FINNHUB_KEY,
          process.env.GEMINI_API_KEY,
        ],
      );
      res.status(500).json({ error: message });
    }
  });

  // Push-only SSE stream notifying open clients when the server scheduler completes a cycle
  // (never polls upstream providers per client, keeping Twelve Data strictly within limits).
  app.get('/api/market/stream', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    let closed = false;
    const sendUpdate = () => {
      if (closed) return;
      try {
        const snap = getCurrentMarketSnapshot();
        res.write(
          `event: schedule_update\ndata: ${JSON.stringify({
            lastRunIso: snap.scheduler.lastRunIso,
            nextRunIso: snap.scheduler.nextRunIso,
            lastUpdatedIso: snap.lastUpdatedIso,
            feedHealthy: snap.feedHealthy,
            calendarHealthy: snap.calendarHealthy,
            rateLimit: snap.rateLimit,
          })}\n\n`,
        );
      } catch {
        // Ignore transient write errors
      }
    };

    sendUpdate();
    const unsubscribe = subscribeSnapshotUpdates(() => sendUpdate());
    const keepAliveTimer = setInterval(() => {
      if (!closed) {
        res.write(': keep-alive\n\n');
      }
    }, 20_000);

    req.on('close', () => {
      closed = true;
      unsubscribe();
      clearInterval(keepAliveTimer);
      res.end();
    });
  });

  // Real diagnostic endpoint testing Twelve Data, Biquote, Finnhub, and Gemini connectivity
  app.post('/api/connections/test', async (_req, res) => {
    try {
      const report = await testAllConnections();
      res.json(report);
    } catch (err) {
      const message = redactSecrets(
        err instanceof Error ? err.message : 'Connection test failed.',
        [
          process.env.TWELVEDATA_KEY,
          process.env.FINNHUB_KEY,
          process.env.GEMINI_API_KEY,
        ],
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
      'You are a concise macroeconomic news explainer for a EUR/USD trader.',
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
                      description: '1 concise sentence explaining what the headline means for EUR/USD context without recommending trades.',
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
          'Summary generated strictly from the displayed Finnhub headlines. Gemini never creates, changes, or approves trading signals.',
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

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API route not found.' });
  });

  // Start background scheduled market analysis (runs even when phone is closed on an always-on host)
  startMarketScheduler();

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
    console.log(`ATLAS signal server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start ATLAS server:', err);
  process.exit(1);
});
