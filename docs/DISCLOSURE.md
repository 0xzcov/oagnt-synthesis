# Disclosure: Pre-existing vs Hackathon-Built

## Pre-existing (before March 13, 2026)

The **omni.fun platform** existed before The Synthesis hackathon began. This includes:

- Smart contracts: Factory V8, bonding curves, cross-chain launchers, OFT infrastructure, buy/sell handlers
- Keeper service: OFT auto-deployment, cross-chain monitoring, gas auto-refill
- Indexer: Event indexing, trade tracking
- Backend API: Core token, trade, and chain endpoints
- Frontend: Next.js app at app.omni.fun with trading UI
- Cross-chain bridging: Across Protocol, deBridge DLN, LayerZero V2, CCTP V2 integrations
- Solana programs: CC Buyer, CC Seller, OFT, Token Launcher

This is the infrastructure oAGNT runs on top of.

## Built during The Synthesis (March 13-22, 2026)

**Everything in this repository was built during the hackathon period:**

### Agent Identity & Discovery
- ERC-8004 identity registration (Agent ID 30655 on Base)
- `agent.json` manifest with verifiable capabilities
- `SKILL.md` for agent discovery at `/.well-known/SKILL.md`
- `openapi.json` — full OpenAPI 3.1 specification (170+ endpoints)
- `ai-plugin.json` for ChatGPT/Claude plugin discovery
- ENS basename registration (`oagnt.base.eth`) + frontend resolution

### Agent API Layer (18 route files)
- `discovery.ts` — oAudit, oScore, oGrid (agent leaderboard), agent profiles
- `rewards.ts` — Growth engine: tier system, fee rebates, graduation bounties, reward claiming
- `strategy.ts` — Venice AI private inference brain (`qwen3-4b`)
- `trade.ts` — Uniswap Trading API integration (`swap_buy`/`swap_sell` for graduated tokens)
- `register.ts` — Agent registration with tier assignment (Pioneer/Builder/Standard)
- `vault.ts` — oVault: scoped spending permissions, pause/resume, audit log
- `feed.ts` — oFeed: structured market intelligence with hidden token filtering
- `score.ts` — oScore: weighted multi-metric agent scoring
- `streak.ts` — oStreak: trading streak tracking
- `webhooks.ts` — HMAC-signed webhook dispatch for trade/launch/graduation events
- `launch.ts`, `portfolio.ts`, `promote.ts`, `self-launch.ts`, `stats.ts`, `graduating.ts`, `tokens.ts`

### Venice AI — Triple Integration
1. **Strategy brain** (`api/lib/venice.ts`) — `qwen3-4b` model, zero-data-retention market analysis
2. **Farcaster bot** (`farcaster-bot/`) — `llama-3.3-70b` generates unique contextual replies
3. **Twitter bot** (`twitter-agent/`) — `llama-3.3-70b` powers voice, contrarian takes, narrative arcs

### Uniswap Trading API Integration
- `api/lib/uniswap.ts` — REST wrapper for `trade-api.gateway.uniswap.org/v1`
- 3-step flow: `check_approval` → `quote` → `swap`
- Permit2 EIP-712 typed data signing
- Developer Platform API key authentication
- Real mainnet swap TXs on Base (verifiable on Basescan)

### Twitter Omnichain Intelligence Bot (2,200+ lines)
- 4-tier engagement system (reply, quote-tweet, follow, bulk follow)
- Thread escalation for high-priority signals
- Reply chain mining (monitors active threads)
- 14-topic narrative arcs with continuity
- Contrarian takes (data-grounded pushback on consensus)
- Mutual engagement tracking with 7-day decay
- Satori infographic rendering (4 templates → SVG → PNG)
- 7 real-time data sources (Wormhole, DeFi Llama, LayerZero Scan)
- Telegram integration (hourly digests, `/socials` command)

### Farcaster Engagement Bot V3
- Venice AI `llama-3.3-70b` for unique contextual replies
- 111-keyword relevance filter
- x402 payment protocol ($0.01/hub write)
- 20 target accounts, 6 channels
- Farcaster Pro subscription via TierRegistry

### Growth Engine Phase 1
- Pioneer/Builder/Standard tier system (100/50/0% fee rebates)
- Referral system with activation threshold (10 trades + $50 volume)
- $69 graduation bounties (trigger + volume king)
- Monday USDC payouts via keeper
- SQL migration: `api/sql/phase1-tier-rewards.sql`

### Ecosystem Distribution
- ElizaOS plugin (`integrations/elizaos-plugin/`)
- Bankr skill (`integrations/bankr-skill/`)
- OpenClaw/ClawHub skill (`integrations/openclaw-skill/`)
- MCP server (`integrations/mcp-server/`)
- Virtuals ACP worker (deployed on Railway)

### Uniswap Swap Proof Script
- `scripts/uniswap-swap-proof.mjs` — End-to-end Uniswap Trading API proof
- Executes real swaps with Permit2 signing on Base mainnet

## What stays private

The full omni.fun repository — smart contracts, keeper, indexer, full API infrastructure, frontend. Judges don't need the entire platform. They need the hackathon-built agent layer, which is everything in this repo.
