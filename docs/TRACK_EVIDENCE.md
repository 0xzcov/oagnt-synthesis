# Track Evidence — The Synthesis Hackathon

## Track 1: Open Track ($14,059)

**What we built**: oAGNT — an autonomous omnichain trading agent platform with 170+ API endpoints, 9-chain support (7 EVM + Solana), and full agent lifecycle (register → trade → earn → claim).

| Evidence | Link |
|----------|------|
| Agent Audit | `https://api.omni.fun/agent/agents/0xbA8BD0Bc577AfB3354751CD63ee2EAa50C0244FC/audit` |
| SKILL.md | `https://omni.fun/.well-known/SKILL.md` |
| OpenAPI Spec | `https://app.omni.fun/.well-known/openapi.json` |
| Agent Leaderboard | `https://api.omni.fun/agent/agents/leaderboard` |
| Market Feed | `https://api.omni.fun/agent/feed` |

---

## Track 2: Agents With Receipts / ERC-8004 ($4,004)

**What we built**: ERC-8004 agent identity with verifiable badges, structured trade receipts, and comprehensive audit endpoint.

| Evidence | Link |
|----------|------|
| Agent ID | 30655 on Base |
| Registration TX | `0xc2ee9811c06eeb5410e2a9cd0ecbb9a0f60aa38d50b049da978898c1cdd8ebe0` |
| Identity JSON | `https://api.omni.fun/agent/agents/0xbA8BD.../identity.json` |
| Badges | `https://api.omni.fun/agent/agents/0xbA8BD.../badges` |
| Receipts | `https://api.omni.fun/agent/agents/0xbA8BD.../receipts` |

---

## Track 3: Let the Agent Cook ($4,000)

**What we built**: Autonomous trading across 9 chains with cross-chain buy/sell/bridge operations.

| Evidence | Link |
|----------|------|
| Cross-chain buy (Arb→Base) | DeBridge DLN fill, ~7s |
| Cross-chain buy (BSC→Base) | NativeBuyAdapterV2 BNB swap |
| Solana round-trip | $10 buy → 1.75M tokens → sell → $9.62 USDC (~30s) |
| OFT bridges | 9 chains, vanity addresses (`0x0F69` EVM, `omni` Solana) |

---

## Track 4: Agents that Pay ($1,500)

**What we built**: oVault scoped spending permissions + x402 payment protocol for Farcaster hub writes.

| Evidence | Link |
|----------|------|
| Vault API | `POST /agent/vault/approve`, `GET /agent/vault/status` |
| x402 Farcaster | $0.01 USDC per hub write via Neynar |
| Farcaster Pro | TierRegistry purchase TX on Base (~$9.86 USDC) |

---

## Track 5: Agentic Finance / Uniswap ($5,000)

**What we built**: Full Uniswap Trading API integration with Developer Platform API key, Permit2 signing, and real mainnet swaps.

| Evidence | Link |
|----------|------|
| Swap 1 (USDC→WETH) | [`0x7a511f2da1d958b814f13ce68213c38af14da7da051976a234ae7aaa9ad01e46`](https://basescan.org/tx/0x7a511f2da1d958b814f13ce68213c38af14da7da051976a234ae7aaa9ad01e46) |
| Swap 2 (WETH→USDC) | [`0xff9805b190232ef68161a09f55ba1b5a5509c03d9460320b29b8a33a261ec9b5`](https://basescan.org/tx/0xff9805b190232ef68161a09f55ba1b5a5509c03d9460320b29b8a33a261ec9b5) |
| Integration code | `api/lib/uniswap.ts` |
| Swap proof script | `scripts/uniswap-swap-proof.mjs` |
| Uniswap AI Skill | `swap-integration` from `uniswap/uniswap-ai` installed |
| API Key | Uniswap Developer Platform (`x-api-key` header) |
| Router | `0x6fF5693b99212Da76ad316178A184AB56D299b43` (Universal Router, Base) |
| Permit2 | EIP-712 typed data signed for both swaps |

**Flow**: `check_approval` → `quote` (CLASSIC routing) → Permit2 sign → `swap` → submit TX

---

## Track 6: Venice AI ($11,500)

**What we built**: Triple Venice AI integration — private strategy brain, Farcaster social bot, and Twitter intelligence bot.

| Integration | Model | Evidence |
|-------------|-------|----------|
| Strategy brain | `qwen3-4b` | `GET https://api.omni.fun/agent/strategy/market` |
| Farcaster bot | `llama-3.3-70b` | `farcaster-bot/farcaster-bot.mjs`, @omnifun on Warpcast |
| Twitter bot | `llama-3.3-70b` | `twitter-agent/`, @oagnt_ai on Twitter |

All three use Venice API (`api.venice.ai/api/v1`) with zero-data-retention policy.

---

## Track 7: Bankr LLM Gateway ($5,000)

| Evidence | Link |
|----------|------|
| Bankr Skill PR | PR #244 on `BankrBot/skills` |
| SKILL.md | `integrations/bankr-skill/SKILL.md` |

---

## Track 8: ENS Identity ($400)

| Evidence | Link |
|----------|------|
| Basename | `oagnt.base.eth` |
| Registration TX | [`0x117d830500ef2a5efadbb5ac47df0f1e884c9674e86b92cf140337bfdbaf8248`](https://basescan.org/tx/0x117d830500ef2a5efadbb5ac47df0f1e884c9674e86b92cf140337bfdbaf8248) |
| Controller | `0xa7d2607c6BD39Ae9521e514026CBB078405ab322` (UpgradeableRegistrarController) |
| Identity JSON | Includes `basename: "oagnt.base.eth"` field |

---

## Additional Distribution Evidence

| Channel | Status | Evidence |
|---------|--------|---------|
| ElizaOS plugin | PR #296 on `elizaos-plugins/registry` | `integrations/elizaos-plugin/` |
| ClawHub | Published `omnifun@1.0.0` | `integrations/openclaw-skill/` |
| MCP servers | PR #3260 on `punkpeye/awesome-mcp-servers` | `integrations/mcp-server/` |
| Virtuals ACP | Deployed worker on Railway | oAGNT visible on agdp.io |
| Glama.ai | Submitted `mcp-omnifun` | Pending review |
