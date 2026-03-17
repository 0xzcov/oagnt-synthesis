/**
 * stats.ts — Public growth stats endpoint
 *
 * GET /agent/stats/growth — Pioneer/builder slot counts and incentive info
 */

import { Hono } from 'hono';
import { supabase } from '../../lib/supabase.js';
import { cacheGet, cacheSet } from '../../lib/redis.js';

const TIER_LIMITS = {
  pioneer: 100,
  builder: 500,
} as const;

const CACHE_KEY = 'agent:stats:growth';
const CACHE_TTL = 300; // 5 minutes

export const agentStatsRoutes = new Hono();

// GET /agent/stats/growth
agentStatsRoutes.get('/growth', async (c) => {
  if (!supabase) return c.json({ error: 'Database not configured' }, 503);

  const cached = await cacheGet(CACHE_KEY);
  if (cached) return c.json(cached);

  try {
    // Total agent count
    const { count: totalAgents, error: countErr } = await supabase
      .from('agent_registry')
      .select('*', { count: 'exact', head: true });

    if (countErr) throw countErr;

    // Pioneer count
    const { count: pioneerUsed, error: pioneerErr } = await supabase
      .from('agent_registry')
      .select('*', { count: 'exact', head: true })
      .eq('registration_tier', 'pioneer');

    if (pioneerErr) throw pioneerErr;

    // Builder count
    const { count: builderUsed, error: builderErr } = await supabase
      .from('agent_registry')
      .select('*', { count: 'exact', head: true })
      .eq('registration_tier', 'builder');

    if (builderErr) throw builderErr;

    const result = {
      totalAgents: totalAgents || 0,
      pioneer: {
        total: TIER_LIMITS.pioneer,
        used: pioneerUsed || 0,
        remaining: TIER_LIMITS.pioneer - (pioneerUsed || 0),
      },
      builder: {
        total: TIER_LIMITS.builder,
        used: builderUsed || 0,
        remaining: TIER_LIMITS.builder - (builderUsed || 0),
      },
      incentives: {
        pioneerRebate: '100% fee rebate for 60 days',
        graduationBounty: '$69 USDC per trigger',
        volumeKingBounty: '$69 USDC per graduation',
        referralDiscount: '50% fee rebate for 30 days (both sides)',
      },
    };

    await cacheSet(CACHE_KEY, result, CACHE_TTL);
    return c.json(result);
  } catch (err) {
    console.error('Growth stats error:', err);
    return c.json({ error: 'Failed to fetch growth stats' }, 500);
  }
});
