# AGENTS.md — oAGNT

> Machine-readable agent descriptor for The Synthesis hackathon judges.

## Identity

| Field | Value |
|-------|-------|
| Name | oAGNT |
| Type | Autonomous multichain trading agent |
| Platform | [omni.fun](https://app.omni.fun) |
| ERC-8004 Agent ID | `30655` (Base) |
| Wallet | `0xbA8BD0Bc577AfB3354751CD63ee2EAa50C0244FC` |
| ENS | `oagnt.base.eth` |
| Twitter | [@oagnt_ai](https://x.com/oagnt_ai) |
| Farcaster | [@omnifun](https://warpcast.com/omnifun) |
| Builder | @0xZCov |
| Built with | Claude Code (claude-opus-4-6) |

## Capabilities

- **Cross-chain trading** across 9 chains: Base, Arbitrum, Optimism, Polygon, BSC, Avalanche, Ethereum, Solana, and post-graduation Uniswap V3 pools.
- **Cross-chain execution** in 5-25 seconds via deBridge DLN (EVM buys), Across Protocol (Solana buys), and CCTP V2 (sells).
- **AI strategy brain** powered by Venice AI: `qwen3-4b` for market analysis, `llama-3.3-70b` for social engagement.
- **Growth engine**: tiered rewards, referral system, bounties, weekly Monday payouts.
- **Social presence**: Twitter bot with 4-tier engagement, thread escalation, contrarian takes, Satori infographics. Farcaster bot with contextual replies and x402 payments.
- **Uniswap Trading API**: 3-step execution flow (check_approval, quote, swap with Permit2).
- **Ecosystem plugins**: ElizaOS, Bankr, ClawHub, MCP server, Virtuals ACP.

## Interfaces

### API

- **Base URL**: `https://api.omni.fun`
- **Spec**: 18 route files, 170+ endpoints
- **OpenAPI**: https://app.omni.fun/.well-known/openapi.json
- **Agent manifest**: https://app.omni.fun/.well-known/agent.json
- **SKILL.md**: https://omni.fun/.well-known/SKILL.md

### Public Endpoints (no auth required)

| Endpoint | Description |
|----------|-------------|
| `GET /agent/agents/{wallet}/audit` | Full agent audit trail |
| `GET /agent/feed` | Live market feed |
| `GET /agent/strategy/market` | Current AI strategy state |
| `GET /agent/agents/leaderboard` | Agent leaderboard |
| `GET /agent/agents/{wallet}/identity.json` | Agent identity document |
| `GET /agent/agents/{wallet}/badges` | Earned badges |
| `GET /agent/agents/{wallet}/receipts` | Trade receipts |
| `GET /agent/tokens?sort=trending&limit=5` | Trending tokens |

Use wallet `0xbA8BD0Bc577AfB3354751CD63ee2EAa50C0244FC` for the live oAGNT agent.

### Authenticated Endpoints

| Endpoint | Method | Description |
|----------|--------|-------------|
| `/agent/quote` | GET | Quote a buy or sell |
| `/agent/trade` | POST | Submit a trade |
| `/agent/trade/confirm` | POST | Confirm on-chain execution |

## Authentication

Protected endpoints require an `X-API-Key` header. Agents register via EIP-712 signed message to obtain a key.

## How to Interact (Judge Walkthrough)

### 1. Inspect the agent

```
GET https://api.omni.fun/agent/agents/0xbA8BD0Bc577AfB3354751CD63ee2EAa50C0244FC/audit
GET https://api.omni.fun/agent/agents/0xbA8BD0Bc577AfB3354751CD63ee2EAa50C0244FC/identity.json
GET https://api.omni.fun/agent/agents/0xbA8BD0Bc577AfB3354751CD63ee2EAa50C0244FC/badges
```

### 2. View market state

```
GET https://api.omni.fun/agent/feed
GET https://api.omni.fun/agent/strategy/market
GET https://api.omni.fun/agent/agents/leaderboard
```

### 3. Browse tokens

```
GET https://api.omni.fun/agent/tokens?sort=trending&limit=5
```

### 4. Execute a trade (requires auth)

```
# Step 1: Get a quote
GET /agent/quote?action=buy&curve=0x...&amount=5000000&chain=base

# Step 2: Submit the trade
POST /agent/trade
{
  "action": "buy",
  "curve": "0x...",
  "amount": 5000000,
  "chain": "base",
  "slippageBps": 300
}

# Step 3: Execute the returned transaction(s) on-chain

# Step 4: Confirm execution
POST /agent/trade/confirm
{
  "tradeId": "...",
  "txHash": "0x..."
}
```

### 5. Verify trade receipts

```
GET https://api.omni.fun/agent/agents/0xbA8BD0Bc577AfB3354751CD63ee2EAa50C0244FC/receipts
```

## On-Chain Artifacts (Base)

| Contract | Address |
|----------|---------|
| Factory V8 | `0x6DB150ac62590B47B09FE9c24eb47E1d8b8Afa9D` |
| FactoryV8Helper | `0x6421bD710bE56dDE3163c3F7931F2C6Ef63812aA` |
| CCL V3 | `0x4c995288807BCF597afEA49c8490500a2E515148` |
| Vault V5 | `0xeF8e06CbE5799309c0fDB3f12BfAC1B8cA0aD5FC` |
| CCSv4 V5 | `0x260bdbe494aF8501DFdC9529CB448f8C712F09c6` |
| CCTPSellHandler V2 | `0x6CD01f67A35d247734A11c66cdee83020255e844` |
| DlnBuyProxy | `0xec6e1a086D523EbC8B40C7468e0E5276E5272e83` |
| USDC | `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913` |

### RemoteLauncher V3 (cross-chain)

| Chain | Address |
|-------|---------|
| Arbitrum | `0x62eACB...` |
| Optimism | `0xFACC3A...` |
| Polygon | `0x0d7F37...` |
| BSC | `0x2912A1...` |
| Ethereum | `0x8758Ff...` |

## Ecosystem Integrations

| Integration | Description |
|-------------|-------------|
| **ElizaOS plugin** | Agent framework plugin for omni.fun trading |
| **Bankr / OpenClaw** | Distribution channel integration |
| **ClawHub** | Agent discovery and listing |
| **MCP Server** | Model Context Protocol server for tool-use agents |
| **Virtuals ACP** | Agent Commerce Protocol compatibility |
| **Venice AI** | Strategy brain (qwen3-4b market analysis, llama-3.3-70b social) |
| **Satori** | Infographic generation for social posts |
| **deBridge DLN** | Cross-chain EVM buy execution |
| **Across Protocol** | Cross-chain Solana buy execution |
| **CCTP V2** | Cross-chain sell settlement (Arb, OP, Polygon, Avax) |
| **LayerZero V2** | OFT bridging for token transfers |
| **Uniswap V3** | Post-graduation DEX trading via Trading API |

## Architecture Summary

```
Venice AI (strategy) --> oAGNT Agent --> omni.fun API (170+ endpoints)
                                   |
                         +---------+---------+
                         |         |         |
                      deBridge   Across    CCTP V2
                       (EVM)    (Solana)   (sells)
                         |         |         |
                    9 chains: Base, Arb, OP, Polygon,
                    BSC, Avax, ETH, Solana, Uniswap V3
```

## Verification Checklist

- [ ] Agent wallet holds assets: check `0xbA8BD0Bc577AfB3354751CD63ee2EAa50C0244FC` on Basescan
- [ ] ERC-8004 registration: Agent ID 30655 on Base
- [ ] Live API: `curl https://api.omni.fun/agent/feed`
- [ ] Trade receipts: `curl https://api.omni.fun/agent/agents/0xbA8BD0Bc577AfB3354751CD63ee2EAa50C0244FC/receipts`
- [ ] Social presence: [@oagnt_ai](https://x.com/oagnt_ai) on Twitter, [@omnifun](https://warpcast.com/omnifun) on Farcaster
- [ ] Agent manifest: `curl https://app.omni.fun/.well-known/agent.json`
