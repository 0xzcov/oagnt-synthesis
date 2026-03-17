import { config } from '../config.js';
import type { DefiLlamaBridge } from './types.js';

const BASE_URL = config.defiLlamaBaseURL;

let lastRequestTime = 0;

async function throttledFetch(url: string): Promise<any> {
  const now = Date.now();
  const elapsed = now - lastRequestTime;
  if (elapsed < config.defiLlamaMinRequestGapMs) {
    await new Promise(r => setTimeout(r, config.defiLlamaMinRequestGapMs - elapsed));
  }
  lastRequestTime = Date.now();

  const res = await fetch(url);
  if (res.status === 429) {
    console.warn('[DeFi Llama] Rate limited, waiting 60s...');
    await new Promise(r => setTimeout(r, 60_000));
    lastRequestTime = Date.now();
    const retry = await fetch(url);
    if (!retry.ok) throw new Error(`DeFi Llama ${retry.status} after retry`);
    return retry.json();
  }
  if (!res.ok) throw new Error(`DeFi Llama ${res.status}: ${url}`);
  return res.json();
}

// Cache bridge list for 1 hour
let bridgeCache: { data: DefiLlamaBridge[]; fetchedAt: number } | null = null;

export async function fetchAllBridges(): Promise<DefiLlamaBridge[]> {
  if (bridgeCache && Date.now() - bridgeCache.fetchedAt < 3600_000) {
    return bridgeCache.data;
  }
  const data = await throttledFetch(`${BASE_URL}/bridges`);
  const bridges: DefiLlamaBridge[] = (data.bridges || data || []).map((b: any) => ({
    id: b.id,
    name: b.name,
    displayName: b.displayName || b.name,
    lastHourlyVolume: b.lastHourlyVolume || 0,
    last24hVolume: b.last24hVolume || b.lastDailyVolume || 0,
    weeklyVolume: b.weeklyVolume || 0,
    monthlyVolume: b.monthlyVolume || 0,
    chains: b.chains || [],
  }));
  bridgeCache = { data: bridges, fetchedAt: Date.now() };
  return bridges;
}

export async function fetchTopBridges(): Promise<DefiLlamaBridge[]> {
  const all = await fetchAllBridges();
  return all
    .filter(b => config.topBridgeIds.includes(b.id))
    .sort((a, b) => b.last24hVolume - a.last24hVolume);
}

export function computeProtocolRouting(bridges: DefiLlamaBridge[]): {
  protocolRouted: Record<string, { volume: number; percent: number }>;
  totalVolume: number;
  protocolRoutedPercent: number;
  manualBridgePercent: number;
} {
  const protocolNames: Record<number, string> = {
    84: 'layerzero', 51: 'cctp', 92: 'usdt0', 29: 'stargate',
    12: 'across', 3: 'debridge', 10: 'hop', 6: 'synapse',
    80: 'hyperliquid', 95: 'relay',
  };

  const knownProtocolIds = new Set(Object.keys(protocolNames).map(Number));
  let protocolVolume = 0;
  let totalVolume = 0;
  const protocolRouted: Record<string, { volume: number; percent: number }> = {};

  for (const b of bridges) {
    totalVolume += b.last24hVolume;
    if (knownProtocolIds.has(b.id)) {
      protocolVolume += b.last24hVolume;
      const name = protocolNames[b.id] || b.name;
      protocolRouted[name] = { volume: b.last24hVolume, percent: 0 };
    }
  }

  if (totalVolume > 0) {
    for (const key of Object.keys(protocolRouted)) {
      protocolRouted[key].percent = (protocolRouted[key].volume / totalVolume) * 100;
    }
  }

  const protocolRoutedPercent = totalVolume > 0 ? (protocolVolume / totalVolume) * 100 : 0;

  return {
    protocolRouted,
    totalVolume,
    protocolRoutedPercent,
    manualBridgePercent: 100 - protocolRoutedPercent,
  };
}
