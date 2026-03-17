import { getReadOnlyClient } from '../twitter/client.js';
import { postReply } from '../twitter/post.js';
import { pullAllData } from './pulse.js';
import { config } from '../config.js';
import { alertTelegram } from '../monitoring.js';
import { detectSecurityEvent } from './crisis.js';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import OpenAI from 'openai';
import { SYSTEM_PROMPT } from '../voice/personality.js';
import { getRecentTweetTexts } from '../voice/history.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MENTIONS_STATE_FILE = path.resolve(__dirname, '../../data/mentions-state.json');

// VIP handles = Tier 1 + Tier 2 accounts from tiers.ts
const VIP_HANDLES = [
  // Tier 1 — Cross-chain infra
  'LayerZero_Labs', 'StargateFinance', 'BryanPellegrino', 'PrimordialAA',
  'AcrossProtocol', 'daborafinance', 'circle', 'jessepollak', 'base',
  'DefiLlama', 'CurveFinance',
  // Tier 1 — Agent ecosystem
  'ai16zdao', 'VirtualsProtocol', 'shaborfinance',
  // Tier 2
  'WormholeCrypto', 'optimism', 'arbitrum', '0xPolygon', 'solana',
  'Uniswap', 'coinbase', 'OpenClaw_ai', 'BankrBot', 'elizaboraos',
  'virtaborals_io',
];

const RELEVANCE_KEYWORDS = [
  // Cross-chain infra
  'chain', 'bridge', 'cross-chain', 'crosschain', 'omnichain',
  'layerzero', 'stargate', 'cctp', 'across', 'debridge',
  'volume', 'flow', 'inflow', 'outflow', 'tvl',
  'arbitrum', 'base', 'polygon', 'optimism', 'ethereum', 'solana',
  'oft', 'token', 'deploy', 'protocol', 'defi',
  'omni.fun', 'omnifun', 'memecoin', 'launchpad',
  // Agent ecosystem
  'elizaos', 'eliza', 'virtuals', 'acp', 'openclaw', 'clawhub',
  'bankr', 'agent', 'ai agent', 'mcp', 'plugin',
  'agent trading', 'agent revenue', 'agent commerce',
];

interface MentionsState {
  lastSeenId?: string;
  repliedToday: Record<string, number>; // username -> count today
  totalRepliesToday: number;
  lastResetDate: string;
}

function loadMentionsState(): MentionsState {
  const today = new Date().toISOString().slice(0, 10);
  if (fs.existsSync(MENTIONS_STATE_FILE)) {
    const state: MentionsState = JSON.parse(fs.readFileSync(MENTIONS_STATE_FILE, 'utf-8'));
    // Reset daily counters
    if (state.lastResetDate !== today) {
      state.repliedToday = {};
      state.totalRepliesToday = 0;
      state.lastResetDate = today;
    }
    return state;
  }
  return { repliedToday: {}, totalRepliesToday: 0, lastResetDate: today };
}

function saveMentionsState(state: MentionsState) {
  const dir = path.dirname(MENTIONS_STATE_FILE);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(MENTIONS_STATE_FILE, JSON.stringify(state, null, 2));
}

const venice = new OpenAI({
  apiKey: config.venice.apiKey,
  baseURL: config.venice.baseURL,
});

const REPLY_PROMPT = `You've been tagged in a conversation. Someone is asking you a question.

Their tweet: "{mentionText}"
Their account: @{username} ({followerCount} followers)

Current data context:
{relevantSnapshot}

Reply with a data-grounded observation that answers their question. Stay in character. You are not helpful customer support — you are an intelligence sharing what you see in the data. If you don't have data relevant to their question, you can say so honestly: "I monitor cross-chain flows, not [whatever they asked about]. But here is what I do see..."

If the question is about omni.fun specifically, answer casually and factually. Don't pitch. Don't link.

If the question is unanswerable with your data, respond with exactly: SKIP

Under 280 characters. No emojis. No hashtags. No exclamation marks.`;

export async function runMentionMonitor() {
  console.log(`[mentions] ${new Date().toISOString()} — Checking mentions...`);

  if (config.dryRun || !config.twitter.appKey) {
    console.log('[mentions] Skipping — dry run or no credentials');
    return;
  }

  const state = loadMentionsState();

  // Daily reply limit
  if (state.totalRepliesToday >= 20) {
    console.log('[mentions] Daily mention reply limit reached (20)');
    return;
  }

  try {
    const client = getReadOnlyClient();

    // Get our user ID (cached after first call)
    const me = await client.v2.me();
    const myId = me.data.id;

    // Fetch mentions
    const mentionOpts: any = {
      max_results: 20,
      'tweet.fields': ['author_id', 'created_at', 'text', 'in_reply_to_user_id'],
      expansions: ['author_id'],
      'user.fields': ['username', 'public_metrics'],
    };
    if (state.lastSeenId) {
      mentionOpts.since_id = state.lastSeenId;
    }

    const mentions = await client.v2.userMentionTimeline(myId, mentionOpts);
    const tweets = mentions.data?.data || [];
    const users = new Map<string, any>();
    for (const u of mentions.data?.includes?.users || []) {
      users.set(u.id, u);
    }

    if (tweets.length === 0) {
      console.log('[mentions] No new mentions');
      return;
    }

    // Update last seen
    state.lastSeenId = tweets[0].id;

    // Sort: VIP first, then by follower count
    const ranked = tweets.map(t => {
      const user = users.get(t.author_id || '');
      const username = user?.username || '';
      const followers = user?.public_metrics?.followers_count || 0;
      const isVIP = VIP_HANDLES.some(v => v.toLowerCase() === username.toLowerCase());
      return { tweet: t, username, followers, isVIP };
    }).sort((a, b) => {
      if (a.isVIP && !b.isVIP) return -1;
      if (!a.isVIP && b.isVIP) return 1;
      return b.followers - a.followers;
    });

    for (const item of ranked) {
      const { tweet, username, followers, isVIP } = item;

      // Instant TG alert for VIP (T1/T2) mentions — fire regardless of reply decision
      if (isVIP) {
        await alertTelegram(`🔔 *VIP Mention*: @${username} (${followers.toLocaleString()} followers) tagged us:\n"${tweet.text.slice(0, 150)}"`);
      }

      // Skip low-follower accounts (unless VIP)
      if (!isVIP && followers < 50) continue;

      // Skip if already replied to this user today (max 1 per user)
      if (!isVIP && (state.repliedToday[username] || 0) >= 1) continue;

      // Check for security events in mentions
      if (detectSecurityEvent(tweet.text, username)) {
        console.log(`[mentions] Security event detected from @${username}`);
        continue;
      }

      // Relevance filter
      const text = tweet.text.toLowerCase();
      const relevantKeywords = RELEVANCE_KEYWORDS.filter(kw => text.includes(kw));
      if (!isVIP && relevantKeywords.length === 0) {
        console.log(`[mentions] Skipping irrelevant mention from @${username}`);
        continue;
      }

      // Pull snapshot for data context
      const snapshot = await pullAllData();
      const relevantData = buildRelevantContext(tweet.text, snapshot);

      // Generate reply via Venice
      const recentTweets = getRecentTweetTexts(20).join('\n');
      const systemPrompt = SYSTEM_PROMPT.replace('{recentTweets}', recentTweets || '(none yet)');

      const prompt = REPLY_PROMPT
        .replace('{mentionText}', tweet.text)
        .replace('{username}', username)
        .replace('{followerCount}', String(followers))
        .replace('{relevantSnapshot}', relevantData);

      const response = await venice.chat.completions.create({
        model: config.venice.model,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: prompt },
        ],
        temperature: 0.8,
        max_tokens: 350,
      });

      let replyText = (response.choices[0]?.message?.content || '').trim();
      replyText = replyText.replace(/<think>[\s\S]*?<\/think>/g, '').trim();

      // Check for SKIP
      if (replyText.toUpperCase().includes('SKIP') && replyText.length < 20) {
        console.log(`[mentions] Venice SKIP for @${username}`);
        continue;
      }

      // Quality gate: must contain a number
      if (!/\d/.test(replyText)) {
        console.log(`[mentions] Reply lacks data grounding for @${username}, skipping`);
        continue;
      }

      // Clean
      replyText = replyText.replace(/[!]/g, '.').replace(/\.{2,}/g, '.');
      if (replyText.startsWith('"') && replyText.endsWith('"')) {
        replyText = replyText.slice(1, -1);
      }

      // Post reply
      const id = await postReply(replyText, tweet.id, 'message');
      if (id) {
        state.repliedToday[username] = (state.repliedToday[username] || 0) + 1;
        state.totalRepliesToday++;
        console.log(`[mentions] Replied to @${username}${isVIP ? ' (VIP)' : ''}: ${replyText.slice(0, 80)}...`);
        await alertTelegram(`Reply to @${username}${isVIP ? ' (VIP)' : ''}: ${replyText.slice(0, 80)}...`);
      }

      // One reply per cycle to avoid spam
      break;
    }

    saveMentionsState(state);
  } catch (err: any) {
    console.error('[mentions] Error:', err.message);
    // Don't alert for every mention check failure — too noisy
  }
}

function buildRelevantContext(mentionText: string, snapshot: any): string {
  const text = mentionText.toLowerCase();
  const lines: string[] = [];

  // Always include totals
  lines.push(`Cross-chain volume (24h): $${(snapshot.totals.crossChainVolume24h / 1e6).toFixed(1)}M`);
  lines.push(`Protocol-routed: ${snapshot.totals.protocolRoutedPercent.toFixed(1)}%`);

  // LZ data if asking about messages/LayerZero
  if (text.includes('layerzero') || text.includes('message') || text.includes('lz')) {
    lines.push(`LayerZero messages (24h): ${snapshot.layerzero.totalMessages24h}`);
    lines.push(`Top OApps: ${snapshot.layerzero.topOApps.slice(0, 3).map((a: any) => `${a.name} (${a.messages})`).join(', ')}`);
  }

  // Base data if asking about Base
  if (text.includes('base')) {
    lines.push(`Base as LZ source: ${snapshot.layerzero.baseAsSource} messages`);
    lines.push(`Base as LZ destination: ${snapshot.layerzero.baseAsDest} messages`);
    lines.push(`Base consecutive inflow days: ${snapshot.base?.consecutiveInflowDays || 'tracking'}`);
  }

  // Protocol data if asking about specific bridge
  const protocols = Object.entries(snapshot.protocols);
  if (text.includes('stargate') || text.includes('cctp') || text.includes('across') || text.includes('debridge')) {
    for (const [name, data] of protocols) {
      if (text.includes(name)) {
        lines.push(`${name}: ${(data as any).percentOfTotal.toFixed(1)}% of volume ($${((data as any).volume24h / 1e6).toFixed(1)}M)`);
      }
    }
  }

  // Chain-specific data
  for (const chain of ['arbitrum', 'polygon', 'optimism', 'ethereum', 'solana', 'avalanche', 'bsc']) {
    if (text.includes(chain)) {
      lines.push(`Tracking ${chain} flows via LZ Scan and DeFi Llama bridge data.`);
    }
  }

  // omni.fun data if asked
  if (text.includes('omni') || text.includes('token') || text.includes('launch')) {
    lines.push(`omni.fun: ${snapshot.omnifun.totalTokens} tokens launched, ${snapshot.omnifun.activeTokens} active`);
    if (snapshot.omnifun.graduations24h > 0) {
      lines.push(`Graduations today: ${snapshot.omnifun.graduations24h}`);
    }
  }

  return lines.join('\n');
}
