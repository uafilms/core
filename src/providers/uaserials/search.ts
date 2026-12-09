import * as cheerio from 'cheerio';
import { httpRequest } from '../../utils/http.js';
import type { MediaType, SearchResult } from '../../types/media.js';
import { rankSearchResults } from '../../utils/sort.js';

const BASE_URL = 'https://uaserials.com';

/**
 * Тип тайтлу з URL. Сайт віддає root-слаги (`/5341-gra-u-kalmara.html`), тому
 * надійних маркерів мало: явні сегменти розділів та суфікси на кшталт
 * `-se2022`/`-1-3-sezon`. Решта — best-effort, бо в слазі немає типу.
 */
export function detectTypeFromUrl(url: string): MediaType | undefined {
  const lower = url.toLowerCase();

  if (/(?:^|\/)(?:seriesss|series|serial|serials|anime)\//.test(lower)) return 'tv';
  if (/(?:^|\/)(?:films?|movies?)\//.test(lower)) return 'movie';

  const slug = lower.replace(/^[a-z]+:\/\/[^/]+\//, '').replace(/\.html?$/, '');

  if (/(?:^|[-_])(?:sezon|season|serial|seriya|seriia|s\d{1,2})(?:[-_]|$)/.test(slug)) return 'tv';
  if (/(?:^|[-_])se(?:19|20)\d{2}(?:[-_]|$)/.test(slug)) return 'tv';
  if (/(?:film|movie)(?:[-_]|$)/.test(slug)) return 'movie';

  return undefined;
}

export async function searchUASerials(query: string, year?: number): Promise<SearchResult[]> {
  const formData = new URLSearchParams();
  formData.append('do', 'search');
  formData.append('subaction', 'search');
  formData.append('story', query);

  const response = await httpRequest<string>({
    url: `${BASE_URL}/index.php?do=search`,
    method: 'POST',
    data: formData.toString(),
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'Referer': `${BASE_URL}/`,
    },
  });

  const $ = cheerio.load(response.data);
  const results: SearchResult[] = [];

  // Modern BEM layout: a.uas-card
  $('.uas-card, a.uas-card').each((_, el) => {
    const url = $(el).attr('href') || $(el).find('a').attr('href');
    const title = $(el).find('.uas-card__title').text().trim();
    const origTitle = $(el).find('.uas-card__orig, .uas-card__orig-title').text().trim() || undefined;
    const yearText = $(el).find('.uas-card__year').text().trim();
    const itemYear = yearText ? parseInt(yearText, 10) : undefined;
    const poster = $(el).find('.uas-card__poster img').attr('data-src') || $(el).find('img').attr('data-src') || $(el).find('img').attr('src');

    if (url && title) {
      const itemUrl = url.startsWith('http') ? url : `${BASE_URL}${url}`;
      results.push({
        id: url,
        title,
        originalTitle: origTitle,
        year: isNaN(itemYear || NaN) ? undefined : itemYear,
        type: detectTypeFromUrl(itemUrl) ?? 'movie',
        url: itemUrl,
        poster: poster ? (poster.startsWith('http') ? poster : `${BASE_URL}${poster}`) : undefined,
      });
    }
  });

  // Fallback for older layout if present
  if (results.length === 0) {
    $('.short-item').each((_, el) => {
      const linkEl = $(el).find('.th-title a');
      const url = linkEl.attr('href');
      const title = linkEl.text().trim();
      const yearText = $(el).find('.th-series, .th-year').text().trim();
      const match = yearText.match(/\d{4}/);
      const itemYear = match ? parseInt(match[0], 10) : undefined;
      const poster = $(el).find('.th-img img').attr('src');

      if (url && title) {
        const itemUrl = url.startsWith('http') ? url : `${BASE_URL}${url}`;
        results.push({
          id: url,
          title,
          year: itemYear,
          type: detectTypeFromUrl(itemUrl) ?? 'movie',
          url: itemUrl,
          poster: poster ? (poster.startsWith('http') ? poster : `${BASE_URL}${poster}`) : undefined,
        });
      }
    });
  }

  return rankSearchResults(results, query, year);
}

export const search = searchUASerials;

