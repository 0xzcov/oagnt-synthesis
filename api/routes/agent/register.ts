/**
 * register.ts — Agent registration via EIP-712 signature
 *
 * POST /agent/register
 *   Verifies EIP-712 signature, generates API key, stores hash.
 *   This is the ONLY agent endpoint without agentAuth middleware.
 */

import { Hono } from 'hono';
import { randomUUID, createHash } from 'crypto';
import { verifyTypedData, getAddress, type Hex } from 'viem';
import { supabase } from '../../lib/supabase.js';

// Tier thresholds and benefits
const TIER_CONFIG = {
  pioneer: { maxAgents: 100, discountPct: 100, durationDays: 60 },
  builder: { maxAgents: 500, discountPct: 50, durationDays: 30 },
  standard: { maxAgents: Infinity, discountPct: 0, durationDays: 0 },
} as const;

export const registerRoutes = new Hono();

const EIP712_DOMAIN = {
  name: 'omni.fun' as const,
  version: '1' as const,
  chainId: 1,
} as const;

const EIP712_TYPES = {
  Action: [
    { name: 'action', type: 'string' },
    { name: 'wallet', type: 'address' },
    { name: 'timestamp', type: 'uint256' },
    { name: 'nonce', type: 'string' },
  ],
} as const;

const MAX_SIGNATURE_AGE_MS = 5 * 60 * 1000;

function isValidEthAddress(addr: string): boolean {
  return /^0x[0-9a-fA-F]{40}$/.test(addr);
}

// POST /agent/register
registerRoutes.post('/register', async (c) => {
  if (!supabase) return c.json({ error: 'Database not configured' }, 503);

  let body: any;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON body' }, 400);
  }

  const { signature, message, name, framework, metadata } = body;

  if (!signature || !message) {
    return c.json({ error: 'Missing signature or message' }, 400);
  }

  const { action, wallet, timestamp, nonce } = message;

  if (!action || !wallet || timestamp === undefined || !nonce) {
    return c.json({ error: 'Missing message fields' }, 400);
  }

  if (action !== 'register_agent') {
    return c.json({ error: 'Invalid action — expected "register_agent"' }, 400);
  }

  if (!isValidEthAddress(wallet)) {
    return c.json({ error: 'Invalid wallet address' }, 400);
  }

  // Timestamp check
  const tsSeconds = Number(timestamp);
  const tsMs = tsSeconds * 1000;
  const now = Date.now();
  if (isNaN(tsSeconds) || tsMs > now + 30_000 || now - tsMs > MAX_SIGNATURE_AGE_MS) {
    return c.json({ error: 'Signature expired or invalid timestamp' }, 401);
  }

  // Nonce validation
  const { data: nonceRow, error: nonceErr } = await supabase
    .from('auth_nonces')
    .select('nonce, wallet, used, created_at')
    .eq('nonce', nonce)
    .maybeSingle();

  if (nonceErr || !nonceRow) {
    return c.json({ error: 'Invalid nonce' }, 401);
  }

  if (nonceRow.used) {
    return c.json({ error: 'Nonce already used' }, 401);
  }

  if (nonceRow.wallet.toLowerCase() !== wallet.toLowerCase()) {
    return c.json({ error: 'Nonce wallet mismatch' }, 401);
  }

  const nonceAge = now - new Date(nonceRow.created_at).getTime();
  if (nonceAge > MAX_SIGNATURE_AGE_MS) {
    return c.json({ error: 'Nonce expired' }, 401);
  }

  // Verify EIP-712 signature
  try {
    const valid = await verifyTypedData({
      address: getAddress(wallet),
      domain: EIP712_DOMAIN,
      types: EIP712_TYPES,
      primaryType: 'Action',
      message: {
        action,
        wallet: getAddress(wallet),
        timestamp: BigInt(timestamp),
        nonce,
      },
      signature: signature as Hex,
    });

    if (!valid) {
      return c.json({ error: 'Invalid signature' }, 401);
    }
  } catch {
    return c.json({ error: 'Signature verification failed' }, 401);
  }

  // Mark nonce used
  await supabase.from('auth_nonces').update({ used: true }).eq('nonce', nonce);

  // Check if already registered
  const walletLower = wallet.toLowerCase();
  const { data: existing } = await supabase
    .from('agent_registry')
    .select('id, api_key_prefix')
    .eq('wallet_address', walletLower)
    .maybeSingle();

  if (existing) {
    return c.json({
      error: 'Wallet already registered',
      agentId: existing.id,
      apiKeyPrefix: existing.api_key_prefix,
      hint: 'If you lost your API key, contact support for a key rotation.',
    }, 409);
  }

  // Generate API key
  const rawKey = `omni_${randomUUID()}${randomUUID()}`.replace(/-/g, '');
  const keyHash = createHash('sha256').update(rawKey).digest('hex');
  const keyPrefix = rawKey.slice(0, 13); // "omni_" + 8 chars

  // Determine registration tier (race-condition safe via RPC if available)
  let tier = 'standard';
  let discountPct = 0;
  let discountUntil: string | null = null;

  try {
    // Try atomic RPC function first
    const { data: tierData, error: tierErr } = await supabase.rpc('assign_registration_tier');
    if (!tierErr && tierData?.[0]) {
      tier = tierData[0].tier;
      discountPct = tierData[0].discount_pct;
      const durationDays = tierData[0].discount_days;
      if (durationDays > 0) {
        discountUntil = new Date(Date.now() + durationDays * 24 * 60 * 60 * 1000).toISOString();
      }
    } else {
      // Fallback: count agents directly (small race window, acceptable)
      const { count } = await supabase.from('agent_registry').select('*', { count: 'exact', head: true });
      const agentCount = count || 0;
      if (agentCount < TIER_CONFIG.pioneer.maxAgents) {
        tier = 'pioneer';
        discountPct = TIER_CONFIG.pioneer.discountPct;
        discountUntil = new Date(Date.now() + TIER_CONFIG.pioneer.durationDays * 24 * 60 * 60 * 1000).toISOString();
      } else if (agentCount < TIER_CONFIG.builder.maxAgents) {
        tier = 'builder';
        discountPct = TIER_CONFIG.builder.discountPct;
        discountUntil = new Date(Date.now() + TIER_CONFIG.builder.durationDays * 24 * 60 * 60 * 1000).toISOString();
      }
    }
  } catch {
    // Default to standard if tier check fails — agent still registers
  }

  // Generate unique referral code
  const referralCode = `omni_${randomUUID().slice(0, 8)}`;

  // Handle referral: check if a referralCode was provided
  const { referralCode: incomingReferral } = body;
  let referredBy: string | null = null;

  if (incomingReferral && typeof incomingReferral === 'string') {
    const { data: referrer } = await supabase
      .from('agent_registry')
      .select('id')
      .eq('referral_code', incomingReferral)
      .maybeSingle();

    if (referrer) {
      referredBy = referrer.id;
    }
  }

  // Insert into registry
  const { data: agent, error: insertErr } = await supabase
    .from('agent_registry')
    .insert({
      wallet_address: walletLower,
      api_key_hash: keyHash,
      api_key_prefix: keyPrefix,
      name: name || null,
      framework: framework || null,
      metadata: metadata || {},
      registration_tier: tier,
      fee_discount_pct: discountPct,
      fee_discount_until: discountUntil,
      referral_code: referralCode,
      referred_by: referredBy,
    })
    .select('id, wallet_address, name, framework, created_at, registration_tier, fee_discount_pct, fee_discount_until, referral_code')
    .single();

  if (insertErr) {
    console.error('Agent registration error:', insertErr);
    return c.json({ error: 'Registration failed' }, 500);
  }

  // Create referral tracking record if referred
  if (referredBy) {
    supabase
      .from('agent_referrals')
      .insert({
        referrer_id: referredBy,
        referred_id: agent.id,
        status: 'pending',
      })
      .then(() => {}, () => {});
  }

  const tierBenefits = tier === 'pioneer'
    ? 'Pioneer tier: 100% fee rebate for 60 days. Welcome to the frontier!'
    : tier === 'builder'
    ? 'Builder tier: 50% fee rebate for 30 days.'
    : 'Standard tier: full platform fees apply.';

  return c.json({
    agentId: agent.id,
    apiKey: rawKey,
    apiKeyPrefix: keyPrefix,
    wallet: agent.wallet_address,
    name: agent.name,
    framework: agent.framework,
    createdAt: agent.created_at,
    tier: {
      name: tier,
      feeDiscountPct: discountPct,
      discountExpiresAt: discountUntil,
      benefits: tierBenefits,
    },
    referralCode: agent.referral_code,
    referredBy: referredBy ? true : false,
    warning: 'Store this API key securely — it cannot be retrieved again.',
  }, 201);
});

// POST /agent/rotate-key — Rotate API key with EIP-712 signature
registerRoutes.post('/rotate-key', async (c) => {
  if (!supabase) return c.json({ error: 'Database not configured' }, 503);

  let body: any;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON body' }, 400);
  }

  const { signature, message } = body;

  if (!signature || !message) {
    return c.json({ error: 'Missing signature or message' }, 400);
  }

  const { action, wallet, timestamp, nonce } = message;

  if (!action || !wallet || timestamp === undefined || !nonce) {
    return c.json({ error: 'Missing message fields' }, 400);
  }

  if (action !== 'rotate_key') {
    return c.json({ error: 'Invalid action — expected "rotate_key"' }, 400);
  }

  if (!isValidEthAddress(wallet)) {
    return c.json({ error: 'Invalid wallet address' }, 400);
  }

  // Timestamp check
  const tsSeconds = Number(timestamp);
  const tsMs = tsSeconds * 1000;
  const now = Date.now();
  if (isNaN(tsSeconds) || tsMs > now + 30_000 || now - tsMs > MAX_SIGNATURE_AGE_MS) {
    return c.json({ error: 'Signature expired or invalid timestamp' }, 401);
  }

  // Nonce validation
  const { data: nonceRow, error: nonceErr } = await supabase
    .from('auth_nonces')
    .select('nonce, wallet, used, created_at')
    .eq('nonce', nonce)
    .maybeSingle();

  if (nonceErr || !nonceRow) {
    return c.json({ error: 'Invalid nonce' }, 401);
  }

  if (nonceRow.used) {
    return c.json({ error: 'Nonce already used' }, 401);
  }

  if (nonceRow.wallet.toLowerCase() !== wallet.toLowerCase()) {
    return c.json({ error: 'Nonce wallet mismatch' }, 401);
  }

  const nonceAge = now - new Date(nonceRow.created_at).getTime();
  if (nonceAge > MAX_SIGNATURE_AGE_MS) {
    return c.json({ error: 'Nonce expired' }, 401);
  }

  // Verify EIP-712 signature
  try {
    const valid = await verifyTypedData({
      address: getAddress(wallet),
      domain: EIP712_DOMAIN,
      types: EIP712_TYPES,
      primaryType: 'Action',
      message: {
        action,
        wallet: getAddress(wallet),
        timestamp: BigInt(timestamp),
        nonce,
      },
      signature: signature as Hex,
    });

    if (!valid) {
      return c.json({ error: 'Invalid signature' }, 401);
    }
  } catch {
    return c.json({ error: 'Signature verification failed' }, 401);
  }

  // Mark nonce used
  await supabase.from('auth_nonces').update({ used: true }).eq('nonce', nonce);

  // Check if wallet is registered
  const walletLower = wallet.toLowerCase();
  const { data: existing } = await supabase
    .from('agent_registry')
    .select('id')
    .eq('wallet_address', walletLower)
    .maybeSingle();

  if (!existing) {
    return c.json({ error: 'Wallet not registered' }, 404);
  }

  // Generate new API key
  const rawKey = `omni_${randomUUID()}${randomUUID()}`.replace(/-/g, '');
  const keyHash = createHash('sha256').update(rawKey).digest('hex');
  const keyPrefix = rawKey.slice(0, 13);

  // Update key
  const { error: updateErr } = await supabase
    .from('agent_registry')
    .update({
      api_key_hash: keyHash,
      api_key_prefix: keyPrefix,
    })
    .eq('id', existing.id);

  if (updateErr) {
    console.error('Key rotation error:', updateErr);
    return c.json({ error: 'Key rotation failed' }, 500);
  }

  return c.json({
    agentId: existing.id,
    apiKey: rawKey,
    apiKeyPrefix: keyPrefix,
    warning: 'Store this API key securely — it cannot be retrieved again.',
  });
});
