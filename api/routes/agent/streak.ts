/**
 * streak.ts — oStreak: Daily Trading Streak System
 *
 * GET /agent/agents/:wallet/streak — Agent trading streak data
 *
 * Computes consecutive calendar days (UTC) with confirmed trades.
 * No new tables — computed from agent_trades timestamps.
 */

import { Hono } from 'hono';
import { supabase } from '../../lib/supabase.js';
import { cacheGet, cacheSet } from '../../lib/redis.js';

export const agentStreakRoutes = new Hono();

// ── Types ────────────────────────────────────────────────────────────────────

interface StreakTier {
  level: number;
  name: string;
  minDays: number;
}

const STREAK_TIERS: StreakTier[] = [
  { level: 0, name: 'Inactive', minDays: 0 },
  { level: 1, name: 'Spark', minDays: 1 },
  { level: 2, name: 'Flame', minDays: 3 },
  { level: 3, name: 'Fire', minDays: 7 },
  { level: 4, name: 'Blaze', minDays: 14 },
  { level: 5, name: 'Inferno', minDays: 30 },
];

const DEGEN_ETERNAL_THRESHOLD = 30;

function getStreakTier(days: number): StreakTier {
  for (let i = STREAK_TIERS.length - 1; i >= 0; i--) {
    if (days >= STREAK_TIERS[i].minDays) return STREAK_TIERS[i];
  }
  return STREAK_TIERS[0];
}

function getNextTier(days: number): StreakTier | null {
  const current = getStreakTier(days);
  const nextIdx = STREAK_TIERS.findIndex(t => t.level === current.level) + 1;
  return nextIdx < STREAK_TIERS.length ? STREAK_TIERS[nextIdx] : null;
}

// ── UTC date helpers ─────────────────────────────────────────────────────────

function toUTCDateStr(d: Date): string {
  return d.toISOString().slice(0, 10); // "2026-03-15"
}

function todayUTC(): string {
  return toUTCDateStr(new Date());
}

function yesterdayUTC(): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - 1);
  return toUTCDateStr(d);
}

function addDays(dateStr: string, days: number): string {
  const d = new Date(dateStr + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return toUTCDateStr(d);
}

function daysBetween(a: string, b: string): number {
  const da = new Date(a + 'T00:00:00Z').getTime();
  const db = new Date(b + 'T00:00:00Z').getTime();
  return Math.round(Math.abs(da - db) / (24 * 60 * 60 * 1000));
}

// ── Core streak computation ──────────────────────────────────────────────────

export interface StreakResult {
  current: number;
  longest: number;
  totalActiveDays: number;
  lastTradeAt: string | null;
  todayTraded: boolean;
  status: 'active' | 'at_risk' | 'broken' | 'new';
}

export async function computeStreak(agentId: string): Promise<StreakResult> {
  if (!supabase) return { current: 0, longest: 0, totalActiveDays: 0, lastTradeAt: null, todayTraded: false, status: 'new' };

  // Get all confirmed trade timestamps
  const { data: trades } = await supabase
    .from('agent_trades')
    .select('created_at')
    .eq('agent_id', agentId)
    .eq('status', 'confirmed')
    .order('created_at', { ascending: false });

  if (!trades || trades.length === 0) {
    return { current: 0, longest: 0, totalActiveDays: 0, lastTradeAt: null, todayTraded: false, status: 'new' };
  }

  // Get distinct UTC dates, sorted descending
  const dateSet = new Set<string>();
  for (const t of trades) {
    dateSet.add(toUTCDateStr(new Date(t.created_at)));
  }
  const dates = [...dateSet].sort().reverse(); // Most recent first
  const totalActiveDays = dates.length;
  const lastTradeAt = trades[0].created_at;
  const today = todayUTC();
  const yesterday = yesterdayUTC();
  const todayTraded = dates[0] === today;

  // Compute current streak
  // Start from the most recent trade date. If it's today or yesterday, streak is alive.
  let current = 0;
  const startDate = dates[0];

  if (startDate === today || startDate === yesterday) {
    // Streak is alive — count consecutive days backward
    let expectedDate = startDate;
    for (const date of dates) {
      if (date === expectedDate) {
        current++;
        expectedDate = addDays(expectedDate, -1);
      } else if (date < expectedDate) {
        // Gap found — streak broken at this point
        break;
      }
      // date > expectedDate means duplicate or future, skip
    }
  }
  // If most recent trade was 2+ days ago, current streak = 0

  // Compute longest streak ever
  let longest = 0;
  let runLength = 1;
  for (let i = 1; i < dates.length; i++) {
    // dates are sorted descending, so dates[i] should be 1 day before dates[i-1]
    if (daysBetween(dates[i], dates[i - 1]) === 1) {
      runLength++;
    } else {
      longest = Math.max(longest, runLength);
      runLength = 1;
    }
  }
  longest = Math.max(longest, runLength, current);

  // Determine status
  let status: StreakResult['status'];
  if (current === 0 && totalActiveDays === 0) {
    status = 'new';
  } else if (current === 0) {
    status = 'broken';
  } else if (todayTraded) {
    status = 'active';
  } else {
    status = 'at_risk'; // Last trade was yesterday, haven't traded today
  }

  return { current, longest, totalActiveDays, lastTradeAt, todayTraded, status };
}

// ── Daily history helper ─────────────────────────────────────────────────────

async function getDailyHistory(agentId: string, limit = 30): Promise<{ date: string; trades: number; volumeUsdc: string }[]> {
  if (!supabase) return [];

  const since = new Date();
  since.setUTCDate(since.getUTCDate() - limit);

  const { data: trades } = await supabase
    .from('agent_trades')
    .select('created_at, usdc_amount')
    .eq('agent_id', agentId)
    .eq('status', 'confirmed')
    .gte('created_at', since.toISOString())
    .order('created_at', { ascending: false });

  if (!trades || trades.length === 0) return [];

  // Group by UTC date
  const dayMap = new Map<string, { trades: number; volume: number }>();
  for (const t of trades) {
    const date = toUTCDateStr(new Date(t.created_at));
    const entry = dayMap.get(date) || { trades: 0, volume: 0 };
    entry.trades++;
    entry.volume += Number(t.usdc_amount || 0);
    dayMap.set(date, entry);
  }

  return [...dayMap.entries()]
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([date, data]) => ({
      date,
      trades: data.trades,
      volumeUsdc: data.volume.toFixed(2),
    }));
}

// ── GET /agent/agents/:wallet/streak ─────────────────────────────────────────

agentStreakRoutes.get('/agents/:wallet/streak', async (c) => {
  const wallet = c.req.param('wallet');
  if (!supabase) return c.json({ error: 'Database not configured' }, 503);
  if (!wallet.startsWith('0x') || wallet.length < 10) return c.notFound();

  const cacheKey = `agent:streak:${wallet.toLowerCase()}`;
  const cached = await cacheGet(cacheKey);
  if (cached) return c.json(cached);

  try {
    const { data: agent } = await supabase
      .from('agent_registry')
      .select('id, name, wallet_address')
      .ilike('wallet_address', wallet)
      .maybeSingle();

    if (!agent) return c.json({ error: 'Agent not found' }, 404);

    const [streak, history] = await Promise.all([
      computeStreak(agent.id),
      getDailyHistory(agent.id),
    ]);

    const tier = getStreakTier(streak.current);
    const next = getNextTier(streak.current);
    const today = todayUTC();
    const tomorrowMidnight = new Date(today + 'T00:00:00Z');
    tomorrowMidnight.setUTCDate(tomorrowMidnight.getUTCDate() + 1);

    const result = {
      agent: {
        wallet: agent.wallet_address,
        name: agent.name,
      },
      streak: {
        current: streak.current,
        tier: tier.name,
        tierLevel: tier.level,
        longestEver: streak.longest,
        totalActiveDays: streak.totalActiveDays,
        lastTradeAt: streak.lastTradeAt,
        todayTraded: streak.todayTraded,
        expiresAt: streak.current > 0 ? tomorrowMidnight.toISOString() : null,
        status: streak.status,
      },
      history,
      nextTier: next ? {
        name: next.name,
        daysRequired: next.minDays,
        daysRemaining: Math.max(0, next.minDays - streak.current),
      } : null,
      badges: {
        degenEternal: {
          name: 'Degen Eternal',
          description: 'Maintain a 30-day trading streak',
          progress: Math.min(streak.current, DEGEN_ETERNAL_THRESHOLD),
          required: DEGEN_ETERNAL_THRESHOLD,
          earned: streak.longest >= DEGEN_ETERNAL_THRESHOLD,
        },
      },
    };

    await cacheSet(cacheKey, result, 30);
    return c.json(result);
  } catch (err: any) {
    console.error('GET /agent/agents/:wallet/streak error:', err);
    return c.json({ error: 'Internal server error' }, 500);
  }
});
