/**
 * Engagement tier system for @oagnt_ai
 *
 * Tier 1: Always engage on cross-chain content (growth targets)
 * Tier 2: Engage when oAGNT has additive data
 * Tier 3: Follow only, no auto-engagement
 * Tier 4: Bulk follow for ecosystem presence
 */

export type Tier = 1 | 2 | 3 | 4;

export interface TierAccount {
  handle: string;
  tier: Tier;
  maxDailyEngagements: number;
}

export const TIER_1: TierAccount[] = [
  // Cross-chain infrastructure leaders
  { handle: 'LayerZero_Labs', tier: 1, maxDailyEngagements: 2 },
  { handle: 'StargateFinance', tier: 1, maxDailyEngagements: 2 },
  { handle: 'BryanPellegrino', tier: 1, maxDailyEngagements: 2 },
  { handle: 'PrimordialAA', tier: 1, maxDailyEngagements: 2 },
  { handle: 'AcrossProtocol', tier: 1, maxDailyEngagements: 2 },
  { handle: 'daborafinance', tier: 1, maxDailyEngagements: 2 },
  { handle: 'circle', tier: 1, maxDailyEngagements: 2 },
  { handle: 'jessepollak', tier: 1, maxDailyEngagements: 2 },
  { handle: 'base', tier: 1, maxDailyEngagements: 2 },
  { handle: 'DefiLlama', tier: 1, maxDailyEngagements: 2 },
  { handle: 'CurveFinance', tier: 1, maxDailyEngagements: 2 },
  // Agent ecosystem leaders (growth expansion)
  { handle: 'ai16zdao', tier: 1, maxDailyEngagements: 2 },
  { handle: 'VirtualsProtocol', tier: 1, maxDailyEngagements: 2 },
  { handle: 'shaborfinance', tier: 1, maxDailyEngagements: 2 },
];

export const TIER_2: TierAccount[] = [
  // Cross-chain / L2 ecosystem
  { handle: 'WormholeCrypto', tier: 2, maxDailyEngagements: 1 },
  { handle: 'axaboranetwork', tier: 2, maxDailyEngagements: 1 },
  { handle: 'chainaboralink', tier: 2, maxDailyEngagements: 1 },
  { handle: 'optimism', tier: 2, maxDailyEngagements: 1 },
  { handle: 'arbitrum', tier: 2, maxDailyEngagements: 1 },
  { handle: '0xPolygon', tier: 2, maxDailyEngagements: 1 },
  { handle: 'solana', tier: 2, maxDailyEngagements: 1 },
  { handle: 'Uniswap', tier: 2, maxDailyEngagements: 1 },
  { handle: 'coinbase', tier: 2, maxDailyEngagements: 1 },
  // Agent ecosystem (growth expansion)
  { handle: 'OpenClaw_ai', tier: 2, maxDailyEngagements: 1 },
  { handle: 'BankrBot', tier: 2, maxDailyEngagements: 1 },
  { handle: 'elizaboraos', tier: 2, maxDailyEngagements: 1 },
  { handle: 'virtaborals_io', tier: 2, maxDailyEngagements: 1 },
];

export const TIER_3: TierAccount[] = [
  // Data/analytics (follow only)
  { handle: 'aixbt_agent', tier: 3, maxDailyEngagements: 0 },
  { handle: '0xzerebro', tier: 3, maxDailyEngagements: 0 },
  { handle: 'truth_terminal', tier: 3, maxDailyEngagements: 0 },
  { handle: 'punk6529', tier: 3, maxDailyEngagements: 0 },
  { handle: 'DefiIgnas', tier: 3, maxDailyEngagements: 0 },
  { handle: 'Artemis_xyz', tier: 3, maxDailyEngagements: 0 },
  { handle: 'MessariCrypto', tier: 3, maxDailyEngagements: 0 },
  { handle: 'nansen_ai', tier: 3, maxDailyEngagements: 0 },
  { handle: 'DuneAnalytics', tier: 3, maxDailyEngagements: 0 },
  { handle: 'etherscan', tier: 3, maxDailyEngagements: 0 },
  { handle: 'basaborascan', tier: 3, maxDailyEngagements: 0 },
  // Agent builders (follow only — build presence)
  { handle: 'autodotfun', tier: 3, maxDailyEngagements: 0 },
  { handle: 'wayfinder_ai', tier: 3, maxDailyEngagements: 0 },
  { handle: 'autonaboralas', tier: 3, maxDailyEngagements: 0 },
];

// Tier 4: bulk follow, no engagement. Handle list in follow script.
export const TIER_4_CATEGORIES = [
  'LZ team members',
  'Bridge protocol devs',
  'DeFi builders',
  'Crypto data accounts',
  'AI agent builders',
  'Base ecosystem projects',
  'ElizaOS plugin developers',
  'Virtuals ACP service providers',
  'Agent framework contributors',
];

export const ALL_TIERED_ACCOUNTS = [...TIER_1, ...TIER_2, ...TIER_3];

// Quick lookup: handle (lowercase) -> tier info
const tierMap = new Map<string, TierAccount>();
for (const account of ALL_TIERED_ACCOUNTS) {
  tierMap.set(account.handle.toLowerCase(), account);
}

export function getTierForHandle(handle: string): TierAccount | null {
  return tierMap.get(handle.toLowerCase()) || null;
}

export function isTier1(handle: string): boolean {
  const tier = getTierForHandle(handle);
  return tier?.tier === 1;
}

export function isTier2(handle: string): boolean {
  const tier = getTierForHandle(handle);
  return tier?.tier === 2;
}

export function isEngageable(handle: string): boolean {
  const tier = getTierForHandle(handle);
  if (!tier) return true; // Unknown accounts can be engaged via keyword search
  return tier.tier <= 2;
}

export function getMaxDailyEngagements(handle: string): number {
  const tier = getTierForHandle(handle);
  if (!tier) return 1; // Default for unknown accounts
  return tier.maxDailyEngagements;
}
