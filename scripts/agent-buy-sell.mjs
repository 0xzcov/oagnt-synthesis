import 'dotenv/config';
import { createWalletClient, createPublicClient, http } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { base } from 'viem/chains';

const API_BASE = 'https://api.omni.fun';
const API_KEY = process.env.OAGENT_API_KEY;
const OAGNT_CURVE = '0x217f594ce0c9adc3d07c858d4c23d389a698d2e1';
const OAGNT_TOKEN = '0x0f6942401d0ebcfef32ada7680c415ec767b43a8';
const RPC = process.env.RPC_BASE;

const pk = process.env.TEST_PRIVATE_KEY;
const account = privateKeyToAccount(pk.startsWith('0x') ? pk : `0x${pk}`);
const wallet = createWalletClient({ account, chain: base, transport: http(RPC) });
const pub = createPublicClient({ chain: base, transport: http(RPC) });

async function executeTrade(action, body) {
  console.log(`\n=== ${action.toUpperCase()} ===`);
  const res = await fetch(`${API_BASE}/agent/trade`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-API-Key': API_KEY },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  console.log(`Trade ID: ${data.tradeId}, TXs: ${data.transactions?.length || 0}`);
  if (data.quote) console.log(`Quote:`, JSON.stringify(data.quote));
  if (!data.transactions?.length) { console.error('No TXs:', JSON.stringify(data).slice(0, 200)); return null; }

  let lastHash;
  for (const tx of data.transactions) {
    console.log(`  ${tx.description}...`);
    const hash = await wallet.sendTransaction({ to: tx.to, data: tx.data, value: BigInt(tx.value || '0') });
    const receipt = await pub.waitForTransactionReceipt({ hash });
    console.log(`  ${receipt.status === 'success' ? 'OK' : 'FAIL'}: ${hash}`);
    if (receipt.status !== 'success') return null;
    lastHash = hash;
    if (tx.description.includes('Approve')) {
      await new Promise(r => setTimeout(r, 3000));
    }
  }

  if (data.tradeId && lastHash) {
    const confirmRes = await fetch(`${API_BASE}/agent/trade/confirm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-API-Key': API_KEY },
      body: JSON.stringify({ tradeId: data.tradeId, txHash: lastHash, status: 'confirmed' }),
    });
    const confirmData = await confirmRes.json();
    console.log(`Confirmed trade ${confirmData.trade?.id}: ${confirmData.trade?.status}`);
  }
  return lastHash;
}

// 1. Buy $15 USDC worth of oAGNT
await executeTrade('buy', {
  action: 'buy', curve: OAGNT_CURVE, amount: '15000000', chain: 'base', slippageBps: 500,
});

// 2. Sell 500K oAGNT
await executeTrade('sell', {
  action: 'sell', curve: OAGNT_CURVE, token: OAGNT_TOKEN, amount: '500000000000000000000000',
  chain: 'base', slippageBps: 500,
});

console.log('\nDone!');
