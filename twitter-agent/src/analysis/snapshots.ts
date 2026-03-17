import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import type { ChainSnapshot } from '../data/types.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(__dirname, '../../data');
const SNAPSHOTS_DIR = path.join(DATA_DIR, 'snapshots');
const DB_FILE = path.join(DATA_DIR, 'store.json');

interface Store {
  tweets: Record<string, any>;
  seenOApps: Record<string, string>;
  dailyCounters: Record<string, Record<string, number>>;
  engagementLog: Array<{ tweetId: string; account: string; type: string; postedAt: string }>;
  predictions: any[];
}

let store: Store | null = null;

function ensureDirs() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(SNAPSHOTS_DIR)) fs.mkdirSync(SNAPSHOTS_DIR, { recursive: true });
}

function loadStore(): Store {
  if (store) return store;
  ensureDirs();
  if (fs.existsSync(DB_FILE)) {
    store = JSON.parse(fs.readFileSync(DB_FILE, 'utf-8'));
  } else {
    store = {
      tweets: {},
      seenOApps: {},
      dailyCounters: {},
      engagementLog: [],
      predictions: [],
    };
  }
  return store!;
}

function saveStore() {
  ensureDirs();
  fs.writeFileSync(DB_FILE, JSON.stringify(loadStore(), null, 2));
}

export function getDb() {
  return loadStore();
}

// Snapshots
export function saveSnapshot(snapshot: ChainSnapshot) {
  ensureDirs();
  const filename = `${snapshot.timestamp}.json`;
  fs.writeFileSync(path.join(SNAPSHOTS_DIR, filename), JSON.stringify(snapshot));

  // Cleanup: keep max 500 snapshots
  const files = fs.readdirSync(SNAPSHOTS_DIR)
    .filter(f => f.endsWith('.json'))
    .sort()
    .reverse();

  for (const f of files.slice(500)) {
    fs.unlinkSync(path.join(SNAPSHOTS_DIR, f));
  }
}

export function loadPreviousSnapshot(): ChainSnapshot | null {
  ensureDirs();
  const files = fs.readdirSync(SNAPSHOTS_DIR)
    .filter(f => f.endsWith('.json'))
    .sort()
    .reverse();

  if (files.length === 0) return null;
  return JSON.parse(fs.readFileSync(path.join(SNAPSHOTS_DIR, files[0]), 'utf-8'));
}

export function loadSnapshotHoursAgo(hours: number): ChainSnapshot | null {
  ensureDirs();
  const cutoff = Date.now() - hours * 3600_000;
  const files = fs.readdirSync(SNAPSHOTS_DIR)
    .filter(f => f.endsWith('.json'))
    .sort()
    .reverse();

  for (const f of files) {
    const ts = parseInt(f.replace('.json', ''), 10);
    if (ts <= cutoff) {
      return JSON.parse(fs.readFileSync(path.join(SNAPSHOTS_DIR, f), 'utf-8'));
    }
  }
  return null;
}

// Daily counters
export function incrementCounter(key: string) {
  const s = loadStore();
  const today = new Date().toISOString().slice(0, 10);
  if (!s.dailyCounters[today]) s.dailyCounters[today] = {};
  s.dailyCounters[today][key] = (s.dailyCounters[today][key] || 0) + 1;
  saveStore();
}

export function getCounter(key: string): number {
  const s = loadStore();
  const today = new Date().toISOString().slice(0, 10);
  return s.dailyCounters[today]?.[key] || 0;
}

// OApp tracking
export function trackOApp(appId: string): boolean {
  const s = loadStore();
  if (s.seenOApps[appId]) return false;
  s.seenOApps[appId] = new Date().toISOString();
  saveStore();
  return true; // new OApp
}
