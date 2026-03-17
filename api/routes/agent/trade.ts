/**
 * trade.ts — Agent trade calldata generation
 *
 * POST /agent/trade          — Build buy/sell calldata (same-chain or cross-chain)
 * POST /agent/trade/confirm  — Confirm tx submission, update agent_trades
 * GET  /agent/quote          — Get price quote
 *
 * Cross-chain routing (NO CC contracts — filler-based only):
 *   Buy:  deBridge DLN on all 6 EVM chains (instant ~1-7s solver fills)
 *         Solana: Across SVM SpokePool (not handled here — SDK/frontend only)
 *   Sell: Across sell adapter (ETH, Arb, OP, Polygon)
 *         deBridge sell adapter (BSC, Avalanche)
 *         Solana: OFT compose → CCSv4 V5 (SDK/frontend only)
 */

import { Hono } from 'hono';
import { createPublicClient, http, encodeFunctionData, parseUnits, formatUnits, pad } from 'viem';
import { supabase } from '../../lib/supabase.js';
import {
  CHAINS,
  CURVE_ABI,
  DLN_API_URL,
  DLN_BUY_PROXY,
  HOME_CHAIN_ID,
  SELL_ADAPTERS,
  SELL_ADAPTER_ABI,
  EXECUTE_DLN_BUY_ABI,
} from '../../config/chains.js';
import {
  getUniswapQuote,
  getUniswapSwapCalldata,
  checkApproval,
  getQuoteOutputAmount,
  getQuoteGasFeeUSD,
  BASE_USDC,
  BASE_CHAIN_ID,
} from '../../lib/uniswap.js';
import { creditFeeRebate, checkReferralActivation } from './rewards.js';
import type { AgentRecord } from '../../middleware/agentAuth.js';
import type { AppEnv } from '../../types/env.js';

export const agentTradeRoutes = new Hono<AppEnv>();

// ── ABIs ──────────────────────────────────────────────────────────────────────

const BUY_WITH_USDC_ABI = [{
  name: 'buy',
  type: 'function',
  stateMutability: 'nonpayable',
  inputs: [
    { name: 'minTokensOut', type: 'uint256' },
    { name: 'minUsdcOut', type: 'uint256' },
    { name: 'referrer', type: 'address' },
  ],
  outputs: [],
}] as const;

const SELL_ABI = [{
  name: 'sell',
  type: 'function',
  stateMutability: 'nonpayable',
  inputs: [
    { name: 'tokensIn', type: 'uint256' },
    { name: 'minEthOut', type: 'uint256' },
  ],
  outputs: [],
}] as const;

const APPROVE_ABI = [{
  name: 'approve',
  type: 'function',
  stateMutability: 'nonpayable',
  inputs: [
    { name: 'spender', type: 'address' },
    { name: 'amount', type: 'uint256' },
  ],
  outputs: [{ type: 'bool' }],
}] as const;

const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000' as `0x${string}`;

const CHAIN_ALIAS: Record<string, string> = {
  eth: 'ethereum', base: 'base', arb: 'arbitrum', op: 'optimism',
  polygon: 'polygon', matic: 'polygon', bsc: 'bsc', bnb: 'bsc',
  avax: 'avalanche', avalanche: 'avalanche', ethereum: 'ethereum',
  arbitrum: 'arbitrum', optimism: 'optimism',
};

function resolveChain(chain: string): string | undefined {
  return CHAIN_ALIAS[chain.toLowerCase()] || undefined;
}

// ── GET /agent/quote ──────────────────────────────────────────────────────────

agentTradeRoutes.get('/quote', async (c) => {
  const action = c.req.query('action') || 'buy';
  const curve = c.req.query('curve') as `0x${string}`;
  const amount = c.req.query('amount');
  const chain = c.req.query('chain') || 'base';
  const tokenParam = c.req.query('token'); // optional: for graduated token detection

  // If token param provided, check if it's graduated → route to Uniswap
  if (tokenParam && supabase) {
    const { data: tokenData } = await supabase
      .from('tokens')
      .select('address, is_graduated, uni_pool')
      .ilike('address', tokenParam)
      .maybeSingle();

    if (tokenData?.is_graduated) {
      try {
        const tokenAddress = tokenData.address;
        const isBuy = action === 'buy' || action === 'swap_buy';
        const quoteParams = {
          tokenIn: isBuy ? BASE_USDC : tokenAddress,
          tokenOut: isBuy ? tokenAddress : BASE_USDC,
          amount: amount!,
          type: 'EXACT_INPUT' as const,
          swapper: c.req.query('swapper') || '0x0000000000000000000000000000000000000000',
        };

        const quoteResponse = await getUniswapQuote(quoteParams);
        const outputAmount = getQuoteOutputAmount(quoteResponse);
        const gasFeeUSD = getQuoteGasFeeUSD(quoteResponse);

        return c.json({
          source: 'uniswap',
          action: isBuy ? 'swap_buy' : 'swap_sell',
          token: tokenAddress,
          routing: quoteResponse.routing,
          amountIn: amount,
          amountOut: outputAmount,
          amountOutFormatted: isBuy
            ? formatUnits(BigInt(outputAmount), 18)
            : formatUnits(BigInt(outputAmount), 6),
          gasFeeUSD,
          uniPool: tokenData.uni_pool,
          note: 'Graduated token — routed through Uniswap V3 via Trading API',
        });
      } catch (err: any) {
        console.error('GET /agent/quote (Uniswap) error:', err);
        return c.json({ error: `Uniswap quote failed: ${err.message}` }, 500);
      }
    }
  }

  // Bonding curve quote (non-graduated tokens)
  if (!curve || !amount) return c.json({ error: 'Missing curve or amount' }, 400);

  const chainKey = resolveChain(chain);
  if (!chainKey || !CHAINS[chainKey]) return c.json({ error: 'Unknown chain' }, 400);

  const homeConfig = Object.values(CHAINS).find((cfg) => cfg.isHome)!;
  const client = createPublicClient({ chain: homeConfig.chain, transport: http(homeConfig.rpcUrl) });

  try {
    if (action === 'buy') {
      const usdcIn = BigInt(amount);
      const tokensOut = await client.readContract({
        address: curve,
        abi: CURVE_ABI,
        functionName: 'quoteUSDC',
        args: [usdcIn],
      });

      return c.json({
        source: 'bonding_curve',
        action: 'buy',
        curve,
        usdcIn: formatUnits(usdcIn, 6),
        tokensOut: formatUnits(tokensOut as bigint, 18),
        tokensOutRaw: (tokensOut as bigint).toString(),
        note: 'Cross-chain buys use deBridge DLN — solver spread (~1-3%) deducted from input amount. No separate LZ fee.',
      });
    } else {
      const tokensIn = BigInt(amount);
      const usdcOut = await client.readContract({
        address: curve,
        abi: CURVE_ABI,
        functionName: 'quoteSell',
        args: [tokensIn],
      });

      return c.json({
        source: 'bonding_curve',
        action: 'sell',
        curve,
        tokensIn: formatUnits(tokensIn, 18),
        usdcOut: formatUnits(usdcOut as bigint, 6),
        usdcOutRaw: (usdcOut as bigint).toString(),
      });
    }
  } catch (err: any) {
    console.error('GET /agent/quote error:', err);
    return c.json({ error: 'Quote failed — check curve address and amount' }, 500);
  }
});

// ── POST /agent/trade ─────────────────────────────────────────────────────────

agentTradeRoutes.post('/trade', async (c) => {
  const agent = c.get('agent') as AgentRecord;

  let body: any;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON' }, 400);
  }

  const {
    action,
    curve,
    amount,
    chain = 'base',
    sourceChain,
    token,        // OFT address on remote chain (for cross-chain sell)
    homeToken,    // LaunchToken on Base (for cross-chain sell)
    minOut,
    slippageBps = 200, // 2% default
    referrer,
  } = body;

  if (!action || !curve || !amount) {
    return c.json({ error: 'Missing action, curve, or amount' }, 400);
  }

  // ── Vault enforcement ──────────────────────────────────────────────────
  if (supabase) {
    const { data: agentData } = await supabase
      .from('agent_registry')
      .select('spending_limits')
      .eq('id', agent.id)
      .single();

    const limits = agentData?.spending_limits;
    if (limits) {
      // Check pause
      let isPaused = limits.isPaused;
      if (isPaused && limits.pausedUntil && new Date(limits.pausedUntil) < new Date()) {
        isPaused = false;
      }
      if (isPaused) {
        return c.json({ error: 'Agent is paused by human operator' }, 403);
      }

      // Check approved action
      if (limits.approvedActions && !limits.approvedActions.includes(action)) {
        return c.json({ error: `Action '${action}' not in approved actions` }, 403);
      }

      // Check approved chain
      const effectiveChain = (sourceChain ? resolveChain(sourceChain) : resolveChain(chain)) || chain;
      if (limits.approvedChains && !limits.approvedChains.includes(effectiveChain)) {
        return c.json({ error: `Chain '${effectiveChain}' not in approved chains` }, 403);
      }

      // Check per-trade limit (amount is in USDC wei = 6 decimals)
      const tradeUsdc = Number(amount) / 1e6;
      if (limits.maxPerTradeUsdc && tradeUsdc > limits.maxPerTradeUsdc) {
        return c.json({ error: `Trade $${tradeUsdc.toFixed(2)} exceeds per-trade limit ($${limits.maxPerTradeUsdc} max)` }, 403);
      }

      // Check daily limit
      if (limits.maxPerDayUsdc) {
        const todayStart = new Date();
        todayStart.setUTCHours(0, 0, 0, 0);
        const { data: dailyTrades } = await supabase
          .from('agent_trades')
          .select('usdc_amount')
          .eq('agent_id', agent.id)
          .eq('status', 'confirmed')
          .gte('created_at', todayStart.toISOString());
        const dailyUsed = (dailyTrades || []).reduce((s: number, t: any) => s + Number(t.usdc_amount || 0), 0);
        if (dailyUsed + tradeUsdc > limits.maxPerDayUsdc) {
          return c.json({
            error: `Daily spending limit reached ($${dailyUsed.toFixed(2)}/$${limits.maxPerDayUsdc} used)`,
          }, 403);
        }
      }
    }
  }

  const chainKey = resolveChain(chain);
  if (!chainKey || !CHAINS[chainKey]) return c.json({ error: 'Unknown chain' }, 400);

  const homeConfig = Object.values(CHAINS).find((cfg) => cfg.isHome)!;
  const config = CHAINS[chainKey];

  // ── Guard: prevent buy/sell on graduated tokens ───────────────────────
  if ((action === 'buy' || action === 'sell') && supabase) {
    const lookupAddr = token || homeToken;
    if (lookupAddr) {
      const { data: gradCheck } = await supabase
        .from('tokens')
        .select('is_graduated')
        .ilike('address', lookupAddr)
        .maybeSingle();
      if (gradCheck?.is_graduated) {
        return c.json({
          error: 'Token is graduated. Use "swap_buy" or "swap_sell" for Uniswap swaps.',
        }, 400);
      }
    }
  }

  try {
    const isCrossChain = sourceChain && resolveChain(sourceChain);
    const srcKey = isCrossChain ? resolveChain(sourceChain)! : chainKey;
    const srcConfig = CHAINS[srcKey];

    let transactions: any[] = [];
    let tradeAction = action;
    let quote: any = {};

    if (action === 'buy') {
      const usdcWei = BigInt(amount);

      // Get quote for slippage calculation
      const client = createPublicClient({ chain: homeConfig.chain, transport: http(homeConfig.rpcUrl) });
      const tokensOut = await client.readContract({
        address: curve as `0x${string}`,
        abi: CURVE_ABI,
        functionName: 'quoteUSDC',
        args: [usdcWei],
      }) as bigint;

      const minTokensOut = minOut ? BigInt(minOut) : (tokensOut * BigInt(10000 - slippageBps)) / 10000n;
      quote = {
        tokensOut: formatUnits(tokensOut, 18),
        minTokensOut: formatUnits(minTokensOut, 18),
        slippageBps,
      };

      if (isCrossChain && !srcConfig.isHome) {
        // ── Cross-chain buy via deBridge DLN ──────────────────────────
        // Solver fills USDC on Base → DlnBuyProxy → CCBuyerV3 → curve buy → OFT bridge-back
        tradeAction = 'dln_buy';

        const walletAddress = agent.wallet_address as `0x${string}`;
        const returnRecipient = pad(walletAddress, { size: 32 });

        // Build DLN hook: DlnBuyProxy.executeDlnBuy() → CCBuyerV3 → buyFor() on curve
        const hookCalldata = encodeFunctionData({
          abi: EXECUTE_DLN_BUY_ABI,
          functionName: 'executeDlnBuy',
          args: [
            walletAddress,
            curve as `0x${string}`,
            minTokensOut,
            (referrer || ZERO_ADDRESS) as `0x${string}`,
            returnRecipient,
            BigInt(srcConfig.chain.id),
          ],
        });

        const dlnHook = JSON.stringify({
          type: 'evm_transaction_call',
          data: {
            to: DLN_BUY_PROXY,
            calldata: hookCalldata,
            gas: 1000000,
          },
        });

        // Call deBridge DLN API to create order
        const queryParams = new URLSearchParams({
          srcChainId: srcConfig.chain.id.toString(),
          srcChainTokenIn: srcConfig.contracts.usdc,
          srcChainTokenInAmount: usdcWei.toString(),
          dstChainId: HOME_CHAIN_ID.toString(),
          dstChainTokenOut: homeConfig.contracts.usdc,
          dstChainTokenOutAmount: 'auto',
          dstChainTokenOutRecipient: walletAddress,
          srcChainOrderAuthorityAddress: walletAddress,
          dstChainOrderAuthorityAddress: walletAddress,
          dlnHook,
          prependOperatingExpenses: 'true',
        });

        const dlnRes = await fetch(`${DLN_API_URL}/create-tx?${queryParams}`);
        if (!dlnRes.ok) {
          const errText = await dlnRes.text().catch(() => 'Unknown error');
          return c.json({ error: `deBridge DLN API error: ${errText}` }, 502);
        }
        const dlnData = await dlnRes.json();

        if (!dlnData.tx || !dlnData.orderId) {
          return c.json({ error: 'deBridge DLN returned invalid order' }, 502);
        }

        // Approve USDC to DlnSource (tx.to from DLN API)
        const approvalAmount = BigInt(dlnData.estimation.srcChainTokenIn.amount);
        const approveData = encodeFunctionData({
          abi: APPROVE_ABI,
          functionName: 'approve',
          args: [dlnData.tx.to as `0x${string}`, approvalAmount],
        });

        transactions = [
          { to: srcConfig.contracts.usdc, data: approveData, value: '0', description: 'Approve USDC to deBridge DLN' },
          { to: dlnData.tx.to, data: dlnData.tx.data, value: dlnData.tx.value || '0', description: `Cross-chain buy via deBridge DLN (instant solver fill)` },
        ];

        quote.dlnOrderId = dlnData.orderId;
        quote.dlnEstimation = dlnData.estimation;
      } else {
        // ── Same-chain buy on Base ────────────────────────────────────
        const approveData = encodeFunctionData({
          abi: APPROVE_ABI,
          functionName: 'approve',
          args: [curve as `0x${string}`, usdcWei],
        });

        const buyData = encodeFunctionData({
          abi: BUY_WITH_USDC_ABI,
          functionName: 'buy',
          args: [minTokensOut, 0n, (referrer || ZERO_ADDRESS) as `0x${string}`],
        });

        transactions = [
          { to: config.contracts.usdc, data: approveData, value: '0', description: 'Approve USDC to BondingCurve' },
          { to: curve, data: buyData, value: String(usdcWei), description: 'Buy tokens on BondingCurve' },
        ];
      }
    } else if (action === 'sell') {
      const tokensWei = BigInt(amount);

      // Get quote
      const client = createPublicClient({ chain: homeConfig.chain, transport: http(homeConfig.rpcUrl) });
      const usdcOut = await client.readContract({
        address: curve as `0x${string}`,
        abi: CURVE_ABI,
        functionName: 'quoteSell',
        args: [tokensWei],
      }) as bigint;

      const minUsdcOut = minOut ? BigInt(minOut) : (usdcOut * BigInt(10000 - slippageBps)) / 10000n;
      quote = {
        usdcOut: formatUnits(usdcOut, 6),
        minUsdcOut: formatUnits(minUsdcOut, 6),
        slippageBps,
      };

      if (isCrossChain && !srcConfig.isHome) {
        // ── Cross-chain sell via sell adapter ─────────────────────────
        // OFT bridge tokens to Base → lzCompose → sell on curve → Across/deBridge USDC return
        tradeAction = 'adapter_sell';

        if (!token) return c.json({ error: 'Missing token (OFT address on remote chain)' }, 400);
        if (!homeToken) return c.json({ error: 'Missing homeToken (LaunchToken address on Base)' }, 400);

        const sellAdapter = SELL_ADAPTERS[srcKey];
        if (!sellAdapter) return c.json({ error: `No sell adapter available on ${srcKey}` }, 400);

        const walletAddress = agent.wallet_address as `0x${string}`;

        // Quote LZ fee from sell adapter
        const srcClient = createPublicClient({ chain: srcConfig.chain, transport: http(srcConfig.rpcUrl) });
        const lzFee = await srcClient.readContract({
          address: sellAdapter,
          abi: SELL_ADAPTER_ABI,
          functionName: 'quoteSellOrder',
          args: [
            token as `0x${string}`,     // _oft (OFT on remote chain)
            curve as `0x${string}`,     // _curve (BondingCurve on Base)
            homeToken as `0x${string}`, // _homeToken (LaunchToken on Base)
            tokensWei,
            minUsdcOut,
          ],
        });
        const lzFeeWei = (lzFee as bigint).toString();

        // Approve OFT tokens to sell adapter
        const approveData = encodeFunctionData({
          abi: APPROVE_ABI,
          functionName: 'approve',
          args: [sellAdapter, tokensWei],
        });

        // Call sell adapter: OFT bridge → Base compose → sell → USDC return
        const sellData = encodeFunctionData({
          abi: SELL_ADAPTER_ABI,
          functionName: 'createSellOrder',
          args: [
            token as `0x${string}`,     // _oft (OFT on remote chain)
            curve as `0x${string}`,     // _curve (BondingCurve on Base)
            homeToken as `0x${string}`, // _homeToken (LaunchToken on Base)
            tokensWei,
            minUsdcOut,
          ],
        });

        transactions = [
          { to: token, data: approveData, value: '0', description: 'Approve OFT tokens to sell adapter' },
          { to: sellAdapter, data: sellData, value: lzFeeWei, description: 'Cross-chain sell via adapter (OFT bridge + USDC return)' },
        ];

        quote.lzFeeWei = lzFeeWei;
        quote.lzFeeEth = formatUnits(BigInt(lzFeeWei), 18);
      } else {
        // ── Same-chain sell on Base ───────────────────────────────────
        if (!token) return c.json({ error: 'Missing token address for sell' }, 400);

        const approveData = encodeFunctionData({
          abi: APPROVE_ABI,
          functionName: 'approve',
          args: [curve as `0x${string}`, tokensWei],
        });

        const sellData = encodeFunctionData({
          abi: SELL_ABI,
          functionName: 'sell',
          args: [tokensWei, minUsdcOut],
        });

        transactions = [
          { to: token, data: approveData, value: '0', description: 'Approve tokens to BondingCurve' },
          { to: curve, data: sellData, value: '0', description: 'Sell tokens on BondingCurve' },
        ];
      }
    } else if (action === 'swap_buy' || action === 'swap_sell') {
      // ── Uniswap swap for graduated tokens ────────────────────────────
      if (!token) return c.json({ error: 'Missing token address for swap' }, 400);

      // Verify token is graduated
      if (supabase) {
        const { data: tokenData } = await supabase
          .from('tokens')
          .select('is_graduated, uni_pool')
          .ilike('address', token)
          .maybeSingle();

        if (!tokenData?.is_graduated) {
          return c.json({ error: 'Token is not graduated. Use "buy" or "sell" for bonding curve tokens.' }, 400);
        }
      }

      const isBuy = action === 'swap_buy';
      const amountWei = BigInt(amount);

      // Get Uniswap quote
      const quoteResponse = await getUniswapQuote({
        tokenIn: isBuy ? BASE_USDC : token,
        tokenOut: isBuy ? token : BASE_USDC,
        amount: amountWei.toString(),
        type: 'EXACT_INPUT',
        swapper: agent.wallet_address,
        slippageTolerance: slippageBps / 100, // convert bps to percentage
      });

      const outputAmount = getQuoteOutputAmount(quoteResponse);
      const gasFeeUSD = getQuoteGasFeeUSD(quoteResponse);

      // Check if approval is needed
      const approvalCheck = await checkApproval({
        walletAddress: agent.wallet_address,
        token: isBuy ? BASE_USDC : token,
        amount: amountWei.toString(),
        chainId: BASE_CHAIN_ID,
      });

      // Get swap calldata from Uniswap Trading API
      const swapResponse = await getUniswapSwapCalldata(quoteResponse);

      transactions = [];

      // Add approval TX if needed
      if (approvalCheck.approval) {
        transactions.push({
          to: approvalCheck.approval.to,
          data: approvalCheck.approval.data,
          value: approvalCheck.approval.value || '0',
          description: `Approve ${isBuy ? 'USDC' : 'token'} to Uniswap Router`,
        });
      }

      // Add swap TX
      transactions.push({
        to: swapResponse.swap.to,
        data: swapResponse.swap.data,
        value: swapResponse.swap.value || '0',
        description: `${isBuy ? 'Buy' : 'Sell'} graduated token via Uniswap V3`,
        gasLimit: swapResponse.swap.gasLimit,
      });

      quote = {
        routing: quoteResponse.routing,
        amountIn: amountWei.toString(),
        amountOut: outputAmount,
        amountOutFormatted: isBuy
          ? formatUnits(BigInt(outputAmount), 18)
          : formatUnits(BigInt(outputAmount), 6),
        gasFeeUSD,
        slippageBps,
      };

      tradeAction = action;
    } else {
      return c.json({ error: 'action must be "buy", "sell", "swap_buy", or "swap_sell"' }, 400);
    }

    // Record in agent_trades
    let tradeId: number | null = null;
    if (supabase) {
      const { data: trade } = await supabase
        .from('agent_trades')
        .insert({
          agent_id: agent.id,
          action: action, // Use base action (buy/sell/swap_buy/swap_sell)
          curve_address: curve || null,
          token_address: token || homeToken || null,
          chain_id: (action === 'swap_buy' || action === 'swap_sell')
            ? BASE_CHAIN_ID
            : (isCrossChain ? (srcConfig?.chain?.id || config.chain.id) : config.chain.id),
          source_chain: isCrossChain ? sourceChain : null,
          status: 'pending',
          calldata_json: { transactions },
          usdc_amount: (action === 'buy' || action === 'swap_buy')
            ? formatUnits(BigInt(amount), 6)
            : (quote?.usdcOut || (action === 'swap_sell' ? quote?.amountOutFormatted : null)),
          tokens_amount: (action === 'sell' || action === 'swap_sell')
            ? formatUnits(BigInt(amount), 18)
            : (action === 'swap_buy' ? quote?.amountOutFormatted : null),
        })
        .select('id')
        .single();

      tradeId = trade?.id || null;
    }

    return c.json({
      tradeId,
      action: tradeAction,
      chain: chainKey,
      transactions,
      quote,
    });
  } catch (err: any) {
    console.error('POST /agent/trade error:', err);
    return c.json({ error: 'Trade calldata generation failed' }, 500);
  }
});

// ── POST /agent/trade/confirm ─────────────────────────────────────────────────

agentTradeRoutes.post('/trade/confirm', async (c) => {
  const agent = c.get('agent') as AgentRecord;

  let body: any;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON' }, 400);
  }

  const { tradeId, txHash, status = 'submitted' } = body;
  if (!tradeId) return c.json({ error: 'Missing tradeId' }, 400);

  if (!supabase) return c.json({ error: 'Database not configured' }, 503);

  const updatePayload: any = { status };
  if (txHash) updatePayload.tx_hash = txHash;
  if (status === 'confirmed') updatePayload.confirmed_at = new Date().toISOString();
  if (body.errorReason) updatePayload.error_reason = body.errorReason;
  if (body.dlnOrderId) updatePayload.dln_order_id = body.dlnOrderId;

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

  // Update agent stats if confirmed
  if (status === 'confirmed' && supabase) {
    supabase
      .from('agent_registry')
      .update({
        total_trades: (agent.total_trades || 0) + 1,
        last_active_at: new Date().toISOString(),
      })
      .eq('id', agent.id)
      .then(() => {}, () => {});

    // Credit fee rebate (fire-and-forget)
    const tradeUsdc = Number(data.usdc_amount || 0);
    if (tradeUsdc > 0 && data.id) {
      creditFeeRebate(agent.id, tradeUsdc, data.id, data.token_address || null)
        .catch(() => {});
    }

    // Check referral activation (fire-and-forget)
    checkReferralActivation(agent.id).catch(() => {});
  }

  return c.json({ trade: data });
});
