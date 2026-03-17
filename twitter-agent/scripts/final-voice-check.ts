/**
 * Final voice check — generates tweets from real snapshot and shows
 * exactly what would be posted (with sig, lowercase, truncation).
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { detectSignals } from '../src/analysis/signals.js';
import { generateTweet } from '../src/voice/venice.js';
import { OAGENT_SIG } from '../src/voice/venice.js';
import type { ChainSnapshot } from '../src/data/types.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const snapshotDir = path.resolve(__dirname, '../data/snapshots');

async function main() {
  const files = fs.readdirSync(snapshotDir).sort();
  const snap = JSON.parse(fs.readFileSync(path.join(snapshotDir, files[files.length - 1]), 'utf-8')) as ChainSnapshot;

  const prev: ChainSnapshot = JSON.parse(JSON.stringify(snap));
  prev.layerzero.totalMessages24h = Math.floor(snap.layerzero.totalMessages24h * 0.8);
  prev.totals.crossChainVolume24h = snap.totals.crossChainVolume24h * 0.75;
  prev.totals.protocolRoutedPercent = snap.totals.protocolRoutedPercent - 3;
  prev.totals.manualBridgePercent = prev.totals.manualBridgePercent + 3;

  const signals = detectSignals(snap, prev);

  console.log('=== FINAL VOICE CHECK — exactly as posted ===\n');

  for (const sig of signals.slice(0, 3)) {
    const body = await generateTweet(sig.category, sig.dataContext, sig.baseLens);
    const full = body + OAGENT_SIG;

    console.log('┌─────────────────────────────────────────────');
    console.log(`│ [${sig.category}] ${sig.reason}`);
    console.log('├─────────────────────────────────────────────');
    console.log(full.split('\n').map(l => `│ ${l}`).join('\n'));
    console.log(`│ (body: ${body.length} chars, total: ${full.length} codepoints)`);
    console.log('└─────────────────────────────────────────────\n');
  }
}

main().catch(e => { console.error(e); process.exit(1); });
