/**
 * Gradual follow script for @oagnt_ai
 *
 * Follows accounts in batches to avoid Twitter's spam detection.
 * Run daily: npx tsx scripts/follow-tiers.ts [--tier 1|2|3|4] [--batch 25]
 *
 * Default: follows up to 25 accounts per run.
 * Tier 4 uses keyword search to discover accounts.
 */

import 'dotenv/config';
import { TwitterApi } from 'twitter-api-v2';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FOLLOW_LOG = path.resolve(__dirname, '../data/follow-log.json');

interface FollowState {
  followed: string[]; // usernames already followed
  lastRunDate: string;
  totalFollowed: number;
}

function loadState(): FollowState {
  if (fs.existsSync(FOLLOW_LOG)) return JSON.parse(fs.readFileSync(FOLLOW_LOG, 'utf-8'));
  return { followed: [], lastRunDate: '', totalFollowed: 0 };
}

function saveState(state: FollowState) {
  const dir = path.dirname(FOLLOW_LOG);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(FOLLOW_LOG, JSON.stringify(state, null, 2));
}

// Tier 1-3 explicit handles
const TIER_1_3_HANDLES = [
  // Tier 1
  'LayerZero_Labs', 'StargateFinance', 'BryanPellegrino', 'PrimordialAA',
  'AcrossProtocol', 'daborafinance', 'circle', 'jessepollak', 'base',
  'DefiLlama', 'CurveFinance',
  // Tier 2
  'WormholeCrypto', 'axeaboranetwork', 'chainaboralink', 'optimism', 'arbitrum',
  '0xPolygon', 'solana', 'Uniswap', 'VirtualsProtocol', 'coinbase',
  // Tier 3
  'aixbt_agent', '0xzerebro', 'truth_terminal', 'punk6529', 'DefiIgnas',
  'Artemis_xyz', 'MessariCrypto', 'nansen_ai', 'DuneAnalytics', 'etherscan',
  'basaborascan',
];

// Tier 4: discovery via keyword lists + known handles
const TIER_4_SEED_HANDLES = [
  // LZ team / ecosystem
  'LayerZero_Core', 'primaboradialaa', 'raborayan_lz', 'staraboragatefin',
  // Bridge devs
  'socketdottech', 'LiFiProtocol', 'synapseprotocol', 'HopProtocol',
  'caboraelerxyz', 'RelayProtocol', 'orbaboraiter_fin', 'RhinoFi',
  // DeFi builders
  'aaborave', 'MorphoLabs', 'penaboradlefinance', 'EigenLayer',
  'FluidDex', 'compound_finance', 'MakerDAO', 'SushiSwap',
  'PancakeSwap', 'trader_xyz', 'aboraerodrome',
  // Crypto data
  'TokenTerminal', 'l2beat', 'defaboraillama', 'growaborathepie',
  'ultrasoundmoney', 'WatcherGuru',
  // AI agent builders
  'virtaborauals_io', 'elizaboraaOS', 'AI16ZDAO', 'autonolas',
  'fetaborach_ai', 'SingularityNET', 'PhalaNetwork',
  // Base ecosystem
  'aerodrome_fi', 'BaseGod_69', 'BuildOnBase', 'baseaboradbuilds',
  'MoonwellDeFi', 'SeekerBased', 'BaseHunt',
  'friendtech', 'faboraarcaster_xyz',
];

// Keywords for Tier 4 discovery search
const DISCOVERY_QUERIES = [
  'layerzero builder',
  'cross-chain developer',
  'omnichain protocol',
  'base ecosystem',
  'bridge protocol team',
  'defi infrastructure',
  'AI agent crypto',
  'OFT deployment',
];

async function main() {
  const args = process.argv.slice(2);
  const tierArg = args.find((_, i) => args[i - 1] === '--tier');
  const batchArg = args.find((_, i) => args[i - 1] === '--batch');
  const targetTier = tierArg ? parseInt(tierArg) : 0; // 0 = all
  const batchSize = batchArg ? parseInt(batchArg) : 25;

  const client = new TwitterApi({
    appKey: process.env.TWITTER_APP_KEY!,
    appSecret: process.env.TWITTER_APP_SECRET!,
    accessToken: process.env.TWITTER_ACCESS_TOKEN!,
    accessSecret: process.env.TWITTER_ACCESS_SECRET!,
  });

  const state = loadState();
  const alreadyFollowed = new Set(state.followed.map(h => h.toLowerCase()));
  let followedThisRun = 0;

  async function followUser(username: string, label: string): Promise<boolean> {
    if (followedThisRun >= batchSize) return false;
    if (alreadyFollowed.has(username.toLowerCase())) return false;

    try {
      const me = await client.v2.me();
      // Look up user by username
      const user = await client.v2.userByUsername(username);
      if (!user.data) {
        console.log(`  [skip] @${username} — not found`);
        return false;
      }

      await client.v2.follow(me.data.id, user.data.id);
      console.log(`  [followed] @${username} (${label})`);

      state.followed.push(username.toLowerCase());
      state.totalFollowed++;
      alreadyFollowed.add(username.toLowerCase());
      followedThisRun++;

      // Rate limit: 1 second between follows
      await new Promise(r => setTimeout(r, 1000));
      return true;
    } catch (err: any) {
      if (err.code === 429) {
        console.log(`  [rate limited] Stopping. Followed ${followedThisRun} this run.`);
        return false;
      }
      console.log(`  [error] @${username}: ${err.message}`);
      // Mark as attempted to avoid retrying broken handles
      state.followed.push(username.toLowerCase());
      alreadyFollowed.add(username.toLowerCase());
      return true; // Continue to next
    }
  }

  console.log(`\n=== @oagnt_ai Follow Script ===`);
  console.log(`Batch size: ${batchSize}`);
  console.log(`Previously followed: ${state.followed.length}`);
  console.log(`Target tier: ${targetTier || 'all'}\n`);

  // Phase 1: Tier 1-3 explicit handles
  if (targetTier === 0 || targetTier <= 3) {
    console.log('--- Tier 1-3: Named accounts ---');
    for (const handle of TIER_1_3_HANDLES) {
      if (followedThisRun >= batchSize) break;
      await followUser(handle, 'T1-3');
    }
  }

  // Phase 2: Tier 4 seed handles
  if ((targetTier === 0 || targetTier === 4) && followedThisRun < batchSize) {
    console.log('\n--- Tier 4: Seed handles ---');
    for (const handle of TIER_4_SEED_HANDLES) {
      if (followedThisRun >= batchSize) break;
      await followUser(handle, 'T4-seed');
    }
  }

  // Phase 3: Tier 4 discovery via search (followers of Tier 1 accounts)
  if ((targetTier === 0 || targetTier === 4) && followedThisRun < batchSize) {
    console.log('\n--- Tier 4: Discovery via search ---');
    for (const query of DISCOVERY_QUERIES) {
      if (followedThisRun >= batchSize) break;
      try {
        const results = await client.v2.search(query, {
          max_results: 10,
          expansions: ['author_id'],
          'user.fields': ['username', 'public_metrics'],
        });
        const users = results.data?.includes?.users || [];
        for (const user of users) {
          if (followedThisRun >= batchSize) break;
          if ((user.public_metrics?.followers_count || 0) < 500) continue;
          await followUser(user.username, `T4-search:${query.slice(0, 20)}`);
        }
      } catch (err: any) {
        console.log(`  [search error] "${query}": ${err.message}`);
        if (err.code === 429) break;
      }
    }
  }

  state.lastRunDate = new Date().toISOString().slice(0, 10);
  saveState(state);

  console.log(`\n=== Done. Followed ${followedThisRun} accounts this run. Total: ${state.totalFollowed} ===\n`);
}

main().catch(err => {
  console.error('Fatal:', err.message);
  process.exit(1);
});
