/**
 * venice.ts — Venice AI client for private inference
 *
 * Thin wrapper around OpenAI SDK pointing at Venice's API.
 * Zero-data-retention: Venice never stores prompts or responses.
 * Used by /agent/strategy endpoints for market analysis.
 */

import OpenAI from 'openai';

const venice = new OpenAI({
  apiKey: process.env.VENICE_API_KEY || '',
  baseURL: 'https://api.venice.ai/api/v1',
});

const SYSTEM_PROMPT = `You are oAgent's private strategy brain on omni.fun, a multichain memecoin launchpad.
You analyze market data and provide trading recommendations. Be concise and actionable.
Your analysis is private (Venice zero-data-retention) — no one sees your reasoning except the requesting agent.

When analyzing tokens, consider:
- Velocity score (weighted: 3x 1h volume + 2x 6h volume + 24h volume) — higher = more momentum
- Progress toward $69K graduation (higher = closer to Uniswap V3 migration, potential liquidity event)
- Holder count and trade frequency — more holders = more distributed, less rug risk
- Whether the token is agent-launched (higher signal in this ecosystem)
- Cross-chain activity patterns — tokens with multi-chain volume show broader interest

Output a JSON object with these fields:
- signal: "BUY" | "SELL" | "HOLD"
- confidence: number 0-1
- token: token address if recommending a specific token, null otherwise
- reasoning: 1-2 sentence explanation
- risk: "LOW" | "MEDIUM" | "HIGH"
- privacy_notice: "This analysis was generated privately via Venice AI with zero data retention. No training data was collected."

Always include the privacy_notice field in every response.`;

const MODEL = 'qwen3-4b'; // $0.05/1M tokens

export async function analyzeMarket(feedData: any): Promise<any> {
  const response = await venice.chat.completions.create({
    model: MODEL,
    messages: [
      { role: 'system', content: SYSTEM_PROMPT },
      {
        role: 'user',
        content: `Analyze this market data and recommend a trading action:\n${JSON.stringify(feedData, null, 2)}`,
      },
    ],
    temperature: 0.3,
    max_tokens: 1000,
  });

  const content = response.choices[0]?.message?.content || '';
  return parseVeniceResponse(content);
}

export async function analyzeWithContext(feedData: any, agentContext: string): Promise<any> {
  const response = await venice.chat.completions.create({
    model: MODEL,
    messages: [
      { role: 'system', content: SYSTEM_PROMPT },
      {
        role: 'user',
        content: `Agent context: ${agentContext}\n\nMarket data:\n${JSON.stringify(feedData, null, 2)}\n\nProvide a personalized trading recommendation.`,
      },
    ],
    temperature: 0.3,
    max_tokens: 1000,
  });

  const content = response.choices[0]?.message?.content || '';
  return parseVeniceResponse(content);
}

function parseVeniceResponse(content: string): any {
  // Try to extract JSON from the response (Venice may wrap in markdown code blocks)
  const jsonMatch = content.match(/\{[\s\S]*\}/);
  if (jsonMatch) {
    try {
      const parsed = JSON.parse(jsonMatch[0]);
      // Ensure privacy notice is always present
      if (!parsed.privacy_notice) {
        parsed.privacy_notice =
          'This analysis was generated privately via Venice AI with zero data retention. No training data was collected.';
      }
      return parsed;
    } catch {
      // Fall through to default
    }
  }

  return {
    signal: 'HOLD',
    confidence: 0,
    token: null,
    reasoning: content || 'Unable to parse Venice response',
    risk: 'HIGH',
    privacy_notice:
      'This analysis was generated privately via Venice AI with zero data retention. No training data was collected.',
  };
}

export { venice };
