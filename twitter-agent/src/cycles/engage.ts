import { getReadOnlyClient } from '../twitter/client.js';
import { postReply } from '../twitter/post.js';
import { generateEngagement } from '../voice/venice.js';
import { config } from '../config.js';
import { getTodayQTCount } from '../voice/history.js';
import { pullAllData } from './pulse.js';
import { alertTelegram } from '../monitoring.js';
import { getTierForHandle, isTier1, isTier2, getMaxDailyEngagements } from '../tiers.js';
import { getMutualBoost } from './mutual.js';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ENGAGE_LOG = path.resolve(__dirname, '../../data/engagement-log.json');

interface EngageEntry {
  tweetId: string;
  account: string; // username (lowercase)
  type: 'qt' | 'reply';
  tier: number;
  postedAt: string;
}

function loadEngageLog(): EngageEntry[] {
  if (fs.existsSync(ENGAGE_LOG)) return JSON.parse(fs.readFileSync(ENGAGE_LOG, 'utf-8'));
  return [];
}

function saveEngageLog(log: EngageEntry[]) {
  const dir = path.dirname(ENGAGE_LOG);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(ENGAGE_LOG, JSON.stringify(log.slice(-500), null, 2));
}

function getTodayEngagementCount(log: EngageEntry[], username: string): number {
  const today = new Date().toISOString().slice(0, 10);
  return log.filter(
    e => e.postedAt >= today && e.account === username.toLowerCase(),
  ).length;
}

const INFRA_KEYWORDS = [
  'cross-chain', 'crosschain', 'omnichain', 'bridge', 'bridging',
  'layerzero', 'stargate', 'cctp', 'across protocol', 'debridge',
  'OFT', 'interop', 'multichain', 'multi-chain',
  'chain abstraction', 'intent', 'solver',
];

const AGENT_KEYWORDS = [
  'elizaos', 'eliza plugin', 'eliza agent', 'ai16z',
  'virtuals protocol', 'virtuals acp', 'agent commerce',
  'openclaw', 'clawhub', 'bankr skill',
  'agent trading', 'agent defi', 'agent wallet',
  'autonomous agent', 'ai agent crypto', 'agent framework',
  'agent earn', 'agent revenue', 'agent monetization',
  'mcp server', 'mcp tools', 'model context protocol',
  'agent infrastructure', 'agent onchain',
];

// Alternate between infra and agent keywords each cycle
let engageCycleCount = 0;

function getActiveKeywords(): string[] {
  engageCycleCount++;
  // Even cycles: infra keywords. Odd cycles: agent keywords.
  // Always include both for scoring, but search query uses the active set.
  return engageCycleCount % 2 === 0 ? INFRA_KEYWORDS : AGENT_KEYWORDS;
}

// Combined keywords for scoring (both sets always count)
const RELEVANCE_KEYWORDS = [...INFRA_KEYWORDS, ...AGENT_KEYWORDS];

interface RankedTweet {
  tweet: any;
  username: string;
  followers: number;
  tier: number; // 1, 2, or 99 (unknown)
  score: number;
}

function scoreTweet(username: string, followers: number, tweetText: string): RankedTweet['score'] {
  const tierInfo = getTierForHandle(username);
  const tier = tierInfo?.tier || 99;

  let score = 0;

  // Tier bonus: Tier 1 gets massive priority
  if (tier === 1) score += 1000;
  else if (tier === 2) score += 500;

  // Follower bonus (log scale to not overwhelm tier)
  score += Math.min(Math.log10(Math.max(followers, 1)) * 50, 200);

  // Keyword relevance bonus
  const text = tweetText.toLowerCase();
  const matchedKeywords = RELEVANCE_KEYWORDS.filter(kw => text.includes(kw.toLowerCase()));
  score += matchedKeywords.length * 30;

  // Mutual engagement boost: accounts that engage with us get priority
  score += getMutualBoost(username);

  return score;
}

export async function runEngagement() {
  console.log(`[engage] ${new Date().toISOString()} — Checking for engagement opportunities...`);

  try {
    // QTs disabled (403 from Twitter API — permissions issue)
    // All engagements are replies now

    if (config.dryRun || !config.twitter.appKey) {
      console.log('[engage] Skipping — dry run or no Twitter credentials');
      return;
    }

    const log = loadEngageLog();
    const client = getReadOnlyClient();

    // Alternate search: infra keywords on even cycles, agent keywords on odd cycles
    const activeKws = getActiveKeywords();
    const query = activeKws.slice(0, 5).join(' OR ');
    let tweets: any[] = [];
    let users = new Map<string, any>();

    try {
      const searchResult = await client.v2.search(query, {
        max_results: 30,
        'tweet.fields': ['author_id', 'created_at', 'public_metrics'],
        expansions: ['author_id'],
        'user.fields': ['username', 'public_metrics'],
      });
      tweets = searchResult.data?.data || [];
      for (const u of searchResult.data?.includes?.users || []) {
        users.set(u.id, u);
      }
    } catch (err: any) {
      console.warn('[engage] Search failed:', err.message);
      return;
    }

    if (tweets.length === 0) {
      console.log('[engage] No relevant tweets found');
      return;
    }

    // Rank tweets by tier + relevance score
    const ranked: RankedTweet[] = tweets
      .map(tweet => {
        const user = users.get(tweet.author_id || '');
        const username = user?.username || '';
        const followers = user?.public_metrics?.followers_count || 0;
        const tierInfo = getTierForHandle(username);
        const tier = tierInfo?.tier || 99;
        const score = scoreTweet(username, followers, tweet.text);
        return { tweet, username, followers, tier, score };
      })
      .filter(item => {
        // Skip self
        if (item.username.toLowerCase() === 'oagnt_ai') return false;
        // Skip tier 3+ accounts (follow only)
        if (item.tier === 3) return false;
        // Skip accounts that hit their daily engagement limit
        const todayCount = getTodayEngagementCount(log, item.username);
        const maxDaily = getMaxDailyEngagements(item.username);
        if (todayCount >= maxDaily) return false;
        return true;
      })
      .sort((a, b) => b.score - a.score);

    if (ranked.length === 0) {
      console.log('[engage] No engageable tweets after filtering');
      return;
    }

    // Pull data ONCE for the whole cycle
    const snapshot = await pullAllData();
    const snapshotSummary = `Cross-chain vol: $${(snapshot.totals.crossChainVolume24h / 1e6).toFixed(0)}M. Protocol-routed: ${snapshot.totals.protocolRoutedPercent.toFixed(0)}%. LZ messages: ${snapshot.layerzero.totalMessages24h}. Base msgs: ${snapshot.layerzero.baseAsSource + snapshot.layerzero.baseAsDest}. Top OApps: ${snapshot.layerzero.topOApps.slice(0, 5).map(a => `${a.name}(${a.messages})`).join(', ')}.`;

    // Try top 3 candidates
    let engaged = false;
    for (const item of ranked.slice(0, 3)) {
      const { tweet, username, followers, tier } = item;
      const tierLabel = tier <= 2 ? `T${tier}` : '';

      console.log(`[engage] Candidate: @${username} (${followers} followers${tierLabel ? ', ' + tierLabel : ''}, score ${item.score.toFixed(0)})`);

      const response = await generateEngagement(username, followers, tweet.text, snapshotSummary);
      if (!response) {
        console.log(`[engage] Venice SKIP for @${username}`);
        continue;
      }

      // All engagements are replies (QTs return 403 — Twitter API permissions)
      let id: string | null = null;
      const engageType: 'reply' | 'qt' = 'reply';
      id = await postReply(response, tweet.id, 'message');

      if (id) {
        log.push({
          tweetId: tweet.id,
          account: username.toLowerCase(),
          type: engageType,
          tier,
          postedAt: new Date().toISOString(),
        });
        saveEngageLog(log);
        console.log(`[engage] ${engageType.toUpperCase()} posted to @${username}${tierLabel ? ' (' + tierLabel + ')' : ''}: ${id}`);
        engaged = true;
        break;
      }
    }

    if (!engaged) {
      console.log('[engage] No engagement posted this cycle');
    }
  } catch (err: any) {
    console.error('[engage] Error:', err.message);
    await alertTelegram(`Engagement error: ${err.message}`);
  }
}
