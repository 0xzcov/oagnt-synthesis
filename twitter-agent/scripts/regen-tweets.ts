/**
 * Quick regeneration test — pull real data, generate tweets with updated prompt.
 */
import { pullAllData } from '../src/cycles/pulse.js';
import { detectSignals } from '../src/analysis/signals.js';
import { generateTweet } from '../src/voice/venice.js';
import type { ChainSnapshot } from '../src/data/types.js';

async function main() {
  console.log('Pulling real data...');
  const snap = await pullAllData();
  console.log(`LZ msgs: ${snap.layerzero.totalMessages24h.toLocaleString()} | Volume: $${(snap.totals.crossChainVolume24h / 1e6).toFixed(0)}M | Protocols: ${Object.keys(snap.protocols).length}`);
  console.log('');

  // Synthetic previous for deltas
  const prev: ChainSnapshot = JSON.parse(JSON.stringify(snap));
  prev.layerzero.totalMessages24h = Math.floor(snap.layerzero.totalMessages24h * 0.8);
  prev.totals.crossChainVolume24h = snap.totals.crossChainVolume24h * 0.75;
  prev.totals.protocolRoutedPercent = snap.totals.protocolRoutedPercent - 3;
  prev.totals.manualBridgePercent = prev.totals.manualBridgePercent + 3;

  const signals = detectSignals(snap, prev);
  console.log(`${signals.length} signals\n`);

  for (const sig of signals.slice(0, 4)) {
    console.log(`--- [${sig.category}] ${sig.reason} ---`);
    const tweet = await generateTweet(sig.category, sig.dataContext, sig.baseLens);
    console.log(`"${tweet}"`);
    console.log(`(${tweet.length} chars)\n`);
  }
}

main().catch(e => { console.error(e); process.exit(1); });
