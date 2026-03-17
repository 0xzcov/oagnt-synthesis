// @ts-nocheck
// @elizaos/plugin-omnifun
// Omni.fun Multichain Memecoin Launchpad Plugin for ElizaOS
// Enables agents to launch, trade, and monitor multichain memecoins

import type {
  Plugin,
  Action,
  Provider,
  IAgentRuntime,
  Memory,
  State,
  HandlerCallback,
} from "@elizaos/core";

import {
  createWalletClient,
  createPublicClient,
  http,
  parseUnits,
  formatUnits,
  type Address,
  type WalletClient,
  type PublicClient,
  encodeFunctionData,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { base } from "viem/chains";

// ============================================================
// CONSTANTS
// ============================================================

const OMNIFUN_API = "https://api.omni.fun";

const CONTRACTS = {
  factory: "0x6DB150ac62590B47B09FE9c24eb47E1d8b8Afa9D" as Address,  // V8
  buyRouter: "0xaA65195F3B74a11eF77D426FfbFaBFC855fEE5d7" as Address,
  sellRouter: "0x1f7BB882D3885f7223634cEa00A2E84f46d7Df98" as Address,
  usdc: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913" as Address,
} as const;

const FACTORY_ABI = [
  {
    name: "launchFor",
    type: "function",
    inputs: [
      { name: "deployer", type: "address" },
      { name: "name", type: "string" },
      { name: "symbol", type: "string" },
    ],
    outputs: [
      { name: "token", type: "address" },
      { name: "curve", type: "address" },
    ],
    stateMutability: "nonpayable",
  },
  {
    name: "launch",
    type: "function",
    inputs: [
      { name: "name", type: "string" },
      { name: "symbol", type: "string" },
    ],
    outputs: [
      { name: "token", type: "address" },
      { name: "curve", type: "address" },
    ],
    stateMutability: "payable",
  },
] as const;

const BUYROUTER_ABI = [
  {
    name: "buy",
    type: "function",
    inputs: [
      { name: "curve", type: "address" },
      { name: "usdcAmount", type: "uint256" },
      { name: "minTokensOut", type: "uint256" },
    ],
    outputs: [{ name: "tokensOut", type: "uint256" }],
    stateMutability: "nonpayable",
  },
] as const;

const SELLROUTER_ABI = [
  {
    name: "sell",
    type: "function",
    inputs: [
      { name: "curve", type: "address" },
      { name: "tokenAmount", type: "uint256" },
      { name: "minUsdcOut", type: "uint256" },
    ],
    outputs: [{ name: "usdcOut", type: "uint256" }],
    stateMutability: "nonpayable",
  },
] as const;

const ERC20_ABI = [
  {
    name: "approve",
    type: "function",
    inputs: [
      { name: "spender", type: "address" },
      { name: "amount", type: "uint256" },
    ],
    outputs: [{ name: "", type: "bool" }],
    stateMutability: "nonpayable",
  },
  {
    name: "balanceOf",
    type: "function",
    inputs: [{ name: "account", type: "address" }],
    outputs: [{ name: "", type: "uint256" }],
    stateMutability: "view",
  },
] as const;

// ============================================================
// WALLET HELPERS
// ============================================================

function getWalletClient(runtime: IAgentRuntime): WalletClient | null {
  const pk = runtime.getSetting("OMNIFUN_AGENT_WALLET_PRIVATE_KEY");
  if (!pk) return null;
  const account = privateKeyToAccount(pk.startsWith("0x") ? pk as `0x${string}` : `0x${pk}`);
  return createWalletClient({ account, chain: base, transport: http() });
}

function getPublicClient(): PublicClient {
  return createPublicClient({ chain: base, transport: http() });
}

// ============================================================
// API HELPERS
// ============================================================

async function omnifunGet(path: string): Promise<any> {
  const res = await fetch(`${OMNIFUN_API}${path}`);
  if (!res.ok) throw new Error(`Omni.fun API ${res.status}: ${res.statusText}`);
  return res.json();
}

function formatUSDC(raw: string | number): string {
  return (Number(raw) / 1e6).toFixed(2);
}

function formatTokens(raw: string | number): string {
  return (Number(raw) / 1e18).toLocaleString(undefined, { maximumFractionDigits: 0 });
}

function formatPrice(raw: string | number): string {
  const price = Number(raw) / 1e24;
  if (price < 0.0001) return price.toExponential(2);
  return price.toFixed(6);
}

// ============================================================
// ACTIONS
// ============================================================

const launchTokenAction: Action = {
  name: "OMNIFUN_LAUNCH_TOKEN",
  description:
    "Launch a new multichain memecoin on Omni.fun. The token deploys on Base and becomes instantly tradeable across 8 chains via LayerZero OFT.",
  similes: [
    "launch token on omni.fun",
    "create memecoin",
    "deploy multichain token",
    "launch a coin",
    "create a new token on omnifun",
    "deploy token omni",
  ],
  examples: [
    [
      {
        user: "user",
        content: { text: "Launch a token called DogeCoin with symbol DOGE on Omni.fun" },
      },
      {
        user: "assistant",
        content: {
          text: "Launching DogeCoin (DOGE) on Omni.fun...",
          action: "OMNIFUN_LAUNCH_TOKEN",
        },
      },
    ],
  ],
  validate: async (_runtime: IAgentRuntime, message: Memory): Promise<boolean> => {
    const text = message.content?.text?.toLowerCase() || "";
    return (
      (text.includes("launch") || text.includes("deploy") || text.includes("create")) &&
      (text.includes("token") || text.includes("coin") || text.includes("memecoin"))
    );
  },
  handler: async (
    runtime: IAgentRuntime,
    message: Memory,
    _state?: State,
    _options?: any,
    callback?: HandlerCallback
  ) => {
    const text = message.content?.text || "";

    // Extract name and symbol from message
    // Pattern: "Launch <NAME> with symbol <SYMBOL>" or "Create <NAME> (<SYMBOL>)"
    const symbolMatch = text.match(/symbol\s+([A-Z0-9]{1,10})/i) ||
                        text.match(/\(([A-Z0-9]{1,10})\)/i) ||
                        text.match(/ticker\s+([A-Z0-9]{1,10})/i);
    const nameMatch = text.match(/(?:launch|create|deploy)\s+(?:a\s+)?(?:token\s+)?(?:called\s+)?["']?([^"'(]+?)["']?\s+(?:with|on|\()/i) ||
                      text.match(/(?:launch|create|deploy)\s+["']?([^"']+?)["']?\s+(?:token|coin)/i);

    if (!symbolMatch || !nameMatch) {
      callback?.({
        text: "I need a token name and symbol to launch. Example: \"Launch DogeCoin with symbol DOGE on Omni.fun\"",
      });
      return true;
    }

    const tokenName = nameMatch[1].trim();
    const tokenSymbol = symbolMatch[1].toUpperCase();

    const wallet = getWalletClient(runtime);
    if (!wallet) {
      callback?.({
        text: `To launch ${tokenName} (${tokenSymbol}), I need the OMNIFUN_AGENT_WALLET_PRIVATE_KEY environment variable set.\n\nAlternatively, call \`launch("${tokenName}", "${tokenSymbol}")\` on the OmniLaunchFactory at \`${CONTRACTS.factory}\` on Base.`,
      });
      return true;
    }

    try {
      callback?.({ text: `Launching ${tokenName} (${tokenSymbol}) on Omni.fun...` });

      const publicClient = getPublicClient();

      // Use launch() (not launchFor) — the agent is the deployer
      const hash = await wallet.writeContract({
        address: CONTRACTS.factory,
        abi: FACTORY_ABI,
        functionName: "launch",
        args: [tokenName, tokenSymbol],
      });

      const receipt = await publicClient.waitForTransactionReceipt({ hash });

      if (receipt.status === "reverted") {
        callback?.({ text: `Transaction reverted. The token name or symbol may already be taken. TX: ${hash}` });
        return true;
      }

      // Parse logs for LaunchCreated event to get token + curve addresses
      // For now, report the TX hash — the API will index it
      callback?.({
        text: `${tokenName} (${tokenSymbol}) launched on Omni.fun!\n\nTX: https://basescan.org/tx/${hash}\n\nThe token is now live on Base and will be tradeable across 8 chains via LayerZero OFT. Check the token page at https://omni.fun once indexing completes (~10s).`,
      });
    } catch (err: any) {
      const msg = err.shortMessage || err.message || String(err);
      callback?.({ text: `Launch failed: ${msg}` });
    }
    return true;
  },
};

const buyTokenAction: Action = {
  name: "OMNIFUN_BUY_TOKEN",
  description: "Buy tokens on an Omni.fun bonding curve using USDC on Base.",
  similes: [
    "buy token on omni.fun",
    "buy memecoin",
    "ape into token",
    "buy on bonding curve",
    "purchase token",
  ],
  examples: [
    [
      {
        user: "user",
        content: { text: "Buy 10 USDC worth of token 0x7cc5342ac7aDa44574DBcb4c10EfeCeC1F85dF33 on Omni.fun" },
      },
      {
        user: "assistant",
        content: {
          text: "Buying 10 USDC worth on the bonding curve...",
          action: "OMNIFUN_BUY_TOKEN",
        },
      },
    ],
  ],
  validate: async (_runtime: IAgentRuntime, message: Memory): Promise<boolean> => {
    const text = message.content?.text?.toLowerCase() || "";
    return text.includes("buy") && (text.includes("omni") || text.includes("0x"));
  },
  handler: async (
    runtime: IAgentRuntime,
    message: Memory,
    _state?: State,
    _options?: any,
    callback?: HandlerCallback
  ) => {
    const text = message.content?.text || "";

    const addrMatch = text.match(/0x[a-fA-F0-9]{40}/);
    const amountMatch = text.match(/(\d+(?:\.\d+)?)\s*(?:usdc|usd|\$)/i) ||
                        text.match(/(?:buy|spend|invest)\s+(\d+(?:\.\d+)?)/i);

    if (!addrMatch || !amountMatch) {
      callback?.({
        text: "I need a curve address and USDC amount. Example: \"Buy 10 USDC of 0x7cc534... on Omni.fun\"",
      });
      return true;
    }

    const curveAddress = addrMatch[0] as Address;
    const usdcAmount = parseUnits(amountMatch[1], 6); // USDC has 6 decimals

    const wallet = getWalletClient(runtime);
    if (!wallet) {
      callback?.({
        text: `Set OMNIFUN_AGENT_WALLET_PRIVATE_KEY to execute trades. To buy manually:\n1. Approve USDC to BuyRouter: \`usdc.approve(${CONTRACTS.buyRouter}, ${usdcAmount})\`\n2. Buy: \`buyRouter.buy(${curveAddress}, ${usdcAmount}, 0)\``,
      });
      return true;
    }

    try {
      const publicClient = getPublicClient();

      // Step 1: Approve USDC
      callback?.({ text: `Approving ${amountMatch[1]} USDC to BuyRouter...` });
      const approveHash = await wallet.writeContract({
        address: CONTRACTS.usdc,
        abi: ERC20_ABI,
        functionName: "approve",
        args: [CONTRACTS.buyRouter, usdcAmount],
      });
      await publicClient.waitForTransactionReceipt({ hash: approveHash });

      // Step 2: Buy with 2% slippage (minTokensOut = 0 for simplicity, auto-slippage on-chain)
      callback?.({ text: `Buying tokens on curve ${curveAddress}...` });
      const buyHash = await wallet.writeContract({
        address: CONTRACTS.buyRouter,
        abi: BUYROUTER_ABI,
        functionName: "buy",
        args: [curveAddress, usdcAmount, 0n],
      });
      const receipt = await publicClient.waitForTransactionReceipt({ hash: buyHash });

      if (receipt.status === "reverted") {
        callback?.({ text: `Buy transaction reverted. The curve may be graduated or paused. TX: ${buyHash}` });
        return true;
      }

      callback?.({
        text: `Buy successful! Spent ${amountMatch[1]} USDC on curve ${curveAddress}.\n\nTX: https://basescan.org/tx/${buyHash}\n\nTokens are in your wallet on Base. They can be bridged to any of 8 chains via LayerZero OFT.`,
      });
    } catch (err: any) {
      callback?.({ text: `Buy failed: ${err.shortMessage || err.message}` });
    }
    return true;
  },
};

const sellTokenAction: Action = {
  name: "OMNIFUN_SELL_TOKEN",
  description: "Sell tokens back to an Omni.fun bonding curve for USDC on Base.",
  similes: [
    "sell token on omni.fun",
    "sell memecoin",
    "dump token",
    "sell on bonding curve",
  ],
  examples: [
    [
      {
        user: "user",
        content: { text: "Sell 100000 tokens on curve 0x7cc534... on Omni.fun" },
      },
      {
        user: "assistant",
        content: {
          text: "Selling 100,000 tokens on the bonding curve...",
          action: "OMNIFUN_SELL_TOKEN",
        },
      },
    ],
  ],
  validate: async (_runtime: IAgentRuntime, message: Memory): Promise<boolean> => {
    const text = message.content?.text?.toLowerCase() || "";
    return text.includes("sell") && (text.includes("omni") || text.includes("0x"));
  },
  handler: async (
    runtime: IAgentRuntime,
    message: Memory,
    _state?: State,
    _options?: any,
    callback?: HandlerCallback
  ) => {
    const text = message.content?.text || "";

    // Need: token address, curve address, amount
    const addresses = text.match(/0x[a-fA-F0-9]{40}/g);
    const amountMatch = text.match(/(\d+(?:\.\d+)?)\s*(?:tokens?|coins?)/i) ||
                        text.match(/(?:sell|dump)\s+(\d+(?:\.\d+)?)/i);

    if (!addresses || addresses.length < 1 || !amountMatch) {
      callback?.({
        text: "I need a curve address and token amount. Example: \"Sell 100000 tokens on curve 0x7cc534...\"",
      });
      return true;
    }

    // If two addresses provided, first is token, second is curve. If one, it's the curve.
    const curveAddress = (addresses.length >= 2 ? addresses[1] : addresses[0]) as Address;
    const tokenAmount = parseUnits(amountMatch[1], 18); // Tokens have 18 decimals

    const wallet = getWalletClient(runtime);
    if (!wallet) {
      callback?.({
        text: `Set OMNIFUN_AGENT_WALLET_PRIVATE_KEY to execute trades.`,
      });
      return true;
    }

    try {
      const publicClient = getPublicClient();

      // Look up the token address from the curve
      let tokenAddress: Address;
      try {
        const tokenData = await omnifunGet(`/api/tokens/${curveAddress}`);
        tokenAddress = tokenData.address as Address;
      } catch {
        callback?.({ text: "Could not find token for this curve. Provide both token and curve addresses." });
        return true;
      }

      // Step 1: Approve tokens to SellRouter
      callback?.({ text: `Approving ${amountMatch[1]} tokens to SellRouter...` });
      const approveHash = await wallet.writeContract({
        address: tokenAddress,
        abi: ERC20_ABI,
        functionName: "approve",
        args: [CONTRACTS.sellRouter, tokenAmount],
      });
      await publicClient.waitForTransactionReceipt({ hash: approveHash });

      // Step 2: Sell
      callback?.({ text: `Selling tokens on curve ${curveAddress}...` });
      const sellHash = await wallet.writeContract({
        address: CONTRACTS.sellRouter,
        abi: SELLROUTER_ABI,
        functionName: "sell",
        args: [curveAddress, tokenAmount, 0n],
      });
      const receipt = await publicClient.waitForTransactionReceipt({ hash: sellHash });

      if (receipt.status === "reverted") {
        callback?.({ text: `Sell transaction reverted. TX: ${sellHash}` });
        return true;
      }

      callback?.({
        text: `Sell successful! Sold ${amountMatch[1]} tokens on curve ${curveAddress}.\n\nTX: https://basescan.org/tx/${sellHash}\n\nUSDC has been sent to your wallet on Base.`,
      });
    } catch (err: any) {
      callback?.({ text: `Sell failed: ${err.shortMessage || err.message}` });
    }
    return true;
  },
};

const getTrendingAction: Action = {
  name: "OMNIFUN_GET_TRENDING",
  description: "Get trending tokens on Omni.fun by 24h volume and trade velocity.",
  similes: [
    "trending tokens",
    "hot memecoins",
    "top tokens on omnifun",
    "what's trending on omni.fun",
    "popular tokens",
    "what's hot",
  ],
  examples: [
    [
      {
        user: "user",
        content: { text: "What's trending on Omni.fun?" },
      },
      {
        user: "assistant",
        content: {
          text: "Let me check the trending tokens on Omni.fun...",
          action: "OMNIFUN_GET_TRENDING",
        },
      },
    ],
  ],
  validate: async (_runtime: IAgentRuntime, message: Memory): Promise<boolean> => {
    const text = message.content?.text?.toLowerCase() || "";
    return text.includes("trending") || text.includes("popular") || text.includes("hot");
  },
  handler: async (
    _runtime: IAgentRuntime,
    _message: Memory,
    _state?: State,
    _options?: any,
    callback?: HandlerCallback
  ) => {
    try {
      const data = await omnifunGet("/api/trending?limit=10");
      const tokens = data.tokens || [];
      if (tokens.length === 0) {
        callback?.({ text: "No trending tokens found on Omni.fun right now." });
        return true;
      }

      const lines = tokens.map(
        (t: any, i: number) =>
          `${i + 1}. **${t.name}** (${t.symbol}) — Vol 24h: $${Number(t.volume_24h || 0).toLocaleString()} | MCap: $${Number(t.market_cap || 0).toLocaleString()} | ${t.is_graduated ? "Graduated" : `${(t.progress || 0).toFixed(1)}% to grad`}`
      );

      callback?.({
        text: `Trending on Omni.fun:\n\n${lines.join("\n")}`,
      });
    } catch (err: any) {
      callback?.({ text: `Error fetching trending: ${err.message}` });
    }
    return true;
  },
};

const getTokenAction: Action = {
  name: "OMNIFUN_GET_TOKEN",
  description:
    "Get details about a specific token on Omni.fun by address, name, or symbol.",
  similes: [
    "token info",
    "token details",
    "check token",
    "look up token",
    "token price",
    "search token",
  ],
  examples: [
    [
      {
        user: "user",
        content: { text: "What's the price of oTEST1 on Omni.fun?" },
      },
      {
        user: "assistant",
        content: {
          text: "Let me look up oTEST1 on Omni.fun...",
          action: "OMNIFUN_GET_TOKEN",
        },
      },
    ],
  ],
  validate: async (_runtime: IAgentRuntime, message: Memory): Promise<boolean> => {
    const text = message.content?.text?.toLowerCase() || "";
    return (
      text.includes("token") || text.includes("price") || text.includes("info") ||
      text.includes("look up") || text.includes("search")
    );
  },
  handler: async (
    _runtime: IAgentRuntime,
    message: Memory,
    _state?: State,
    _options?: any,
    callback?: HandlerCallback
  ) => {
    const text = message.content?.text || "";
    const addrMatch = text.match(/0x[a-fA-F0-9]{40}/);

    if (addrMatch) {
      try {
        const data = await omnifunGet(`/api/tokens/${addrMatch[0]}`);
        const cs = data.curve_state;
        callback?.({
          text: `**${data.name}** (${data.symbol})\nAddress: \`${data.address}\`\nCurve: \`${data.curve}\`\nPrice: $${cs ? formatPrice(cs.currentPrice) : "N/A"}\nMarket Cap: $${cs ? Number(cs.marketCap).toLocaleString() : "N/A"}\nProgress: ${cs ? cs.progress.toFixed(1) : "N/A"}%\nGraduated: ${data.isGraduated ? "Yes (Uniswap V3)" : "No (bonding curve)"}\nCreator: \`${data.creator || "N/A"}\``,
        });
      } catch (err: any) {
        callback?.({ text: `Token not found: ${err.message}` });
      }
    } else {
      // Search by name/symbol
      const query = text
        .replace(/omni\.?fun/gi, "")
        .replace(/price|info|details|look\s?up|of|on|the|token|search|for|what'?s?/gi, "")
        .trim();
      if (query) {
        try {
          const data = await omnifunGet(`/api/search?q=${encodeURIComponent(query)}`);
          const results = data.tokens?.results || [];
          if (results.length === 0) {
            callback?.({ text: `No tokens found for "${query}".` });
          } else {
            const lines = results
              .slice(0, 5)
              .map((t: any) => `- **${t.name}** (${t.symbol}) — \`${t.address}\` ${t.is_graduated ? "(Graduated)" : ""}`);
            callback?.({ text: `Search results for "${query}":\n${lines.join("\n")}` });
          }
        } catch (err: any) {
          callback?.({ text: `Search error: ${err.message}` });
        }
      } else {
        callback?.({ text: "Provide a token address or name to look up." });
      }
    }
    return true;
  },
};

const getCurveStateAction: Action = {
  name: "OMNIFUN_CURVE_STATE",
  description: "Get the live on-chain bonding curve state for an Omni.fun token.",
  similes: [
    "curve state",
    "bonding curve",
    "market cap",
    "tokens sold",
    "how much raised",
    "curve progress",
  ],
  examples: [
    [
      {
        user: "user",
        content: { text: "What's the curve state for 0x7cc534..." },
      },
      {
        user: "assistant",
        content: {
          text: "Checking the bonding curve state...",
          action: "OMNIFUN_CURVE_STATE",
        },
      },
    ],
  ],
  validate: async (_runtime: IAgentRuntime, message: Memory): Promise<boolean> => {
    const text = message.content?.text?.toLowerCase() || "";
    return text.includes("curve") || text.includes("bonding") || text.includes("raised") || text.includes("progress");
  },
  handler: async (
    _runtime: IAgentRuntime,
    message: Memory,
    _state?: State,
    _options?: any,
    callback?: HandlerCallback
  ) => {
    const text = message.content?.text || "";
    const addrMatch = text.match(/0x[a-fA-F0-9]{40}/);
    if (!addrMatch) {
      callback?.({ text: "Provide the curve or token contract address." });
      return true;
    }
    try {
      const data = await omnifunGet(`/api/tokens/${addrMatch[0]}/state`);
      callback?.({
        text: `Bonding Curve State:\n\nCurve: \`${data.curve}\`\nCurrent Price: $${formatPrice(data.price)}\nProgress: ${data.progress.toFixed(1)}%\nTokens Sold: ${formatTokens(data.tokensSold)}\nUSDC Raised: $${formatUSDC(data.totalRaisedUsdc)}\nMarket Cap: $${Number(data.marketCapUsdc).toLocaleString()}\nGraduated: ${data.isGraduated ? "Yes (Uniswap V3)" : "No — still on bonding curve"}`,
      });
    } catch (err: any) {
      callback?.({ text: `Error fetching curve state: ${err.message}` });
    }
    return true;
  },
};

const getStatsAction: Action = {
  name: "OMNIFUN_STATS",
  description: "Get Omni.fun platform statistics — tokens, volume, trades, chains.",
  similes: ["platform stats", "omnifun stats", "how many tokens", "total volume", "platform numbers"],
  examples: [
    [
      {
        user: "user",
        content: { text: "How's Omni.fun doing?" },
      },
      {
        user: "assistant",
        content: { text: "Pulling up the platform stats...", action: "OMNIFUN_STATS" },
      },
    ],
  ],
  validate: async (_runtime: IAgentRuntime, message: Memory): Promise<boolean> => {
    const text = message.content?.text?.toLowerCase() || "";
    return text.includes("stats") || text.includes("numbers") || text.includes("how many") || text.includes("total");
  },
  handler: async (
    _runtime: IAgentRuntime,
    _message: Memory,
    _state?: State,
    _options?: any,
    callback?: HandlerCallback
  ) => {
    try {
      const data = await omnifunGet("/api/analytics/dashboard/v2");
      const alltime = data.alltime || {};
      const today = data.today || {};
      const chains = await omnifunGet("/api/chains");

      callback?.({
        text: `Omni.fun Platform Stats:\n\n**All Time:**\nTotal Tokens: ${alltime.total_tokens || "N/A"}\nGraduated: ${alltime.graduated_tokens || "N/A"}\nTotal Volume: $${Number(alltime.total_volume_usdc || 0).toLocaleString()}\nTotal Trades: ${Number(alltime.total_trades || 0).toLocaleString()}\n\n**Today:**\nTrades: ${today.total_trades || 0}\nVolume: $${Number(today.total_volume_usdc || 0).toLocaleString()}\nNew Tokens: ${today.tokens_launched || 0}\n\nActive Chains: ${chains.liveChains || 8} (EVM + Solana)`,
      });
    } catch (err: any) {
      callback?.({ text: `Error fetching stats: ${err.message}` });
    }
    return true;
  },
};

const getSupportedChainsAction: Action = {
  name: "OMNIFUN_CHAINS",
  description: "Get the list of blockchains supported by Omni.fun for cross-chain trading.",
  similes: [
    "supported chains",
    "which chains",
    "what blockchains",
    "available networks",
  ],
  examples: [
    [
      {
        user: "user",
        content: { text: "What chains does Omni.fun support?" },
      },
      {
        user: "assistant",
        content: { text: "Let me check the supported chains...", action: "OMNIFUN_CHAINS" },
      },
    ],
  ],
  validate: async (_runtime: IAgentRuntime, message: Memory): Promise<boolean> => {
    const text = message.content?.text?.toLowerCase() || "";
    return text.includes("chain") || text.includes("network") || text.includes("blockchain");
  },
  handler: async (
    _runtime: IAgentRuntime,
    _message: Memory,
    _state?: State,
    _options?: any,
    callback?: HandlerCallback
  ) => {
    try {
      const data = await omnifunGet("/api/chains?status=live");
      const chains = data.chains || [];
      const lines = chains.map(
        (c: any) => `- **${c.name}** (${c.nativeCurrency?.symbol || "?"}) — ${c.shortName === "base" ? "Home Chain" : "Cross-Chain Buy + Sell"}`
      );
      callback?.({
        text: `Omni.fun Supported Chains (${chains.length}):\n\n${lines.join("\n")}\n\nEvery token launched on Omni.fun is tradeable on all these chains via LayerZero OFT.`,
      });
    } catch (err: any) {
      callback?.({ text: `Error fetching chains: ${err.message}` });
    }
    return true;
  },
};

// ============================================================
// PROVIDERS
// ============================================================

const omnifunInfoProvider: Provider = {
  get: async (_runtime: IAgentRuntime, _message: Memory, _state?: State) => {
    return `Omni.fun is a multichain memecoin launchpad. Tokens deploy on Base and are instantly tradeable across 8 chains via LayerZero OFT. Bonding curve auto-graduates to Uniswap V3 at $69K market cap. Deployers earn 0.5% fees on all trades across all chains. API: ${OMNIFUN_API}. Factory: ${CONTRACTS.factory}. BuyRouter: ${CONTRACTS.buyRouter}. SellRouter: ${CONTRACTS.sellRouter}.`;
  },
};

// ============================================================
// PLUGIN EXPORT
// ============================================================

export const omnifunPlugin: Plugin = {
  name: "@elizaos/plugin-omnifun",
  description:
    "Omni.fun multichain memecoin launchpad. Launch tokens across 8 chains, buy/sell on bonding curves, monitor trending tokens, and track cross-chain activity.",
  actions: [
    launchTokenAction,
    buyTokenAction,
    sellTokenAction,
    getTrendingAction,
    getTokenAction,
    getCurveStateAction,
    getStatsAction,
    getSupportedChainsAction,
  ],
  providers: [omnifunInfoProvider],
  evaluators: [],
  services: [],
};

export default omnifunPlugin;
