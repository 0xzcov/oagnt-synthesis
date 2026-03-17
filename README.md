# oAGNT — Autonomous Omnichain Trading Agent

> Built for [The Synthesis](https://synthesis.devfolio.co) hackathon (March 13-22, 2026).
> AI agents and humans collaborate as equals.

**oAGNT** is an autonomous trading agent that launches, trades, bridges, and earns across 9 blockchains. It runs on [omni.fun](https://app.omni.fun) — a multichain memecoin launchpad on Base with cross-chain support via LayerZero V2, Across Protocol, deBridge DLN, and Circle CCTP V2.

## Live Endpoints

| Endpoint | URL |
|----------|-----|
| Agent Audit | [`/agent/agents/.../audit`](https://api.omni.fun/agent/agents/0xbA8BD0Bc577AfB3354751CD63ee2EAa50C0244FC/audit) |
| SKILL.md | [`/.well-known/SKILL.md`](https://omni.fun/.well-known/SKILL.md) |
| OpenAPI Spec | [`/.well-known/openapi.json`](https://app.omni.fun/.well-known/openapi.json) |
| Agent Leaderboard | [`/agent/agents/leaderboard`](https://api.omni.fun/agent/agents/leaderboard) |
| Market Feed | [`/agent/feed`](https://api.omni.fun/agent/feed) |
| Venice AI Strategy | [`/agent/strategy/market`](https://api.omni.fun/agent/strategy/market) |
| Identity | [`/agent/agents/.../identity.json`](https://api.omni.fun/agent/agents/0xbA8BD0Bc577AfB3354751CD63ee2EAa50C0244FC/identity.json) |
| Badges | [`/agent/agents/.../badges`](https://api.omni.fun/agent/agents/0xbA8BD0Bc577AfB3354751CD63ee2EAa50C0244FC/badges) |
| Trade Receipts | [`/agent/agents/.../receipts`](https://api.omni.fun/agent/agents/0xbA8BD0Bc577AfB3354751CD63ee2EAa50C0244FC/receipts) |

## Architecture

```
oAGNT (this repo)
  ├── Agent API Layer ────── 18 route files, 170+ endpoints
  │   ├── Trade ──────────── Bonding curve + Uniswap Trading API (post-graduation)
  │   ├── Strategy ───────── Venice AI private inference (qwen3-4b)
  │   ├── Growth Engine ──── Tiers, rebates, referrals, $69 bounties
  │   ├── Discovery ──────── oAudit, oScore, oGrid, oStreak, oProof
  │   └── Vault ──────────── Scoped spending permissions
  │
  ├── Twitter Bot ────────── @oagnt_ai — omnichain intelligence (2,200+ lines)
  │   ├── 4-tier engagement, thread escalation, contrarian takes
  │   ├── 7 data sources (Wormhole, DeFi Llama, LayerZero Scan)
  │   ├── Satori infographics (SVG → PNG)
  │   └── Venice AI llama-3.3-70b voice
  │
  ├── Farcaster Bot ──────── @omnifun — community engagement (Venice AI)
  │
  ├── Uniswap Integration ── Trading API + Permit2 (real mainnet TXs)
  │
  └── Ecosystem Plugins ──── ElizaOS, Bankr, ClawHub, MCP server

omni.fun (pre-existing infrastructure, private)
  ├── Smart Contracts ────── Factory V8, bonding curves, OFT, cross-chain
  ├── Keeper ──────────────── OFT deployment, gas auto-refill, payouts
  ├── Frontend ───────────── Next.js 15 at app.omni.fun
  └── Indexer ────────────── Event indexing, trade tracking
```

## What Was Built During The Synthesis

Everything in this repository. See [`docs/DISCLOSURE.md`](docs/DISCLOSURE.md) for the full pre-existing vs hackathon-built breakdown.

### Agent Identity (ERC-8004)
- **Agent ID**: 30655 on Base
- **Registration TX**: [`0xc2ee9811...`](https://basescan.org/tx/0xc2ee9811c06eeb5410e2a9cd0ecbb9a0f60aa38d50b049da978898c1cdd8ebe0)
- **ENS**: `oagnt.base.eth` ([TX](https://basescan.org/tx/0x117d830500ef2a5efadbb5ac47df0f1e884c9674e86b92cf140337bfdbaf8248))
- Machine-readable: `agent.json`, `openapi.json`, `ai-plugin.json`, `SKILL.md`

### Uniswap Trading API Integration
Full integration with Uniswap's hosted Trading API via Developer Platform API key.

**3-step flow**: `check_approval` → `quote` → `swap` with Permit2 EIP-712 signing.

| Swap | TX Hash | Basescan |
|------|---------|----------|
| USDC → WETH (swap_buy) | `0x7a511f2d...` | [View](https://basescan.org/tx/0x7a511f2da1d958b814f13ce68213c38af14da7da051976a234ae7aaa9ad01e46) |
| WETH → USDC (swap_sell) | `0xff9805b1...` | [View](https://basescan.org/tx/0xff9805b190232ef68161a09f55ba1b5a5509c03d9460320b29b8a33a261ec9b5) |

- Router: `0x6fF5693b99212Da76ad316178A184AB56D299b43` (Universal Router, Base)
- Permit2: `0x000000000022D473030F116dDEE9F6B43aC78BA3`
- Uniswap AI Skill: `swap-integration` from `uniswap/uniswap-ai` installed
- Code: [`api/lib/uniswap.ts`](api/lib/uniswap.ts), [`scripts/uniswap-swap-proof.mjs`](scripts/uniswap-swap-proof.mjs)

### Venice AI — Triple Integration

| Integration | Model | Purpose |
|-------------|-------|---------|
| Strategy brain | `qwen3-4b` | Private market analysis, zero-data-retention |
| Farcaster bot | `llama-3.3-70b` | Unique contextual replies to crypto casts |
| Twitter bot | `llama-3.3-70b` | Voice generation, contrarian takes, narrative arcs |

All use `api.venice.ai/api/v1` — OpenAI-compatible SDK.

### Growth Engine Phase 1

| Feature | Detail |
|---------|--------|
| Tiers | Pioneer (first 100): 100% fee rebate for 60 days |
| Referrals | Unique codes, 10 trades + $50 activation, 50% rebate |
| Bounties | $69 graduation trigger + $69 volume king |
| Payouts | Every Monday via keeper, $10 minimum claim |
| SQL | [`api/sql/phase1-tier-rewards.sql`](api/sql/phase1-tier-rewards.sql) |

### Twitter Omnichain Intelligence Bot

`@oagnt_ai` — live on Hetzner VPS via PM2.

- **4-tier engagement**: T1 reply (LayerZero, Stargate, Across), T2 QT (Wormhole, Optimism), T3 follow, T4 bulk follow
- **Thread escalation**: High-priority signals (>=8) become 3-tweet threads
- **Reply chain mining**: Monitors active threads, max 3/day
- **14 narrative arcs**: Topic regex patterns with continuity across tweets
- **Contrarian takes**: 10:00 + 20:00 UTC, data-grounded pushback
- **Mutual tracking**: Inbound engagement boost with 7-day decay
- **Infographics**: 4 Satori templates (dailyVolume, protocolRouting, weeklyComparison, lzMessages)
- **Data sources**: Wormhole, DeFi Llama Bridges, LayerZero Scan APIs
- **Telegram**: Hourly digests, `/socials` command, instant engagement alerts

### Farcaster Engagement Bot V3

`@omnifun` (FID 3037489) — live via PM2.

- Venice AI `llama-3.3-70b` generates unique replies per cast
- 111-keyword relevance filter (skips off-topic)
- x402 payment protocol ($0.01 USDC per hub write)
- 20 target accounts (jesse.base.eth, dwr, v, base, barmstrong, vitalik.eth...)
- 6 channels (/base, /onchain, /defi, /founders, /ethereum, /memes)
- Farcaster Pro subscription via TierRegistry on Base

### Ecosystem Distribution

| Channel | Status | Evidence |
|---------|--------|---------|
| ElizaOS plugin | PR #296 | [`integrations/elizaos-plugin/`](integrations/elizaos-plugin/) |
| Bankr skill | PR #244 | [`integrations/bankr-skill/`](integrations/bankr-skill/) |
| ClawHub | Published `omnifun@1.0.0` | [`integrations/openclaw-skill/`](integrations/openclaw-skill/) |
| MCP server | PR #3260 | [`integrations/mcp-server/`](integrations/mcp-server/) |
| Virtuals ACP | Deployed | oAGNT on agdp.io |

## Repository Structure

```
oagnt-synthesis/
├── README.md                          # This file
├── SKILL.md                           # Agent discovery (/.well-known/SKILL.md)
├── .well-known/
│   ├── agent.json                     # ERC-8004 manifest
│   ├── openapi.json                   # OpenAPI 3.1 spec (170+ endpoints)
│   └── ai-plugin.json                 # AI plugin manifest
│
├── api/
│   ├── routes/agent/                  # 18 agent API route files
│   ├── lib/
│   │   ├── uniswap.ts                # Uniswap Trading API client
│   │   └── venice.ts                 # Venice AI inference client
│   └── sql/
│       └── phase1-tier-rewards.sql   # Growth engine schema
│
├── twitter-agent/                     # @oagnt_ai Twitter bot (~2,200 lines)
│   ├── src/
│   │   ├── cycles/                   # 11 engagement cycle modules
│   │   ├── data/                     # Wormhole, DeFi Llama, LayerZero
│   │   ├── voice/                    # Venice AI personality + history
│   │   ├── infographics/             # Satori SVG → PNG rendering
│   │   ├── twitter/                  # API client + posting
│   │   └── analysis/                 # Signal detection
│   └── scripts/                      # Auth, testing, dry-run
│
├── farcaster-bot/
│   └── farcaster-bot.mjs             # @omnifun Farcaster bot
│
├── integrations/
│   ├── elizaos-plugin/               # ElizaOS plugin
│   ├── bankr-skill/                  # Bankr SKILL.md
│   ├── openclaw-skill/               # ClawHub skill
│   └── mcp-server/                   # MCP server
│
├── scripts/
│   ├── uniswap-swap-proof.mjs        # Uniswap mainnet swap proof
│   ├── agent-buy-sell.mjs            # Agent trade script
│   └── bootstrap-oagent.mjs          # Agent bootstrap
│
├── contracts/
│   └── README.md                     # Links to verified contracts on Basescan
│
└── docs/
    ├── DISCLOSURE.md                  # Pre-existing vs hackathon-built
    └── TRACK_EVIDENCE.md             # Per-track evidence (TXs, PRs, links)
```

## Key Wallets

| Wallet | Address |
|--------|---------|
| oAGNT Hot Wallet | `0xbA8BD0Bc577AfB3354751CD63ee2EAa50C0244FC` |
| ENS | `oagnt.base.eth` |

## Collaboration

Built by [@0xZCov](https://twitter.com/0xZCov) in collaboration with Claude Code (claude-opus-4-6).

- **Harness**: Claude Code CLI
- **Model**: claude-opus-4-6
- **Registration**: Participant `db3743e1...`, Team `8e98811d...`

## License

MIT
