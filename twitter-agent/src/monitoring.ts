import { config } from './config.js';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import type { TweetRecord } from './data/types.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const TWEETS_FILE = path.resolve(__dirname, '../data/tweet-history.json');

export async function alertTelegram(message: string) {
  if (!config.telegram.botToken || !config.telegram.chatId) return;

  try {
    await fetch(`https://api.telegram.org/bot${config.telegram.botToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: config.telegram.chatId,
        text: `[oAgent] ${message}`.slice(0, 4000),
        parse_mode: 'Markdown',
      }),
    });
  } catch (err: any) {
    console.error('[telegram] Alert failed:', err.message);
  }
}

/**
 * Generate a 24h social stats report (used by /socials command and hourly digest)
 */
export function generate24hReport(): string {
  if (!fs.existsSync(TWEETS_FILE)) {
    return '📊 No tweet data yet';
  }

  const { tweets }: { tweets: TweetRecord[] } = JSON.parse(fs.readFileSync(TWEETS_FILE, 'utf-8'));
  const now = Date.now();
  const dayAgo = new Date(now - 24 * 3600_000).toISOString();
  const todayStart = new Date().toISOString().slice(0, 10);

  // Last 24h activity
  const last24h = tweets.filter(t => t.postedAt >= dayAgo);
  const originals = last24h.filter(t => !t.isReply && !t.isQuoteTweet);
  const replies = last24h.filter(t => t.isReply);
  const qts = last24h.filter(t => t.isQuoteTweet);
  const threads = last24h.filter(t => t.isThread);

  // Engagement totals
  const totalLikes = last24h.reduce((s, t) => s + (t.likes || 0), 0);
  const totalRTs = last24h.reduce((s, t) => s + (t.retweets || 0), 0);
  const totalRepliesReceived = last24h.reduce((s, t) => s + (t.replies || 0), 0);
  const totalImpressions = last24h.reduce((s, t) => s + (t.impressions || 0), 0);

  // By category
  const byCategory: Record<string, number> = {};
  for (const t of originals) {
    byCategory[t.category] = (byCategory[t.category] || 0) + 1;
  }
  const catBreakdown = Object.entries(byCategory)
    .sort(([, a], [, b]) => b - a)
    .map(([cat, count]) => `${cat}: ${count}`)
    .join(', ');

  // Best tweet
  const scored = last24h.filter(t => t.scoredAt && (t.likes || 0) > 0);
  scored.sort((a, b) => (b.likes || 0) - (a.likes || 0));
  const best = scored[0];

  const lines = [
    `📊 *Social Stats (24h)*`,
    '',
    `*Output:*`,
    `  Tweets: ${originals.length} | Replies: ${replies.length} | QTs: ${qts.length} | Threads: ${threads.length}`,
    catBreakdown ? `  Categories: ${catBreakdown}` : '',
    '',
    `*Engagement:*`,
    `  ❤️ ${totalLikes} likes · 🔁 ${totalRTs} RTs · 💬 ${totalRepliesReceived} replies`,
    totalImpressions > 0 ? `  👁 ${totalImpressions.toLocaleString()} impressions` : '',
    last24h.length > 0 ? `  Avg engagement: ${(totalLikes / Math.max(last24h.length, 1)).toFixed(1)} likes/tweet` : '',
  ].filter(Boolean);

  if (best) {
    lines.push('');
    lines.push(`*Best tweet:* ${best.likes} ❤️ ${best.retweets || 0} 🔁`);
    lines.push(`"${best.text?.replace(/\n/g, ' ').slice(0, 80)}..."`);
  }

  return lines.join('\n');
}

/**
 * Telegram polling for /socials command.
 * Uses long-polling with getUpdates — lightweight, no webhook needed.
 */
let lastUpdateId = 0;

export function startTelegramListener() {
  if (!config.telegram.botToken) return;

  const poll = async () => {
    try {
      const res = await fetch(
        `https://api.telegram.org/bot${config.telegram.botToken}/getUpdates?offset=${lastUpdateId + 1}&timeout=30&allowed_updates=["message"]`,
      );
      const data = await res.json() as any;

      if (data.ok && data.result) {
        for (const update of data.result) {
          lastUpdateId = update.update_id;

          const msg = update.message;
          if (!msg || !msg.text) continue;

          // Only respond to our chat
          if (String(msg.chat.id) !== config.telegram.chatId) continue;

          const cmd = msg.text.trim().toLowerCase();

          if (cmd === '/socials' || cmd === '/social' || cmd === '/stats') {
            console.log('[telegram] /socials command received');
            const report = generate24hReport();
            await alertTelegram(report);
          }
        }
      }
    } catch (err: any) {
      // Silently retry on network errors
      if (!err.message?.includes('aborted')) {
        console.warn('[telegram] Poll error:', err.message);
      }
    }

    // Continue polling
    setTimeout(poll, 1000);
  };

  // Start polling
  poll();
}
