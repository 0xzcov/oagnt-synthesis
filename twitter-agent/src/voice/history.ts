import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import type { TweetRecord, ContentCategory } from '../data/types.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const TWEETS_FILE = path.resolve(__dirname, '../../data/tweet-history.json');

interface TweetStore {
  tweets: TweetRecord[];
}

function loadTweets(): TweetStore {
  if (fs.existsSync(TWEETS_FILE)) {
    return JSON.parse(fs.readFileSync(TWEETS_FILE, 'utf-8'));
  }
  return { tweets: [] };
}

function saveTweets(store: TweetStore) {
  const dir = path.dirname(TWEETS_FILE);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  // Keep last 500 tweets
  store.tweets = store.tweets.slice(-500);
  fs.writeFileSync(TWEETS_FILE, JSON.stringify(store, null, 2));
}

export function recordTweet(record: TweetRecord) {
  // Auto-tag topics for narrative arcs
  if (!record.topicTags || record.topicTags.length === 0) {
    record.topicTags = inferTopicTags(record.text);
  }
  const store = loadTweets();
  // Replace if exists, otherwise append
  const idx = store.tweets.findIndex(t => t.id === record.id);
  if (idx >= 0) {
    store.tweets[idx] = record;
  } else {
    store.tweets.push(record);
  }
  saveTweets(store);
}

export function getRecentTweetTexts(limit: number = 50): string[] {
  const store = loadTweets();
  return store.tweets
    .slice(-limit)
    .reverse()
    .map(t => t.text);
}

export function getLastTweetCategory(): ContentCategory | null {
  const store = loadTweets();
  const originals = store.tweets.filter(t => !t.isReply && !t.isQuoteTweet);
  const last = originals[originals.length - 1];
  return last?.category || null;
}

/**
 * Get the last time a specific category was tweeted (original posts only).
 * Returns null if never tweeted.
 */
export function getLastCategoryTime(category: ContentCategory): Date | null {
  const store = loadTweets();
  const matches = store.tweets.filter(t => t.category === category && !t.isReply && !t.isQuoteTweet);
  const last = matches[matches.length - 1];
  return last ? new Date(last.postedAt) : null;
}

/**
 * Check if a category is on cooldown.
 * Minimum 4 hours between posts of the same category.
 */
export function isCategoryOnCooldown(category: ContentCategory): boolean {
  const COOLDOWN_HOURS = 4;
  const lastTime = getLastCategoryTime(category);
  if (!lastTime) return false;
  const hoursSince = (Date.now() - lastTime.getTime()) / 3600_000;
  return hoursSince < COOLDOWN_HOURS;
}

/**
 * Check if a generated tweet is too similar to recent tweets.
 * Uses word overlap — if 40%+ of content words match a recent tweet, it's a duplicate.
 */
export function isTweetTooSimilar(newTweet: string, hoursBack: number = 12): boolean {
  const store = loadTweets();
  const cutoff = new Date(Date.now() - hoursBack * 3600_000).toISOString();
  const recent = store.tweets.filter(
    t => t.postedAt >= cutoff && !t.isReply && !t.isQuoteTweet,
  );

  if (recent.length === 0) return false;

  const STOP_WORDS = new Set(['the', 'a', 'an', 'is', 'are', 'was', 'were', 'of', 'in', 'to', 'for', 'on', 'with', 'at', 'by', 'from', 'and', 'or', 'not', 'this', 'that', 'it', 'its', 'as', 'but', 'be', 'has', 'have', 'had', 'do', 'does', 'did', 'will', 'can', 'may', 'no', 'so', 'if', 'all', 'one', 'now']);

  // Extract meaningful words from new tweet
  const newWords = newTweet.toLowerCase()
    .replace(/[^a-z0-9%$. -]/g, '')
    .split(/\s+/)
    .filter(w => w.length > 2 && !STOP_WORDS.has(w));

  if (newWords.length === 0) return false;

  for (const tweet of recent) {
    const existingWords = new Set(
      tweet.text.toLowerCase()
        .replace(/[^a-z0-9%$. -]/g, '')
        .split(/\s+/)
        .filter(w => w.length > 2 && !STOP_WORDS.has(w))
    );

    const overlap = newWords.filter(w => existingWords.has(w)).length;
    const overlapRatio = overlap / newWords.length;

    if (overlapRatio >= 0.4) {
      return true;
    }
  }

  return false;
}

export function getLastPostTime(): Date | null {
  const store = loadTweets();
  const last = store.tweets[store.tweets.length - 1];
  return last ? new Date(last.postedAt) : null;
}

export function getLastOriginalTweetTime(): Date | null {
  const store = loadTweets();
  const originals = store.tweets.filter(t => !t.isReply && !t.isQuoteTweet);
  const last = originals[originals.length - 1];
  return last ? new Date(last.postedAt) : null;
}

export function getTodayOmnifunMentions(): number {
  const store = loadTweets();
  const today = new Date().toISOString().slice(0, 10);
  return store.tweets.filter(
    t => t.postedAt >= today && t.text.toLowerCase().includes('omni.fun'),
  ).length;
}

export function getTodayTweetCount(): number {
  const store = loadTweets();
  const today = new Date().toISOString().slice(0, 10);
  return store.tweets.filter(
    t => t.postedAt >= today && !t.isReply && !t.isQuoteTweet,
  ).length;
}

export function getTodayQTCount(): number {
  const store = loadTweets();
  const today = new Date().toISOString().slice(0, 10);
  return store.tweets.filter(t => t.postedAt >= today && t.isQuoteTweet).length;
}

export function getUnscoredTweets(minAgeHours: number = 48): TweetRecord[] {
  const store = loadTweets();
  const cutoff = new Date(Date.now() - minAgeHours * 3600_000).toISOString();
  return store.tweets.filter(
    t => t.postedAt <= cutoff && !t.scoredAt,
  ).slice(0, 20);
}

export function updateTweetMetrics(id: string, metrics: {
  likes: number;
  retweets: number;
  replies: number;
  impressions: number;
}) {
  const store = loadTweets();
  const tweet = store.tweets.find(t => t.id === id);
  if (tweet) {
    tweet.likes = metrics.likes;
    tweet.retweets = metrics.retweets;
    tweet.replies = metrics.replies;
    tweet.impressions = metrics.impressions;
    tweet.engagementRate = metrics.impressions > 0
      ? (metrics.likes + metrics.retweets + metrics.replies) / metrics.impressions
      : 0;
    tweet.scoredAt = new Date().toISOString();
    saveTweets(store);
  }
}

// --- Topic tagging for narrative arcs ---

const TOPIC_PATTERNS: Record<string, RegExp> = {
  'base-inflows': /base.*(inflow|net flow|consecutive|gravity|magnet)/i,
  'base-outflows': /base.*(outflow|leaving|exhaling)/i,
  'lz-messages': /layerzero.*message|lz.*message|\d+.*messages.*today/i,
  'stargate': /stargate/i,
  'cctp': /cctp|circle.*transfer/i,
  'across': /across.*protocol|across.*bridge/i,
  'debridge': /debridge|dln/i,
  'routing-shift': /protocol.?routed|manual.*bridge|routing.*shift/i,
  'oft-deploy': /oft.*deploy|omnichain.*native|launched.*oft/i,
  'omnifun': /omni\.fun|graduated|bonding.*curve/i,
  'volume-spike': /volume.*(spike|surge|double|triple|\d+%.*up)/i,
  'new-oapps': /new.*oapp|oapp.*registered/i,
  'solana': /solana/i,
  'arbitrum': /arbitrum/i,
  'polygon': /polygon/i,
  'ethereum': /ethereum|eth mainnet/i,
};

export function inferTopicTags(text: string): string[] {
  const tags: string[] = [];
  for (const [tag, pattern] of Object.entries(TOPIC_PATTERNS)) {
    if (pattern.test(text)) tags.push(tag);
  }
  return tags;
}

export function getTweetsByTopic(topic: string, limit: number = 5): TweetRecord[] {
  const store = loadTweets();
  return store.tweets
    .filter(t => t.topicTags?.includes(topic))
    .slice(-limit);
}

export function getNarrativeContext(topics: string[]): string {
  const lines: string[] = [];
  for (const topic of topics) {
    const past = getTweetsByTopic(topic, 3);
    if (past.length > 0) {
      const latest = past[past.length - 1];
      const daysAgo = Math.floor((Date.now() - new Date(latest.postedAt).getTime()) / 86400000);
      lines.push(`[${topic}] last mentioned ${daysAgo}d ago: "${latest.text.slice(0, 100)}..."`);
    }
  }
  return lines.length > 0 ? lines.join('\n') : '';
}

export function hasDataGrounding(tweet: string): boolean {
  return /\$[\d,.]+[MBK]?|\d+%|\d{2,}/.test(tweet);
}

export function exportDailyBackup(): string {
  const store = loadTweets();
  const today = new Date().toISOString().slice(0, 10);
  const backupDir = path.resolve(__dirname, '../../data/backups');
  if (!fs.existsSync(backupDir)) fs.mkdirSync(backupDir, { recursive: true });

  const backupFile = path.resolve(backupDir, `tweets-${today}.json`);
  fs.writeFileSync(backupFile, JSON.stringify(store.tweets, null, 2));

  // Clean up backups older than 30 days
  const files = fs.readdirSync(backupDir).sort();
  if (files.length > 30) {
    for (const old of files.slice(0, files.length - 30)) {
      fs.unlinkSync(path.resolve(backupDir, old));
    }
  }

  return backupFile;
}
