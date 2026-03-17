import { config } from '../config.js';
import type { OmnifunData } from './types.js';

const BASE_URL = config.omnifunBaseURL;

export async function fetchOmnifunFeed(): Promise<OmnifunData> {
  try {
    const res = await fetch(`${BASE_URL}/agent/feed`);
    if (!res.ok) throw new Error(`omni.fun API ${res.status}`);
    const data = await res.json();

    return {
      newLaunches24h: data.recentLaunches?.length || 0,
      graduations24h: data.recentGraduations?.length || 0,
      crossChainTrades24h: data.market?.totalTrades || 0,
      totalVolume24h: parseFloat(data.market?.agentVolumeUSDC || '0'),
      activeTokens: data.market?.activeTokens || 0,
      totalTokens: data.market?.totalTokens || 0,
    };
  } catch (err) {
    console.error('[omnifun] Feed fetch failed:', err);
    return {
      newLaunches24h: 0,
      graduations24h: 0,
      crossChainTrades24h: 0,
      totalVolume24h: 0,
      activeTokens: 0,
      totalTokens: 0,
    };
  }
}

export async function fetchTrendingTokens(): Promise<any[]> {
  try {
    const res = await fetch(`${BASE_URL}/agent/tokens?sort=trending`);
    if (!res.ok) return [];
    const data = await res.json();
    return data.tokens || [];
  } catch {
    return [];
  }
}

export async function fetchGraduating(): Promise<any[]> {
  try {
    const res = await fetch(`${BASE_URL}/agent/graduating`);
    if (!res.ok) return [];
    const data = await res.json();
    return data.tokens || [];
  } catch {
    return [];
  }
}
