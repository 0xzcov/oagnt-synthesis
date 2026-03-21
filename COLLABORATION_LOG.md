# Human-Agent Collaboration Log — oAgent × Synthesis Hackathon

**Human**: @0xZCov (product direction, architecture decisions, QA, deployment)
**Agent**: Claude Code (implementation, debugging, research, documentation)
**Period**: March 13–21, 2026 (9 days, hackathon deadline March 22)

> This is not a chat transcript — we worked across dozens of sessions, often resetting context to stay within limits. This log captures the real decisions, who made them, and the evidence trail.

---

## Day 1 — March 13: Identity + Token Genesis

**Human decided**: Enter Synthesis as an autonomous trading agent, not just a platform demo. Register ERC-8004 identity first — everything else builds on that.

**Agent executed**:
- Registered ERC-8004 Identity #30655 on Base — TX: `0xc2ee9811...`
- Self-launched oAGNT token via OmniLaunchFactoryV8 — TX: `0x526506a5...`
  - Vanity address: `0x0f6942...` (`0x0F69` prefix)
  - Keeper auto-deployed OFTs on 8 chains in 48 seconds
- Set up `identity.json`, `SKILL.md`, `openapi.json` for agent discovery

**Key tension**: Human wanted to enter 14 tracks. Agent flagged that spreading too thin risks winning nothing. Human overruled — "small but real beats big but fake" became the thesis.

---

## Day 2 — March 14: First Trades + Track Strategy

**Human decided**: Prove the agent can trade for real. Empty bonding curves look fake — seed them.

**Agent executed**:
- Venice AI (`qwen3-4b`) consulted for seed buy sizing — recommended $14.77
- First trade: $14.77 USDC → 2,870,000 oAGNT — TX: `0x6c981c38...`
- Follow-up validation trade: $4.92 USDC — TX: `0xaafd4457...`
- Published `agent_log.json` session-002 with trade receipts

**Agent researched**: Mapped all 28 sponsor tracks, identified 14 we could credibly enter, estimated $75.2K addressable prize pool. Human approved the priority matrix.

---

## Day 3 — March 15: Venice AI + ENS + Ecosystem PRs

**Human decided**: Three parallel tracks today — AI inference (Venice), identity (ENS Basenames), and growth distribution (GitHub PRs to agent directories).

**Agent built**:
- **Venice AI strategy endpoint** — `api/src/lib/venice.ts` + `api/src/routes/agent/strategy.ts`
  - Public: `GET /agent/strategy/market` (60s cache, qwen3-4b)
  - Authenticated: `POST /agent/strategy` (agent-scoped, x402 paywall)
  - Handles qwen3-4b's `<think>` tag output via regex extraction

- **ENS Basename** — Registered `oagnt.base.eth` on Base L2
  - TX: `0x117d8305...` (UpgradeableRegistrarController, ~0.001 ETH)
  - Frontend updated: token cards show `oagnt.base.eth` instead of truncated hex
  - 4 components updated: `data.ts`, `TokenContent.tsx`, `TokenHeader.tsx`, `CreatorBadge.tsx`

- **Uniswap Trading API** — `swap_buy`/`swap_sell` for graduated tokens
  - Auto-detects graduated tokens via quote endpoint
  - Uniswap AI skill installed

**Human submitted** (agent prepared content, human clicked submit):
- Bankr skills PR #244
- awesome-mcp-servers PR #3260
- awesome-ai-agents PRs (#468, #123)
- ElizaOS plugin registry PR #296
- ClawHub publish: `omnifun@1.0.0` (ID: `k97ag7n4c5hcpp6bq0c1sf964582ywmr`)
- Glama.ai MCP listing

---

## Days 4–5 — March 16–17: Social Bots + Mobile Polish

**Human decided**: Dual social identity — Twitter for analytical content, Farcaster for community. Both LLM-powered via Venice AI. Also: the frontend needs to work on phones.

**Agent built**:

**Farcaster Bot** (`scripts/farcaster-bot.mjs`, ~600 lines):
- Venice AI `llama-3.3-70b` generates unique replies per cast
- 111-keyword relevance filter gates engagement (no spam)
- x402 payment protocol ($0.01/hub write via Neynar)
- 20 target accounts (dwr, vitalik.eth, barmstrong, base, etc.)
- 6 channels (/base, /onchain, /defi, /founders, /ethereum, /memes)
- Deployed on Hetzner VPS via pm2

**Twitter Bot** (`bots/twitter/`, ~3,000 lines TypeScript):
- 4-tier engagement: T1 direct replies, T2 quote tweets, T3 follow, T4 bulk follow
- Thread escalation for high-priority signals (priority >= 8)
- Narrative arcs: 14 topic patterns for content continuity
- Contrarian takes at 10:00 + 20:00 UTC
- Mutual engagement tracking (7-day decay, 0-200 boost)
- Deployed on OVH VPS, `DRY_RUN=false`

**Mobile responsive overhaul**: `useIsMobile()` hook at 768px, all v1+v7 components updated.

**Human tested** on iPhone, caught 3 layout bugs. Agent fixed all three.

---

## Day 6 — March 18: oAGNT-Core Full Build (The Big Day)

**Human decided**: Build the autonomous trading core as a standalone system. Procured OVH RISE-S bare metal server (Beauharnois, Canada, €64.99/mo). This was the largest single-day build.

**Agent built Phases 0–6d** (~12,000 lines, 65+ files):

- **Phase 0**: Docker stack (Qdrant, LiteLLM, Redis, Prometheus, Grafana)
- **Phase 1**: Data ingestion — 11 sources (DeFi Llama, LZ Scan, Wormhole, Pyth, CryptoPanic, GoPlus, etc.) + social intelligence layer (voice system, engagement tiers)
- **Phase 2**: Real-time perception — Pyth SSE price streams, whale monitor ($250K+ transfers), token monitor (new launches + GoPlus checks)
- **Phase 3**: Trading brain — ReAct reasoning loop, risk manager (5% max position, Kelly sizing, drawdown breaker), trade cycle with SimEngine
- **Phase 4**: 76-token universe across 7 chains, price analytics (RSI, z-score, momentum), 4 strategies (momentum, mean-reversion, bridge-flow, whale-follow)
- **Phase 5**: Learning loop — found and fixed 5 critical bugs (price estimation, whale-follow pricing, corrupted Qdrant records, missing funding rate sim, silent failures)
- **Phase 6a**: LiteLLM multi-model routing (7 tiers: Groq, Cerebras, Together, Venice, Claude)
- **Phase 6b**: Oracle (deterministic briefings, ~50ms) + Scribe (4 parallel Qdrant queries, ~400-800ms)
- **Phase 6c**: Council of O's — 3-agent deliberation (Bull + Bear parallel → Judge sequential, 1.8–2.5s total)
- **Phase 6d**: Polymarket CLOB integration (authenticated trading, GTC limit orders)

**Human's role**: Architecture decisions at each phase boundary. "Council should be 3 agents not 5." "Skip Hyperliquid for now, focus on Polymarket." "Bridge-flow strategy is the unique edge — prioritize it." Agent executed each directive.

---

## Day 7 — March 19: Council Tuning + Audit + 11 Critical Fixes

**Human decided**: Full system audit before submission. "If a judge runs the audit endpoint and sees broken data, we lose."

**Agent found and fixed 11 issues**:
1. Trailing stop (replaces naive 4h force-close)
2. Position limit uses `activePositions.size` not stale state
3. `sizeUsd` tracking across all position types
4. Polymarket `tokenId` extraction from nested metadata
5. Exit-check merged into trade-cycle mutex (race condition fix)
6. Reflexion P&L calculation (was inflating by 1000x)
7. Opposing position guard (blocks simultaneous long+short)
8. `guarded()` error alerting with 30min dedup
9. Circuit breaker (5 consecutive losses → 2h cooldown)

**Agent also fixed hackathon gaps**:
- P&L summary added to audit endpoint (no auth required)
- Venice multi-model documentation in identity.json
- HTTP 402 + x402 body on unauthenticated strategy POST
- AgentProof Trust Oracle integrated (Agent ID 30655, 20 feedback entries)
- Source chain mislabeling bug fixed (Arb/BSC trades showing as "SOL → Base")
- oAGNT cross-chain sells: Arb $32.80, Polygon $33.33, OP $14.24, BSC $23.56 (~$104 recovered)

**Human verified** each fix on production. "The reflexion P&L was showing $315 profit on a $30 trade — that would destroy credibility with judges."

---

## Day 8 — March 20: Strategy Engine (72-Hour Paper Trading)

**Human decided**: We need quantitative evidence beyond just "57 trades." Build a strategy backtesting engine for Avantis zero-fee perps, start a 72-hour paper trading run.

**Agent built** (`src/strategies/strategy-engine.ts`, ~970 lines):
- 106 parallel tracks: 6 strategies × 3 assets × 4 timeframes × multiple leverages
- Strategies: consec5_vol, consec_reversal5, rsi_bb_combo, sell_pressure_rsi, rsi_macd, straddle
- Council integration: signals processed via Bull/Bear/Judge pipeline
- MAE/MFE tracking for SL/TP optimization
- ZFP sliding fee model (15% at ≤5% ROI → 2.5% at 50%+)

Started paper trading at ~23:00 UTC. Data collecting to `strategy-engine-log.csv`.

---

## Day 9 — March 21: Submission Prep + Final Polish

**Human decided**: Write SUBMISSION.md, register on OpenServ, update social bios for ENS Communication track.

**Agent executed**:
- Wrote SUBMISSION.md (problem statement, architecture, track-specific evidence)
- Registered oAgent on OpenServ platform (workflow demo with Tokenomics Architect)
- Updated Twitter bio: `oagnt.base.eth | autonomous omnichain intelligence...`
- Updated Farcaster bio: `oagnt.base.eth | One launch. One LP. 9 chains...`
- Built this collaboration log

**Human's key insight** (OpenServ): "Use oAgent as a salesman — he deploys oMemes for users for $1 while the platform charges $29." This reframed the entire OpenServ submission from "platform demo" to "agent-as-a-service."

---

## Evidence Summary

| Category | Count | Verification |
|----------|-------|-------------|
| On-chain trades | 57 | `agent_log.json` with TX hashes |
| Chains tested | 8/8 | Base, Arb, OP, Polygon, BSC, ETH, Avax, Solana |
| Trading volume | $357.27 | Verifiable on-chain |
| Code written | ~12K+ lines | 65+ files in oAGNT-core |
| LLM providers | 4 | Groq, Together AI, Venice, Claude |
| Council latency | 1.8–2.5s | Bull+Bear parallel → Judge |
| Strategy tracks | 106 | 72h paper trading run |
| Ecosystem PRs | 7+ | Bankr, ElizaOS, awesome-*, ClawHub, Glama |
| Social bots | 2 | @oagnt_ai (Twitter), @omnifun (Farcaster) |
| ERC-8004 ID | #30655 | `0xc2ee9811...` |
| ENS | oagnt.base.eth | `0x117d8305...` |

### Verification Endpoints
- Audit: `https://api.omni.fun/agent/agents/0xbA8BD0Bc577AfB3354751CD63ee2EAa50C0244FC/audit`
- Identity: `https://api.omni.fun/agent/agents/0xbA8BD0Bc577AfB3354751CD63ee2EAa50C0244FC/identity.json`
- Receipts: `https://api.omni.fun/agent/agents/0xbA8BD0Bc577AfB3354751CD63ee2EAa50C0244FC/receipts`
- Strategy: `https://api.omni.fun/agent/strategy/market`
- SKILL.md: `https://omni.fun/.well-known/SKILL.md`
- Agent Log: `https://omni.fun/.well-known/agent_log.json`
- Twitter: `https://x.com/oagnt_ai`
- Farcaster: `https://warpcast.com/omnifun`
