/**
 * Mutual Engagement Tracking
 *
 * Tracks when Tier 1/2 accounts engage with oAGNT (likes, replies, RTs).
 * Accounts that engage back get a priority boost in engage.ts scoring.
 */

import { getReadOnlyClient } from '../twitter/client.js';
import { config } from '../config.js';
import { ALL_TIERED_ACCOUNTS } from '../tiers.js';
import { alertTelegram } from '../monitoring.js';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MUTUAL_STATE = path.resolve(__dirname, '../../data/mutual-engagement.json');

export interface MutualRecord {
  handle: string; // lowercase
  lastEngagedAt: string; // ISO date
  engagementCount: number; // total interactions detected
  lastType: 'like' | 'reply' | 'retweet';
}

export interface MutualState {
  records: Record<string, MutualRecord>; // handle -> record
  lastChecked: string;
}

function loadMutualState(): MutualState {
  if (fs.existsSync(MUTUAL_STATE)) {
    return JSON.parse(fs.readFileSync(MUTUAL_STATE, 'utf-8'));
  }
  return { records: {}, lastChecked: '' };
}

function saveMutualState(state: MutualState) {
  const dir = path.dirname(MUTUAL_STATE);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(MUTUAL_STATE, JSON.stringify(state, null, 2));
}

/**
 * Get the mutual engagement score for a handle.
 * Returns a priority boost (0-200) for engage.ts scoring.
 */
export function getMutualBoost(handle: string): number {
  const state = loadMutualState();
  const record = state.records[handle.toLowerCase()];
  if (!record) return 0;

  // Recency: boost decays over 7 days
  const daysSince = (Date.now() - new Date(record.lastEngagedAt).getTime()) / 86400000;
  if (daysSince > 7) return 0;

  const recencyMultiplier = Math.max(0, 1 - daysSince / 7);

  // Base boost: 100 for any engagement, +20 per additional interaction (cap 200)
  const boost = Math.min(200, 100 + (record.engagementCount - 1) * 20);
  return Math.round(boost * recencyMultiplier);
}

/**
 * Check for mutual engagement from tiered accounts.
 * Runs alongside metrics pull (every 6h).
 */
export async function pullMutualEngagement() {
  console.log(`[mutual] ${new Date().toISOString()} — Checking for mutual engagement...`);

  if (config.dryRun || !config.twitter.appKey) {
    console.log('[mutual] Skipping — dry run or no credentials');
    return;
  }

  const state = loadMutualState();

  try {
    const client = getReadOnlyClient();

    // Get our user ID
    const me = await client.v2.me();
    const myId = me.data.id;

    // Check recent mentions (catches replies from tiered accounts)
    const mentions = await client.v2.userMentionTimeline(myId, {
      max_results: 50,
      'tweet.fields': ['author_id', 'created_at'],
      expansions: ['author_id'],
      'user.fields': ['username'],
      ...(state.lastChecked ? { since_id: state.lastChecked } : {}),
    });

    const tweets = mentions.data?.data || [];
    const users = new Map<string, string>();
    for (const u of mentions.data?.includes?.users || []) {
      users.set(u.id, u.username.toLowerCase());
    }

    // Track which tiered accounts interacted
    const tieredHandles = new Set(ALL_TIERED_ACCOUNTS.map(a => a.handle.toLowerCase()));

    for (const tweet of tweets) {
      const username = users.get(tweet.author_id || '');
      if (!username || !tieredHandles.has(username)) continue;

      if (!state.records[username]) {
        state.records[username] = {
          handle: username,
          lastEngagedAt: tweet.created_at || new Date().toISOString(),
          engagementCount: 0,
          lastType: 'reply',
        };
      }
      state.records[username].engagementCount++;
      state.records[username].lastEngagedAt = tweet.created_at || new Date().toISOString();
      state.records[username].lastType = 'reply';
      console.log(`[mutual] Detected engagement from @${username} (reply)`);

      // Instant TG alert for T1/T2 engagement
      const tierInfo = ALL_TIERED_ACCOUNTS.find(a => a.handle.toLowerCase() === username);
      if (tierInfo && tierInfo.tier <= 2) {
        await alertTelegram(`🔔 *T${tierInfo.tier} Engagement*: @${tierInfo.handle} replied to us.`);
      }
    }

    if (tweets.length > 0) {
      state.lastChecked = tweets[0].id;
    }

    // Also check likes on our recent tweets (limited by API — check last 5 tweets)
    try {
      const myTweets = await client.v2.userTimeline(myId, {
        max_results: 5,
        'tweet.fields': ['public_metrics'],
      });

      for (const tweet of myTweets.data?.data || []) {
        if (!tweet.public_metrics || tweet.public_metrics.like_count === 0) continue;

        try {
          const likers = await client.v2.tweetLikedBy(tweet.id, {
            'user.fields': ['username'],
          });

          const likerList = (likers as any).data?.data || likers.data || [];
          for (const liker of likerList) {
            const handle = (liker.username || '').toLowerCase();
            if (!tieredHandles.has(handle)) continue;

            if (!state.records[handle]) {
              state.records[handle] = {
                handle,
                lastEngagedAt: new Date().toISOString(),
                engagementCount: 0,
                lastType: 'like',
              };
            }
            state.records[handle].engagementCount++;
            state.records[handle].lastEngagedAt = new Date().toISOString();
            state.records[handle].lastType = 'like';
            console.log(`[mutual] Detected engagement from @${handle} (like)`);

            // Instant TG alert for T1/T2 likes
            const tierInfo = ALL_TIERED_ACCOUNTS.find(a => a.handle.toLowerCase() === handle);
            if (tierInfo && tierInfo.tier <= 2) {
              await alertTelegram(`🔔 *T${tierInfo.tier} Engagement*: @${tierInfo.handle} liked our tweet.`);
            }
          }

          await new Promise(r => setTimeout(r, 1000));
        } catch (err: any) {
          // Likes endpoint can be rate-limited on basic tier
          if (err.code === 429) break;
        }
      }
    } catch (err: any) {
      console.warn('[mutual] Likes check failed:', err.message);
    }

    saveMutualState(state);

    const activeCount = Object.values(state.records).filter(r => {
      const days = (Date.now() - new Date(r.lastEngagedAt).getTime()) / 86400000;
      return days <= 7;
    }).length;
    console.log(`[mutual] ${activeCount} tiered accounts engaged in last 7 days`);

  } catch (err: any) {
    console.error('[mutual] Error:', err.message);
  }
}
