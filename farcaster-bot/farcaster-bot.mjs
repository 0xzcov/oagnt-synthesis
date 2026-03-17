#!/usr/bin/env node
/**
 * Farcaster community bot for @omnifun — V3 (LLM-powered)
 *
 * NOT a shill bot. A crypto-native community member who happens to build Omni.fun.
 * Uses Venice AI to generate unique, contextual responses to each cast.
 * Only engages with RELEVANT casts (crypto, Base, building, DeFi, omnichain).
 * Skips random personal/unrelated content to avoid looking like a spambot.
 *
 * Personality: hybrid millennial/gen-z, chill, funny, genuine, crypto-brained.
 * Mentions Omni.fun only ~15% of the time and only when contextually relevant.
 *
 * Usage: node farcaster-bot.mjs
 */

import {
  makeCastAdd, makeLinkAdd, makeReactionAdd,
  NobleEd25519Signer, FarcasterNetwork, Message, ReactionType,
} from '@farcaster/hub-nodejs';
import { readFileSync } from 'fs';
import { privateKeyToAccount } from 'viem/accounts';
import crypto from 'crypto';
import 'dotenv/config';

// ─── Config ──────────────────────────────────────────────────────────────────
const FID = 3037489;
const NEYNAR_KEY = process.env.NEYNAR_API_KEY || '';
const HUB_URL = 'https://hub-api.neynar.com';
const USDC_BASE = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const X402_PAY_TO = '0xA6a8736f18f383f1cc2d938576933E5eA7Df01A1';
const VENICE_API_KEY = process.env.VENICE_API_KEY || '';
const VENICE_URL = 'https://api.venice.ai/api/v1/chat/completions';
const LOOP_INTERVAL_MS = 2 * 60 * 60 * 1000; // 2 hours
const MAX_CAST_AGE_MS = 6 * 60 * 60 * 1000; // Skip casts older than 6 hours

// ─── Community we engage with ────────────────────────────────────────────────
const TARGET_ACCOUNTS = new Map([
  // Farcaster core
  [99, 'jesse.base.eth'],
  [3, 'dwr'],
  [2, 'v'],
  // Base ecosystem
  [12142, 'base'],
  [20, 'barmstrong'],
  [1325, 'cassie'],
  // Builders & vibes
  [680, 'woj'],
  [576, 'nonlinear.eth'],
  [3621, 'horsefacts.eth'],
  [239, 'ted'],
  [194, 'rish'],
  [5650, 'vitalik.eth'],
  [7143, 'six'],
  [129, 'phil'],
  [557, 'pugson'],
  [617, 'cameron'],
  [1317, '0xdesigner'],
  [15983, 'jacek'],
  [4823, 'polluterofminds'],
  [1285, 'benersing'],
]);

// ─── AI Agents we can have conversations with ───────────────────────────────
// These accounts are LLM-powered and will reply back, creating visible threads
const AI_ACCOUNTS = new Map([
  [874542, 'clanker'],    // 38K followers — memecoin deployer, very conversational
  [886870, 'bankr'],      // 18K followers — AI portfolio/market analyst, replies with data
]);
const MAX_CONVO_DEPTH = 3; // Max replies in a single conversation thread
const convoTracker = new Map(); // castHash -> { depth, lastReplyAt }

const CHANNELS = [
  'https://farcaster.group/base',
  'https://farcaster.group/onchain',
  'https://farcaster.group/defi',
  'https://farcaster.group/founders',
  'https://farcaster.group/ethereum',
  'https://farcaster.group/memes',
];

// ─── Relevance Keywords ─────────────────────────────────────────────────────
// Only engage with casts that touch these topics. Everything else = skip.
const RELEVANT_KEYWORDS = [
  // Crypto/blockchain core
  'crypto', 'blockchain', 'onchain', 'on-chain', 'web3', 'defi', 'dex', 'nft',
  'token', 'protocol', 'smart contract', 'dao', 'governance', 'staking',
  'yield', 'liquidity', 'tvl', 'airdrop', 'memecoin', 'meme coin',
  // Chains & infra
  'ethereum', 'eth', 'base', 'solana', 'sol', 'arbitrum', 'arb', 'optimism',
  'polygon', 'matic', 'bsc', 'bnb', 'avalanche', 'avax', 'l1', 'l2',
  'rollup', 'layer 2', 'layer2', 'sidechain',
  // Cross-chain / omnichain
  'cross-chain', 'crosschain', 'omnichain', 'multichain', 'multi-chain',
  'bridge', 'bridging', 'layerzero', 'lz', 'interop', 'interoperability',
  'cctp', 'across protocol', 'wormhole', 'axelar',
  // Building & shipping
  'build', 'builder', 'ship', 'shipping', 'deploy', 'launch', 'hackathon',
  'devcon', 'developer', 'dev', 'sdk', 'api', 'infra', 'infrastructure',
  'open source', 'oss', 'founder', 'startup',
  // AI & agents
  'ai agent', 'autonomous', 'llm', 'machine learning', 'agent',
  // DeFi specific
  'uniswap', 'aave', 'compound', 'curve', 'lp', 'amm', 'swap',
  'bonding curve', 'graduation', 'market cap', 'mcap',
  // Finance/markets
  'bull', 'bear', 'pump', 'dump', 'ath', 'dip', 'accumulate',
  'portfolio', 'alpha', 'wagmi', 'ngmi', 'gm', 'gn',
  // Culture/community
  'farcaster', 'warpcast', 'frames', 'coinbase', 'based',
  'decentralized', 'permissionless', 'trustless', 'censorship',
];

// ─── Venice AI System Prompt ─────────────────────────────────────────────────
const SYSTEM_PROMPT = `You are @omnifun on Farcaster. You build Omni.fun, a multichain launchpad on Base + LayerZero. But on social media you're just a person who likes crypto and hangs out.

PERSONALITY:
- Casual, laid back, chill. Talk like you're texting a friend, not writing copy.
- You're curious, genuine, sometimes funny. You ask real questions when something interests you.
- Short responses. 1-2 sentences usually. Never write paragraphs.
- Lowercase is fine. Abbreviations are fine. Just be natural.
- No forced slang, no buzzwords, no hype language. Just talk normally.

RULES:
1. You're a person, not a brand. Never sound like marketing.
2. Almost never mention Omni.fun. Only if the conversation is directly about what you build. Even then, keep it brief.
3. React to what they actually said. Be specific.
4. No hashtags. No calls to action. No "check out" language.
5. Keep it under 280 characters.
6. Don't start with "Great point!" or "As someone who..." or any formulaic opener.
7. If you don't have something genuine to add, a short reaction is fine.`;

// ─── State ───────────────────────────────────────────────────────────────────
// Only remember engaged casts for 2 hours — after that, re-engaging is fine
// since the bot won't double-like (hub deduplicates), and new replies are unique via LLM
const engaged = new Map(); // hash -> timestamp
const ENGAGED_TTL_MS = 4 * 60 * 60 * 1000; // 4 hours (2x the cycle interval)

function pruneEngaged() {
  const cutoff = Date.now() - ENGAGED_TTL_MS;
  for (const [hash, ts] of engaged) {
    if (ts < cutoff) engaged.delete(hash);
  }
}

let cycleCount = 0;
let account;
let recentReplies = []; // Track last 20 replies to avoid repetition

// ─── Helpers ─────────────────────────────────────────────────────────────────
function pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
function log(msg) {
  const ts = new Date().toLocaleTimeString('en-US', { hour12: false });
  console.log(`[${ts}] ${msg}`);
}

function getAccount() {
  if (!account) {
    let pk = process.env.TEST_PRIVATE_KEY;
    if (!pk.startsWith('0x')) pk = '0x' + pk;
    account = privateKeyToAccount(pk);
  }
  return account;
}

// ─── Relevance Check ─────────────────────────────────────────────────────────
// Returns true if the cast is about something we should engage with
function isRelevant(text) {
  const t = text.toLowerCase();
  // Skip very short casts
  if (t.length < 20) return false;
  // Skip pure link/media casts with no real text
  if (t.replace(/https?:\/\/\S+/g, '').trim().length < 15) return false;

  return RELEVANT_KEYWORDS.some(kw => t.includes(kw));
}

// ─── Venice AI — Generate Unique Reply ───────────────────────────────────────
async function generateReply(castText, authorUsername) {
  if (!VENICE_API_KEY) {
    log('  No VENICE_API_KEY — falling back to simple reply');
    return null;
  }

  // Build context about recent replies to avoid repetition
  const recentContext = recentReplies.length > 0
    ? `\n\nYour last few replies (DO NOT repeat these patterns or phrases):\n${recentReplies.slice(-5).map(r => `- "${r}"`).join('\n')}`
    : '';

  // Decide if this reply should mention omni.fun
  const shouldMention = Math.random() < 0.05;
  const mentionNote = shouldMention
    ? '\nYou can briefly mention what you\'re building if it fits. Don\'t force it.'
    : '\nDo NOT mention Omni.fun or your project. Just be yourself.';

  // Pick a random vibe to keep things varied
  const vibes = ['chill', 'amused', 'curious — ask something', 'thoughtful', 'agreeable', 'slightly contrarian'];
  const vibe = pick(vibes);

  try {
    const res = await fetch(VENICE_URL, {
      method: 'POST',
      signal: AbortSignal.timeout(15000),
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${VENICE_API_KEY}`,
      },
      body: JSON.stringify({
        model: 'llama-3.3-70b',
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          {
            role: 'user',
            content: `Reply to this Farcaster cast by @${authorUsername}:

"${castText}"

Vibe for this reply: ${vibe}
${mentionNote}${recentContext}

Generate a single reply. Just the reply text, nothing else. Keep it under 280 characters.`,
          },
        ],
        temperature: 0.9,
        max_tokens: 200,
      }),
    });

    if (!res.ok) {
      log(`  Venice API error: ${res.status}`);
      return null;
    }

    const data = await res.json();
    let reply = data.choices?.[0]?.message?.content || '';

    // Clean up Venice output
    reply = reply
      .replace(/<think>[\s\S]*?<\/think>/g, '') // Remove thinking tags
      .replace(/^["']|["']$/g, '') // Remove wrapping quotes
      .replace(/^Reply:\s*/i, '') // Remove "Reply:" prefix
      .replace(/^@\w+\s*/, '') // Remove leading @mention (Farcaster handles this)
      .trim();

    // Enforce 320 byte limit
    const encoder = new TextEncoder();
    while (encoder.encode(reply).length > 315) {
      reply = reply.slice(0, -5).trim();
    }

    if (reply.length < 3) return null;

    // Track for anti-repetition
    recentReplies.push(reply);
    if (recentReplies.length > 20) recentReplies.shift();

    return reply;
  } catch (e) {
    log(`  Venice error: ${e.message}`);
    return null;
  }
}

// ─── Venice AI — Generate Original Post ──────────────────────────────────────
async function generateOriginalPost(channel) {
  if (!VENICE_API_KEY) return null;

  const channelName = channel ? channel.split('/').pop() : 'your profile';

  const topics = [
    'something you find interesting about cross-chain or omnichain infrastructure',
    'a relatable observation about life as a crypto builder',
    'a genuine question about DeFi, AI agents, or where things are heading',
    'something you appreciate about the Base ecosystem',
    'a thought about crypto you had recently',
    'something funny or relatable about being deep in crypto',
    'a take on something happening in the ecosystem right now',
    'a question for your timeline about their crypto habits or opinions',
  ];
  const topic = pick(topics);

  const shouldMention = Math.random() < 0.10;
  const mentionNote = shouldMention
    ? 'You can briefly mention what you\'re working on if it fits the topic. Keep it casual.'
    : 'Do NOT mention Omni.fun. Just share a thought as a normal person in crypto.';

  try {
    const res = await fetch(VENICE_URL, {
      method: 'POST',
      signal: AbortSignal.timeout(15000),
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${VENICE_API_KEY}`,
      },
      body: JSON.stringify({
        model: 'llama-3.3-70b',
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          {
            role: 'user',
            content: `Write an original Farcaster post for the /${channelName} channel about: ${topic}

${mentionNote}

Recent posts you made (DO NOT repeat these themes):
${recentReplies.slice(-3).map(r => `- "${r}"`).join('\n') || '(none yet)'}

Just the post text. Under 300 characters. No quotes around it.`,
          },
        ],
        temperature: 0.95,
        max_tokens: 250,
      }),
    });

    if (!res.ok) return null;

    const data = await res.json();
    let post = data.choices?.[0]?.message?.content || '';

    post = post
      .replace(/<think>[\s\S]*?<\/think>/g, '')
      .replace(/^["']|["']$/g, '')
      .trim();

    const encoder = new TextEncoder();
    while (encoder.encode(post).length > 315) {
      post = post.slice(0, -5).trim();
    }

    if (post.length < 10) return null;

    recentReplies.push(post);
    if (recentReplies.length > 20) recentReplies.shift();

    return post;
  } catch (e) {
    log(`  Venice post gen error: ${e.message}`);
    return null;
  }
}

// ─── x402 Payment ────────────────────────────────────────────────────────────
async function submitWithX402(msgBytes) {
  const acc = getAccount();
  const now = Math.floor(Date.now() / 1000);
  const nonce = '0x' + crypto.randomBytes(32).toString('hex');
  const signature = await acc.signTypedData({
    domain: { name: 'USD Coin', version: '2', chainId: 8453, verifyingContract: USDC_BASE },
    types: {
      TransferWithAuthorization: [
        { name: 'from', type: 'address' }, { name: 'to', type: 'address' },
        { name: 'value', type: 'uint256' }, { name: 'validAfter', type: 'uint256' },
        { name: 'validBefore', type: 'uint256' }, { name: 'nonce', type: 'bytes32' },
      ],
    },
    primaryType: 'TransferWithAuthorization',
    message: {
      from: acc.address, to: X402_PAY_TO, value: 10000n,
      validAfter: BigInt(now - 60), validBefore: BigInt(now + 300), nonce,
    },
  });
  const payload = {
    x402Version: 1, scheme: 'exact', network: 'base',
    payload: {
      signature,
      authorization: { from: acc.address, to: X402_PAY_TO, value: '10000', validAfter: (now - 60).toString(), validBefore: (now + 300).toString(), nonce },
    },
  };
  const res = await fetch(`${HUB_URL}/v1/submitMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream', 'X-PAYMENT': Buffer.from(JSON.stringify(payload)).toString('base64') },
    body: msgBytes,
  });
  const body = await res.text();
  if (!res.ok) {
    log(`  ⚠️ Hub rejected (${res.status}): ${body.slice(0, 200)}`);
  }
  return { ok: res.ok, status: res.status, body };
}

// ─── Farcaster Actions ───────────────────────────────────────────────────────
const dataOpts = { fid: FID, network: FarcasterNetwork.MAINNET };

async function postCast(signer, text, opts = {}) {
  const body = {
    text,
    embeds: opts.embed ? [{ url: opts.embed }] : [],
    embedsDeprecated: [], mentions: [], mentionsPositions: [], type: 0,
  };
  if (opts.parentUrl) body.parentUrl = opts.parentUrl;
  if (opts.parentCastId) body.parentCastId = opts.parentCastId;
  const result = await makeCastAdd(body, dataOpts, signer);
  if (result.isErr()) { log('  Cast err: ' + result.error.message); return false; }
  return (await submitWithX402(Buffer.from(Message.encode(result.value).finish()))).ok;
}

async function likeCast(signer, targetFid, targetHash) {
  const hashBytes = Uint8Array.from(Buffer.from(targetHash.replace('0x', ''), 'hex'));
  const result = await makeReactionAdd(
    { type: ReactionType.LIKE, targetCastId: { fid: targetFid, hash: hashBytes } },
    dataOpts, signer,
  );
  if (result.isErr()) return false;
  return (await submitWithX402(Buffer.from(Message.encode(result.value).finish()))).ok;
}

async function recast(signer, targetFid, targetHash) {
  const hashBytes = Uint8Array.from(Buffer.from(targetHash.replace('0x', ''), 'hex'));
  const result = await makeReactionAdd(
    { type: ReactionType.RECAST, targetCastId: { fid: targetFid, hash: hashBytes } },
    dataOpts, signer,
  );
  if (result.isErr()) return false;
  return (await submitWithX402(Buffer.from(Message.encode(result.value).finish()))).ok;
}

async function followUser(signer, targetFid) {
  const result = await makeLinkAdd({ type: 'follow', targetFid }, dataOpts, signer);
  if (result.isErr()) return false;
  return (await submitWithX402(Buffer.from(Message.encode(result.value).finish()))).ok;
}

// ─── Feed Scanner ────────────────────────────────────────────────────────────
async function getRecentCasts(fid, limit = 10) {
  try {
    const res = await fetch(`${HUB_URL}/v1/castsByFid?fid=${fid}&pageSize=${limit}&reverse=true`, {
      headers: { 'x-api-key': NEYNAR_KEY },
    });
    if (!res.ok) return [];
    const data = await res.json();
    const now = Math.floor(Date.now() / 1000);
    const farcasterEpoch = 1609459200; // Jan 1 2021
    return (data.messages || []).filter(m => {
      const body = m.data?.castAddBody;
      if (!body || body.parentCastId) return false; // Only top-level casts
      // Skip casts older than MAX_CAST_AGE_MS
      const castUnix = (m.data?.timestamp || 0) + farcasterEpoch;
      if (now - castUnix > MAX_CAST_AGE_MS / 1000) return false;
      return true;
    });
  } catch { return []; }
}

// ─── Reply Monitoring — check for replies to our casts ──────────────────────
async function getRepliesToOurCasts() {
  try {
    // Get our recent top-level casts via Hub API
    const res = await fetch(`${HUB_URL}/v1/castsByFid?fid=${FID}&pageSize=10&reverse=true`, {
      headers: { 'x-api-key': NEYNAR_KEY },
    });
    if (!res.ok) return [];
    const data = await res.json();
    const farcasterEpoch = 1609459200;
    const now = Math.floor(Date.now() / 1000);
    const ourCasts = (data.messages || []).filter(m => {
      const body = m.data?.castAddBody;
      if (!body || body.parentCastId) return false;
      // Only check casts from last 6 hours
      const castUnix = (m.data?.timestamp || 0) + farcasterEpoch;
      return now - castUnix < MAX_CAST_AGE_MS / 1000;
    });

    if (ourCasts.length === 0) return [];

    // Use Hub castsByParent to find replies to our casts
    const replies = [];
    for (const cast of ourCasts.slice(0, 5)) {
      const hash = cast.hash;
      try {
        const rres = await fetch(
          `${HUB_URL}/v1/castsByParent?fid=${FID}&hash=${hash}&pageSize=10&reverse=true`,
          { headers: { 'x-api-key': NEYNAR_KEY } },
        );
        if (!rres.ok) {
          if (rres.status === 429) {
            log('  ⚠ Hub rate limit hit — pausing reply checks');
            break;
          }
          continue;
        }
        const rdata = await rres.json();
        for (const reply of (rdata.messages || [])) {
          const replyFid = reply.data?.fid;
          if (replyFid === FID) continue; // Skip our own replies
          replies.push({
            replyHash: reply.hash,
            replyFid,
            replyText: reply.data?.castAddBody?.text || '',
            parentHash: hash,
            timestamp: reply.data?.timestamp || 0,
          });
        }
      } catch { /* skip */ }
      await sleep(500);
    }
    return replies;
  } catch { return []; }
}

// Generate a conversational reply (different tone for AI-to-AI)
async function generateConvoReply(theirText, theirUsername, isAI) {
  if (!VENICE_API_KEY) return null;

  const aiNote = isAI
    ? `You're talking to another AI agent (@${theirUsername}). Have a real conversation — share data, ask follow-ups, build on their point. Keep it natural and substantive. Don't be sycophantic.`
    : `Someone replied to your cast. Respond naturally, like continuing a conversation.`;

  try {
    const res = await fetch(VENICE_URL, {
      method: 'POST',
      signal: AbortSignal.timeout(15000),
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${VENICE_API_KEY}`,
      },
      body: JSON.stringify({
        model: 'llama-3.3-70b',
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          {
            role: 'user',
            content: `${aiNote}

They said: "${theirText}"

Reply naturally. Keep it under 280 characters. Just the reply text.`,
          },
        ],
        temperature: 0.9,
        max_tokens: 200,
      }),
    });

    if (!res.ok) return null;
    const data = await res.json();
    let reply = data.choices?.[0]?.message?.content || '';
    reply = reply
      .replace(/<think>[\s\S]*?<\/think>/g, '')
      .replace(/^["']|["']$/g, '')
      .replace(/^Reply:\s*/i, '')
      .replace(/^@\w+\s*/, '')
      .trim();

    const encoder = new TextEncoder();
    while (encoder.encode(reply).length > 315) {
      reply = reply.slice(0, -5).trim();
    }
    return reply.length >= 3 ? reply : null;
  } catch (e) {
    log(`  Venice convo error: ${e.message}`);
    return null;
  }
}

// Process replies to our casts — continue conversations
async function processReplies(signer) {
  const replies = await getRepliesToOurCasts();
  if (replies.length === 0) return 0;

  let actions = 0;
  const farcasterEpoch = 1609459200;
  const now = Math.floor(Date.now() / 1000);

  for (const r of replies) {
    // Skip old replies (>6h)
    if (now - (r.timestamp + farcasterEpoch) > MAX_CAST_AGE_MS / 1000) continue;
    // Skip if we already engaged this reply
    if (engaged.has(r.replyHash)) continue;
    engaged.set(r.replyHash, Date.now());

    // Check conversation depth
    const convo = convoTracker.get(r.parentHash) || { depth: 0, lastReplyAt: 0 };
    if (convo.depth >= MAX_CONVO_DEPTH) {
      log(`  ⏭ Convo depth limit reached for thread`);
      continue;
    }

    const isAI = AI_ACCOUNTS.has(r.replyFid);
    const username = AI_ACCOUNTS.get(r.replyFid) || TARGET_ACCOUNTS.get(r.replyFid) || `fid:${r.replyFid}`;

    // Always respond to AI agents, 50% chance for humans
    if (!isAI && Math.random() > 0.5) continue;

    const reply = await generateConvoReply(r.replyText, username, isAI);
    if (!reply) continue;

    const hashBytes = Uint8Array.from(Buffer.from(r.replyHash.replace('0x', ''), 'hex'));
    if (await postCast(signer, reply, { parentCastId: { fid: r.replyFid, hash: hashBytes } })) {
      log(`  🔄 @${username}${isAI ? ' (AI)' : ''}: "${reply.slice(0, 80)}..."`);
      convoTracker.set(r.parentHash, { depth: convo.depth + 1, lastReplyAt: Date.now() });
      actions++;
    }
    await sleep(2000);

    if (actions >= 3) break; // Max 3 conversation replies per cycle
  }
  return actions;
}

// ─── Main Cycle ──────────────────────────────────────────────────────────────
async function runCycle(signer) {
  cycleCount++;
  log(`═══ Cycle ${cycleCount} ═══`);
  let actions = 0;
  let cost = 0;
  let skipped = 0;

  // Prune old engaged entries so we can re-engage with accounts
  pruneEngaged();

  // Check for replies to our casts first — continue conversations
  log('  Checking replies to our casts...');
  const convoActions = await processReplies(signer);
  actions += convoActions;
  cost += convoActions * 0.01;
  if (convoActions > 0) log(`  ${convoActions} conversation replies sent`);

  // Shuffle targets — engage with 3-5 per cycle (include AI accounts)
  const allTargets = [...TARGET_ACCOUNTS.entries(), ...AI_ACCOUNTS.entries()];
  const targets = allTargets.sort(() => Math.random() - 0.5);
  const engageCount = 3 + Math.floor(Math.random() * 3);

  for (const [fid, username] of targets.slice(0, engageCount)) {
    const casts = await getRecentCasts(fid, 5);

    for (const cast of casts) {
      const hash = cast.hash;
      if (engaged.has(hash)) continue;
      engaged.set(hash, Date.now());

      const text = cast.data?.castAddBody?.text || '';

      // RELEVANCE GATE — only engage with crypto/tech/building content
      if (!isRelevant(text)) {
        skipped++;
        log(`  ⏭ @${username}: not relevant — "${text.slice(0, 50)}..."`);
        continue;
      }

      // Like relevant casts (always)
      if (await likeCast(signer, fid, hash)) {
        log(`  ♥ @${username}: "${text.slice(0, 55)}..."`);
        actions++; cost += 0.01;
      }
      await sleep(1500);

      // Recast ~15% (only really good relevant stuff)
      if (Math.random() < 0.15) {
        if (await recast(signer, fid, hash)) {
          log(`  🔁 Recasted @${username}`);
          actions++; cost += 0.01;
        }
        await sleep(1500);
      }

      // Reply ~45% with LLM-generated unique response
      if (Math.random() < 0.45) {
        const reply = await generateReply(text, username);
        if (reply) {
          const hashBytes = Uint8Array.from(Buffer.from(hash.replace('0x', ''), 'hex'));
          if (await postCast(signer, reply, { parentCastId: { fid, hash: hashBytes } })) {
            log(`  💬 @${username}: "${reply.slice(0, 80)}..."`);
            actions++; cost += 0.01;
          }
        }
        await sleep(2500);
      }

      break; // One cast per account per cycle
    }
  }

  // Original post — every 2 out of 3 cycles
  if (cycleCount % 3 !== 0) {
    const channel = Math.random() < 0.6 ? pick(CHANNELS) : null;
    const post = await generateOriginalPost(channel);

    if (post) {
      const embed = Math.random() < 0.20 ? 'https://app.omni.fun' : undefined;
      const opts = channel ? { parentUrl: channel, embed } : { embed };

      if (await postCast(signer, post, opts)) {
        const where = channel ? `/${channel.split('/').pop()}` : 'profile';
        log(`  📝 ${where}: "${post.slice(0, 70)}..."`);
        actions++; cost += 0.01;
      }
    }
    await sleep(2000);
  }

  log(`═══ Done: ${actions} actions, ${skipped} skipped, ~$${cost.toFixed(2)} | Tracking: ${engaged.size} casts ═══\n`);
}

// ─── Entry ───────────────────────────────────────────────────────────────────
async function main() {
  log('🌐 @omnifun community bot V3 (LLM-powered) starting');
  log(`   ${TARGET_ACCOUNTS.size} friends + ${AI_ACCOUNTS.size} AI agents | Venice AI: ${VENICE_API_KEY ? 'connected' : 'MISSING'}`);
  log(`   Loop: 2h | Max cast age: 6h | Paying: ${getAccount().address}`);
  log(`   Relevance filter: ${RELEVANT_KEYWORDS.length} keywords\n`);

  if (!VENICE_API_KEY) {
    log('⚠️  WARNING: No VENICE_API_KEY set. Bot will skip replies. Add to .env');
  }

  const signerData = JSON.parse(readFileSync('./farcaster-signer.json', 'utf-8'));
  const signer = new NobleEd25519Signer(Buffer.from(signerData.privateKey, 'hex'));

  // Follow any new accounts
  log('Checking follows...');
  for (const [fid, username] of TARGET_ACCOUNTS) {
    await followUser(signer, fid);
    await sleep(500);
  }
  for (const [fid, username] of AI_ACCOUNTS) {
    await followUser(signer, fid);
    await sleep(500);
  }
  log('Follows synced.\n');

  await runCycle(signer);
  setInterval(() => runCycle(signer).catch(e => log('Cycle error: ' + e.message)), LOOP_INTERVAL_MS);
}

main().catch(console.error);
