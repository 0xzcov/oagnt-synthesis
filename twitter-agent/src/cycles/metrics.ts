import { getReadOnlyClient } from '../twitter/client.js';
import { getUnscoredTweets, updateTweetMetrics } from '../voice/history.js';
import { alertTelegram, generate24hReport } from '../monitoring.js';
import { config } from '../config.js';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const TWEETS_FILE = path.resolve(__dirname, '../../data/tweet-history.json');

export async function pullEngagementMetrics() {
  console.log(`[metrics] ${new Date().toISOString()} — Pulling engagement metrics...`);

  if (config.dryRun) {
    console.log('[metrics] Dry run — skipping metrics pull');
    return;
  }

  try {
    const unscored = getUnscoredTweets(48);
    if (unscored.length === 0) {
      console.log('[metrics] No unscored tweets');
      return;
    }

    const client = getReadOnlyClient();

    for (const tweet of unscored) {
      if (tweet.id.startsWith('dry_')) continue;

      try {
        const result = await client.v2.singleTweet(tweet.id, {
          'tweet.fields': ['public_metrics'],
        });

        const metrics = result.data?.public_metrics;
        if (metrics) {
          updateTweetMetrics(tweet.id, {
            likes: metrics.like_count || 0,
            retweets: metrics.retweet_count || 0,
            replies: metrics.reply_count || 0,
            impressions: metrics.impression_count || 0,
          });
          console.log(`[metrics] Scored ${tweet.id}: ${metrics.like_count} likes, ${metrics.impression_count} impressions`);
        }

        await new Promise(r => setTimeout(r, 1000));
      } catch (err: any) {
        console.warn(`[metrics] Failed to score ${tweet.id}: ${err.message}`);
      }
    }
  } catch (err: any) {
    console.error('[metrics] Error:', err.message);
  }
}

export async function generateWeeklyAnalysis() {
  if (!fs.existsSync(TWEETS_FILE)) {
    console.log('[analysis] No tweet history yet');
    return;
  }

  const { tweets } = JSON.parse(fs.readFileSync(TWEETS_FILE, 'utf-8'));
  const weekAgo = new Date(Date.now() - 7 * 24 * 3600_000).toISOString();
  const weekTweets = tweets.filter((t: any) => t.postedAt >= weekAgo);

  if (weekTweets.length === 0) {
    console.log('[analysis] No tweets this week');
    return;
  }

  // By category
  const byCategory: Record<string, { count: number; totalLikes: number; totalImpressions: number }> = {};
  for (const t of weekTweets) {
    if (!byCategory[t.category]) byCategory[t.category] = { count: 0, totalLikes: 0, totalImpressions: 0 };
    byCategory[t.category].count++;
    byCategory[t.category].totalLikes += t.likes || 0;
    byCategory[t.category].totalImpressions += t.impressions || 0;
  }

  // Top 5
  const scored = weekTweets.filter((t: any) => t.scoredAt);
  scored.sort((a: any, b: any) => (b.engagementRate || 0) - (a.engagementRate || 0));
  const top5 = scored.slice(0, 5);

  const lines = [
    `*Weekly Analysis*`,
    `Total tweets: ${weekTweets.length}`,
    '',
    '*By category:*',
    ...Object.entries(byCategory).map(([cat, data]) =>
      `  ${cat}: ${data.count} tweets, ${data.totalLikes} likes`,
    ),
    '',
    '*Top 5 tweets:*',
    ...top5.map((t: any, i: number) =>
      `  ${i + 1}. [${t.category}] ${t.likes || 0} likes — "${t.text?.slice(0, 60)}..."`,
    ),
  ];

  const report = lines.join('\n');
  console.log(report);
  await alertTelegram(report);
  return report;
}

/**
 * Hourly social stats digest — sent to Telegram every hour.
 */
export async function sendHourlyDigest() {
  console.log(`[digest] ${new Date().toISOString()} — Sending hourly digest...`);
  if (!config.telegram.botToken) return;
  const report = generate24hReport();
  await alertTelegram(report);
}
