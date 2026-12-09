import type {
  ProviderGetOptions,
  ProviderResult,
  SearchResult,
  Season,
  StreamSource,
  Subtitle,
} from '../../types/index.js';
import type { ProviderSearchOptions } from '../../types/provider.js';
import { httpRequest } from '../../utils/http.js';
import { sortSeasons, sortSources } from '../../utils/sort.js';
import { extractVod } from '../cdn/index.js';

/**
 * REST API, який віддає застосунок UAFLIX (app.uafix.net).
 *
 * Це публічний read-only каталог і резолвер стрімів. Він значно стабільніший за
 * HTML-скрапінг uafix.net: повертає готовий HLS-мастер для ZetVideo, а для Ashdi —
 * URL сторінки вбудованого плеєра.
 */
export const UAFLIX_API_BASE = (process.env.UAFLIX_API_BASE || 'https://app.uafix.net/v1').replace(/\/+$/, '');
export const UAFLIX_SITE_BASE = 'https://uafix.net';

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36';

const API_CACHE_TTL = 10 * 60 * 1000;
const apiCache = new Map<string, { value: unknown; expiresAt: number }>();

interface ApiTitleCard {
  id: number;
  slug: string;
  name: string;
  name_ua: string | null;
  name_original: string | null;
  year: number | null;
  genres: string[];
  poster_url: string | null;
  imdb_rating: number | null;
  is_series: boolean;
  is_announcement?: boolean | null;
  has_playback?: boolean | null;
  badge?: string | null;
}

interface ApiTitle extends ApiTitleCard {
  kind: 'film' | 'series' | 'episode';
  series_id: number | null;
  season_count: number | null;
}

interface ApiPlace {
  season: number;
  episode: number;
}

interface ApiEpisode {
  id: number;
  season: number;
  number: number;
  name: string | null;
  poster_url: string | null;
  published_at: string | null;
  premiere: string | null;
  has_playback?: boolean | null;
  place: ApiPlace | null;
}

interface ApiEpisodesResponse {
  series_id: number;
  seasons: Array<{
    number: number;
    episodes: ApiEpisode[];
  }>;
}

interface ApiSubtitle {
  id: string;
  language: string;
  label: string;
  url: string;
  format: 'vtt';
  default: boolean;
}

interface ApiVoiceover {
  id: string;
  name: string;
  current: boolean;
  available_for_content: boolean;
}

interface ApiQuality {
  ceiling: string;
  server_ceiling: string;
  viewer_ceiling: string | null;
  initial: string;
  adaptive: boolean;
  max_bitrate: number | null;
  renditions: Array<{ id: string; width: number; height: number; bitrate: number }>;
}

interface ApiNativePlayback {
  mode: 'native';
  content: {
    id: number;
    kind: 'film' | 'episode';
    series_id: number | null;
    season: number | null;
    episode: number | null;
    name: string;
    place: ApiPlace | null;
  };
  view_id: string;
  stream: {
    url: string;
    format: 'hls';
    expires_at: string | null;
  };
  quality: ApiQuality;
  subtitles: ApiSubtitle[];
  voiceovers: ApiVoiceover[];
  poster: string | null;
}

interface ApiEmbeddedPlayback {
  mode: 'embedded';
  content: ApiNativePlayback['content'];
  view_id: string;
  page: {
    url: string;
    allowed_origins: string[];
  };
  quality: ApiQuality;
  poster: string | null;
}

interface ApiUnavailablePlayback {
  mode: 'unavailable' | 'donation_required' | 'too_many_screens';
  reason?: string;
}

type ApiPlayback = ApiNativePlayback | ApiEmbeddedPlayback | ApiUnavailablePlayback;

interface ApiSearchResponse {
  items: ApiTitleCard[];
  next_cursor: string | null;
}

interface ApiResolveLinkResponse {
  type: 'title' | 'none';
  title_id?: number;
}

interface ApiPlaybackResult {
  sources?: StreamSource[];
  seasons?: Season[];
}

async function apiRequest<T>(
  path: string,
  options: { signal?: AbortSignal; timeout?: number } = {}
): Promise<T> {
  const response = await httpRequest<T>({
    url: `${UAFLIX_API_BASE}${path.startsWith('/') ? path : `/${path}`}`,
    method: 'GET',
    responseType: 'json',
    timeout: options.timeout ?? 12000,
    retries: 1,
    signal: options.signal,
    provider: 'uaflix',
    headers: {
      Accept: 'application/json',
      'User-Agent': UA,
    },
  });
  return response.data;
}

async function apiGetCached<T>(
  path: string,
  options: { signal?: AbortSignal; ttl?: number } = {}
): Promise<T> {
  const cached = apiCache.get(path);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value as T;
  }

  const value = await apiRequest<T>(path, options);
  apiCache.set(path, {
    value,
    expiresAt: Date.now() + (options.ttl ?? API_CACHE_TTL),
  });
  return value;
}

function cleanName(value?: string | null): string {
  if (!value) return '';
  return value.split(' / ')[0]?.trim() || value.trim();
}

function originalName(card: ApiTitleCard): string | undefined {
  if (card.name_original?.trim()) {
    return card.name_original.split(' / ')[0]?.trim() || card.name_original.trim();
  }
  const parts = card.name.split(' / ').map(part => part.trim()).filter(Boolean);
  return parts.length > 1 ? parts[parts.length - 1] : undefined;
}

function mapCard(card: ApiTitleCard): SearchResult {
  const title = cleanName(card.name_ua) || cleanName(card.name) || String(card.id);
  const originalTitle = originalName(card);

  return {
    id: String(card.id),
    title,
    originalTitle,
    year: card.year ?? undefined,
    type: card.is_series ? 'tv' : 'movie',
    url: `${UAFLIX_API_BASE}/titles/${card.id}`,
    poster: card.poster_url ?? undefined,
    details: {
      apiId: card.id,
      slug: card.slug,
      isSeries: card.is_series,
      hasPlayback: card.has_playback ?? null,
    },
  };
}

export async function searchUaflixApi(
  query: string,
  options?: ProviderSearchOptions
): Promise<SearchResult[]> {
  let text = query?.trim() || '';
  if (/^tt\d+$/i.test(text)) {
    text = options?.meta?.title || options?.meta?.originalTitle || '';
  }
  if (!text) return [];

  const params = new URLSearchParams({
    q: text,
    limit: '25',
  });

  try {
    const data = await apiRequest<ApiSearchResponse>(`/search?${params.toString()}`, {
      signal: options?.signal,
    });
    return (data.items || []).map(mapCard);
  } catch {
    return [];
  }
}

function idFromValue(value: string): number | null {
  const trimmed = value.trim();
  if (/^\d+$/.test(trimmed)) {
    return Number(trimmed);
  }

  const apiMatch = trimmed.match(/\/v1\/titles\/(\d+)/);
  if (apiMatch) {
    return Number(apiMatch[1]);
  }

  return null;
}

export async function resolveUaflixApiId(
  target: SearchResult | string,
  signal?: AbortSignal
): Promise<number | null> {
  if (typeof target === 'object') {
    const apiId = target.details?.apiId;
    if (apiId !== undefined && apiId !== null && /^\d+$/.test(String(apiId))) {
      return Number(apiId);
    }
  }

  const raw = typeof target === 'string'
    ? target
    : target.url || target.id;

  const directId = idFromValue(raw);
  if (directId !== null) {
    return directId;
  }

  let pathname: string | null = null;
  try {
    const url = new URL(raw, UAFLIX_SITE_BASE);
    if (/(^|\.)uafix\.net$/i.test(url.hostname)) {
      pathname = url.pathname + url.search;
    }
  } catch {
    if (raw.startsWith('/')) {
      pathname = raw;
    }
  }

  if (!pathname) {
    return null;
  }

  try {
    const resolved = await apiRequest<ApiResolveLinkResponse>(
      `/titles/resolve-link?path=${encodeURIComponent(pathname)}`,
      { signal }
    );
    return resolved.type === 'title' && resolved.title_id ? resolved.title_id : null;
  } catch {
    return null;
  }
}

async function getPlayback(
  postId: number,
  params: Record<string, string | number | undefined>,
  signal?: AbortSignal
): Promise<ApiPlayback | null> {
  const search = new URLSearchParams({ platform: 'phone' });
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') {
      search.set(key, String(value));
    }
  }

  try {
    return await apiRequest<ApiPlayback>(`/playback/${postId}?${search.toString()}`, { signal });
  } catch {
    return null;
  }
}

function mapSubtitles(subtitles: ApiSubtitle[] | undefined): Subtitle[] | undefined {
  if (!subtitles?.length) return undefined;

  return subtitles
    .filter(subtitle => !!subtitle.url)
    .map(subtitle => ({
      lang: subtitle.language || 'uk',
      label: subtitle.label || 'Українські',
      url: subtitle.url,
      format: 'vtt' as const,
    }));
}

function nativeSource(
  playback: ApiNativePlayback,
  voiceover?: ApiVoiceover
): StreamSource | null {
  const url = playback.stream?.url;
  if (!url) return null;

  const label = voiceover?.name || 'ZetVideo';
  return {
    title: label,
    audio: label,
    url,
    mime: 'application/x-mpegURL',
    quality: playback.quality?.ceiling || playback.quality?.initial || undefined,
    subtitles: mapSubtitles(playback.subtitles),
    poster: playback.poster || undefined,
  };
}

async function resolveEmbedded(
  playback: ApiEmbeddedPlayback,
  options?: ProviderGetOptions
): Promise<ApiPlaybackResult | null> {
  const pageUrl = playback.page?.url;
  if (!pageUrl) return null;

  const extracted = await extractVod(pageUrl, {
    referer: `${UAFLIX_SITE_BASE}/`,
    signal: options?.signal,
  });
  if (!extracted) return null;

  const enrichSource = (source: StreamSource): StreamSource => ({
    ...source,
    quality: source.quality || playback.quality?.ceiling || playback.quality?.initial || undefined,
    poster: source.poster || playback.poster || undefined,
  });

  if (extracted.seasons?.length) {
    return {
      seasons: sortSeasons(extracted.seasons.map(season => ({
        ...season,
        episodes: season.episodes.map(episode => ({
          ...episode,
          sources: (episode.sources || []).map(enrichSource),
        })),
      }))),
    };
  }
  if (extracted.sources?.length) {
    return { sources: sortSources(extracted.sources.map(enrichSource)) };
  }
  return null;
}

async function collectNativeSources(
  first: ApiNativePlayback,
  postId: number,
  params: Record<string, string | number | undefined>,
  signal?: AbortSignal
): Promise<StreamSource[]> {
  const sources: StreamSource[] = [];
  const seen = new Set<string>();

  const add = (source: StreamSource | null) => {
    if (!source || seen.has(source.url)) return;
    seen.add(source.url);
    sources.push(source);
  };

  const available = (first.voiceovers || []).filter(
    voiceover => voiceover.available_for_content
  );

  if (!available.length) {
    add(nativeSource(first));
    return sortSources(sources);
  }

  for (const voiceover of available) {
    const playback = voiceover.current
      ? first
      : await getPlayback(postId, { ...params, voiceover: voiceover.id }, signal);

    if (!playback || playback.mode !== 'native') {
      continue;
    }
    add(nativeSource(playback, voiceover));
  }

  return sortSources(sources);
}

async function resolvePlayback(
  postId: number,
  params: Record<string, string | number | undefined>,
  options?: ProviderGetOptions
): Promise<ApiPlaybackResult | null> {
  const playback = await getPlayback(postId, params, options?.signal);
  if (!playback) return null;

  if (playback.mode === 'embedded') {
    return resolveEmbedded(playback, options);
  }

  if (playback.mode !== 'native') {
    return null;
  }

  const sources = await collectNativeSources(playback, postId, params, options?.signal);
  if (!sources.length) return null;
  return { sources };
}

function flattenEpisodes(episodes: ApiEpisodesResponse): ApiEpisode[] {
  return (episodes.seasons || [])
    .flatMap(season => season.episodes || [])
    .sort((a, b) => a.season !== b.season ? a.season - b.season : a.number - b.number);
}

async function resolveEpisode(
  seriesId: number,
  episode: ApiEpisode,
  options?: ProviderGetOptions
): Promise<ApiPlaybackResult | null> {
  const params: Record<string, string | number | undefined> = {};
  let postId = episode.id;

  if (episode.place) {
    postId = seriesId;
    params.season = episode.place.season;
    params.episode = episode.place.episode;
  } else if (episode.season !== undefined && episode.number !== undefined) {
    // ZetVideo's episode posts resolve by their own id, but passing the place
    // keeps the API answer aligned with the requested episode.
    params.season = episode.season;
    params.episode = episode.number;
  }

  return resolvePlayback(postId, params, options);
}

async function getSeries(
  title: ApiTitle,
  options?: ProviderGetOptions
): Promise<ProviderResult | null> {
  let episodes: ApiEpisodesResponse;
  try {
    episodes = await apiGetCached<ApiEpisodesResponse>(
      `/titles/${title.id}/episodes`,
      { signal: options?.signal }
    );
  } catch {
    return null;
  }

  const allEpisodes = flattenEpisodes(episodes);
  if (!allEpisodes.length) {
    // An Ashdi serial is one player page with the whole playlist; the API
    // exposes it through playback, not through the episode list.
    const playback = await resolvePlayback(title.id, {}, options);
    if (playback?.seasons?.length) {
      return { provider: 'uaflix', type: 'tv', seasons: playback.seasons };
    }
    if (playback?.sources?.length) {
      return {
        provider: 'uaflix',
        type: 'tv',
        seasons: [{
          season: options?.season ?? 1,
          episodes: [{
            episode: options?.episode ?? 1,
            sources: playback.sources,
          }],
        }],
      };
    }
    return null;
  }

  const targetSeason = options?.season;
  const targetEpisode = options?.episode;

  if (targetSeason !== undefined && targetEpisode !== undefined) {
    const episode = allEpisodes.find(
      item => item.season === targetSeason && item.number === targetEpisode
    );
    if (!episode) {
      // Some series keep the whole playlist on one player page and publish an
      // incomplete episode list. Ask the playback resolver directly before
      // giving up.
      const fallback = await resolvePlayback(
        title.id,
        { season: targetSeason, episode: targetEpisode },
        options
      );
      if (fallback?.seasons?.length) {
        return { provider: 'uaflix', type: 'tv', seasons: fallback.seasons };
      }
      if (fallback?.sources?.length) {
        return {
          provider: 'uaflix',
          type: 'tv',
          seasons: [{
            season: targetSeason,
            episodes: [{ episode: targetEpisode, sources: fallback.sources }],
          }],
        };
      }
      return null;
    }

    const playback = await resolveEpisode(title.id, episode, options);
    if (!playback) return null;

    if (playback.seasons?.length) {
      return { provider: 'uaflix', type: 'tv', seasons: playback.seasons };
    }
    if (!playback.sources?.length) return null;

    return {
      provider: 'uaflix',
      type: 'tv',
      seasons: [{
        season: episode.season,
        episodes: [{
          episode: episode.number,
          sources: playback.sources,
        }],
      }],
    };
  }

  // Orchestrator normally supplies a season/episode pair. If a caller asks for the
  // whole series, resolve the first episode; it is enough to establish the series
  // and avoids dozens of upstream requests for a 100+ episode show.
  const firstEpisode = allEpisodes[0];
  const playback = await resolveEpisode(title.id, firstEpisode, options);
  if (!playback) return null;

  if (playback.seasons?.length) {
    return { provider: 'uaflix', type: 'tv', seasons: playback.seasons };
  }
  if (!playback.sources?.length) return null;

  return {
    provider: 'uaflix',
    type: 'tv',
    seasons: [{
      season: firstEpisode.season,
      episodes: [{
        episode: firstEpisode.number,
        sources: playback.sources,
      }],
    }],
  };
}

async function getEpisodeAsStandalone(
  title: ApiTitle,
  options?: ProviderGetOptions
): Promise<ProviderResult | null> {
  const playback = await resolvePlayback(title.id, {}, options);
  if (!playback?.sources?.length) return null;

  return {
    provider: 'uaflix',
    type: 'tv',
    seasons: [{
      season: options?.season ?? 1,
      episodes: [{
        episode: options?.episode ?? 1,
        sources: playback.sources,
      }],
    }],
  };
}

export async function getUaflixApi(
  target: SearchResult | string,
  options?: ProviderGetOptions
): Promise<ProviderResult | null> {
  const titleId = await resolveUaflixApiId(target, options?.signal);
  if (!titleId) return null;

  let title: ApiTitle;
  try {
    title = await apiGetCached<ApiTitle>(`/titles/${titleId}`, {
      signal: options?.signal,
    });
  } catch {
    return null;
  }

  if (!title || !title.id) return null;

  if (title.kind === 'series' || title.is_series) {
    return getSeries(title, options);
  }

  if (title.kind === 'episode') {
    return getEpisodeAsStandalone(title, options);
  }

  const playback = await resolvePlayback(title.id, {}, options);
  if (!playback) return null;

  // Ashdi serial pages are published as one title; treat the extracted seasons
  // as a TV result rather than dropping them.
  if (playback.seasons?.length) {
    return { provider: 'uaflix', type: 'tv', seasons: playback.seasons };
  }
  if (!playback.sources?.length) return null;

  return {
    provider: 'uaflix',
    type: 'movie',
    sources: sortSources(playback.sources),
  };
}

/**
 * Clear the in-process API cache. Used by tests and by a manual refresh path.
 */
export function clearUaflixApiCache(): void {
  apiCache.clear();
}
