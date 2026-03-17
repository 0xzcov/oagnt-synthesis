#!/usr/bin/env node
/**
 * uniswap-swap-proof.mjs — Execute real Uniswap swaps on Base mainnet
 * via the Uniswap Trading API (Developer Platform API key).
 *
 * Proves: API key works, 3-step flow executes, real TxIDs on Basescan.
 * Uses Permit2 signing as required by Uniswap's Universal Router.
 *
 * Usage: node scripts/uniswap-swap-proof.mjs
 */

import { createPublicClient, createWalletClient, http, parseUnits, formatUnits, formatEther, maxUint256 } from 'viem';
import { base } from 'viem/chains';
import { privateKeyToAccount } from 'viem/accounts';
import 'dotenv/config';
import { config } from 'dotenv';
import { resolve } from 'path';

// Load both .env files
config({ path: resolve(process.cwd(), '.env') });
config({ path: resolve(process.cwd(), 'api/.env') });

// ── Config ──────────────────────────────────────────────────────────────────

const UNISWAP_API_URL = 'https://trade-api.gateway.uniswap.org/v1';
const UNISWAP_API_KEY = process.env.UNISWAP_API_KEY;
const PRIVATE_KEY = process.env.TEST_PRIVATE_KEY;
const RPC_URL = process.env.BASE_RPC_URL;

const USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const WETH = '0x4200000000000000000000000000000000000006';
const PERMIT2 = '0x000000000022D473030F116dDEE9F6B43aC78BA3';
const BASE_CHAIN_ID = 8453;

if (!UNISWAP_API_KEY) { console.error('Missing UNISWAP_API_KEY in api/.env'); process.exit(1); }
if (!PRIVATE_KEY) { console.error('Missing TEST_PRIVATE_KEY in .env'); process.exit(1); }
if (!RPC_URL) { console.error('Missing BASE_RPC_URL in .env'); process.exit(1); }

const account = privateKeyToAccount(PRIVATE_KEY.startsWith('0x') ? PRIVATE_KEY : `0x${PRIVATE_KEY}`);
const publicClient = createPublicClient({ chain: base, transport: http(RPC_URL) });
const walletClient = createWalletClient({ account, chain: base, transport: http(RPC_URL) });

const ERC20_ABI = [
  { name: 'balanceOf', type: 'function', inputs: [{ type: 'address', name: 'account' }], outputs: [{ type: 'uint256' }], stateMutability: 'view' },
  { name: 'allowance', type: 'function', inputs: [{ type: 'address', name: 'owner' }, { type: 'address', name: 'spender' }], outputs: [{ type: 'uint256' }], stateMutability: 'view' },
  { name: 'approve', type: 'function', inputs: [{ type: 'address', name: 'spender' }, { type: 'uint256', name: 'amount' }], outputs: [{ type: 'bool' }] },
];

const HEADERS = {
  'Content-Type': 'application/json',
  'x-universal-router-version': '2.0',
  'x-api-key': UNISWAP_API_KEY,
};

// ── Uniswap Trading API helpers ─────────────────────────────────────────────

async function checkApproval(token, amount) {
  const res = await fetch(`${UNISWAP_API_URL}/check_approval`, {
    method: 'POST',
    headers: HEADERS,
    body: JSON.stringify({
      walletAddress: account.address,
      token,
      amount: amount.toString(),
      chainId: BASE_CHAIN_ID,
    }),
  });
  if (!res.ok) throw new Error(`check_approval ${res.status}: ${await res.text()}`);
  return res.json();
}

async function getQuote(tokenIn, tokenOut, amount, slippageTolerance = 5.0) {
  const res = await fetch(`${UNISWAP_API_URL}/quote`, {
    method: 'POST',
    headers: HEADERS,
    body: JSON.stringify({
      swapper: account.address,
      tokenIn,
      tokenOut,
      tokenInChainId: String(BASE_CHAIN_ID),
      tokenOutChainId: String(BASE_CHAIN_ID),
      amount: amount.toString(),
      type: 'EXACT_INPUT',
      slippageTolerance,
      routingPreference: 'BEST_PRICE',
    }),
  });
  if (!res.ok) throw new Error(`quote ${res.status}: ${await res.text()}`);
  return res.json();
}

async function getSwapCalldata(quoteResponse, permit2Signature) {
  // Build swap request from quote
  const swapRequest = { ...quoteResponse };

  // If we have a Permit2 signature, include it
  if (permit2Signature && quoteResponse.permitData) {
    swapRequest.signature = permit2Signature;
  } else {
    // Strip permitData if we don't have a signature
    delete swapRequest.permitData;
  }
  delete swapRequest.permitTransaction;

  const res = await fetch(`${UNISWAP_API_URL}/swap`, {
    method: 'POST',
    headers: HEADERS,
    body: JSON.stringify(swapRequest),
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`swap ${res.status}: ${errText}`);
  }
  const data = await res.json();
  if (!data.swap?.data || data.swap.data === '0x') throw new Error('swap.data is empty');
  return data;
}

// ── Permit2 signing ─────────────────────────────────────────────────────────

async function signPermit2(permitData) {
  if (!permitData) return null;

  const signature = await walletClient.signTypedData({
    domain: permitData.domain,
    types: permitData.types,
    primaryType: 'PermitSingle',
    message: permitData.values,
  });

  return signature;
}

// ── Ensure ERC20 approval to Permit2 ────────────────────────────────────────

async function ensurePermit2Approval(token) {
  const allowance = await publicClient.readContract({
    address: token,
    abi: ERC20_ABI,
    functionName: 'allowance',
    args: [account.address, PERMIT2],
  });

  if (allowance > 0n) {
    console.log(`  Permit2 allowance already set: ${allowance}`);
    return null;
  }

  console.log('  Approving token to Permit2 (max)...');
  const hash = await walletClient.writeContract({
    address: token,
    abi: ERC20_ABI,
    functionName: 'approve',
    args: [PERMIT2, maxUint256],
  });
  console.log(`  Approve TX: ${hash}`);
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  console.log(`  Approve status: ${receipt.status}`);
  if (receipt.status !== 'success') throw new Error('Permit2 approval failed');
  await new Promise(r => setTimeout(r, 2000));
  return hash;
}

// ── Execute a swap ──────────────────────────────────────────────────────────

async function executeSwap(label, tokenIn, tokenOut, amountRaw) {
  console.log(`\n${'='.repeat(60)}`);
  console.log(`${label}`);
  console.log(`${'='.repeat(60)}`);

  const isNativeIn = tokenIn === WETH; // WETH can be swapped as native ETH

  // Step 0: Ensure Permit2 approval for ERC20 tokens
  if (!isNativeIn) {
    console.log('\n[0] Ensuring Permit2 approval...');
    await ensurePermit2Approval(tokenIn);
  }

  // Step 1: Check approval via Uniswap API
  console.log('\n[1/3] Checking approval via Trading API...');
  const approvalResult = await checkApproval(tokenIn, amountRaw);

  if (approvalResult.approval) {
    console.log(`  API says approval needed → sending TX to ${approvalResult.approval.to}`);
    const approveTxHash = await walletClient.sendTransaction({
      to: approvalResult.approval.to,
      data: approvalResult.approval.data,
      value: BigInt(approvalResult.approval.value || '0'),
    });
    console.log(`  Approve TX: ${approveTxHash}`);
    const approveReceipt = await publicClient.waitForTransactionReceipt({ hash: approveTxHash });
    console.log(`  Approve status: ${approveReceipt.status}`);
    if (approveReceipt.status !== 'success') throw new Error('Approve failed');
    await new Promise(r => setTimeout(r, 3000));
  } else {
    console.log('  Already approved');
  }

  // Step 2: Get quote
  console.log('\n[2/3] Getting quote...');
  const quoteResponse = await getQuote(tokenIn, tokenOut, amountRaw);

  const routing = quoteResponse.routing;
  let outputAmount;
  if (routing === 'CLASSIC') {
    outputAmount = quoteResponse.quote?.output?.amount || '0';
  } else {
    outputAmount = quoteResponse.quote?.orderInfo?.outputs?.[0]?.startAmount || '0';
  }
  const gasFeeUSD = routing === 'CLASSIC' ? (quoteResponse.quote?.gasFeeUSD || 'N/A') : 'gasless';

  const tokenInSymbol = tokenIn === USDC ? 'USDC' : 'WETH';
  const tokenOutSymbol = tokenOut === USDC ? 'USDC' : 'WETH';
  const amountInFormatted = tokenIn === USDC ? formatUnits(BigInt(amountRaw), 6) : formatEther(BigInt(amountRaw));
  const amountOutFormatted = tokenOut === USDC ? formatUnits(BigInt(outputAmount), 6) : formatEther(BigInt(outputAmount));

  console.log(`  Routing: ${routing}`);
  console.log(`  Input:  ${amountInFormatted} ${tokenInSymbol}`);
  console.log(`  Output: ~${amountOutFormatted} ${tokenOutSymbol}`);
  console.log(`  Gas:    $${gasFeeUSD}`);

  // Step 2.5: Sign Permit2 if needed
  let permit2Sig = null;
  if (quoteResponse.permitData) {
    console.log('\n  Signing Permit2 typed data...');
    permit2Sig = await signPermit2(quoteResponse.permitData);
    console.log(`  Permit2 signature: ${permit2Sig.slice(0, 20)}...`);
  }

  // Step 3: Get swap calldata and execute
  console.log('\n[3/3] Getting swap calldata & executing...');
  const swapResponse = await getSwapCalldata(quoteResponse, permit2Sig);

  console.log(`  Router: ${swapResponse.swap.to}`);

  const txHash = await walletClient.sendTransaction({
    to: swapResponse.swap.to,
    data: swapResponse.swap.data,
    value: BigInt(swapResponse.swap.value || '0'),
    gas: swapResponse.swap.gasLimit ? BigInt(swapResponse.swap.gasLimit) : undefined,
  });

  console.log(`  TX submitted: ${txHash}`);
  const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash });
  console.log(`  Status: ${receipt.status}`);
  console.log(`  Block:  ${receipt.blockNumber}`);
  console.log(`  Gas used: ${receipt.gasUsed}`);
  console.log(`\n  Basescan: https://basescan.org/tx/${txHash}`);

  if (receipt.status !== 'success') throw new Error(`Swap TX reverted: ${txHash}`);

  return { txHash, receipt, routing, amountIn: amountInFormatted, amountOut: amountOutFormatted, tokenInSymbol, tokenOutSymbol };
}

// ── Main ────────────────────────────────────────────────────────────────────

async function main() {
  console.log('Uniswap Trading API — Mainnet Swap Proof');
  console.log(`Wallet: ${account.address}`);
  console.log(`API Key: ${UNISWAP_API_KEY.slice(0, 8)}...`);

  // Check balances
  const ethBal = await publicClient.getBalance({ address: account.address });
  const usdcBal = await publicClient.readContract({ address: USDC, abi: ERC20_ABI, functionName: 'balanceOf', args: [account.address] });

  console.log(`\nBalances (before):`);
  console.log(`  ETH:  ${formatEther(ethBal)}`);
  console.log(`  USDC: ${formatUnits(usdcBal, 6)}`);

  if (usdcBal < parseUnits('10', 6)) {
    console.error('Need at least $10 USDC'); process.exit(1);
  }

  const results = [];

  // ── Swap 1: USDC → WETH (swap_buy equivalent) ────────────────────────────
  const buyAmount = parseUnits('5', 6); // $5 USDC
  const swap1 = await executeSwap(
    'SWAP 1: $5 USDC → WETH (swap_buy proof)',
    USDC, WETH, buyAmount.toString()
  );
  results.push(swap1);

  // Wait for RPC propagation
  await new Promise(r => setTimeout(r, 3000));

  // ── Swap 2: WETH → USDC (swap_sell equivalent) ───────────────────────────
  const wethBal = await publicClient.readContract({ address: WETH, abi: ERC20_ABI, functionName: 'balanceOf', args: [account.address] });

  console.log(`\nWETH balance after swap 1: ${formatEther(wethBal)}`);

  if (wethBal === 0n) {
    console.error('No WETH to sell — swap 1 may have failed'); process.exit(1);
  }

  const swap2 = await executeSwap(
    'SWAP 2: WETH → USDC (swap_sell proof)',
    WETH, USDC, wethBal.toString()
  );
  results.push(swap2);

  // ── Final balances ────────────────────────────────────────────────────────
  const ethBalAfter = await publicClient.getBalance({ address: account.address });
  const usdcBalAfter = await publicClient.readContract({ address: USDC, abi: ERC20_ABI, functionName: 'balanceOf', args: [account.address] });

  console.log(`\n${'='.repeat(60)}`);
  console.log('SUMMARY');
  console.log(`${'='.repeat(60)}`);
  console.log(`\nBalances (after):`);
  console.log(`  ETH:  ${formatEther(ethBalAfter)}`);
  console.log(`  USDC: ${formatUnits(usdcBalAfter, 6)}`);
  console.log(`  Net USDC cost: ${formatUnits(usdcBal - usdcBalAfter, 6)} (swap spread + gas)`);

  console.log(`\n${'─'.repeat(60)}`);
  console.log('VERIFIABLE TX HASHES (for Synthesis judges):');
  console.log(`${'─'.repeat(60)}`);
  for (const r of results) {
    console.log(`\n  ${r.tokenInSymbol} → ${r.tokenOutSymbol} (${r.routing}):`);
    console.log(`    TX:   ${r.txHash}`);
    console.log(`    Link: https://basescan.org/tx/${r.txHash}`);
    console.log(`    In:   ${r.amountIn} ${r.tokenInSymbol}`);
    console.log(`    Out:  ~${r.amountOut} ${r.tokenOutSymbol}`);
  }

  console.log(`\nAPI Key: ${UNISWAP_API_KEY.slice(0, 8)}... (Uniswap Developer Platform)`);
  console.log(`Wallet:  ${account.address}`);
  console.log(`Chain:   Base (${BASE_CHAIN_ID})`);
  console.log(`Permit2: Used for ERC20 token approvals`);
  console.log('Done.');
}

main().catch(err => { console.error('\nFATAL:', err.message || err); process.exit(1); });
