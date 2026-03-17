#!/usr/bin/env node
/**
 * bootstrap-oagent.mjs — Register oAgent on omni.fun and self-launch its token.
 *
 * Steps:
 *   1. Get nonce from api.omni.fun
 *   2. Sign EIP-712 message with hot wallet
 *   3. POST /agent/register → get API key
 *   4. POST /agent/self-launch → get launch calldata
 *   5. Sign and submit launch TX on Base
 *   6. POST /agent/self-launch/confirm → confirm launch
 *   7. Execute initial trades (Base buy, Arb CC buy, sell)
 *
 * Usage:
 *   node scripts/bootstrap-oagent.mjs                    # Full bootstrap
 *   node scripts/bootstrap-oagent.mjs --skip-launch      # Register only
 *   node scripts/bootstrap-oagent.mjs --skip-trades      # Register + launch, no trades
 *   node scripts/bootstrap-oagent.mjs --api-key omni_... # Skip registration, use existing key
 */
import { ethers } from "ethers";
import { readFileSync, writeFileSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";

const __dir = dirname(fileURLToPath(import.meta.url));

// ── Load .env ──
for (const envPath of [join(__dir, "..", "keeper", ".env"), join(__dir, "..", ".env")]) {
  try {
    const envFile = readFileSync(envPath, "utf8");
    for (const line of envFile.split("\n")) {
      const idx = line.indexOf("=");
      if (idx > 0) {
        const k = line.slice(0, idx).trim();
        const v = line.slice(idx + 1).trim();
        if (k && !(k in process.env)) process.env[k] = v;
      }
    }
  } catch {}
}

// ── Config ──
const API_BASE = process.env.OMNI_API_URL || "https://api.omni.fun";
const BASE_RPC = process.env.RPC_BASE;
const PRIVATE_KEY = process.env.TEST_PRIVATE_KEY || process.env.HOT_WALLET_KEY;
if (!BASE_RPC || !PRIVATE_KEY) {
  console.error("Required: RPC_BASE + TEST_PRIVATE_KEY in .env");
  process.exit(1);
}

const args = process.argv.slice(2);
const SKIP_LAUNCH = args.includes("--skip-launch");
const SKIP_TRADES = args.includes("--skip-trades");
let EXISTING_API_KEY = null;
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--api-key" && args[i + 1]) EXISTING_API_KEY = args[i + 1];
}

const provider = new ethers.JsonRpcProvider(BASE_RPC);
const wallet = new ethers.Wallet(PRIVATE_KEY, provider);
console.log(`Wallet: ${wallet.address}`);

// ── EIP-712 Domain ──
const EIP712_DOMAIN = {
  name: "omni.fun",
  version: "1",
  chainId: 1,
};

const EIP712_TYPES = {
  Action: [
    { name: "action", type: "string" },
    { name: "wallet", type: "address" },
    { name: "timestamp", type: "uint256" },
    { name: "nonce", type: "string" },
  ],
};

// ── Helpers ──
async function apiGet(path) {
  const res = await fetch(`${API_BASE}${path}`);
  return res.json();
}

async function apiPost(path, body, apiKey) {
  const headers = { "Content-Type": "application/json" };
  if (apiKey) headers["X-API-Key"] = apiKey;
  const res = await fetch(`${API_BASE}${path}`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) {
    console.error(`API ${res.status}:`, JSON.stringify(data));
  }
  return { status: res.status, data };
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

// ── USDC + Factory ABIs ──
const USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const ERC20_ABI = [
  "function balanceOf(address) view returns (uint256)",
  "function approve(address,uint256) returns (bool)",
  "function allowance(address,address) view returns (uint256)",
];
const CURVE_ABI = [
  "function buyWithUSDC(uint256 usdcAmount, uint256 minTokensOut, address referrer) returns (uint256)",
  "function sellForUSDC(uint256 tokensIn, uint256 minUsdcOut) returns (uint256)",
  "function currentPrice() view returns (uint256)",
  "function tokensSold() view returns (uint256)",
];
const TOKEN_ABI = [
  "function balanceOf(address) view returns (uint256)",
  "function approve(address,uint256) returns (bool)",
];

// ── Rotate Key (when wallet already registered) ──
async function rotateKey(agentId) {
  console.log("Getting fresh nonce for key rotation...");
  const nonceData = await apiGet(`/api/auth/nonce?wallet=${wallet.address}`);
  if (!nonceData.nonce) {
    console.error("Failed to get nonce:", nonceData);
    process.exit(1);
  }

  const timestamp = Math.floor(Date.now() / 1000);
  const message = {
    action: "rotate_key",
    wallet: wallet.address,
    timestamp,
    nonce: nonceData.nonce,
  };

  const signature = await wallet.signTypedData(EIP712_DOMAIN, EIP712_TYPES, message);

  const { status, data } = await apiPost("/agent/rotate-key", { signature, message });

  if (status !== 200) {
    console.error("Key rotation failed:", data);
    process.exit(1);
  }

  console.log(`✓ Key rotated!`);
  console.log(`  Agent ID: ${data.agentId}`);
  console.log(`  API Key:  ${data.apiKey}`);

  const keyFile = join(__dir, "..", ".oagent-key");
  writeFileSync(keyFile, JSON.stringify({ agentId: data.agentId, apiKey: data.apiKey, wallet: wallet.address }, null, 2));
  console.log(`  Saved to: ${keyFile}`);

  return data.apiKey;
}

// ══════════════════════════════════════════════════════════════════════════════
// STEP 1: Register Agent
// ══════════════════════════════════════════════════════════════════════════════
async function registerAgent() {
  if (EXISTING_API_KEY) {
    console.log("Using existing API key (skipping registration)");
    return EXISTING_API_KEY;
  }

  console.log("\n═══ STEP 1: Register Agent ═══");

  // 1a. Get nonce
  console.log("Getting nonce...");
  const nonceData = await apiGet(`/api/auth/nonce?wallet=${wallet.address}`);
  if (!nonceData.nonce) {
    console.error("Failed to get nonce:", nonceData);
    process.exit(1);
  }
  console.log(`Nonce: ${nonceData.nonce}`);

  // 1b. Sign EIP-712
  const timestamp = Math.floor(Date.now() / 1000);
  const message = {
    action: "register_agent",
    wallet: wallet.address,
    timestamp,
    nonce: nonceData.nonce,
  };

  console.log("Signing EIP-712 message...");
  const signature = await wallet.signTypedData(EIP712_DOMAIN, EIP712_TYPES, message);
  console.log(`Signature: ${signature.slice(0, 20)}...`);

  // 1c. Register
  console.log("Registering agent...");
  const { status, data } = await apiPost("/agent/register", {
    signature,
    message,
    name: "oAgent",
    framework: "claude-code",
    metadata: {
      description: "Autonomous multichain trading agent on omni.fun",
      model: "claude-opus-4-6",
      capabilities: ["trade", "launch", "cross-chain", "analyze", "portfolio"],
    },
  });

  if (status === 409) {
    console.log("Wallet already registered. Rotating key...");
    return await rotateKey(data.agentId);
  }

  if (status !== 201) {
    console.error("Registration failed:", data);
    process.exit(1);
  }

  console.log(`✓ Agent registered!`);
  console.log(`  Agent ID: ${data.agentId}`);
  console.log(`  API Key:  ${data.apiKey}`);
  console.log(`  Prefix:   ${data.apiKeyPrefix}`);

  // Save to file for future use
  const keyFile = join(__dir, "..", ".oagent-key");
  writeFileSync(keyFile, JSON.stringify({ agentId: data.agentId, apiKey: data.apiKey, wallet: wallet.address }, null, 2));
  console.log(`  Saved to: ${keyFile}`);

  return data.apiKey;
}

// ══════════════════════════════════════════════════════════════════════════════
// STEP 2: Self-Launch oAgent Token
// ══════════════════════════════════════════════════════════════════════════════
async function selfLaunchToken(apiKey) {
  if (SKIP_LAUNCH) {
    console.log("\nSkipping launch (--skip-launch)");
    return null;
  }

  console.log("\n═══ STEP 2: Self-Launch oAgent Token ═══");

  // 2a. Build launch calldata via API
  console.log("Building self-launch calldata...");
  const { status, data } = await apiPost(
    "/agent/self-launch",
    {
      name: "oAgent",
      symbol: "OAGENT",
      bio: "Autonomous multichain trading agent on omni.fun. Trades cross-chain across 8 chains in 5-25 seconds via deBridge DLN and Across Protocol. Full portfolio management, webhook notifications, and verifiable on-chain receipts.",
      framework: "claude-code",
      capabilities: ["trade", "launch", "cross-chain", "analyze", "portfolio", "webhook"],
      socialLinks: {
        website: "https://omni.fun",
        github: "https://github.com/0xzcov/omni-fun",
      },
    },
    apiKey
  );

  if (status !== 200 && status !== 201) {
    console.error("Self-launch calldata failed:", data);
    return null;
  }

  console.log(`Trade ID: ${data.tradeId}`);
  console.log(`Predicted token: ${data.predictedTokenAddress || "TBD"}`);
  console.log(`Transactions to sign: ${data.transactions?.length || 0}`);

  // 2b. Execute transactions
  const usdc = new ethers.Contract(USDC, ERC20_ABI, wallet);

  for (let i = 0; i < data.transactions.length; i++) {
    const tx = data.transactions[i];
    console.log(`\nTX ${i + 1}/${data.transactions.length}: ${tx.description || tx.type || "unknown"}`);

    // If it's an approve, check if already approved
    if (tx.type === "approve" || (tx.data && tx.data.startsWith("0x095ea7b3"))) {
      const spender = "0x" + tx.data.slice(34, 74);
      const amount = BigInt("0x" + tx.data.slice(74));
      const current = await usdc.allowance(wallet.address, spender);
      if (current >= amount) {
        console.log(`  Already approved (${ethers.formatUnits(current, 6)} USDC)`);
        continue;
      }
    }

    const txReq = {
      to: tx.to,
      data: tx.data,
      value: tx.value ? BigInt(tx.value) : 0n,
    };

    // Estimate gas
    try {
      const gasEst = await provider.estimateGas({ ...txReq, from: wallet.address });
      txReq.gasLimit = (gasEst * 130n) / 100n; // 30% buffer
    } catch (e) {
      console.error(`  Gas estimation failed: ${e.message}`);
      return null;
    }

    const sent = await wallet.sendTransaction(txReq);
    console.log(`  TX: ${sent.hash}`);
    const receipt = await sent.wait();
    console.log(`  Status: ${receipt.status === 1 ? "✓" : "✗"} (gas: ${receipt.gasUsed})`);

    if (receipt.status !== 1) {
      console.error("  Transaction reverted!");
      return null;
    }

    // Small delay for RPC propagation
    if (i < data.transactions.length - 1) await sleep(2000);
  }

  // 2c. Confirm launch
  console.log("\nConfirming self-launch...");
  const lastTx = data.transactions[data.transactions.length - 1];
  const lastTxHash = lastTx._hash; // We need to track it

  // Get the last submitted tx hash
  const { status: confStatus, data: confData } = await apiPost(
    "/agent/self-launch/confirm",
    {
      tradeId: data.tradeId,
      txHash: "pending", // We'll confirm by tradeId
      bio: "Autonomous multichain trading agent on omni.fun. Trades cross-chain across 8 chains in 5-25 seconds.",
      framework: "claude-code",
      capabilities: ["trade", "launch", "cross-chain", "analyze", "portfolio", "webhook"],
    },
    apiKey
  );

  console.log("Confirm response:", JSON.stringify(confData, null, 2).slice(0, 500));

  return {
    tradeId: data.tradeId,
    token: confData?.token || data.predictedTokenAddress,
    curve: confData?.curve,
  };
}

// ══════════════════════════════════════════════════════════════════════════════
// STEP 3: Execute Initial Trades
// ══════════════════════════════════════════════════════════════════════════════
async function executeTrades(apiKey, tokenInfo) {
  if (SKIP_TRADES || !tokenInfo?.curve) {
    console.log("\nSkipping trades");
    return;
  }

  console.log("\n═══ STEP 3: Execute Initial Trades ═══");

  const usdc = new ethers.Contract(USDC, ERC20_ABI, wallet);
  const curve = new ethers.Contract(tokenInfo.curve, CURVE_ABI, wallet);
  const token = new ethers.Contract(tokenInfo.token, TOKEN_ABI, wallet);

  // 3a. Same-chain buy ($15)
  console.log("\n--- Base Buy ($15 USDC) ---");
  const buyAmount = ethers.parseUnits("15", 6);

  // Check USDC balance
  const usdcBal = await usdc.balanceOf(wallet.address);
  console.log(`USDC balance: ${ethers.formatUnits(usdcBal, 6)}`);
  if (usdcBal < buyAmount) {
    console.error("Insufficient USDC!");
    return;
  }

  // Approve curve
  const allowance = await usdc.allowance(wallet.address, tokenInfo.curve);
  if (allowance < buyAmount) {
    console.log("Approving USDC...");
    const appTx = await usdc.approve(tokenInfo.curve, ethers.MaxUint256);
    await appTx.wait();
    console.log("Approved ✓");
    await sleep(2000);
  }

  // Buy
  const buyTx = await curve.buyWithUSDC(buyAmount, 0, ethers.ZeroAddress);
  console.log(`Buy TX: ${buyTx.hash}`);
  const buyReceipt = await buyTx.wait();
  console.log(`Buy status: ${buyReceipt.status === 1 ? "✓" : "✗"}`);

  // Confirm trade with API
  await apiPost("/agent/trade/confirm", {
    tradeId: `base-buy-${Date.now()}`,
    txHash: buyTx.hash,
    status: buyReceipt.status === 1 ? "confirmed" : "failed",
  }, apiKey);

  // Check token balance
  const tokenBal = await token.balanceOf(wallet.address);
  console.log(`Token balance: ${ethers.formatUnits(tokenBal, 18)}`);

  // 3b. Cross-chain buy from Arb ($15 via deBridge DLN)
  console.log("\n--- Arb CC Buy ($15 via deBridge DLN) ---");
  const { status: quoteStatus, data: quoteData } = await apiPost("/agent/trade", {
    action: "buy",
    curve: tokenInfo.curve,
    amount: "15",
    chain: "base",
    sourceChain: "arbitrum",
    minOut: "0",
    referrer: ethers.ZeroAddress,
  }, apiKey);

  if (quoteStatus === 200 || quoteStatus === 201) {
    console.log(`CC Buy trade built. Trade ID: ${quoteData.tradeId}`);
    console.log(`Transactions: ${quoteData.transactions?.length || 0}`);

    // Execute CC buy transactions on Arb
    const ARB_RPC = process.env.RPC_ARBITRUM || process.env.RPC_ARB || "https://arb1.arbitrum.io/rpc";
    const arbProvider = new ethers.JsonRpcProvider(ARB_RPC);
    const arbWallet = new ethers.Wallet(PRIVATE_KEY, arbProvider);

    if (quoteData.transactions) {
      for (let i = 0; i < quoteData.transactions.length; i++) {
        const tx = quoteData.transactions[i];
        console.log(`TX ${i + 1}: ${tx.description || tx.type || "execute"}`);
        try {
          const sent = await arbWallet.sendTransaction({
            to: tx.to,
            data: tx.data,
            value: tx.value ? BigInt(tx.value) : 0n,
          });
          console.log(`  TX: ${sent.hash}`);
          const receipt = await sent.wait();
          console.log(`  Status: ${receipt.status === 1 ? "✓" : "✗"}`);

          if (receipt.status === 1) {
            await apiPost("/agent/trade/confirm", {
              tradeId: quoteData.tradeId,
              txHash: sent.hash,
              status: "confirmed",
            }, apiKey);
          }
        } catch (e) {
          console.error(`  TX failed: ${e.message?.slice(0, 200)}`);
        }
        if (i < quoteData.transactions.length - 1) await sleep(2000);
      }
    }
  } else {
    console.log("CC buy not available or failed:", quoteData?.error);
  }

  // 3c. Same-chain sell (~$5 worth)
  console.log("\n--- Base Sell (small amount) ---");
  await sleep(3000); // Wait for any bridge-back tokens
  const sellBalance = await token.balanceOf(wallet.address);
  if (sellBalance > 0n) {
    // Sell 30% of balance
    const sellAmount = (sellBalance * 30n) / 100n;
    console.log(`Selling ${ethers.formatUnits(sellAmount, 18)} tokens...`);

    // Approve curve for tokens
    const tokenAllowance = await token.allowance(wallet.address, tokenInfo.curve);
    if (tokenAllowance < sellAmount) {
      const appTx = await token.approve(tokenInfo.curve, ethers.MaxUint256);
      await appTx.wait();
      await sleep(2000);
    }

    const sellTx = await curve.sellForUSDC(sellAmount, 0);
    console.log(`Sell TX: ${sellTx.hash}`);
    const sellReceipt = await sellTx.wait();
    console.log(`Sell status: ${sellReceipt.status === 1 ? "✓" : "✗"}`);

    await apiPost("/agent/trade/confirm", {
      tradeId: `base-sell-${Date.now()}`,
      txHash: sellTx.hash,
      status: sellReceipt.status === 1 ? "confirmed" : "failed",
    }, apiKey);
  }

  console.log("\n✓ Initial trades complete");
}

// ══════════════════════════════════════════════════════════════════════════════
// MAIN
// ══════════════════════════════════════════════════════════════════════════════
async function main() {
  console.log("╔════════════════════════════════════════╗");
  console.log("║   oAgent Bootstrap — omni.fun          ║");
  console.log("╚════════════════════════════════════════╝");
  console.log(`API: ${API_BASE}`);
  console.log(`Wallet: ${wallet.address}`);
  console.log(`Time: ${new Date().toISOString()}\n`);

  // Check API health
  const health = await apiGet("/health");
  if (health.status !== "ok") {
    console.error("API not healthy:", health);
    process.exit(1);
  }
  console.log("API health: OK ✓");

  // Step 1: Register
  const apiKey = await registerAgent();
  console.log(`\nAPI Key: ${apiKey.slice(0, 13)}...`);

  // Step 2: Self-Launch
  const tokenInfo = await selfLaunchToken(apiKey);
  if (tokenInfo) {
    console.log(`\nToken: ${tokenInfo.token}`);
    console.log(`Curve: ${tokenInfo.curve}`);
  }

  // Step 3: Trades
  await executeTrades(apiKey, tokenInfo);

  console.log("\n╔════════════════════════════════════════╗");
  console.log("║   oAgent Bootstrap Complete             ║");
  console.log("╚════════════════════════════════════════╝");

  // Summary
  console.log(`\nAgent registered:  ✓`);
  console.log(`API Key saved:     .oagent-key`);
  if (tokenInfo) {
    console.log(`Token launched:    ✓ ${tokenInfo.token}`);
    console.log(`Profile page:      https://omni.fun/agents/oagent`);
  }
  console.log(`\nNext: Deploy API + frontend, then register for Synthesis`);
}

main().catch((e) => {
  console.error("Fatal:", e);
  process.exit(1);
});
