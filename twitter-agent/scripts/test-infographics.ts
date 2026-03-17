/**
 * Smoke-test: render all 4 infographic templates to PNG files.
 * Uses realistic data so we can visually verify layout, fonts, alignment.
 *
 * Usage: npx tsx scripts/test-infographics.ts
 * Output: data/test-infographics/*.png
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  renderInfographic,
  type DailyVolumeData,
  type ProtocolRoutingData,
  type WeeklyComparisonData,
  type LZMessagesData,
} from '../src/infographics/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.resolve(__dirname, '../data/test-infographics');

async function main() {
  if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });

  // ── 1. Daily Volume ──────────────────────────────────────────────────
  console.log('[1/4] Rendering dailyVolume...');
  const dailyData: DailyVolumeData = {
    totalVolume: 863_300_000,
    date: '2026-03-16',
    breakdown: [
      { protocol: 'Stargate', volume: 350_000_000, percent: 40.5 },
      { protocol: 'CCTP', volume: 245_000_000, percent: 28.4 },
      { protocol: 'Across', volume: 155_000_000, percent: 18.0 },
      { protocol: 'deBridge', volume: 68_000_000, percent: 7.9 },
      { protocol: 'Manual', volume: 45_300_000, percent: 5.2 },
    ],
  };
  const dailyPng = await renderInfographic('dailyVolume', dailyData);
  fs.writeFileSync(path.join(outDir, '1-daily-volume.png'), dailyPng);
  console.log(`  ✓ ${dailyPng.length} bytes > 1-daily-volume.png`);

  // ── 2. Protocol Routing ──────────────────────────────────────────────
  console.log('[2/4] Rendering protocolRouting...');
  const routingData: ProtocolRoutingData = {
    protocolRoutedPercent: 94.8,
    manualBridgePercent: 5.2,
    breakdown: [
      { protocol: 'Stargate', percent: 42.7, volume: 350_000_000 },
      { protocol: 'CCTP', percent: 29.9, volume: 245_000_000 },
      { protocol: 'Across', percent: 18.9, volume: 155_000_000 },
      { protocol: 'deBridge', percent: 8.5, volume: 68_000_000 },
    ],
  };
  const routingPng = await renderInfographic('protocolRouting', routingData);
  fs.writeFileSync(path.join(outDir, '2-protocol-routing.png'), routingPng);
  console.log(`  ✓ ${routingPng.length} bytes > 2-protocol-routing.png`);

  // ── 3. Weekly Comparison ─────────────────────────────────────────────
  console.log('[3/4] Rendering weeklyComparison...');
  const weeklyData: WeeklyComparisonData = {
    thisWeek: {
      volume: 5_240_000_000,
      messages: 1_397_000,
      protocolRoutedPercent: 94.8,
      topCorridor: 'Arb > Base',
      newOFTDeployments: 47,
    },
    lastWeek: {
      volume: 4_100_000_000,
      messages: 1_120_000,
      protocolRoutedPercent: 91.2,
      topCorridor: 'ETH > Arb',
      newOFTDeployments: 31,
    },
  };
  const weeklyPng = await renderInfographic('weeklyComparison', weeklyData);
  fs.writeFileSync(path.join(outDir, '3-weekly-comparison.png'), weeklyPng);
  console.log(`  ✓ ${weeklyPng.length} bytes > 3-weekly-comparison.png`);

  // ── 4. LZ Messages ──────────────────────────────────────────────────
  console.log('[4/4] Rendering lzMessages...');
  const lzData: LZMessagesData = {
    totalMessages: 199_549,
    baseAsSource: 14_320,
    baseAsDest: 18_750,
    topOApps: [
      { name: 'Stargate', messages: 79_200 },
      { name: 'USDT0', messages: 42_300 },
      { name: 'OFT Transfers', messages: 31_800 },
      { name: 'Radiant', messages: 18_400 },
      { name: 'Tapioca', messages: 9_100 },
    ],
  };
  const lzPng = await renderInfographic('lzMessages', lzData);
  fs.writeFileSync(path.join(outDir, '4-lz-messages.png'), lzPng);
  console.log(`  ✓ ${lzPng.length} bytes > 4-lz-messages.png`);

  console.log(`\nAll 4 PNGs saved to ${outDir}/`);
}

main().catch(e => { console.error(e); process.exit(1); });
