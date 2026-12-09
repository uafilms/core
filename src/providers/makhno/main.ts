import { search } from './search.js';
import { get } from './get.js';
import type {
  Provider,
  SearchResult,
  ProviderSearchOptions,
  ProviderGetOptions,
  ProviderResult,
} from '../../types/index.js';

/**
 * Makhno (formerly Wormhole): an IMDb-id tunnel in front of the Ashdi player.
 */
export class MakhnoProvider implements Provider {
  readonly name = 'makhno';
  readonly cdns = ['ashdi'] as const;
  readonly priority = 1 as const;

  async search(query: string, options?: ProviderSearchOptions): Promise<SearchResult[]> {
    return search(query, options);
  }

  async get(
    target: SearchResult | string,
    options?: ProviderGetOptions
  ): Promise<ProviderResult | null> {
    const targetStr = typeof target === 'string' ? target : target.url || target.id;
    return get(targetStr, options);
  }
}

export const makhnoProvider = new MakhnoProvider();

// Backward-compatible aliases for callers that still import the old name.
export const WormholeProvider = MakhnoProvider;
export const wormholeProvider = makhnoProvider;
export default makhnoProvider;
