/**
 * launch.ts — Agent token launch calldata
 *
 * POST /agent/launch         — Build factory.launch() calldata
 * POST /agent/launch/confirm — Confirm tx, parse LaunchCreated event
 */

import { Hono } from 'hono';
import { encodeFunctionData, decodeEventLog } from 'viem';
import { supabase } from '../../lib/supabase.js';
import { CHAINS, FACTORY_ABI } from '../../config/chains.js';
import { mineTokenVanitySalt } from '../../lib/vanity.js';
import type { AgentRecord } from '../../middleware/agentAuth.js';
import type { AppEnv } from '../../types/env.js';

export const agentLaunchRoutes = new Hono<AppEnv>();

// Validation constants
const MAX_NAME_LENGTH = 32;
const MAX_SYMBOL_LENGTH = 10;
const SYMBOL_REGEX = /^[A-Za-z0-9]+$/;
const NAME_REGEX = /^[\x20-\x7E]+$/; // Printable ASCII

// POST /agent/launch
agentLaunchRoutes.post('/launch', async (c) => {
  const agent = c.get('agent') as AgentRecord;

  let body: any;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON' }, 400);
  }

  const { name, symbol } = body;

  if (!name || !symbol) {
    return c.json({ error: 'Missing name or symbol' }, 400);
  }

  if (typeof name !== 'string' || name.length > MAX_NAME_LENGTH) {
    return c.json({ error: `Name must be <= ${MAX_NAME_LENGTH} characters` }, 400);
  }

  if (typeof symbol !== 'string' || symbol.length > MAX_SYMBOL_LENGTH) {
    return c.json({ error: `Symbol must be <= ${MAX_SYMBOL_LENGTH} characters` }, 400);
  }

  if (!NAME_REGEX.test(name)) {
    return c.json({ error: 'Name must contain only printable ASCII characters' }, 400);
  }

  if (!SYMBOL_REGEX.test(symbol)) {
    return c.json({ error: 'Symbol must contain only alphanumeric characters' }, 400);
  }

  // Check symbol uniqueness via Supabase
  if (supabase) {
    const { data: existing } = await supabase
      .from('tokens')
      .select('address')
      .ilike('symbol', symbol)
      .maybeSingle();

    if (existing) {
      return c.json({ error: `Symbol "${symbol}" is already taken` }, 409);
    }
  }

  // Get factory address
  const homeConfig = Object.values(CHAINS).find((cfg) => cfg.isHome);
  if (!homeConfig?.contracts.factory) {
    return c.json({ error: 'Factory not configured' }, 500);
  }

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

  // Generate calldata with vanity salt
  const launchData = encodeFunctionData({
    abi: FACTORY_ABI,
    functionName: 'launch',
    args: [name, symbol, launchParams],
  });

  // Record in agent_trades
  let tradeId: number | null = null;
  if (supabase) {
    const { data: trade } = await supabase
      .from('agent_trades')
      .insert({
        agent_id: agent.id,
        action: 'launch',
        chain_id: homeConfig.chain.id,
        status: 'pending',
        calldata_json: {
          name,
          symbol,
          factory: homeConfig.contracts.factory,
        },
      })
      .select('id')
      .single();

    tradeId = trade?.id || null;
  }

  return c.json({
    tradeId,
    transactions: [
      {
        to: homeConfig.contracts.factory,
        data: launchData,
        value: '0',
        description: `Launch token "${name}" ($${symbol})`,
      },
    ],
    name,
    symbol,
    factory: homeConfig.contracts.factory,
    chain: 'base',
    predictedTokenAddress: vanity.address,
  });
});

// POST /agent/launch/confirm
agentLaunchRoutes.post('/launch/confirm', async (c) => {
  const agent = c.get('agent') as AgentRecord;

  let body: any;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON' }, 400);
  }

  const { tradeId, txHash, logs } = body;
  if (!tradeId) return c.json({ error: 'Missing tradeId' }, 400);

  if (!supabase) return c.json({ error: 'Database not configured' }, 503);

  // Parse LaunchCreated event from logs if provided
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
        // Not a LaunchCreated event, skip
      }
    }
  }

  const updatePayload: any = {
    status: txHash ? 'confirmed' : 'submitted',
    tx_hash: txHash || null,
    confirmed_at: txHash ? new Date().toISOString() : null,
  };

  if (tokenAddress) updatePayload.token_address = tokenAddress;
  if (curveAddress) updatePayload.curve_address = curveAddress;

  const { data, error } = await supabase
    .from('agent_trades')
    .update(updatePayload)
    .eq('id', tradeId)
    .eq('agent_id', agent.id)
    .select()
    .single();

  if (error) {
    return c.json({ error: 'Trade not found or update failed' }, 404);
  }

  // Update agent launch count
  if (txHash) {
    supabase
      .from('agent_registry')
      .update({ total_launches: (agent.total_launches || 0) + 1 })
      .eq('id', agent.id)
      .then(() => {}, () => {});
  }

  return c.json({
    trade: data,
    token: tokenAddress,
    curve: curveAddress,
  });
});
