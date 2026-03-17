/**
 * portfolio.ts — Agent portfolio tracking
 *
 * GET /agent/portfolio — Aggregate positions, cost basis, PnL for agent's wallet
 */

import { Hono } from 'hono';
import { supabase } from '../../lib/supabase.js';
import { cacheGet, cacheSet } from '../../lib/redis.js';
import type { AgentRecord } from '../../middleware/agentAuth.js';
import type { AppEnv } from '../../types/env.js';

export const agentPortfolioRoutes = new Hono<AppEnv>();

agentPortfolioRoutes.get('/portfolio', async (c) => {
  const agent = c.get('agent') as AgentRecord;

  if (!supabase) return c.json({ error: 'Database not configured' }, 503);

  const cacheKey = `agent:portfolio:${agent.id}`;
  const cached = await cacheGet(cacheKey);
  if (cached) return c.json(cached);

  try {
    // Get all confirmed trades for this agent
    const { data: trades, error } = await supabase
      .from('agent_trades')
      .select('*')
      .eq('agent_id', agent.id)
      .in('status', ['confirmed', 'submitted'])
      .order('created_at', { ascending: true });

    if (error) throw error;

    if (!trades || trades.length === 0) {
      return c.json({
        wallet: agent.wallet_address,
        positions: [],
        totals: { totalInvested: '0', totalCurrentValue: '0', totalPnl: '0', tradeCount: 0 },
      });
    }

    // Aggregate positions by token/curve
    const positions = new Map<string, {
      tokenAddress: string | null;
      curveAddress: string;
      action: string;
      totalBought: number;
      totalSold: number;
      totalUsdcSpent: number;
      totalUsdcReceived: number;
      tradeCount: number;
      lastTradeAt: string;
    }>();

    for (const trade of trades) {
      const key = trade.curve_address || trade.token_address || 'unknown';
      const pos = positions.get(key) || {
        tokenAddress: trade.token_address,
        curveAddress: trade.curve_address,
        action: trade.action,
        totalBought: 0,
        totalSold: 0,
        totalUsdcSpent: 0,
        totalUsdcReceived: 0,
        tradeCount: 0,
        lastTradeAt: trade.created_at,
      };

      if (trade.action === 'buy' || trade.action === 'cc_buy') {
        pos.totalBought += Number(trade.tokens_amount || 0);
        pos.totalUsdcSpent += Number(trade.usdc_amount || 0);
      } else if (trade.action === 'sell' || trade.action === 'cc_sell') {
        pos.totalSold += Number(trade.tokens_amount || 0);
        pos.totalUsdcReceived += Number(trade.usdc_amount || 0);
      }

      pos.tradeCount++;
      pos.lastTradeAt = trade.created_at;
      positions.set(key, pos);
    }

    // Enrich with current prices from curves table
    const curveAddrs = [...positions.values()].map((p) => p.curveAddress).filter(Boolean);
    let curveMap = new Map();
    if (curveAddrs.length > 0) {
      const { data: curves } = await supabase.from('curves').select('*').in('address', curveAddrs);
      curveMap = new Map((curves || []).map((cv: any) => [cv.address, cv]));
    }

    // Get token names
    const tokenAddrs = [...positions.values()].map((p) => p.tokenAddress).filter(Boolean);
    let tokenMap = new Map();
    if (tokenAddrs.length > 0) {
      const { data: tokens } = await supabase.from('tokens').select('address, name, symbol, image_url').in('address', tokenAddrs);
      tokenMap = new Map((tokens || []).map((t: any) => [t.address, t]));
    }

    let totalInvested = 0;
    let totalCurrentValue = 0;

    const positionList = [...positions.entries()].map(([key, pos]) => {
      const curve = curveMap.get(pos.curveAddress);
      const token = tokenMap.get(pos.tokenAddress);
      const netTokens = pos.totalBought - pos.totalSold;
      const currentPrice = curve ? Number(curve.current_price) : 0;
      const currentValue = netTokens * currentPrice;
      const costBasis = pos.totalUsdcSpent - pos.totalUsdcReceived;
      const pnl = currentValue - costBasis;

      totalInvested += pos.totalUsdcSpent;
      totalCurrentValue += currentValue;

      return {
        curve: pos.curveAddress,
        token: pos.tokenAddress,
        name: token?.name || null,
        symbol: token?.symbol || null,
        imageUrl: token?.image_url || null,
        netTokens: netTokens.toFixed(4),
        costBasis: costBasis.toFixed(6),
        currentValue: currentValue.toFixed(6),
        pnl: pnl.toFixed(6),
        pnlPercent: costBasis > 0 ? ((pnl / costBasis) * 100).toFixed(2) : '0',
        tradeCount: pos.tradeCount,
        lastTradeAt: pos.lastTradeAt,
      };
    });

    const result = {
      wallet: agent.wallet_address,
      positions: positionList,
      totals: {
        totalInvested: totalInvested.toFixed(6),
        totalCurrentValue: totalCurrentValue.toFixed(6),
        totalPnl: (totalCurrentValue - totalInvested).toFixed(6),
        tradeCount: trades.length,
      },
    };

    await cacheSet(cacheKey, result, 30);
    return c.json(result);
  } catch (err: any) {
    console.error('GET /agent/portfolio error:', err);
    return c.json({ error: 'Internal server error' }, 500);
  }
});
