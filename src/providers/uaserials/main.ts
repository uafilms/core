import { search, detectTypeFromUrl } from './search.js';
import { get } from './get.js';
import { rankSearchResults } from '../../utils/sort.js';
import type {
  Provider,
  SearchResult,
  ProviderSearchOptions,
  ProviderGetOptions,
  ProviderResult,
} from '../../types/index.js';

export class UaSerialsProvider implements Provider {
  readonly name = 'uaserials';
  readonly cdns = ['tortuga'] as const;

  async search(query: string, options?: ProviderSearchOptions): Promise<SearchResult[]> {
    const results = await search(query, options?.year);
    return results;
  }

  async get(
    target: SearchResult | string,
    options?: ProviderGetOptions
  ): Promise<ProviderResult | null> {
    const url = typeof target === 'string' ? target : target.url;
    const type =
      options?.meta?.type ||
      (typeof target === 'object' ? target.type : undefined) ||
      detectTypeFromUrl(url || '') ||
      'movie';

    const result = await get(url, { ...options, type });

    if (!result) {
      return null;
    }

    // Оркестратор читає для серіалів лише seasons, тому плоскі sources тут не працюють.
    if (type === 'tv') {
      if (!result.seasons?.length) {
        return null;
      }

      return {
        provider: this.name,
        type: 'tv',
        seasons: result.seasons,
      };
    }

    if (result.streams.length === 0) {
      return null;
    }

    return {
      provider: this.name,
      type: 'movie',
      sources: result.streams,
    };
  }
}

export const uaserialsProvider = new UaSerialsProvider();
export default uaserialsProvider;
