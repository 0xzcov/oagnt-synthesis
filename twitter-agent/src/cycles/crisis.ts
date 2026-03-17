import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { EVERGREEN_TWEETS } from '../voice/personality.js';
import { postTweet, postReply } from '../twitter/post.js';
import { generateCorrection } from '../voice/venice.js';
import { alertTelegram } from '../monitoring.js';
import { getRecentTweetTexts } from '../voice/history.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const STATE_FILE = path.resolve(__dirname, '../../data/crisis-state.json');

interface CrisisState {
  paused: boolean;
  pausedAt?: string;
  pauseReason?: string;
  resumeAt?: string;
  veniceDown: boolean;
  veniceDownSince?: string;
  evergreenUsed: string[];
  lastEvergreenAt?: string;
}

function loadState(): CrisisState {
  if (fs.existsSync(STATE_FILE)) {
    return JSON.parse(fs.readFileSync(STATE_FILE, 'utf-8'));
  }
  return { paused: false, veniceDown: false, evergreenUsed: [] };
}

function saveState(state: CrisisState) {
  const dir = path.dirname(STATE_FILE);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
}

// --- Pause system ---

export function pausePosting(reason: string, durationMinutes: number = 30) {
  const state = loadState();
  state.paused = true;
  state.pausedAt = new Date().toISOString();
  state.pauseReason = reason;
  state.resumeAt = new Date(Date.now() + durationMinutes * 60_000).toISOString();
  saveState(state);
  console.warn(`[crisis] Posting PAUSED for ${durationMinutes}min: ${reason}`);
  alertTelegram(`PAUSED: ${reason}. Auto-resume in ${durationMinutes}min.`);
}

export function resumePosting() {
  const state = loadState();
  state.paused = false;
  state.pauseReason = undefined;
  state.resumeAt = undefined;
  saveState(state);
  console.log('[crisis] Posting RESUMED');
  alertTelegram('Posting resumed.');
}

export function isPostingPaused(): boolean {
  const state = loadState();
  if (!state.paused) return false;

  // Auto-resume if past resume time
  if (state.resumeAt && new Date(state.resumeAt) <= new Date()) {
    resumePosting();
    return false;
  }

  return true;
}

// --- Security event detection ---

const SECURITY_KEYWORDS = [
  'exploit', 'exploited', 'hack', 'hacked', 'drained',
  'paused', 'vulnerability', 'incident', 'emergency',
  'funds at risk', 'bridge compromised',
];

const SECURITY_ACCOUNTS = [
  'PeckShieldAlert', 'SlowMist_Team', 'CertiKAlert',
  'BlockSecTeam', 'zachxbt',
];

export function detectSecurityEvent(tweetText: string, author?: string): boolean {
  const text = tweetText.toLowerCase();
  const hasKeyword = SECURITY_KEYWORDS.some(kw => text.includes(kw));
  const isSecurityAccount = author ? SECURITY_ACCOUNTS.some(a => a.toLowerCase() === author.toLowerCase()) : false;

  if (hasKeyword && isSecurityAccount) {
    pausePosting(`Security event detected from @${author}: ${tweetText.slice(0, 100)}`, 30);
    return true;
  }

  // Multiple keywords = likely real event even from unknown account
  const keywordCount = SECURITY_KEYWORDS.filter(kw => text.includes(kw)).length;
  if (keywordCount >= 3) {
    pausePosting(`Possible security event (${keywordCount} keywords): ${tweetText.slice(0, 100)}`, 15);
    return true;
  }

  return false;
}

// --- Data correction ---

export async function postDataCorrection(
  originalTweetId: string,
  originalText: string,
  whatWasWrong: string,
  correctData: string,
): Promise<string | null> {
  try {
    const correctionText = await generateCorrection(originalText, whatWasWrong, correctData);
    const id = await postReply(correctionText, originalTweetId, 'flow');
    if (id) {
      await alertTelegram(`CORRECTION posted (reply to ${originalTweetId}): ${correctionText}`);
    }
    return id;
  } catch (err: any) {
    console.error('[crisis] Correction failed:', err.message);
    await alertTelegram(`Correction FAILED: ${err.message}`);
    return null;
  }
}

// --- Venice fallback ---

export function markVeniceDown() {
  const state = loadState();
  if (!state.veniceDown) {
    state.veniceDown = true;
    state.veniceDownSince = new Date().toISOString();
    saveState(state);
    alertTelegram('Venice AI is unreachable. Switching to evergreen tweets.');
  }
}

export function markVeniceUp() {
  const state = loadState();
  if (state.veniceDown) {
    state.veniceDown = false;
    state.veniceDownSince = undefined;
    saveState(state);
    alertTelegram('Venice AI is back online. Resuming normal generation.');
  }
}

export function isVeniceDown(): boolean {
  return loadState().veniceDown;
}

export function getEvergreenTweet(): string | null {
  const state = loadState();

  // Max 1 evergreen per 4 hours
  if (state.lastEvergreenAt) {
    const elapsed = Date.now() - new Date(state.lastEvergreenAt).getTime();
    if (elapsed < 4 * 3600_000) return null;
  }

  // Find one we haven't used
  const unused = EVERGREEN_TWEETS.filter(t => !state.evergreenUsed.includes(t));
  if (unused.length === 0) {
    // All used — stop posting until Venice is back
    console.warn('[crisis] All evergreen tweets exhausted');
    return null;
  }

  const tweet = unused[0];
  state.evergreenUsed.push(tweet);
  state.lastEvergreenAt = new Date().toISOString();
  saveState(state);

  return tweet;
}

// --- Negative engagement handling ---

export function shouldIgnoreNegativeEngagement(tweetText: string, authorFollowers: number): boolean {
  const text = tweetText.toLowerCase();

  // Ignore meta-criticism about being an AI
  if (text.includes('bot') || text.includes('ai agent') || text.includes('chatgpt')) {
    return true;
  }

  // Ignore low-follower trolls
  if (authorFollowers < 100) return true;

  // Ignore vague negativity
  if (text.includes('wrong') || text.includes('bad take')) {
    // Only engage if they provide specific data to counter
    return !/\d/.test(text); // No numbers = no specific claim = ignore
  }

  return false;
}
