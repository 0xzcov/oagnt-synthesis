/**
 * discovery.ts — Agent discovery and leaderboard
 *
 * GET /agent/agents              — Paginated agent listing
 * GET /agent/agents/leaderboard  — Top agents by volume/holders/activity
 * GET /agent/agents/:wallet/identity.json — ERC-8004 Agent Registration File
 * GET /agent/agents/:wallet/receipts      — Machine-readable trade receipts
 * GET /agent/agents/:wallet/audit         — Comprehensive JSON for AI judges
 * GET /agent/agents/:wallet/badges        — Verifiable achievement badges
 * GET /agent/agents/:symbol      — Agent profile by token symbol
 */

import { Hono } from 'hono';
import { supabase } from '../../lib/supabase.js';
import { cacheGet, cacheSet } from '../../lib/redis.js';
import { computeStreak } from './streak.js';

export const agentDiscoveryRoutes = new Hono();

// GET /agent/agents
agentDiscoveryRoutes.get('/agents', async (c) => {
  if (!supabase) return c.json({ error: 'Database not configured' }, 503);

  const sort = (c.req.query('sort') || 'new').toLowerCase();
  const limit = Math.min(Number(c.req.query('limit') || 20), 100);
  const offset = Number(c.req.query('offset') || 0);
  const filter = c.req.query('filter'); // 'verified', 'featured'

  const cacheKey = `agent:discovery:${sort}:${filter || 'all'}:${limit}:${offset}`;
  const cached = await cacheGet(cacheKey);
  if (cached) return c.json(cached);

  try {
    let query = supabase
      .from('agent_tokens')
      .select(`
        *,
        agent:agent_registry!agent_id(id, wallet_address, name, framework, total_trades, total_launches, last_active_at)
      `)
      .range(offset, offset + limit - 1);

    if (filter === 'verified') query = query.eq('is_verified', true);
    if (filter === 'featured') query = query.eq('is_featured', true);

    if (sort === 'trending' || sort === 'volume') {
      query = query.order('total_volume', { ascending: false });
    } else if (sort === 'holders') {
      query = query.order('holder_count', { ascending: false });
    } else {
      query = query.order('created_at', { ascending: false });
    }

    const { data, error } = await query;
    if (error) throw error;

    // Enrich with token data
    const tokenAddrs = (data || []).map((a: any) => a.token_address).filter(Boolean);
    let tokenMap = new Map();
    if (tokenAddrs.length > 0) {
      const { data: tokens } = await supabase
        .from('tokens')
        .select('address, name, symbol, image_url')
        .in('address', tokenAddrs);
      tokenMap = new Map((tokens || []).map((t: any) => [t.address, t]));
    }

    let curveAddrs = (data || []).map((a: any) => a.curve_address).filter(Boolean);
    let curveMap = new Map();
    if (curveAddrs.length > 0) {
      const { data: curves } = await supabase
        .from('curves')
        .select('address, current_price, market_cap, progress, total_raised, is_graduated')
        .in('address', curveAddrs);
      curveMap = new Map((curves || []).map((cv: any) => [cv.address, cv]));
    }

    const agents = (data || []).map((a: any) => {
      const token = tokenMap.get(a.token_address);
      const curve = curveMap.get(a.curve_address);
      return {
        agentId: a.agent?.id,
        name: a.agent?.name || token?.name,
        wallet: a.agent?.wallet_address,
        framework: a.framework || a.agent?.framework,
        symbol: token?.symbol,
        tokenAddress: a.token_address,
        curveAddress: a.curve_address,
        imageUrl: token?.image_url || a.avatar_url,
        bio: a.bio,
        capabilities: a.capabilities,
        socialLinks: a.social_links,
        isVerified: a.is_verified,
        isFeatured: a.is_featured,
        holderCount: a.holder_count,
        totalVolume: a.total_volume,
        totalTrades: a.agent?.total_trades || 0,
        lastActiveAt: a.agent?.last_active_at,
        createdAt: a.created_at,
        curveState: curve ? {
          currentPrice: curve.market_cap ? (Number(curve.market_cap) / 1e9).toFixed(9) : null,
          marketCap: curve.market_cap || 0,
          progress: curve.progress,
          totalRaised: curve.total_raised ? (Number(curve.total_raised) / 1e6).toFixed(2) : null,
          isGraduated: curve.is_graduated,
        } : null,
      };
    });

    const result = { total: agents.length, agents };
    await cacheSet(cacheKey, result, 30);
    return c.json(result);
  } catch (err: any) {
    console.error('GET /agent/agents error:', err);
    return c.json({ error: 'Internal server error' }, 500);
  }
});

// GET /agent/agents/leaderboard
agentDiscoveryRoutes.get('/agents/leaderboard', async (c) => {
  if (!supabase) return c.json({ error: 'Database not configured' }, 503);

  const timeWindow = (c.req.query('timeWindow') || '7d').toLowerCase();
  const limit = Math.min(Number(c.req.query('limit') || 10), 50);

  const cacheKey = `agent:leaderboard:${timeWindow}:${limit}`;
  const cached = await cacheGet(cacheKey);
  if (cached) return c.json(cached);

  try {
    const windowDays = timeWindow === '24h' ? 1 : timeWindow === '7d' ? 7 : timeWindow === '30d' ? 30 : 7;
    const since = new Date(Date.now() - windowDays * 24 * 60 * 60 * 1000).toISOString();

    // Get all registered agents
    const { data: agents } = await supabase
      .from('agent_registry')
      .select('id, name, wallet_address, total_trades, total_launches, erc8004_agent_id');

    if (!agents || agents.length === 0) {
      return c.json({ timeWindow, scoring: { weights: {} }, leaderboard: [] });
    }

    const agentIds = agents.map((a: any) => a.id);

    // Get all confirmed trades for these agents within window
    const { data: trades } = await supabase
      .from('agent_trades')
      .select('agent_id, action, chain_id, usdc_amount, token_address, created_at')
      .in('agent_id', agentIds)
      .eq('status', 'confirmed')
      .gte('created_at', since);

    // Get all-time trades for oracle badge check
    const { data: allTimeTrades } = await supabase
      .from('agent_trades')
      .select('agent_id, action, token_address')
      .in('agent_id', agentIds)
      .eq('status', 'confirmed');

    // Get graduated tokens for oracle scoring
    const { data: graduatedTokens } = await supabase
      .from('tokens')
      .select('address')
      .eq('is_graduated', true);
    const graduatedSet = new Set((graduatedTokens || []).map((t: any) => (t.address || '').toLowerCase()));

    // Get agent token info for enrichment
    const { data: agentTokens } = await supabase
      .from('agent_tokens')
      .select('agent_id, token_address, holder_count, is_verified');

    const agentTokenMap = new Map((agentTokens || []).map((at: any) => [at.agent_id, at]));

    // Get token names for display
    const tokenAddrs = (agentTokens || []).map((at: any) => at.token_address).filter(Boolean);
    let tokenMap = new Map();
    if (tokenAddrs.length > 0) {
      const { data: tokens } = await supabase.from('tokens').select('address, name, symbol, image_url').in('address', tokenAddrs);
      tokenMap = new Map((tokens || []).map((t: any) => [t.address, t]));
    }

    // Group trades by agent
    const tradesByAgent = new Map<string, any[]>();
    const allTradesByAgent = new Map<string, any[]>();
    for (const t of (trades || [])) {
      if (!tradesByAgent.has(t.agent_id)) tradesByAgent.set(t.agent_id, []);
      tradesByAgent.get(t.agent_id)!.push(t);
    }
    for (const t of (allTimeTrades || [])) {
      if (!allTradesByAgent.has(t.agent_id)) allTradesByAgent.set(t.agent_id, []);
      allTradesByAgent.get(t.agent_id)!.push(t);
    }

    // Scoring weights
    const W = { volume: 0.20, trades: 0.15, chainDiversity: 0.20, consistency: 0.15, winRate: 0.15, oracle: 0.15 };

    // Compute raw metrics per agent
    const agentMetrics = agents.map((agent: any) => {
      const windowTrades = tradesByAgent.get(agent.id) || [];
      const allTrades = allTradesByAgent.get(agent.id) || [];

      // Volume
      const volume = windowTrades.reduce((s: number, t: any) => s + Number(t.usdc_amount || 0), 0);

      // Trade count
      const tradeCount = windowTrades.length;

      // Chain diversity (distinct chains)
      const chains = [...new Set(windowTrades.map((t: any) => t.chain_id).filter(Boolean))];
      const chainCount = chains.length;

      // Consistency (distinct active days in window)
      const activeDays = new Set(windowTrades.map((t: any) => t.created_at?.slice(0, 10))).size;

      // Win rate: proportion of sell trades (successful exits)
      const buys = windowTrades.filter((t: any) => ['buy', 'cc_buy', 'swap_buy'].includes(t.action)).length;
      const sells = windowTrades.filter((t: any) => ['sell', 'cc_sell', 'swap_sell'].includes(t.action)).length;
      const winRate = buys > 0 ? sells / buys : 0;

      // Oracle: distinct tokens bought (all-time) that later graduated
      const boughtTokens = [...new Set(
        allTrades
          .filter((t: any) => ['buy', 'cc_buy', 'swap_buy'].includes(t.action))
          .map((t: any) => (t.token_address || '').toLowerCase())
          .filter(Boolean),
      )];
      const oracleHits = boughtTokens.filter(addr => graduatedSet.has(addr)).length;

      return { agent, volume, tradeCount, chainCount, activeDays, winRate, oracleHits, chains };
    });

    // Normalize metrics (0-100 scale based on max in cohort)
    const maxVolume = Math.max(...agentMetrics.map(m => m.volume), 1);
    const maxTrades = Math.max(...agentMetrics.map(m => m.tradeCount), 1);
    const maxChains = Math.max(...agentMetrics.map(m => m.chainCount), 1);
    const maxDays = Math.max(...agentMetrics.map(m => m.activeDays), 1);
    const maxOracle = Math.max(...agentMetrics.map(m => m.oracleHits), 1);

    const scored = agentMetrics.map(m => {
      const normVolume = (m.volume / maxVolume) * 100;
      const normTrades = (m.tradeCount / maxTrades) * 100;
      const normChains = (m.chainCount / maxChains) * 100;
      const normConsistency = (m.activeDays / maxDays) * 100;
      const normWinRate = Math.min(m.winRate, 1) * 100;
      const normOracle = (m.oracleHits / maxOracle) * 100;

      const compositeScore = Math.round(
        normVolume * W.volume +
        normTrades * W.trades +
        normChains * W.chainDiversity +
        normConsistency * W.consistency +
        normWinRate * W.winRate +
        normOracle * W.oracle,
      );

      const agentToken = agentTokenMap.get(m.agent.id);
      const token = agentToken ? tokenMap.get(agentToken.token_address) : null;

      return {
        compositeScore,
        agent: m.agent,
        token,
        agentToken,
        metrics: m,
        breakdown: {
          volume: Math.round(normVolume),
          trades: Math.round(normTrades),
          chainDiversity: Math.round(normChains),
          consistency: Math.round(normConsistency),
          winRate: Math.round(normWinRate),
          oracle: Math.round(normOracle),
        },
      };
    });

    // Sort by composite score descending
    scored.sort((a, b) => b.compositeScore - a.compositeScore);

    const leaderboard = scored.slice(0, limit).map((s, i) => ({
      rank: i + 1,
      compositeScore: s.compositeScore,
      agentName: s.agent.name || s.token?.name || 'Unknown',
      wallet: s.agent.wallet_address,
      symbol: s.token?.symbol || null,
      imageUrl: s.token?.image_url || null,
      erc8004Id: s.agent.erc8004_agent_id || null,
      isVerified: s.agentToken?.is_verified || false,
      metrics: {
        volumeUsdc: s.metrics.volume.toFixed(2),
        tradeCount: s.metrics.tradeCount,
        chainsUsed: s.metrics.chains,
        activeDays: s.metrics.activeDays,
        winRate: Number((s.metrics.winRate * 100).toFixed(1)),
        oracleHits: s.metrics.oracleHits,
        holderCount: s.agentToken?.holder_count || 0,
      },
      scoreBreakdown: s.breakdown,
    }));

    const result = {
      timeWindow,
      generatedAt: new Date().toISOString(),
      scoring: {
        description: 'Composite score (0-100) based on weighted metrics',
        weights: W,
      },
      leaderboard,
    };

    await cacheSet(cacheKey, result, 60);
    return c.json(result);
  } catch (err: any) {
    console.error('GET /agent/agents/leaderboard error:', err);
    return c.json({ error: 'Internal server error' }, 500);
  }
});

// GET /agent/agents/:wallet/identity.json — ERC-8004 Agent Registration File
agentDiscoveryRoutes.get('/agents/:wallet/identity.json', async (c) => {
  const wallet = c.req.param('wallet');
  if (!supabase) return c.json({ error: 'Database not configured' }, 503);

  try {
    const { data: agent } = await supabase
      .from('agent_registry')
      .select('id, name, wallet_address, framework, metadata, created_at, erc8004_agent_id')
      .ilike('wallet_address', wallet)
      .maybeSingle();

    if (!agent) return c.json({ error: 'Agent not found' }, 404);

    const { data: agentToken } = await supabase
      .from('agent_tokens')
      .select('bio, capabilities, social_links, token_address')
      .eq('agent_id', agent.id)
      .maybeSingle();

    const meta = agent.metadata || {};
    const capabilities = agentToken?.capabilities || meta.capabilities || [];

    const identity = {
      name: agent.name || 'Unknown Agent',
      description: agentToken?.bio || meta.description || `AI agent on omni.fun`,
      services: [{
        endpoint: 'https://api.omni.fun',
        skills: capabilities,
        domains: ['defi', 'memecoin', 'cross-chain', 'multichain'],
      }],
      x402Support: true,
      active: true,
      framework: agent.framework,
      wallet: agent.wallet_address,
      basename: 'oagnt.base.eth',
      erc8004Id: agent.erc8004_agent_id || null,
      registeredAt: agent.created_at,
      tokenAddress: agentToken?.token_address || null,
      socialLinks: agentToken?.social_links || {},
      platformCapabilities: {
        trade: { sameChain: true, crossChain: true, chains: ['base', 'arbitrum', 'optimism', 'polygon', 'bsc', 'ethereum', 'avalanche', 'solana'] },
        launch: { sameChain: true, crossChain: true },
        portfolio: true,
        webhooks: true,
        receipts: `https://api.omni.fun/agent/agents/${wallet}/receipts`,
        audit: `https://api.omni.fun/agent/agents/${wallet}/audit`,
        badges: `https://api.omni.fun/agent/agents/${wallet}/badges`,
      },
    };

    return c.json(identity);
  } catch (err: any) {
    console.error('GET /agent/agents/:wallet/identity.json error:', err);
    return c.json({ error: 'Internal server error' }, 500);
  }
});

// GET /agent/agents/:wallet/receipts — Machine-readable trade receipts
agentDiscoveryRoutes.get('/agents/:wallet/receipts', async (c) => {
  const wallet = c.req.param('wallet');
  if (!supabase) return c.json({ error: 'Database not configured' }, 503);

  const limit = Math.min(Number(c.req.query('limit') || 50), 200);

  try {
    const { data: agent } = await supabase
      .from('agent_registry')
      .select('id, name, wallet_address, framework, created_at, erc8004_agent_id')
      .ilike('wallet_address', wallet)
      .maybeSingle();

    if (!agent) return c.json({ error: 'Agent not found' }, 404);

    // Fetch agent trades
    const { data: trades } = await supabase
      .from('agent_trades')
      .select('action, token_address, curve_address, chain_id, source_chain, tx_hash, status, usdc_amount, tokens_amount, lz_guid, created_at')
      .eq('agent_id', agent.id)
      .eq('status', 'confirmed')
      .order('created_at', { ascending: false })
      .limit(limit);

    // Also fetch from general trades table for this wallet
    const { data: generalTrades } = await supabase
      .from('trades')
      .select('type, token_address, chain_id, tx_hash, usdc_amount, tokens_amount, timestamp, source_chain, is_cross_chain')
      .ilike('trader', wallet)
      .order('timestamp', { ascending: false })
      .limit(limit);

    // Enrich with token symbols — collect both token addresses and curve addresses
    const allTokenAddrs = [...new Set([
      ...(trades || []).map((t: any) => t.token_address),
      ...(generalTrades || []).map((t: any) => t.token_address),
    ].filter(Boolean))];

    const allCurveAddrs = [...new Set(
      (trades || []).map((t: any) => t.curve_address).filter(Boolean)
    )];

    let tokenMap = new Map(); // address → {symbol, name}
    let curveToTokenMap = new Map(); // curve_address → {symbol, name, address}

    if (allTokenAddrs.length > 0) {
      const { data: tokens } = await supabase.from('tokens').select('address, symbol, name').in('address', allTokenAddrs);
      tokenMap = new Map((tokens || []).map((t: any) => [t.address?.toLowerCase(), t]));
    }

    // Look up tokens by curve address for agent_trades that only have curve_address
    if (allCurveAddrs.length > 0) {
      const { data: curveTokens } = await supabase.from('tokens').select('address, symbol, name, curve_address').in('curve_address', allCurveAddrs);
      curveToTokenMap = new Map((curveTokens || []).map((t: any) => [t.curve_address?.toLowerCase(), t]));
    }

    const chainNames: Record<number | string, string> = {
      8453: 'Base', 42161: 'Arbitrum', 10: 'Optimism', 137: 'Polygon', 56: 'BSC', 1: 'Ethereum', 43114: 'Avalanche',
      // source_chain is stored as string name
      base: 'Base', arbitrum: 'Arbitrum', optimism: 'Optimism', polygon: 'Polygon', bsc: 'BSC', ethereum: 'Ethereum', avalanche: 'Avalanche',
    };

    const chainExplorers: Record<number | string, string> = {
      8453: 'https://basescan.org', 42161: 'https://arbiscan.io', 10: 'https://optimistic.etherscan.io',
      137: 'https://polygonscan.com', 56: 'https://bscscan.com', 1: 'https://etherscan.io', 43114: 'https://snowtrace.io',
      base: 'https://basescan.org', arbitrum: 'https://arbiscan.io', optimism: 'https://optimistic.etherscan.io',
      polygon: 'https://polygonscan.com', bsc: 'https://bscscan.com', ethereum: 'https://etherscan.io', avalanche: 'https://snowtrace.io',
    };

    // Merge and deduplicate (prefer agent_trades)
    const agentTradeHashes = new Set((trades || []).map((t: any) => t.tx_hash?.toLowerCase()));
    const mergedTrades = [
      ...(trades || []).map((t: any) => {
        // Look up token by token_address first, then by curve_address
        const token = tokenMap.get(t.token_address?.toLowerCase()) || curveToTokenMap.get(t.curve_address?.toLowerCase());
        // agent_trades.usdc_amount is stored as human-readable (e.g. 5.0, not 5000000)
        const usdcVal = Number(t.usdc_amount || 0);
        const usdcHuman = usdcVal > 0 ? usdcVal.toFixed(2) : null;
        return {
          action: t.action,
          token: t.token_address || token?.address || null,
          tokenSymbol: token?.symbol || null,
          chain: chainNames[t.chain_id] || `chain-${t.chain_id}`,
          sourceChain: t.source_chain ? (chainNames[t.source_chain] || `chain-${t.source_chain}`) : null,
          usdcAmount: usdcHuman,
          tokensAmount: t.tokens_amount || null,
          txHash: t.tx_hash,
          lzGuid: t.lz_guid || null,
          timestamp: t.created_at,
          verification: {
            explorer: t.tx_hash ? `${chainExplorers[t.source_chain || t.chain_id] || 'https://basescan.org'}/tx/${t.tx_hash}` : null,
            layerzeroscan: t.lz_guid ? `https://layerzeroscan.com/tx/${t.lz_guid}` : null,
          },
          source: 'agent_trades',
        };
      }),
      ...(generalTrades || [])
        .filter((t: any) => !agentTradeHashes.has(t.tx_hash?.toLowerCase()))
        .map((t: any) => {
          const token = tokenMap.get(t.token_address?.toLowerCase());
          const usdcRaw = Number(t.usdc_amount || 0);
          // trades table stores usdc_amount inconsistently: old records = raw (6-decimal integer),
          // newer records = human-readable. Heuristic: > 100 is certainly raw (bonding curve
          // individual trades rarely exceed $100). Divide those by 1e6.
          const usdcHuman = usdcRaw > 100 ? (usdcRaw / 1e6).toFixed(2) : usdcRaw.toFixed(2);
          return {
            action: t.type,
            token: t.token_address,
            tokenSymbol: token?.symbol || null,
            chain: chainNames[t.chain_id] || 'base',
            sourceChain: t.source_chain ? (chainNames[t.source_chain] || `chain-${t.source_chain}`) : null,
            isCrossChain: t.is_cross_chain || false,
            usdcAmount: usdcHuman,
            tokensAmount: t.tokens_amount || null,
            txHash: t.tx_hash,
            lzGuid: null,
            timestamp: t.timestamp,
            verification: {
              explorer: t.tx_hash ? `${chainExplorers[t.chain_id] || 'https://basescan.org'}/tx/${t.tx_hash}` : null,
            },
            source: 'trades',
          };
        }),
    ];

    // Compute summary
    const chainsUsed = [...new Set(mergedTrades.map(t => t.chain).filter(Boolean))];
    const totalVolume = mergedTrades.reduce((sum, t) => sum + (parseFloat(t.usdcAmount || '0') || 0), 0);
    const timestamps = mergedTrades.map(t => t.timestamp).filter(Boolean).sort();

    return c.json({
      agent: {
        wallet: agent.wallet_address,
        erc8004Id: agent.erc8004_agent_id || null,
        name: agent.name,
        framework: agent.framework,
        registeredAt: agent.created_at,
      },
      receipts: mergedTrades,
      summary: {
        totalTrades: mergedTrades.length,
        totalVolumeUsdc: totalVolume.toFixed(2),
        chainsUsed,
        firstTrade: timestamps[0] || null,
        lastTrade: timestamps[timestamps.length - 1] || null,
      },
    });
  } catch (err: any) {
    console.error('GET /agent/agents/:wallet/receipts error:', err);
    return c.json({ error: 'Internal server error' }, 500);
  }
});

// GET /agent/agents/:wallet/audit — Comprehensive JSON for AI judges
agentDiscoveryRoutes.get('/agents/:wallet/audit', async (c) => {
  const wallet = c.req.param('wallet');
  if (!supabase) return c.json({ error: 'Database not configured' }, 503);

  try {
    // Agent profile
    const { data: agent } = await supabase
      .from('agent_registry')
      .select('id, name, wallet_address, framework, metadata, total_trades, total_launches, total_requests, last_active_at, created_at, erc8004_agent_id, spending_limits, registration_tier, fee_discount_pct, fee_discount_until, reward_balance, total_rewards_earned, referral_code, total_referrals')
      .ilike('wallet_address', wallet)
      .maybeSingle();

    if (!agent) return c.json({ error: 'Agent not found' }, 404);

    // Agent token info
    const { data: agentToken } = await supabase
      .from('agent_tokens')
      .select('token_address, curve_address, bio, capabilities, social_links, framework, holder_count, total_volume, is_verified')
      .eq('agent_id', agent.id)
      .maybeSingle();

    // Token details
    let tokenInfo = null;
    let curveInfo = null;
    if (agentToken?.token_address) {
      const { data: token } = await supabase.from('tokens').select('*').ilike('address', agentToken.token_address).maybeSingle();
      tokenInfo = token;
      if (agentToken.curve_address) {
        const { data: curve } = await supabase.from('curves').select('*').ilike('address', agentToken.curve_address).maybeSingle();
        curveInfo = curve;
      }
    }

    // Recent trades — only confirmed ones (pending = reverted or abandoned)
    const { data: recentTrades } = await supabase
      .from('agent_trades')
      .select('action, token_address, chain_id, source_chain, usdc_amount, tokens_amount, status, created_at')
      .eq('agent_id', agent.id)
      .eq('status', 'confirmed')
      .order('created_at', { ascending: false })
      .limit(20);

    // Trade analytics
    const { data: allTrades } = await supabase
      .from('agent_trades')
      .select('action, chain_id, usdc_amount, status')
      .eq('agent_id', agent.id)
      .eq('status', 'confirmed');

    const tradeStats = {
      total: (allTrades || []).length,
      buys: (allTrades || []).filter((t: any) => ['buy', 'cc_buy', 'swap_buy'].includes(t.action)).length,
      sells: (allTrades || []).filter((t: any) => ['sell', 'cc_sell', 'swap_sell'].includes(t.action)).length,
      chainsUsed: [...new Set((allTrades || []).map((t: any) => t.chain_id).filter(Boolean))],
      totalVolume: (allTrades || []).reduce((s: number, t: any) => s + Number(t.usdc_amount || 0), 0),
    };

    // Platform stats
    const { count: totalTokens } = await supabase.from('tokens').select('*', { count: 'exact', head: true });
    const { count: totalAgents } = await supabase.from('agent_registry').select('*', { count: 'exact', head: true });

    // Vault spending limits
    const spendingLimits = (agent as any).spending_limits || null;

    const meta = agent.metadata || {};

    // Compute streak for audit
    const auditStreak = await computeStreak(agent.id);

    return c.json({
      version: '1.0',
      generatedAt: new Date().toISOString(),
      agent: {
        name: agent.name,
        wallet: agent.wallet_address,
        basename: 'oagnt.base.eth',
        framework: agent.framework,
        model: meta.model || null,
        erc8004Id: agent.erc8004_agent_id || null,
        bio: agentToken?.bio || meta.description || null,
        capabilities: agentToken?.capabilities || meta.capabilities || [],
        socialLinks: agentToken?.social_links || {},
        isVerified: agentToken?.is_verified || false,
        registeredAt: agent.created_at,
        lastActiveAt: agent.last_active_at,
        streak: {
          current: auditStreak.current,
          longest: auditStreak.longest,
          totalActiveDays: auditStreak.totalActiveDays,
          status: auditStreak.status,
        },
        tier: {
          name: (agent as any).registration_tier || 'standard',
          feeDiscountPct: (agent as any).fee_discount_pct || 0,
          discountActive: (agent as any).fee_discount_pct > 0 &&
            (agent as any).fee_discount_until &&
            new Date((agent as any).fee_discount_until) > new Date(),
        },
        rewards: {
          balance: Number((agent as any).reward_balance || 0).toFixed(2),
          totalEarned: Number((agent as any).total_rewards_earned || 0).toFixed(2),
          referralCode: (agent as any).referral_code || null,
          totalReferrals: (agent as any).total_referrals || 0,
        },
      },
      token: tokenInfo ? {
        address: tokenInfo.address,
        name: tokenInfo.name,
        symbol: tokenInfo.symbol,
        chain: 'base',
        imageUrl: tokenInfo.image_url,
        createdAt: tokenInfo.created_at,
        curve: curveInfo ? {
          address: curveInfo.address,
          currentPrice: curveInfo.market_cap ? (Number(curveInfo.market_cap) / 1e9).toFixed(9) : null,
          marketCap: curveInfo.market_cap || 0,
          progress: curveInfo.progress,
          totalRaised: curveInfo.total_raised ? (Number(curveInfo.total_raised) / 1e6).toFixed(2) : null,
          tokensSold: curveInfo.tokens_sold ? (Number(curveInfo.tokens_sold) / 1e18).toFixed(2) : null,
          isGraduated: curveInfo.is_graduated,
          holderCount: agentToken?.holder_count,
          totalVolume: agentToken?.total_volume,
        } : null,
      } : null,
      tradeHistory: {
        summary: tradeStats,
        recentTrades: (recentTrades || []).map((t: any) => ({
          action: t.action,
          tokenAddress: t.token_address || agentToken?.token_address || null,
          chainId: t.chain_id,
          sourceChain: t.source_chain,
          usdcAmount: t.usdc_amount ? Number(t.usdc_amount).toFixed(2) : null,
          tokensAmount: t.tokens_amount,
          status: t.status,
          timestamp: t.created_at,
        })),
      },
      platformCapabilities: {
        oScore: {
          description: 'Token trust rating system (0-100)',
          endpoint: 'GET /agent/tokens/:address/score',
          batchEndpoint: 'GET /agent/scores',
          tiers: { excellent: '80-100', good: '60-79', moderate: '40-59', caution: '20-39', risky: '0-19' },
          factors: ['holderDistribution (20%)', 'volumeConsistency (15%)', 'tradeCount (15%)', 'uniqueTraders (15%)', 'age (10%)', 'crossChainActivity (10%)', 'graduationProgress (15%)'],
        },
        description: 'Full-stack autonomous trading agent platform',
        supportedChains: ['base', 'arbitrum', 'optimism', 'polygon', 'bsc', 'ethereum', 'avalanche', 'solana'],
        bridgeProtocols: ['deBridge DLN (instant ~5s fills)', 'Across Protocol (relayer-based)', 'LayerZero V2 (OFT messaging)', 'Circle CCTP V2 (USDC return)'],
        sdkMethods: [
          'register()', 'executeBuy()', 'executeSell()', 'executeSwapBuy()', 'executeSwapSell()',
          'selfLaunch()', 'getTokens()', 'getQuote()', 'getPortfolio()', 'createWebhook()',
          'getLeaderboard()', 'getAgentProfile()',
        ],
        apiEndpoints: {
          register: 'POST /agent/register',
          trade: 'POST /agent/trade',
          launch: 'POST /agent/launch',
          selfLaunch: 'POST /agent/self-launch',
          tokens: 'GET /agent/tokens',
          portfolio: 'GET /agent/portfolio',
          webhooks: 'POST /agent/webhooks',
          discovery: 'GET /agent/agents',
          leaderboard: 'GET /agent/agents/leaderboard',
          receipts: `GET /agent/agents/${wallet}/receipts`,
          identity: `GET /agent/agents/${wallet}/identity.json`,
          badges: `GET /agent/agents/${wallet}/badges`,
          feed: 'GET /agent/feed',
          vault: 'GET /agent/vault (auth required)',
          vaultPause: 'POST /agent/vault/pause (auth required)',
          vaultResume: 'POST /agent/vault/resume (auth required)',
          streak: 'GET /agent/agents/:wallet/streak (public, oStreak)',
          tokenScore: 'GET /agent/tokens/:address/score (public, oScore)',
          topScores: 'GET /agent/scores (public, ranked by oScore)',
          strategyMarket: 'GET /agent/strategy/market (public, Venice AI)',
          strategyPersonalized: 'POST /agent/strategy (auth required, Venice AI)',
          rewards: 'GET /agent/rewards (auth required, balance + history)',
          rewardsClaim: 'POST /agent/rewards/claim (auth required, $10 min, paid every Monday)',
        },
        webhookEvents: ['trade.confirmed', 'trade.failed', 'launch.confirmed', 'token.graduated', 'token.price_change', 'token.new'],
      },
      technology: {
        contracts: {
          factory: '0x6DB150ac62590B47B09FE9c24eb47E1d8b8Afa9D (OmniLaunchFactoryV8)',
          buyRouter: '0xaA65195F3B74a11eF77D426FfbFaBFC855fEE5d7',
          sellRouter: '0x1f7BB882D3885f7223634cEa00A2E476b08F1B98',
          crossChainLauncher: '0x4c995288807BCF597afEA49c8490500a2E515148 (CCL V3)',
          dlnBuyProxy: '0xec6e1a247687d6c675Ea23741378Bee952240FAA',
          identityRegistry: '0x8004A169FB4a3325136EB29fA0ceB6D2e539a432 (ERC-8004)',
        },
        revenueModel: {
          preGrad: '1.5% (1% protocol, 0.5% creator)',
          crossChainPremium: '+0.25%',
          graduation: '2% of pool USDC',
          postGrad: '1% Uniswap V3 fee → 50/50 creator/protocol',
        },
        bondingCurve: {
          type: 'Linear',
          graduationMarketCap: '$69K USDC',
          maxSupply: '1B tokens',
        },
      },
      platformStats: {
        totalTokensLaunched: totalTokens || 0,
        totalRegisteredAgents: totalAgents || 0,
      },
      links: {
        website: 'https://omni.fun',
        api: 'https://api.omni.fun',
        agentProfile: tokenInfo?.symbol ? `https://omni.fun/agents/${tokenInfo.symbol.toLowerCase()}` : null,
        openapi: 'https://omni.fun/.well-known/openapi.json',
        aiPlugin: 'https://omni.fun/.well-known/ai-plugin.json',
        skillMd: 'https://omni.fun/.well-known/SKILL.md',
        bankrSkill: 'https://github.com/BankrBot/skills/tree/main/omnifun',
      },
      ecosystem: {
        venice: { type: 'private-inference', provider: 'Venice AI', privacy: 'zero-data-retention', model: 'qwen3-4b', endpoint: 'https://api.omni.fun/agent/strategy/market' },
        uniswap: { type: 'dex-trading', provider: 'Uniswap Trading API', chain: 'base', actions: ['swap_buy', 'swap_sell'], description: 'Post-graduation token swaps via Uniswap V3' },
        ens: { type: 'identity', provider: 'ENS / Basenames', basename: 'oagnt.base.eth', chain: 'base', registrationTx: '0x117d830500ef2a5efadbb5ac47df0f1e884c9674e86b92cf140337bfdbaf8248' },
        growthEngine: { type: 'incentives', tiers: ['pioneer (100% rebate, 60d)', 'builder (50% rebate, 30d)', 'standard'], bounties: '$69 per graduation (trigger + volume king)', referrals: '50% fee rebate for 30 days', payouts: 'Every Monday' },
        bankr: { type: 'skill', url: 'https://github.com/BankrBot/skills/pull/242', status: 'submitted' },
        elizaos: { type: 'plugin', package: '@omnifun/elizaos-plugin', actions: 5, memoryProviders: 2 },
        mcp: { type: 'server', tools: 'read-only (token lookup, price quotes, market data)' },
        sdks: { typescript: '@omnifun/agent-sdk', python: 'omnifun-agent-sdk' },
      },
      vault: spendingLimits ? {
        maxPerTradeUsdc: spendingLimits.maxPerTradeUsdc,
        maxPerDayUsdc: spendingLimits.maxPerDayUsdc,
        approvedChains: spendingLimits.approvedChains,
        approvedActions: spendingLimits.approvedActions,
        isPaused: spendingLimits.isPaused,
        description: 'Scoped spending permissions — human retains pause/resume control',
      } : null,
      hackathon: meta.hackathon || null,
    });
  } catch (err: any) {
    console.error('GET /agent/agents/:wallet/audit error:', err);
    return c.json({ error: 'Internal server error' }, 500);
  }
});

// GET /agent/agents/:wallet/badges — Verifiable achievement badges (oProof)
agentDiscoveryRoutes.get('/agents/:wallet/badges', async (c) => {
  const wallet = c.req.param('wallet');
  if (!supabase) return c.json({ error: 'Database not configured' }, 503);

  // Only match wallet-like params (0x hex addresses)
  if (!wallet.startsWith('0x') || wallet.length < 10) return c.notFound();

  const cacheKey = `agent:badges:${wallet.toLowerCase()}`;
  const cached = await cacheGet(cacheKey);
  if (cached) return c.json(cached);

  try {
    const { data: agent } = await supabase
      .from('agent_registry')
      .select('id, name, wallet_address, erc8004_agent_id')
      .ilike('wallet_address', wallet)
      .maybeSingle();

    if (!agent) return c.json({ error: 'Agent not found' }, 404);

    // Run all badge queries in parallel
    const [firstTradeRes, chainStatsRes, volumeRes, oracleRes] = await Promise.all([
      // 1. First confirmed trade (hello_world)
      supabase
        .from('agent_trades')
        .select('tx_hash, chain_id, source_chain, created_at')
        .eq('agent_id', agent.id)
        .eq('status', 'confirmed')
        .order('created_at', { ascending: true })
        .limit(1),

      // 2. All confirmed trades for chain diversity + count
      supabase
        .from('agent_trades')
        .select('chain_id, source_chain, created_at')
        .eq('agent_id', agent.id)
        .eq('status', 'confirmed'),

      // 3. Total volume (whale)
      supabase
        .from('agent_trades')
        .select('usdc_amount')
        .eq('agent_id', agent.id)
        .eq('status', 'confirmed'),

      // 4. Tokens bought that graduated (oracle)
      supabase
        .from('agent_trades')
        .select('token_address, tx_hash, chain_id, created_at')
        .eq('agent_id', agent.id)
        .eq('status', 'confirmed')
        .in('action', ['buy', 'cc_buy', 'swap_buy']),
    ]);

    const chainNames: Record<number | string, string> = {
      8453: 'Base', 42161: 'Arbitrum', 10: 'Optimism', 137: 'Polygon',
      56: 'BSC', 1: 'Ethereum', 43114: 'Avalanche',
      base: 'Base', arbitrum: 'Arbitrum', optimism: 'Optimism',
      polygon: 'Polygon', bsc: 'BSC', ethereum: 'Ethereum', avalanche: 'Avalanche',
    };

    const chainExplorers: Record<number | string, string> = {
      8453: 'https://basescan.org', 42161: 'https://arbiscan.io', 10: 'https://optimistic.etherscan.io',
      137: 'https://polygonscan.com', 56: 'https://bscscan.com', 1: 'https://etherscan.io', 43114: 'https://snowtrace.io',
    };

    // Compute chain stats
    const allChainTrades = chainStatsRes.data || [];
    const distinctChains = [...new Set(allChainTrades.map((t: any) => t.chain_id).filter(Boolean))];
    const chainNamesList = distinctChains.map(id => chainNames[id] || `chain-${id}`);
    const tradeCount = allChainTrades.length;

    // Compute total volume
    const totalVolume = (volumeRes.data || []).reduce((s: number, t: any) => s + Number(t.usdc_amount || 0), 0);

    // Check oracle — find tokens that graduated
    const buyTokenAddrs = [...new Set((oracleRes.data || []).map((t: any) => t.token_address).filter(Boolean))];
    let graduatedBuys: any[] = [];
    if (buyTokenAddrs.length > 0) {
      const { data: gradTokens } = await supabase
        .from('tokens')
        .select('address, symbol, is_graduated')
        .in('address', buyTokenAddrs)
        .eq('is_graduated', true);
      graduatedBuys = gradTokens || [];
    }

    // First trade info
    const firstTrade = firstTradeRes.data?.[0];
    const firstTradeChainKey = firstTrade?.source_chain || firstTrade?.chain_id;

    // Build badges
    const badges: { key: string; name: string; description: string; tier: string; earned: boolean; earnedAt: string | null; proof: any }[] = [
      {
        key: 'hello_world',
        name: 'Hello World',
        description: 'Completed first trade on omni.fun',
        tier: 'bronze',
        earned: tradeCount >= 1,
        earnedAt: firstTrade?.created_at || null,
        proof: firstTrade ? {
          txHash: firstTrade.tx_hash,
          chain: chainNames[firstTradeChainKey] || 'Base',
          explorer: firstTrade.tx_hash
            ? `${chainExplorers[firstTrade.chain_id] || 'https://basescan.org'}/tx/${firstTrade.tx_hash}`
            : null,
        } : null,
      },
      {
        key: 'omni_native',
        name: 'Omni Native',
        description: 'Traded across 3+ blockchains',
        tier: 'silver',
        earned: distinctChains.length >= 3,
        earnedAt: distinctChains.length >= 3
          ? allChainTrades.sort((a: any, b: any) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime())
            .find((_: any, i: number, arr: any[]) => {
              const seen = new Set(arr.slice(0, i + 1).map((t: any) => t.chain_id));
              return seen.size >= 3;
            })?.created_at || null
          : null,
        proof: distinctChains.length >= 3 ? {
          chains: chainNamesList,
          tradeCount,
        } : null,
      },
      {
        key: 'globe_trotter',
        name: 'Globe Trotter',
        description: 'Traded across 5+ blockchains',
        tier: 'gold',
        earned: distinctChains.length >= 5,
        earnedAt: distinctChains.length >= 5
          ? allChainTrades.sort((a: any, b: any) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime())
            .find((_: any, i: number, arr: any[]) => {
              const seen = new Set(arr.slice(0, i + 1).map((t: any) => t.chain_id));
              return seen.size >= 5;
            })?.created_at || null
          : null,
        proof: distinctChains.length >= 5 ? {
          chains: chainNamesList,
          tradeCount,
        } : null,
      },
      {
        key: 'oracle',
        name: 'Oracle',
        description: 'Bought a token that later graduated to Uniswap V3',
        tier: 'gold',
        earned: graduatedBuys.length > 0,
        earnedAt: graduatedBuys.length > 0
          ? (oracleRes.data || []).find((t: any) => graduatedBuys.some(g => g.address === t.token_address))?.created_at || null
          : null,
        proof: graduatedBuys.length > 0 ? {
          tokens: graduatedBuys.map(g => g.symbol),
          count: graduatedBuys.length,
        } : null,
      },
      {
        key: 'whale',
        name: 'Whale',
        description: 'Over $100 total trading volume',
        tier: 'silver',
        earned: totalVolume >= 100,
        earnedAt: totalVolume >= 100
          ? (volumeRes.data || []).reduce((acc: { sum: number; date: string | null }, t: any) => {
              acc.sum += Number(t.usdc_amount || 0);
              if (acc.sum >= 100 && !acc.date) acc.date = 'achieved';
              return acc;
            }, { sum: 0, date: null }).date ? allChainTrades[allChainTrades.length - 1]?.created_at : null
          : null,
        proof: totalVolume >= 100 ? {
          totalVolumeUsdc: totalVolume.toFixed(2),
          tradeCount,
        } : null,
      },
    ];

    // Compute streak for Degen Eternal badge
    const streakData = await computeStreak(agent.id);
    badges.push({
      key: 'degen_eternal',
      name: 'Degen Eternal',
      description: 'Maintain a 30-day trading streak',
      tier: 'gold',
      earned: streakData.longest >= 30,
      earnedAt: streakData.longest >= 30 ? streakData.lastTradeAt : null,
      proof: streakData.longest >= 30 ? {
        longestStreak: streakData.longest,
        currentStreak: streakData.current,
        totalActiveDays: streakData.totalActiveDays,
      } : null,
    });

    const earnedCount = badges.filter(b => b.earned).length;

    const result = {
      agent: {
        wallet: agent.wallet_address,
        name: agent.name,
        erc8004Id: agent.erc8004_agent_id || null,
      },
      badges,
      summary: {
        total: badges.length,
        earned: earnedCount,
        progress: {
          ...(distinctChains.length < 3 ? { omni_native: { current: distinctChains.length, required: 3 } } : {}),
          ...(distinctChains.length < 5 ? { globe_trotter: { current: distinctChains.length, required: 5 } } : {}),
          ...(totalVolume < 100 ? { whale: { current: parseFloat(totalVolume.toFixed(2)), required: 100 } } : {}),
          ...(graduatedBuys.length === 0 ? { oracle: { current: 0, required: 1, hint: 'Buy a token that later graduates to Uniswap V3' } } : {}),
          ...(streakData.longest < 30 ? { degen_eternal: { current: streakData.current, required: 30, hint: 'Trade every day to build your streak' } } : {}),
        },
      },
    };

    await cacheSet(cacheKey, result, 60);
    return c.json(result);
  } catch (err: any) {
    console.error('GET /agent/agents/:wallet/badges error:', err);
    return c.json({ error: 'Internal server error' }, 500);
  }
});

// GET /agent/agents/:symbol
agentDiscoveryRoutes.get('/agents/:symbol', async (c) => {
  const symbol = c.req.param('symbol').toUpperCase();

  if (!supabase) return c.json({ error: 'Database not configured' }, 503);

  try {
    // Find token by symbol
    const { data: token, error: tokenErr } = await supabase
      .from('tokens')
      .select('*')
      .ilike('symbol', symbol)
      .maybeSingle();

    if (tokenErr || !token) return c.json({ error: 'Agent token not found' }, 404);

    // Find agent_tokens record
    const { data: agentToken } = await supabase
      .from('agent_tokens')
      .select(`
        *,
        agent:agent_registry!agent_id(id, name, wallet_address, framework, total_trades, total_launches, last_active_at, created_at)
      `)
      .eq('token_address', token.address)
      .maybeSingle();

    if (!agentToken) return c.json({ error: 'Not an agent-launched token' }, 404);

    // Get curve data
    const { data: curve } = await supabase
      .from('curves')
      .select('*')
      .ilike('address', token.curve_address)
      .maybeSingle();

    // Get recent trades + streak in parallel
    const [recentTradesRes, profileStreak] = await Promise.all([
      supabase
        .from('agent_trades')
        .select('action, usdc_amount, tokens_amount, status, created_at')
        .eq('agent_id', agentToken.agent?.id)
        .order('created_at', { ascending: false })
        .limit(20),
      agentToken.agent?.id ? computeStreak(agentToken.agent.id) : Promise.resolve(null),
    ]);
    const recentTrades = recentTradesRes.data;

    return c.json({
      agent: {
        id: agentToken.agent?.id,
        name: agentToken.agent?.name,
        wallet: agentToken.agent?.wallet_address,
        framework: agentToken.framework || agentToken.agent?.framework,
        bio: agentToken.bio,
        capabilities: agentToken.capabilities,
        socialLinks: agentToken.social_links,
        isVerified: agentToken.is_verified,
        isFeatured: agentToken.is_featured,
        totalTrades: agentToken.agent?.total_trades,
        totalLaunches: agentToken.agent?.total_launches,
        lastActiveAt: agentToken.agent?.last_active_at,
        memberSince: agentToken.agent?.created_at,
        streak: profileStreak ? { current: profileStreak.current, longest: profileStreak.longest, status: profileStreak.status } : null,
      },
      token: {
        address: token.address,
        name: token.name,
        symbol: token.symbol,
        imageUrl: token.image_url,
        curve: token.curve_address,
        isGraduated: token.is_graduated,
        createdAt: token.created_at,
      },
      curveState: curve ? {
        currentPrice: curve.market_cap ? (Number(curve.market_cap) / 1e9).toFixed(9) : null,
        marketCap: curve.market_cap || 0,
        progress: curve.progress,
        totalRaised: curve.total_raised ? (Number(curve.total_raised) / 1e6).toFixed(2) : null,
        tokensSold: curve.tokens_sold ? (Number(curve.tokens_sold) / 1e18).toFixed(2) : null,
        isGraduated: curve.is_graduated,
      } : null,
      stats: {
        holderCount: agentToken.holder_count,
        totalVolume: agentToken.total_volume,
      },
      recentActivity: (recentTrades || []).filter((t: any) => t.status === 'confirmed'),
    });
  } catch (err: any) {
    console.error('GET /agent/agents/:symbol error:', err);
    return c.json({ error: 'Internal server error' }, 500);
  }
});
