import fs from 'fs';
import path from 'path';
import type { ProductionRecord, ScheduledPost } from '../src/types.ts';

interface StudioStoreData {
  productions: Record<string, ProductionRecord>;
  schedules: ScheduledPost[];
  episodeLinks: Record<string, string>;
  defaultWebhookUrl: string;
}

const DATA_DIR = process.env.VERCEL
  ? path.join('/tmp', 'zekrayat-studio-data')
  : path.resolve(process.cwd(), 'data');
const STORE_PATH = path.join(DATA_DIR, 'studio-store.json');

const DEFAULT_DATA: StudioStoreData = {
  productions: {},
  schedules: [],
  episodeLinks: {},
  defaultWebhookUrl: '',
};

function ensureStoreFile(): StudioStoreData {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(STORE_PATH)) {
    fs.writeFileSync(STORE_PATH, JSON.stringify(DEFAULT_DATA, null, 2), 'utf-8');
    return { ...DEFAULT_DATA, productions: {}, schedules: [], episodeLinks: {} };
  }
  try {
    const raw = fs.readFileSync(STORE_PATH, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<StudioStoreData>;
    return {
      productions: parsed.productions ?? {},
      schedules: Array.isArray(parsed.schedules) ? parsed.schedules : [],
      episodeLinks: parsed.episodeLinks ?? {},
      defaultWebhookUrl: parsed.defaultWebhookUrl ?? '',
    };
  } catch {
    return { ...DEFAULT_DATA, productions: {}, schedules: [], episodeLinks: {} };
  }
}

function saveStore(data: StudioStoreData): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  fs.writeFileSync(STORE_PATH, JSON.stringify(data, null, 2), 'utf-8');
}

export function getProductionKey(seriesId: string, episodeNumber: number): string {
  return `${seriesId}_ep_${episodeNumber}`;
}

export function getAllProductions(): Record<string, ProductionRecord> {
  return ensureStoreFile().productions;
}

export function getProduction(seriesId: string, episodeNumber: number): ProductionRecord | null {
  const store = ensureStoreFile();
  return store.productions[getProductionKey(seriesId, episodeNumber)] ?? null;
}

export function upsertProduction(record: ProductionRecord): ProductionRecord {
  const store = ensureStoreFile();
  store.productions[record.key] = record;
  saveStore(store);
  return record;
}

export function getEpisodeLinksMap(): Record<string, string> {
  return ensureStoreFile().episodeLinks;
}

export function getEpisodeLink(seriesId: string, episodeNumber: number): string {
  const store = ensureStoreFile();
  return store.episodeLinks[getProductionKey(seriesId, episodeNumber)] ?? '';
}

export function setSeriesEpisodeLinks(
  seriesId: string,
  links: Array<{ episodeNumber: number; audioUrl: string }>
): Record<string, string> {
  const store = ensureStoreFile();
  for (const item of links) {
    const key = getProductionKey(seriesId, item.episodeNumber);
    const trimmed = item.audioUrl.trim();
    if (trimmed) {
      store.episodeLinks[key] = trimmed;
    } else {
      delete store.episodeLinks[key];
    }
  }
  saveStore(store);
  return store.episodeLinks;
}

export function getSchedules(): ScheduledPost[] {
  const store = ensureStoreFile();
  return store.schedules.sort(
    (a, b) => new Date(a.scheduledAt).getTime() - new Date(b.scheduledAt).getTime()
  );
}

export function createSchedule(post: ScheduledPost): ScheduledPost {
  const store = ensureStoreFile();
  store.schedules.push(post);
  if (post.webhookUrl) {
    store.defaultWebhookUrl = post.webhookUrl;
  }
  saveStore(store);
  return post;
}

export function updateSchedule(id: string, patch: Partial<ScheduledPost>): ScheduledPost | null {
  const store = ensureStoreFile();
  const idx = store.schedules.findIndex((s) => s.id === id);
  if (idx === -1) return null;
  store.schedules[idx] = { ...store.schedules[idx], ...patch };
  saveStore(store);
  return store.schedules[idx];
}

export function deleteSchedule(id: string): boolean {
  const store = ensureStoreFile();
  const before = store.schedules.length;
  store.schedules = store.schedules.filter((s) => s.id !== id);
  if (store.schedules.length !== before) {
    saveStore(store);
    return true;
  }
  return false;
}

export function getDefaultWebhookUrl(): string {
  return ensureStoreFile().defaultWebhookUrl;
}
