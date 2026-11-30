import { getEpisodeLinksMap, getProductionKey, setSeriesEpisodeLinks } from './store.ts';

interface ArchiveFileEntry {
  name: string;
  format?: string;
  size?: string;
}

interface ArchiveMetadataResponse {
  files?: ArchiveFileEntry[];
  metadata?: {
    title?: string;
    identifier?: string;
  };
}

interface ArchiveSearchResponse {
  response?: {
    docs?: Array<{
      identifier: string;
      title?: string;
    }>;
  };
}

interface SeriesArchiveConfig {
  knownIdentifiers: string[];
  searchQueries: string[];
}

const SERIES_ARCHIVE_MAP: Record<string, SeriesArchiveConfig> = {
  'alf-leila-wa-leila': {
    knownIdentifiers: ['1001Night-podcast'],
    searchQueries: ['mediatype:audio AND "ألف ليلة وليلة"', 'mediatype:audio AND "Alf Leila"'],
  },
  'leilat-el-qabd-ala-fatma': {
    knownIdentifiers: ['RawaeTueDec102013', '2432016_20160324_2137', '2332017'],
    searchQueries: ['mediatype:audio AND "ليلة القبض على فاطمة"', 'mediatype:audio AND "روائع التمثيليات"'],
  },
  'afwah-wa-araneb': {
    knownIdentifiers: ['RawaeMonJan192015', 'RawaeMonMay272014'],
    searchQueries: ['mediatype:audio AND "أفواه وأرانب"', 'mediatype:audio AND "كفر نعمت"'],
  },
  'men-ana': {
    knownIdentifiers: ['RawaeMonMar022015'],
    searchQueries: ['mediatype:audio AND "من أنا" AND "تمثيلية"', 'mediatype:audio AND "سعاد حسني" AND "إذاعة"'],
  },
  'lan-aeesh-fi-gelbab-abi': {
    knownIdentifiers: ['mijobooks3'],
    searchQueries: ['mediatype:audio AND "لن أعيش في جلباب أبي"'],
  },
  'rosasa-fil-qalb': {
    knownIdentifiers: ['31-3-2021_20210404', '2-2022_20220217'],
    searchQueries: ['mediatype:audio AND "رصاصة في القلب"'],
  },
  'shanabo-fil-masyada': {
    knownIdentifiers: ['20221105_20221105_2324', '12-2023_20230812'],
    searchQueries: ['mediatype:audio AND "شنبو في المصيدة"', 'mediatype:audio AND "فؤاد المهندس"'],
  },
  'abed-el-maddah': {
    knownIdentifiers: ['1432018_20180323', 'AL3RBEFRHANAWLMKATBELALAM'],
    searchQueries: ['mediatype:audio AND "عابد المداح"'],
  },
  'lasto-wahdak': {
    knownIdentifiers: ['zglvcdaj5e7qhctjxgwdxyjszdjm1z2csivktojm'],
    searchQueries: ['mediatype:audio AND "لست وحدك"', 'mediatype:audio AND "يوسف السباعي"'],
  },
  'men-el-gany': {
    knownIdentifiers: ['RawaeTueDec072010', 'Rawae_Oct_05_2009', 'Rawaee_Aug_30_2009'],
    searchQueries: ['mediatype:audio AND "من الجاني"', 'mediatype:audio AND "روائع التمثيليات الإذاعية"'],
  },
  'aghrab-el-qadaya': {
    knownIdentifiers: ['1951_conan-cases', 'Monawaat_Nov_02_2012', 'RawaaEltamtheleyat_11_25_2008'],
    searchQueries: ['mediatype:audio AND "أغرب القضايا"', 'mediatype:audio AND "اغرب القضايا"'],
  },
};

const resolvedSeriesCache = new Set<string>();

function pickBestAudioFiles(files: ArchiveFileEntry[], identifier: string): string[] {
  // Prefer .mp3 over .ogg/.m4a/.wav, avoid duplicates with same basename
  const byBase = new Map<string, { extRank: number; name: string }>();

  const getRank = (name: string): number => {
    const lower = name.toLowerCase();
    if (lower.endsWith('.mp3')) return 4;
    if (lower.endsWith('.m4a')) return 3;
    if (lower.endsWith('.ogg')) return 2;
    if (lower.endsWith('.wav')) return 1;
    return 0;
  };

  for (const f of files) {
    if (!f.name || f.name.includes('_vbr.m3u') || f.name.startsWith('__')) continue;
    const rank = getRank(f.name);
    if (rank === 0) continue;

    const base = f.name.replace(/\.(mp3|m4a|ogg|wav)$/i, '');
    const existing = byBase.get(base);
    if (!existing || rank > existing.extRank) {
      byBase.set(base, { extRank: rank, name: f.name });
    }
  }

  return Array.from(byBase.values())
    .sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }))
    .map((entry) => `https://archive.org/download/${encodeURIComponent(identifier)}/${encodeURIComponent(entry.name)}`);
}

async function fetchMetadataAudioUrls(identifier: string): Promise<string[]> {
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 7000);
    const res = await fetch(`https://archive.org/metadata/${encodeURIComponent(identifier)}`, {
      signal: controller.signal,
      headers: { 'User-Agent': 'ZekrayatMasreyaStudio/1.0' },
    });
    clearTimeout(timeout);
    if (!res.ok) return [];
    const data = (await res.json()) as ArchiveMetadataResponse;
    if (!Array.isArray(data.files)) return [];
    return pickBestAudioFiles(data.files, identifier);
  } catch {
    return [];
  }
}

async function searchArchiveIdentifiers(query: string): Promise<string[]> {
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 7000);
    const url = `https://archive.org/advancedsearch.php?q=${encodeURIComponent(query)}&fl[]=identifier&rows=5&output=json`;
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': 'ZekrayatMasreyaStudio/1.0' },
    });
    clearTimeout(timeout);
    if (!res.ok) return [];
    const data = (await res.json()) as ArchiveSearchResponse;
    return (data.response?.docs ?? []).map((d) => d.identifier).filter(Boolean);
  } catch {
    return [];
  }
}

export async function resolveSeriesArchiveLinks(
  seriesId: string,
  forceRefresh = false
): Promise<{
  resolvedUrls: Record<number, string>;
  totalResolved: number;
}> {
  const existingMap = getEpisodeLinksMap();
  const currentEpisodeUrls: Record<number, string> = {};
  let existingCount = 0;

  for (let ep = 1; ep <= 30; ep++) {
    const val = existingMap[getProductionKey(seriesId, ep)];
    if (val) {
      currentEpisodeUrls[ep] = val;
      existingCount += 1;
    }
  }

  // If already resolved or cached in this session (and not forced), return current map
  if (!forceRefresh && (resolvedSeriesCache.has(seriesId) || existingCount >= 5)) {
    return {
      resolvedUrls: currentEpisodeUrls,
      totalResolved: existingCount,
    };
  }

  const config = SERIES_ARCHIVE_MAP[seriesId];
  if (!config) {
    resolvedSeriesCache.add(seriesId);
    return { resolvedUrls: currentEpisodeUrls, totalResolved: existingCount };
  }

  const candidateIds = new Set<string>(config.knownIdentifiers);
  const discoveredAudioUrls: string[] = [];

  // 1. Fetch known curated identifiers first
  const knownResults = await Promise.all(
    config.knownIdentifiers.map((id) => fetchMetadataAudioUrls(id))
  );
  for (const list of knownResults) {
    discoveredAudioUrls.push(...list);
  }

  // 2. If fewer than 10 episodes discovered, run live Archive.org advancedsearch
  if (discoveredAudioUrls.length < 10) {
    const searchResults = await Promise.all(
      config.searchQueries.map((q) => searchArchiveIdentifiers(q))
    );
    const extraIds: string[] = [];
    for (const ids of searchResults) {
      for (const id of ids) {
        if (!candidateIds.has(id)) {
          candidateIds.add(id);
          extraIds.push(id);
        }
      }
    }

    if (extraIds.length > 0) {
      const extraMeta = await Promise.all(
        extraIds.slice(0, 4).map((id) => fetchMetadataAudioUrls(id))
      );
      for (const list of extraMeta) {
        discoveredAudioUrls.push(...list);
      }
    }
  }

  // 3. Deduplicate and map onto episodes 1..30 (without overwriting manually customized links unless forced)
  const uniqueUrls = Array.from(new Set(discoveredAudioUrls));
  const linksToPersist: Array<{ episodeNumber: number; audioUrl: string }> = [];

  let urlCursor = 0;
  for (let ep = 1; ep <= 30; ep++) {
    if (!forceRefresh && currentEpisodeUrls[ep]) {
      continue;
    }
    if (urlCursor < uniqueUrls.length) {
      const url = uniqueUrls[urlCursor++];
      currentEpisodeUrls[ep] = url;
      linksToPersist.push({ episodeNumber: ep, audioUrl: url });
    }
  }

  if (linksToPersist.length > 0) {
    setSeriesEpisodeLinks(seriesId, linksToPersist);
  }
  resolvedSeriesCache.add(seriesId);

  return {
    resolvedUrls: currentEpisodeUrls,
    totalResolved: Object.keys(currentEpisodeUrls).length,
  };
}
