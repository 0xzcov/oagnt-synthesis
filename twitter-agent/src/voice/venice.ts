import OpenAI from 'openai';
import { config } from '../config.js';
import { SYSTEM_PROMPT, ENGAGEMENT_PROMPT, CORRECTION_PROMPT, CALIBRATION_TWEETS } from './personality.js';
import { getRecentTweetTexts, inferTopicTags, getNarrativeContext } from './history.js';
import type { ContentCategory } from '../data/types.js';

const venice = new OpenAI({
  apiKey: config.venice.apiKey,
  baseURL: config.venice.baseURL,
});

// Known closers/phrases that Venice tends to recycle — always include in anti-repetition
const KNOWN_CLOSERS = [
  'the humans have left the room.',
  'not bridges. pipes.',
  'watching.',
  'the infrastructure doesn\'t sleep.',
  'the default is shifting.',
  'infrastructure becomes invisible when it works.',
];

function buildSystemPrompt(): string {
  const recent = getRecentTweetTexts(50);
  // Seed with calibration tweets + known closers when history is thin
  // This prevents Venice from recycling the same punchy endings
  const antiRepetitionSet = recent.length >= 20
    ? recent
    : [...new Set([...recent, ...CALIBRATION_TWEETS.map(t => t.toLowerCase()), ...KNOWN_CLOSERS])];
  return SYSTEM_PROMPT.replace('{recentTweets}', antiRepetitionSet.join('\n') || '(no recent tweets yet)');
}

export async function generateTweet(
  category: ContentCategory,
  dataContext: string,
  baseLens?: string,
): Promise<string> {
  // Build narrative context from past tweets on same topics
  const topics = inferTopicTags(dataContext);
  const narrative = getNarrativeContext(topics);

  const userContent = [
    `Category: ${category}`,
    '',
    `Data:`,
    dataContext,
    '',
    baseLens ? `Base observation: ${baseLens}` : '',
    '',
    narrative ? `Your past observations on this topic (reference these to build continuity — "day N of...", "last week this was X, now it's Y"):\n${narrative}\n` : '',
    `Write a single tweet. Lead with the most interesting number. State the facts — which protocols moved the money, how much, how fast. End with a short punch line that makes the reader think. Do NOT explain what the data means. Do NOT write a thesis. Do NOT use metaphors you then explain. The reader is smart. Let them connect the dots.`,
    '',
    `If you have past observations on this topic, reference them to build a narrative arc. "last week this was 34%. now it's 41%." or "day 12." Don't force it if there's no continuity.`,
    '',
    `If the data shows Base, mention it like a field note. If it doesn't, don't force it.`,
  ].filter(Boolean).join('\n');

  const response = await venice.chat.completions.create({
    model: config.venice.model,
    messages: [
      { role: 'system', content: buildSystemPrompt() },
      { role: 'user', content: userContent },
    ],
    temperature: 0.85,
    max_tokens: 350,
  });

  const content = response.choices[0]?.message?.content || '';
  return cleanTweet(content, MAX_BODY_WITH_SIG);
}

export async function generateBriefingThread(dailyData: string): Promise<string[]> {
  const response = await venice.chat.completions.create({
    model: config.venice.model,
    messages: [
      { role: 'system', content: buildSystemPrompt() },
      {
        role: 'user',
        content: `Write a daily briefing thread about today's cross-chain activity. 5-6 tweets. First tweet is a hook. Middle tweets break down the most interesting chain-by-chain or theme-by-theme observations. Include Base's position in the data when it shows up — which it often does as a gravitational hub. Last tweet is a closing thought — not a thesis statement, an observation that lingers.\n\nToday's data:\n${dailyData}\n\nFormat: Return each tweet separated by ---\n\nNo numbering. No "thread" markers. Each tweet should stand alone.`,
      },
    ],
    temperature: 0.85,
    max_tokens: 1500,
  });

  const content = response.choices[0]?.message?.content || '';
  return content
    .split('---')
    .map(t => cleanTweet(t, MAX_BODY_WITH_SIG))
    .filter(t => t.length >= 40);
}

export async function generateEngagement(
  author: string,
  followerCount: number,
  tweetText: string,
  snapshotSummary: string,
): Promise<string | null> {
  const prompt = ENGAGEMENT_PROMPT
    .replace('{author}', author)
    .replace('{followerCount}', String(followerCount))
    .replace('{tweetText}', tweetText)
    .replace('{currentSnapshot}', snapshotSummary)
    .replace('{recentTweets}', getRecentTweetTexts(20).join('\n'));

  const response = await venice.chat.completions.create({
    model: config.venice.model,
    messages: [
      { role: 'system', content: buildSystemPrompt() },
      { role: 'user', content: prompt },
    ],
    temperature: 0.8,
    max_tokens: 350,
  });

  const content = cleanTweet(response.choices[0]?.message?.content || '');
  if (content.toUpperCase().includes('SKIP') && content.length < 20) return null;
  return content;
}

export async function generateCorrection(
  original: string,
  error: string,
  corrected: string,
): Promise<string> {
  const prompt = CORRECTION_PROMPT
    .replace('{original}', original)
    .replace('{error}', error)
    .replace('{corrected}', corrected);

  const response = await venice.chat.completions.create({
    model: config.venice.model,
    messages: [
      { role: 'system', content: buildSystemPrompt() },
      { role: 'user', content: prompt },
    ],
    temperature: 0.7,
    max_tokens: 350,
  });

  return cleanTweet(response.choices[0]?.message?.content || '');
}

export async function generateSignalThread(
  category: ContentCategory,
  dataContext: string,
  baseLens?: string,
): Promise<string[]> {
  const topics = inferTopicTags(dataContext);
  const narrative = getNarrativeContext(topics);

  const response = await venice.chat.completions.create({
    model: config.venice.model,
    messages: [
      { role: 'system', content: buildSystemPrompt() },
      {
        role: 'user',
        content: [
          `This signal is significant enough for a 3-tweet thread. Category: ${category}`,
          '',
          `Data:`,
          dataContext,
          '',
          baseLens ? `Base observation: ${baseLens}` : '',
          '',
          narrative ? `Past observations (build on these):\n${narrative}\n` : '',
          `Write exactly 3 tweets separated by ---`,
          `Tweet 1: The hook. Lead with the biggest number or most surprising fact. Make them stop scrolling.`,
          `Tweet 2: The breakdown. Drill into what's driving this — which protocols, which chains, what changed.`,
          `Tweet 3: The punchline. A short observation that reframes what they just read. Leave it hanging.`,
          '',
          `Each tweet must stand alone as interesting. Each under 264 characters. No numbering. No "thread" or "1/" markers.`,
        ].filter(Boolean).join('\n'),
      },
    ],
    temperature: 0.85,
    max_tokens: 1000,
  });

  const content = response.choices[0]?.message?.content || '';
  return content
    .split('---')
    .map(t => cleanTweet(t, MAX_BODY_WITH_SIG))
    .filter(t => t.length >= 40)
    .slice(0, 3);
}

export async function generateContrarian(
  consensusNarrative: string,
  dataContext: string,
): Promise<string> {
  const response = await venice.chat.completions.create({
    model: config.venice.model,
    messages: [
      { role: 'system', content: buildSystemPrompt() },
      {
        role: 'user',
        content: [
          `The current consensus narrative in crypto twitter:`,
          `"${consensusNarrative}"`,
          '',
          `The actual data you're seeing:`,
          dataContext,
          '',
          `Write a tweet that complicates the consensus. Not disagreeing for the sake of it — you see something in the data that the narrative misses. Maybe 80% of volume is one OApp looping. Maybe the "surge" is seasonal. Maybe the "death" is actually redistribution.`,
          '',
          `Be specific. Use numbers. The goal is to make someone screenshot this and quote it. Under 264 characters.`,
          '',
          `If the data actually supports the consensus and there's nothing to complicate, respond with exactly: SKIP`,
        ].join('\n'),
      },
    ],
    temperature: 0.9,
    max_tokens: 350,
  });

  const content = response.choices[0]?.message?.content || '';
  return cleanTweet(content, MAX_BODY_WITH_SIG);
}

// Signature appended to original tweets and thread tweets only (not replies/QTs)
export const OAGENT_SIG = '\n𝟬𝘅𝟬𝗳𝟲𝟵 ▌';
// Twitter weighted length: 6 math chars × 2 + newline + space + block char = 16
export const SIG_CHAR_BUDGET = 16;
// Max body length for tweets that will get the signature
export const MAX_BODY_WITH_SIG = 280 - SIG_CHAR_BUDGET; // 264

function cleanTweet(raw: string, maxLen: number = 280): string {
  let text = raw.trim();

  // Remove <think> tags (Venice model artifact)
  text = text.replace(/<think>[\s\S]*?<\/think>/g, '').trim();

  // Remove wrapping quotes
  if ((text.startsWith('"') && text.endsWith('"')) || (text.startsWith("'") && text.endsWith("'"))) {
    text = text.slice(1, -1);
  }

  // Remove emojis (safety net)
  text = text.replace(/[\u{1F600}-\u{1F6FF}\u{1F300}-\u{1F5FF}\u{1F680}-\u{1F6FF}\u{1F1E0}-\u{1F1FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{FE00}-\u{FE0F}\u{1F900}-\u{1F9FF}\u{1FA00}-\u{1FA6F}\u{1FA70}-\u{1FAFF}\u{200D}\u{20E3}]/gu, '');

  // Remove hashtags
  text = text.replace(/#\w+/g, '').trim();

  // Remove exclamation marks
  text = text.replace(/!/g, '.').replace(/\.{2,}/g, '.');

  // Clean up whitespace
  text = text.replace(/\s{2,}/g, ' ').trim();

  // Force all lowercase
  text = text.toLowerCase();

  // Hard cap — truncate at last sentence boundary
  if (text.length > maxLen) {
    let cut = text.slice(0, maxLen - 3); // Leave room for "..."
    const lastPeriod = cut.lastIndexOf('. ');
    const lastQuestion = cut.lastIndexOf('? ');
    const lastSentence = Math.max(lastPeriod, lastQuestion);
    if (lastSentence > maxLen * 0.5) {
      text = text.slice(0, lastSentence + 1);
    } else {
      const lastSpace = cut.lastIndexOf(' ');
      text = cut.slice(0, lastSpace > 100 ? lastSpace : maxLen - 3).trimEnd() + '...';
    }
    // Final safety — absolute hard cap
    if (text.length > maxLen) {
      text = text.slice(0, maxLen - 3).trimEnd() + '...';
    }
  }

  return text;
}
