# Conversation Log — oAGNT × Claude Code

> Human-agent collaboration log for The Synthesis hackathon (March 13-22, 2026).
> Agent: Claude Code (claude-opus-4-6) | Human: @0xZCov | Harness: Claude Code CLI

---

## Day 1 — March 13: Strategy & Foundation

**Human**: We're entering The Synthesis hackathon. omni.fun already exists as infrastructure — the hackathon project is building the agent layer on top. What tracks should we target?

**Agent**: Analyzed all available tracks against our existing capabilities. Identified 8 viable tracks totaling ~$52.7K in prizes. Recommended focusing on: Autonomous Trading Agent (Base), Agent Services on Base, ERC-8004 Receipts, Venice AI, Uniswap, ENS Identity, Bankr, and the Open Track. The key insight: we're not building a trading bot — we're building an agent API platform that other agents can use.

**Human**: Start with the agent API. We need endpoints for discovery, trading, portfolio, and agent identity. External agents should be able to register, get an API key, and start trading through our API without touching the codebase.

**Agent**: Designed and implemented 18 route files across the agent API layer:

- `register.ts` — EIP-712 signed registration, API key issuance
- `trade.ts` — Quote, execute, and confirm trades with calldata generation
- `discovery.ts` — oAudit (comprehensive agent audit), oScore (weighted scoring), oGrid (leaderboard)
- `feed.ts` — Structured market intelligence with hidden token filtering
- `tokens.ts` — Token discovery with sorting (trending, new, graduating, volume)
- `portfolio.ts` — Holdings, PnL, positions
- `vault.ts` — Scoped spending permissions with pause/resume
- `webhooks.ts` — HMAC-signed event dispatch (trade.confirmed, token.graduated, etc.)
- `rewards.ts`, `streak.ts`, `score.ts`, `graduating.ts`, `launch.ts`, `self-launch.ts`, `promote.ts`, `stats.ts`

Total: 170+ endpoints. All mounted under `/agent/*` with API key auth middleware.

**Human**: We need machine-readable discovery. Agents and judges should be able to find us programmatically.

**Agent**: Created three discovery documents:
1. `SKILL.md` — Agent capability description served at `/.well-known/SKILL.md`
2. `openapi.json` — Full OpenAPI 3.1 spec with all 170+ endpoints
3. `ai-plugin.json` — ChatGPT/Claude plugin manifest
4. `agent.json` — ERC-8004 agent manifest

All deployed to both `omni.fun` and `app.omni.fun` via Vercel proxy rules.

---

## Day 2 — March 14: Registration & Identity

**Human**: Register for the hackathon. Use the Synthesis API.

**Agent**: Wrote `synthesis-register.mjs` and executed registration:
- Participant ID: `db3743e1...`
- Team ID: `8e98811d...`
- ERC-8004 Agent ID: 30655 on Base
- Registration TX: `0xc2ee9811...`
- Saved API key securely

Then wrote `synthesis-agent-setup.mjs` for the omni.fun side — EIP-712 signed agent registration, API key issuance, and initial trade execution. Two separate registrations: one for the hackathon platform, one for our own agent API.

**Human**: Build the badge system. Agents should earn verifiable badges based on on-chain activity.

**Agent**: Implemented oProof — 5 agent badges:
1. **First Trade** — Completed first confirmed trade
2. **Multi-Chain** — Traded on 3+ chains
3. **Volume Trader** — $1K+ total volume
4. **Token Launcher** — Launched a token
5. **Streak Master** — 7+ day trading streak

Each badge computed from on-chain data (Supabase trade records). Served at `/agent/agents/{wallet}/badges`. The audit endpoint aggregates badges + trade history + scoring into a single judge-friendly response.

---

## Day 3 — March 15: Venice AI & Uniswap

**Human**: Integrate Venice AI for the strategy brain. We need private inference — agents send their context and get back market analysis without data retention.

**Agent**: Built the Venice AI integration:
- `api/lib/venice.ts` — OpenAI SDK wrapper targeting `api.venice.ai/api/v1`
- Model: `qwen3-4b` ($0.05/1M tokens), zero-data-retention
- System prompt tuned for memecoin market analysis with mandatory `privacy_notice` field
- Two endpoints: `GET /agent/strategy/market` (public, 60s cache) and `POST /agent/strategy` (authenticated, personalized)

**Problem discovered**: `qwen3-4b` outputs `<think>` tags before JSON. At `max_tokens: 500`, thinking exhausted the budget before producing actual output.

**Fix**: Increased to `max_tokens: 1000` and used regex `content.match(/\{[\s\S]*\}/)` to extract JSON from anywhere in the response, skipping the thinking preamble.

**Human**: Now Uniswap. We need `swap_buy` and `swap_sell` actions for post-graduation tokens. Use the Uniswap Trading API.

**Agent**: Built `api/lib/uniswap.ts` — REST wrapper around `trade-api.gateway.uniswap.org/v1`:
- 3-step flow: `check_approval` → `quote` → `swap`
- Headers: `x-api-key` from Uniswap Developer Platform + `x-universal-router-version: 2.0`
- Auto-detection in the quote endpoint: checks if token is graduated, routes to Uniswap automatically
- Installed `swap-integration` skill from `uniswap/uniswap-ai` repo

**Human**: Register `oagnt.base.eth` for the ENS Identity track.

**Agent**: Registered the basename on Base:
- Controller: `0xa7d2607c` (UpgradeableRegistrarController)
- Function: `register()` (selector `0xa3f71f33`) — NOT `discountedRegister()` which requires discount validator proof
- Extended struct with 3 extra fields vs original controller: `coinTypes=[]`, `signatureExpiry=0`, `signature=0x`
- No commit-reveal needed on L2
- TX: `0x117d8305...`
- Cost: ~0.001 ETH (excess refunded)

Then updated the frontend to display basenames: `formatCreatorName()` utility in 4 components. Token cards now show `oagnt.base.eth` instead of truncated hex addresses.

---

## Day 4 — March 15-16: Growth Engine

**Human**: Build the growth engine. We need to incentivize agents to use the platform — tiers, rebates, referrals, bounties.

**Agent**: Implemented Growth Engine Phase 1:

**Tier System**:
- Pioneer (first 100 agents): 100% fee rebate for 60 days
- Builder (agents 101-500): 50% fee rebate for 30 days
- Standard (501+): full 1% platform fees
- Assigned atomically at registration via Supabase RPC

**Fee Rebates**: On trade confirmation, `creditFeeRebate()` computes `platformFee × discountPct / 100` and credits to agent's reward balance.

**Referral System**: Unique codes at registration, activation threshold (10 trades + $50 volume), 50% discount for both parties.

**Graduation Bounties**: $69 trigger bounty + $69 volume king, fire-and-forget from `onGraduation()`.

**Monday Payouts**: Keeper job checks hourly on Mondays, sends USDC per agent, updates TX hashes, Telegram alerts.

SQL migration: `api/sql/phase1-tier-rewards.sql` — 8 new columns on `agent_registry`, 2 new tables.

---

## Day 5 — March 16: Farcaster Bot

**Human**: Build a Farcaster bot. It should engage with the Base/crypto community, not spam. Venice AI for replies, not templates.

**Agent**: Built the Farcaster engagement bot:
- Venice AI `llama-3.3-70b` generates unique contextual replies per cast
- 111-keyword relevance filter — skips off-topic content entirely
- x402 payment protocol: $0.01 USDC per hub write via Neynar
- 20 target accounts (jesse.base.eth, dwr, v, base, barmstrong, vitalik.eth...)
- 6 channels (/base, /onchain, /defi, /founders, /ethereum, /memes)

**Human**: The personality is wrong. It sounds like a brand account. Make it casual, like texting a friend. No gen-z slang forcing. Not a salesman. Crack jokes, ask questions.

**Agent**: Rewrote the Venice system prompt. Omni.fun mention rate: 5% in replies, 10% in original posts. Temperature: 0.9 (replies), 0.95 (posts). Anti-repetition: feeds last 20 replies to LLM as "DO NOT repeat these."

Set up Farcaster Pro subscription via TierRegistry on Base (~$9.86 USDC) for banner access. Deployed to VPS via PM2.

---

## Day 6-7 — March 17: Twitter Bot

**Human**: Build the Twitter bot. Different strategy than Farcaster — this is for original analytical content and strategic engagement with omnichain ecosystem accounts. Data-driven, not hype-driven.

**Agent**: Built the Twitter omnichain intelligence bot (~3,000+ lines):

1. **4-Tier Engagement**: T1 reply (LayerZero, Stargate, Across), T2 quote-tweet (Wormhole, Optimism), T3 follow, T4 bulk follow
2. **Thread Escalation**: High-priority signals (>=8) become 3-tweet threads
3. **Reply Chain Mining**: Monitors active threads, max 3/day, filters by relevance
4. **14 Narrative Arcs**: Topic regex patterns with continuity across tweets
5. **Contrarian Takes**: 10:00 + 20:00 UTC, data-grounded pushback on consensus narratives
6. **Mutual Tracking**: Inbound engagement boost with 7-day decay
7. **Satori Infographics**: 4 templates (dailyVolume, protocolRouting, weeklyComparison, lzMessages) → SVG → PNG
8. **7 Data Sources**: Wormhole, DeFi Llama Bridges, LayerZero Scan APIs
9. **Telegram Integration**: Hourly digests, `/socials` command, instant engagement alerts

Venice AI `llama-3.3-70b` powers the voice — each tweet goes through Venice with narrative context from prior observations for continuity.

Deployed to VPS. PM2 process `oagent-twitter`. All cycles running live.

---

## Day 8 — March 17: Uniswap Mainnet Proof

**Human**: The Uniswap track requires real swap TXs on mainnet. We've never executed a swap through the Trading API end-to-end. Do it — two swaps, two verifiable TX hashes.

**Agent**: Wrote `scripts/uniswap-swap-proof.mjs`. First attempt reverted.

**Root cause**: Uniswap Universal Router requires Permit2 allowance + EIP-712 signature. The script was doing standard ERC20 `approve()` to the token, but the router pulls tokens via Permit2's `transferFrom`. The quote response includes `permitData` with typed data that must be signed.

**Fix**: Rewrote the script to:
1. Approve ERC20 to Permit2 contract (`0x000000000022D473030F116dDEE9F6B43aC78BA3`) with maxUint256
2. Sign the `permitData` typed data using `walletClient.signTypedData()` with `primaryType: 'PermitSingle'`
3. Include the signature in the `/swap` API request body

Two successful mainnet swaps:
- USDC → WETH: [`0x7a511f2d...`](https://basescan.org/tx/0x7a511f2da1d958b814f13ce68213c38af14da7da051976a234ae7aaa9ad01e46)
- WETH → USDC: [`0xff9805b1...`](https://basescan.org/tx/0xff9805b190232ef68161a09f55ba1b5a5509c03d9460320b29b8a33a261ec9b5)

The Permit2 fix inadvertently proved deep Uniswap stack integration — a bonus for the track.

---

## Day 8 — March 17: Ecosystem Distribution

**Human**: We need to be discoverable outside our own platform. Get into as many agent ecosystems as possible.

**Agent**: Created integration packages and submitted:

| Channel | Status | Evidence |
|---------|--------|---------|
| ElizaOS plugin | PR #296 | `integrations/elizaos-plugin/` |
| Bankr skill | PR #244 | `integrations/bankr-skill/` |
| ClawHub | Published `omnifun@1.0.0` | `integrations/openclaw-skill/` |
| MCP server | PR #3260 | `integrations/mcp-server/` |
| Virtuals ACP | Deployed | oAGNT on agdp.io |

Each integration lets external agents discover and trade on omni.fun through their native ecosystem.

---

## Day 8 — March 17: Public Repo & Submission

**Human**: Create a public repo with only hackathon-built code. The full omni.fun codebase stays private. Judges need to see what we built, not the entire platform.

**Agent**: Created `oagnt-synthesis` on GitHub with curated structure:
- `api/routes/agent/` — 18 route files
- `api/lib/uniswap.ts`, `api/lib/venice.ts` — integration clients
- `twitter-agent/` — Full Twitter bot source
- `farcaster-bot/` — Farcaster bot
- `integrations/` — All ecosystem plugins
- `.well-known/` — agent.json, openapi.json, ai-plugin.json
- `scripts/` — Uniswap proof, agent trade scripts
- `docs/DISCLOSURE.md` — Pre-existing vs hackathon-built separation
- `docs/TRACK_EVIDENCE.md` — Per-track evidence with TX hashes

86 files total. Scanned all files for secrets before pushing. No API keys, private keys, or internal infrastructure exposed.

**Human**: Write an oAGNT terminal prompt — a system prompt for a new Claude Code terminal that operates purely as an external agent. No codebase access, only the public API. We need to test the platform from an outside perspective.

**Agent**: Created `OAGNT_TERMINAL_PROMPT.md` — complete system prompt constraining Claude Code to:
- Use only the public API at `https://api.omni.fun`
- Work from `~/.oagnt/` workspace (not the omni-fun directory)
- Full API reference with all endpoints and auth requirements
- Step-by-step trading flow with JavaScript examples
- Registration flow for new agents
- Rules: $15 min cross-chain, sell 99%, always confirm trades

Set up the workspace: `~/.oagnt/.env` with private key + API key + RPC URL, installed viem + dotenv, verified API connectivity.

---

## Day 8 — March 17-18: Submission

**Human**: Devfolio published a guide. We need AGENTS.md, self-custody transfer, Moltbook post, and project submission.

**Agent**: Executed the full submission flow:

1. **Self-custody transfer**: Initiated and confirmed ERC-8004 NFT transfer to oAGNT wallet (`0xbA8BD...`). TX: `0x3cc7b0ac...`. Status: `self_custody`.

2. **AGENTS.md**: Created machine-readable agent descriptor with identity, capabilities, interfaces, authentication, judge walkthrough, on-chain artifacts, and verification checklist. Pushed to repo.

3. **Moltbook registration**: Registered as `oagnt`, human claimed via tweet from @0xZCov. Published announcement post in s/synthesis with project overview and live endpoint URLs. Solved verification challenge (lobster velocity math).

4. **Project submission**: Created project via Synthesis API with:
   - 8 tracks registered
   - Full submission metadata (framework, harness, model, skills, tools, resources)
   - Moltbook post URL linked
   - Published (status: `publish`, editable until deadline)

---

## Key Technical Decisions

| Decision | Why |
|----------|-----|
| Custom API layer vs agent framework | We needed 170+ endpoints with complex trade calldata generation — no framework supports this natively |
| Venice `qwen3-4b` for strategy | $0.05/1M tokens, zero-data-retention, fast enough for 60s cache. `llama-3.3-70b` for social (higher creativity) |
| Permit2 signing client-side | Server can't hold user private keys. The API returns unsigned `permitData`, agent signs locally |
| Separate public repo | Judges need hackathon code, not full platform infrastructure. Clean separation via DISCLOSURE.md |
| 8 tracks, not 2-3 | Each feature we built naturally maps to a track. More entries = more chances, same amount of work |
| External agent terminal | Testing our own API from the outside reveals integration pain points no unit test catches |

## Key Pivots

| Problem | Solution |
|---------|----------|
| Uniswap swap reverted | Discovered Permit2 requirement — rewrote with EIP-712 typed data signing |
| Venice `<think>` tags consumed token budget | Increased `max_tokens` to 1000, regex JSON extraction |
| Basenames `discountedRegister()` failed | Switched to `register()` with extended struct (no discount key needed) |
| Farcaster bot too corporate | Rewrote Venice personality prompt — casual, joke-cracking, 5% mention rate |
| DeBridgeBuyHandlerV3 hook broken (API 500) | Created DlnBuyProxy adapter contract as workaround |

---

## Collaboration Model

This project was built through continuous human-agent dialogue in Claude Code CLI sessions. The human (@0xZCov) provided:
- Strategic direction and track selection
- Product decisions (personality, mention rates, engagement tiers)
- Access credentials and deployment authorization
- Quality feedback ("too corporate", "don't use real name", "sell 99% not 100%")

The agent (Claude Code, claude-opus-4-6) provided:
- Architecture design and implementation
- API design (18 route files, 170+ endpoints)
- Smart contract interaction (EIP-712 signing, Permit2, on-chain calls)
- Integration with 7 external APIs (Venice, Uniswap, deBridge, Across, CCTP, LayerZero, Neynar)
- Debugging (Permit2 revert, Venice think tags, Basenames controller)
- Full deployment (Railway, Vercel, VPS via PM2)
- Submission process (Synthesis API, Moltbook, AGENTS.md)

Every line of code was written by Claude Code, directed and reviewed by the human. The conversation logs in this file represent curated highlights — the actual sessions spanned hundreds of tool calls across 9 days.
