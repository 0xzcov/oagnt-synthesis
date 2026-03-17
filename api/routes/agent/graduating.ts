/**
 * graduating.ts — Tokens close to graduation
 *
 * GET /agent/graduating — Tokens with progress > threshold, sorted desc
 */

import { Hono } from 'hono';
import { supabase } from '../../lib/supabase.js';
import { cacheGet, cacheSet } from '../../lib/redis.js';

export const agentGraduatingRoutes = new Hono();

agentGraduatingRoutes.get('/', async (c) => {
  if (!supabase) return c.json({ error: 'Database not configured' }, 503);

  const limit = Math.min(Number(c.req.query('limit') || 20), 100);
  const offset = Number(c.req.query('offset') || 0);
  const threshold = Math.min(Math.max(Number(c.req.query('threshold') || 80), 0), 100);

  const cacheKey = `agent:graduating:${threshold}:${limit}:${offset}`;
  const cached = await cacheGet(cacheKey);
  if (cached) return c.json(cached);

  try {
    // Try materialized view first
    if (threshold === 80) {
      const { data, error } = await supabase
        .from('mv_graduating_soon')
        .select('*')
        .range(offset, offset + limit - 1);

      if (!error && data && data.length > 0) {
        const result = {
          total: data.length,
          threshold,
          tokens: data.map(formatToken),
        };
        await cacheSet(cacheKey, result, 15);
        return c.json(result);
      }
    }

    // Fallback: graduating_soon view
    const { data, error } = await supabase
      .from('graduating_soon')
      .select('*')
      .range(offset, offset + limit - 1);

    if (!error && data) {
      const result = { total: data.length, threshold, tokens: data.map(formatToken) };
      await cacheSet(cacheKey, result, 15);
      return c.json(result);
    }

    // Direct query
    const { data: curves, error: curveErr } = await supabase
      .from('curves')
      .select('*')
      .gt('progress', threshold)
      .eq('is_graduated', false)
      .order('progress', { ascending: false })
      .range(offset, offset + limit - 1);

    if (curveErr) throw curveErr;
    if (!curves || curves.length === 0) return c.json({ total: 0, threshold, tokens: [] });

    const curveAddrs = curves.map((cv: any) => cv.address);
    const { data: tokens } = await supabase.from('tokens').select('*').in('curve_address', curveAddrs);
    const tokenMap = new Map((tokens || []).map((t: any) => [t.curve_address, t]));

    const results = curves
      .map((cv: any) => {
        const tok = tokenMap.get(cv.address);
        if (!tok) return null;
        return {
          address: tok.address,
          name: tok.name,
          symbol: tok.symbol,
          imageUrl: tok.image_url,
          curve: cv.address,
          progress: Number(cv.progress),
          marketCap: cv.market_cap,
          totalRaised: cv.total_raised,
          currentPrice: cv.current_price,
        };
      })
      .filter(Boolean);

    const result = { total: results.length, threshold, tokens: results };
    await cacheSet(cacheKey, result, 15);
    return c.json(result);
  } catch (err: any) {
    console.error('GET /agent/graduating error:', err);
    return c.json({ error: 'Internal server error' }, 500);
  }
});

function formatToken(t: any) {
  return {
    address: t.address || t.ca,
    name: t.name,
    symbol: t.symbol,
    imageUrl: t.image_url,
    curve: t.curve_address,
    progress: Number(t.progress),
    marketCap: t.market_cap,
    totalRaised: t.total_raised,
    currentPrice: t.current_price,
    estHoursToGraduation: t.est_hours_to_graduation != null ? Number(t.est_hours_to_graduation) : null,
    usdcPerHour: t.usdc_per_hour != null ? Number(t.usdc_per_hour) : null,
  };
}
