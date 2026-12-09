import { performance } from 'node:perf_hooks';
import { providers } from '../src/providers/index.ts';
import type { MediaMetadata, MediaType } from '../src/types/media.ts';
import type { Provider } from '../src/types/provider.ts';

interface BenchCase {
  query: string;
  meta: MediaMetadata;
  season?: number;
  episode?: number;
  skip?: string;
}

// One representative request per provider. Keep this list in sync with the
// provider catalogue when adding or removing sources.
const CASES: Record<string, BenchCase> = {
  kinoukr: { query: 'Дюна', meta: { title: 'Дюна', type: 'movie', year: 2021 } as MediaMetadata },
  uakino: { query: 'Дюна: Пророцтво', meta: { title: 'Дюна: Пророцтво', type: 'tv', year: 2024 } as MediaMetadata, season: 1, episode: 1 },
  wormhole: { query: 'tt0137523', meta: { title: 'Бійцівський клуб', type: 'movie', year: 1999, imdbId: 'tt0137523' } as MediaMetadata },
  uaserials: { query: 'Дюна', meta: { title: 'Дюна', type: 'movie', year: 2021 } as MediaMetadata },
  'uaserials-my': { query: 'Дюна', meta: { title: 'Дюна', type: 'movie', year: 2021 } as MediaMetadata },
  eneyida: { query: 'Дюна', meta: { title: 'Дюна', type: 'movie', year: 2021 } as MediaMetadata },
  bambooua: { query: 'Архіви Півдня: справа Наньяну', meta: { title: 'Архіви Півдня: справа Наньяну', type: 'tv', year: 2025 } as MediaMetadata, season: 1, episode: 1 },
  anihub: { query: 'Атака титанів', meta: { title: 'Атака титанів', type: 'tv', year: 2013 } as MediaMetadata, season: 1, episode: 1 },
  animeon: { query: 'Атака титанів', meta: { title: 'Атака титанів', type: 'tv', year: 2013 } as MediaMetadata, season: 1, episode: 1 },
  aniworld: { query: 'Битва за небеса', meta: { title: 'Битва за небеса', type: 'tv', year: 2024 } as MediaMetadata, season: 1, episode: 1 },
  mikai: { query: 'Наруто', meta: { title: 'Наруто', type: 'tv', year: 2002 } as MediaMetadata, season: 1, episode: 1 },
  serialno: { query: 'Друзі', meta: { title: 'Друзі', type: 'tv', year: 1994 } as MediaMetadata, season: 1, episode: 1 },
  kinostrain: { query: 'Дюна', meta: { title: 'Дюна', type: 'movie', year: 2021 } as MediaMetadata },
  ufdub: { query: 'Котячі будні', meta: { title: 'Котячі будні', type: 'tv', year: 2025 } as MediaMetadata, season: 1, episode: 1 },
  klon: { query: 'Дюна', meta: { title: 'Дюна', type: 'movie', year: 2021 } as MediaMetadata },
  unimay: { query: 'Магічна битва', meta: { title: 'Магічна битва', type: 'movie', year: 2020 } as MediaMetadata },
  'uaserials-fm': { query: 'Венздей', meta: { title: 'Венздей', type: 'tv', year: 2022 } as MediaMetadata, season: 1, episode: 1 },
  moviestape: { query: 'Дюна', meta: { title: 'Дюна', type: 'movie', year: 2021 } as MediaMetadata },
  uaflix: { query: 'Чоловік із мішком', meta: { title: 'Чоловік із мішком', type: 'movie', year: 2026 } as MediaMetadata },
  // uakino-ax is intentionally omitted: its origin is currently returning 522.
};

const TIMEOUT_MS = 20_000;

async function timed<T>(promise: Promise<T>): Promise<{ value: T | null; error: string | null; ms: number }> {
  const started = performance.now();
  try {
    const value = await promise;
    return { value, error: null, ms: performance.now() - started };
  } catch (error) {
    return { value: null, error: error instanceof Error ? error.message : String(error), ms: performance.now() - started };
  }
}

async function benchProvider(provider: Provider): Promise<{
  id: string;
  searchMs: number;
  getMs: number;
  totalMs: number;
  result: string;
  priority: number;
  error: string | null;
}> {
  const fixture = CASES[provider.name];
  const priority = provider.priority ?? 1;
  if (!fixture) {
    return { id: provider.name, searchMs: 0, getMs: 0, totalMs: 0, result: 'no fixture', priority, error: null };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  const started = performance.now();

  try {
    const search = await timed(provider.search(fixture.query, {
      meta: fixture.meta,
      year: fixture.meta.year,
      type: fixture.meta.type as MediaType,
      season: fixture.season,
      episode: fixture.episode,
      signal: controller.signal,
    }));

    if (!search.value?.length) {
      return {
        id: provider.name,
        searchMs: search.ms,
        getMs: 0,
        totalMs: performance.now() - started,
        result: 'empty search',
        priority,
        error: search.error,
      };
    }

    const target = search.value[0];
    const get = await timed(provider.get(target, {
      meta: fixture.meta,
      season: fixture.season,
      episode: fixture.episode,
      signal: controller.signal,
    }));

    const directSources = get.value?.sources?.length || 0;
    const seasons = get.value?.seasons?.length || 0;
    let episodeSources = 0;
    if (get.value?.seasons?.length) {
      const season = get.value.seasons.find(item => item.season === (fixture.season ?? 1)) || get.value.seasons[0];
      const episode = season?.episodes.find(item => item.episode === (fixture.episode ?? 1)) || season?.episodes[0];
      episodeSources = episode?.sources?.length || 0;
    }
    const usefulSources = directSources + episodeSources;
    return {
      id: provider.name,
      searchMs: search.ms,
      getMs: get.ms,
      totalMs: performance.now() - started,
      result: get.value ? `${usefulSources} target sources / ${seasons} seasons` : 'no result',
      priority,
      error: search.error || get.error,
    };
  } finally {
    clearTimeout(timer);
  }
}

async function main(): Promise<void> {
  const rows = [];
  for (const provider of providers) {
    const row = await benchProvider(provider);
    rows.push(row);
    console.log(
      `${row.id.padEnd(16)} p${row.priority} total=${Math.round(row.totalMs).toString().padStart(6)}ms  ` +
      `search=${Math.round(row.searchMs).toString().padStart(6)}ms  ` +
      `get=${Math.round(row.getMs).toString().padStart(6)}ms  ${row.result}` +
      (row.error ? `  ERROR: ${row.error}` : '')
    );
  }

  console.log('\nSorted by total latency:');
  for (const row of [...rows].sort((a, b) => a.totalMs - b.totalMs)) {
    console.log(`${Math.round(row.totalMs).toString().padStart(6)}ms  ${row.id}`);
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
