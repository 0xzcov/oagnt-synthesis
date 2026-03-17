/**
 * tokens.ts — Agent-facing token data endpoints
 *
 * GET /agent/tokens         — List tokens (trending, new, graduating, volume)
 * GET /agent/tokens/:ca     — Token detail by contract address
 * GET /agent/tokens/:ca/price — Current price + curve state
 */

import { Hono } from 'hono';
import { createPublicClient, http, formatUnits } from 'viem';
import { supabase } from '../../lib/supabase.js';
import { cacheGet, cacheSet } from '../../lib/redis.js';
import { CHAINS, CURVE_ABI } from '../../config/chains.js';
import { computeTokenScore } from './score.js';

export const agentTokenRoutes = new Hono();

const CHAIN_ALIAS: Record<string, string> = {
  eth: 'ethereum', sol: 'solana', base: 'base',
  arb: 'arbitrum', op: 'optimism',
  polygon: 'polygon', matic: 'polygon', bsc: 'bsc', bnb: 'bsc',
  avax: 'avalanche', avalanche: 'avalanche',
  ethereum: 'ethereum', arbitrum: 'arbitrum', optimism: 'optimism',
};

// GET /agent/tokens
agentTokenRoutes.get('/', async (c) => {
  const rawChain = c.req.query('chain')?.toLowerCase();
  const status = (c.req.query('status') || 'all').toLowerCase();
  const sort = (c.req.query('sort') || 'new').toLowerCase();
  const limit = Math.min(Number(c.req.query('limit') || 50), 100);
  const offset = Number(c.req.query('offset') || 0);
  const chainKey = rawChain ? CHAIN_ALIAS[rawChain] || rawChain : undefined;

  const cacheKey = `agent:tokens:${status}:${sort}:${chainKey || 'all'}:${limit}:${offset}`;
  const cached = await cacheGet(cacheKey);
  if (cached) return c.json(cached);

  if (!supabase) return c.json({ error: 'Database not configured' }, 503);

  try {
    const config = chainKey ? CHAINS[chainKey] : undefined;
    const chainId = config?.chain?.id;

    if (sort === 'trending') {
      let query = supabase
        .from('mv_trending_tokens')
        .select('*')
        .range(offset, offset + limit - 1);

      if (chainId) query = query.eq('chain_id', chainId);
      if (status === 'active') query = query.eq('is_graduated', false);
      else if (status === 'graduated') query = query.eq('is_graduated', true);

      const { data, error } = await query;
      if (error) throw error;

      const sorted = (data || []).sort((a: any, b: any) => {
        const scoreA = Number(a.volume_1h) * 3 + Number(a.volume_6h) * 2 + Number(a.volume_24h);
        const scoreB = Number(b.volume_1h) * 3 + Number(b.volume_6h) * 2 + Number(b.volume_24h);
        return scoreB - scoreA;
      });

      const result = { total: sorted.length, tokens: sorted };
      await cacheSet(cacheKey, result, 10);
      return c.json(result);
    }

    if (sort === 'graduating') {
      let query = supabase.from('graduating_soon').select('*').range(offset, offset + limit - 1);
      if (chainId) query = query.eq('chain_id', chainId);
      const { data, error } = await query;
      if (error) throw error;
      const result = { total: (data || []).length, tokens: data || [] };
      await cacheSet(cacheKey, result, 10);
      return c.json(result);
    }

    if (sort === 'volume') {
      let query = supabase
        .from('mv_trending_tokens')
        .select('*')
        .order('volume_24h', { ascending: false })
        .range(offset, offset + limit - 1);

      if (chainId) query = query.eq('chain_id', chainId);
      if (status === 'active') query = query.eq('is_graduated', false);
      else if (status === 'graduated') query = query.eq('is_graduated', true);

      const { data, error } = await query;
      if (error) throw error;
      const result = { total: (data || []).length, tokens: data || [] };
      await cacheSet(cacheKey, result, 10);
      return c.json(result);
    }

    // Default: sort by new
    let query = supabase
      .from('tokens')
      .select('*')
      .order('created_at', { ascending: false })
      .range(offset, offset + limit - 1);

    if (chainId) query = query.eq('chain_id', chainId);
    if (status === 'active') query = query.eq('is_graduated', false);
    else if (status === 'graduated') query = query.eq('is_graduated', true);

    const { data, error } = await query;
    if (error) throw error;

    // Enrich with curve data
    const curveAddrs = (data || []).map((t: any) => t.curve_address).filter(Boolean);
    let curveMap = new Map();
    if (curveAddrs.length > 0) {
      const { data: curves } = await supabase.from('curves').select('*').in('address', curveAddrs);
      curveMap = new Map((curves || []).map((cv: any) => [cv.address, cv]));
    }

    const tokens = (data || []).map((t: any) => {
      const cv = curveMap.get(t.curve_address);
      return {
        address: t.address,
        name: t.name,
        symbol: t.symbol,
        curve: t.curve_address,
        creator: t.creator,
        isGraduated: t.is_graduated,
        imageUrl: t.image_url,
        createdAt: t.created_at,
        curveState: cv ? {
          tokensSold: cv.tokens_sold ? (Number(cv.tokens_sold) / 1e18).toFixed(2) : '0',
          currentPrice: cv.market_cap ? (Number(cv.market_cap) / 1e9).toFixed(9) : '0',
          marketCap: cv.market_cap || 0,
          totalRaised: cv.total_raised ? (Number(cv.total_raised) / 1e6).toFixed(2) : '0',
          progress: cv.progress,
        } : null,
      };
    });

    const result = { total: tokens.length, tokens };
    await cacheSet(cacheKey, result, 10);
    return c.json(result);
  } catch (err: any) {
    console.error('GET /agent/tokens error:', err);
    return c.json({ error: 'Internal server error' }, 500);
  }
});

// GET /agent/tokens/:ca
agentTokenRoutes.get('/:ca', async (c) => {
  const ca = c.req.param('ca').toLowerCase();
  if (!/^0x[0-9a-f]{40}$/.test(ca)) return c.json({ error: 'Invalid address' }, 400);

  if (!supabase) return c.json({ error: 'Database not configured' }, 503);

  try {
    const { data: token, error } = await supabase
      .from('tokens')
      .select('*')
      .ilike('address', ca)
      .single();

    if (error || !token) return c.json({ error: 'Token not found' }, 404);

    const { data: curve } = await supabase
      .from('curves')
      .select('*')
      .ilike('address', token.curve_address)
      .single();

    const [metaRes, scoreRes] = await Promise.all([
      supabase
        .from('token_metadata')
        .select('*')
        .ilike('token_address', ca)
        .maybeSingle(),
      computeTokenScore(ca),
    ]);

    const meta = metaRes.data;

    return c.json({
      address: token.address,
      name: token.name,
      symbol: token.symbol,
      curve: token.curve_address,
      creator: token.creator,
      isGraduated: token.is_graduated,
      uniPool: token.uni_pool,
      imageUrl: token.image_url,
      createdAt: token.created_at,
      curveState: curve ? {
        tokensSold: curve.tokens_sold ? (Number(curve.tokens_sold) / 1e18).toFixed(2) : '0',
        currentPrice: curve.market_cap ? (Number(curve.market_cap) / 1e9).toFixed(9) : '0',
        marketCap: curve.market_cap || 0,
        totalRaised: curve.total_raised ? (Number(curve.total_raised) / 1e6).toFixed(2) : '0',
        progress: curve.progress,
        isGraduated: curve.is_graduated,
      } : null,
      oScore: scoreRes ? { score: scoreRes.score, tier: scoreRes.tier, factors: scoreRes.factors } : null,
      metadata: meta ? {
        description: meta.description,
        website: meta.website,
        twitter: meta.twitter,
        telegram: meta.telegram,
        discord: meta.discord,
      } : null,
    });
  } catch (err: any) {
    console.error('GET /agent/tokens/:ca error:', err);
    return c.json({ error: 'Internal server error' }, 500);
  }
});

// GET /agent/tokens/:ca/price
agentTokenRoutes.get('/:ca/price', async (c) => {
  const ca = c.req.param('ca').toLowerCase();
  const chain = c.req.query('chain') || 'base';

  if (!/^0x[0-9a-f]{40}$/.test(ca)) return c.json({ error: 'Invalid address' }, 400);

  // Try Supabase first for the curve address
  let curveAddr = ca as `0x${string}`;
  if (supabase) {
    const { data: token } = await supabase
      .from('tokens')
      .select('curve_address')
      .ilike('address', ca)
      .maybeSingle();

    if (token?.curve_address) curveAddr = token.curve_address as `0x${string}`;
  }

  const config = CHAINS[chain];
  if (!config) return c.json({ error: 'Unknown chain' }, 400);

  const client = createPublicClient({ chain: config.chain, transport: http(config.rpcUrl) });

  try {
    const [price, marketCap, tokensSold, totalRaised, isGraduated, progress] = await Promise.all([
      client.readContract({ address: curveAddr, abi: CURVE_ABI, functionName: 'getPrice' }),
      client.readContract({ address: curveAddr, abi: CURVE_ABI, functionName: 'getMarketCap' }),
      client.readContract({ address: curveAddr, abi: CURVE_ABI, functionName: 'tokensSold' }),
      client.readContract({ address: curveAddr, abi: CURVE_ABI, functionName: 'totalRaised' }),
      client.readContract({ address: curveAddr, abi: CURVE_ABI, functionName: 'isGraduated' }),
      client.readContract({ address: curveAddr, abi: CURVE_ABI, functionName: 'getProgress' }),
    ]);

    return c.json({
      curve: curveAddr,
      price: price.toString(),
      marketCapUsdc: formatUnits(marketCap as bigint, 6),
      tokensSold: formatUnits(tokensSold as bigint, 18),
      totalRaisedUsdc: formatUnits(totalRaised as bigint, 6),
      progress: Number(progress),
      isGraduated,
    });
  } catch (err: any) {
    console.error('GET /agent/tokens/:ca/price error:', err);
    return c.json({ error: 'Failed to read curve state' }, 500);
  }
});
