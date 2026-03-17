import type { ChainSnapshot, TweetableSignal, LZMessage } from '../data/types.js';

function fmt(n: number): string {
  if (n >= 1_000_000_000) return `$${(n / 1_000_000_000).toFixed(1)}B`;
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `$${(n / 1_000).toFixed(1)}K`;
  return `$${n.toFixed(0)}`;
}

export function detectSignals(current: ChainSnapshot, previous: ChainSnapshot | null): TweetableSignal[] {
  const signals: TweetableSignal[] = [];

  if (!previous) {
    signals.push({
      category: 'routing',
      priority: 5,
      dataContext: buildRoutingContext(current),
      reason: 'First snapshot — baseline routing breakdown',
    });
    return signals;
  }

  // === DELTA-BASED SIGNALS (comparing snapshots) ===

  // 1. Net flow changes per chain (lowered from $5M to $500K)
  for (const chain of Object.keys(current.chains)) {
    const curr = current.chains[chain];
    const prev = previous.chains[chain];
    if (!prev) continue;

    const flowChange = Math.abs(curr.netFlow24h - prev.netFlow24h);
    if (flowChange > 500_000) {
      const baseLens = chain.toLowerCase() === 'base'
        ? `Base net flow: ${fmt(curr.netFlow24h)}. ${curr.netFlow24h > 0 ? 'Inflows continue.' : 'Outflows detected.'}`
        : curr.topInboundChain?.toLowerCase() === 'base' || curr.topOutboundChain?.toLowerCase() === 'base'
          ? `Base is the ${curr.topInboundChain?.toLowerCase() === 'base' ? 'top source' : 'top destination'} for ${chain} flows.`
          : undefined;

      signals.push({
        category: 'flow',
        priority: Math.min(10, 5 + Math.floor(flowChange / 1_000_000)),
        dataContext: `${chain}: net flow shifted from ${fmt(prev.netFlow24h)} to ${fmt(curr.netFlow24h)} in 24h. Volume in: ${fmt(curr.volumeIn24h)}, out: ${fmt(curr.volumeOut24h)}. Top inbound: ${curr.topInboundChain}. Top outbound: ${curr.topOutboundChain}.`,
        reason: `${chain} net flow changed by ${fmt(flowChange)}`,
        baseLens,
      });
    }
  }

  // 2. Base-specific gravity metrics
  if (current.base && previous.base) {
    if (current.base.consecutiveInflowDays >= 3 && current.base.consecutiveInflowDays > previous.base.consecutiveInflowDays) {
      signals.push({
        category: 'flow',
        priority: 7,
        dataContext: `Base: net inflows for ${current.base.consecutiveInflowDays} consecutive days. Net flow today: ${fmt(current.base.netFlow24h)}. ${current.base.baseVolumePercent.toFixed(0)}% of omni.fun trading volume happens on Base.`,
        reason: `Base inflow streak: ${current.base.consecutiveInflowDays} days`,
        baseLens: `Net inflows to Base for the ${current.base.consecutiveInflowDays}th consecutive day.`,
      });
    }

    // OFT deployment home chain preference
    if (current.base.oftDeploymentsThisMonth > 5 && current.base.oftDeploymentsChoseBase > 0 &&
        current.base.oftDeploymentsThisMonth > previous.base.oftDeploymentsThisMonth) {
      const pct = (current.base.oftDeploymentsChoseBase / current.base.oftDeploymentsThisMonth * 100).toFixed(0);
      if (parseInt(pct) >= 40) {
        signals.push({
          category: 'deployment',
          priority: 6,
          dataContext: `${current.base.oftDeploymentsThisMonth} new OFT deployments this month. ${pct}% chose Base as home chain.`,
          reason: `${pct}% of new OFTs chose Base as home`,
          baseLens: `Tracked ${current.base.oftDeploymentsThisMonth} new OFT deployments this month. ${pct}% chose Base as their home chain.`,
        });
      }
    }
  }

  // 3. Protocol routing ratio shift (lowered from 2% to 0.3%)
  const routingShift = Math.abs(current.totals.protocolRoutedPercent - previous.totals.protocolRoutedPercent);
  if (routingShift > 0.3) {
    signals.push({
      category: 'routing',
      priority: 5 + Math.min(5, Math.floor(routingShift * 3)),
      dataContext: buildRoutingContext(current, previous),
      reason: `Protocol routing ratio shifted ${routingShift.toFixed(1)}%`,
    });
  }

  // 4. LZ message changes (lowered from 15% to 1.5%)
  if (current.layerzero.totalMessages24h > 0 && previous.layerzero.totalMessages24h > 0) {
    const msgChange = current.layerzero.totalMessages24h / previous.layerzero.totalMessages24h;
    if (msgChange > 1.015 || msgChange < 0.985) {
      const changeStr = msgChange > 1
        ? `+${((msgChange - 1) * 100).toFixed(1)}%`
        : `${((msgChange - 1) * 100).toFixed(1)}%`;

      const topApps = current.layerzero.topOApps.slice(0, 5)
        .map(a => `${a.name}: ${a.messages}`)
        .join(', ');

      const baseCapped = current.layerzero.baseAsSourceCapped || current.layerzero.baseAsDestCapped;
      const baseTotal = current.layerzero.baseAsSource + current.layerzero.baseAsDest;
      const baseContext = baseCapped
        ? ''
        : ` Base as origin: ${current.layerzero.baseAsSource}, as destination: ${current.layerzero.baseAsDest}.`;

      signals.push({
        category: 'message',
        priority: 5 + Math.min(5, Math.floor(Math.abs(msgChange - 1) * 50)),
        dataContext: `LayerZero messages: ${current.layerzero.totalMessages24h.toLocaleString()} today (${changeStr} vs previous).${baseContext} Top OApps: ${topApps}.`,
        reason: `LZ messages ${changeStr}`,
        baseLens: !baseCapped && baseTotal > 50
          ? `Base appeared in ${baseTotal} LayerZero messages today — ${current.layerzero.baseAsSource} as origin, ${current.layerzero.baseAsDest} as destination.`
          : undefined,
      });
    }
  }

  // 5. New OApp detection
  const hasDeploymentSignal = signals.some(s => s.category === 'deployment');
  if (current.layerzero.newOApps.length > 0 && !hasDeploymentSignal) {
    signals.push({
      category: 'deployment',
      priority: 6,
      dataContext: `${current.layerzero.newOApps.length} new OApp(s) detected on LayerZero: ${current.layerzero.newOApps.join(', ')}. The omnichain use cases keep diversifying.`,
      reason: `${current.layerzero.newOApps.length} new OApps detected`,
    });
  } else if (current.layerzero.newOApps.length > 0 && hasDeploymentSignal) {
    const deploySignal = signals.find(s => s.category === 'deployment')!;
    deploySignal.dataContext += ` New OApp(s): ${current.layerzero.newOApps.join(', ')}.`;
  }

  // 6. omni.fun graduation event
  if (current.omnifun.graduations24h > (previous.omnifun?.graduations24h || 0)) {
    signals.push({
      category: 'omnifun',
      priority: 6,
      dataContext: `Token graduated on omni.fun. ${current.omnifun.graduations24h} graduation(s) today. ${current.omnifun.activeTokens} active tokens, ${current.omnifun.totalTokens} total launched. Platform volume: ${fmt(current.omnifun.totalVolume24h)}.`,
      reason: 'omni.fun graduation event',
    });
  }

  // 7. Total cross-chain volume change (lowered from 20% to 3%)
  const hasRoutingSignal = signals.some(s => s.category === 'routing');
  const volRatio = previous.totals.crossChainVolume24h > 0
    ? current.totals.crossChainVolume24h / previous.totals.crossChainVolume24h
    : 0;
  if (!hasRoutingSignal && volRatio > 1.03) {
    const pctUp = ((volRatio - 1) * 100).toFixed(1);
    signals.push({
      category: 'flow',
      priority: 5 + Math.min(5, Math.floor((volRatio - 1) * 30)),
      dataContext: `Total cross-chain volume today: ${fmt(current.totals.crossChainVolume24h)} (+${pctUp}% vs ${fmt(previous.totals.crossChainVolume24h)}). Protocol-routed: ${current.totals.protocolRoutedPercent.toFixed(0)}%.`,
      reason: `Cross-chain volume up ${pctUp}%`,
    });
  }

  // === OBSERVATION-BASED SIGNALS (current state, no delta needed) ===

  // 8. Protocol leaderboard — who's on top right now
  const sortedProtocols = Object.entries(current.protocols)
    .sort(([, a], [, b]) => b.volume24h - a.volume24h);
  if (sortedProtocols.length >= 2) {
    const [leader, leaderData] = sortedProtocols[0];
    const [runner, runnerData] = sortedProtocols[1];

    // Check if leadership changed vs previous
    const prevSorted = Object.entries(previous.protocols)
      .sort(([, a], [, b]) => b.volume24h - a.volume24h);
    const prevLeader = prevSorted[0]?.[0];

    if (prevLeader && prevLeader !== leader) {
      // Leadership flip
      signals.push({
        category: 'routing',
        priority: 8,
        dataContext: `Protocol leaderboard flip: ${leader} overtook ${prevLeader} for top volume. ${leader}: ${leaderData.percentOfTotal.toFixed(1)}% (${fmt(leaderData.volume24h)}). ${prevLeader} dropped to ${previous.protocols[prevLeader]?.percentOfTotal.toFixed(1)}% → now ${current.protocols[prevLeader]?.percentOfTotal.toFixed(1) || '?'}%. Runner-up: ${runner} at ${runnerData.percentOfTotal.toFixed(1)}%.`,
        reason: `${leader} overtook ${prevLeader} in volume`,
      });
    } else {
      // No flip, but still report the gap if it's tightening or widening
      const gap = leaderData.percentOfTotal - runnerData.percentOfTotal;
      const prevGap = prevSorted.length >= 2
        ? (prevSorted[0][1].percentOfTotal - prevSorted[1][1].percentOfTotal)
        : gap;
      const gapChange = Math.abs(gap - prevGap);

      if (gapChange > 0.3) {
        const direction = gap < prevGap ? 'tightening' : 'widening';
        signals.push({
          category: 'routing',
          priority: 5,
          dataContext: `Protocol race ${direction}. ${leader}: ${leaderData.percentOfTotal.toFixed(1)}%. ${runner}: ${runnerData.percentOfTotal.toFixed(1)}%. Gap ${direction === 'tightening' ? 'narrowed' : 'widened'} by ${gapChange.toFixed(1)}pp. Full breakdown: ${sortedProtocols.map(([n, d]) => `${n}: ${d.percentOfTotal.toFixed(1)}%`).join(', ')}.`,
          reason: `Protocol gap ${direction} by ${gapChange.toFixed(1)}pp`,
        });
      }
    }
  }

  // 9. OApp ranking changes — individual apps surging or dropping
  if (current.layerzero.topOApps.length >= 3 && previous.layerzero.topOApps.length >= 3) {
    const prevByName = new Map(previous.layerzero.topOApps.map(a => [a.name, a.messages]));

    for (const app of current.layerzero.topOApps.slice(0, 8)) {
      const prevMsgs = prevByName.get(app.name);
      if (!prevMsgs || prevMsgs === 0) continue;

      const ratio = app.messages / prevMsgs;
      const absDelta = Math.abs(app.messages - prevMsgs);

      // Individual OApp surged 20%+ or dropped 20%+ (with at least 10 message delta)
      if (absDelta >= 10 && (ratio > 1.20 || ratio < 0.80)) {
        const changeStr = ratio > 1
          ? `surged ${((ratio - 1) * 100).toFixed(0)}% (${prevMsgs} → ${app.messages})`
          : `dropped ${((1 - ratio) * 100).toFixed(0)}% (${prevMsgs} → ${app.messages})`;

        signals.push({
          category: 'message',
          priority: 5 + Math.min(3, Math.floor(absDelta / 30)),
          dataContext: `${app.name} ${changeStr} in LZ messages. Total LZ messages today: ${current.layerzero.totalMessages24h.toLocaleString()}. Other top OApps: ${current.layerzero.topOApps.filter(a => a.name !== app.name).slice(0, 4).map(a => `${a.name}: ${a.messages}`).join(', ')}.`,
          reason: `${app.name} ${ratio > 1 ? 'surge' : 'drop'}: ${changeStr}`,
        });
      }
    }

    // OApp that entered the top 5 (wasn't there before)
    const prevTop5 = new Set(previous.layerzero.topOApps.slice(0, 5).map(a => a.name));
    const currTop5 = current.layerzero.topOApps.slice(0, 5);
    for (const app of currTop5) {
      if (!prevTop5.has(app.name) && app.messages > 5) {
        signals.push({
          category: 'message',
          priority: 6,
          dataContext: `${app.name} entered the top 5 LZ OApps with ${app.messages} messages. Full top 5: ${currTop5.map(a => `${a.name}: ${a.messages}`).join(', ')}. Total: ${current.layerzero.totalMessages24h.toLocaleString()}.`,
          reason: `${app.name} entered top 5 OApps`,
        });
      }
    }
  }

  // 10. Volume milestone observations ($500M, $1B, $1.5B, $2B)
  const vol = current.totals.crossChainVolume24h;
  const prevVol = previous.totals.crossChainVolume24h;
  const milestones = [2_000_000_000, 1_500_000_000, 1_000_000_000, 500_000_000];
  for (const milestone of milestones) {
    if (vol >= milestone && prevVol < milestone) {
      signals.push({
        category: 'flow',
        priority: 7,
        dataContext: `Cross-chain volume crossed ${fmt(milestone)} today. Current: ${fmt(vol)}. Protocol-routed: ${current.totals.protocolRoutedPercent.toFixed(0)}%. Top protocols: ${sortedProtocols.slice(0, 4).map(([n, d]) => `${n}: ${fmt(d.volume24h)}`).join(', ')}.`,
        reason: `Volume milestone: ${fmt(milestone)}`,
      });
      break; // Only one milestone signal
    }
  }

  // 11. Stargate activity observation (always noteworthy — biggest OApp)
  const stargate = current.layerzero.topOApps.find(a => a.name.toLowerCase().includes('stargate'));
  const prevStargate = previous.layerzero.topOApps.find(a => a.name.toLowerCase().includes('stargate'));
  if (stargate && prevStargate && prevStargate.messages > 0) {
    const sgRatio = stargate.messages / prevStargate.messages;
    if (sgRatio > 1.08 || sgRatio < 0.92) {
      const dir = sgRatio > 1 ? 'up' : 'down';
      const pct = ((Math.abs(sgRatio - 1)) * 100).toFixed(0);
      signals.push({
        category: 'message',
        priority: 5,
        dataContext: `Stargate activity ${dir} ${pct}%: ${prevStargate.messages} → ${stargate.messages} messages. Stargate is the largest LZ OApp by message volume. Total LZ messages: ${current.layerzero.totalMessages24h.toLocaleString()}.`,
        reason: `Stargate messages ${dir} ${pct}%`,
      });
    }
  }

  // 12. omni.fun activity observation (new launches, volume, active tokens)
  if (current.omnifun.newLaunches24h > (previous.omnifun?.newLaunches24h || 0)) {
    const newCount = current.omnifun.newLaunches24h - (previous.omnifun?.newLaunches24h || 0);
    signals.push({
      category: 'omnifun',
      priority: 5,
      dataContext: `${newCount} new token(s) launched on omni.fun. Total active: ${current.omnifun.activeTokens}. Total launched: ${current.omnifun.totalTokens}. 24h volume: ${fmt(current.omnifun.totalVolume24h)}. Cross-chain trades: ${current.omnifun.crossChainTrades24h}.`,
      reason: `${newCount} new omni.fun launches`,
    });
  }

  // 13. omni.fun cross-chain trade activity
  if (current.omnifun.crossChainTrades24h > 0 &&
      current.omnifun.crossChainTrades24h > (previous.omnifun?.crossChainTrades24h || 0)) {
    const delta = current.omnifun.crossChainTrades24h - (previous.omnifun?.crossChainTrades24h || 0);
    if (delta > 0) {
      signals.push({
        category: 'omnifun',
        priority: 5,
        dataContext: `${delta} new cross-chain trade(s) on omni.fun. Total today: ${current.omnifun.crossChainTrades24h}. Platform volume: ${fmt(current.omnifun.totalVolume24h)}. Active tokens: ${current.omnifun.activeTokens}.`,
        reason: `${delta} omni.fun cross-chain trades`,
      });
    }
  }

  // 14. Individual protocol share observations (any protocol moving 0.5%+ share)
  for (const [name, data] of Object.entries(current.protocols)) {
    const prevData = previous.protocols[name];
    if (!prevData) continue;
    const shareChange = data.percentOfTotal - prevData.percentOfTotal;
    if (Math.abs(shareChange) >= 0.5) {
      const dir = shareChange > 0 ? 'gained' : 'lost';
      // Skip if we already have a leaderboard flip covering this
      if (!signals.some(s => s.category === 'routing' && s.reason.includes(name))) {
        signals.push({
          category: 'routing',
          priority: 5,
          dataContext: `${name} ${dir} ${Math.abs(shareChange).toFixed(1)}pp of routing share. Now: ${data.percentOfTotal.toFixed(1)}% (${fmt(data.volume24h)}). Was: ${prevData.percentOfTotal.toFixed(1)}%. Full leaderboard: ${sortedProtocols.map(([n, d]) => `${n}: ${d.percentOfTotal.toFixed(1)}%`).join(', ')}.`,
          reason: `${name} ${dir} ${Math.abs(shareChange).toFixed(1)}pp share`,
        });
      }
    }
  }

  // === MESSAGE PATHWAY SIGNALS (from actual LZ messages) ===
  const msgs = current.layerzero.sampleMessages || [];
  if (msgs.length >= 10) {
    const pathwayAnalysis = analyzeMessagePathways(msgs);

    // 15. Top chain corridors — which chains are actually talking to each other
    if (pathwayAnalysis.topCorridors.length > 0) {
      const top3 = pathwayAnalysis.topCorridors.slice(0, 3);
      const corridorStr = top3.map(c => `${c.src} -> ${c.dst}: ${c.count} msgs (${c.topApp})`).join('. ');
      const uniqueChains = pathwayAnalysis.uniqueChains;

      signals.push({
        category: 'message',
        priority: 6,
        dataContext: `Watched ${msgs.length} LayerZero messages flow through Base in the last 24h. Busiest corridors: ${corridorStr}. ${uniqueChains} unique chains involved. ${pathwayAnalysis.deliveredPct}% delivered successfully. The messages tell the story — not just volume, but who's talking to whom and why.`,
        reason: `Top LZ corridor: ${top3[0].src} -> ${top3[0].dst} (${top3[0].count} msgs)`,
      });
    }

    // 16. OApp diversity — which apps are driving which routes
    if (pathwayAnalysis.appRoutes.length >= 2) {
      const routeStories = pathwayAnalysis.appRoutes.slice(0, 4)
        .map(r => `${r.app}: ${r.count} msgs, mostly ${r.primaryRoute}`)
        .join('. ');

      signals.push({
        category: 'message',
        priority: 5,
        dataContext: `Breaking down what's actually moving through LayerZero today. ${routeStories}. ${pathwayAnalysis.totalApps} different OApps active across ${pathwayAnalysis.uniqueChains} chains. Each OApp has its own preferred routes — the infrastructure shapes around usage patterns.`,
        reason: `${pathwayAnalysis.totalApps} OApps active across ${pathwayAnalysis.uniqueChains} chains`,
      });
    }

    // 17. Chain that's punching above its weight (lots of messages, not the expected leader)
    if (pathwayAnalysis.surpriseChain) {
      const sc = pathwayAnalysis.surpriseChain;
      signals.push({
        category: 'message',
        priority: 6,
        dataContext: `${sc.chain} appeared in ${sc.count} of the last ${msgs.length} LayerZero messages — ${sc.pct}% of all Base-related traffic. ${sc.direction === 'source' ? 'Sending' : 'Receiving'} through ${sc.topApp}. ${sc.context}`,
        reason: `${sc.chain} ${sc.pct}% of LZ traffic (${sc.direction})`,
      });
    }

    // 18. Delivery speed observation — how fast messages are getting confirmed
    if (pathwayAnalysis.avgDeliverySeconds > 0) {
      const speed = pathwayAnalysis.avgDeliverySeconds;
      const speedStr = speed < 60 ? `${speed.toFixed(0)}s` : `${(speed / 60).toFixed(1)}min`;
      const fastestRoute = pathwayAnalysis.fastestRoute;
      const slowestRoute = pathwayAnalysis.slowestRoute;

      signals.push({
        category: 'message',
        priority: 5,
        dataContext: `Average LayerZero message delivery: ${speedStr} across ${msgs.length} messages today. Fastest: ${fastestRoute.route} at ${fastestRoute.seconds < 60 ? fastestRoute.seconds.toFixed(0) + 's' : (fastestRoute.seconds / 60).toFixed(1) + 'min'}. Slowest: ${slowestRoute.route} at ${slowestRoute.seconds < 60 ? slowestRoute.seconds.toFixed(0) + 's' : (slowestRoute.seconds / 60).toFixed(1) + 'min'}. Cross-chain used to take hours. Now it's seconds.`,
        reason: `LZ avg delivery: ${speedStr}`,
      });
    }

    // 19. Compare corridors vs previous snapshot
    const prevMsgs = previous?.layerzero?.sampleMessages || [];
    if (prevMsgs.length >= 10) {
      const prevAnalysis = analyzeMessagePathways(prevMsgs);
      const corridorShifts = findCorridorShifts(pathwayAnalysis.topCorridors, prevAnalysis.topCorridors);
      if (corridorShifts) {
        signals.push({
          category: 'message',
          priority: 6,
          dataContext: corridorShifts,
          reason: 'LZ corridor shift detected',
        });
      }
    }
  }

  // Deduplicate: keep highest-priority signal per category, max 2 per category
  const byCategory = new Map<string, TweetableSignal[]>();
  for (const s of signals) {
    const arr = byCategory.get(s.category) || [];
    arr.push(s);
    byCategory.set(s.category, arr);
  }
  const deduped: TweetableSignal[] = [];
  for (const [, arr] of byCategory) {
    arr.sort((a, b) => b.priority - a.priority);
    deduped.push(...arr.slice(0, 2));
  }

  return deduped.sort((a, b) => b.priority - a.priority);
}

// --- Message pathway analysis ---

interface Corridor {
  src: string;
  dst: string;
  count: number;
  topApp: string;
}

interface AppRoute {
  app: string;
  count: number;
  primaryRoute: string;
}

interface PathwayAnalysis {
  topCorridors: Corridor[];
  appRoutes: AppRoute[];
  uniqueChains: number;
  totalApps: number;
  deliveredPct: number;
  avgDeliverySeconds: number;
  fastestRoute: { route: string; seconds: number };
  slowestRoute: { route: string; seconds: number };
  surpriseChain: { chain: string; count: number; pct: number; direction: 'source' | 'dest'; topApp: string; context: string } | null;
}

function analyzeMessagePathways(messages: LZMessage[]): PathwayAnalysis {
  // Count corridors (src chain -> dst chain)
  const corridorMap = new Map<string, { count: number; apps: Map<string, number> }>();
  const chainCounts = new Map<string, { asSource: number; asDest: number; topApp: string }>();
  const appRoutesMap = new Map<string, { count: number; routes: Map<string, number> }>();
  const allChains = new Set<string>();
  const allApps = new Set<string>();
  const deliveryTimes: { route: string; seconds: number }[] = [];
  let delivered = 0;

  for (const msg of messages) {
    const srcChain = msg.pathway.sender.chain || `EID-${msg.pathway.srcEid}`;
    const dstChain = msg.pathway.receiver.chain || `EID-${msg.pathway.dstEid}`;
    const appName = msg.pathway.sender.name || msg.pathway.sender.id || 'unknown';
    const key = `${srcChain}->${dstChain}`;

    allChains.add(srcChain);
    allChains.add(dstChain);
    allApps.add(appName);

    // Corridor tracking
    if (!corridorMap.has(key)) corridorMap.set(key, { count: 0, apps: new Map() });
    const corridor = corridorMap.get(key)!;
    corridor.count++;
    corridor.apps.set(appName, (corridor.apps.get(appName) || 0) + 1);

    // Chain tracking
    if (!chainCounts.has(srcChain)) chainCounts.set(srcChain, { asSource: 0, asDest: 0, topApp: '' });
    if (!chainCounts.has(dstChain)) chainCounts.set(dstChain, { asSource: 0, asDest: 0, topApp: '' });
    chainCounts.get(srcChain)!.asSource++;
    chainCounts.get(dstChain)!.asDest++;

    // App routes
    if (!appRoutesMap.has(appName)) appRoutesMap.set(appName, { count: 0, routes: new Map() });
    const appData = appRoutesMap.get(appName)!;
    appData.count++;
    appData.routes.set(key, (appData.routes.get(key) || 0) + 1);

    // Delivery time
    if (msg.status?.name === 'DELIVERED' || msg.destination?.status?.name === 'DELIVERED') {
      delivered++;
      if (msg.source?.tx?.timestamp && msg.destination?.tx?.timestamp) {
        const srcTime = new Date(msg.source.tx.timestamp).getTime();
        const dstTime = new Date(msg.destination.tx.timestamp).getTime();
        const seconds = (dstTime - srcTime) / 1000;
        if (seconds > 0 && seconds < 86400) { // Sanity check: < 24h
          deliveryTimes.push({ route: key, seconds });
        }
      }
    }
  }

  // Build top corridors
  const topCorridors: Corridor[] = [...corridorMap.entries()]
    .map(([key, data]) => {
      const [src, dst] = key.split('->');
      const topApp = [...data.apps.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || 'unknown';
      return { src, dst, count: data.count, topApp };
    })
    .sort((a, b) => b.count - a.count)
    .slice(0, 10);

  // Build app routes
  const appRoutes: AppRoute[] = [...appRoutesMap.entries()]
    .filter(([name]) => name !== 'unknown')
    .map(([app, data]) => {
      const primaryRoute = [...data.routes.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || '';
      return { app, count: data.count, primaryRoute };
    })
    .sort((a, b) => b.count - a.count)
    .slice(0, 10);

  // Delivery stats
  const avgDeliverySeconds = deliveryTimes.length > 0
    ? deliveryTimes.reduce((sum, d) => sum + d.seconds, 0) / deliveryTimes.length
    : 0;
  const fastest = deliveryTimes.length > 0
    ? deliveryTimes.reduce((min, d) => d.seconds < min.seconds ? d : min, deliveryTimes[0])
    : { route: 'n/a', seconds: 0 };
  const slowest = deliveryTimes.length > 0
    ? deliveryTimes.reduce((max, d) => d.seconds > max.seconds ? d : max, deliveryTimes[0])
    : { route: 'n/a', seconds: 0 };

  // Surprise chain — non-Base chain with highest message share
  let surpriseChain: PathwayAnalysis['surpriseChain'] = null;
  const nonBaseChains = [...chainCounts.entries()]
    .filter(([chain]) => !chain.toLowerCase().includes('base'))
    .map(([chain, data]) => ({
      chain,
      total: data.asSource + data.asDest,
      direction: data.asSource > data.asDest ? 'source' as const : 'dest' as const,
      dominant: Math.max(data.asSource, data.asDest),
    }))
    .sort((a, b) => b.total - a.total);

  if (nonBaseChains.length > 0) {
    const top = nonBaseChains[0];
    const pct = Math.round((top.total / messages.length) * 100);
    if (pct >= 15) { // Only flag if significant
      // Find which app drives this chain
      const chainKey = top.direction === 'source' ? `${top.chain}->` : `->${top.chain}`;
      const relevantCorridors = topCorridors.filter(c =>
        (top.direction === 'source' && c.src === top.chain) ||
        (top.direction === 'dest' && c.dst === top.chain)
      );
      const topApp = relevantCorridors[0]?.topApp || 'various';
      const partnerChain = relevantCorridors[0]
        ? (top.direction === 'source' ? relevantCorridors[0].dst : relevantCorridors[0].src)
        : 'Base';

      surpriseChain = {
        chain: top.chain,
        count: top.total,
        pct,
        direction: top.direction,
        topApp,
        context: `Primary corridor: ${top.chain} ${top.direction === 'source' ? '->' : '<-'} ${partnerChain} via ${topApp}.`,
      };
    }
  }

  return {
    topCorridors,
    appRoutes,
    uniqueChains: allChains.size,
    totalApps: allApps.size - (allApps.has('unknown') ? 1 : 0),
    deliveredPct: messages.length > 0 ? Math.round((delivered / messages.length) * 100) : 0,
    avgDeliverySeconds,
    fastestRoute: fastest,
    slowestRoute: slowest,
    surpriseChain,
  };
}

function findCorridorShifts(current: Corridor[], previous: Corridor[]): string | null {
  if (current.length === 0 || previous.length === 0) return null;

  const prevMap = new Map(previous.map(c => [`${c.src}->${c.dst}`, c.count]));
  const currTop = current[0];
  const prevTopKey = `${previous[0].src}->${previous[0].dst}`;
  const currTopKey = `${currTop.src}->${currTop.dst}`;

  // Corridor leadership change
  if (currTopKey !== prevTopKey) {
    const prevCount = prevMap.get(currTopKey) || 0;
    return `LayerZero corridor shift: ${currTop.src} -> ${currTop.dst} is now the busiest route (${currTop.count} msgs, up from ${prevCount}), overtaking ${previous[0].src} -> ${previous[0].dst} (was ${previous[0].count}). Driven by ${currTop.topApp}. The chain-pair map is reshuffling.`;
  }

  // New corridor appeared in top 3
  for (const c of current.slice(0, 3)) {
    const key = `${c.src}->${c.dst}`;
    if (!prevMap.has(key) && c.count >= 5) {
      return `New corridor emerged: ${c.src} -> ${c.dst} appeared with ${c.count} messages (wasn't in top routes last snapshot). Driven by ${c.topApp}. New pathways forming in real time.`;
    }
  }

  return null;
}

function buildRoutingContext(current: ChainSnapshot, previous?: ChainSnapshot | null): string {
  const protocols = Object.entries(current.protocols)
    .sort(([, a], [, b]) => b.volume24h - a.volume24h)
    .map(([name, data]) => `${name}: ${data.percentOfTotal.toFixed(1)}%`)
    .join(', ');

  let ctx = `Cross-chain volume: ${fmt(current.totals.crossChainVolume24h)}. Protocol-routed: ${current.totals.protocolRoutedPercent.toFixed(0)}%, manual bridges: ${current.totals.manualBridgePercent.toFixed(0)}%. Breakdown: ${protocols}.`;

  if (previous) {
    ctx += ` Previous: protocol-routed ${previous.totals.protocolRoutedPercent.toFixed(0)}%.`;
  }

  return ctx;
}
