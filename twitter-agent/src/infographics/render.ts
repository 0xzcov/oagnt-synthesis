import satori from 'satori';
import { Resvg } from '@resvg/resvg-js';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type InfographicTemplate =
  | 'dailyVolume'
  | 'protocolRouting'
  | 'weeklyComparison'
  | 'lzMessages';

export interface DailyVolumeData {
  totalVolume: number; // raw USD
  date: string; // e.g. "2026-03-16"
  breakdown: Array<{ protocol: string; volume: number; percent: number }>;
}

export interface ProtocolRoutingData {
  protocolRoutedPercent: number;
  manualBridgePercent: number;
  breakdown: Array<{ protocol: string; percent: number; volume: number }>;
}

export interface WeeklyComparisonData {
  thisWeek: {
    volume: number;
    messages: number;
    protocolRoutedPercent: number;
    topCorridor: string;
    newOFTDeployments?: number;
  };
  lastWeek: {
    volume: number;
    messages: number;
    protocolRoutedPercent: number;
    topCorridor: string;
    newOFTDeployments?: number;
  };
}

export interface LZMessagesData {
  totalMessages: number;
  baseAsSource: number;
  baseAsDest: number;
  topOApps: Array<{ name: string; messages: number }>;
}

export type InfographicData =
  | DailyVolumeData
  | ProtocolRoutingData
  | WeeklyComparisonData
  | LZMessagesData;

// ---------------------------------------------------------------------------
// Font loading — lazy singleton
// ---------------------------------------------------------------------------

let fontsPromise: Promise<Array<{ name: string; data: ArrayBuffer; weight: number; style: string }>> | null = null;

function loadFonts() {
  if (fontsPromise) return fontsPromise;

  fontsPromise = Promise.all([
    fetch('https://cdn.jsdelivr.net/fontsource/fonts/inter@latest/latin-400-normal.woff')
      .then(r => r.arrayBuffer()),
    fetch('https://cdn.jsdelivr.net/fontsource/fonts/inter@latest/latin-700-normal.woff')
      .then(r => r.arrayBuffer()),
    fetch('https://cdn.jsdelivr.net/fontsource/fonts/jetbrains-mono@latest/latin-400-normal.woff')
      .then(r => r.arrayBuffer()),
    fetch('https://cdn.jsdelivr.net/fontsource/fonts/jetbrains-mono@latest/latin-700-normal.woff')
      .then(r => r.arrayBuffer()),
  ]).then(([interReg, interBold, jbReg, jbBold]) => [
    { name: 'Inter', data: interReg, weight: 400, style: 'normal' },
    { name: 'Inter', data: interBold, weight: 700, style: 'normal' },
    { name: 'JetBrains Mono', data: jbReg, weight: 400, style: 'normal' },
    { name: 'JetBrains Mono', data: jbBold, weight: 700, style: 'normal' },
  ]);

  return fontsPromise;
}

// ---------------------------------------------------------------------------
// Core renderer
// ---------------------------------------------------------------------------

const WIDTH = 1200;
const HEIGHT = 675;

export async function renderInfographic(
  template: InfographicTemplate,
  data: InfographicData,
): Promise<Buffer> {
  const { buildTemplate } = await import('./templates.js');
  const fonts = await loadFonts();
  const element = buildTemplate(template, data);

  const svg = await satori(element, {
    width: WIDTH,
    height: HEIGHT,
    fonts: fonts as any,
  });

  const resvg = new Resvg(svg);
  const png = resvg.render().asPng();
  return Buffer.from(png);
}

// ---------------------------------------------------------------------------
// Convenience helpers
// ---------------------------------------------------------------------------

import type { ChainSnapshot } from '../data/types.js';

/**
 * Generate the daily briefing infographic from a live snapshot.
 * Returns a PNG buffer ready to upload to Twitter.
 */
export async function generateDailyBriefingGraphic(
  snapshot: ChainSnapshot,
): Promise<Buffer> {
  const breakdown: DailyVolumeData['breakdown'] = Object.entries(snapshot.protocols)
    .sort(([, a], [, b]) => b.volume24h - a.volume24h)
    .map(([name, d]) => ({
      protocol: name,
      volume: d.volume24h,
      percent: d.percentOfTotal,
    }));

  // Add manual bridge share if meaningful
  if (snapshot.totals.manualBridgePercent > 0.5) {
    breakdown.push({
      protocol: 'Manual',
      volume:
        snapshot.totals.crossChainVolume24h *
        (snapshot.totals.manualBridgePercent / 100),
      percent: snapshot.totals.manualBridgePercent,
    });
  }

  const data: DailyVolumeData = {
    totalVolume: snapshot.totals.crossChainVolume24h,
    date: new Date(snapshot.timestamp).toISOString().slice(0, 10),
    breakdown: breakdown.slice(0, 6), // max 6 bars
  };

  return renderInfographic('dailyVolume', data);
}

/**
 * Generate any standalone template graphic.
 */
export async function generateStandaloneGraphic(
  template: InfographicTemplate,
  data: InfographicData,
): Promise<Buffer> {
  return renderInfographic(template, data);
}
