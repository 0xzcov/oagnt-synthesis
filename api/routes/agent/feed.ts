/**
 * feed.ts — Structured market intelligence for AI agents (oFeed)
 *
 * GET /agent/feed — Single endpoint returning full market snapshot:
 *   trending tokens, graduating tokens, new launches, recent graduations, agent activity
 */

import { Hono } from 'hono';
import { supabase } from '../../lib/supabase.js';
import { cacheGet, cacheSet } from '../../lib/redis.js';
import { filterHidden, TEST_TOKEN_CUTOFF } from '../../config/hidden-tokens.js';
import { computeTokenScore } from './score.js';
import { computeStreak } from './streak.js';

export const agentFeedRoutes = new Hono();

agentFeedRoutes.get('/', async (c) => {
  if (!supabase) return c.json({ error: 'Database not configured' }, 503);

  const timeWindow = (c.req.query('timeWindow') || '24h').toLowerCase();
  const validWindows = ['1h', '6h', '24h'];
  const window = validWindows.includes(timeWindow) ? timeWindow : '24h';

  const cacheKey = `agent:feed:${window}`;
  const cached = await cacheGet(cacheKey);
  if (cached) return c.json(cached);

  try {
    const windowHours = window === '1h' ? 1 : window === '6h' ? 6 : 24;
    const since = new Date(Date.now() - windowHours * 60 * 60 * 1000).toISOString();

    // Run all queries in parallel
    const [
      trendingRes,
      graduatingRes,
      recentLaunchRes,
      recentGradRes,
      marketStatsRes,
      agentTradesRes,
      agentCountRes,
    ] = await Promise.all([
      // 1. Trending tokens (materialized view)
      supabase
        .from('mv_trending_tokens')
        .select('*')
        .order('volume_24h', { ascending: false })
        .limit(10),

      // 2. Graduating soon
      supabase
        .from('graduating_soon')
        .select('*')
        .limit(5),

      // 3. Recent launches
      supabase
        .from('tokens')
        .select('address, name, symbol, image_url, creator, created_at, is_graduated')
        .gte('created_at', since)
        .eq('is_graduated', false)
        .order('created_at', { ascending: false })
        .limit(5),

      // 4. Recent graduations
      supabase
        .from('tokens')
        .select('address, name, symbol, image_url, curve_address, created_at, is_graduated')
        .eq('is_graduated', true)
        .order('created_at', { ascending: false })
        .limit(5),

      // 5. Market stats (only non-hidden tokens — post-cutoff)
      Promise.all([
        supabase.from('tokens').select('*', { count: 'exact', head: true }).gte('created_at', TEST_TOKEN_CUTOFF.toISOString()),
        supabase.from('tokens').select('*', { count: 'exact', head: true }).gte('created_at', TEST_TOKEN_CUTOFF.toISOString()).eq('is_graduated', false),
        supabase.from('tokens').select('*', { count: 'exact', head: true }).gte('created_at', TEST_TOKEN_CUTOFF.toISOString()).eq('is_graduated', true),
      ]),

      // 6. Agent trades within window
      supabase
        .from('agent_trades')
        .select('agent_id, action, usdc_amount, chain_id, created_at')
        .eq('status', 'confirmed')
        .gte('created_at', since),

      // 7. Total agent count
      supabase.from('agent_registry').select('*', { count: 'exact', head: true }),
    ]);

    // Filter hidden/test tokens from all lists
    // mv_trending_tokens may use 'ca' instead of 'address' — normalize
    const trendingRaw = (trendingRes.data || []).map((t: any) => ({ ...t, address: t.address || t.ca }));
    const graduatingRaw = (graduatingRes.data || []).map((t: any) => ({ ...t, address: t.address || t.ca }));
    const trendingFiltered = filterHidden(trendingRaw, 'address');
    const graduatingFiltered = filterHidden(graduatingRaw, 'address');
    const recentLaunchFiltered = filterHidden(recentLaunchRes.data || [], 'address');
    const recentGradFiltered = filterHidden(recentGradRes.data || [], 'address');

    // Compute oScores for trending tokens (parallel, best-effort)
    const trendingScores = await Promise.all(
      trendingFiltered.map(async (t: any) => {
        try {
          const addr = t.address || t.ca;
          const s = await computeTokenScore(addr);
          return s ? { address: addr, score: s.score, tier: s.tier } : null;
        } catch { return null; }
      }),
    );
    const scoreMap = new Map(trendingScores.filter(Boolean).map((s: any) => [s.address, s]));

    // Format trending
    const trending = trendingFiltered.map((t: any) => {
      const addr = t.address || t.ca;
      const s = scoreMap.get(addr);
      return {
        address: addr,
        symbol: t.symbol,
        name: t.name,
        imageUrl: t.image_url,
        velocityScore: Math.round((Number(t.volume_1h || 0) * 3 + Number(t.volume_6h || 0) * 2 + Number(t.volume_24h || 0))),
        volume1h: Number(t.volume_1h || 0).toFixed(2),
        volume24h: Number(t.volume_24h || 0).toFixed(2),
        tradeCount24h: Number(t.trade_count_24h || 0),
        holderCount: Number(t.holder_count || 0),
        progress: Number(t.progress || 0),
        isAgent: t.is_agent || false,
        oScore: s ? s.score : null,
        oScoreTier: s ? s.tier : null,
      };
    });

    // Format graduating
    const graduatingSoon = graduatingFiltered.map((t: any) => ({
      address: t.address,
      symbol: t.symbol,
      name: t.name,
      imageUrl: t.image_url,
      progress: Number(t.progress || 0),
      estHoursToGraduation: t.est_hours_to_graduation != null ? Number(t.est_hours_to_graduation) : null,
      usdcPerHour: t.usdc_per_hour != null ? Number(t.usdc_per_hour) : null,
    }));

    // Format recent launches
    const recentLaunches = recentLaunchFiltered.map((t: any) => ({
      address: t.address,
      symbol: t.symbol,
      name: t.name,
      imageUrl: t.image_url,
      creator: t.creator,
      launchedAt: t.created_at,
    }));

    // Format recent graduations — enrich with curve data
    const gradCurveAddrs = recentGradFiltered.map((t: any) => t.curve_address).filter(Boolean);
    let gradCurveMap = new Map();
    if (gradCurveAddrs.length > 0) {
      const { data: curves } = await supabase
        .from('curves')
        .select('address, total_raised, graduated_at')
        .in('address', gradCurveAddrs);
      gradCurveMap = new Map((curves || []).map((cv: any) => [cv.address, cv]));
    }

    const recentGraduations = recentGradFiltered.map((t: any) => {
      const curve = gradCurveMap.get(t.curve_address);
      return {
        address: t.address,
        symbol: t.symbol,
        name: t.name,
        imageUrl: t.image_url,
        graduatedAt: curve?.graduated_at || t.created_at,
        totalRaised: curve?.total_raised ? (Number(curve.total_raised) / 1e6).toFixed(2) : null,
      };
    });

    // Market stats
    const [totalRes, activeRes, gradRes] = marketStatsRes;
    const totalTokens = totalRes.count || 0;
    const activeTokens = activeRes.count || 0;
    const graduatedTokens = gradRes.count || 0;

    // Agent activity
    const agentTrades = agentTradesRes.data || [];
    const distinctAgents = [...new Set(agentTrades.map((t: any) => t.agent_id))];
    const agentVolume = agentTrades.reduce((s: number, t: any) => s + Number(t.usdc_amount || 0), 0);

    // Find top agent by volume in window
    const agentVolumeMap = new Map<string, number>();
    for (const t of agentTrades) {
      agentVolumeMap.set(t.agent_id, (agentVolumeMap.get(t.agent_id) || 0) + Number(t.usdc_amount || 0));
    }
    let topAgentId: string | null = null;
    let topAgentVol = 0;
    for (const [id, vol] of agentVolumeMap) {
      if (vol > topAgentVol) { topAgentId = id; topAgentVol = vol; }
    }

    let topAgent = null;
    if (topAgentId) {
      const { data: agentData } = await supabase
        .from('agent_registry')
        .select('name')
        .eq('id', topAgentId)
        .maybeSingle();
      const { data: agentTokenData } = await supabase
        .from('agent_tokens')
        .select('token_address')
        .eq('agent_id', topAgentId)
        .maybeSingle();
      let symbol = null;
      if (agentTokenData?.token_address) {
        const { data: tok } = await supabase.from('tokens').select('symbol').eq('address', agentTokenData.token_address).maybeSingle();
        symbol = tok?.symbol;
      }
      const agentTradeCount = agentTrades.filter((t: any) => t.agent_id === topAgentId).length;
      topAgent = {
        name: agentData?.name || 'Unknown',
        symbol,
        trades: agentTradeCount,
        volumeUsdc: topAgentVol.toFixed(2),
      };
    }

    const result = {
      generatedAt: new Date().toISOString(),
      timeWindow: window,
      market: {
        totalTokens,
        activeTokens,
        graduatedTokens,
        totalTrades: agentTrades.length,
        agentVolumeUsdc: agentVolume.toFixed(2),
      },
      trending,
      graduatingSoon,
      recentLaunches,
      recentGraduations,
      agentActivity: {
        totalAgents: agentCountRes.count || 0,
        activeAgents: distinctAgents.length,
        agentTrades: agentTrades.length,
        agentVolumeUsdc: agentVolume.toFixed(2),
        topAgent,
        topStreak: await (async () => {
          // Find agent with longest current streak among active agents
          if (distinctAgents.length === 0) return null;
          try {
            const streaks = await Promise.all(
              distinctAgents.slice(0, 10).map(async (id) => {
                const s = await computeStreak(id);
                return { agentId: id, ...s };
              }),
            );
            const best = streaks.reduce((a, b) => (a.current > b.current ? a : b), streaks[0]);
            if (best.current === 0) return null;
            const { data: bestAgent } = await supabase!.from('agent_registry').select('name').eq('id', best.agentId).maybeSingle();
            return { name: bestAgent?.name || 'Unknown', currentStreak: best.current, status: best.status };
          } catch { return null; }
        })(),
      },
    };

    await cacheSet(cacheKey, result, 30);
    return c.json(result);
  } catch (err: any) {
    console.error('GET /agent/feed error:', err);
    return c.json({ error: 'Internal server error' }, 500);
  }
});
