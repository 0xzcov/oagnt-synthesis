import { fetchBaseMessages24h, fetchTotalMessages24h } from '../data/layerzero.js';
import { fetchScorecard, parseWormholeVolume } from '../data/wormhole.js';
import { fetchTopBridges, computeProtocolRouting } from '../data/defillama.js';
import { fetchOmnifunFeed } from '../data/omnifun.js';
import { saveSnapshot, loadPreviousSnapshot, loadSnapshotHoursAgo, trackOApp } from '../analysis/snapshots.js';
import { detectSignals } from '../analysis/signals.js';
import { generateTweet, generateSignalThread, generateContrarian } from '../voice/venice.js';
import { postTweet, postThread } from '../twitter/post.js';
import { alertTelegram } from '../monitoring.js';
import type { ChainSnapshot, TweetableSignal } from '../data/types.js';
import { getLastTweetCategory, getTodayTweetCount, getLastOriginalTweetTime, isCategoryOnCooldown, isTweetTooSimilar } from '../voice/history.js';
import { shouldPostNow, getPreferredCategory, getTweetBudgetRemaining, getToneGuidance } from './calendar.js';
import { isPostingPaused, markVeniceDown, markVeniceUp, isVeniceDown, getEvergreenTweet } from './crisis.js';

export async function runPulse() {
  console.log(`[pulse] ${new Date().toISOString()} — Starting data pull...`);

  try {
    // Check crisis pause
    if (isPostingPaused()) {
      console.log('[pulse] Posting paused — skipping tweet generation');
      return;
    }

    // Check calendar: quiet hours
    if (!shouldPostNow()) {
      console.log('[pulse] Outside posting window for today — skipping');
      return;
    }

    // Check tweet budget
    const budgetLeft = getTweetBudgetRemaining(getTodayTweetCount());
    if (budgetLeft <= 0) {
      console.log('[pulse] Daily tweet budget exhausted');
      return;
    }

    const snapshot = await pullAllData();
    const previous = loadPreviousSnapshot();
    saveSnapshot(snapshot);

    // Try detecting signals against last snapshot first
    let signals = detectSignals(snapshot, previous);

    // If no signals, compare against 6h-ago snapshot for accumulated deltas
    if (signals.length === 0) {
      const older = loadSnapshotHoursAgo(6);
      if (older) {
        signals = detectSignals(snapshot, older);
        if (signals.length > 0) {
          console.log(`[pulse] No short-term signals, but ${signals.length} signals vs 6h ago`);
        }
      }
    }

    // If still no signals, generate a status observation if it's been 4+ hours since last tweet
    if (signals.length === 0) {
      const lastTime = getLastOriginalTweetTime();
      const hoursSinceLastTweet = lastTime ? (Date.now() - lastTime.getTime()) / 3600_000 : 999;

      if (hoursSinceLastTweet >= 4) {
        console.log(`[pulse] No signals but ${hoursSinceLastTweet.toFixed(1)}h since last tweet — generating status observation`);
        signals = [{
          category: 'routing' as const,
          priority: 4,
          dataContext: buildStatusContext(snapshot),
          reason: 'Periodic status observation (no signals)',
        }];
      } else {
        console.log('[pulse] Nothing interesting. Staying silent.');
        return;
      }
    }

    console.log(`[pulse] ${signals.length} signals detected`);

    // Pick signal using calendar preferences
    const signal = selectBestSignal(signals);
    if (!signal) {
      console.log('[pulse] No untweeted signal available');
      return;
    }

    console.log(`[pulse] Selected signal: [${signal.category}] ${signal.reason} (priority ${signal.priority})`);

    // Thread escalation: high-priority signals get a 3-tweet thread
    const shouldThread = shouldEscalateToThread(signal);

    try {
      if (shouldThread) {
        console.log(`[pulse] Signal priority ${signal.priority} — escalating to thread`);
        const threadTweets = await generateSignalThread(signal.category, signal.dataContext, signal.baseLens);
        if (threadTweets.length >= 2) {
          const ids = await postThread(threadTweets, signal.category);
          if (ids.length > 0) {
            console.log(`[pulse] Thread posted (${ids.length} tweets): ${ids[0]}`);
          }
          if (isVeniceDown()) markVeniceUp();
          return;
        }
        // Fall through to single tweet if thread generation failed
        console.log('[pulse] Thread generation returned < 2 tweets, falling back to single');
      }

      const toneHint = getToneGuidance();
      const tweet = await generateTweet(signal.category, signal.dataContext, signal.baseLens);
      if (isVeniceDown()) markVeniceUp();

      // Check if generated tweet is too similar to recent posts
      if (isTweetTooSimilar(tweet)) {
        console.log(`[pulse] Generated tweet too similar to recent post, skipping: ${tweet.slice(0, 80)}...`);
        return;
      }

      console.log(`[pulse] Generated tweet (${tweet.length} chars): ${tweet.slice(0, 80)}...`);
      const id = await postTweet(tweet, signal.category);
      if (id) {
        console.log(`[pulse] Posted: ${id}`);
      }
    } catch (veniceErr: any) {
      console.error('[pulse] Venice generation failed:', veniceErr.message);
      markVeniceDown();

      const evergreen = getEvergreenTweet();
      if (evergreen) {
        console.log('[pulse] Using evergreen fallback tweet');
        const id = await postTweet(evergreen, signal.category);
        if (id) console.log(`[pulse] Posted evergreen: ${id}`);
      } else {
        console.log('[pulse] No evergreen tweets available — skipping');
      }
    }
  } catch (err: any) {
    console.error('[pulse] Error:', err.message);
    await alertTelegram(`Pulse error: ${err.message}`);
  }
}

export async function pullAllData(): Promise<ChainSnapshot> {
  const [lzData, wormholeCard, bridges, omnifunData] = await Promise.all([
    fetchBaseMessages24h().catch(err => {
      console.error('[data] LZ Scan error:', err.message);
      return { baseAsSource: 0, baseAsDest: 0, baseAsSourceCapped: false, baseAsDestCapped: false, oAppBreakdown: {}, newOApps: [] as string[], sampleMessages: [] };
    }),
    fetchScorecard().catch(err => {
      console.error('[data] Wormhole error:', err.message);
      return null;
    }),
    fetchTopBridges().catch(err => {
      console.error('[data] DeFi Llama error:', err.message);
      return [];
    }),
    fetchOmnifunFeed().catch(err => {
      console.error('[data] omni.fun error:', err.message);
      return { newLaunches24h: 0, graduations24h: 0, crossChainTrades24h: 0, totalVolume24h: 0, activeTokens: 0, totalTokens: 0 };
    }),
  ]);

  const wormhole = wormholeCard ? parseWormholeVolume(wormholeCard) : null;
  const routing = computeProtocolRouting(bridges);

  // Track new OApps
  const newOApps: string[] = [];
  for (const appId of Object.keys(lzData.oAppBreakdown)) {
    if (appId !== 'unknown' && trackOApp(appId)) {
      newOApps.push(appId);
    }
  }

  // Build top OApps list
  const topOApps = Object.entries(lzData.oAppBreakdown)
    .sort(([, a], [, b]) => b - a)
    .slice(0, 10)
    .map(([name, messages]) => ({ name, messages }));

  // Estimate total LZ messages from sample + wormhole
  const totalLZMessages = wormhole?.messages24h || (lzData.baseAsSource + lzData.baseAsDest) * 3;

  // Build protocol data
  const protocols: Record<string, { volume24h: number; messageCount24h: number; percentOfTotal: number }> = {};
  for (const [name, data] of Object.entries(routing.protocolRouted)) {
    protocols[name] = {
      volume24h: data.volume,
      messageCount24h: 0,
      percentOfTotal: data.percent,
    };
  }

  // Previous snapshot for Base streak tracking
  const prev = loadPreviousSnapshot();
  const baseNetFlow = 0; // Would need per-chain bridge data (DeFi Llama per-chain endpoint when not rate-limited)
  const consecutiveInflowDays = prev?.base?.consecutiveInflowDays || 0;

  const snapshot: ChainSnapshot = {
    timestamp: Date.now(),
    chains: {}, // Populated when DeFi Llama per-chain data is available
    protocols,
    layerzero: {
      totalMessages24h: totalLZMessages,
      messagesByOApp: lzData.oAppBreakdown,
      topOApps,
      newOApps,
      baseAsSource: lzData.baseAsSource,
      baseAsDest: lzData.baseAsDest,
      baseAsSourceCapped: lzData.baseAsSourceCapped,
      baseAsDestCapped: lzData.baseAsDestCapped,
      sampleMessages: lzData.sampleMessages,
    },
    totals: {
      crossChainVolume24h: routing.totalVolume || wormhole?.volume24h || 0,
      protocolRoutedPercent: routing.protocolRoutedPercent,
      manualBridgePercent: routing.manualBridgePercent,
    },
    omnifun: omnifunData,
    base: {
      netFlow24h: baseNetFlow,
      consecutiveInflowDays: baseNetFlow > 0 ? consecutiveInflowDays + 1 : 0,
      oftDeploymentsThisMonth: omnifunData.totalTokens, // Each token = OFT deployment
      oftDeploymentsChoseBase: omnifunData.totalTokens, // All omni.fun tokens start on Base
      tradingVolumeOnBase: omnifunData.totalVolume24h,
      tradingVolumeTotal: omnifunData.totalVolume24h,
      baseVolumePercent: 100, // omni.fun volume is Base-native
    },
  };

  return snapshot;
}

// Thread escalation: signals with priority >= 8 get a 3-tweet thread
function shouldEscalateToThread(signal: TweetableSignal): boolean {
  // Only escalate high-priority signals
  if (signal.priority < 8) return false;
  // Don't thread omnifun signals (too niche for threads)
  if (signal.category === 'omnifun') return false;
  return true;
}

// Contrarian takes: build contrarian narratives from the data
const CONSENSUS_NARRATIVES = [
  { narrative: 'cross-chain volume is surging — adoption is exploding', check: (s: ChainSnapshot) => s.totals.crossChainVolume24h > 0 },
  { narrative: 'Base is winning the L2 war', check: (s: ChainSnapshot) => (s.layerzero.baseAsSource + s.layerzero.baseAsDest) > 0 },
  { narrative: 'LayerZero dominates cross-chain messaging', check: (s: ChainSnapshot) => s.layerzero.totalMessages24h > 0 },
  { narrative: 'protocol-routed volume proves bridges are dead', check: (s: ChainSnapshot) => s.totals.protocolRoutedPercent > 50 },
  { narrative: 'DeFi is moving to L2s and leaving Ethereum behind', check: (s: ChainSnapshot) => Object.keys(s.chains).length > 0 },
];

export async function runContrarian() {
  console.log(`[contrarian] ${new Date().toISOString()} — Checking for contrarian opportunity...`);

  try {
    if (isPostingPaused()) return;
    if (!shouldPostNow()) return;

    const budgetLeft = getTweetBudgetRemaining(getTodayTweetCount());
    if (budgetLeft <= 1) return; // Save budget for regular signals

    const snapshot = await pullAllData();
    const previous = loadPreviousSnapshot();
    if (!previous) return;

    // Pick a random consensus narrative that's relevant
    const applicable = CONSENSUS_NARRATIVES.filter(n => n.check(snapshot));
    if (applicable.length === 0) return;
    const picked = applicable[Math.floor(Math.random() * applicable.length)];

    // Build data context for the contrarian prompt
    const protocols = Object.entries(snapshot.protocols)
      .sort(([, a], [, b]) => b.volume24h - a.volume24h)
      .map(([name, data]) => `${name}: ${data.percentOfTotal.toFixed(1)}% ($${(data.volume24h / 1e6).toFixed(1)}M)`)
      .join(', ');

    const topOApps = snapshot.layerzero.topOApps.slice(0, 5)
      .map(a => `${a.name}: ${a.messages} msgs`).join(', ');

    const dataCtx = [
      `Cross-chain volume: $${(snapshot.totals.crossChainVolume24h / 1e6).toFixed(1)}M`,
      `Protocol-routed: ${snapshot.totals.protocolRoutedPercent.toFixed(1)}%, manual: ${snapshot.totals.manualBridgePercent.toFixed(1)}%`,
      `Protocols: ${protocols}`,
      `LZ messages: ${snapshot.layerzero.totalMessages24h}. Top OApps: ${topOApps}`,
      `Base as LZ source: ${snapshot.layerzero.baseAsSource}, dest: ${snapshot.layerzero.baseAsDest}`,
      previous ? `Previous vol: $${(previous.totals.crossChainVolume24h / 1e6).toFixed(1)}M, protocol-routed: ${previous.totals.protocolRoutedPercent.toFixed(1)}%` : '',
    ].filter(Boolean).join('. ');

    const tweet = await generateContrarian(picked.narrative, dataCtx);

    if (tweet.toUpperCase().includes('SKIP') && tweet.length < 20) {
      console.log('[contrarian] Venice SKIP — data supports consensus');
      return;
    }

    if (tweet.length < 80) {
      console.log('[contrarian] Generated tweet too short, skipping');
      return;
    }

    console.log(`[contrarian] Generated (${tweet.length} chars): ${tweet.slice(0, 80)}...`);
    const id = await postTweet(tweet, 'contrarian');
    if (id) {
      console.log(`[contrarian] Posted: ${id}`);
    }
  } catch (err: any) {
    console.error('[contrarian] Error:', err.message);
  }
}

function buildStatusContext(snapshot: ChainSnapshot): string {
  const topApps = snapshot.layerzero.topOApps.slice(0, 5)
    .map(a => `${a.name}: ${a.messages}`)
    .join(', ');

  const protocols = Object.entries(snapshot.protocols)
    .sort(([, a], [, b]) => b.volume24h - a.volume24h)
    .map(([name, data]) => `${name}: ${data.percentOfTotal.toFixed(1)}%`)
    .join(', ');

  let ctx = `Current state of cross-chain activity. Volume: $${(snapshot.totals.crossChainVolume24h / 1e6).toFixed(1)}M. Protocol-routed: ${snapshot.totals.protocolRoutedPercent.toFixed(0)}%. Breakdown: ${protocols}. LayerZero messages: ${snapshot.layerzero.totalMessages24h.toLocaleString()}. Top OApps: ${topApps}. omni.fun: ${snapshot.omnifun.activeTokens} active tokens.`;

  // Enrich with message pathway data if available
  const msgs = snapshot.layerzero.sampleMessages || [];
  if (msgs.length >= 10) {
    const chainPairs = new Map<string, number>();
    for (const m of msgs) {
      const src = m.pathway.sender.chain || `EID-${m.pathway.srcEid}`;
      const dst = m.pathway.receiver.chain || `EID-${m.pathway.dstEid}`;
      const key = `${src} -> ${dst}`;
      chainPairs.set(key, (chainPairs.get(key) || 0) + 1);
    }
    const topRoutes = [...chainPairs.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([route, count]) => `${route} (${count})`)
      .join(', ');
    ctx += ` Busiest message corridors: ${topRoutes}.`;
  }

  return ctx;
}

function selectBestSignal(signals: TweetableSignal[]): TweetableSignal | null {
  // Filter out categories that are on cooldown (4h minimum between same category)
  const fresh = signals.filter(s => !isCategoryOnCooldown(s.category));
  if (fresh.length === 0) {
    console.log('[pulse] All signal categories on cooldown');
    return null;
  }

  const lastCategory = getLastTweetCategory();

  // Strongly prefer a different category than last tweet
  const differentCategory = fresh.filter(s => s.category !== lastCategory);
  if (differentCategory.length > 0) {
    // Among different categories, pick highest priority
    return differentCategory[0];
  }

  // Fall back to highest priority regardless
  return fresh[0] || null;
}
