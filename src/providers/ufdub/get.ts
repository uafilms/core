import * as cheerio from 'cheerio';
import type { ProviderResult, SearchResult, StreamSource } from '../../types/media.js';
import type { ProviderGetOptions } from '../../types/provider.js';
import { getHtml } from '../../utils/http.js';
import { sortSeasons, sortSources } from '../../utils/sort.js';
import { extractVod } from '../cdn/index.js';
import { searchUfdub } from './search.js';

const BASE_URL = 'https://ufdub.com';
const UA = 'Mozilla/5.0 (X11; Linux x86_64; rv:158.0) Gecko/20100101 Firefox/158.0';

const ufdubCache = new Map<string, { result: ProviderResult; timestamp: number }>();
const CACHE_TTL = 60 * 60 * 1000; // 1 hour

/**
 * ufdub тримає окрему сторінку на сезон ("...-sezon-4-chastyna-3-..."),
 * а плеєр усередині нумерує лише частини цього сезону. Тому справжній номер
 * сезону беремо зі слага сторінки, а не з відповіді екстрактора.
 */
function extractSeasonFromUrl(pageUrl: string): number | undefined {
  const slug = pageUrl.toLowerCase();
  const after = slug.match(/(?:sezon|season)-(\d+)(?:\D|$)/);
  if (after) return parseInt(after[1], 10);

  const before = slug.match(/(?:^|\D)(\d+)-(?:sezon|season)(?:\D|$)/);
  if (before) return parseInt(before[1], 10);

  return undefined;
}

export async function getUfdub(
  target: SearchResult | string,
  options?: ProviderGetOptions
): Promise<ProviderResult | null> {
  let pageUrl = '';
  const meta = options?.meta;

  if (typeof target === 'object') {
    pageUrl = target.url || target.id;
  } else if (target.startsWith('http://') || target.startsWith('https://')) {
    pageUrl = target;
  } else if (meta?.title) {
    const results = await searchUfdub(meta.title, {
      signal: options?.signal,
      year: meta.year,
      type: meta.type,
      season: options?.season,
      episode: options?.episode,
      meta,
    });
    if (results.length > 0) {
      pageUrl = results[0].url || results[0].id;
    }
  }

  if (!pageUrl) {
    return null;
  }

  if (!pageUrl.startsWith('http')) {
    pageUrl = `${BASE_URL}${pageUrl.startsWith('/') ? '' : '/'}${pageUrl}`;
  }

  const cached = ufdubCache.get(pageUrl);
  if (cached && Date.now() - cached.timestamp < CACHE_TTL) {
    return cached.result;
  }

  try {
    const html = await getHtml(pageUrl, {
      signal: options?.signal,
      headers: {
        'Referer': `${BASE_URL}/`,
        'User-Agent': UA,
      },
    });

    if (!html || typeof html !== 'string') {
      return null;
    }

    if (meta) {
      const yearMatch = html.match(/xfsearch\/year\/(\d{4})/i);
      const pageYear = yearMatch ? parseInt(yearMatch[1], 10) : undefined;
      if (meta.year && pageYear && Math.abs(meta.year - pageYear) >= 3) {
        return null;
      }

      const isAnimePage = pageUrl.includes('/anime/') || /xfsearch\/genres\/[^"]*аніме/i.test(html);
      if (meta.isAnime === false && isAnimePage) {
        return null;
      }

      const isCartoonPage =
        pageUrl.includes('/cartoon') ||
        pageUrl.includes('/donghua') ||
        /xfsearch\/genres\/[^"]*мульт/i.test(html);

      const isMetaAnimation =
        Boolean(meta.isAnime) ||
        Boolean(meta.genres?.some(g => /анімац|мульт|animation/i.test(g)));

      if (!isMetaAnimation && (isCartoonPage || isAnimePage)) {
        return null;
      }
    }

    const $ = cheerio.load(html);
    const iframeUrls: string[] = [];

    // Find iframe in player elements
    $('iframe').each((_, el) => {
      let src = $(el).attr('src');
      if (!src) return;
      if (src.startsWith('//')) src = `https:${src}`;
      if (!iframeUrls.includes(src)) iframeUrls.push(src);
    });

    // Fallback: check script variables or regex for VP.php
    if (iframeUrls.length === 0) {
      const match = html.match(/https?:\/\/video\.ufdub\.com\/(?:V2|AT)\/VP\.php\?ID=\d+[^"'\s]*/i);
      if (match) {
        iframeUrls.push(match[0]);
      }
    }

    if (iframeUrls.length === 0) {
      return null;
    }

    const isMovie = pageUrl.includes('/film/') || meta?.type === 'movie';
    const pageSeason = extractSeasonFromUrl(pageUrl);
    const allMovieSources: StreamSource[] = [];
    const seasonsMap = new Map<number, Map<number, StreamSource[]>>();

    for (const iframeSrc of iframeUrls) {
      try {
        const vodResult = await extractVod(iframeSrc, {
          referer: pageUrl,
          signal: options?.signal,
        });

        if (!vodResult) continue;

        if (vodResult.sources && vodResult.sources.length > 0) {
          allMovieSources.push(...vodResult.sources);
        }

        if (vodResult.seasons && vodResult.seasons.length > 0) {
          for (const s of vodResult.seasons) {
            if (!seasonsMap.has(s.season)) {
              seasonsMap.set(s.season, new Map());
            }
            const epMap = seasonsMap.get(s.season)!;
            for (const ep of s.episodes) {
              if (!epMap.has(ep.episode)) {
                epMap.set(ep.episode, []);
              }
              epMap.get(ep.episode)!.push(...ep.sources);
            }
          }
        }
      } catch {
        // ignore extractor errors
      }
    }

    if (seasonsMap.size > 0) {
      const seasons = [];
      for (const [seasonNum, epMap] of seasonsMap.entries()) {
        const episodes = [];
        for (const [epNum, sources] of epMap.entries()) {
          episodes.push({
            episode: epNum,
            sources: sortSources(sources),
          });
        }
        episodes.sort((a, b) => a.episode - b.episode);
        seasons.push({
          season: seasonsMap.size === 1 && pageSeason ? pageSeason : seasonNum,
          episodes,
        });
      }

      // На сторінках /film/ плеєр перелічує версії озвучки як "частини",
      // тому їх треба повернути як джерела фільму, а не як сезон серіалу.
      const episodeCount = seasons.reduce((total, season) => total + season.episodes.length, 0);
      const shouldFlattenMovie =
        isMovie &&
        (pageUrl.includes('/film/') || (seasonsMap.size === 1 && episodeCount <= 1));

      if (shouldFlattenMovie) {
        const flatSources = seasons.flatMap(season => season.episodes.flatMap(ep => ep.sources));
        const result: ProviderResult = {
          provider: 'ufdub',
          type: 'movie',
          sources: sortSources(flatSources),
        };

        ufdubCache.set(pageUrl, { result, timestamp: Date.now() });
        return result;
      }

      const result: ProviderResult = {
        provider: 'ufdub',
        type: 'tv',
        seasons: sortSeasons(seasons),
      };

      ufdubCache.set(pageUrl, { result, timestamp: Date.now() });
      return result;
    }

    if (allMovieSources.length > 0) {
      const result: ProviderResult = {
        provider: 'ufdub',
        type: 'movie',
        sources: sortSources(allMovieSources),
      };

      ufdubCache.set(pageUrl, { result, timestamp: Date.now() });
      return result;
    }

    return null;
  } catch {
    return null;
  }
}
