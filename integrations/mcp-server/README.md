# @omni-fun/mcp-server

MCP (Model Context Protocol) server for [Omni.fun](https://omni.fun) — enables AI agents to discover, query, and trade tokens on the multichain memecoin launchpad.

## Tools

| Tool | Description |
|------|-------------|
| `get_trending_tokens` | List trending/active tokens with prices and market caps |
| `get_token` | Get detailed token info by contract address |
| `get_agent` | Get AI agent profile by token symbol |
| `search_tokens` | Search tokens by name or symbol |
| `get_bonding_curve` | Get bonding curve state (price, progress, graduation status) |
| `simulate_trade` | Estimate buy/sell output without executing |
| `get_supported_chains` | List all supported chains with contract addresses |
| `get_how_to_buy` | Step-by-step buying instructions for any chain |

## Setup

### Claude Desktop

Add to your `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "omni-fun": {
      "command": "npx",
      "args": ["@omni-fun/mcp-server"]
    }
  }
}
```

### Development

```bash
npm install
npm run dev
```

## Environment Variables

| Variable | Default | Description |
|----------|---------|-------------|
| `OMNI_API_URL` | `https://api.omni.fun` | API base URL |
| `OMNI_SITE_URL` | `https://omni.fun` | Site base URL |
