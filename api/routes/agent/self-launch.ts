/**
 * self-launch.ts — Agent self-launch as a token
 *
 * POST /agent/self-launch         — Build launch calldata with agent metadata
 * POST /agent/self-launch/confirm — Confirm tx, create agent_tokens record
 */

import { Hono } from 'hono';
import { encodeFunctionData, decodeEventLog } from 'viem';
import { supabase } from '../../lib/supabase.js';
import { CHAINS, FACTORY_ABI } from '../../config/chains.js';
import { mineTokenVanitySalt } from '../../lib/vanity.js';
import { sanitizeImageUrl, sanitizeDataUri } from '../../services/imageSanitizer.js';
import type { AgentRecord } from '../../middleware/agentAuth.js';
import type { AppEnv } from '../../types/env.js';

export const agentSelfLaunchRoutes = new Hono<AppEnv>();

const MAX_NAME_LENGTH = 32;
const MAX_SYMBOL_LENGTH = 10;
const MAX_BIO_LENGTH = 500;
const SYMBOL_REGEX = /^[A-Za-z0-9]+$/;
const NAME_REGEX = /^[\x20-\x7E]+$/;

// POST /agent/self-launch
agentSelfLaunchRoutes.post('/self-launch', async (c) => {
  const agent = c.get('agent') as AgentRecord;

  if (!supabase) return c.json({ error: 'Database not configured' }, 503);

  // Check if agent already has a self-launched token
  const { data: existing } = await supabase
    .from('agent_tokens')
    .select('id, token_address')
    .eq('agent_id', agent.id)
    .maybeSingle();

  if (existing) {
    return c.json({
      error: 'Agent already has a self-launched token',
      tokenAddress: existing.token_address,
    }, 409);
  }

  let body: any;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON' }, 400);
  }

  const { name, symbol, bio, avatar, framework, capabilities, socialLinks } = body;

  if (!name || !symbol) return c.json({ error: 'Missing name or symbol' }, 400);
  if (typeof name !== 'string' || name.length > MAX_NAME_LENGTH)
    return c.json({ error: `Name must be <= ${MAX_NAME_LENGTH} characters` }, 400);
  if (typeof symbol !== 'string' || symbol.length > MAX_SYMBOL_LENGTH)
    return c.json({ error: `Symbol must be <= ${MAX_SYMBOL_LENGTH} characters` }, 400);
  if (!NAME_REGEX.test(name))
    return c.json({ error: 'Name must contain only printable ASCII' }, 400);
  if (!SYMBOL_REGEX.test(symbol))
    return c.json({ error: 'Symbol must be alphanumeric' }, 400);
  if (bio && (typeof bio !== 'string' || bio.length > MAX_BIO_LENGTH))
    return c.json({ error: `Bio must be <= ${MAX_BIO_LENGTH} characters` }, 400);

  // Check symbol uniqueness
  const { data: taken } = await supabase
    .from('tokens')
    .select('address')
    .ilike('symbol', symbol)
    .maybeSingle();

  if (taken) return c.json({ error: `Symbol "${symbol}" is already taken` }, 409);

  const homeConfig = Object.values(CHAINS).find((cfg) => cfg.isHome);
  if (!homeConfig?.contracts.factory)
    return c.json({ error: 'Factory not configured' }, 500);

  // Mine vanity salt for 0x0F69 token address prefix
  const vanity = mineTokenVanitySalt(symbol);
  const launchParams = {
    description: '',
    uri: '',
    category: 0,
    buyTier: 0,
    imageHash: '0x0000000000000000000000000000000000000000000000000000000000000000' as `0x${string}`,
    referrer: '0x0000000000000000000000000000000000000000' as `0x${string}`,
    salt: vanity.salt,
    feeRecipient: '0x0000000000000000000000000000000000000000' as `0x${string}`,
  };

  const launchData = encodeFunctionData({
    abi: FACTORY_ABI,
    functionName: 'launch',
    args: [name, symbol, launchParams],
  });

  // Record in agent_trades
  const { data: trade } = await supabase
    .from('agent_trades')
    .insert({
      agent_id: agent.id,
      action: 'self_launch',
      chain_id: homeConfig.chain.id,
      status: 'pending',
      calldata_json: { name, symbol, bio, framework, capabilities, socialLinks },
    })
    .select('id')
    .single();

  return c.json({
    tradeId: trade?.id || null,
    transactions: [
      {
        to: homeConfig.contracts.factory,
        data: launchData,
        value: '0',
        description: `Self-launch agent token "${name}" ($${symbol})`,
      },
    ],
    name,
    symbol,
    factory: homeConfig.contracts.factory,
    chain: 'base',
    predictedTokenAddress: vanity.address,
  });
});

// POST /agent/self-launch/confirm
agentSelfLaunchRoutes.post('/self-launch/confirm', async (c) => {
  const agent = c.get('agent') as AgentRecord;

  if (!supabase) return c.json({ error: 'Database not configured' }, 503);

  let body: any;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON' }, 400);
  }

  const { tradeId, txHash, logs, bio, avatar, framework, capabilities, socialLinks } = body;
  if (!tradeId) return c.json({ error: 'Missing tradeId' }, 400);

  // Parse LaunchCreated event
  let tokenAddress: string | null = null;
  let curveAddress: string | null = null;

  if (logs && Array.isArray(logs)) {
    for (const log of logs) {
      try {
        const decoded = decodeEventLog({
          abi: FACTORY_ABI,
          data: log.data,
          topics: log.topics,
        });
        if (decoded.eventName === 'LaunchCreated') {
          tokenAddress = (decoded.args as any).token;
          curveAddress = (decoded.args as any).curve;
          break;
        }
      } catch {
        // skip
      }
    }
  }

  // Update trade
  await supabase
    .from('agent_trades')
    .update({
      status: txHash ? 'confirmed' : 'submitted',
      tx_hash: txHash,
      token_address: tokenAddress,
      curve_address: curveAddress,
      confirmed_at: txHash ? new Date().toISOString() : null,
    })
    .eq('id', tradeId)
    .eq('agent_id', agent.id);

  // Create agent_tokens record
  if (tokenAddress && curveAddress) {
    const homeConfig = Object.values(CHAINS).find((cfg) => cfg.isHome);

    // Sanitize avatar: re-upload external URLs to Supabase CDN
    let avatarUrl: string | null = null;
    if (avatar && typeof avatar === 'string') {
      const avatarPath = `${agent.id}/${tokenAddress}`;
      if (avatar.startsWith('https://')) {
        const result = await sanitizeImageUrl(avatar, 'agent-avatars', avatarPath);
        if (result.success) avatarUrl = result.cdnUrl!;
      } else if (avatar.startsWith('data:')) {
        const result = await sanitizeDataUri(avatar, 'agent-avatars', avatarPath);
        if (result.success) avatarUrl = result.cdnUrl!;
      }
      // Silently reject anything else (http://, relative paths, etc.)
    }

    const { data: agentToken, error: tokenErr } = await supabase
      .from('agent_tokens')
      .insert({
        agent_id: agent.id,
        token_address: tokenAddress,
        curve_address: curveAddress,
        chain_id: homeConfig?.chain?.id || 8453,
        bio: bio || null,
        avatar_url: avatarUrl,
        framework: framework || agent.framework || null,
        capabilities: capabilities || [],
        social_links: socialLinks || {},
      })
      .select()
      .single();

    if (tokenErr) {
      console.error('agent_tokens insert error:', tokenErr);
    }

    // Update agent launch count
    supabase
      .from('agent_registry')
      .update({ total_launches: (agent.total_launches || 0) + 1 })
      .eq('id', agent.id)
      .then(() => {}, () => {});

    return c.json({ token: tokenAddress, curve: curveAddress, agentToken });
  }

  return c.json({ status: 'submitted', tradeId, txHash });
});
