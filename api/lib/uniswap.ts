/**
 * uniswap.ts — Uniswap Trading API client for post-graduation swaps
 *
 * Thin REST wrapper around Uniswap's Trading API.
 * Used by /agent/trade and /agent/quote for graduated tokens.
 * Follows the 3-step flow: check_approval → quote → swap
 */

const UNISWAP_API_URL = 'https://trade-api.gateway.uniswap.org/v1';
export const BASE_CHAIN_ID = 8453;
export const BASE_USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';

const HEADERS = {
  'Content-Type': 'application/json',
  'x-universal-router-version': '2.0',
};

function getHeaders(): Record<string, string> {
  return {
    ...HEADERS,
    'x-api-key': process.env.UNISWAP_API_KEY || '',
  };
}

// ── Types ────────────────────────────────────────────────────────────────────

export interface UniswapQuoteParams {
  tokenIn: string;
  tokenOut: string;
  amount: string; // wei string
  type: 'EXACT_INPUT' | 'EXACT_OUTPUT';
  swapper: string;
  slippageTolerance?: number; // 0-100, default 0.5
}

export interface UniswapQuoteResponse {
  routing: string; // CLASSIC, DUTCH_V2, PRIORITY, etc.
  quote: any;
  permitData?: any;
  [key: string]: any;
}

export interface UniswapSwapResponse {
  swap: {
    to: string;
    from: string;
    data: string;
    value: string;
    chainId: number;
    gasLimit?: string;
  };
}

// ── API Functions ────────────────────────────────────────────────────────────

export async function checkApproval(params: {
  walletAddress: string;
  token: string;
  amount: string;
  chainId?: number;
}): Promise<{ approval: { to: string; from: string; data: string; value: string } | null }> {
  const res = await fetch(`${UNISWAP_API_URL}/check_approval`, {
    method: 'POST',
    headers: getHeaders(),
    body: JSON.stringify({
      walletAddress: params.walletAddress,
      token: params.token,
      amount: params.amount,
      chainId: params.chainId || BASE_CHAIN_ID,
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => 'Unknown error');
    throw new Error(`Uniswap check_approval error ${res.status}: ${errText}`);
  }
  return res.json();
}

export async function getUniswapQuote(params: UniswapQuoteParams): Promise<UniswapQuoteResponse> {
  const res = await fetch(`${UNISWAP_API_URL}/quote`, {
    method: 'POST',
    headers: getHeaders(),
    body: JSON.stringify({
      swapper: params.swapper,
      tokenIn: params.tokenIn,
      tokenOut: params.tokenOut,
      tokenInChainId: String(BASE_CHAIN_ID),
      tokenOutChainId: String(BASE_CHAIN_ID),
      amount: params.amount,
      type: params.type,
      slippageTolerance: params.slippageTolerance ?? 0.5,
      routingPreference: 'BEST_PRICE',
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => 'Unknown error');
    throw new Error(`Uniswap quote error ${res.status}: ${errText}`);
  }
  return res.json();
}

export async function getUniswapSwapCalldata(quoteResponse: UniswapQuoteResponse): Promise<UniswapSwapResponse> {
  // Spread quote response into swap request, strip null permitData
  const { permitData, permitTransaction, ...cleanQuote } = quoteResponse;
  const swapRequest: Record<string, unknown> = { ...cleanQuote };

  // CLASSIC routes: omit permitData entirely (we don't do Permit2 signing server-side)
  // UniswapX routes: also omit permitData from /swap body

  const res = await fetch(`${UNISWAP_API_URL}/swap`, {
    method: 'POST',
    headers: getHeaders(),
    body: JSON.stringify(swapRequest),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => 'Unknown error');
    throw new Error(`Uniswap swap error ${res.status}: ${errText}`);
  }

  const data = await res.json();

  // Validate response
  if (!data.swap?.data || data.swap.data === '' || data.swap.data === '0x') {
    throw new Error('Uniswap swap.data is empty — quote may have expired');
  }

  return data;
}

// ── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Extract output amount from quote response (handles both CLASSIC and UniswapX)
 */
export function getQuoteOutputAmount(quoteResponse: UniswapQuoteResponse): string {
  if (quoteResponse.routing === 'CLASSIC') {
    return quoteResponse.quote?.output?.amount || '0';
  }
  // UniswapX (DUTCH_V2, DUTCH_V3, PRIORITY)
  return quoteResponse.quote?.orderInfo?.outputs?.[0]?.startAmount || '0';
}

/**
 * Extract gas fee USD from quote (CLASSIC only, UniswapX is gasless)
 */
export function getQuoteGasFeeUSD(quoteResponse: UniswapQuoteResponse): string | null {
  if (quoteResponse.routing === 'CLASSIC') {
    return quoteResponse.quote?.gasFeeUSD || null;
  }
  return null; // UniswapX is gasless for swapper
}
