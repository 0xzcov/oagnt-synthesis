/**
 * webhooks.ts — Agent webhook CRUD
 *
 * POST   /agent/webhooks     — Create webhook subscription
 * GET    /agent/webhooks     — List agent's webhooks
 * DELETE /agent/webhooks/:id — Delete a webhook
 */

import { Hono } from 'hono';
import { randomBytes } from 'crypto';
import { supabase } from '../../lib/supabase.js';
import type { AgentRecord } from '../../middleware/agentAuth.js';
import type { AppEnv } from '../../types/env.js';

export const agentWebhookRoutes = new Hono<AppEnv>();

const VALID_EVENTS = [
  'trade.confirmed',
  'trade.failed',
  'launch.confirmed',
  'token.graduated',
  'token.price_change',
  'token.new',
];

const MAX_WEBHOOKS_PER_AGENT = 5;

function isValidUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

// POST /agent/webhooks
agentWebhookRoutes.post('/webhooks', async (c) => {
  const agent = c.get('agent') as AgentRecord;

  if (!supabase) return c.json({ error: 'Database not configured' }, 503);

  let body: any;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON' }, 400);
  }

  const { url, events } = body;

  if (!url || !isValidUrl(url)) {
    return c.json({ error: 'url must be a valid HTTPS URL' }, 400);
  }

  if (!events || !Array.isArray(events) || events.length === 0) {
    return c.json({ error: 'events must be a non-empty array' }, 400);
  }

  const invalidEvents = events.filter((e: string) => !VALID_EVENTS.includes(e));
  if (invalidEvents.length > 0) {
    return c.json({
      error: `Invalid events: ${invalidEvents.join(', ')}`,
      validEvents: VALID_EVENTS,
    }, 400);
  }

  // Check webhook limit
  const { count } = await supabase
    .from('agent_webhooks')
    .select('id', { count: 'exact', head: true })
    .eq('agent_id', agent.id)
    .eq('active', true);

  if ((count || 0) >= MAX_WEBHOOKS_PER_AGENT) {
    return c.json({ error: `Maximum ${MAX_WEBHOOKS_PER_AGENT} webhooks per agent` }, 409);
  }

  // Generate HMAC secret
  const secret = randomBytes(32).toString('hex');

  const { data, error } = await supabase
    .from('agent_webhooks')
    .insert({
      agent_id: agent.id,
      url,
      events,
      secret,
    })
    .select('id, url, events, active, created_at')
    .single();

  if (error) {
    console.error('Webhook creation error:', error);
    return c.json({ error: 'Failed to create webhook' }, 500);
  }

  return c.json({
    ...data,
    secret,
    warning: 'Store this secret securely — it cannot be retrieved again. Use it to verify webhook signatures.',
    verification: {
      header: 'X-Omni-Signature',
      format: 'sha256=<hmac_hex>',
      algorithm: 'HMAC-SHA256',
      example: "const crypto = require('crypto'); const expected = 'sha256=' + crypto.createHmac('sha256', secret).update(JSON.stringify(requestBody)).digest('hex'); return expected === req.headers['x-omni-signature'];",
    },
  }, 201);
});

// GET /agent/webhooks
agentWebhookRoutes.get('/webhooks', async (c) => {
  const agent = c.get('agent') as AgentRecord;

  if (!supabase) return c.json({ error: 'Database not configured' }, 503);

  const { data, error } = await supabase
    .from('agent_webhooks')
    .select('id, url, events, active, failure_count, last_triggered, created_at')
    .eq('agent_id', agent.id)
    .order('created_at', { ascending: false });

  if (error) {
    return c.json({ error: 'Failed to fetch webhooks' }, 500);
  }

  return c.json({ webhooks: data || [] });
});

// DELETE /agent/webhooks/:id
agentWebhookRoutes.delete('/webhooks/:id', async (c) => {
  const agent = c.get('agent') as AgentRecord;
  const webhookId = c.req.param('id');

  if (!supabase) return c.json({ error: 'Database not configured' }, 503);

  const { error } = await supabase
    .from('agent_webhooks')
    .delete()
    .eq('id', webhookId)
    .eq('agent_id', agent.id);

  if (error) {
    return c.json({ error: 'Webhook not found or deletion failed' }, 404);
  }

  return c.json({ deleted: true });
});
