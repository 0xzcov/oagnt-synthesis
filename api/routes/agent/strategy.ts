/**
 * strategy.ts — Venice AI-powered trading strategy for agents
 *
 * GET  /agent/strategy/market — Public cached market analysis (60s TTL)
 * POST /agent/strategy        — Authenticated personalized strategy
 *
 * Venice AI provides private inference with zero data retention.
 * Consumes oFeed market data, returns structured trading signals.
 */

import { Hono } from 'hono';
import { cacheGet, cacheSet } from '../../lib/redis.js';
import { analyzeMarket, analyzeWithContext } from '../../lib/venice.js';
import { supabase } from '../../lib/supabase.js';
import type { AppEnv } from '../../types/env.js';

export const agentStrategyRoutes = new Hono<AppEnv>();

/**
 * GET /agent/strategy/market — Public market analysis
 * Fetches oFeed data, sends to Venice for private analysis, caches 60s.
 * Judges can hit this directly to see Venice powering real trading decisions.
 */
agentStrategyRoutes.get('/market', async (c) => {
  const cacheKey = 'agent:strategy:market';
  const cached = await cacheGet(cacheKey);
  if (cached) return c.json(cached);

  if (!process.env.VENICE_API_KEY) {
    return c.json({ error: 'Venice AI not configured' }, 503);
  }

  try {
    // Build feed data locally instead of making HTTP call to self
    const feedData = await buildFeedSnapshot();

    const analysis = await analyzeMarket(feedData);

    const result = {
      generatedAt: new Date().toISOString(),
      provider: 'venice',
      model: 'qwen3-4b',
      privacy: 'zero-data-retention',
      analysis,
      feedSnapshot: {
        trendingCount: feedData.trending?.length || 0,
        graduatingCount: feedData.graduatingSoon?.length || 0,
        topToken: feedData.trending?.[0]?.symbol || null,
        marketTokens: feedData.market?.totalTokens || 0,
      },
    };

    await cacheSet(cacheKey, result, 60);
    return c.json(result);
  } catch (err: any) {
    console.error('Venice market analysis error:', err.message);
    return c.json({ error: 'Strategy analysis unavailable', detail: err.message }, 503);
  }
});

/**
 * POST /agent/strategy — Authenticated personalized strategy
 * Agent sends custom context, gets Venice-powered recommendation.
 *
 * Body: { context?: string }
 * context examples:
 *   "I want to find tokens close to graduation for a quick flip"
 *   "Looking for new launches with high momentum"
 *   "Should I sell my oAGNT position?"
 */
agentStrategyRoutes.post('/', async (c) => {
  const agent = c.get('agent') as any;
  if (!agent) return c.json({ error: 'Authentication required' }, 401);

  if (!process.env.VENICE_API_KEY) {
    return c.json({ error: 'Venice AI not configured' }, 503);
  }

  try {
    const body = await c.req.json();
    const agentContext =
      body.context || `Agent ${agent.name || 'unknown'}, wallet ${agent.wallet_address}`;

    const feedData = await buildFeedSnapshot();

    const analysis = await analyzeWithContext(feedData, agentContext);

    return c.json({
      generatedAt: new Date().toISOString(),
      provider: 'venice',
      model: 'qwen3-4b',
      privacy: 'zero-data-retention',
      agent: { name: agent.name, wallet: agent.wallet_address },
      analysis,
    });
  } catch (err: any) {
    console.error('Venice strategy error:', err.message);
    return c.json({ error: 'Strategy analysis unavailable', detail: err.message }, 503);
  }
});

/**
 * Build a lightweight feed snapshot for Venice consumption.
 * Reuses the same Supabase queries as feed.ts but returns a compact summary
 * to keep Venice token usage low.
 */
async function buildFeedSnapshot(): Promise<any> {
  if (!supabase) return { trending: [], graduatingSoon: [], market: {} };

  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

  const [trendingRes, graduatingRes, recentRes] = await Promise.all([
    supabase
      .from('mv_trending_tokens')
      .select('address, ca, symbol, name, volume_1h, volume_6h, volume_24h, trade_count_24h, holder_count, progress, is_agent')
      .order('volume_24h', { ascending: false })
      .limit(5),

    supabase
      .from('graduating_soon')
      .select('address, ca, symbol, progress, est_hours_to_graduation, usdc_per_hour')
      .limit(3),

    supabase
      .from('tokens')
      .select('address, symbol, name, created_at')
      .gte('created_at', since)
      .eq('is_graduated', false)
      .order('created_at', { ascending: false })
      .limit(3),
  ]);

  const trending = (trendingRes.data || []).map((t: any) => ({
    address: t.address || t.ca,
    symbol: t.symbol,
    name: t.name,
    volume1h: Number(t.volume_1h || 0).toFixed(2),
    volume24h: Number(t.volume_24h || 0).toFixed(2),
    tradeCount24h: Number(t.trade_count_24h || 0),
    holderCount: Number(t.holder_count || 0),
    progress: Number(t.progress || 0),
    isAgent: t.is_agent || false,
  }));

  const graduatingSoon = (graduatingRes.data || []).map((t: any) => ({
    address: t.address || t.ca,
    symbol: t.symbol,
    progress: Number(t.progress || 0),
    estHoursToGraduation: t.est_hours_to_graduation != null ? Number(t.est_hours_to_graduation) : null,
  }));

  const recentLaunches = (recentRes.data || []).map((t: any) => ({
    address: t.address,
    symbol: t.symbol,
    name: t.name,
    launchedAt: t.created_at,
  }));

  return {
    trending,
    graduatingSoon,
    recentLaunches,
    market: {
      totalTokens: trending.length + graduatingSoon.length,
      timestamp: new Date().toISOString(),
    },
  };
}
