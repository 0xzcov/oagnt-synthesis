import { config } from '../config.js';
import type { WormholeScorecard } from './types.js';

const BASE_URL = config.wormholeBaseURL;

export async function fetchScorecard(): Promise<WormholeScorecard> {
  const res = await fetch(`${BASE_URL}/scorecards`);
  if (!res.ok) throw new Error(`Wormhole API ${res.status}`);
  return res.json();
}

export async function fetchLastTxs(): Promise<Array<{ time: string; count: number }>> {
  const res = await fetch(`${BASE_URL}/last-txs`);
  if (!res.ok) throw new Error(`Wormhole last-txs ${res.status}`);
  return res.json();
}

export function parseWormholeVolume(scorecard: WormholeScorecard) {
  return {
    volume24h: parseFloat(scorecard['24h_volume'] || '0'),
    volume7d: parseFloat(scorecard['7d_volume'] || '0'),
    messages24h: parseInt(scorecard['24h_messages'] || '0', 10),
    messages7d: parseInt(scorecard['7d_messages'] || '0', 10),
    totalMessages: parseInt(scorecard.total_messages || '0', 10),
    totalVolume: parseFloat(scorecard.total_volume || '0'),
    tvl: parseFloat(scorecard.tvl || '0'),
  };
}
