export interface ChainSnapshot {
  timestamp: number;
  chains: Record<string, ChainData>;
  protocols: Record<string, ProtocolData>;
  layerzero: LZData;
  totals: TotalData;
  omnifun: OmnifunData;
  base: BaseMetrics;
}

export interface ChainData {
  netFlow24h: number;
  volumeIn24h: number;
  volumeOut24h: number;
  topInboundChain: string;
  topOutboundChain: string;
}

export interface ProtocolData {
  volume24h: number;
  messageCount24h: number;
  percentOfTotal: number;
}

export interface LZData {
  totalMessages24h: number;
  messagesByOApp: Record<string, number>;
  topOApps: Array<{ name: string; messages: number }>;
  newOApps: string[];
  baseAsSource: number;
  baseAsDest: number;
  baseAsSourceCapped?: boolean;
  baseAsDestCapped?: boolean;
  sampleMessages: LZMessage[];
}

export interface TotalData {
  crossChainVolume24h: number;
  protocolRoutedPercent: number;
  manualBridgePercent: number;
}

export interface OmnifunData {
  newLaunches24h: number;
  graduations24h: number;
  crossChainTrades24h: number;
  totalVolume24h: number;
  activeTokens: number;
  totalTokens: number;
}

export interface BaseMetrics {
  netFlow24h: number;
  consecutiveInflowDays: number;
  oftDeploymentsThisMonth: number;
  oftDeploymentsChoseBase: number;
  tradingVolumeOnBase: number;
  tradingVolumeTotal: number;
  baseVolumePercent: number;
}

export interface TweetableSignal {
  category: ContentCategory;
  priority: number;
  dataContext: string;
  reason: string;
  baseLens?: string; // Base-specific angle when data supports it
}

export type ContentCategory = 'flow' | 'message' | 'routing' | 'deployment' | 'whale' | 'omnifun' | 'contrarian';

export interface TweetRecord {
  id: string;
  text: string;
  category: ContentCategory;
  hasImage: boolean;
  hasHashtags: boolean;
  isThread: boolean;
  isQuoteTweet: boolean;
  isReply: boolean;
  quotedTweetId?: string;
  dataSource: string;
  postedAt: string;
  dayOfWeek: string;
  hourUTC: number;
  likes?: number;
  retweets?: number;
  replies?: number;
  impressions?: number;
  engagementRate?: number;
  scoredAt?: string;
  topicTags?: string[]; // e.g. ['base-inflows', 'lz-messages', 'stargate']
}

export interface Prediction {
  id: string;
  text: string;
  metric: string;
  threshold: number;
  direction: 'above' | 'below' | 'exists';
  madeAt: string;
  resolveAt: string;
  result?: {
    actual: number | boolean;
    correct: boolean;
    commentary: string;
  };
}

export interface LZMessage {
  pathway: {
    srcEid: number;
    dstEid: number;
    sender: { id: string; name: string; address: string; chain: string };
    receiver: { id: string; name: string; address: string; chain: string };
  };
  source: {
    status: { name: string };
    tx: { hash: string; blockNumber: number; timestamp: string };
  };
  destination?: {
    status: { name: string };
    tx?: { hash: string; timestamp: string };
  };
  status: { name: string };
  guid: string;
  created: string;
}

export interface WormholeScorecard {
  '24h_messages': string;
  '24h_volume': string;
  '7d_messages': string;
  '7d_volume': string;
  total_messages: string;
  total_volume: string;
  tvl: string;
}

export interface DefiLlamaBridge {
  id: number;
  name: string;
  displayName: string;
  lastHourlyVolume: number;
  last24hVolume: number;
  weeklyVolume: number;
  monthlyVolume: number;
  chains: string[];
}
