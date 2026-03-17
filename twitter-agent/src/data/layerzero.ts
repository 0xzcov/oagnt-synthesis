import { config } from '../config.js';
import type { LZMessage } from './types.js';

const BASE_URL = config.lzScanBaseURL;
const BASE_EID = config.baseEid;

async function fetchJSON(url: string): Promise<any> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`LZ Scan ${res.status}: ${url}`);
  return res.json();
}

export async function fetchRecentMessages(opts: {
  srcChainIds?: number[];
  dstChainIds?: number[];
  oAppId?: string;
  limit?: number;
  start?: string;
  end?: string;
}): Promise<{ messages: LZMessage[]; nextToken?: string }> {
  const params = new URLSearchParams();
  if (opts.srcChainIds?.length) params.set('srcChainIds', opts.srcChainIds.join(','));
  if (opts.dstChainIds?.length) params.set('dstChainIds', opts.dstChainIds.join(','));
  if (opts.oAppId) params.set('srcOrDstOAppId', opts.oAppId);
  if (opts.start) params.set('start', opts.start);
  if (opts.end) params.set('end', opts.end);
  params.set('limit', String(opts.limit || 100));

  const data = await fetchJSON(`${BASE_URL}/messages/latest?${params}`);
  return { messages: data.data || data.messages || [], nextToken: data.nextToken };
}

export async function countMessages(opts: {
  srcChainIds?: number[];
  dstChainIds?: number[];
  oAppId?: string;
  hoursBack?: number;
  maxPages?: number;
}): Promise<number> {
  const hoursBack = opts.hoursBack || 24;
  const maxPages = opts.maxPages || 5;
  const start = new Date(Date.now() - hoursBack * 3600_000).toISOString();

  let count = 0;
  let nextToken: string | undefined;

  for (let page = 0; page < maxPages; page++) {
    const params = new URLSearchParams();
    if (opts.srcChainIds?.length) params.set('srcChainIds', opts.srcChainIds.join(','));
    if (opts.dstChainIds?.length) params.set('dstChainIds', opts.dstChainIds.join(','));
    if (opts.oAppId) params.set('srcOrDstOAppId', opts.oAppId);
    params.set('start', start);
    params.set('limit', '100');
    if (nextToken) params.set('nextToken', nextToken);

    const data = await fetchJSON(`${BASE_URL}/messages/latest?${params}`);
    const messages = data.data || data.messages || [];
    count += messages.length;
    nextToken = data.nextToken;
    if (!nextToken || messages.length < 100) break;

    // 500ms between pages to be respectful
    await new Promise(r => setTimeout(r, 500));
  }

  return count;
}

export async function fetchBaseMessages24h(): Promise<{
  baseAsSource: number;
  baseAsDest: number;
  baseAsSourceCapped: boolean;
  baseAsDestCapped: boolean;
  oAppBreakdown: Record<string, number>;
  newOApps: string[];
  sampleMessages: LZMessage[];
}> {
  const start = new Date(Date.now() - 24 * 3600_000).toISOString();
  const oAppBreakdown: Record<string, number> = {};
  const seenOApps = new Set<string>();
  const allMessages: LZMessage[] = [];

  const MAX_PAGES = 3;
  const PAGE_SIZE = 100;

  // Fetch Base as source (3 pages max — if all pages full, count is a sample not a true count)
  let baseAsSource = 0;
  let baseAsSourceCapped = false;
  let nextToken: string | undefined;
  for (let i = 0; i < MAX_PAGES; i++) {
    const params = new URLSearchParams({
      srcChainIds: String(BASE_EID),
      start,
      limit: '100',
    });
    if (nextToken) params.set('nextToken', nextToken);
    const data = await fetchJSON(`${BASE_URL}/messages/latest?${params}`);
    const msgs: LZMessage[] = data.data || data.messages || [];
    baseAsSource += msgs.length;
    allMessages.push(...msgs);
    for (const m of msgs) {
      const app = m.pathway.sender.id || m.pathway.sender.name || 'unknown';
      oAppBreakdown[app] = (oAppBreakdown[app] || 0) + 1;
      seenOApps.add(app);
    }
    nextToken = data.nextToken;
    if (!nextToken || msgs.length < PAGE_SIZE) break;
    await new Promise(r => setTimeout(r, 500));
  }
  // If we hit the page cap and there were more pages, this is a sample
  if (baseAsSource >= MAX_PAGES * PAGE_SIZE) baseAsSourceCapped = true;

  // Fetch Base as destination (3 pages max)
  let baseAsDest = 0;
  let baseAsDestCapped = false;
  nextToken = undefined;
  for (let i = 0; i < MAX_PAGES; i++) {
    const params = new URLSearchParams({
      dstChainIds: String(BASE_EID),
      start,
      limit: '100',
    });
    if (nextToken) params.set('nextToken', nextToken);
    const data = await fetchJSON(`${BASE_URL}/messages/latest?${params}`);
    const msgs: LZMessage[] = data.data || data.messages || [];
    baseAsDest += msgs.length;
    allMessages.push(...msgs);
    for (const m of msgs) {
      const app = m.pathway.sender.id || m.pathway.sender.name || 'unknown';
      oAppBreakdown[app] = (oAppBreakdown[app] || 0) + 1;
      seenOApps.add(app);
    }
    nextToken = data.nextToken;
    if (!nextToken || msgs.length < PAGE_SIZE) break;
    await new Promise(r => setTimeout(r, 500));
  }
  if (baseAsDest >= MAX_PAGES * PAGE_SIZE) baseAsDestCapped = true;

  return {
    baseAsSource,
    baseAsDest,
    baseAsSourceCapped,
    baseAsDestCapped,
    oAppBreakdown,
    newOApps: [], // tracked over time via snapshot comparison
    sampleMessages: allMessages,
  };
}

export async function fetchTotalMessages24h(): Promise<number> {
  // Sample across several chain pairs to estimate total
  return countMessages({ hoursBack: 24, maxPages: 10 });
}

export async function fetchMessagesByStatus(status: string): Promise<LZMessage[]> {
  const data = await fetchJSON(`${BASE_URL}/messages/status/${status}?limit=20`);
  return data.data || data.messages || [];
}
