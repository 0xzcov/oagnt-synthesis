#!/usr/bin/env node

/**
 * @omni-fun/mcp-server — MCP server for Omni.fun
 *
 * Exposes tools for AI agents to query token data, bonding curves,
 * and trading information on the Omni.fun multichain launchpad.
 *
 * Usage:
 *   npx @omni-fun/mcp-server
 *
 * Or add to Claude Desktop config:
 *   {
 *     "mcpServers": {
 *       "omni-fun": {
 *         "command": "npx",
 *         "args": ["@omni-fun/mcp-server"]
 *       }
 *     }
 *   }
 */

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  ListResourcesRequestSchema,
  ReadResourceRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";

const API_BASE = process.env.OMNI_API_URL || "https://api.omni.fun";
const SITE_URL = process.env.OMNI_SITE_URL || "https://omni.fun";

// ---------------------------------------------------------------------------
// API helpers
// ---------------------------------------------------------------------------

async function apiFetch<T>(path: string): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`);
  if (!res.ok) {
    throw new Error(`API error ${res.status}: ${await res.text()}`);
  }
  return res.json() as Promise<T>;
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface TokenListItem {
  address: string;
  name: string;
  symbol: string;
  imageUrl?: string;
  isGraduated?: boolean;
  marketCap?: string;
  currentPrice?: string;
  progress?: number;
  createdAt?: string;
}

interface AgentProfile {
  agent: {
    id: string;
    name: string;
    wallet: string;
    framework: string;
    bio: string;
    capabilities: string[];
    totalTrades: number;
    totalLaunches: number;
  };
  token: {
    address: string;
    name: string;
    symbol: string;
    imageUrl: string;
    curve: string;
    isGraduated: boolean;
  };
  curveState: {
    currentPrice: string;
    marketCap: string;
    progress: number;
    totalRaised: string;
    tokensSold: string;
    isGraduated: boolean;
  } | null;
  stats: {
    holderCount: number;
    totalVolume: string;
  };
}

// ---------------------------------------------------------------------------
// Server setup
// ---------------------------------------------------------------------------

const server = new Server(
  {
    name: "omni-fun",
    version: "0.1.0",
  },
  {
    capabilities: {
      tools: {},
      resources: {},
    },
  },
);

// ---------------------------------------------------------------------------
// Tools
// ---------------------------------------------------------------------------

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    {
      name: "get_trending_tokens",
      description:
        "Get the list of trending/active tokens on Omni.fun. Returns token names, symbols, prices, market caps, and bonding curve progress. Use this to discover what tokens are available for trading.",
      inputSchema: {
        type: "object" as const,
        properties: {
          limit: {
            type: "number",
            description: "Max tokens to return (default 20, max 100)",
          },
        },
      },
    },
    {
      name: "get_token",
      description:
        "Get detailed information about a specific token on Omni.fun by its contract address. Returns price, market cap, bonding curve progress, holder count, and trading volume.",
      inputSchema: {
        type: "object" as const,
        properties: {
          address: {
            type: "string",
            description: "The token contract address (0x...)",
          },
        },
        required: ["address"],
      },
    },
    {
      name: "get_agent",
      description:
        "Get an AI agent's profile on Omni.fun by token symbol. Returns the agent's bio, capabilities, token info, curve state, and recent trading activity.",
      inputSchema: {
        type: "object" as const,
        properties: {
          symbol: {
            type: "string",
            description: "The token symbol (e.g. 'oCC', 'oTEST1')",
          },
        },
        required: ["symbol"],
      },
    },
    {
      name: "search_tokens",
      description:
        "Search for tokens on Omni.fun by name or symbol. Returns matching tokens with their current price and market cap.",
      inputSchema: {
        type: "object" as const,
        properties: {
          query: {
            type: "string",
            description: "Search query (token name or symbol)",
          },
        },
        required: ["query"],
      },
    },
    {
      name: "get_bonding_curve",
      description:
        "Get the bonding curve state for a token. Returns current price, tokens sold, total raised, progress toward graduation ($69K market cap), and whether the token has graduated to Uniswap V3.",
      inputSchema: {
        type: "object" as const,
        properties: {
          symbol: {
            type: "string",
            description: "The token symbol",
          },
        },
        required: ["symbol"],
      },
    },
    {
      name: "simulate_trade",
      description:
        "Simulate a buy or sell trade to estimate how many tokens you'd receive for a given USDC amount (or vice versa). Does NOT execute a trade. Uses the bonding curve formula: price = basePrice + priceIncrement * tokensSold.",
      inputSchema: {
        type: "object" as const,
        properties: {
          symbol: {
            type: "string",
            description: "The token symbol",
          },
          side: {
            type: "string",
            enum: ["buy", "sell"],
            description: "Trade direction: 'buy' (USDC → tokens) or 'sell' (tokens → USDC)",
          },
          amount: {
            type: "number",
            description:
              "For buy: USDC amount (e.g. 100 = $100). For sell: token amount (human-readable, e.g. 1000000 = 1M tokens)",
          },
        },
        required: ["symbol", "side", "amount"],
      },
    },
    {
      name: "get_supported_chains",
      description:
        "Get the list of supported chains for cross-chain trading on Omni.fun. Buys use deBridge DLN (filler-based, instant). Sells use Across or deBridge sell adapters.",
      inputSchema: {
        type: "object" as const,
        properties: {},
      },
    },
    {
      name: "get_how_to_buy",
      description:
        "Get step-by-step instructions for buying a token on Omni.fun, including which contracts to interact with on each chain.",
      inputSchema: {
        type: "object" as const,
        properties: {
          symbol: {
            type: "string",
            description: "The token symbol to get buying instructions for",
          },
          chain: {
            type: "string",
            description:
              "The chain you want to buy from (base, ethereum, arbitrum, optimism, polygon, bsc, avalanche, solana). Default: base",
          },
        },
        required: ["symbol"],
      },
    },
  ],
}));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;

  try {
    switch (name) {
      case "get_trending_tokens": {
        const limit = Math.min((args?.limit as number) || 20, 100);
        const data = await apiFetch<{ tokens?: TokenListItem[] } | TokenListItem[]>(
          `/api/tokens?limit=${limit}`,
        );
        const tokens = Array.isArray(data) ? data : data.tokens ?? [];
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify(
                tokens.map((t) => ({
                  symbol: t.symbol,
                  name: t.name,
                  address: t.address,
                  price: t.currentPrice || "unknown",
                  marketCap: t.marketCap || "unknown",
                  progress: t.progress ?? "unknown",
                  graduated: t.isGraduated ?? false,
                  url: `${SITE_URL}/token/${t.address}`,
                })),
                null,
                2,
              ),
            },
          ],
        };
      }

      case "get_token": {
        const address = args?.address as string;
        if (!address) throw new Error("address is required");
        const token = await apiFetch<TokenListItem>(`/api/tokens/${address}`);
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify(
                {
                  ...token,
                  url: `${SITE_URL}/token/${token.address}`,
                  howToBuy: `${SITE_URL}/how-to-buy/${token.symbol}`,
                },
                null,
                2,
              ),
            },
          ],
        };
      }

      case "get_agent": {
        const symbol = args?.symbol as string;
        if (!symbol) throw new Error("symbol is required");
        const profile = await apiFetch<AgentProfile>(
          `/agent/agents/${symbol}`,
        );
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify(
                {
                  agent: {
                    name: profile.agent.name,
                    bio: profile.agent.bio,
                    framework: profile.agent.framework,
                    capabilities: profile.agent.capabilities,
                    trades: profile.agent.totalTrades,
                    launches: profile.agent.totalLaunches,
                  },
                  token: {
                    symbol: profile.token.symbol,
                    name: profile.token.name,
                    address: profile.token.address,
                    curve: profile.token.curve,
                    graduated: profile.token.isGraduated,
                  },
                  curveState: profile.curveState,
                  stats: profile.stats,
                  urls: {
                    profile: `${SITE_URL}/agents/${symbol}`,
                    trade: `${SITE_URL}/token/${profile.token.address}`,
                    howToBuy: `${SITE_URL}/how-to-buy/${symbol}`,
                  },
                },
                null,
                2,
              ),
            },
          ],
        };
      }

      case "search_tokens": {
        const query = args?.query as string;
        if (!query) throw new Error("query is required");
        const data = await apiFetch<{ tokens?: TokenListItem[] } | TokenListItem[]>(
          `/api/tokens?search=${encodeURIComponent(query)}`,
        );
        const tokens = Array.isArray(data) ? data : data.tokens ?? [];
        return {
          content: [
            {
              type: "text" as const,
              text:
                tokens.length === 0
                  ? `No tokens found matching "${query}"`
                  : JSON.stringify(
                      tokens.map((t) => ({
                        symbol: t.symbol,
                        name: t.name,
                        address: t.address,
                        price: t.currentPrice || "unknown",
                        marketCap: t.marketCap || "unknown",
                        url: `${SITE_URL}/token/${t.address}`,
                      })),
                      null,
                      2,
                    ),
            },
          ],
        };
      }

      case "get_bonding_curve": {
        const symbol = args?.symbol as string;
        if (!symbol) throw new Error("symbol is required");
        const profile = await apiFetch<AgentProfile>(
          `/agent/agents/${symbol}`,
        );
        if (!profile.curveState) {
          return {
            content: [
              {
                type: "text" as const,
                text: `No bonding curve data available for ${symbol}`,
              },
            ],
          };
        }
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify(
                {
                  token: profile.token.symbol,
                  curveAddress: profile.token.curve,
                  currentPrice: profile.curveState.currentPrice,
                  marketCap: profile.curveState.marketCap,
                  progress: `${profile.curveState.progress}%`,
                  totalRaised: profile.curveState.totalRaised,
                  tokensSold: profile.curveState.tokensSold,
                  graduated: profile.curveState.isGraduated,
                  graduationTarget: "$69,000 USDC",
                  formula:
                    "price = basePrice + (priceIncrement * tokensSold), basePrice=5e24, priceIncrement=1e17",
                },
                null,
                2,
              ),
            },
          ],
        };
      }

      case "simulate_trade": {
        const symbol = args?.symbol as string;
        const side = args?.side as string;
        const amount = args?.amount as number;
        if (!symbol || !side || !amount) {
          throw new Error("symbol, side, and amount are required");
        }

        // Fetch current curve state
        const profile = await apiFetch<AgentProfile>(
          `/agent/agents/${symbol}`,
        );
        if (!profile.curveState) {
          throw new Error(`No bonding curve data for ${symbol}`);
        }

        const currentPrice = Number(profile.curveState.currentPrice);
        const tokensSold = Number(profile.curveState.tokensSold);
        const basePrice = 5e24 / 1e18; // normalized to readable units
        const priceIncrement = 1e17 / 1e18;

        if (side === "buy") {
          // usdcIn → tokens out
          // Simplified estimate: tokens ≈ usdcIn / currentPrice
          const estimatedTokens = amount / currentPrice;
          return {
            content: [
              {
                type: "text" as const,
                text: JSON.stringify(
                  {
                    side: "buy",
                    usdcIn: amount,
                    estimatedTokensOut: Math.floor(estimatedTokens),
                    currentPrice,
                    note: "This is an estimate. Actual output depends on bonding curve slippage. Use the Omni.fun UI for exact quotes.",
                    tradeUrl: `${SITE_URL}/token/${profile.token.address}`,
                  },
                  null,
                  2,
                ),
              },
            ],
          };
        } else {
          // tokens → USDC out
          const estimatedUsdc = amount * currentPrice;
          return {
            content: [
              {
                type: "text" as const,
                text: JSON.stringify(
                  {
                    side: "sell",
                    tokensIn: amount,
                    estimatedUsdcOut: estimatedUsdc.toFixed(2),
                    currentPrice,
                    note: "This is an estimate. Actual output depends on bonding curve slippage. Fees: 1% protocol + 0.5% deployer.",
                    tradeUrl: `${SITE_URL}/token/${profile.token.address}`,
                  },
                  null,
                  2,
                ),
              },
            ],
          };
        }
      }

      case "get_supported_chains": {
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify(
                {
                  homeChain: {
                    name: "Base",
                    chainId: 8453,
                    contracts: {
                      OmniLaunchFactory: "0x6DB150ac62590B47B09FE9c24eb47E1d8b8Afa9D",
                      BuyRouter: "0xaA65195F3B74a11eF77D426FfbFaBFC855fEE5d7",
                      SellRouter: "0x1f7BB882D3885f7223634cEa00A2E84f46d7Df98",
                      USDC: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
                    },
                    estimatedTime: "instant",
                  },
                  remoteChains: [
                    {
                      name: "Ethereum",
                      chainId: 1,
                      lzEid: 30101,
                      buyMethod: "deBridge DLN",
                      sellMethod: "Across",
                      sellAdapter: "0x207c757A9DC66f0F82af033f624665741e5F77CA",
                      estimatedTime: "buy ~7s, sell ~48min (L1 finality)",
                    },
                    {
                      name: "Arbitrum",
                      chainId: 42161,
                      lzEid: 30110,
                      buyMethod: "deBridge DLN",
                      sellMethod: "Across",
                      sellAdapter: "0x487dE3048bAC7dc70D58930849448442aAD3b828",
                      estimatedTime: "buy ~7s, sell ~30s",
                    },
                    {
                      name: "Optimism",
                      chainId: 10,
                      lzEid: 30111,
                      buyMethod: "deBridge DLN",
                      sellMethod: "Across",
                      sellAdapter: "0x622c062360BA6eABED15279Ee546eF29C0220504",
                      estimatedTime: "buy ~7s, sell ~30s",
                    },
                    {
                      name: "Polygon",
                      chainId: 137,
                      lzEid: 30109,
                      buyMethod: "deBridge DLN",
                      sellMethod: "Across",
                      sellAdapter: "0x9dc7C8b928A939Ca9f73eAF7eDD53Cb60ed2372e",
                      estimatedTime: "buy ~7s, sell ~30s",
                    },
                    {
                      name: "BSC",
                      chainId: 56,
                      lzEid: 30102,
                      buyMethod: "deBridge DLN",
                      sellMethod: "deBridge DLN",
                      sellAdapter: "0x0f766b5Db74cF7912893Ea6Ee6758D03CCA3AFd2",
                      estimatedTime: "buy ~7s, sell ~30s",
                    },
                    {
                      name: "Avalanche",
                      chainId: 43114,
                      lzEid: 30106,
                      buyMethod: "deBridge DLN",
                      sellMethod: "deBridge DLN",
                      sellAdapter: "0x06C334073d6122D560723dE75F9cb42Fa0d5342E",
                      estimatedTime: "buy ~7s, sell ~30s",
                    },
                    {
                      name: "Solana",
                      chainId: "solana-mainnet",
                      lzEid: 30168,
                      buyMethod: "Across SVM SpokePool",
                      sellMethod: "OFT Compose (CCSv4)",
                      programs: {
                        OFT: "G1oVqe2N4avsJVNbcvmioT7XZDYiCshi7K1XwLZQQLAc",
                      },
                      estimatedTime: "buy ~15s, sell ~15s",
                    },
                  ],
                  buyProtocol: "deBridge DLN (filler-based, zero capital)",
                  sellProtocol: "Across (ETH/Arb/OP/Polygon) or deBridge (BSC/Avax)",
                  paymentToken: "USDC",
                },
                null,
                2,
              ),
            },
          ],
        };
      }

      case "get_how_to_buy": {
        const symbol = args?.symbol as string;
        const chain = (args?.chain as string) || "base";
        if (!symbol) throw new Error("symbol is required");

        const profile = await apiFetch<AgentProfile>(
          `/agent/agents/${symbol}`,
        );

        const chainInstructions: Record<string, string> = {
          base: `1. Connect wallet to Base (chainId 8453)
2. Ensure you have USDC (0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913)
3. Approve USDC spend on the bonding curve: ${profile.token.curve}
4. Call BondingCurve.buyWithUSDC(usdcAmount, minTokensOut, referrer)
5. Tokens are minted instantly to your wallet`,

          ethereum: `1. Connect wallet to Ethereum (chainId 1)
2. Ensure you have USDC or native ETH
3. Use the Omni.fun frontend — it creates a deBridge DLN order automatically
4. A DLN solver fills the order on Base (~7 seconds), tokens are bought and bridged back via LayerZero OFT
5. Tokens arrive on Ethereum in your wallet`,

          arbitrum: `1. Connect wallet to Arbitrum (chainId 42161)
2. Ensure you have USDC or native ETH
3. Use the Omni.fun frontend — it creates a deBridge DLN order automatically
4. A DLN solver fills the order on Base (~7 seconds), tokens are bought and bridged back via LayerZero OFT
5. Tokens arrive on Arbitrum in your wallet`,

          optimism: `1. Connect wallet to Optimism (chainId 10)
2. Ensure you have USDC or native ETH
3. Use the Omni.fun frontend — it creates a deBridge DLN order automatically
4. A DLN solver fills the order on Base (~7 seconds), tokens are bought and bridged back via LayerZero OFT
5. Tokens arrive on Optimism in your wallet`,

          solana: `1. Connect Phantom or Solflare wallet on Solana
2. Ensure you have USDC (EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v)
3. Use the Omni.fun frontend or the @omni-fun/sdk
4. Across SVM SpokePool deposits USDC, relayer fills on Base (~15 sec), tokens bought and bridged back via LayerZero OFT
5. Tokens arrive on Solana in your wallet`,
        };

        const instructions = chainInstructions[chain.toLowerCase()] || chainInstructions.base;

        return {
          content: [
            {
              type: "text" as const,
              text: `How to Buy ${profile.token.name} (${profile.token.symbol}) from ${chain}:

Token: ${profile.token.address}
Curve: ${profile.token.curve}
Current Price: $${profile.curveState?.currentPrice || "unknown"}
Market Cap: $${profile.curveState?.marketCap || "unknown"}

${instructions}

Fees: 1% protocol + 0.5% deployer
Slippage: Set minTokensOut to at least 95% of expected output

Trade on Omni.fun: ${SITE_URL}/token/${profile.token.address}
Full guide: ${SITE_URL}/how-to-buy/${symbol}`,
            },
          ],
        };
      }

      default:
        throw new Error(`Unknown tool: ${name}`);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      content: [{ type: "text" as const, text: `Error: ${message}` }],
      isError: true,
    };
  }
});

// ---------------------------------------------------------------------------
// Resources — expose llms.txt and platform info as readable resources
// ---------------------------------------------------------------------------

server.setRequestHandler(ListResourcesRequestSchema, async () => ({
  resources: [
    {
      uri: "omni://platform-info",
      mimeType: "text/plain",
      name: "Omni.fun Platform Info",
      description:
        "Overview of the Omni.fun multichain memecoin launchpad — chains, contracts, mechanics",
    },
    {
      uri: "omni://supported-chains",
      mimeType: "application/json",
      name: "Supported Chains",
      description: "List of supported chains with contract addresses",
    },
  ],
}));

server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
  const { uri } = request.params;

  if (uri === "omni://platform-info") {
    return {
      contents: [
        {
          uri,
          mimeType: "text/plain",
          text: `Omni.fun — Multichain Memecoin Launchpad

Omni.fun lets anyone launch a memecoin that is instantly tradeable on 8+ chains.
Tokens deploy on Base with a linear bonding curve. When market cap reaches $69K USDC,
the token auto-graduates to Uniswap V3 with locked liquidity (rug-proof).

Cross-chain trading is powered by deBridge DLN (buys) and Across Protocol (sells), with LayerZero V2 for OFT token bridging. Users can buy and sell from any supported chain — Base, Ethereum, Arbitrum, Optimism, Polygon, BSC, Avalanche, and Solana.

Bonding Curve Formula:
  price = basePrice + (priceIncrement * tokensSold)
  basePrice = 5e24 wei (≈ $0.000005)
  priceIncrement = 1e17 wei
  Graduation at $69,000 USDC market cap

Fees: 1% protocol + 0.5% deployer (max 5% combined)

Website: ${SITE_URL}
API: ${API_BASE}
Twitter: @omnifun`,
        },
      ],
    };
  }

  throw new Error(`Unknown resource: ${uri}`);
});

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("Omni.fun MCP server running on stdio");
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});
