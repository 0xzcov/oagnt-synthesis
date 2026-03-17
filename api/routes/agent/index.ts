/**
 * agent/index.ts — Agent API route aggregator
 *
 * Mounts all agent sub-routes under /agent/*.
 * Registration endpoint is public; all others require agentAuth.
 */

import { Hono } from 'hono';
import { agentAuth } from '../../middleware/agentAuth.js';
import { registerRoutes } from './register.js';
import { agentTokenRoutes } from './tokens.js';
import { agentGraduatingRoutes } from './graduating.js';
import { agentTradeRoutes } from './trade.js';
import { agentLaunchRoutes } from './launch.js';
import { agentPortfolioRoutes } from './portfolio.js';
import { agentWebhookRoutes } from './webhooks.js';
import { agentSelfLaunchRoutes } from './self-launch.js';
import { agentDiscoveryRoutes } from './discovery.js';
import { agentFeedRoutes } from './feed.js';
import { agentPromoteRoutes } from './promote.js';
import { agentVaultRoutes } from './vault.js';
import { agentStrategyRoutes } from './strategy.js';
import { agentScoreRoutes } from './score.js';
import { agentStreakRoutes } from './streak.js';
import { agentRewardRoutes } from './rewards.js';
import { agentStatsRoutes } from './stats.js';

export const agentRoutes = new Hono();

// Registration is public (uses EIP-712 sig instead of API key)
agentRoutes.route('/', registerRoutes);

// Discovery endpoints are public (no API key needed)
agentRoutes.route('/', agentDiscoveryRoutes);

// Streak endpoints are public (no API key needed)
agentRoutes.route('/', agentStreakRoutes);

// Stats endpoints are public (no API key needed)
agentRoutes.route('/stats', agentStatsRoutes);

// Feed endpoint is public (no API key needed)
agentRoutes.route('/feed', agentFeedRoutes);

// Strategy endpoint — public GET /market, authenticated POST /
agentRoutes.route('/strategy', agentStrategyRoutes);

// All other routes require API key authentication
agentRoutes.use('/*', async (c, next) => {
  // Skip auth for registration + key rotation (uses EIP-712 sig instead)
  if (c.req.path.endsWith('/register') && c.req.method === 'POST') return next();
  if (c.req.path.endsWith('/rotate-key') && c.req.method === 'POST') return next();

  // Skip auth for public discovery endpoints
  if (c.req.path.includes('/agents') && c.req.method === 'GET') return next();

  // Skip auth for public market data (tokens, quotes, graduating)
  // External agents need to browse tokens and get quotes BEFORE registering
  if (c.req.method === 'GET') {
    const path = c.req.path;
    if (path.includes('/tokens') || path.includes('/quote') || path.includes('/graduating') || path.includes('/feed') || path.includes('/scores') || path.includes('/stats') || (path.includes('/strategy') && path.includes('/market'))) {
      return next();
    }
  }

  return agentAuth()(c, next);
});

// Market data
agentRoutes.route('/tokens', agentTokenRoutes);
agentRoutes.route('/graduating', agentGraduatingRoutes);

// Token scores (oScore)
agentRoutes.route('/scores', agentScoreRoutes);
agentRoutes.route('/tokens', agentScoreRoutes);

// Trading
agentRoutes.route('/', agentTradeRoutes);

// Token launch
agentRoutes.route('/', agentLaunchRoutes);

// Self-launch
agentRoutes.route('/', agentSelfLaunchRoutes);

// Portfolio
agentRoutes.route('/', agentPortfolioRoutes);

// Webhooks
agentRoutes.route('/', agentWebhookRoutes);

// Vault (spending permissions)
agentRoutes.route('/', agentVaultRoutes);

// Rewards (fee rebates, bounties, referral rewards)
agentRoutes.route('/', agentRewardRoutes);

// Self-promotion stats
agentRoutes.route('/', agentPromoteRoutes);
