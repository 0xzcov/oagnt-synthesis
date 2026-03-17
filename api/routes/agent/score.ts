/**
 * score.ts — oScore: Token Trust Rating System
 *
 * GET /agent/tokens/:address/score — Single token oScore (0-100)
 * GET /agent/scores                — Top tokens by oScore
 *
 * Composite score from 7 factors computed from existing Supabase data.
 * No new tables or migrations required.
 */

import { Hono } from 'hono';
import { supabase } from '../../lib/supabase.js';
import { cacheGet, cacheSet } from '../../lib/redis.js';
import { filterHidden } from '../../config/hidden-tokens.js';

export const agentScoreRoutes = new Hono();

// ── Types ────────────────────────────────────────────────────────────────────

interface ScoreFactor {
  score: number;
  weight: number;
  detail: string;
}

interface TokenScore {
  address: string;
  score: number;
  tier: string;
  factors: {
    holderDistribution: ScoreFactor;
    volumeConsistency: ScoreFactor;
    tradeCount: ScoreFactor;
    uniqueTraders: ScoreFactor;
    age: ScoreFactor;
    crossChainActivity: ScoreFactor;
    graduationProgress: ScoreFactor;
  };
}

// ── Tier mapping ─────────────────────────────────────────────────────────────

function getTier(score: number): string {
  if (score >= 80) return 'excellent';
  if (score >= 60) return 'good';
  if (score >= 40) return 'moderate';
  if (score >= 20) return 'caution';
  return 'risky';
}

// ── Factor computation helpers ───────────────────────────────────────────────

function clamp(val: number, min = 0, max = 100): number {
  return Math.max(min, Math.min(max, Math.round(val)));
}

// ── Core scoring function ────────────────────────────────────────────────────

async function computeTokenScore(tokenAddress: string): Promise<TokenScore | null> {
  if (!supabase) return null;

  // 1. Get token + curve data
  const { data: token } = await supabase
    .from('tokens')
    .select('address, created_at, is_graduated, curve_address')
    .ilike('address', tokenAddress)
    .maybeSingle();

  if (!token) return null;

  const addr = token.address;

  // Run all data queries in parallel
  const [curveRes, tradesRes, chainsRes, recentTradesRes] = await Promise.all([
    // Curve data for graduation progress
    token.curve_address
      ? supabase.from('curves').select('progress, total_raised, is_graduated').ilike('address', token.curve_address).maybeSingle()
      : Promise.resolve({ data: null }),

    // All trades for this token
    supabase
      .from('trades')
      .select('trader, usdc_amount, chain_id, timestamp, type')
      .ilike('token_address', addr),

    // Distinct chains
    supabase
      .from('trades')
      .select('chain_id')
      .ilike('token_address', addr),

    // Recent trades for volume consistency (last 48h in 6h buckets)
    supabase
      .from('trades')
      .select('usdc_amount, timestamp')
      .ilike('token_address', addr)
      .gte('timestamp', new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString()),
  ]);

  const curve = curveRes.data;
  const trades = tradesRes.data || [];
  const recentTrades = recentTradesRes.data || [];

  // ── Factor 1: Holder Distribution (20%) ────────────────────────────────
  // Use unique traders as proxy for holders. Score based on count.
  const uniqueWallets = [...new Set(trades.map((t: any) => t.trader?.toLowerCase()).filter(Boolean))];
  const uniqueCount = uniqueWallets.length;

  // If we have buy trades, check concentration: top buyer % of total buy volume
  const buyTrades = trades.filter((t: any) => ['buy', 'cc_buy', 'swap_buy'].includes(t.type));
  let topBuyerPct = 0;
  if (buyTrades.length > 0) {
    const buyerVolume = new Map<string, number>();
    let totalBuyVol = 0;
    for (const t of buyTrades) {
      const trader = (t.trader || '').toLowerCase();
      const vol = Number(t.usdc_amount || 0);
      buyerVolume.set(trader, (buyerVolume.get(trader) || 0) + vol);
      totalBuyVol += vol;
    }
    if (totalBuyVol > 0) {
      const maxBuyerVol = Math.max(...buyerVolume.values());
      topBuyerPct = (maxBuyerVol / totalBuyVol) * 100;
    }
  }

  // Score: more holders + lower concentration = better
  // 0 holders = 0, 1-2 = 15, 5 = 30, 10 = 50, 20+ = 70, 50+ = 90
  let holderScore = 0;
  if (uniqueCount >= 50) holderScore = 90;
  else if (uniqueCount >= 20) holderScore = 70 + (uniqueCount - 20) * (20 / 30);
  else if (uniqueCount >= 10) holderScore = 50 + (uniqueCount - 10) * (20 / 10);
  else if (uniqueCount >= 5) holderScore = 30 + (uniqueCount - 5) * (20 / 5);
  else if (uniqueCount >= 1) holderScore = 15 * uniqueCount / 2;

  // Penalize high concentration (top buyer > 50%)
  if (topBuyerPct > 80) holderScore *= 0.5;
  else if (topBuyerPct > 50) holderScore *= 0.75;

  const holderDistribution: ScoreFactor = {
    score: clamp(holderScore),
    weight: 20,
    detail: topBuyerPct > 0
      ? `${uniqueCount} unique traders, top buyer holds ${topBuyerPct.toFixed(0)}% of buy volume`
      : `${uniqueCount} unique traders`,
  };

  // ── Factor 2: Volume Consistency (15%) ─────────────────────────────────
  // Split recent trades into 6h buckets. More even distribution = higher score.
  const buckets = new Array(8).fill(0); // 8 × 6h = 48h
  const now = Date.now();
  for (const t of recentTrades) {
    const age = now - new Date(t.timestamp).getTime();
    const bucket = Math.min(7, Math.floor(age / (6 * 60 * 60 * 1000)));
    buckets[bucket] += Number(t.usdc_amount || 0);
  }

  const activeBuckets = buckets.filter(v => v > 0).length;
  let consistencyScore = 0;
  if (activeBuckets === 0) {
    consistencyScore = 0;
  } else if (activeBuckets === 1) {
    consistencyScore = 20; // Single spike
  } else {
    // Coefficient of variation (lower = more consistent)
    const mean = buckets.reduce((a, b) => a + b, 0) / 8;
    const variance = buckets.reduce((a, b) => a + (b - mean) ** 2, 0) / 8;
    const cv = mean > 0 ? Math.sqrt(variance) / mean : 0;
    // cv=0 is perfectly even → 100, cv=2+ is very uneven → 20
    consistencyScore = Math.max(20, 100 - cv * 40);
    // Boost by number of active buckets
    consistencyScore *= (activeBuckets / 8) * 0.5 + 0.5;
  }

  const volumeConsistency: ScoreFactor = {
    score: clamp(consistencyScore),
    weight: 15,
    detail: activeBuckets > 0
      ? `volume across ${activeBuckets}/8 time periods (48h)`
      : 'no recent volume',
  };

  // ── Factor 3: Trade Count (15%) ────────────────────────────────────────
  const tradeTotal = trades.length;
  // 0=0, 5=20, 10=35, 25=55, 50=75, 100+=95
  let tradeScore = 0;
  if (tradeTotal >= 100) tradeScore = 95;
  else if (tradeTotal >= 50) tradeScore = 75 + (tradeTotal - 50) * (20 / 50);
  else if (tradeTotal >= 25) tradeScore = 55 + (tradeTotal - 25) * (20 / 25);
  else if (tradeTotal >= 10) tradeScore = 35 + (tradeTotal - 10) * (20 / 15);
  else if (tradeTotal >= 5) tradeScore = 20 + (tradeTotal - 5) * (15 / 5);
  else tradeScore = tradeTotal * 4;

  const tradeCountFactor: ScoreFactor = {
    score: clamp(tradeScore),
    weight: 15,
    detail: `${tradeTotal} trades`,
  };

  // ── Factor 4: Unique Traders (15%) ─────────────────────────────────────
  // 0=0, 3=15, 5=30, 10=50, 20=75, 40+=95
  let traderScore = 0;
  if (uniqueCount >= 40) traderScore = 95;
  else if (uniqueCount >= 20) traderScore = 75 + (uniqueCount - 20) * (20 / 20);
  else if (uniqueCount >= 10) traderScore = 50 + (uniqueCount - 10) * (25 / 10);
  else if (uniqueCount >= 5) traderScore = 30 + (uniqueCount - 5) * (20 / 5);
  else if (uniqueCount >= 3) traderScore = 15 + (uniqueCount - 3) * (15 / 2);
  else traderScore = uniqueCount * 5;

  const uniqueTraders: ScoreFactor = {
    score: clamp(traderScore),
    weight: 15,
    detail: `${uniqueCount} unique wallets`,
  };

  // ── Factor 5: Age (10%) ────────────────────────────────────────────────
  const ageMs = Date.now() - new Date(token.created_at).getTime();
  const ageDays = ageMs / (24 * 60 * 60 * 1000);
  // 0=10, 1d=30, 3d=50, 7d=70, 14d=85, 30d+=95
  let ageScore = 10; // Brand new token still gets base points
  if (ageDays >= 30) ageScore = 95;
  else if (ageDays >= 14) ageScore = 85 + (ageDays - 14) * (10 / 16);
  else if (ageDays >= 7) ageScore = 70 + (ageDays - 7) * (15 / 7);
  else if (ageDays >= 3) ageScore = 50 + (ageDays - 3) * (20 / 4);
  else if (ageDays >= 1) ageScore = 30 + (ageDays - 1) * (20 / 2);
  else ageScore = 10 + ageDays * 20;

  const ageFactor: ScoreFactor = {
    score: clamp(ageScore),
    weight: 10,
    detail: ageDays >= 1 ? `${Math.floor(ageDays)} days old` : `${Math.floor(ageDays * 24)} hours old`,
  };

  // ── Factor 6: Cross-Chain Activity (10%) ───────────────────────────────
  const distinctChains = [...new Set((chainsRes.data || []).map((t: any) => t.chain_id).filter(Boolean))];
  const chainCount = distinctChains.length;
  // 0=0, 1=20, 2=45, 3=65, 4=80, 5+=95
  let chainScore = 0;
  if (chainCount >= 5) chainScore = 95;
  else if (chainCount === 4) chainScore = 80;
  else if (chainCount === 3) chainScore = 65;
  else if (chainCount === 2) chainScore = 45;
  else if (chainCount === 1) chainScore = 20;

  const crossChainActivity: ScoreFactor = {
    score: clamp(chainScore),
    weight: 10,
    detail: chainCount > 0 ? `traded on ${chainCount} chain${chainCount > 1 ? 's' : ''}` : 'no chain activity',
  };

  // ── Factor 7: Graduation Progress (15%) ────────────────────────────────
  const progress = curve?.progress ?? 0;
  const isGraduated = curve?.is_graduated || token.is_graduated;
  // Graduated tokens get full marks. Otherwise scale linearly with a floor.
  let gradScore = isGraduated ? 100 : Math.min(95, progress);

  const graduationProgress: ScoreFactor = {
    score: clamp(gradScore),
    weight: 15,
    detail: isGraduated ? 'graduated ($69K raised)' : `${progress.toFixed(1)}% toward graduation`,
  };

  // ── Compute weighted average ───────────────────────────────────────────
  const factors = { holderDistribution, volumeConsistency, tradeCount: tradeCountFactor, uniqueTraders, age: ageFactor, crossChainActivity, graduationProgress };
  const totalWeight = Object.values(factors).reduce((s, f) => s + f.weight, 0);
  const weightedSum = Object.values(factors).reduce((s, f) => s + f.score * f.weight, 0);
  const finalScore = clamp(Math.round(weightedSum / totalWeight));

  return {
    address: addr,
    score: finalScore,
    tier: getTier(finalScore),
    factors,
  };
}

// ── GET /agent/tokens/:address/score ─────────────────────────────────────────

agentScoreRoutes.get('/:address/score', async (c) => {
  const address = c.req.param('address').toLowerCase();
  if (!/^0x[0-9a-f]{40}$/.test(address)) return c.json({ error: 'Invalid address' }, 400);
  if (!supabase) return c.json({ error: 'Database not configured' }, 503);

  const cacheKey = `agent:score:${address}`;
  const cached = await cacheGet(cacheKey);
  if (cached) return c.json(cached);

  try {
    const result = await computeTokenScore(address);
    if (!result) return c.json({ error: 'Token not found' }, 404);

    await cacheSet(cacheKey, result, 120);
    return c.json(result);
  } catch (err: any) {
    console.error('GET /agent/tokens/:address/score error:', err);
    return c.json({ error: 'Internal server error' }, 500);
  }
});

// ── GET /agent/scores — Top tokens by oScore ────────────────────────────────

agentScoreRoutes.get('/', async (c) => {
  if (!supabase) return c.json({ error: 'Database not configured' }, 503);

  const limit = Math.min(Number(c.req.query('limit') || 20), 50);
  const minScore = Number(c.req.query('minScore') || 0);

  const cacheKey = `agent:scores:top:${limit}:${minScore}`;
  const cached = await cacheGet(cacheKey);
  if (cached) return c.json(cached);

  try {
    // Get active tokens from materialized view (already has volume/holder data)
    const { data: tokens } = await supabase
      .from('mv_trending_tokens')
      .select('address, ca, symbol, name, image_url')
      .order('volume_24h', { ascending: false })
      .limit(100); // Score top 100, return top N

    const rawTokens = (tokens || []).map((t: any) => ({ ...t, address: t.address || t.ca }));
    const filtered = filterHidden(rawTokens, 'address');

    // Compute scores in parallel (batched)
    const scores: (TokenScore & { symbol: string; name: string; imageUrl: string })[] = [];
    // Process in batches of 10 to avoid overwhelming Supabase
    for (let i = 0; i < filtered.length; i += 10) {
      const batch = filtered.slice(i, i + 10);
      const batchResults = await Promise.all(
        batch.map(async (t: any) => {
          const score = await computeTokenScore(t.address);
          if (score && score.score >= minScore) {
            return { ...score, symbol: t.symbol, name: t.name, imageUrl: t.image_url };
          }
          return null;
        }),
      );
      for (const r of batchResults) {
        if (r) scores.push(r);
      }
    }

    // Sort by score descending
    scores.sort((a, b) => b.score - a.score);
    const topScores = scores.slice(0, limit);

    const result = {
      generatedAt: new Date().toISOString(),
      total: topScores.length,
      tokens: topScores.map(s => ({
        address: s.address,
        symbol: s.symbol,
        name: s.name,
        imageUrl: s.imageUrl,
        score: s.score,
        tier: s.tier,
        factors: s.factors,
      })),
    };

    await cacheSet(cacheKey, result, 30);
    return c.json(result);
  } catch (err: any) {
    console.error('GET /agent/scores error:', err);
    return c.json({ error: 'Internal server error' }, 500);
  }
});

// Export the score computation for use in other routes
export { computeTokenScore, getTier };
