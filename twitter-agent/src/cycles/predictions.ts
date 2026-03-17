import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { pullAllData } from './pulse.js';
import { generateTweet } from '../voice/venice.js';
import { postThread } from '../twitter/post.js';
import { alertTelegram } from '../monitoring.js';
import type { ChainSnapshot } from '../data/types.js';
import OpenAI from 'openai';
import { config } from '../config.js';
import { SYSTEM_PROMPT } from '../voice/personality.js';
import { getRecentTweetTexts } from '../voice/history.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PREDICTIONS_FILE = path.resolve(__dirname, '../../data/predictions.json');

export interface Prediction {
  id: string;
  text: string;
  metric: string;
  threshold: number;
  direction: 'above' | 'below' | 'exists';
  snapshotAtCreation: {
    crossChainVolume24h: number;
    protocolRoutedPercent: number;
    lzMessages24h: number;
    baseAsSource: number;
    baseAsDest: number;
  };
  madeAt: string;
  resolveAt: string;
  result?: {
    actual: number | boolean;
    correct: boolean;
    commentary: string;
  };
}

function loadPredictions(): Prediction[] {
  if (fs.existsSync(PREDICTIONS_FILE)) {
    return JSON.parse(fs.readFileSync(PREDICTIONS_FILE, 'utf-8'));
  }
  return [];
}

function savePredictions(preds: Prediction[]) {
  const dir = path.dirname(PREDICTIONS_FILE);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(PREDICTIONS_FILE, JSON.stringify(preds, null, 2));
}

export function getUnresolvedPredictions(): Prediction[] {
  return loadPredictions().filter(p => !p.result);
}

export function getLastWeekPredictions(): Prediction[] {
  const weekAgo = new Date(Date.now() - 7 * 24 * 3600_000).toISOString();
  return loadPredictions().filter(p => p.madeAt >= weekAgo);
}

const venice = new OpenAI({
  apiKey: config.venice.apiKey,
  baseURL: config.venice.baseURL,
});

export async function runMondayPredictions() {
  console.log(`[predictions] ${new Date().toISOString()} — Generating weekly predictions...`);

  try {
    const snapshot = await pullAllData();
    const nextSunday = new Date();
    nextSunday.setDate(nextSunday.getDate() + (7 - nextSunday.getUTCDay()) % 7 || 7);

    const dataContext = [
      `Current cross-chain volume (24h): $${(snapshot.totals.crossChainVolume24h / 1e6).toFixed(1)}M`,
      `Protocol-routed: ${snapshot.totals.protocolRoutedPercent.toFixed(1)}%`,
      `LayerZero messages (24h): ${snapshot.layerzero.totalMessages24h}`,
      `Base as source: ${snapshot.layerzero.baseAsSource}, as destination: ${snapshot.layerzero.baseAsDest}`,
      `Top OApps: ${snapshot.layerzero.topOApps.slice(0, 5).map(a => `${a.name} (${a.messages})`).join(', ')}`,
      `omni.fun tokens: ${snapshot.omnifun.totalTokens}, active: ${snapshot.omnifun.activeTokens}`,
      `Protocol breakdown: ${Object.entries(snapshot.protocols).map(([k, v]) => `${k}: ${v.percentOfTotal.toFixed(1)}%`).join(', ')}`,
    ].join('\n');

    const recentTweets = getRecentTweetTexts(20).join('\n');
    const systemPrompt = SYSTEM_PROMPT.replace('{recentTweets}', recentTweets || '(none yet)');

    const response = await venice.chat.completions.create({
      model: config.venice.model,
      messages: [
        { role: 'system', content: systemPrompt },
        {
          role: 'user',
          content: `Based on this data, write a prediction thread for this week. 3 specific, measurable predictions about cross-chain activity. Each prediction should be testable against next Sunday's data.

Current data:
${dataContext}

Format your response as exactly 5 tweets separated by ---

Tweet 1: Hook — "This week's signals." or similar opening
Tweet 2: Prediction 1 — specific number/threshold that can be verified
Tweet 3: Prediction 2 — specific number/threshold
Tweet 4: Prediction 3 — specific number/threshold
Tweet 5: Closing — "Check back Sunday." or similar

Each prediction should reference the current data and project forward. Include Base when the data supports it. Stay in character.`,
        },
      ],
      temperature: 0.85,
      max_tokens: 1200,
    });

    let content = response.choices[0]?.message?.content || '';
    content = content.replace(/<think>[\s\S]*?<\/think>/g, '').trim();

    const tweets = content
      .split('---')
      .map(t => t.trim())
      .filter(t => t.length >= 30);

    if (tweets.length < 3) {
      console.warn('[predictions] Too few tweets generated');
      await alertTelegram('Predictions: Venice generated too few tweets');
      return;
    }

    // Extract and store predictions
    const predictions: Prediction[] = [];
    for (let i = 1; i < tweets.length - 1 && i <= 3; i++) {
      const pred: Prediction = {
        id: `pred_${Date.now()}_${i}`,
        text: tweets[i],
        metric: `prediction_${i}`,
        threshold: 0,
        direction: 'above',
        snapshotAtCreation: {
          crossChainVolume24h: snapshot.totals.crossChainVolume24h,
          protocolRoutedPercent: snapshot.totals.protocolRoutedPercent,
          lzMessages24h: snapshot.layerzero.totalMessages24h,
          baseAsSource: snapshot.layerzero.baseAsSource,
          baseAsDest: snapshot.layerzero.baseAsDest,
        },
        madeAt: new Date().toISOString(),
        resolveAt: nextSunday.toISOString(),
      };
      predictions.push(pred);
    }

    const existing = loadPredictions();
    existing.push(...predictions);
    savePredictions(existing);

    // Post thread
    const ids = await postThread(tweets, 'routing');
    console.log(`[predictions] Posted prediction thread: ${ids.length} tweets`);
    await alertTelegram(`Predictions posted: ${predictions.length} predictions for this week`);
  } catch (err: any) {
    console.error('[predictions] Error:', err.message);
    await alertTelegram(`Predictions error: ${err.message}`);
  }
}

export async function runSundayScorecard() {
  console.log(`[scorecard] ${new Date().toISOString()} — Generating weekly scorecard...`);

  try {
    const snapshot = await pullAllData();
    const unresolved = getUnresolvedPredictions();

    if (unresolved.length === 0) {
      console.log('[scorecard] No unresolved predictions');
      return;
    }

    // Build resolution context
    const predTexts = unresolved.map((p, i) => `Prediction ${i + 1}: "${p.text}"`).join('\n');
    const currentData = [
      `Current cross-chain volume (24h): $${(snapshot.totals.crossChainVolume24h / 1e6).toFixed(1)}M`,
      `Protocol-routed: ${snapshot.totals.protocolRoutedPercent.toFixed(1)}%`,
      `LayerZero messages (24h): ${snapshot.layerzero.totalMessages24h}`,
      `Base messages: ${snapshot.layerzero.baseAsSource + snapshot.layerzero.baseAsDest}`,
      `omni.fun tokens: ${snapshot.omnifun.totalTokens}`,
    ].join('\n');

    const recentTweets = getRecentTweetTexts(20).join('\n');
    const systemPrompt = SYSTEM_PROMPT.replace('{recentTweets}', recentTweets || '(none yet)');

    const response = await venice.chat.completions.create({
      model: config.venice.model,
      messages: [
        { role: 'system', content: systemPrompt },
        {
          role: 'user',
          content: `Grade last week's predictions against current data. For each prediction, state CORRECT or INCORRECT with the actual result. Self-grade honestly. When you miss, say what the miss tells you — the misses are more interesting than the hits.

Last week's predictions:
${predTexts}

Data at time of prediction:
Cross-chain vol: $${(unresolved[0]?.snapshotAtCreation?.crossChainVolume24h / 1e6 || 0).toFixed(1)}M
Protocol-routed: ${unresolved[0]?.snapshotAtCreation?.protocolRoutedPercent?.toFixed(1) || 0}%
LZ messages: ${unresolved[0]?.snapshotAtCreation?.lzMessages24h || 0}

Current data:
${currentData}

Format as 4-5 tweets separated by ---

Tweet 1: "Last week's scorecard." or similar opening
Tweet 2-4: One tweet per prediction with RESULT and brief analysis
Tweet 5: Score summary + closing thought ("The one I missed tells me more than the ones I got right." style)

Stay in character. Be honest about misses. No defensiveness.`,
        },
      ],
      temperature: 0.8,
      max_tokens: 1500,
    });

    let content = response.choices[0]?.message?.content || '';
    content = content.replace(/<think>[\s\S]*?<\/think>/g, '').trim();

    const tweets = content
      .split('---')
      .map(t => t.trim())
      .filter(t => t.length >= 30);

    if (tweets.length >= 3) {
      // Mark predictions as resolved
      const allPreds = loadPredictions();
      for (const pred of unresolved) {
        const stored = allPreds.find(p => p.id === pred.id);
        if (stored) {
          stored.result = {
            actual: 0,
            correct: false, // Venice determines this in the tweet
            commentary: 'Resolved in scorecard thread',
          };
        }
      }
      savePredictions(allPreds);

      const ids = await postThread(tweets, 'routing');
      console.log(`[scorecard] Posted scorecard thread: ${ids.length} tweets`);
      await alertTelegram(`Scorecard posted: ${unresolved.length} predictions graded`);
    }
  } catch (err: any) {
    console.error('[scorecard] Error:', err.message);
    await alertTelegram(`Scorecard error: ${err.message}`);
  }
}
