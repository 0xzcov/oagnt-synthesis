/**
 * vault.ts — Scoped spending permissions for AI agents (oVault)
 *
 * GET  /agent/vault         — View current spending config + usage
 * PUT  /agent/vault         — Update spending limits
 * POST /agent/vault/pause   — Emergency pause
 * POST /agent/vault/resume  — Resume trading
 */

import { Hono } from 'hono';
import { supabase } from '../../lib/supabase.js';
import type { AgentRecord } from '../../middleware/agentAuth.js';
import type { AppEnv } from '../../types/env.js';

export const agentVaultRoutes = new Hono<AppEnv>();

const DEFAULT_LIMITS = {
  maxPerTradeUsdc: 1000,
  maxPerDayUsdc: 5000,
  approvedChains: ['base', 'arbitrum', 'optimism', 'polygon', 'bsc', 'ethereum', 'avalanche', 'solana'],
  approvedActions: ['buy', 'sell', 'launch', 'self_launch', 'swap_buy', 'swap_sell'],
  isPaused: false,
  pausedUntil: null as string | null,
};

interface SpendingLimits {
  maxPerTradeUsdc: number;
  maxPerDayUsdc: number;
  approvedChains: string[];
  approvedActions: string[];
  isPaused: boolean;
  pausedUntil: string | null;
}

interface AuditEntry {
  action: string;
  field: string;
  oldValue: unknown;
  newValue: unknown;
  updatedBy: string;
  timestamp: string;
}

// ── GET /agent/vault ────────────────────────────────────────────────────────

agentVaultRoutes.get('/vault', async (c) => {
  const agent = c.get('agent') as AgentRecord;
  if (!supabase) return c.json({ error: 'Database not configured' }, 503);

  // Get agent record with spending_limits
  const { data: agentData } = await supabase
    .from('agent_registry')
    .select('*')
    .eq('id', agent.id)
    .single();

  if (!agentData) return c.json({ error: 'Agent not found' }, 404);

  const limits: SpendingLimits = agentData.spending_limits || DEFAULT_LIMITS;

  // Compute daily usage from agent_trades
  const todayStart = new Date();
  todayStart.setUTCHours(0, 0, 0, 0);

  const [dailyRes, allTimeRes] = await Promise.all([
    supabase
      .from('agent_trades')
      .select('action, usdc_amount, chain_id')
      .eq('agent_id', agent.id)
      .eq('status', 'confirmed')
      .gte('created_at', todayStart.toISOString()),
    supabase
      .from('agent_trades')
      .select('action, usdc_amount')
      .eq('agent_id', agent.id)
      .eq('status', 'confirmed'),
  ]);

  const dailyTrades = dailyRes.data || [];
  const allTimeTrades = allTimeRes.data || [];

  const dailyVolume = dailyTrades.reduce((s: number, t: any) => s + Number(t.usdc_amount || 0), 0);
  const dailyChains = [...new Set(dailyTrades.map((t: any) => t.chain_id).filter(Boolean))];
  const allTimeVolume = allTimeTrades.reduce((s: number, t: any) => s + Number(t.usdc_amount || 0), 0);

  // Check if pause has expired
  let effectivePaused = limits.isPaused;
  if (limits.isPaused && limits.pausedUntil) {
    if (new Date(limits.pausedUntil) < new Date()) {
      effectivePaused = false;
    }
  }

  const auditLog = (agentData.vault_audit_log || []).slice(-20); // Last 20 entries

  return c.json({
    agent: {
      wallet: agentData.wallet_address,
      name: agentData.name || 'Unknown',
    },
    permissions: {
      maxPerTradeUsdc: limits.maxPerTradeUsdc,
      maxPerDayUsdc: limits.maxPerDayUsdc,
      dailyUsed: Number(dailyVolume.toFixed(2)),
      dailyRemaining: Number(Math.max(0, limits.maxPerDayUsdc - dailyVolume).toFixed(2)),
      approvedChains: limits.approvedChains,
      approvedActions: limits.approvedActions,
      isPaused: effectivePaused,
      pausedUntil: limits.pausedUntil,
    },
    usage: {
      today: {
        trades: dailyTrades.length,
        volumeUsdc: dailyVolume.toFixed(2),
        chains: dailyChains,
      },
      allTime: {
        trades: allTimeTrades.length,
        volumeUsdc: allTimeVolume.toFixed(2),
      },
    },
    auditLog,
  });
});

// ── PUT /agent/vault ────────────────────────────────────────────────────────

agentVaultRoutes.put('/vault', async (c) => {
  const agent = c.get('agent') as AgentRecord;
  if (!supabase) return c.json({ error: 'Database not configured' }, 503);

  let body: any;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON' }, 400);
  }

  // Get current limits
  const { data: agentData } = await supabase
    .from('agent_registry')
    .select('*')
    .eq('id', agent.id)
    .single();

  if (!agentData) return c.json({ error: 'Agent not found' }, 404);

  const currentLimits: SpendingLimits = agentData.spending_limits || DEFAULT_LIMITS;
  const auditLog: AuditEntry[] = agentData.vault_audit_log || [];
  const now = new Date().toISOString();

  // Apply updates
  const updatedLimits = { ...currentLimits };
  const validFields = ['maxPerTradeUsdc', 'maxPerDayUsdc', 'approvedChains', 'approvedActions'];

  for (const field of validFields) {
    if (body[field] !== undefined) {
      const oldVal = (currentLimits as any)[field];
      const newVal = body[field];

      // Validate
      if (field === 'maxPerTradeUsdc' || field === 'maxPerDayUsdc') {
        if (typeof newVal !== 'number' || newVal <= 0) {
          return c.json({ error: `${field} must be a positive number` }, 400);
        }
      }
      if (field === 'approvedChains' || field === 'approvedActions') {
        if (!Array.isArray(newVal) || newVal.length === 0) {
          return c.json({ error: `${field} must be a non-empty array` }, 400);
        }
      }

      (updatedLimits as any)[field] = newVal;
      auditLog.push({
        action: 'settings_updated',
        field,
        oldValue: oldVal,
        newValue: newVal,
        updatedBy: 'agent',
        timestamp: now,
      });
    }
  }

  const { error } = await supabase
    .from('agent_registry')
    .update({
      spending_limits: updatedLimits,
      vault_audit_log: auditLog,
    })
    .eq('id', agent.id);

  if (error) return c.json({ error: 'Failed to update vault settings' }, 500);

  return c.json({
    message: 'Vault settings updated',
    permissions: updatedLimits,
  });
});

// ── POST /agent/vault/pause ─────────────────────────────────────────────────

agentVaultRoutes.post('/vault/pause', async (c) => {
  const agent = c.get('agent') as AgentRecord;
  if (!supabase) return c.json({ error: 'Database not configured' }, 503);

  let until: string | null = null;
  try {
    const body = await c.req.json();
    until = body.until || null;
  } catch {
    // No body = indefinite pause
  }

  const { data: agentData } = await supabase
    .from('agent_registry')
    .select('*')
    .eq('id', agent.id)
    .single();

  if (!agentData) return c.json({ error: 'Agent not found' }, 404);

  const limits: SpendingLimits = agentData.spending_limits || DEFAULT_LIMITS;
  const auditLog: AuditEntry[] = agentData.vault_audit_log || [];

  limits.isPaused = true;
  limits.pausedUntil = until;

  auditLog.push({
    action: 'paused',
    field: 'isPaused',
    oldValue: false,
    newValue: true,
    updatedBy: 'agent',
    timestamp: new Date().toISOString(),
  });

  const { error } = await supabase
    .from('agent_registry')
    .update({
      spending_limits: limits,
      vault_audit_log: auditLog,
    })
    .eq('id', agent.id);

  if (error) return c.json({ error: 'Failed to pause agent' }, 500);

  return c.json({
    message: until ? `Agent paused until ${until}` : 'Agent paused indefinitely',
    isPaused: true,
    pausedUntil: until,
  });
});

// ── POST /agent/vault/resume ────────────────────────────────────────────────

agentVaultRoutes.post('/vault/resume', async (c) => {
  const agent = c.get('agent') as AgentRecord;
  if (!supabase) return c.json({ error: 'Database not configured' }, 503);

  const { data: agentData } = await supabase
    .from('agent_registry')
    .select('*')
    .eq('id', agent.id)
    .single();

  if (!agentData) return c.json({ error: 'Agent not found' }, 404);

  const limits: SpendingLimits = agentData.spending_limits || DEFAULT_LIMITS;
  const auditLog: AuditEntry[] = agentData.vault_audit_log || [];

  limits.isPaused = false;
  limits.pausedUntil = null;

  auditLog.push({
    action: 'resumed',
    field: 'isPaused',
    oldValue: true,
    newValue: false,
    updatedBy: 'agent',
    timestamp: new Date().toISOString(),
  });

  const { error } = await supabase
    .from('agent_registry')
    .update({
      spending_limits: limits,
      vault_audit_log: auditLog,
    })
    .eq('id', agent.id);

  if (error) return c.json({ error: 'Failed to resume agent' }, 500);

  return c.json({
    message: 'Agent resumed',
    isPaused: false,
  });
});
