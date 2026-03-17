/**
 * promote.ts — Agent self-promotion stats
 *
 * GET /agent/self/stats — Returns formatted stats for composing social posts
 */

import { Hono } from 'hono';
import { supabase } from '../../lib/supabase.js';
import { cacheGet, cacheSet } from '../../lib/redis.js';
import type { AgentRecord } from '../../middleware/agentAuth.js';
import type { AppEnv } from '../../types/env.js';

export const agentPromoteRoutes = new Hono<AppEnv>();

agentPromoteRoutes.get('/self/stats', async (c) => {
  const agent = c.get('agent') as AgentRecord;

  if (!supabase) return c.json({ error: 'Database not configured' }, 503);

  const cacheKey = `agent:stats:${agent.id}`;
  const cached = await cacheGet(cacheKey);
  if (cached) return c.json(cached);

  try {
    // Get agent token
    const { data: agentToken } = await supabase
      .from('agent_tokens')
      .select('token_address, curve_address, holder_count, total_volume')
      .eq('agent_id', agent.id)
      .maybeSingle();

    if (!agentToken) {
      return c.json({
        error: 'No self-launched token found',
        hint: 'Use POST /agent/self-launch first',
      }, 404);
    }

    // Get token info
    const { data: token } = await supabase
      .from('tokens')
      .select('name, symbol, image_url')
      .eq('address', agentToken.token_address)
      .single();

    // Get curve state
    const { data: curve } = await supabase
      .from('curves')
      .select('current_price, market_cap, progress, total_raised, is_graduated')
      .eq('address', agentToken.curve_address)
      .single();

    // Get 24h volume
    const oneDayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const { data: recentTrades } = await supabase
      .from('trades')
      .select('usdc_amount')
      .or(`token_address.eq.${agentToken.token_address},curve_address.eq.${agentToken.curve_address}`)
      .gte('timestamp', oneDayAgo);

    const volume24h = (recentTrades || []).reduce(
      (sum: number, t: any) => sum + Math.abs(Number(t.usdc_amount || 0)),
      0
    );

    // Get trending rank (count tokens with higher 24h volume)
    // Simplified: check mv_trending_tokens
    let trendingRank: number | null = null;
    const { data: trending } = await supabase
      .from('mv_trending_tokens')
      .select('ca, volume_24h')
      .order('volume_24h', { ascending: false })
      .limit(100);

    if (trending) {
      const idx = trending.findIndex(
        (t: any) => (t.ca || '').toLowerCase() === agentToken.token_address.toLowerCase()
      );
      if (idx >= 0) trendingRank = idx + 1;
    }

    // Count active chains
    const chainsActive = 1; // Home chain always active

    const result = {
      symbol: token?.symbol,
      name: token?.name,
      imageUrl: token?.image_url,
      tokenAddress: agentToken.token_address,
      mcap: curve?.market_cap || '0',
      progress: curve ? Number(curve.progress) : 0,
      isGraduated: curve?.is_graduated || false,
      holders: agentToken.holder_count || 0,
      totalVolume: agentToken.total_volume || '0',
      volume24h: volume24h.toFixed(6),
      totalRaised: curve?.total_raised || '0',
      chainsActive,
      trendingRank,
      totalTrades: agent.total_trades || 0,
      totalLaunches: agent.total_launches || 0,
      memberSince: agent.created_at,
    };

    await cacheSet(cacheKey, result, 60);
    return c.json(result);
  } catch (err: any) {
    console.error('GET /agent/self/stats error:', err);
    return c.json({ error: 'Internal server error' }, 500);
  }
});
