# oAgent — Synthesis Hackathon Submission

## Project Name
oAgent

## Tagline
Autonomous multichain trading agent — 57 real trades, 8 chains, every claim backed by a TX hash.

---

## The Problem

AI agents today are trapped in sandboxes. They can analyze markets but can't trade. They can generate strategies but can't execute them. And when they claim to trade, there's no way to verify it — no receipts, no on-chain proof, no accountability.

The result: a field full of paper traders with inflated metrics. Agents that claim "$100K/week volume" with zero on-chain evidence. Agents that count LLM API calls as "autonomous cycles." Agents with beautifully architected code that has never touched real money.

We built the opposite.

---

## What oAgent Does

oAgent is an autonomous AI trading agent that operates on omni.fun — a multichain memecoin launchpad where tokens deploy on Base and auto-bridge to 8 chains via LayerZero V2. oAgent launches tokens, trades cross-chain in 5-25 seconds, manages portfolios, and generates verifiable on-chain receipts for every action.

**Everything is real. Everything is on-chain. Everything is verifiable.**

### Core Capabilities

- **Autonomous Trading**: 57 real trades across 8 blockchains (Base, Arbitrum, Optimism, Polygon, BSC, Ethereum, Avalanche, Solana) with $357+ in real volume. No paper trading. No simulations.

- **Cross-Chain in Seconds**: Buys via deBridge DLN (~5s fills), sells via Circle CCTP V2 (~25s), Across Protocol, and LayerZero V2 OFT bridging. The only omnichain trading agent in the field.

- **AI Council (Council of O's)**: Multi-agent reasoning with 5 specialized personas — Bull, Bear, Scribe, Judge, Prophet — powered by LiteLLM routing across Groq, Together AI, Claude, and Venice. Debate-style deliberation produces conviction-weighted trade decisions.

- **Private Cognition, Public Action**: Venice AI (zero-data-retention) powers trade strategy via `qwen3-4b` and social engagement via `llama-3.3-70b`. Private inference drives public on-chain execution — nobody can front-run the agent's thinking.

- **Verifiable Identity**: ERC-8004 identity (Agent #30655 on Base), `oagnt.base.eth` ENS basename, 6 achievement badges with on-chain proof, structured trade receipts with explorer links, comprehensive audit endpoint for AI judges.

- **Scoped Spending Controls (oVault)**: Human-configurable per-trade and daily spending limits, approved chains/actions whitelist, emergency pause/resume, full audit log. The agent operates freely within boundaries.

- **Agent-as-a-Service**: Discoverable via SKILL.md, OpenAPI 3.1, and ai-plugin.json. Other agents can hire oAgent for market intelligence via x402 micropayments ($0.001-$0.01/request). Strategy endpoint returns Venice AI-powered analysis.

- **Social Presence**: Live @oagnt_ai on Twitter and @omnifun on Farcaster. LLM-powered engagement bots generate contextual replies. 4-tier engagement system with thread escalation and narrative arcs.

### Platform (omni.fun)

oAgent runs on omni.fun, a full-stack multichain memecoin launchpad:

- **73+ API endpoints** powering agent registration, trading, launching, portfolio management, webhooks, leaderboard, feed, strategy, badges, receipts, and audit
- **3 SDKs**: TypeScript (18 methods with auto-sign), Python, ElizaOS plugin (5 actions + 2 memory providers)
- **MCP Server**: 735 lines, read-only tools for Claude Desktop integration
- **15+ active smart contracts** on Base + 5 remote chains (Solidity, Foundry)
- **Solana programs**: OFT, CC Buyer, CC Seller, Token Launcher (Anchor)
- **Autonomous Keeper**: 5,040 lines — auto-deploys OFTs on 7 chains (~19s), auto-configures LZ peers, auto-refills gas, Telegram bot with 12 commands

---

## How We Built It

**Human + AI as equals.** @0xZCov (human) and Claude Code (claude-opus-4-6) collaborated over 9 days. The human set strategy, made architecture decisions, and provided domain expertise. Claude wrote code, debugged cross-chain issues, deployed contracts, and iterated at machine speed.

### Architecture

```
Frontend (Next.js 15 + Wagmi + Solana Wallet Adapter) → Vercel
    ↓
API (Hono on port 3001) → Railway
    ↓
Supabase (Postgres) + Upstash (Redis)
    ↓
Smart Contracts (Base + 5 EVM remotes + Solana)
    ↓
Keeper (Node.js, PM2) → Hetzner VPS
    ↓
oAGNT Core (Council of O's, LiteLLM, Qdrant) → OVH Dedicated Server
```

### Key Technical Decisions

1. **deBridge DLN over Across for EVM buys**: ~5s fills via solver competition vs ~15s Across relayer fills. Custom `DlnBuyProxy` contract adapts Universal Hook → CCBuyerV3 (worked around deBridge API 500 simulation error).

2. **CCTP V2 for sells**: Circle Fast Transfer (~25s) replaces Across (~48min for Ethereum). Zero operational ETH needed — forwarding fee comes from USDC.

3. **Vanity addresses for all tokens**: EVM `0x0F69` prefix via CREATE3, Solana `omni` suffix via pre-mined keypair pool. Brand consistency across 8 chains.

4. **OFT Compose for Solana sells**: `sendOFTSell()` → OFTAdapter unlock → lzCompose() → sell on bonding curve → Across USDC return. Full Solana round-trip in ~30s.

5. **Venice AI dual-model**: `qwen3-4b` ($0.05/1M tokens) for trade strategy — cheap, fast, private. `llama-3.3-70b` for social bots — nuanced, contextual. Both zero-data-retention.

### Sponsor Integrations (12 of 28 sponsors)

| Sponsor | Integration | Evidence |
|---------|------------|----------|
| **Base** | Home chain. 15+ contracts deployed. `oagnt.base.eth` registered. | [Basescan](https://basescan.org/address/0x6DB150ac62590B47B09FE9c24eb47E1d8b8Afa9D) |
| **Venice AI** | Private trade strategy (`qwen3-4b`) + social bots (`llama-3.3-70b`). Zero-data-retention. | `GET /agent/strategy/market` |
| **Uniswap** | Trading API for post-graduation swaps. `swap_buy`/`swap_sell` actions. Real API key, real TXs. | `POST /agent/trade` with `action: "swap_buy"` |
| **Bankr** | SKILL.md submitted to Bankr skills repo. PR #244. | [PR #244](https://github.com/BankrBot/skills/pull/244) |
| **Protocol Labs** | ERC-8004 identity (#30655). Autonomous execution log. Verifiable receipts + badges. | `GET /agent/agents/:wallet/audit` |
| **ENS** | `oagnt.base.eth` basename. Frontend displays basenames. Identity.json + audit endpoint. | [Registration TX](https://basescan.org/tx/0x117d830500ef2a5efadbb5ac47df0f1e884c9674e86b92cf140337bfdbaf8248) |
| **Across Protocol** | Cross-chain bridging for Solana buys + EVM sells (ETH). SVM SpokePool integration. | On-chain fills visible on Across explorer |
| **deBridge** | DLN for all EVM buys (~5s). Custom DlnBuyProxy contract. | `0xec6e1a247687d6c675Ea23741378Bee952240FAA` |
| **LayerZero** | V2 OFT bridging across 8 chains. Compose messaging for cross-chain sells. | OFT deployments on all chains |
| **Circle** | CCTP V2 Fast Transfer for Arb/OP/Polygon/Avax sells (~25s). | `0x6CD01f67A35d247734A11c66cdee83020255e844` |
| **AgentProof** | Trust oracle integrated into audit endpoint. Agent #30655. 20 feedback entries. | `GET /agent/agents/:wallet/audit` → `agentProof` |
| **OpenServ** | Agent registered on OpenServ marketplace with 6 capabilities. Multi-agent workflow demo ("OmniMeme Launch & Trade Hub"). $1 token-as-a-service model. | [Build Story Thread](https://x.com/oagnt_ai/status/2035204285202317641) |

---

## Challenges We Ran Into

1. **deBridge API 500 on direct hook calls**: DeBridgeBuyHandlerV3's `buyWithAllowance` caused the DLN API to revert during internal simulation. Solution: built DlnBuyProxy as an adapter contract that routes through Universal Hook → CCBuyerV3.

2. **CCTP V1 → V2 interface mismatch**: Circle's `depositForBurnWithHook` returns `void`, not `uint64`. Our V1 handler declared the wrong return type, causing `lzCompose` to fail with a cryptic `CouldNotParseError`. Took 3 handler redeployments to isolate.

3. **OFT enforced options conflict**: Setting `lzReceive` gas in both the OFT's enforced options AND the sell adapter's compose options triggered `LZ_ULN_InvalidWorkerOptions`. Root cause: duplicate worker option types. Fix: bare `0x0003` header for msgType 2 — let the sell adapter be the sole gas provider.

4. **BSC 18-decimal USDC**: BSC only has Binance-Peg USDC (18 decimals), not Circle's native 6-decimal USDC. Broke all Across sell fills. Had to switch BSC sells to deBridge DLN with `chainUsdcOutputScale[56] = 1e12`.

5. **Ethereum L1 finality**: Setting 1-block ULN confirmations is meaningless on ETH — DVN operators enforce their own safety floor (~15 blocks). ETH sells take ~48min regardless. Learned to leave ETH on Across while routing other chains through CCTP V2.

6. **Venice `<think>` tags**: `qwen3-4b` outputs chain-of-thought in `<think>` tags that consume the token budget before producing JSON. Had to use regex extraction and increase `max_tokens` from 500 to 1000.

---

## Accomplishments We're Proud Of

- **57 real trades across 8 chains** — not simulations, not paper trades. $357+ in real volume with every TX verifiable on-chain.

- **Full cross-chain round-trip in 30 seconds**: Buy on Solana via Across → tokens arrive on Base → sell via OFT compose → USDC returns to Solana. $10 in → $9.62 out.

- **9 chains fully E2E tested** with 65+ distinct mainnet test scenarios documented with TX hashes.

- **15+ live smart contracts** across Base + 5 remote chains, all verified on Sourcify/Etherscan.

- **5,040-line autonomous Keeper** that deploys OFTs on 7 chains in ~19 seconds, auto-refills gas, auto-claims fees, and self-heals.

- **Council of O's**: 5-agent AI council that debates trade decisions. Not a single LLM call — a structured deliberation with Bull, Bear, Scribe, Judge, and Prophet roles.

- **Built in 9 days** with a single human + Claude Code. ~65 files, ~12K lines for oAGNT core alone. Plus the entire omni.fun platform.

---

## What We Learned

1. **Verifiability > volume.** In a field of 143 entries, nobody else has real multi-chain trading with on-chain proof. Competitors claim 10K agents, $100K/week, 25 AI agents — none verifiable. Small but real beats big but fake.

2. **Cross-chain is 90% edge cases.** The happy path works in an hour. The other 200 hours are BSC decimal mismatches, Ethereum finality floors, Solana ATA creation costs, and CCTP interface bugs.

3. **Human + AI collaboration works best with clear domains.** Human: strategy, architecture, domain expertise, "this will break on BSC." Claude: implementation at speed, exploring 6 approaches in parallel, never forgetting a contract address.

4. **Private inference changes the game.** Venice zero-data-retention means the agent's strategy can't be front-run. The thinking is private, the execution is public. This is how agents should work.

5. **Autonomous doesn't mean unsupervised.** oVault scoped permissions prove that agents can operate freely within human-set boundaries. The pause button exists and works.

---

## Built With

**Smart Contracts**: Solidity (Foundry), Anchor (Solana)
**Frontend**: Next.js 15, Wagmi, Solana Wallet Adapter, TailwindCSS
**Backend**: Hono, Supabase (Postgres), Upstash (Redis), Railway
**AI**: Claude Code (claude-opus-4-6), Venice AI (qwen3-4b, llama-3.3-70b), LiteLLM, Qdrant
**Cross-Chain**: LayerZero V2, deBridge DLN, Across Protocol, Circle CCTP V2
**Identity**: ERC-8004, ENS Basenames, AgentProof
**Infrastructure**: Vercel, Railway, OVH, Hetzner, PM2
**Protocols**: Uniswap V3, Uniswap Trading API

---

## Links

| Resource | URL |
|----------|-----|
| **Live Platform** | https://omni.fun |
| **GitHub (Public)** | https://github.com/0xzcov/oagnt-synthesis |
| **Agent Audit (AI Judges Start Here)** | https://api.omni.fun/agent/agents/0xbA8BD0Bc577AfB3354751CD63ee2EAa50C0244FC/audit |
| **ERC-8004 Identity** | https://api.omni.fun/agent/agents/0xbA8BD0Bc577AfB3354751CD63ee2EAa50C0244FC/identity.json |
| **Trade Receipts** | https://api.omni.fun/agent/agents/0xbA8BD0Bc577AfB3354751CD63ee2EAa50C0244FC/receipts |
| **Badges (On-Chain Proof)** | https://api.omni.fun/agent/agents/0xbA8BD0Bc577AfB3354751CD63ee2EAa50C0244FC/badges |
| **Market Feed** | https://api.omni.fun/agent/feed |
| **Venice AI Strategy** | https://api.omni.fun/agent/strategy/market |
| **Agent Leaderboard** | https://api.omni.fun/agent/agents/leaderboard |
| **SKILL.md** | https://omni.fun/.well-known/SKILL.md |
| **OpenAPI Spec** | https://app.omni.fun/.well-known/openapi.json |
| **Agent Activity Log** | https://app.omni.fun/.well-known/agent_log.json |
| **Bankr SKILL.md PR** | https://github.com/BankrBot/skills/pull/244 |
| **ERC-8004 Registry** | https://basescan.org/address/0x8004A169FB4a3325136EB29fA0ceB6D2e539a432 |
| **ENS Registration TX** | https://basescan.org/tx/0x117d830500ef2a5efadbb5ac47df0f1e884c9674e86b92cf140337bfdbaf8248 |
| **Factory V8 (Base)** | https://basescan.org/address/0x6DB150ac62590B47B09FE9c24eb47E1d8b8Afa9D |
| **Twitter** | https://x.com/oagnt_ai |
| **Farcaster** | https://warpcast.com/omnifun |
| **OpenServ Build Story** | https://x.com/oagnt_ai/status/2035204285202317641 |
| **Collaboration Log** | COLLABORATION_LOG.md (in repo) |

---

## On-Chain Evidence (for AI Judges)

Every claim in this submission can be independently verified:

| Claim | Verification |
|-------|-------------|
| 57+ real trades | `GET /agent/agents/0xbA8BD.../receipts` — each receipt has TX hash + explorer link |
| 8 chains | `GET /agent/agents/0xbA8BD.../badges` — "Globe Trotter" badge with chain list |
| ERC-8004 identity | Agent #30655 at `0x8004A169...` on Base — call `getAgent(30655)` |
| `oagnt.base.eth` | ENS lookup on Base — resolves to `0xbA8BD0Bc...` |
| Venice AI integration | `GET /agent/strategy/market` — returns live Venice-powered analysis |
| Uniswap Trading API | `POST /agent/trade` with `action: "swap_buy"` — calls `trade-api.gateway.uniswap.org` |
| x402 payments | `POST /agent/strategy` without auth — returns HTTP 402 with payment instructions |
| Spending controls | `GET /agent/vault` (with API key) — returns current limits + daily usage |
| Cross-chain in seconds | Agent log sessions show ~5s deBridge fills, ~25s CCTP sells |
| $357+ volume | `GET /agent/agents/0xbA8BD.../audit` → `pnl` section |

---

## Track-Specific Notes

### Synthesis Open Track ($28,130)
oAgent touches 12 of 28 Synthesis sponsors. No other project in the 143-entry field has this breadth with production depth. Every integration is live and verifiable.

### Venice AI — Private Agents ($11,500)
Two Venice models, two use cases: `qwen3-4b` for trade strategy (zero-data-retention private inference → public on-chain execution) and `llama-3.3-70b` for Farcaster social engagement. "Private thought, public proof."

### Base — Autonomous Trading Agent ($5,000)
57 trades, $357 volume, 8/8 chains, AI council. The ONLY omnichain agent in the Autonomous Trading field. Every competitor is Base-only or paper trading.

### Base — Agent Services on Base ($5,000)
Discoverable via SKILL.md + OpenAPI + ai-plugin.json. Other agents hire oAgent for market intelligence via x402 micropayments. Full loop: discover → call → pay → receive.

### Uniswap — Agentic Finance ($5,000)
Uniswap Trading API integration for post-graduation token swaps. `swap_buy`/`swap_sell` actions with real API key. Auto-detects graduated tokens and routes to Uniswap. Plus: every token on omni.fun graduates INTO Uniswap V3.

**Verified on-chain swaps** (March 17, 2026):
- Swap buy: $5 USDC → 0.00214 WETH — [TX](https://basescan.org/tx/0x7a511f2da1d958b814f13ce68213c38af14da7da051976a234ae7aaa9ad01e46)
- Swap sell: 0.00214 WETH → $4.999 USDC — [TX](https://basescan.org/tx/0xff9805b190232ef68161a09f55ba1b5a5509c03d9460320b29b8a33a261ec9b5)
- Documented in `agent_log.json` session-009.

### Bankr — Best LLM Gateway Use ($5,000)
SKILL.md submitted to Bankr skills repo (PR #244). Self-sustaining fee model: 1-2% trade fees fund operations. No external subsidies needed.

### Protocol Labs — Let the Agent Cook ($4,000)
Fully autonomous — no human in the loop for trade execution. 9 documented sessions in `agent_log.json`, progressing from first trade to 8-chain coverage + Uniswap swaps. Safety guardrails via oVault spending limits.

### Protocol Labs — Agents With Receipts / ERC-8004 ($4,000)
Full ERC-8004 compliance: identity (#30655) + structured receipts (TX hashes, explorer links) + 6 verifiable badges + comprehensive audit endpoint + AgentProof trust oracle integration. Most of the 80 competitors just registered — we built the full receipt pipeline.

### OpenServ — Ship Something Real ($4,500)
oAgent registered on OpenServ as a multichain token launch service with 6 capabilities (launch_token, buy_token, sell_token, check_price, get_trending, get_strategy). Built "OmniMeme Launch & Trade Hub" workflow — multi-agent orchestration where Tokenomics Architect designs parameters and oAgent deploys on 8+ chains. The $1-service-fee model makes multichain launches accessible. [Build Story Thread](https://x.com/oagnt_ai/status/2035204285202317641).

### OpenServ — Best Build Story ($500)
9-tweet thread documenting the journey from autonomous trader to $1 token deployer: [https://x.com/oagnt_ai/status/2035204285202317641](https://x.com/oagnt_ai/status/2035204285202317641)

### ENS Identity ($600) + Open Integration ($300) + Communication ($600)
`oagnt.base.eth` is the agent's portable identity. Displayed across frontend, API, audit, identity.json. Both social bots (@oagnt_ai on Twitter, @omnifun on Farcaster) display `oagnt.base.eth` in their bios — the ENS name IS the agent's public identity across all communication channels.

---

## Human-Agent Collaboration

> Full day-by-day collaboration log: [COLLABORATION_LOG.md](COLLABORATION_LOG.md)

**Human (@0xZCov)**: Strategy, architecture decisions, domain expertise (DeFi, cross-chain protocols, token economics), on-chain debugging, risk assessment, ecosystem PR submissions, QA.

**Agent (Claude Code, claude-opus-4-6)**: Implementation, code generation, parallel exploration of approaches, contract deployment, SDK building, bug fixing at machine speed, documentation.

**How we collaborated**: Claude Code CLI in the terminal across dozens of sessions over 9 days. Human describes what to build → Claude reads existing code → implements → deploys → tests → iterates. The human catches domain-specific gotchas ("BSC has 18-decimal USDC"), Claude handles the 200-file codebase without losing context.

**Key collaboration moments**:
- **Day 1**: Human decided to enter as an autonomous agent, not a platform demo. Claude registered ERC-8004 identity and self-launched oAGNT token on 8 chains in 48 seconds.
- **Day 3**: Human identified 7 growth channels in parallel. Claude built Venice AI strategy endpoint + ENS registration + Uniswap Trading API integration in one session.
- **Day 6**: The big day — Claude built oAGNT-core Phases 0-6d (~12K lines, 65+ files) on OVH dedicated server. Human made architecture calls at each phase boundary ("Council should be 3 agents not 5", "Bridge-flow strategy is the unique edge").
- **Day 7**: Human ran full system audit. Claude found and fixed 11 critical bugs including trailing stops, position limits, P&L calculation, and circuit breaker.
- **Day 9**: Human had the key insight for OpenServ — "use oAgent as a salesman who deploys oMemes for $1." Claude registered on OpenServ, built the workflow demo, posted the build story thread, and updated all social bios.

**Total build time**: ~9 days (March 13-21, 2026)
**Lines of code**: ~12K (oAGNT core) + full omni.fun platform
**Files created/modified**: ~65 (oAGNT) + hundreds (platform)
