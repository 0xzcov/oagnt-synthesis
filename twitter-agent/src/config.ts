import 'dotenv/config';

export const config = {
  twitter: {
    appKey: process.env.TWITTER_APP_KEY || '',
    appSecret: process.env.TWITTER_APP_SECRET || '',
    accessToken: process.env.TWITTER_ACCESS_TOKEN || '',
    accessSecret: process.env.TWITTER_ACCESS_SECRET || '',
    bearerToken: process.env.TWITTER_BEARER_TOKEN || '',
  },
  venice: {
    apiKey: process.env.VENICE_API_KEY || '',
    model: 'llama-3.3-70b',
    baseURL: 'https://api.venice.ai/api/v1',
  },
  telegram: {
    botToken: process.env.TELEGRAM_BOT_TOKEN || '',
    chatId: process.env.TELEGRAM_CHAT_ID || '',
  },
  dryRun: process.env.DRY_RUN === 'true',

  // Scheduling
  pulseCronMinutes: 25,
  dailyBriefingHourUTC: 18,
  weeklyBriefingDayUTC: 0, // Sunday

  // Rate limits
  maxDailyOriginalTweets: 12,
  maxDailyOmnifunMentions: 2,
  minTweetGapMinutes: 30,
  minQTGapMinutes: 10,
  minAnyPostGapMinutes: 5,
  minTweetLength: 80,
  maxTweetLength: 280,

  // Data source endpoints
  lzScanBaseURL: 'https://scan.layerzero-api.com/v1',
  wormholeBaseURL: 'https://api.wormholescan.io/api/v1',
  defiLlamaBaseURL: 'https://bridges.llama.fi',
  omnifunBaseURL: 'https://api.omni.fun',

  // DeFi Llama throttle
  defiLlamaMinRequestGapMs: 35_000,

  // Top bridges to poll per cycle (save rate limit budget)
  topBridgeIds: [84, 51, 92, 80, 95, 29, 12, 3, 10, 6] as number[], // LZ, CCTP, USDT0, Hyperliquid, Relay, Stargate, Across, deBridge, Hop, Synapse

  // Base chain focus — LayerZero endpoint IDs
  baseEid: 30184,
  chainEids: {
    base: 30184,
    arbitrum: 30110,
    optimism: 30111,
    polygon: 30109,
    bsc: 30102,
    ethereum: 30101,
    avalanche: 30106,
    solana: 30168,
  } as Record<string, number>,

  // Engagement tiers
  getEngagementLimits(followers: number) {
    if (followers < 500) return { qts: 15, replies: 20, likes: 15 };
    if (followers < 2000) return { qts: 10, replies: 10, likes: 10 };
    if (followers < 10000) return { qts: 5, replies: 5, likes: 5 };
    return { qts: 3, replies: 3, likes: 5 };
  },

  // Hashtag cutoff
  hashtagFollowerCutoff: 2000,
} as const;
