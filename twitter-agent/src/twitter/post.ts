import { getTwitterClient } from './client.js';
import { config } from '../config.js';
import { recordTweet, hasDataGrounding, getTodayOmnifunMentions, getTodayTweetCount, getLastPostTime, getLastOriginalTweetTime, getLastTweetCategory } from '../voice/history.js';
import { alertTelegram } from '../monitoring.js';
import { isPostingPaused } from '../cycles/crisis.js';
import { addHashtags } from '../cycles/hashtags.js';
import { OAGENT_SIG } from '../voice/venice.js';
import type { ContentCategory, TweetRecord } from '../data/types.js';

// Approximate follower count — updated by metrics cycle
let currentFollowerCount = 0;
export function setFollowerCount(count: number) { currentFollowerCount = count; }

export async function postTweet(
  text: string,
  category: ContentCategory,
  opts: { image?: string; baseLens?: boolean } = {},
): Promise<string | null> {
  // Crisis pause check
  if (isPostingPaused()) {
    console.warn('[post] Posting paused — skipping');
    return null;
  }

  // Quality gates
  if (text.length < config.minTweetLength) {
    console.warn(`[post] Tweet too short (${text.length} chars), skipping`);
    return null;
  }

  if (!hasDataGrounding(text) && category !== 'omnifun') {
    console.warn('[post] Tweet lacks data grounding, skipping');
    return null;
  }

  // Rate limit checks
  if (getTodayTweetCount() >= config.maxDailyOriginalTweets) {
    console.warn('[post] Daily tweet limit reached');
    return null;
  }

  const lastOriginal = getLastOriginalTweetTime();
  if (lastOriginal && Date.now() - lastOriginal.getTime() < config.minTweetGapMinutes * 60_000) {
    console.warn('[post] Too soon since last original tweet');
    return null;
  }

  // Same category back-to-back prevention
  const lastCat = getLastTweetCategory();
  if (lastCat === category) {
    console.warn(`[post] Same category (${category}) as last tweet, consider skipping`);
    // Don't block — just warn. Venice anti-repetition handles content diversity.
  }

  // omni.fun mention limit
  if (text.toLowerCase().includes('omni.fun') && getTodayOmnifunMentions() >= config.maxDailyOmnifunMentions) {
    console.warn('[post] Daily omni.fun mention limit reached');
    return null;
  }

  // Add hashtags (auto-removed after 2K followers)
  text = addHashtags(text, currentFollowerCount);

  // Truncate if over limit (before sig)
  if (text.length > config.maxTweetLength) {
    text = text.slice(0, config.maxTweetLength - 3) + '...';
  }

  // Append signature to original tweets (not replies, not QTs)
  text = text + OAGENT_SIG;

  if (config.dryRun) {
    const fakeId = `dry_${Date.now()}`;
    console.log(`[DRY RUN] Would post tweet:\n${text}\n`);
    saveTweetRecord(fakeId, text, category, opts);
    return fakeId;
  }

  try {
    const client = getTwitterClient();
    let mediaId: string | undefined;

    if (opts.image) {
      mediaId = await client.v1.uploadMedia(opts.image);
    }

    const tweetData: any = { text };
    if (mediaId) {
      tweetData.media = { media_ids: [mediaId] };
    }

    const result = await client.v2.tweet(tweetData);
    const tweetId = result.data.id;

    saveTweetRecord(tweetId, text, category, opts);
    await alertTelegram(`Posted [${category}]: ${text.slice(0, 100)}...`);

    return tweetId;
  } catch (err: any) {
    console.error('[post] Failed to post tweet:', err.message);
    await alertTelegram(`TWEET FAILED: ${err.message}\nText: ${text.slice(0, 100)}`);
    return null;
  }
}

export async function postThread(tweets: string[], category: ContentCategory): Promise<string[]> {
  // Append signature to each thread tweet
  const signedTweets = tweets.map(t => t + OAGENT_SIG);

  if (config.dryRun) {
    console.log(`[DRY RUN] Would post thread (${signedTweets.length} tweets):`);
    signedTweets.forEach((t, i) => console.log(`  ${i + 1}. ${t}`));
    return signedTweets.map((_, i) => `dry_thread_${Date.now()}_${i}`);
  }

  const client = getTwitterClient();
  const ids: string[] = [];

  try {
    let prevId: string | undefined;
    for (const text of signedTweets) {
      const data: any = { text };
      if (prevId) {
        data.reply = { in_reply_to_tweet_id: prevId };
      }

      const result = await client.v2.tweet(data);
      const id = result.data.id;
      ids.push(id);
      prevId = id;

      // Small delay between thread tweets
      await new Promise(r => setTimeout(r, 1000));
    }

    saveTweetRecord(ids[0], tweets.join(' | '), category, { isThread: true });
    await alertTelegram(`Posted thread [${category}] (${tweets.length} tweets): ${tweets[0].slice(0, 80)}...`);
  } catch (err: any) {
    console.error('[post] Thread failed at tweet', ids.length + 1, ':', err.message);
    await alertTelegram(`THREAD FAILED at tweet ${ids.length + 1}: ${err.message}`);
  }

  return ids;
}

export async function postQuoteTweet(
  text: string,
  quotedTweetId: string,
  category: ContentCategory,
): Promise<string | null> {
  const lastPost = getLastPostTime();
  if (lastPost && Date.now() - lastPost.getTime() < config.minQTGapMinutes * 60_000) {
    console.warn('[post] Too soon since last post for QT');
    return null;
  }

  if (config.dryRun) {
    const fakeId = `dry_qt_${Date.now()}`;
    console.log(`[DRY RUN] Would QT ${quotedTweetId}:\n${text}\n`);
    saveTweetRecord(fakeId, text, category, { isQuoteTweet: true, quotedTweetId });
    return fakeId;
  }

  try {
    const client = getTwitterClient();
    const result = await client.v2.tweet({ text, quote_tweet_id: quotedTweetId });
    const id = result.data.id;
    saveTweetRecord(id, text, category, { isQuoteTweet: true, quotedTweetId });
    await alertTelegram(`QT [${category}]: ${text.slice(0, 80)}...`);
    return id;
  } catch (err: any) {
    console.error('[post] QT failed:', err.message);
    return null;
  }
}

export async function postReply(
  text: string,
  replyToId: string,
  category: ContentCategory,
): Promise<string | null> {
  if (config.dryRun) {
    console.log(`[DRY RUN] Would reply to ${replyToId}:\n${text}\n`);
    return `dry_reply_${Date.now()}`;
  }

  try {
    const client = getTwitterClient();
    const result = await client.v2.tweet({
      text,
      reply: { in_reply_to_tweet_id: replyToId },
    });
    saveTweetRecord(result.data.id, text, category, { isReply: true });
    return result.data.id;
  } catch (err: any) {
    console.error('[post] Reply failed:', err.message);
    return null;
  }
}

function saveTweetRecord(
  id: string,
  text: string,
  category: ContentCategory,
  opts: {
    isThread?: boolean;
    isQuoteTweet?: boolean;
    isReply?: boolean;
    quotedTweetId?: string;
    image?: string;
    baseLens?: boolean;
  } = {},
) {
  const now = new Date();
  const record: TweetRecord = {
    id,
    text,
    category,
    hasImage: !!opts.image,
    hasHashtags: false,
    isThread: opts.isThread || false,
    isQuoteTweet: opts.isQuoteTweet || false,
    isReply: opts.isReply || false,
    quotedTweetId: opts.quotedTweetId,
    dataSource: '',
    postedAt: now.toISOString(),
    dayOfWeek: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][now.getUTCDay()],
    hourUTC: now.getUTCHours(),
  };
  recordTweet(record);
}
