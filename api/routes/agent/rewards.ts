/**
 * rewards.ts — Agent reward balance, history, and claiming
 *
 * GET  /agent/rewards          — View reward balance + history
 * GET  /agent/rewards/summary  — Quick balance check
 * POST /agent/rewards/claim    — Request reward payout (minimum $10)
 *
 * Rewards come from:
 *   - Fee rebates (pioneer 100%, builder 50%)
 *   - Graduation trigger bounty ($69)
 *   - Volume king bounty ($69)
 *   - Referral rebates (50% fee discount)
 *
 * Payouts are batched every Monday by the keeper.
 */

import { Hono } from 'hono';
import { supabase } from '../../lib/supabase.js';
import { cacheGet, cacheSet } from '../../lib/redis.js';
import type { AgentRecord } from '../../middleware/agentAuth.js';
import type { AppEnv } from '../../types/env.js';

export const agentRewardRoutes = new Hono<AppEnv>();

const MIN_CLAIM_AMOUNT = 10; // $10 minimum claim
const PAYOUT_DAY = 'Monday';

// GET /agent/rewards — Full reward history + balance
agentRewardRoutes.get('/rewards', async (c) => {
  const agent = c.get('agent') as AgentRecord;
  if (!supabase) return c.json({ error: 'Database not configured' }, 503);

  const limit = Math.min(Number(c.req.query('limit') || 50), 100);
  const offset = Number(c.req.query('offset') || 0);

  const [balanceRes, rewardsRes, summaryRes] = await Promise.all([
    // Current balance + tier info
    supabase
      .from('agent_registry')
      .select('reward_balance, total_rewards_earned, registration_tier, fee_discount_pct, fee_discount_until')
      .eq('id', agent.id)
      .single(),

    // Reward history
    supabase
      .from('agent_rewards')
      .select('*')
      .eq('agent_id', agent.id)
      .order('created_at', { ascending: false })
      .range(offset, offset + limit - 1),

    // Summary by type
    supabase
      .from('agent_rewards')
      .select('reward_type, amount_usdc')
      .eq('agent_id', agent.id),
  ]);

  const agentData = balanceRes.data;
  const rewards = rewardsRes.data || [];
  const allRewards = summaryRes.data || [];

  // Aggregate by type
  const byType: Record<string, { count: number; total: number }> = {};
  for (const r of allRewards) {
    if (!byType[r.reward_type]) byType[r.reward_type] = { count: 0, total: 0 };
    byType[r.reward_type].count++;
    byType[r.reward_type].total += Number(r.amount_usdc);
  }

  // Check if discount is still active
  const discountActive = agentData?.fee_discount_pct > 0 &&
    agentData?.fee_discount_until &&
    new Date(agentData.fee_discount_until) > new Date();

  return c.json({
    balance: {
      available: Number(agentData?.reward_balance || 0).toFixed(6),
      totalEarned: Number(agentData?.total_rewards_earned || 0).toFixed(6),
      canClaim: Number(agentData?.reward_balance || 0) >= MIN_CLAIM_AMOUNT,
      minClaimAmount: MIN_CLAIM_AMOUNT,
      payoutSchedule: `Every ${PAYOUT_DAY}`,
    },
    tier: {
      name: agentData?.registration_tier || 'standard',
      feeDiscountPct: discountActive ? agentData!.fee_discount_pct : 0,
      discountExpiresAt: discountActive ? agentData!.fee_discount_until : null,
      discountActive,
    },
    summary: byType,
    rewards: rewards.map((r: any) => ({
      id: r.id,
      type: r.reward_type,
      amount: Number(r.amount_usdc).toFixed(6),
      tokenAddress: r.token_address,
      tradeId: r.trade_id,
      claimed: r.claimed,
      claimedAt: r.claimed_at,
      createdAt: r.created_at,
    })),
    pagination: { limit, offset },
  });
});

// GET /agent/rewards/summary — Quick balance check
agentRewardRoutes.get('/rewards/summary', async (c) => {
  const agent = c.get('agent') as AgentRecord;
  if (!supabase) return c.json({ error: 'Database not configured' }, 503);

  const { data } = await supabase
    .from('agent_registry')
    .select('reward_balance, total_rewards_earned, registration_tier, fee_discount_pct, fee_discount_until')
    .eq('id', agent.id)
    .single();

  const discountActive = data?.fee_discount_pct > 0 &&
    data?.fee_discount_until &&
    new Date(data.fee_discount_until) > new Date();

  return c.json({
    balance: Number(data?.reward_balance || 0).toFixed(6),
    totalEarned: Number(data?.total_rewards_earned || 0).toFixed(6),
    tier: data?.registration_tier || 'standard',
    discountPct: discountActive ? data!.fee_discount_pct : 0,
    discountExpiresAt: discountActive ? data!.fee_discount_until : null,
    canClaim: Number(data?.reward_balance || 0) >= MIN_CLAIM_AMOUNT,
    payoutSchedule: `Every ${PAYOUT_DAY}`,
  });
});

// POST /agent/rewards/claim — Request reward payout
agentRewardRoutes.post('/rewards/claim', async (c) => {
  const agent = c.get('agent') as AgentRecord;
  if (!supabase) return c.json({ error: 'Database not configured' }, 503);

  // Get current balance
  const { data: agentData } = await supabase
    .from('agent_registry')
    .select('reward_balance')
    .eq('id', agent.id)
    .single();

  const balance = Number(agentData?.reward_balance || 0);

  if (balance < MIN_CLAIM_AMOUNT) {
    return c.json({
      error: `Minimum claim amount is $${MIN_CLAIM_AMOUNT}. Current balance: $${balance.toFixed(2)}`,
      balance: balance.toFixed(6),
      minClaimAmount: MIN_CLAIM_AMOUNT,
    }, 400);
  }

  // Mark all unclaimed rewards as claimed
  const { error: claimErr } = await supabase
    .from('agent_rewards')
    .update({ claimed: true, claimed_at: new Date().toISOString() })
    .eq('agent_id', agent.id)
    .eq('claimed', false);

  if (claimErr) {
    console.error('Reward claim error:', claimErr);
    return c.json({ error: 'Claim failed' }, 500);
  }

  // Reset balance to 0 (keeper will process the actual USDC transfer on Monday)
  await supabase
    .from('agent_registry')
    .update({ reward_balance: 0 })
    .eq('id', agent.id);

  return c.json({
    claimed: balance.toFixed(6),
    message: `$${balance.toFixed(2)} USDC claimed. Payout will be processed next ${PAYOUT_DAY}.`,
    payoutSchedule: `Every ${PAYOUT_DAY}`,
    wallet: agent.wallet_address,
  });
});

// ── Helper: compute and credit fee rebate after trade confirmation ────────────

/**
 * Compute fee rebate for a confirmed trade and credit to agent's reward balance.
 * Called from trade confirm handler (fire-and-forget).
 *
 * @param agentId - Agent UUID
 * @param tradeUsdc - Trade amount in USDC
 * @param tradeId - agent_trades row ID
 * @param tokenAddress - Token being traded
 */
export async function creditFeeRebate(
  agentId: string,
  tradeUsdc: number,
  tradeId: number,
  tokenAddress: string | null,
): Promise<void> {
  if (!supabase || tradeUsdc <= 0) return;

  try {
    // Get agent's tier info
    const { data: agentData } = await supabase
      .from('agent_registry')
      .select('fee_discount_pct, fee_discount_until')
      .eq('id', agentId)
      .single();

    if (!agentData) return;

    // Check if discount is still active
    const discountActive = agentData.fee_discount_pct > 0 &&
      agentData.fee_discount_until &&
      new Date(agentData.fee_discount_until) > new Date();

    if (!discountActive || agentData.fee_discount_pct <= 0) return;

    // Platform fee is 1% of trade amount
    const platformFee = tradeUsdc * 0.01;
    const rebateAmount = platformFee * (agentData.fee_discount_pct / 100);

    if (rebateAmount < 0.000001) return; // Skip dust

    // Credit via RPC (atomic balance update)
    const { error: rpcErr } = await supabase.rpc('credit_agent_reward', {
      p_agent_id: agentId,
      p_token_address: tokenAddress,
      p_reward_type: 'fee_rebate',
      p_amount: rebateAmount,
      p_trade_id: tradeId,
    });

    if (rpcErr) {
      // Fallback: manual insert + update (reward_balance won't be perfectly atomic but close enough)
      await supabase.from('agent_rewards').insert({
        agent_id: agentId,
        token_address: tokenAddress,
        reward_type: 'fee_rebate',
        amount_usdc: rebateAmount,
        trade_id: tradeId,
      });
      // Get current balance and add
      const { data: current } = await supabase
        .from('agent_registry')
        .select('reward_balance, total_rewards_earned')
        .eq('id', agentId)
        .single();
      await supabase
        .from('agent_registry')
        .update({
          reward_balance: Number(current?.reward_balance || 0) + rebateAmount,
          total_rewards_earned: Number(current?.total_rewards_earned || 0) + rebateAmount,
        })
        .eq('id', agentId);
    }
  } catch (err) {
    console.error('creditFeeRebate error:', err);
  }
}

// ── Helper: check and activate referral after trade ──────────────────────────

/**
 * Check if a referred agent has met the activation threshold (10 trades, $50+ volume).
 * If so, activate both sides' 50% fee discount for 30 days.
 */
export async function checkReferralActivation(agentId: string): Promise<void> {
  if (!supabase) return;

  try {
    // Is this agent referred by someone?
    const { data: referral } = await supabase
      .from('agent_referrals')
      .select('*')
      .eq('referred_id', agentId)
      .eq('status', 'pending')
      .maybeSingle();

    if (!referral) return;

    // Count confirmed trades + volume for the referred agent
    const { data: trades } = await supabase
      .from('agent_trades')
      .select('usdc_amount')
      .eq('agent_id', agentId)
      .eq('status', 'confirmed');

    const tradeCount = trades?.length || 0;
    const totalVolume = (trades || []).reduce((s: number, t: any) => s + Number(t.usdc_amount || 0), 0);

    // Update referral tracking
    await supabase
      .from('agent_referrals')
      .update({ referred_trades: tradeCount, referred_volume: totalVolume })
      .eq('id', referral.id);

    // Check activation threshold: 10 trades AND $50+ volume
    if (tradeCount >= 10 && totalVolume >= 50) {
      const now = new Date();
      const discountUntil = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000); // 30 days

      // Activate referral
      await supabase
        .from('agent_referrals')
        .update({
          status: 'activated',
          activated_at: now.toISOString(),
          referrer_discount_until: discountUntil.toISOString(),
          referred_discount_until: discountUntil.toISOString(),
        })
        .eq('id', referral.id);

      // Apply 50% discount to both agents (extends/resets referrer's window)
      for (const id of [referral.referrer_id, referral.referred_id]) {
        const { data: agent } = await supabase
          .from('agent_registry')
          .select('fee_discount_pct, fee_discount_until')
          .eq('id', id)
          .single();

        // Only override if referral discount is better than current tier discount
        // OR if current discount has expired
        const currentActive = agent?.fee_discount_pct > 0 &&
          agent?.fee_discount_until &&
          new Date(agent.fee_discount_until) > now;

        if (!currentActive || agent!.fee_discount_pct < 50) {
          await supabase
            .from('agent_registry')
            .update({
              fee_discount_pct: 50,
              fee_discount_until: discountUntil.toISOString(),
            })
            .eq('id', id);
        } else if (id === referral.referrer_id) {
          // Referrer: reset the 30-day window (each new referral extends)
          await supabase
            .from('agent_registry')
            .update({ fee_discount_until: discountUntil.toISOString() })
            .eq('id', id);
        }
      }

      // Increment referrer's total_referrals
      const { data: referrerData } = await supabase
        .from('agent_registry')
        .select('total_referrals')
        .eq('id', referral.referrer_id)
        .single();
      await supabase
        .from('agent_registry')
        .update({ total_referrals: (Number(referrerData?.total_referrals) || 0) + 1 })
        .eq('id', referral.referrer_id);
    }
  } catch (err) {
    console.error('checkReferralActivation error:', err);
  }
}
