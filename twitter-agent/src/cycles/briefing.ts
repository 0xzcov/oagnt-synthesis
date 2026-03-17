import { pullAllData } from './pulse.js';
import { generateBriefingThread } from '../voice/venice.js';
import { postThread } from '../twitter/post.js';
import { alertTelegram } from '../monitoring.js';
import type { ChainSnapshot } from '../data/types.js';

function formatSnapshotForVenice(snapshot: ChainSnapshot): string {
  const lines: string[] = [];

  lines.push(`=== Cross-Chain Data Summary ===`);
  lines.push(`Timestamp: ${new Date(snapshot.timestamp).toISOString()}`);
  lines.push('');

  // Totals
  lines.push(`Total cross-chain volume (24h): $${(snapshot.totals.crossChainVolume24h / 1_000_000).toFixed(1)}M`);
  lines.push(`Protocol-routed: ${snapshot.totals.protocolRoutedPercent.toFixed(1)}%`);
  lines.push(`Manual bridges: ${snapshot.totals.manualBridgePercent.toFixed(1)}%`);
  lines.push('');

  // Protocol breakdown
  lines.push('Protocol routing breakdown:');
  const sorted = Object.entries(snapshot.protocols)
    .sort(([, a], [, b]) => b.volume24h - a.volume24h);
  for (const [name, data] of sorted) {
    lines.push(`  ${name}: ${data.percentOfTotal.toFixed(1)}% ($${(data.volume24h / 1_000_000).toFixed(1)}M)`);
  }
  lines.push('');

  // LayerZero
  lines.push(`LayerZero messages (24h): ${snapshot.layerzero.totalMessages24h.toLocaleString()}`);
  lines.push(`  Base as source: ${snapshot.layerzero.baseAsSource}`);
  lines.push(`  Base as destination: ${snapshot.layerzero.baseAsDest}`);
  if (snapshot.layerzero.topOApps.length > 0) {
    lines.push(`  Top OApps: ${snapshot.layerzero.topOApps.slice(0, 5).map(a => `${a.name} (${a.messages})`).join(', ')}`);
  }
  if (snapshot.layerzero.newOApps.length > 0) {
    lines.push(`  New OApps detected: ${snapshot.layerzero.newOApps.join(', ')}`);
  }
  lines.push('');

  // Base metrics
  lines.push('Base metrics:');
  lines.push(`  Net flow (24h): $${(snapshot.base.netFlow24h / 1_000_000).toFixed(1)}M`);
  lines.push(`  Consecutive inflow days: ${snapshot.base.consecutiveInflowDays}`);
  lines.push(`  OFT deployments this month: ${snapshot.base.oftDeploymentsThisMonth}`);
  lines.push(`  % choosing Base as home: ${snapshot.base.oftDeploymentsChoseBase > 0 ? ((snapshot.base.oftDeploymentsChoseBase / snapshot.base.oftDeploymentsThisMonth) * 100).toFixed(0) : 0}%`);
  lines.push('');

  // omni.fun
  if (snapshot.omnifun.totalTokens > 0) {
    lines.push('omni.fun platform:');
    lines.push(`  Active tokens: ${snapshot.omnifun.activeTokens}`);
    lines.push(`  Total launched: ${snapshot.omnifun.totalTokens}`);
    lines.push(`  Graduations today: ${snapshot.omnifun.graduations24h}`);
    lines.push(`  New launches today: ${snapshot.omnifun.newLaunches24h}`);
    lines.push(`  Platform volume (24h): $${snapshot.omnifun.totalVolume24h.toFixed(2)}`);
  }

  return lines.join('\n');
}

export async function runDailyBriefing() {
  console.log(`[briefing] ${new Date().toISOString()} — Generating daily briefing...`);

  try {
    const snapshot = await pullAllData();
    const formatted = formatSnapshotForVenice(snapshot);
    const thread = await generateBriefingThread(formatted);

    if (thread.length < 3) {
      console.warn('[briefing] Thread too short, skipping');
      await alertTelegram('Daily briefing: Venice generated too few tweets');
      return;
    }

    console.log(`[briefing] Generated ${thread.length}-tweet thread`);
    thread.forEach((t, i) => console.log(`  ${i + 1}. ${t.slice(0, 80)}...`));

    const ids = await postThread(thread, 'flow');
    console.log(`[briefing] Posted thread: ${ids.length} tweets`);
  } catch (err: any) {
    console.error('[briefing] Error:', err.message);
    await alertTelegram(`Briefing error: ${err.message}`);
  }
}

export async function runWeeklyBriefing() {
  console.log(`[weekly] ${new Date().toISOString()} — Generating weekly briefing...`);

  try {
    const snapshot = await pullAllData();
    const formatted = formatSnapshotForVenice(snapshot);

    // Add weekly framing
    const weeklyContext = `This is a WEEKLY summary. Write a comprehensive 6-8 tweet thread reviewing the week's cross-chain activity. Include week-over-week comparisons where possible. Note Base's position in the weekly data. End with a forward-looking observation.\n\n${formatted}`;

    const thread = await generateBriefingThread(weeklyContext);

    if (thread.length >= 3) {
      const ids = await postThread(thread, 'routing');
      console.log(`[weekly] Posted weekly thread: ${ids.length} tweets`);
    }
  } catch (err: any) {
    console.error('[weekly] Error:', err.message);
    await alertTelegram(`Weekly briefing error: ${err.message}`);
  }
}
