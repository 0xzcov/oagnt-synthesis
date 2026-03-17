/**
 * Regenerate tweets from cached snapshot — avoids DeFi Llama rate limit.
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { detectSignals } from '../src/analysis/signals.js';
import { generateTweet } from '../src/voice/venice.js';
import type { ChainSnapshot } from '../src/data/types.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const snapshotDir = path.resolve(__dirname, '../data/snapshots');

async function main() {
  // Load most recent snapshot
  const files = fs.readdirSync(snapshotDir).sort();
  const latest = JSON.parse(fs.readFileSync(path.join(snapshotDir, files[files.length - 1]), 'utf-8')) as ChainSnapshot;

  console.log(`Snapshot: ${new Date(latest.timestamp).toISOString()}`);
  console.log(`LZ msgs: ${latest.layerzero.totalMessages24h.toLocaleString()} | Volume: $${(latest.totals.crossChainVolume24h / 1e6).toFixed(0)}M | Protocols: ${Object.keys(latest.protocols).length}`);
  console.log('');

  // Synthetic previous
  const prev: ChainSnapshot = JSON.parse(JSON.stringify(latest));
  prev.layerzero.totalMessages24h = Math.floor(latest.layerzero.totalMessages24h * 0.8);
  prev.totals.crossChainVolume24h = latest.totals.crossChainVolume24h * 0.75;
  prev.totals.protocolRoutedPercent = latest.totals.protocolRoutedPercent - 3;
  prev.totals.manualBridgePercent = prev.totals.manualBridgePercent + 3;

  const signals = detectSignals(latest, prev);
  console.log(`${signals.length} signals\n`);

  for (const sig of signals.slice(0, 4)) {
    console.log(`--- [${sig.category}] ${sig.reason} ---`);
    const tweet = await generateTweet(sig.category, sig.dataContext, sig.baseLens);
    console.log(`"${tweet}"`);
    console.log(`(${tweet.length} chars)\n`);
  }
}

main().catch(e => { console.error(e); process.exit(1); });
