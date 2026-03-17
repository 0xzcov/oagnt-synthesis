/**
 * Reply Chain Mining — monitor reply threads under Tier 1 tweets
 *
 * Instead of only finding tweets via keyword search, this monitors
 * the reply threads of Tier 1 accounts. Replying in an active thread
 * under a LayerZero announcement gets more visibility than a standalone QT.
 */

import { getReadOnlyClient } from '../twitter/client.js';
import { postReply } from '../twitter/post.js';
import { generateEngagement } from '../voice/venice.js';
import { config } from '../config.js';
import { pullAllData } from './pulse.js';
import { alertTelegram } from '../monitoring.js';
import { TIER_1, type TierAccount } from '../tiers.js';
import { isPostingPaused } from './crisis.js';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPLY_CHAIN_STATE = path.resolve(__dirname, '../../data/reply-chain-state.json');

interface ReplyChainState {
  lastChecked: Record<string, string>; // handle -> last seen tweet ID
  repliedThreads: string[]; // tweet IDs we've already replied in (last 200)
  totalRepliesToday: number;
  lastResetDate: string;
}

function loadState(): ReplyChainState {
  const today = new Date().toISOString().slice(0, 10);
  if (fs.existsSync(REPLY_CHAIN_STATE)) {
    const state: ReplyChainState = JSON.parse(fs.readFileSync(REPLY_CHAIN_STATE, 'utf-8'));
    if (state.lastResetDate !== today) {
      state.totalRepliesToday = 0;
      state.lastResetDate = today;
    }
    return state;
  }
  return { lastChecked: {}, repliedThreads: [], totalRepliesToday: 0, lastResetDate: today };
}

function saveState(state: ReplyChainState) {
  state.repliedThreads = state.repliedThreads.slice(-200);
  const dir = path.dirname(REPLY_CHAIN_STATE);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(REPLY_CHAIN_STATE, JSON.stringify(state, null, 2));
}

const RELEVANCE_KEYWORDS = [
  // Cross-chain infra
  'cross-chain', 'crosschain', 'omnichain', 'bridge', 'layerzero',
  'stargate', 'cctp', 'across', 'debridge', 'oft', 'interop',
  'volume', 'message', 'protocol', 'routing', 'chain',
  // Agent ecosystem
  'agent', 'plugin', 'skill', 'elizaos', 'virtuals', 'acp',
  'openclaw', 'bankr', 'mcp', 'framework', 'autonomous',
  'trading agent', 'defi agent', 'agent commerce',
];

// Agent ecosystem accounts to mine threads from (in addition to TIER_1)
const AGENT_THREAD_TARGETS: TierAccount[] = [
  { handle: 'ai16zdao', tier: 1, maxDailyEngagements: 2 },
  { handle: 'VirtualsProtocol', tier: 1, maxDailyEngagements: 2 },
  { handle: 'shaborfinance', tier: 1, maxDailyEngagements: 2 },
];

export async function runReplyChainMining() {
  console.log(`[reply-chains] ${new Date().toISOString()} — Mining reply chains...`);

  if (isPostingPaused()) return;
  if (config.dryRun || !config.twitter.appKey) {
    console.log('[reply-chains] Skipping — dry run or no credentials');
    return;
  }

  const state = loadState();

  // Max 3 reply-chain replies per day (conservative)
  if (state.totalRepliesToday >= 3) {
    console.log('[reply-chains] Daily reply chain limit reached');
    return;
  }

  try {
    const client = getReadOnlyClient();

    // Rotate through Tier 1 + agent ecosystem accounts — check 2-3 per cycle
    const allTargets = [...TIER_1, ...AGENT_THREAD_TARGETS.filter(
      a => !TIER_1.some(t => t.handle.toLowerCase() === a.handle.toLowerCase())
    )];
    const handles = allTargets.map(a => a.handle);
    const startIdx = Math.floor(Date.now() / 900000) % handles.length; // Rotate every 15 min
    const toCheck = handles.slice(startIdx, startIdx + 3).concat(
      handles.slice(0, Math.max(0, (startIdx + 3) - handles.length))
    );

    let replied = false;

    for (const handle of toCheck) {
      if (replied) break;

      try {
        // Get user ID
        const userResult = await client.v2.userByUsername(handle);
        if (!userResult.data) continue;
        const userId = userResult.data.id;

        // Fetch recent tweets from this Tier 1 account
        const tweetsResult = await client.v2.userTimeline(userId, {
          max_results: 5,
          'tweet.fields': ['public_metrics', 'created_at', 'conversation_id'],
          exclude: ['retweets'],
        });

        const tweets = tweetsResult.data?.data || [];
        if (tweets.length === 0) continue;

        for (const tweet of tweets) {
          if (replied) break;

          // Skip if we already replied in this thread
          if (state.repliedThreads.includes(tweet.id)) continue;

          // Skip tweets with low engagement (not worth mining)
          const metrics = tweet.public_metrics;
          if (!metrics || (metrics.reply_count || 0) < 3) continue;

          // Skip old tweets (>24h)
          if (tweet.created_at) {
            const tweetAge = Date.now() - new Date(tweet.created_at).getTime();
            if (tweetAge > 24 * 3600_000) continue;
          }

          // Check if tweet is about cross-chain topics
          const text = tweet.text.toLowerCase();
          const relevant = RELEVANCE_KEYWORDS.some(kw => text.includes(kw));
          if (!relevant) continue;

          console.log(`[reply-chains] Found active thread by @${handle}: "${tweet.text.slice(0, 60)}..." (${metrics.reply_count} replies)`);

          // Pull data and generate a reply
          const snapshot = await pullAllData();
          const snapshotSummary = `Cross-chain vol: $${(snapshot.totals.crossChainVolume24h / 1e6).toFixed(0)}M. Protocol-routed: ${snapshot.totals.protocolRoutedPercent.toFixed(0)}%. LZ messages: ${snapshot.layerzero.totalMessages24h}. Top OApps: ${snapshot.layerzero.topOApps.slice(0, 3).map(a => `${a.name}(${a.messages})`).join(', ')}.`;

          const response = await generateEngagement(handle, 0, tweet.text, snapshotSummary);
          if (!response) {
            console.log(`[reply-chains] Venice SKIP for @${handle} thread`);
            continue;
          }

          const id = await postReply(response, tweet.id, 'message');
          if (id) {
            state.repliedThreads.push(tweet.id);
            state.totalRepliesToday++;
            replied = true;
            console.log(`[reply-chains] Replied in @${handle}'s thread: ${response.slice(0, 80)}...`);
            await alertTelegram(`Reply chain: @${handle}'s thread — ${response.slice(0, 80)}...`);
          }
        }

        // Rate limit between user lookups
        await new Promise(r => setTimeout(r, 1000));
      } catch (err: any) {
        if (err.code === 429) {
          console.log('[reply-chains] Rate limited, stopping');
          break;
        }
        console.warn(`[reply-chains] Error checking @${handle}:`, err.message);
      }
    }

    if (!replied) {
      console.log('[reply-chains] No reply chain opportunities this cycle');
    }

    saveState(state);
  } catch (err: any) {
    console.error('[reply-chains] Error:', err.message);
  }
}
